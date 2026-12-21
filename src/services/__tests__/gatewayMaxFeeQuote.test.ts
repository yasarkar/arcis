import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { encodeEventTopics, encodeAbiParameters, zeroAddress, parseUnits } from 'viem'

vi.mock('../rpc', async (importOriginal) => {
  const actual = await importOriginal<any>()
  return {
    ...actual,
    getResilientPublicClient: vi.fn(),
    resilientWaitForReceipt: vi.fn(),
  }
})

import {
  transferFromGateway,
  applyGatewayFeeBuffer,
  resolveBoundedGatewayMaxFee,
} from '../gatewayService'
import { getNetwork } from '../../config/networks/networkRegistry'
import {
  USDC_ADDRESSES,
  GATEWAY_DOMAINS,
  GATEWAY_API,
  GATEWAY_CONTRACTS,
  getUsdcAddressesForMode,
  getGatewayDomainsForMode,
} from '../../config/gatewayConfig'
import * as rpcModule from '../rpc'

// The injected-wallet path shares the UCW path's fee source of truth:
// Circle's Gateway `/v1/estimate` decides `maxFee` + `maxBlockHeight` with a
// chain-agnostic dynamic safety buffer (clamped to headroom on tight balances)
// and fails closed when `/v1/estimate` is unavailable — zero static 1.0 USDC floor.

const sourceChain = 'Arc_Testnet'
const destChain = 'Base_Sepolia'
const account = `0x${'aa'.repeat(20)}` as `0x${string}`
const amount = '100'
const mintTxHash = `0x${'cd'.repeat(32)}` as `0x${string}`

const sourceChainDef = getNetwork(sourceChain)!.viemChain!
const destChainDef = getNetwork(destChain)!.viemChain!

const TRANSFER_ABI = [
  {
    type: 'event',
    name: 'Transfer',
    inputs: [
      { type: 'address', indexed: true, name: 'from' },
      { type: 'address', indexed: true, name: 'to' },
      { type: 'uint256', indexed: false, name: 'value' },
    ],
  },
] as const

function okJson(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  }
}

function makeProvider() {
  const provider: any = {
    currentChainId: sourceChainDef.id,
    request: vi.fn(async ({ method, params }: any) => {
      switch (method) {
        case 'eth_requestAccounts':
        case 'eth_accounts':
          return [account]
        case 'eth_chainId':
          return `0x${provider.currentChainId.toString(16)}`
        case 'wallet_switchEthereumChain':
          provider.currentChainId = parseInt(String(params?.[0]?.chainId), 16)
          return null
        case 'eth_signTypedData_v4':
          return `0x${'11'.repeat(65)}`
        case 'eth_sendTransaction':
          return mintTxHash
        default:
          return null
      }
    }),
  }
  return provider
}

function stubMintDelivery(deliveredAmount: string = amount, targetDestChain: string = destChain) {
  const topics = encodeEventTopics({
    abi: TRANSFER_ABI,
    eventName: 'Transfer',
    args: { from: zeroAddress, to: account },
  })
  const data = encodeAbiParameters([{ type: 'uint256' }], [parseUnits(deliveredAmount, 6)])
  vi.spyOn(rpcModule, 'getResilientPublicClient').mockReturnValue({
    estimateContractGas: vi.fn().mockResolvedValue(60_000n),
    getTransactionReceipt: vi.fn().mockResolvedValue({
      status: 'success',
      transactionHash: mintTxHash,
      logs: [{ address: USDC_ADDRESSES[targetDestChain], topics, data }],
    }),
  } as any)
  vi.mocked(rpcModule.resilientWaitForReceipt).mockResolvedValue({
    status: 'success',
    receipt: { transactionHash: mintTxHash },
    transactionHash: mintTxHash,
  } as any)
}

function stubFetch({
  estimateFee,
  estimateOk = true,
  balance = '1000.000000',
  srcChain = sourceChain,
  maxBlockHeight = '70000000',
}: {
  estimateFee: string
  estimateOk?: boolean
  balance?: string
  srcChain?: string
  maxBlockHeight?: string
}) {
  const fetchMock = vi.fn(async (url: any) => {
    const u = String(url)
    if (u.includes('/estimate')) {
      return estimateOk
        ? okJson([{ burnIntent: { maxBlockHeight, maxFee: estimateFee } }])
        : okJson({ error: 'unavailable' }, 503)
    }
    if (u.includes('/balances')) {
      return okJson({ balances: [{ domain: GATEWAY_DOMAINS[srcChain], balance }] })
    }
    if (u.endsWith('/transfer')) {
      return okJson({ attestation: `0x${'ab'.repeat(128)}`, signature: `0x${'ef'.repeat(65)}` })
    }
    throw new Error(`Unexpected fetch in test: ${u}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function signedBurnIntent(fetchMock: ReturnType<typeof vi.fn>): { maxFee: bigint; maxBlockHeight: bigint } {
  const transferCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/transfer'))
  expect(transferCall, 'transfer request must have been sent').toBeTruthy()
  const body = JSON.parse(String(transferCall![1].body))
  return {
    maxFee: BigInt(body[0].burnIntent.maxFee),
    maxBlockHeight: BigInt(body[0].burnIntent.maxBlockHeight),
  }
}

function signedMaxFee(fetchMock: ReturnType<typeof vi.fn>): bigint {
  return signedBurnIntent(fetchMock).maxFee
}

describe('transferFromGateway canonical maxFee', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    stubMintDelivery()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('signs the canonical /estimate maxFee with the dynamic traffic buffer and propagates maxBlockHeight', async () => {
    const fetchMock = stubFetch({ estimateFee: '2500000', maxBlockHeight: '71234567' }) // 2.5 USDC

    const result = await transferFromGateway({
      provider: makeProvider(),
      sourceChain,
      destinationChain: destChain,
      amount,
      recipient: account,
      sourceChainDef: sourceChainDef as any,
      destinationChainDef: destChainDef as any,
    })

    expect(result.mintTxHash).toBe(mintTxHash)
    const intent = signedBurnIntent(fetchMock)
    expect(intent.maxFee).toBe(applyGatewayFeeBuffer(2_500_000n)) // 2.5 + 5% = 2.625 USDC
    expect(intent.maxBlockHeight).toBe(71_234_567n)
  })

  it('never inflates a low-cost L2 quote to a hardcoded 1.00 USDC floor', async () => {
    const fetchMock = stubFetch({ estimateFee: '11001' }) // ~0.011 USDC (Arbitrum live quote)

    await transferFromGateway({
      provider: makeProvider(),
      sourceChain,
      destinationChain: destChain,
      amount,
      recipient: account,
      sourceChainDef: sourceChainDef as any,
      destinationChainDef: destChainDef as any,
    })

    expect(signedMaxFee(fetchMock)).toBe(13_001n) // 11_001 + 2_000 min buffer (0.013001 USDC)
  })

  it('allows tight sub-dollar L2 transfers (0.09 USDC Arbitrum balance) by clamping buffer to headroom >= rawQuote', async () => {
    const arbChain = 'Arbitrum_Sepolia'
    const arbDef = getNetwork(arbChain)!.viemChain!
    const smallAmount = '0.078' // 0.078 + 0.011001 = 0.089001 <= 0.09, but 0.078 + 0.013001 > 0.09
    stubMintDelivery(smallAmount, destChain)
    const fetchMock = stubFetch({
      estimateFee: '11001',
      balance: '0.090000',
      srcChain: arbChain,
    })
    const provider = makeProvider()
    provider.currentChainId = arbDef.id

    const result = await transferFromGateway({
      provider,
      sourceChain: arbChain,
      destinationChain: destChain,
      amount: smallAmount,
      recipient: account,
      sourceChainDef: arbDef as any,
      destinationChainDef: destChainDef as any,
    })

    expect(result.mintTxHash).toBe(mintTxHash)
    // Clamped to 90_000 - 78_000 = 12_000n (>= 11_001 raw quote, < 13_001 full buffer)
    expect(signedMaxFee(fetchMock)).toBe(12_000n)
  })

  it('fails closed when /estimate is unavailable instead of signing a static floor', async () => {
    stubFetch({ estimateFee: '0', estimateOk: false })

    await expect(
      transferFromGateway({
        provider: makeProvider(),
        sourceChain,
        destinationChain: destChain,
        amount,
        recipient: account,
        sourceChainDef: sourceChainDef as any,
        destinationChainDef: destChainDef as any,
      })
    ).rejects.toThrow(/fee estimate is unavailable/i)
  })

  it('queries /estimate for same-domain transfers too (source burn gas still applies)', async () => {
    stubMintDelivery(amount, sourceChain)
    const fetchMock = stubFetch({ estimateFee: '11000', srcChain: sourceChain })

    await transferFromGateway({
      provider: makeProvider(),
      sourceChain,
      destinationChain: sourceChain,
      amount,
      recipient: account,
      sourceChainDef: sourceChainDef as any,
      destinationChainDef: sourceChainDef as any,
    })

    expect(signedMaxFee(fetchMock)).toBe(13_000n)
  })

  it('resolveBoundedGatewayMaxFee handles sufficient, tight-headroom, and insufficient balances', () => {
    expect(resolveBoundedGatewayMaxFee(11_000n, 13_000n, 70_000n, 90_000n)).toBe(13_000n)
    expect(resolveBoundedGatewayMaxFee(11_000n, 13_000n, 78_000n, 90_000n)).toBe(12_000n)
    expect(resolveBoundedGatewayMaxFee(11_000n, 13_000n, 80_000n, 90_000n)).toBeNull()
  })

  it('routes mainnet transfers to mainnet Gateway API, contracts, domains, and USDC addresses', async () => {
    const mainnetSource = 'Arc'
    const mainnetDest = 'Base'
    const mainnetSourceDef = getNetwork(mainnetSource)!.viemChain!
    const mainnetDestDef = getNetwork(mainnetDest)!.viemChain!
    const mainnetUsdc = getUsdcAddressesForMode('mainnet')
    const mainnetDomains = getGatewayDomainsForMode('mainnet')

    const topics = encodeEventTopics({
      abi: TRANSFER_ABI,
      eventName: 'Transfer',
      args: { from: zeroAddress, to: account },
    })
    const data = encodeAbiParameters([{ type: 'uint256' }], [parseUnits(amount, 6)])
    vi.spyOn(rpcModule, 'getResilientPublicClient').mockReturnValue({
      estimateContractGas: vi.fn().mockResolvedValue(60_000n),
      getTransactionReceipt: vi.fn().mockResolvedValue({
        status: 'success',
        transactionHash: mintTxHash,
        logs: [{ address: mainnetUsdc[mainnetDest], topics, data }],
      }),
    } as any)

    const calledUrls: string[] = []
    const fetchMock = vi.fn(async (url: any, _init?: any) => {
      const u = String(url)
      calledUrls.push(u)
      if (u.includes('/estimate')) {
        return okJson([{ burnIntent: { maxBlockHeight: '70000000', maxFee: '1500000' } }])
      }
      if (u.includes('/balances')) {
        return okJson({ balances: [{ domain: mainnetDomains[mainnetSource], balance: '500.000000' }] })
      }
      if (u.endsWith('/transfer')) {
        return okJson({ attestation: `0x${'ab'.repeat(128)}`, signature: `0x${'ef'.repeat(65)}` })
      }
      throw new Error(`Unexpected fetch in mainnet test: ${u}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const provider = makeProvider()
    provider.currentChainId = mainnetSourceDef.id

    const result = await transferFromGateway({
      provider,
      sourceChain: mainnetSource,
      destinationChain: mainnetDest,
      amount,
      recipient: account,
      sourceChainDef: mainnetSourceDef as any,
      destinationChainDef: mainnetDestDef as any,
      mode: 'mainnet',
    })

    expect(result.mintTxHash).toBe(mintTxHash)
    // Every Gateway HTTP call must hit mainnet API, never testnet
    expect(calledUrls.length).toBeGreaterThanOrEqual(3)
    for (const u of calledUrls) {
      expect(u.startsWith(GATEWAY_API.mainnet)).toBe(true)
      expect(u).not.toContain('testnet')
    }

    const transferCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/transfer'))
    const body = JSON.parse(String(transferCall![1].body))
    const spec = body[0].burnIntent.spec
    expect(spec.sourceDomain).toBe(26)
    expect(spec.destinationDomain).toBe(6)
    expect(spec.sourceContract).toContain(GATEWAY_CONTRACTS.mainnet.gatewayWallet.slice(2).toLowerCase())
    expect(spec.destinationContract).toContain(GATEWAY_CONTRACTS.mainnet.gatewayMinter.slice(2).toLowerCase())
    expect(spec.sourceToken).toContain(mainnetUsdc[mainnetSource].slice(2).toLowerCase())
    expect(spec.destinationToken).toContain(mainnetUsdc[mainnetDest].slice(2).toLowerCase())
  })

  it('fails closed when a testnet chain key is passed with mode: mainnet', async () => {
    await expect(
      transferFromGateway({
        provider: makeProvider(),
        sourceChain: 'Arc_Testnet',
        destinationChain: 'Base_Sepolia',
        amount,
        recipient: account,
        sourceChainDef: sourceChainDef as any,
        destinationChainDef: destChainDef as any,
        mode: 'mainnet',
      })
    ).rejects.toThrow(/Unsupported mainnet chain/)
  })
})

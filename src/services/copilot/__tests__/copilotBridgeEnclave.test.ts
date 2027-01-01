import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../sendService', () => ({
  createHeadlessSessionAdapter: vi.fn(() => ({ kind: 'headless-enclave-adapter' })),
  createViemAdapter: vi.fn(async () => ({ kind: 'metamask-provider-adapter' })),
}))

vi.mock('../../sessionKeyService', () => ({
  verifySessionLimits: vi.fn(() => ({ allowed: true })),
}))

vi.mock('../../sessionEnclaveService', () => ({
  getEphemeralSessionAccount: vi.fn(),
  getEphemeralSessionPrivateKey: vi.fn(),
  fetchEnclaveUsdcBalance: vi.fn(),
}))

vi.mock('../../bridgeService', () => ({
  executeBridge: vi.fn(),
}))

vi.mock('../../bridgeUcwService', () => ({
  pollCctpDestinationTx: vi.fn(),
  executeUcwBridgeTransfer: vi.fn(),
}))

const readBalance = vi.hoisted(() => vi.fn())
vi.mock('../copilotCommon', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../copilotCommon')>()),
  readArcSendBalance: readBalance,
}))

// 45 gwei on every chain: the approval and the burn (240,000 gas) cost 0.0108 USDC on Arc.
const estimateGas = vi.hoisted(() => vi.fn())
vi.mock('../../gasReserve', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../gasReserve')>()),
  estimateNativeGasReserveWei: estimateGas,
}))
const chainClient = vi.hoisted(() => ({ getBalance: vi.fn(), readContract: vi.fn() }))
vi.mock('../../rpc/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../rpc/index')>()),
  getResilientPublicClient: () => chainClient,
}))

vi.mock('../../../utils/history', () => ({
  addTransaction: vi.fn(),
}))

import { createHeadlessSessionAdapter, createViemAdapter } from '../../sendService'
import { verifySessionLimits } from '../../sessionKeyService'
import {
  getEphemeralSessionAccount,
  getEphemeralSessionPrivateKey,
  fetchEnclaveUsdcBalance,
} from '../../sessionEnclaveService'
import { executeBridge } from '../../bridgeService'
import { addTransaction } from '../../../utils/history'
import { executeUcwBridgeTransfer, pollCctpDestinationTx } from '../../bridgeUcwService'
import { executeCopilotBridgeAction } from '../copilotBridgeAction'
import { getCopilotBridgeFee, getBridgePlatformFeeValue } from '../../../config/fees'
import { resolveShareAmount } from '../copilotShareAmount'

const WALLET = '0x1111111111111111111111111111111111111111'
const ENCLAVE_ADDR = '0x2222222222222222222222222222222222222222'
const ENCLAVE_KEY = `0x${'1'.repeat(64)}` as const
const BURN_HASH = `0x${'a'.repeat(64)}`
const MINT_HASH = `0x${'b'.repeat(64)}`

beforeEach(() => {
  estimateGas.mockImplementation(async ({ gasLimit }: { gasLimit: bigint }) => ({
    reserveWei: gasLimit * 45_000_000_000n, nativeDecimals: 18, nativeSymbol: 'USDC',
  }))
})

describe('the fee shown on the card is the fee that is charged', () => {
  const TREASURY = '0x9999999999999999999999999999999999999999'
  beforeEach(() => {
    vi.clearAllMocks()
    for (const mode of ['TESTNET', 'MAINNET']) {
      vi.stubEnv(`VITE_${mode}_BRIDGE_FEE_ENABLED`, 'true')
      vi.stubEnv(`VITE_${mode}_BRIDGE_FEE_RECIPIENT`, TREASURY)
      vi.stubEnv(`VITE_${mode}_BRIDGE_FEE_BPS`, '5')
      vi.stubEnv(`VITE_${mode}_BRIDGE_FEE_MIN_USDC`, '0.1')
      vi.stubEnv(`VITE_${mode}_BRIDGE_FEE_MAX_USDC`, '1')
    }
    readBalance.mockResolvedValue(10_000_000_000n)
    vi.mocked(getEphemeralSessionAccount).mockReturnValue(null)
    vi.mocked(executeBridge).mockResolvedValue({ state: 'success', burnTxHash: BURN_HASH, mintTxHash: MINT_HASH } as any)
    vi.mocked(executeUcwBridgeTransfer).mockResolvedValue({ burnTxHash: BURN_HASH } as any)
    vi.mocked(pollCctpDestinationTx).mockResolvedValue({ status: 'confirmed', destTxHash: MINT_HASH } as any)
  })
  afterEach(() => vi.unstubAllEnvs())

  const run = (amount: number, fromChain: string, toChain: string, networkMode: 'testnet' | 'mainnet', ucwHandlers?: any) =>
    executeCopilotBridgeAction({
      actionPayload: { type: 'interactive_bridge', title: '', data: { amount, fromChain, toChain } },
      activeWallet: WALLET, provider: { request: vi.fn() }, startTime: 0, networkMode, ucwHandlers,
    } as any, { isActive: true, autoExecute: true, sessionPublicKey: ENCLAVE_ADDR } as any)

  it.each([
    ['testnet', 'Arc Testnet', 'Base Sepolia', 10, '0.10'], ['testnet', 'Base Sepolia', 'Arc Testnet', 1000, '0.50'],
    ['mainnet', 'Arc', 'Base', 5000, '1.00'],
  ] as const)('%s, %s to %s, %s USDC', async (networkMode, from, to, amount, value) => {
    await run(amount, from, to, networkMode)
    expect(vi.mocked(executeBridge).mock.calls[0][0]).toMatchObject({ customFee: { value, recipientAddress: TREASURY } })
    expect(getCopilotBridgeFee({ amount, sourceIsArcTestnet: from === 'Arc Testnet', authSource: 'evm', networkMode })).toEqual({ usdc: Number(value), certain: true })
  })

  it('the wallet must hold the amount and both fees before any signature', async () => {
    readBalance.mockResolvedValue(10_110_799n)
    expect(await run(10, 'Arc', 'Base', 'mainnet')).toMatchObject({
      status: 'FAILED', title: 'Insufficient Balance', errorMessage: expect.stringContaining('0.10 USDC platform fee and the ~0.0108 USDC network fee'),
    })
    expect(createViemAdapter).not.toHaveBeenCalled()
    expect(executeBridge).not.toHaveBeenCalled()

    readBalance.mockResolvedValue(10_110_800n)
    expect(await run(10, 'Arc', 'Base', 'mainnet')).toMatchObject({ status: 'SUCCESS' })

    // No platform fee on a Circle UCW signature, but the wallet still pays the gas.
    const ucw = { authSource: 'ucw', executeUcwContract: vi.fn() }
    readBalance.mockResolvedValue(10_010_799n)
    const refused = await run(10, 'Arc', 'Base', 'mainnet', ucw)
    expect(refused.errorMessage).toContain('The ~0.0108 USDC network fee must be paid')
    expect(executeUcwBridgeTransfer).not.toHaveBeenCalled()
    readBalance.mockResolvedValue(10_010_800n)
    await run(10, 'Arc', 'Base', 'mainnet', ucw)
    expect(executeUcwBridgeTransfer).toHaveBeenCalledOnce()
  })

  it('outside Arc the gas is not USDC, so only the platform fee is added', async () => {
    readBalance.mockResolvedValue(10_100_000n)
    expect(await run(10, 'Base', 'Arc', 'mainnet')).toMatchObject({ status: 'SUCCESS' })
    expect(estimateGas).not.toHaveBeenCalled()
  })

  it('an unreadable network fee is not zero: a small amount must be left for it', async () => {
    estimateGas.mockResolvedValue(null)
    readBalance.mockResolvedValue(10_149_999n)
    expect(await run(10, 'Arc', 'Base', 'mainnet')).toMatchObject({ status: 'FAILED', title: 'Insufficient Balance' })
    readBalance.mockResolvedValue(10_150_000n)
    expect(await run(10, 'Arc', 'Base', 'mainnet')).toMatchObject({ status: 'SUCCESS' })
  })

  it('"all my USDC" leaves enough to pass this check, even when gas doubles before confirming', async () => {
    chainClient.getBalance.mockResolvedValue(50n * 10n ** 18n)
    chainClient.readContract.mockResolvedValue(50_000_000n)
    const all = await resolveShareAmount({
      walletAddress: WALLET, symbol: 'USDC', percent: 100, chainKey: 'Arc', networkMode: 'mainnet',
      feeFor: (value) => getBridgePlatformFeeValue(value, 'mainnet'),
    })
    if (!all.ok) throw new Error(all.message)
    estimateGas.mockImplementation(async ({ gasLimit }: { gasLimit: bigint }) => ({
      reserveWei: gasLimit * 90_000_000_000n, nativeDecimals: 18, nativeSymbol: 'USDC',
    }))
    readBalance.mockResolvedValue(50_000_000n)
    expect(await run(all.amount.amount, 'Arc', 'Base', 'mainnet')).toMatchObject({ status: 'SUCCESS' })
  })

  it.each([[10.1107, false], [10.1108, true]])('a session account holding %s USDC pays a 10 USDC bridge: %s', async (held, pays) => {
    vi.mocked(getEphemeralSessionAccount).mockReturnValue({ address: ENCLAVE_ADDR } as any)
    vi.mocked(getEphemeralSessionPrivateKey).mockReturnValue(ENCLAVE_KEY)
    vi.mocked(verifySessionLimits).mockReturnValue({ allowed: true })
    vi.mocked(fetchEnclaveUsdcBalance).mockResolvedValue(held)
    await run(10, 'Arc Testnet', 'Base Sepolia', 'testnet')
    expect(createHeadlessSessionAdapter).toHaveBeenCalledTimes(pays ? 1 : 0)
    expect(createViemAdapter).toHaveBeenCalledTimes(pays ? 0 : 1)
  })

  it('a Circle UCW signature pays none; the session account on Arc Testnet may', async () => {
    const ucw = { authSource: 'ucw', executeUcwContract: vi.fn() }
    await run(10, 'Arc', 'Base', 'mainnet', ucw)
    expect(executeUcwBridgeTransfer).toHaveBeenCalledOnce()
    expect(executeBridge).not.toHaveBeenCalled()
    expect(getCopilotBridgeFee({ amount: 10, sourceIsArcTestnet: false, authSource: 'ucw', networkMode: 'mainnet' })).toEqual({ usdc: 0, certain: true })

    vi.mocked(getEphemeralSessionAccount).mockReturnValue({ address: ENCLAVE_ADDR } as any)
    vi.mocked(getEphemeralSessionPrivateKey).mockReturnValue(ENCLAVE_KEY)
    vi.mocked(verifySessionLimits).mockReturnValue({ allowed: true })
    vi.mocked(fetchEnclaveUsdcBalance).mockResolvedValue(50)
    await run(10, 'Arc Testnet', 'Base Sepolia', 'testnet', ucw)
    expect(vi.mocked(executeBridge).mock.calls[0][0]).toMatchObject({ customFee: { value: '0.10' } })
    expect(getCopilotBridgeFee({ amount: 10, sourceIsArcTestnet: true, authSource: 'ucw', networkMode: 'testnet' })).toEqual({ usdc: 0.1, certain: false })
  })
})

describe('executeCopilotBridgeAction Session Enclave (zero-popup)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    readBalance.mockResolvedValue(1_000_000_000n)
    vi.mocked(verifySessionLimits).mockReturnValue({ allowed: true })
    vi.mocked(getEphemeralSessionAccount).mockReturnValue({ address: ENCLAVE_ADDR } as any)
    vi.mocked(getEphemeralSessionPrivateKey).mockReturnValue(ENCLAVE_KEY)
    vi.mocked(fetchEnclaveUsdcBalance).mockResolvedValue(50)
    vi.mocked(executeBridge).mockResolvedValue({
      state: 'success',
      burnTxHash: BURN_HASH,
      mintTxHash: MINT_HASH,
    } as any)
    vi.mocked(pollCctpDestinationTx).mockResolvedValue({
      status: 'confirmed',
      destTxHash: MINT_HASH,
      receivedAmount: '10',
    } as any)
  })

  it('uses the headless Session Enclave adapter without opening MetaMask for Arc Testnet bridges', async () => {
    const fakeProvider = { request: vi.fn() }
    const receipt = await executeCopilotBridgeAction(
      {
        actionPayload: {
          type: 'interactive_bridge',
          title: 'Bridge 10 USDC',
          data: { amount: 10, fromChain: 'Arc Testnet', toChain: 'Base Sepolia' },
        },
        activeWallet: WALLET,
        provider: fakeProvider,
        startTime: Date.now(),
      },
      { isActive: true, autoExecute: true, sessionPublicKey: ENCLAVE_ADDR }
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(createHeadlessSessionAdapter).toHaveBeenCalledWith(ENCLAVE_KEY)
    expect(createViemAdapter).not.toHaveBeenCalled()
    expect(executeBridge).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceAdapter: { kind: 'headless-enclave-adapter' },
        recipientAddress: WALLET,
        fromChain: 'Arc_Testnet',
        toChain: 'Base_Sepolia',
        amount: '10',
      }),
      expect.any(Function)
    )
  })

  it('falls back to the connected wallet provider when enclave balance is insufficient', async () => {
    vi.mocked(fetchEnclaveUsdcBalance).mockResolvedValue(2)
    const fakeProvider = { request: vi.fn() }

    const receipt = await executeCopilotBridgeAction(
      {
        actionPayload: {
          type: 'interactive_bridge',
          title: 'Bridge 10 USDC',
          data: { amount: 10, fromChain: 'Arc Testnet', toChain: 'Base Sepolia' },
        },
        activeWallet: WALLET,
        provider: fakeProvider,
        startTime: Date.now(),
      },
      { isActive: true, autoExecute: true, sessionPublicKey: ENCLAVE_ADDR }
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(createHeadlessSessionAdapter).not.toHaveBeenCalled()
    expect(createViemAdapter).toHaveBeenCalledWith(fakeProvider)
  })

  it('uses the connected wallet provider for non-Arc source chains (enclave is Arc-only)', async () => {
    const fakeProvider = { request: vi.fn() }

    await executeCopilotBridgeAction(
      {
        actionPayload: {
          type: 'interactive_bridge',
          title: 'Bridge 10 USDC',
          data: { amount: 10, fromChain: 'Base Sepolia', toChain: 'Arc Testnet' },
        },
        activeWallet: WALLET,
        provider: fakeProvider,
        startTime: Date.now(),
      },
      { isActive: true, autoExecute: true, sessionPublicKey: ENCLAVE_ADDR }
    )

    expect(createHeadlessSessionAdapter).not.toHaveBeenCalled()
    expect(createViemAdapter).toHaveBeenCalledWith(fakeProvider)
  })
})

describe('executeCopilotBridgeAction balance check before signing (bulgu 16)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getEphemeralSessionAccount).mockReturnValue(null)
  })

  it.each([
    ['too low', () => readBalance.mockResolvedValue(3_000_000n), 'Insufficient Balance'],
    ['unreadable', () => readBalance.mockRejectedValue(new Error('rpc down')), 'Balance Unavailable'],
  ])('stops both wallet routes when the source balance is %s', async (_name, arrange, title) => {
    arrange()
    for (const ucwHandlers of [undefined, { authSource: 'ucw' as const, executeUcwContract: vi.fn() }]) {
      const receipt = await executeCopilotBridgeAction(
        {
          actionPayload: { type: 'interactive_bridge', title: '', data: { amount: 5000, fromChain: 'Base Sepolia', toChain: 'Arc Testnet' } },
          activeWallet: WALLET, provider: { request: vi.fn() }, ucwHandlers, startTime: Date.now(),
        },
        { isActive: false }
      )
      expect(receipt).toMatchObject({ status: 'FAILED', title })
    }
    expect(readBalance).toHaveBeenCalledWith('USDC', WALLET, 'Base_Sepolia')
    expect(createViemAdapter).not.toHaveBeenCalled()
    expect(executeBridge).not.toHaveBeenCalled()
    expect(executeUcwBridgeTransfer).not.toHaveBeenCalled()
  })
})

describe('executeCopilotBridgeAction Mainnet & security guards (P1-9)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    readBalance.mockResolvedValue(1_000_000_000n)
    vi.mocked(executeBridge).mockResolvedValue({
      state: 'success',
      burnTxHash: BURN_HASH,
      mintTxHash: MINT_HASH,
    } as any)
    vi.mocked(pollCctpDestinationTx).mockResolvedValue({
      status: 'confirmed',
      destTxHash: MINT_HASH,
      receivedAmount: '10',
    } as any)
  })

  it('resolves Mainnet defaults and short chain names (e.g. polygon) when networkMode is mainnet', async () => {
    const fakeProvider = { request: vi.fn() }
    const receipt = await executeCopilotBridgeAction(
      {
        actionPayload: {
          type: 'interactive_bridge',
          title: 'Bridge 10 USDC to polygon',
          data: { amount: 10, toChain: 'polygon' },
        },
        activeWallet: WALLET,
        provider: fakeProvider,
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: false }
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(executeBridge).toHaveBeenCalledWith(
      expect.objectContaining({
        fromChain: 'Arc',
        toChain: 'Polygon',
        amount: '10',
        recipientAddress: WALLET,
      }),
      expect.any(Function)
    )
  })

  it('rejects malformed non-EVM recipient addresses before touching any signer', async () => {
    const receipt = await executeCopilotBridgeAction(
      {
        actionPayload: {
          type: 'interactive_bridge',
          title: 'Bridge',
          data: { amount: 10, fromChain: 'Arc', toChain: 'Base', recipient: 'not-an-evm-address' },
        },
        activeWallet: WALLET,
        provider: { request: vi.fn() },
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: false }
    )

    expect(receipt.status).toBe('FAILED')
    expect(receipt.title).toBe('Invalid Bridge Recipient')
    expect(executeBridge).not.toHaveBeenCalled()
  })

  it('blocks Testnet chains when Copilot is running in mainnet mode', async () => {
    const receipt = await executeCopilotBridgeAction(
      {
        actionPayload: {
          type: 'interactive_bridge',
          title: 'Bridge',
          data: { amount: 10, fromChain: 'Arc_Testnet', toChain: 'Base_Sepolia' },
        },
        activeWallet: WALLET,
        provider: { request: vi.fn() },
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: false }
    )

    expect(receipt.status).toBe('FAILED')
    expect(receipt.title).toBe('Route Not Supported')
    expect(executeBridge).not.toHaveBeenCalled()
  })

  it('allows Circle UCW Mainnet bridges on UCW-supported chains (Arc -> Base)', async () => {
    vi.mocked(executeUcwBridgeTransfer).mockResolvedValue({
      burnTxHash: BURN_HASH,
      sourceExplorerUrl: `https://arcscan.app/tx/${BURN_HASH}`,
      destDomain: 6,
      amount: '10',
      mintRecipient: WALLET,
    })

    const receipt = await executeCopilotBridgeAction(
      {
        actionPayload: {
          type: 'interactive_bridge',
          title: 'Bridge 10 USDC',
          data: { amount: 10, fromChain: 'Arc', toChain: 'Base' },
        },
        activeWallet: WALLET,
        networkMode: 'mainnet',
        ucwHandlers: {
          authSource: 'ucw',
          executeUcwContract: vi.fn(),
        },
        startTime: Date.now(),
      },
      { isActive: false }
    )

    expect(receipt.status).toBe('PENDING')
    expect(executeUcwBridgeTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceChain: 'Arc',
        destChain: 'Base',
        mode: 'mainnet',
        amount: '10',
      })
    )
  })
})

describe('a bridge that stops after its burn is pending, not failed', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    readBalance.mockResolvedValue(10_000_000_000n)
    vi.mocked(getEphemeralSessionAccount).mockReturnValue(null)
    vi.mocked(createViemAdapter).mockResolvedValue({ kind: 'metamask-provider-adapter' } as any)
  })

  const run = (ucwHandlers?: any) =>
    executeCopilotBridgeAction({
      actionPayload: { type: 'interactive_bridge', title: '', data: { amount: 10, fromChain: 'Arc', toChain: 'Base' } },
      activeWallet: WALLET, provider: { request: vi.fn() }, startTime: 0, networkMode: 'mainnet', ucwHandlers,
    } as any, { isActive: false } as any)
  const steps = (burn: string) => [
    { name: 'burn', state: burn, txHash: BURN_HASH },
    { name: 'mint', state: 'error', errorMessage: 'attestation timeout' },
  ]
  const expectPending = (receipt: any, title: string) => {
    expect(receipt).toMatchObject({ status: 'PENDING', sourceTxHash: BURN_HASH, title: expect.stringContaining(title) })
    expect(addTransaction).toHaveBeenCalledWith(expect.objectContaining({ txHash: BURN_HASH, status: 'pending', userAddress: WALLET }))
  }

  it('when the kit returns an error result', async () => {
    vi.mocked(executeBridge).mockResolvedValue({ state: 'error', steps: steps('success') } as any)
    expectPending(await run(), 'Source Burn Confirmed')
  })

  it('when the kit throws', async () => {
    vi.mocked(executeBridge).mockRejectedValue(Object.assign(new Error('x'), { bridgeResult: { steps: steps('success') } }))
    expectPending(await run(), 'Source Burn Confirmed')
  })

  it('when a Circle wallet burn is sent but unconfirmed, without calling it confirmed', async () => {
    vi.mocked(executeUcwBridgeTransfer).mockRejectedValue(Object.assign(new Error('x'), { burnTxHash: BURN_HASH }))
    expectPending(await run({ authSource: 'ucw', executeUcwContract: vi.fn() }), 'Source Transaction Pending')
  })

  it('but a burn that failed is a failure', async () => {
    vi.mocked(executeBridge).mockResolvedValue({ state: 'error', steps: steps('error') } as any)
    expect(await run()).toMatchObject({ status: 'FAILED' })
    expect(addTransaction).not.toHaveBeenCalled()
  })
})

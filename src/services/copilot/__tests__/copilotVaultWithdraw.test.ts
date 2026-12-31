import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics } from 'viem'

const mocks = vi.hoisted(() => ({
  read: vi.fn(), wait: vi.fn(), userOp: vi.fn(), history: vi.fn(), msca: null as string | null,
}))
vi.mock('../../rpc', () => ({
  getResilientPublicClient: () => ({ readContract: mocks.read, waitForTransactionReceipt: mocks.wait, estimateContractGas: async () => 200_000n }),
}))
vi.mock('../../arcGasService', async (original) => ({
  ...(await original<typeof import('../../arcGasService')>()),
  resolveArcActualFeeUsdc: async () => ({ feeUsdc: 0.001 }),
  getDynamicArcGasOptions: async () => ({ maxFeePerGas: 25_000_000_000n, source: 'rpc' }),
}))
vi.mock('../../modularWalletService', async () => ({
  arcTestnetChain: (await import('../../../config/arcChain')).arcTestnet,
  sendModularUserOperation: mocks.userOp,
  getStoredMscaAddress: () => mocks.msca,
}))
vi.mock('../../../utils/history', () => ({ addTransaction: mocks.history }))

import { POOL_CONTRACTS, YIELD_VAULT_ABI } from '../../../config/poolsConfig'
import type { CopilotActionPayload } from '../../../types/marketplace'
import { executeDirectCopilotAction } from '../../copilotExecutionService'
import { attachLiveQuote } from '../../llmService'
import { getCopilotVaultWithdrawQuote } from '../copilotVaultWithdrawQuote'

const WALLET = '0x1111111111111111111111111111111111111111'
const OTHER = '0x2222222222222222222222222222222222222222'
const HASH = `0x${'ab'.repeat(32)}` as const
const BALANCE = 100_000_000_000n // 100 af-USDC (9 decimals)

/** 1 af-USDC = 1.06 USDC, with the vault's own rounding directions. */
let rate = 106n
const redeem = (shares: bigint) => (shares * rate) / 100_000n
const withdraw = (assets: bigint) => (assets * 100_000n + rate - 1n) / rate
function mockVault(balance = BALANCE) {
  mocks.read.mockImplementation(async ({ functionName, args }: any) =>
    functionName === 'balanceOf' ? balance : functionName === 'previewRedeem' ? redeem(args[0]) : withdraw(args[0]))
}

const quote = (withdrawMode: 'percent' | 'usdc' | 'shares', withdrawValue: string) =>
  getCopilotVaultWithdrawQuote({ walletAddress: WALLET, withdrawMode, withdrawValue, slippageBps: 50 })

async function card(withdrawValue = '50'): Promise<CopilotActionPayload> {
  const result = await quote('usdc', withdrawValue)
  if (!result.ok) throw new Error(result.error)
  return { type: 'interactive_vault_withdraw', title: '', data: { withdrawMode: 'usdc', withdrawValue, ...result.quote } }
}

function mined(shares: bigint, { owner = WALLET, receiver = WALLET, status = 'success' } = {}) {
  return {
    status, transactionHash: HASH,
    logs: [{
      address: POOL_CONTRACTS.YIELD_VAULT,
      topics: encodeEventTopics({ abi: YIELD_VAULT_ABI, eventName: 'Withdraw', args: { sender: WALLET, receiver: receiver as any, owner: owner as any } }),
      data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [redeem(shares), shares]),
    }],
  }
}

/** An injected wallet; `send` answers eth_sendTransaction. */
function wallet(send: () => Promise<unknown>) {
  const sent: any[] = []
  return {
    sent,
    request: async ({ method, params }: any) => {
      if (method === 'eth_chainId') return '0x4cef52'
      if (method === 'eth_sendTransaction') { sent.push(params[0]); return send() }
      throw new Error(`unexpected ${method}`)
    },
  }
}
const run = (payload: CopilotActionPayload, provider?: any, ucw?: any, mode: 'testnet' | 'mainnet' = 'testnet') =>
  executeDirectCopilotAction(payload, WALLET, provider, undefined, ucw, mode)

beforeEach(() => {
  vi.clearAllMocks()
  rate = 106n
  mocks.msca = null
  mockVault()
})

describe('vault withdrawal quote', () => {
  it('converts USDC to shares through the vault and guards the payout', async () => {
    const result = await quote('usdc', '50')
    if (!result.ok) throw new Error(result.error)
    const shares = withdraw(50_000_000n)
    expect(result.quote).toMatchObject({ amountDecimal: '50', sharesRaw: String(shares), positionUsdc: '106', minAssets: '49.75' })
    expect(Number(result.quote.sharesDecimal)).toBeCloseTo(47.17, 2)
  })

  it('takes exactly the whole balance for 100% and for the full USDC position', async () => {
    for (const result of [await quote('percent', '100'), await quote('usdc', '106')]) {
      expect(result).toMatchObject({ ok: true, quote: { sharesRaw: String(BALANCE), withdrawPercent: 100 } })
    }
  })

  it('treats af-USDC as shares, not as USDC', async () => {
    expect(await quote('shares', '50')).toMatchObject({ ok: true, quote: { sharesRaw: '50000000000', amountDecimal: '53' } })
  })

  it('never shrinks a request that is larger than the position', async () => {
    expect(await quote('usdc', '106.01')).toMatchObject({ ok: false, error: expect.stringContaining('106 USDC') })
    expect(await quote('shares', '101')).toMatchObject({ ok: false })
  })

  it('refuses an empty, dust or unreadable position', async () => {
    expect((await quote('usdc', '0.000001')).ok).toBe(false)
    mockVault(0n)
    expect((await quote('percent', '100')).ok).toBe(false)
    mocks.read.mockRejectedValue(new Error('rpc'))
    expect(await quote('percent', '100')).toMatchObject({ ok: false, error: expect.stringContaining('unavailable') })
  })

  it('attaches the quote to the chat card and drops the card when it cannot be quoted', async () => {
    const draft = { message: 'm', actionPayload: { type: 'interactive_vault_withdraw', title: '', data: { withdrawMode: 'usdc', withdrawValue: '50', slippageBps: 50 } } as CopilotActionPayload }
    expect((await attachLiveQuote(draft, WALLET)).actionPayload?.data).toMatchObject({ amount: 50, minAssetsRaw: '49750000' })
    expect((await attachLiveQuote(draft)).actionPayload).toBeUndefined()
  })
})

describe('vault withdrawal execution', () => {
  it('redeems exactly the approved shares to the connected wallet and reports the paid amount', async () => {
    const payload = await card()
    const shares = BigInt(payload.data!.sharesRaw)
    mocks.wait.mockResolvedValue(mined(shares))
    const provider = wallet(async () => HASH)
    const receipt = await run(payload, provider)

    expect(provider.sent).toHaveLength(1)
    expect(provider.sent[0].to.toLowerCase()).toBe(POOL_CONTRACTS.YIELD_VAULT.toLowerCase())
    expect(decodeFunctionData({ abi: YIELD_VAULT_ABI, data: provider.sent[0].data })).toEqual({
      functionName: 'redeemWithMinAssets', args: [shares, WALLET, WALLET, 49_750_000n],
    })
    expect(receipt).toMatchObject({ status: 'SUCCESS', actionType: 'withdraw', receivedAmountA: '50', lpTokenSymbol: 'af-USDC', txHash: HASH })
    expect(mocks.history).toHaveBeenCalledWith(expect.objectContaining({ poolId: 'usdc-yield-vault', amount: '50', status: 'success' }))
  })

  it('raises the minimum with the price but never lowers it', async () => {
    const payload = await card()
    mocks.wait.mockResolvedValue(null)
    rate = 110n
    const provider = wallet(async () => HASH)
    await run(payload, provider)
    const { args } = decodeFunctionData({ abi: YIELD_VAULT_ABI, data: provider.sent[0].data })
    expect((args as any)[3]).toBeGreaterThan(49_750_000n)
  })

  it.each([
    ['the price fell below the approved minimum', () => { rate = 100n }],
    ['the wallet holds fewer shares', () => mockVault(1_000n)],
    ['the position cannot be read', () => mocks.read.mockRejectedValue(new Error('rpc'))],
  ])('asks for no signature when %s', async (_name, change) => {
    const payload = await card()
    change()
    const provider = wallet(async () => HASH)
    expect((await run(payload, provider)).status).toBe('FAILED')
    expect(provider.sent).toHaveLength(0)
  })

  it('refuses a card without a live quote, and any Mainnet run', async () => {
    const provider = wallet(async () => HASH)
    const payload = await card()
    expect((await run({ ...payload, data: { withdrawMode: 'usdc', withdrawValue: '50' } }, provider)).status).toBe('FAILED')
    expect((await run(payload, provider, undefined, 'mainnet')).status).toBe('FAILED')
    expect(provider.sent).toHaveLength(0)
  })

  it('is pending, not successful, until the matching Withdraw event is proven', async () => {
    const payload = await card()
    const shares = BigInt(payload.data!.sharesRaw)
    for (const outcome of [null, mined(shares, { owner: OTHER }), mined(shares, { receiver: OTHER }), mined(shares + 1n)]) {
      mocks.wait.mockResolvedValue(outcome)
      expect(await run(payload, wallet(async () => HASH))).toMatchObject({ status: 'PENDING', txHash: HASH })
    }
    expect(mocks.history).not.toHaveBeenCalled()
  })

  it('separates a revert, a rejection and a lost wallet connection', async () => {
    const payload = await card()
    mocks.wait.mockResolvedValue(mined(1n, { status: 'reverted' }))
    expect(await run(payload, wallet(async () => HASH))).toMatchObject({ status: 'FAILED', txHash: HASH })
    const reject = async () => { throw Object.assign(new Error('User rejected the request.'), { code: 4001 }) }
    expect(await run(payload, wallet(reject))).toMatchObject({ status: 'CANCELED', title: 'Vault Withdrawal Cancelled' })
    expect((await run(payload, wallet(async () => { throw new Error('connection lost') }))).status).toBe('PENDING')
  })

  it('signs with the Circle wallet and keeps an unpublished hash pending', async () => {
    const payload = await card()
    const shares = String(payload.data!.sharesRaw)
    const executeUcwContract = vi.fn(async (_params: any): Promise<any> => ({ success: true, txHash: 'pending_1' }))
    const ucw = { authSource: 'ucw', executeUcwContract }
    expect(await run(payload, undefined, ucw)).toMatchObject({ status: 'PENDING', txHash: '' })
    expect(executeUcwContract).toHaveBeenCalledWith({
      contractAddress: POOL_CONTRACTS.YIELD_VAULT, blockchain: 'ARC-TESTNET',
      abiFunctionSignature: 'redeemWithMinAssets(uint256,address,address,uint256)',
      abiParameters: [shares, WALLET, WALLET, '49750000'],
    })
    executeUcwContract.mockResolvedValue({ success: true, txHash: HASH })
    mocks.wait.mockResolvedValue(mined(BigInt(shares)))
    expect((await run(payload, undefined, ucw)).status).toBe('SUCCESS')
  })

  it('signs with the passkey wallet and keeps an unconfirmed operation pending', async () => {
    const payload = await card()
    mocks.msca = WALLET
    const passkey = { authSource: 'passkey' }
    mocks.userOp.mockResolvedValue({ success: false, userOpHash: '0xop', failed: false, error: 'pending' })
    expect(await run(payload, undefined, passkey)).toMatchObject({ status: 'PENDING', userOpHash: '0xop' })
    mocks.userOp.mockResolvedValue({ success: false, userOpHash: '0xop', failed: true, error: 'UserOperation was included but reverted on-chain.' })
    expect((await run(payload, undefined, passkey)).status).toBe('FAILED')
  })
})

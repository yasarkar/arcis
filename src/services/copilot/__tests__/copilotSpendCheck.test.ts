import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { readContract, getBalance, clientFor, session } = vi.hoisted(() => ({
  readContract: vi.fn(),
  getBalance: vi.fn(),
  clientFor: vi.fn(),
  session: { account: null as null | { address: string }, allowed: true, autoExecute: true, balance: 0 },
}))
vi.mock('../../rpc/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../rpc/index.js')>()),
  getResilientPublicClient: (chain: unknown) => { clientFor(chain); return { readContract, getBalance, getGasPrice: async () => 1_000_000_000n } },
}))
vi.mock('../../sessionEnclaveService.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../sessionEnclaveService.js')>()),
  getEphemeralSessionAccount: () => session.account,
  fetchEnclaveUsdcBalance: async () => session.balance,
}))
vi.mock('../../sessionKeyService.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../sessionKeyService.js')>()),
  verifySessionLimits: () => ({ allowed: session.allowed }),
  getSessionKeyConfig: () => ({ isActive: Boolean(session.account), autoExecute: session.autoExecute, sessionPublicKey: session.account?.address }),
}))

// The approval and the burn cost 0.0108 USDC on Arc; other chains keep the real estimate.
vi.mock('../../gasReserve.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../gasReserve.js')>()
  return {
    ...actual,
    estimateNativeGasReserveWei: async (input: Parameters<typeof actual.estimateNativeGasReserveWei>[0]) =>
      input.chainKey.startsWith('Arc')
        ? { reserveWei: input.gasLimit * 45_000_000_000n, nativeDecimals: 18, nativeSymbol: 'USDC' }
        : actual.estimateNativeGasReserveWei(input),
  }
})

import { checkBridgeDraft } from '../copilotSpendCheck'
import { attachLiveQuote, parseLocalIntentFallback } from '../../llmService'
import { bridgeActionWarnings } from '../../../utils/copilotActionWarnings'
import { readMainnetCardBalance } from '../copilotMainnetStatus'

const WALLET = '0x1111111111111111111111111111111111111111'
const TO = '0x2222222222222222222222222222222222222222'
const portfolio = (liquidUsdc: number) => ({ walletAddress: WALLET, liquidUsdc, liquidEurc: 0, liquidWeth: 0, liquidCirBtc: 0 }) as any
const quote = (prompt: string, liquidUsdc: number) =>
  attachLiveQuote(parseLocalIntentFallback(prompt, WALLET, undefined, undefined, portfolio(liquidUsdc)), WALLET, portfolio(liquidUsdc))

beforeEach(() => {
  readContract.mockReset()
  clientFor.mockClear()
  Object.assign(session, { account: null, allowed: true, autoExecute: true, balance: 0 })
})

describe('15. a transfer is checked on the chain it leaves from', () => {
  it('uses the Base Sepolia balance and fee, not the Arc ones', async () => {
    readContract.mockResolvedValue(20_000_000n)
    const result = await quote(`send 5 USDC to ${TO} on Base Sepolia`, 3)
    expect(clientFor).toHaveBeenCalledWith('Base_Sepolia')
    expect(result.actionPayload?.data).toMatchObject({ amount: 5, chain: 'Base_Sepolia' })
    expect(result.actionPayload?.data?.networkFee).toMatch(/^~0\.\d+ ETH$/)
    expect(result.actionPayload?.data?.estimatedFeeUsdc).toBeUndefined()
  })

  it('refuses it when that chain holds too little, even if Arc holds enough', async () => {
    readContract.mockResolvedValue(1_500_000n)
    const result = await quote(`send 5 USDC to ${TO} on Base Sepolia`, 500)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('You have 1.5 USDC available on Base Sepolia')
  })

  it('reads the coin itself for native ETH, and keeps its network fee', async () => {
    // 1 gwei for a plain transfer; exactly the amount is not enough, because ETH pays the fee too.
    getBalance.mockResolvedValue(10n ** 15n)
    const short = await quote(`send 0.001 ETH to ${TO} on Base Sepolia`, 3)
    expect(short.actionPayload).toBeUndefined()
    expect(short.message).toContain('The network fee is paid in ETH too')
    getBalance.mockResolvedValue(2n * 10n ** 15n)
    const enough = await quote(`send 0.001 ETH to ${TO} on Base Sepolia`, 3)
    expect(enough.actionPayload?.data).toMatchObject({ tokenSymbol: 'ETH', chain: 'Base_Sepolia', networkFee: expect.stringMatching(/ ETH$/) })
    expect(readContract).not.toHaveBeenCalled()
  })

  it('says so when that balance cannot be read', async () => {
    readContract.mockRejectedValue(new Error('rpc down'))
    const result = await quote(`send 5 USDC to ${TO} on Base Sepolia`, 3)
    expect(result.actionPayload?.data?.amount).toBe(5)
    expect(result.message).toContain('Bakiye denetlenemedi')
  })
})

describe('16. vault deposits and bridges are checked too', () => {
  it.each(['deposit 5000 USDC into vault', 'bridge 5000 USDC to Base'])('refuses an amount the wallet does not hold: %s', async (prompt) => {
    readContract.mockResolvedValue(3_000_000n)
    const result = await quote(prompt, 3)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('Yetersiz bakiye')
  })

  it.each(['deposit 2 USDC into vault', 'bridge 2 USDC to Base'])('keeps an affordable draft without another read: %s', async (prompt) => {
    const result = await quote(prompt, 3)
    expect(result.actionPayload?.data?.amount).toBe(2)
    expect(readContract).not.toHaveBeenCalled()
  })

  it('reads the source chain of a bridge that starts outside Arc', async () => {
    readContract.mockResolvedValue(1_000_000n)
    const result = await quote('bridge 5 USDC from Base to Arc', 500)
    expect(clientFor).toHaveBeenCalledWith('Base_Sepolia')
    expect(result.actionPayload).toBeUndefined()
  })

  it('does not treat a failed snapshot read (0) as an empty wallet', async () => {
    readContract.mockResolvedValue(10_000_000n)
    expect((await quote('deposit 5 USDC into vault', 0)).actionPayload?.data?.amount).toBe(5)
    readContract.mockRejectedValue(new Error('rpc down'))
    const unknown = await quote('deposit 5 USDC into vault', 0)
    expect(unknown.actionPayload?.data?.amount).toBe(5)
    expect(unknown.message).toContain('Bakiye denetlenemedi')
  })

  it('counts a funded session account only within its limits', async () => {
    readContract.mockResolvedValue(3_000_000n)
    Object.assign(session, { account: { address: TO }, balance: 50 })
    expect((await quote('deposit 20 USDC into vault', 3)).actionPayload?.data?.amount).toBe(20)
    session.allowed = false
    expect((await quote('deposit 20 USDC into vault', 3)).actionPayload).toBeUndefined()
  })

  it('lets the Mainnet bridge card warn with the balance of its own source chain', async () => {
    readContract.mockResolvedValue(1_000_000n)
    const draft = parseLocalIntentFallback('bridge 5 USDC from Base to Arc', WALLET, undefined, undefined, portfolio(500), undefined, 'mainnet')
    const balances = await readMainnetCardBalance(draft.actionPayload!, WALLET)
    expect(clientFor).toHaveBeenLastCalledWith('Base')
    expect(bridgeActionWarnings({ amount: 5, balances })).toEqual([
      expect.objectContaining({ message: 'This is more than your USDC balance.' }),
    ])
    expect(bridgeActionWarnings({ amount: 5, balances: null })).toEqual([])
  })
})

describe('a bridge card opens only when its fees can be paid too', () => {
  beforeEach(() => {
    for (const mode of ['TESTNET', 'MAINNET']) {
      vi.stubEnv(`VITE_${mode}_BRIDGE_FEE_ENABLED`, 'true')
      vi.stubEnv(`VITE_${mode}_BRIDGE_FEE_RECIPIENT`, '0x9999999999999999999999999999999999999999')
      vi.stubEnv(`VITE_${mode}_BRIDGE_FEE_BPS`, '5')
      vi.stubEnv(`VITE_${mode}_BRIDGE_FEE_MIN_USDC`, '0.1')
      vi.stubEnv(`VITE_${mode}_BRIDGE_FEE_MAX_USDC`, '1')
    }
  })
  afterEach(() => vi.unstubAllEnvs())
  const draft = (fromChain?: string) => ({
    message: 'Prepared.',
    actionPayload: { type: 'interactive_bridge' as const, title: '', data: { amount: 10, toChain: 'Base', ...(fromChain ? { fromChain } : {}) } },
  })

  it.each([
    ['testnet', undefined, 'evm', 10_110_800n], ['mainnet', undefined, 'evm', 10_110_800n],
    // Circle UCW pays no platform fee; outside Arc the gas is not USDC.
    ['mainnet', 'Arc', 'ucw', 10_010_800n], ['mainnet', 'Ethereum', 'evm', 10_100_000n], ['mainnet', 'Ethereum', 'ucw', 10_000_000n],
  ] as const)('%s from %s with %s needs %s units', async (mode, from, authSource, needed) => {
    readContract.mockResolvedValue(needed)
    const input = draft(from)
    expect(await checkBridgeDraft(input, WALLET, mode, authSource)).toBe(input)
    readContract.mockResolvedValue(needed - 1n)
    const refused = await checkBridgeDraft(input, WALLET, mode, authSource)
    expect(refused.actionPayload).toBeUndefined()
    expect(refused.message).toContain('Yetersiz bakiye')
  })

  it('names the total and each fee', async () => {
    readContract.mockResolvedValue(10_000_000n)
    const { message } = await checkBridgeDraft(draft(), WALLET, 'testnet', 'evm')
    expect(message).toContain('You have 10 USDC available')
    expect(message).toContain('needs 10.1108 USDC: 10 USDC plus the 0.10 USDC platform fee and the ~0.0108 USDC network fee')
    expect(message).toContain('ücretlerle birlikte 10.1108 USDC')
  })

  it('counts a session account that can pay the amount and both fees', async () => {
    readContract.mockResolvedValue(0n)
    Object.assign(session, { account: { address: TO }, balance: 10.1108 })
    expect((await checkBridgeDraft(draft(), WALLET, 'testnet', 'ucw')).actionPayload).toBeDefined()
    session.balance = 10.1107
    expect((await checkBridgeDraft(draft(), WALLET, 'testnet', 'ucw')).actionPayload).toBeUndefined()
  })

  it('keeps the card when the balance cannot be read, and says so once', async () => {
    readContract.mockRejectedValue(new Error('rpc down'))
    const first = await checkBridgeDraft(draft(), WALLET, 'mainnet', 'evm')
    expect(first.actionPayload).toBeDefined()
    expect(first.message).toContain('Bakiye denetlenemedi')
    expect(await checkBridgeDraft(first, WALLET, 'mainnet', 'evm')).toBe(first)
  })
})

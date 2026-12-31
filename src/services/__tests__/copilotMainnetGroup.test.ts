import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeAbiParameters, encodeEventTopics, erc20Abi, parseUnits } from 'viem'

const mocks = vi.hoisted(() => ({ receipt: vi.fn(), history: vi.fn(), balance: vi.fn(), native: vi.fn() }))
vi.mock('../copilot/copilotCommon', async (original) => ({
  ...(await original<typeof import('../copilot/copilotCommon')>()),
  getVerifiedArcReceipt: mocks.receipt,
  verifyNativeTransfer: mocks.native,
}))
vi.mock('../../utils/history', () => ({ addTransaction: mocks.history }))
vi.mock('../mainnetSwapService', async (original) => ({
  ...(await original<typeof import('../mainnetSwapService')>()),
  fetchMainnetSwapNetworkBalance: mocks.balance,
}))

import { POST as postCopilot } from '../../../api/_routes/copilot'
import { getNetwork } from '../../config/networks/networkRegistry'
import type { CopilotActionPayload, CopilotMessage } from '../../types/marketplace'
import type { InlineExecutionReceipt } from '../../types/sessionKey'
import { readMainnetCardBalance, settleMainnetPendingReceipt } from '../copilot/copilotMainnetStatus'
import { parseLocalIntentFallback, queryArcisLLM } from '../llmService'

const WALLET = '0x1111111111111111111111111111111111111111'
const TO = '0x2222222222222222222222222222222222222222'
const HASH = `0x${'ab'.repeat(32)}`

const parse = (prompt: string, history?: CopilotMessage[]) =>
  parseLocalIntentFallback(prompt, WALLET, undefined, history, undefined, undefined, 'mainnet')
const draft = (type: string, data: Record<string, unknown>): CopilotMessage[] => [{
  id: 'd', role: 'assistant', content: 'Prepared.', timestamp: 0,
  actionPayload: { type, title: '', draftId: 'd', revision: 1, data } as CopilotActionPayload,
}]
const baseSwap = () => draft('interactive_swap', {
  fromToken: 'USDC', toToken: 'ETH', amount: 100, amountDecimal: '100', slippageBps: 70, chain: 'Base', fromChain: 'Base',
  network: 'Base', networkMode: 'mainnet', minReceived: '0.03', toAmountMin: '30000000000000000',
})

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('Turkish Mainnet swaps', () => {
  it.each([
    ["100 USDC'yi EURC'ye çevir", 'Arc', 'USDC', 'EURC'],
    ["Base'de 100 USDC'yi ETH'ye çevir", 'Base', 'USDC', 'ETH'],
    ["Arbitrum ağında 0,5 WETH'i USDC'ye çevir", 'Arbitrum', 'WETH', 'USDC'],
    ['100 usdcyi eurcye çevir', 'Arc', 'USDC', 'EURC'],
    ["EURC'ye 100 USDC çevir", 'Arc', 'USDC', 'EURC'],
    ["Base'de 100 USDC verip ETH al", 'Base', 'USDC', 'ETH'],
    ["Base'de 100 USDC ile ETH al", 'Base', 'USDC', 'ETH'],
    ["Base'de 100 USDC'ye ETH al", 'Base', 'USDC', 'ETH'],
    ["Base'de 1 ETH'yi USDC'ye sat", 'Base', 'ETH', 'USDC'],
    ['swap 100 USDC to ETH on Base', 'Base', 'USDC', 'ETH'],
    ['buy ETH with 100 USDC on Base', 'Base', 'USDC', 'ETH'],
  ])('%s', (prompt, chain, fromToken, toToken) => {
    expect(parse(prompt).actionPayload?.data).toMatchObject({ chain, fromToken, toToken, networkMode: 'mainnet' })
  })

  it.each([
    "50 EURC'yi USDC ile al",
    'Base\'de 100 USDC ETH al',
    '100 USDC çevir',
    "Tron'da 100 USDC'yi EURC'ye çevir",
    "USDC'yi EURC'ye çevir",
  ])('prepares nothing when the direction, amount or network is unclear: %s', (prompt) => {
    expect(parse(prompt).actionPayload).toBeUndefined()
  })
})

describe('Mainnet draft corrections', () => {
  it.each([
    ['make it 250', { amount: 250, amountDecimal: '250', chain: 'Base', fromToken: 'USDC', toToken: 'ETH', slippageBps: 70 }],
    ['aslında 200 olsun', { amount: 200, chain: 'Base', toToken: 'ETH' }],
    ['actually to EURC', { amount: 100, chain: 'Base', fromToken: 'USDC', toToken: 'EURC' }],
    ["ETH yerine EURC olsun", { amount: 100, chain: 'Base', toToken: 'EURC' }],
    ['change slippage to 1%', { amount: 100, chain: 'Base', slippageBps: 100 }],
    ['actually on Arbitrum', { amount: 100, chain: 'Arbitrum', fromChain: 'Arbitrum', toToken: 'ETH' }],
  ])('keeps every field the user did not name: %s', (prompt, expected) => {
    const result = parse(prompt, baseSwap())
    expect(result.actionPayload?.data).toMatchObject({ ...expected, networkMode: 'mainnet' })
    expect(result.actionPayload).toMatchObject({ draftId: 'd', revision: 2 })
    expect(result.message).not.toContain('Testnet')
    // The old minimum belongs to the old quote.
    expect(result.actionPayload?.data).not.toHaveProperty('toAmountMin')
    expect(result.actionPayload?.data).not.toHaveProperty('minReceived')
  })

  it.each(['actually from ETH to USDC', 'actually on Tron', 'actually on Arc', 'actually make it 50 ETH'])('asks instead of guessing: %s', (prompt) => {
    // Arc has no ETH; "100" was a USDC amount and must not become 100 ETH.
    expect(parse(prompt, baseSwap()).actionPayload).toBeUndefined()
  })

  it('refuses a draft that does not say which network it is on', () => {
    expect(parse('make it 250', draft('interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 100 })).actionPayload).toBeUndefined()
  })

  it('answers through both the chat client and the server without calling the model', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    vi.stubEnv('OPENROUTER_MODEL', 'test/model')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const client = await queryArcisLLM('make it 250', WALLET, baseSwap(), {} as any, undefined, 'mainnet')
    expect(client.actionPayload?.data).toMatchObject({ amount: 250, chain: 'Base', networkMode: 'mainnet' })
    const bridge = draft('interactive_bridge', { fromChain: 'Arc', toChain: 'Linea', amount: 100 })
    const revised = await queryArcisLLM('aslında 200 olsun', WALLET, bridge, {} as any, undefined, 'mainnet')
    expect(revised.actionPayload?.data).toMatchObject({ fromChain: 'Arc', toChain: 'Linea', amount: 200 })

    const response = await postCopilot(new Request('http://localhost:3000/api/copilot', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({ userPrompt: 'make it 250', walletAddress: WALLET, chatHistory: baseSwap(), networkMode: 'mainnet' }),
    }))
    const body = await response.json()
    expect(body.actionPayload?.data).toMatchObject({ amount: 250, chain: 'Base', networkMode: 'mainnet' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Mainnet card balance', () => {
  it('reads the spent token on the card network, and stays unknown when it cannot', async () => {
    mocks.balance.mockResolvedValue('12.5')
    const send = { type: 'interactive_send', title: '', data: { amount: 10, tokenSymbol: 'USDC', chain: 'Base' } } as CopilotActionPayload
    expect(await readMainnetCardBalance(send, WALLET)).toEqual({ USDC: 12.5 })
    expect(mocks.balance).toHaveBeenCalledWith('Base', WALLET, expect.objectContaining({ address: getNetwork('Base')!.tokens.USDC }))
    mocks.balance.mockResolvedValue(null)
    expect(await readMainnetCardBalance(send, WALLET)).toBeNull()
    expect(await readMainnetCardBalance({ ...send, data: { ...send.data, chain: 'Tron' } }, WALLET)).toBeNull()
  })
})

describe('pending Mainnet transactions', () => {
  const usdc = getNetwork('Base')!.tokens.USDC!
  const eurc = getNetwork('Base')!.tokens.EURC!
  const transfer = (token: string, from: string, to: string, amount: string) => ({
    address: token,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: from as any, to: to as any } }),
    data: encodeAbiParameters([{ type: 'uint256' }], [parseUnits(amount, 6)]),
  })
  const pending = (actionType: 'send' | 'swap', extra = {}): InlineExecutionReceipt => ({
    id: 'r', actionType, title: 'Pending', status: 'PENDING', txHash: HASH, userAddress: WALLET, gasUsdc: 0, settlementLatencyMs: 0,
    timestamp: 0, errorMessage: 'unconfirmed', ...extra,
  })
  const send = { type: 'interactive_send', title: '', data: { amount: 10, tokenSymbol: 'USDC', recipient: TO, chain: 'Base' } } as CopilotActionPayload
  const swap = (toToken: string) => ({ type: 'interactive_swap', title: '', data: { amount: 10, fromToken: 'USDC', toToken, chain: 'Base' } }) as CopilotActionPayload

  it('confirms a send only with the matching transfer on its own network', async () => {
    mocks.receipt.mockResolvedValue({ status: 'success', logs: [transfer(usdc, WALLET, TO, '10')] })
    expect(await settleMainnetPendingReceipt(send, pending('send'))).toMatchObject({ status: 'SUCCESS', fromChain: 'Base', amountIn: 10 })
    expect(mocks.receipt).toHaveBeenCalledWith(HASH, expect.any(String), 'Base')
    expect(mocks.history).toHaveBeenCalledWith(expect.objectContaining({ sourceChain: 'Base', networkMode: 'mainnet', amount: '10' }))

    mocks.history.mockClear()
    for (const log of [transfer(usdc, WALLET, TO, '9'), transfer(usdc, TO, TO, '10'), transfer(eurc, WALLET, TO, '10')]) {
      mocks.receipt.mockResolvedValue({ status: 'success', logs: [log] })
      expect(await settleMainnetPendingReceipt(send, pending('send'))).toBeUndefined()
    }
    expect(mocks.history).not.toHaveBeenCalled()
  })

  it('confirms native ETH by the transaction itself, never by a missing event', async () => {
    const eth = { ...send, data: { ...send.data, amount: 0.001, tokenSymbol: 'ETH' } } as CopilotActionPayload
    mocks.receipt.mockResolvedValue({ status: 'success', logs: [] })
    for (const unproven of [false, undefined]) {
      mocks.native.mockResolvedValue(unproven)
      expect(await settleMainnetPendingReceipt(eth, pending('send'))).toBeUndefined()
    }
    expect(mocks.history).not.toHaveBeenCalled()
    mocks.native.mockResolvedValue(true)
    expect(await settleMainnetPendingReceipt(eth, pending('send'))).toMatchObject({ status: 'SUCCESS', fromToken: 'ETH', amountIn: 0.001 })
    expect(mocks.native).toHaveBeenLastCalledWith(HASH, TO, 0.001, WALLET, 'Base')
  })

  it('reports the measured swap output, and leaves a native output unknown', async () => {
    mocks.receipt.mockResolvedValue({ status: 'success', logs: [transfer(eurc, TO, WALLET, '9.2')] })
    expect(await settleMainnetPendingReceipt(swap('EURC'), pending('swap'))).toMatchObject({ status: 'SUCCESS', amountOut: 9.2 })
    mocks.receipt.mockResolvedValue({ status: 'success', logs: [] })
    expect(await settleMainnetPendingReceipt(swap('EURC'), pending('swap'))).toBeUndefined()
    const native = await settleMainnetPendingReceipt(swap('ETH'), pending('swap'))
    expect(native).toMatchObject({ status: 'SUCCESS' })
    expect(native?.amountOut).toBeUndefined()
  })

  it('stays pending when unreadable, fails on a revert, and never calls an approval a swap', async () => {
    mocks.receipt.mockResolvedValue(null)
    expect(await settleMainnetPendingReceipt(send, pending('send'))).toBeUndefined()
    mocks.receipt.mockResolvedValue({ status: 'reverted', logs: [] })
    expect(await settleMainnetPendingReceipt(send, pending('send'))).toMatchObject({ status: 'FAILED', title: 'Transfer Reverted' })
    mocks.receipt.mockResolvedValue({ status: 'success', logs: [transfer(eurc, TO, WALLET, '9.2')] })
    expect(await settleMainnetPendingReceipt(swap('EURC'), pending('swap', { pendingStage: 'approval' })))
      .toMatchObject({ status: 'FAILED', title: 'Approval Confirmed — Swap Not Sent' })
    expect(mocks.history).not.toHaveBeenCalled()
  })

  it('ignores receipts without a transaction hash', async () => {
    expect(await settleMainnetPendingReceipt(send, pending('send', { txHash: '' }))).toBeUndefined()
    expect(mocks.receipt).not.toHaveBeenCalled()
  })
})

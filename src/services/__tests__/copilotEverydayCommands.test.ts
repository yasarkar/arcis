// Everyday Turkish and English sentences that Ask Arco once misread, refused or ignored (ASK-ARCO-INCELEME.md, 6–12).
// The rule behind every case: what the user wrote reaches the card exactly, and anything unclear is asked instead.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const chain = vi.hoisted(() => ({ getBalance: vi.fn(), readContract: vi.fn(), estimate: vi.fn() }))
const fee = vi.hoisted(() => ({ charged: vi.fn(() => true) }))
vi.mock('../tokenPriceService', () => ({ getLiveTokenPrices: vi.fn(async () => ({ USDC: 1, EURC: 1 })) }))
vi.mock('../portfolioContextService', () => ({
  getLivePortfolioSnapshot: vi.fn(async () => ({ liquidUsdc: 100 })),
  formatPortfolioForPrompt: vi.fn(() => ''),
}))
vi.mock('../arcGasService', async (original) => ({
  ...(await original<typeof import('../arcGasService')>()),
  getDynamicArcGasOptions: vi.fn(async () => ({ isDynamic: true, maxFeePerGas: 25_000_000_000n })),
}))
vi.mock('../swapService', () => ({ getSwapEstimate: vi.fn(async () => ({ estimatedOutput: '4.9', stopLimit: '4.8', rate: '0.98' })) }))
vi.mock('../rpc/index.js', async (original) => ({
  ...(await original<typeof import('../rpc/index.js')>()),
  getResilientPublicClient: () => chain,
}))
vi.mock('../gasReserve.js', async (original) => ({
  ...(await original<typeof import('../gasReserve.js')>()),
  estimateNativeGasReserveWei: chain.estimate,
}))
vi.mock('../../config/fees.js', async (original) => ({
  ...(await original<typeof import('../../config/fees.js')>()),
  isBridgePlatformFeeCharged: fee.charged,
  getBridgePlatformFeeValue: () => 0.1,
}))

import type { NetworkMode } from '../../config/networks/networkRegistry'
import type { CopilotActionPayload, CopilotMessage } from '../../types/marketplace'
import { parseCopilotPromptAmount, readSlippage } from '../../utils/copilotAmount'
import { classifyCopilotIntent, extractCopilotMemo, latestEditableCopilotDraft } from '../../utils/copilotIntent'
import { extractSlippageFromPrompt, parseLocalIntentFallback, queryArcisLLM } from '../llmService'
import type { PortfolioSnapshot } from '../portfolioContextService'

const WALLET = '0x1111111111111111111111111111111111111111'
const TO = '0x2222222222222222222222222222222222222222'
const OTHER = '0x3333333333333333333333333333333333333333'
const MODES: NetworkMode[] = ['testnet', 'mainnet']
const snapshot = { liquidUsdc: 100.12, liquidEurc: 100.12 } as PortfolioSnapshot

const parse = (prompt: string, history?: CopilotMessage[], mode: NetworkMode = 'testnet') =>
  parseLocalIntentFallback(prompt, WALLET, undefined, history, undefined, undefined, mode)
const draft = (type: string, data: Record<string, unknown>): CopilotMessage[] => [{
  id: 'd', role: 'assistant', content: 'Prepared.', timestamp: 0,
  actionPayload: { type, title: '', draftId: 'd', revision: 1, data } as CopilotActionPayload,
}]
/** Runs the chat path and proves no model was needed to read the message. */
const ask = async (prompt: string, history: CopilotMessage[] = [], mode: NetworkMode = 'testnet') => {
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  const result = await queryArcisLLM(prompt, WALLET, history, snapshot, undefined, mode)
  expect(fetchMock).not.toHaveBeenCalled()
  return result
}

const swapDraft = draft('interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 100, slippageBps: 50 })
const sendDraft = draft('interactive_send', { recipient: TO, amount: 10, tokenSymbol: 'USDC', chain: 'Arc_Testnet' })
const bridgeDraft = draft('interactive_bridge', { amount: 5, fromChain: 'Arc Testnet', toChain: 'Base Sepolia' })
const depositDraft = draft('interactive_deposit', { amount: 50 })
const lpRemoveDraft = draft('interactive_lp_remove', { poolId: 'usdc-eurc-stable-pool', removeMode: 'percent', removePercent: 50, slippageBps: 50 })
const vaultDraft = draft('interactive_vault_withdraw', { withdrawMode: 'usdc', withdrawValue: '20', slippageBps: 50 })
const claimDraft = draft('interactive_claim_fees', { claimScope: 'all' })
const DRAFTS = { swapDraft, sendDraft, bridgeDraft, depositDraft, lpRemoveDraft, vaultDraft, claimDraft }

beforeEach(() => {
  vi.clearAllMocks()
  fee.charged.mockReturnValue(true)
  chain.getBalance.mockResolvedValue(100_123_456_000_000_000_000n)
  chain.readContract.mockResolvedValue(100_123_456n)
  chain.estimate.mockResolvedValue({ reserveWei: 10_000_000_000_000_000n, nativeDecimals: 18, nativeSymbol: 'USDC' })
})
afterEach(() => vi.unstubAllGlobals())

describe('6. slippage is read on either side of its word', () => {
  it.each<[string, number]>([
    ['swap 10 USDC to EURC with 1% slippage', 100], ["10 USDC'yi EURC'ye %1 kayma ile çevir", 100],
    ["%2 kayma 10 USDC'yi EURC'ye çevir", 200], ['swap 10 USDC to EURC slippage 0.5%', 50],
    ['swap 10 USDC to EURC with max 2% slippage', 200], ["10 USDC'yi EURC'ye çevir, kayma en fazla %2", 200],
  ])('%s', (prompt, slippageBps) => {
    expect(parse(prompt).actionPayload?.data).toMatchObject({ fromToken: 'USDC', toToken: 'EURC', amount: 10, slippageBps })
  })

  it.each<[string, number]>([
    ['%0.75 kayma yap', 75], ['kayma %1 olsun', 100], ['toleransı %1 yap', 100], ['kaymayı %2 yap', 200],
    ['yüzde 2 kayma olsun', 200], ['change slippage to 0.25%', 25],
  ])('edits an open swap: %s', (prompt, slippageBps) => {
    expect(parse(prompt, swapDraft).actionPayload?.data).toMatchObject({ amount: 100, slippageBps })
  })

  it('asks when no number, or two of them, belong to the word', () => {
    expect(() => extractSlippageFromPrompt('swap 10 USDC to EURC with low slippage')).toThrow('Açık bir tolerans')
    expect(readSlippage('50% slippage 1%').status).toBe('unclear')
    expect(extractSlippageFromPrompt('slipped 5% yesterday', 1)).toBe(1)
  })

  it('never takes the percentage for the amount', () => {
    expect(parseCopilotPromptAmount('swap 10 USDC with 1% slippage')).toMatchObject({ amount: 10 })
    expect(parseCopilotPromptAmount('%1 kayma 10 USDC')).toMatchObject({ amount: 10 })
    expect(parseCopilotPromptAmount('kaymayı %1 yap').status).toBe('missing')
  })
})

describe('7. "all" and shares also size transfers and bridges', () => {
  it.each<[string, Record<string, unknown>]>([
    [`send all my USDC to ${TO}`, { recipient: TO, tokenSymbol: 'USDC', amountDecimal: '100.108456' }],
    [`tüm USDC'mi ${TO} adresine gönder`, { recipient: TO, tokenSymbol: 'USDC', amountDecimal: '100.108456' }],
    [`USDC'min yarısını ${TO} adresine gönder`, { recipient: TO, tokenSymbol: 'USDC', amountDecimal: '50.061728' }],
    [`send all my EURC to ${TO}`, { recipient: TO, tokenSymbol: 'EURC', amountDecimal: '100.123456' }],
    [`send half of my USDC memo "rent 5" to ${TO}`, { recipient: TO, memo: 'rent 5', amountDecimal: '50.061728' }],
    [`tüm USDC'mi ${TO} adresine gönder not: kira`, { recipient: TO, memo: 'kira', amountDecimal: '100.108456' }],
  ])('%s', async (prompt, data) => {
    expect((await ask(prompt)).actionPayload).toMatchObject({ type: 'interactive_send', data })
  })

  it.each(["tüm USDC'mi Base'e köprüle", 'bridge all my USDC to Base', "tüm USDC'mi Base'e taşı", 'send all my USDC to Base'])(
    'leaves room for the gas and the bridge fee: %s', async (prompt) => {
      expect((await ask(prompt)).actionPayload).toMatchObject({
        type: 'interactive_bridge', data: { fromChain: 'Arc Testnet', toChain: 'Base Sepolia', amountDecimal: '100.008456' },
      })
    }
  )

  it('keeps no bridge fee when none is charged', async () => {
    fee.charged.mockReturnValue(false)
    expect((await ask('bridge all my USDC to Base')).actionPayload?.data?.amountDecimal).toBe('100.108456')
  })

  it('reads the balance of the source network, not of Arc', async () => {
    chain.estimate.mockResolvedValue({ reserveWei: 1n, nativeDecimals: 18, nativeSymbol: 'ETH' })
    expect((await ask('bridge all my USDC from Base to Arc')).actionPayload?.data).toMatchObject({ fromChain: 'Base Sepolia', amountDecimal: '100.023456' })
    expect(chain.estimate).toHaveBeenLastCalledWith(expect.objectContaining({ chainKey: 'Base_Sepolia' }))
    expect((await ask(`send all my USDC to ${TO} on Base`, [], 'mainnet')).actionPayload?.data).toMatchObject({ chain: 'Base', amountDecimal: '100.123456' })
    expect(chain.estimate).toHaveBeenLastCalledWith(expect.objectContaining({ chainKey: 'Base' }))
  })

  it.each([`send everything to ${TO}`, `${TO} adresine hepsini gönder`, `send all my money to ${TO}`])('asks which token is meant: %s', async (prompt) => {
    const result = await ask(prompt)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('Hangi token')
  })

  it('prepares nothing when the balance cannot be read', async () => {
    chain.readContract.mockRejectedValue(new Error('rpc'))
    expect((await ask(`send all my USDC to ${TO}`)).actionPayload).toBeUndefined()
    expect((await ask('bridge all my USDC to Base')).actionPayload).toBeUndefined()
  })

  it('keeps the slippage that is written next to the share', async () => {
    expect((await ask("USDC'min yarısını %2 kayma ile EURC'ye çevir")).actionPayload?.data).toMatchObject({ amountDecimal: '50.061728', slippageBps: 200 })
  })
})

describe('8. the content decides between a transfer and a bridge', () => {
  it.each(MODES.flatMap((mode) => [
    [mode, `${TO} adresine 10 USDC aktar`], [mode, `10 USDC'yi ${TO} adresine taşı`], [mode, `move 10 USDC to ${TO}`],
  ] as Array<[NetworkMode, string]>))('%s, one address: %s', (mode, prompt) => {
    expect(parse(prompt, undefined, mode).actionPayload).toMatchObject({ type: 'interactive_send', data: { recipient: TO, amount: 10, tokenSymbol: 'USDC' } })
  })

  it.each<[string, string, string]>([
    ["Base'den Arc'a 5 USDC gönder", 'Base Sepolia', 'Arc Testnet'], ['transfer 5 USDC from Base to Arc', 'Base Sepolia', 'Arc Testnet'],
    ['send 5 USDC to Base', 'Arc Testnet', 'Base Sepolia'], ["Base'e 5 USDC gönder", 'Arc Testnet', 'Base Sepolia'],
    ['move 5 USDC from Arc to Base', 'Arc Testnet', 'Base Sepolia'], ["5 USDC'yi Base'e taşı", 'Arc Testnet', 'Base Sepolia'],
  ])('a network as the target: %s', (prompt, fromChain, toChain) => {
    const payload = parse(prompt).actionPayload
    expect(payload).toMatchObject({ type: 'interactive_bridge', data: { fromChain, toChain, amount: 5 } })
    expect(payload?.data).not.toHaveProperty('recipient')
  })

  it.each([
    `Arc'tan Base'e ${TO} adresine 5 USDC gönder`, `send 5 USDC from Arc to ${TO} on Base`, `send 5 USDC from Arc to Base to ${TO}`,
  ])('two networks and an address: %s', (prompt) => {
    expect(parse(prompt).actionPayload).toMatchObject({
      type: 'interactive_bridge', data: { fromChain: 'Arc Testnet', toChain: 'Base Sepolia', amount: 5, recipient: TO },
    })
  })

  it.each([`send 5 USDC to ${TO} on Base`, `Base'den ${TO} adresine 5 USDC gönder`, `Base ağında ${TO} adresine 5 USDC aktar`])(
    'one network stays a transfer: %s', (prompt) => {
      expect(parse(prompt).actionPayload).toMatchObject({ type: 'interactive_send', data: { chain: 'Base_Sepolia', recipient: TO } })
    }
  )

  it.each<[string, string]>([
    ['10 USDC aktar', 'Kime veya hangi ağa'], ['move 5 USDC', 'Kime veya hangi ağa'], ["5 USDC'yi Tron'a aktar", 'Desteklenmeyen ağ'],
    ['send 5 USDC', 'Recipient required'], ['0x1234 adresine 5 USDC aktar', 'Geçersiz alıcı'], [`${TO} ve ${OTHER} adreslerine 5 USDC aktar`, 'Hangi alıcı'],
  ])('asks when the target is missing or unusable: %s', (prompt, message) => {
    const result = parse(prompt)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain(message)
  })

  it('still refuses a transfer and a bridge in one message', () => {
    expect(classifyCopilotIntent(`send 5 USDC to ${TO} and bridge 5 USDC to Base`).kind).toBe('ambiguous')
    expect(parse('send 5 EURC from Arc to Base').actionPayload).toMatchObject({ type: 'bridge_preview', data: { tokenSymbol: 'EURC', toKey: 'Base_Sepolia' } })
  })
})

describe('9. everyday verbs', () => {
  it.each<[string, string, Record<string, unknown>]>([
    ['kasaya 50 USDC koy', 'interactive_deposit', { amount: 50 }],
    ['50 USDC faize koy', 'interactive_deposit', { amount: 50 }],
    ['invest 50 USDC', 'interactive_deposit', { amount: 50 }],
    ['50 USDC yatırım yap', 'interactive_deposit', { amount: 50 }],
    ["vault'a 50 USDC taşı", 'interactive_deposit', { amount: 50 }],
    ['move 50 USDC from the vault to my wallet', 'interactive_vault_withdraw', { withdrawMode: 'usdc', withdrawValue: '50' }],
    ['ücretlerimi talep et', 'interactive_claim_fees', { claimScope: 'all' }],
    ['ücretlerimi talep eder misin?', 'interactive_claim_fees', { claimScope: 'all' }],
    ["10 USDC'yi EURC ile değiştir", 'interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 10 }],
    ["10 EURC'yi USDC'ye değiştir", 'interactive_swap', { fromToken: 'EURC', toToken: 'USDC', amount: 10 }],
    ['change 10 USDC to EURC', 'interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 10 }],
    ['swap $100 to EURC', 'interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 100 }],
    ['swap 100$ to EURC', 'interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 100 }],
    [`${TO} adresine 5 USDC ödeme yap`, 'interactive_send', { recipient: TO, amount: 5 }],
    ['USDC/EURC havuzundan tamamen çık', 'interactive_lp_remove', { poolId: 'usdc-eurc-stable-pool', removePercent: 100 }],
  ])('%s', (prompt, type, data) => {
    expect(parse(prompt).actionPayload).toMatchObject({ type, data })
  })

  it.each(['20 USDC çek', 'withdraw 20 USDC', 'unstake 20 USDC', 'hepsini çek'])('asks where to withdraw from: %s', async (prompt) => {
    const result = await ask(prompt)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('Kasadan mı, havuzdan mı?')
  })

  it('asks how much to remove when leaving a pool', () => {
    expect(classifyCopilotIntent('USDC/EURC havuzundan çık')).toEqual({ kind: 'command', action: 'lp_remove' })
    expect(parse('USDC/EURC havuzundan çık').message).toContain('Çekilecek LP miktarını')
  })

  it.each(['musluktan USDC al', 'get USDC from faucet', 'claim faucet', 'musluktan 20 USDC çek'])('points to the Faucet button: %s', async (prompt) => {
    const testnet = await ask(prompt)
    expect(testnet.actionPayload).toBeUndefined()
    expect(testnet.message).toContain('Faucet düğmesini')
    expect((await ask(prompt, [], 'mainnet')).message).toContain('no faucet on Mainnet')
  })

  it.each(['swap $100 of EURC to USDC', `send $10 worth of EURC to ${TO}`])('does not turn dollars into another token: %s', (prompt) => {
    expect(parse(prompt).actionPayload).toBeUndefined()
  })

  it.each([
    'should I invest 50 USDC?', '50 USDC yatırım yapmalı mıyım?', 'invest 50 USDC in WETH', "vault'tan 50 USDC'yi Base'e aktar",
    "vault'tan havuza 50 USDC taşı", "havuzdan vault'a 50 USDC taşı", 'move 50 USDC from vault to pool', '50 USDC taşıma',
  ])('prepares nothing for %s', (prompt) => {
    expect(parse(prompt, swapDraft).actionPayload).toBeUndefined()
  })
})

describe('an LP amount is never a token amount', () => {
  it.each([
    'USDC/EURC havuzuna 30 LP ekle', "USDC/EURC havuzuna 30 LP'yi ekle", 'USDC/EURC havuzuna 30LP yatır', 'add 30 LP to USDC/EURC pool',
    'add 30 LP tokens to the USDC/EURC pool', 'zap 30 LP into USDC/EURC pool', 'USDC/EURC havuzuna 2,5 LP ekle', 'USDC/EURC havuzuna 30 bin LP ekle',
    'EURC/WETH havuzuna 30 LP ekle', 'USDC/EURC havuzuna 30 USDC ve 30 LP ekle',
  ])('asks for a token, even when the server suggests a card: %s', async (prompt) => {
    expect(parse(prompt).actionPayload).toBeUndefined()
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      success: true, message: 'Prepared.',
      actionPayload: { type: 'interactive_lp_deposit', title: '', data: { poolId: 'usdc-eurc-stable-pool', lpMode: 'zap', amount: 30, amountA: 30 } },
    })))
    const result = await queryArcisLLM(prompt, WALLET, [], snapshot)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('Hangi tokendan ne kadar?')
  })

  it.each<[string, number]>([
    ['USDC/EURC havuzuna 30 USDC ekle', 30], ['add 30 USDC LP to USDC/EURC pool', 30], ["USDC/EURC LP havuzuna 30 USDC yatır", 30],
    ['add 30 USDC to the 0.12% LP pool USDC/EURC', 30],
  ])('still prepares a deposit written in a token: %s', (prompt, amount) => {
    expect(parse(prompt).actionPayload).toMatchObject({ type: 'interactive_lp_deposit', data: { amount } })
  })

  it('still removes an LP amount', () => {
    expect(parse('USDC/EURC havuzundan 30 LP çek').actionPayload).toMatchObject({ type: 'interactive_lp_remove', data: { removeMode: 'lp', lpAmount: 30 } })
  })
})

describe('10. "…-me işlemi yap" names an action, it does not cancel one', () => {
  it.each<[string, string, Record<string, unknown>]>([
    ["vault'tan 20 USDC çekme işlemi yap", 'interactive_vault_withdraw', { withdrawValue: '20' }],
    ['50 USDC yatırma işlemi yap', 'interactive_deposit', { amount: 50 }],
    ['50 USDC yatırma işlemi yapmak istiyorum', 'interactive_deposit', { amount: 50 }],
    ['50 USDC yatırma işlemini başlatır mısın?', 'interactive_deposit', { amount: 50 }],
    [`${TO} adresine 10 USDC gönderme işlemi başlat`, 'interactive_send', { amount: 10, recipient: TO }],
    ["Base'e 5 USDC köprüleme işlemi yap", 'interactive_bridge', { amount: 5, toChain: 'Base Sepolia' }],
  ])('%s', (prompt, type, data) => {
    expect(parse(prompt).actionPayload).toMatchObject({ type, data })
  })

  it('asks for the recipient instead of cancelling', () => {
    expect(parse('10 USDC gönderme işlemi başlat').message).toContain('Recipient required')
    expect(classifyCopilotIntent('10 USDC gönderme işlemi').kind).toBe('ambiguous')
  })

  it.each([
    '50 USDC yatırma', '50 USDC yatırma işlemi yapma', '50 USDC yatırma işlemini başlatma', '50 USDC yatırma işlemini iptal et',
    '50 USDC yatırma işlemi yapmak istemiyorum', '50 USDC yatırma işlemi yapılmasın', 'stop', 'stop the swap',
  ])('still cancels: %s', (prompt) => {
    expect(classifyCopilotIntent(prompt).kind).toBe('cancel')
    expect(parse(prompt, depositDraft).actionPayload).toBeUndefined()
  })

  it.each(['stop loss nedir?', 'what is a stop-loss?', 'çekme işlemi güvenli mi?', 'para yatırma işlemi nasıl yapılır?'])('is a question: %s', (prompt) => {
    expect(classifyCopilotIntent(prompt)).toMatchObject({ kind: 'read-only', question: true })
  })
})

describe('11. one new value edits the open draft and nothing else', () => {
  it.each<[keyof typeof DRAFTS, string, Record<string, unknown>]>([
    ['sendDraft', 'change network to Ethereum', { chain: 'Ethereum_Sepolia', tokenSymbol: 'USDC', amount: 10, recipient: TO }],
    ['sendDraft', 'Ethereum ağı olsun', { chain: 'Ethereum_Sepolia', tokenSymbol: 'USDC', amount: 10, recipient: TO }],
    ['sendDraft', `alıcıyı ${OTHER} yap`, { recipient: OTHER, amount: 10, chain: 'Arc_Testnet' }],
    ['sendDraft', `change recipient to ${OTHER}`, { recipient: OTHER, amount: 10 }],
    ['sendDraft', 'EURC yap', { tokenSymbol: 'EURC', amount: 10, recipient: TO }],
    ['sendDraft', 'make it EURC', { tokenSymbol: 'EURC', amount: 10, recipient: TO }],
    ['sendDraft', 'not: kira', { memo: 'kira', amount: 10, recipient: TO }],
    ['sendDraft', 'memo: rent', { memo: 'rent', amount: 10, recipient: TO }],
    ['sendDraft', 'change memo to rent', { memo: 'rent', amount: 10, recipient: TO }],
    ['bridgeDraft', 'Arbitrum olsun', { fromChain: 'Arc Testnet', toChain: 'Arbitrum Sepolia', amount: 5 }],
    ['bridgeDraft', 'make it Arbitrum', { fromChain: 'Arc Testnet', toChain: 'Arbitrum Sepolia', amount: 5 }],
    ['bridgeDraft', 'change source to Polygon', { fromChain: 'Polygon PoS Amoy', toChain: 'Base Sepolia', amount: 5 }],
    ['bridgeDraft', 'kaynak Polygon olsun', { fromChain: 'Polygon PoS Amoy', toChain: 'Base Sepolia', amount: 5 }],
    ['lpRemoveDraft', '%25 yap', { removeMode: 'percent', removePercent: 25 }],
    ['lpRemoveDraft', 'make it 25%', { removeMode: 'percent', removePercent: 25 }],
    ['lpRemoveDraft', 'change it to all', { removeMode: 'percent', removePercent: 100 }],
    ['lpRemoveDraft', 'hepsi olsun', { removeMode: 'percent', removePercent: 100 }],
    ['vaultDraft', '30 yap', { withdrawMode: 'usdc', withdrawValue: '30', slippageBps: 50 }],
    ['vaultDraft', 'make it 30', { withdrawMode: 'usdc', withdrawValue: '30', slippageBps: 50 }],
    ['vaultDraft', '%50 yap', { withdrawMode: 'percent', withdrawValue: '50', slippageBps: 50 }],
    ['vaultDraft', 'make it all', { withdrawMode: 'percent', withdrawValue: '100', slippageBps: 50 }],
    ['claimDraft', 'sadece USDC/EURC olsun', { claimScope: 'single', poolId: 'usdc-eurc-stable-pool' }],
    ['claimDraft', 'only USDC/EURC', { claimScope: 'single', poolId: 'usdc-eurc-stable-pool' }],
    ['swapDraft', 'ters çevir, 50 olsun', { fromToken: 'EURC', toToken: 'USDC', amount: 50 }],
    ['swapDraft', 'reverse it, make it 50', { fromToken: 'EURC', toToken: 'USDC', amount: 50 }],
  ])('%s: %s', (name, prompt, data) => {
    expect(parse(prompt, DRAFTS[name]).actionPayload).toMatchObject({ draftId: 'd', revision: 2, data })
    expect(parse(prompt).actionPayload).toBeUndefined()
  })

  it.each<[keyof typeof DRAFTS, string, string]>([
    ['depositDraft', 'hepsi olsun', '100.108456'], ['depositDraft', 'make it all', '100.108456'],
    ['sendDraft', 'hepsi olsun', '100.108456'], ['bridgeDraft', 'make it all', '100.008456'],
    ['swapDraft', 'yarısı olsun', '50.061728'], ['swapDraft', 'make it half', '50.061728'], ['swapDraft', '%25 yap', '25.030864'],
  ])('%s: %s takes the share of the live balance', async (name, prompt, amountDecimal) => {
    const result = await ask(prompt, DRAFTS[name])
    expect(result.actionPayload).toMatchObject({ draftId: 'd', revision: 2, data: { amountDecimal } })
    expect(result.message).toContain('100.123456')
  })

  it('deposits everything for "tamamını yatır"', async () => {
    expect((await ask('tamamını yatır', depositDraft)).actionPayload).toMatchObject({ type: 'interactive_deposit', data: { amountDecimal: '100.108456' } })
  })

  it.each(['ters çevir', 'reverse it'])('asks for the amount of the other token instead of reusing the number: %s', (prompt) => {
    for (const mode of MODES) {
      const history = draft('interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 100, slippageBps: 50, chain: mode === 'mainnet' ? 'Arc' : undefined })
      const result = parse(prompt, history, mode)
      expect(result.actionPayload).toBeUndefined()
      expect(result.message).toContain('Ne kadar EURC')
    }
  })

  it.each<[keyof typeof DRAFTS, string]>([
    ['swapDraft', 'not: kira'], ['swapDraft', `alıcıyı ${OTHER} yap`], ['bridgeDraft', 'memo: rent'], ['depositDraft', 'Base olsun'],
    ['depositDraft', 'kayma %1 olsun'], ['sendDraft', 'kayma %1 olsun'], ['vaultDraft', `alıcıyı ${OTHER} yap`], ['lpRemoveDraft', 'Base ağı olsun'],
    ['swapDraft', '30 LP yap'], ['sendDraft', '30 LP yap'], ['depositDraft', 'make it 30 LP'], ['vaultDraft', '30 LP yap'], ['bridgeDraft', '30 LP yap'],
  ])('names a field the card does not have instead of ignoring it: %s, %s', (name, prompt) => {
    const result = parse(prompt, DRAFTS[name])
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('Nothing was changed')
  })

  it.each<[keyof typeof DRAFTS, string]>([
    ['swapDraft', 'set a stop loss at 5%'], ['lpRemoveDraft', 'set a stop loss at 5%'], ['claimDraft', '5 yap'], ['claimDraft', 'EURC olsun'],
    ['sendDraft', 'hayırlı olsun'], ['sendDraft', 'Ethereum olsun'],
  ])('does not guess: %s, %s', async (name, prompt) => {
    expect(parse(prompt, DRAFTS[name]).actionPayload).toBeUndefined()
  })

  it('asks whether a bare number on a percentage card is a percentage', () => {
    const percentDraft = draft('interactive_vault_withdraw', { withdrawMode: 'percent', withdrawValue: '50', slippageBps: 50 })
    expect(parse('30 yap', percentDraft).actionPayload).toBeUndefined()
    expect(parse('30 yap', percentDraft).message).toContain('%30')
    expect(parse('30 USDC yap', percentDraft).actionPayload?.data).toMatchObject({ withdrawMode: 'usdc', withdrawValue: '30' })
    expect(parse('30 yap', lpRemoveDraft).actionPayload).toBeUndefined()
    expect(parse('30 LP yap', lpRemoveDraft).actionPayload?.data).toMatchObject({ removeMode: 'lp', lpAmount: 30 })
  })

  it('treats an address inside a memo as text, and keeps apostrophes', () => {
    expect(parse(`not: ${OTHER}`, sendDraft).actionPayload?.data).toMatchObject({ recipient: TO, memo: OTHER })
    expect(extractCopilotMemo("not: Ali'nin kirası")).toBe("Ali'nin kirası")
    expect(extractCopilotMemo(`send 5 USDC memo 'rent' to ${TO}`)).toBe('rent')
  })

  it('a bare number still never edits a draft', async () => {
    const result = await ask('250 USDC', vaultDraft)
    expect(result).toMatchObject({ keepsDraft: true })
    expect(result.actionPayload).toBeUndefined()
  })
})

describe('12. short answers', () => {
  it.each(['hayır', 'Hayır.', 'no', 'No!', 'dur', 'bekle', 'wait', 'hayır dur'])('cancels: %s', (prompt) => {
    expect(classifyCopilotIntent(prompt).kind).toBe('cancel')
    expect(latestEditableCopilotDraft([...swapDraft, { id: 'u', role: 'user', content: prompt, timestamp: 1 }])).toBeUndefined()
  })

  it.each<[string, number]>([['hayır, 50 olsun', 50], ['no, make it 50', 50]])('reads the rest of the sentence: %s', (prompt, amount) => {
    expect(parse(prompt, sendDraft).actionPayload?.data).toMatchObject({ amount, recipient: TO })
  })

  it.each(['evet', 'onayla', 'confirm', 'yes', 'tamam', 'evet yap'])('never starts or confirms anything: %s', async (prompt) => {
    for (const history of Object.values(DRAFTS)) {
      const result = await ask(prompt, history)
      expect(result).toMatchObject({ keepsDraft: true })
      expect(result.actionPayload).toBeUndefined()
      expect(result.message).toContain('Karttaki düğmeyle onaylayın')
    }
    const report = await ask(prompt, draft('paid_report', { kind: 'portfolio' }))
    expect(report.message).toContain('Karttaki düğmeyle onaylayın')
  })
})

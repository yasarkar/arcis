import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const chain = vi.hoisted(() => ({ getBalance: vi.fn(), readContract: vi.fn(), estimate: vi.fn() }))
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

import type { NetworkMode } from '../../config/networks/networkRegistry'
import type { CopilotActionPayload, CopilotMessage } from '../../types/marketplace'
import { classifyCopilotIntent, latestEditableCopilotDraft } from '../../utils/copilotIntent'
import { parseCopilotPromptAmount } from '../../utils/copilotAmount'
import { parseBalanceShare } from '../../utils/copilotPhrasing'
import { parseLocalIntentFallback, queryArcisLLM } from '../llmService'
import type { PortfolioSnapshot } from '../portfolioContextService'

const WALLET = '0x1111111111111111111111111111111111111111'
const TO = '0x2222222222222222222222222222222222222222'
const snapshot = { liquidUsdc: 100, liquidEurc: 10.45 } as PortfolioSnapshot
const parse = (prompt: string, history?: CopilotMessage[], mode: NetworkMode = 'testnet') =>
  parseLocalIntentFallback(prompt, WALLET, undefined, history, undefined, undefined, mode)
const draft = (type: string, data: Record<string, unknown>): CopilotMessage[] => [{
  id: 'd', role: 'assistant', content: 'Prepared.', timestamp: 0,
  actionPayload: { type, title: '', draftId: 'd', revision: 1, data } as CopilotActionPayload,
}]
const swapDraft = draft('interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 100, slippageBps: 50 })

beforeEach(() => {
  vi.clearAllMocks()
  chain.getBalance.mockResolvedValue(100_123_456_000_000_000_000n)
  chain.readContract.mockResolvedValue(100_123_456n)
  chain.estimate.mockResolvedValue({ reserveWei: 10_000_000_000_000_000n, nativeDecimals: 18, nativeSymbol: 'USDC' })
})
afterEach(() => vi.unstubAllGlobals())

describe('everyday phrasing prepares the same card as a plain command (8, 9)', () => {
  it.each<[string, string, Record<string, unknown>]>([
    [`${TO} adresine 10 USDC göndermek istiyorum`, 'interactive_send', { amount: 10, recipient: TO }],
    [`${TO} adresine 10 USDC gönderin`, 'interactive_send', { amount: 10, recipient: TO }],
    [`${TO} adresine 10 USDC gönderebilir misiniz?`, 'interactive_send', { amount: 10, recipient: TO }],
    [`I would like to send 10 USDC to ${TO}`, 'interactive_send', { amount: 10, recipient: TO }],
    ['could you please swap 10 USDC to EURC', 'interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 10 }],
    ['exchange 100 USDC to EURC', 'interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 100 }],
    ["100 USDC'yi EURC'ye swapla", 'interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 100 }],
    ["100 USDC'mi EURC'ye çevir", 'interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 100 }],
    ["EURC'ye 100 USDC çevirmek istiyorum", 'interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 100 }],
    ['100 usdcyi eurcye çevirir misin', 'interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 100 }],
    ['50 EURC satmak istiyorum', 'interactive_swap', { fromToken: 'EURC', toToken: 'USDC', amount: 50 }],
    ['50 USDC ile EURC satın almak istiyorum', 'interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 50 }],
    ["vault'a 100 USDC yatırır mısın?", 'interactive_deposit', { amount: 100 }],
    ["vault'tan 50 USDC çekmek istiyorum", 'interactive_vault_withdraw', { withdrawValue: '50' }],
    ["50 USDC'yi Base'e köprülemek istiyorum", 'interactive_bridge', { amount: 50, toChain: 'Base Sepolia' }],
    ['likiditemi çek', 'interactive_lp_remove', {}],
    ['ücretlerimi toplar mısın?', 'interactive_claim_fees', { claimScope: 'all' }],
  ])('%s', (prompt, type, data) => {
    expect(parse(prompt).actionPayload).toMatchObject({ type, data })
  })

  it.each([
    [`10 USDC göndermek istemiyorum ${TO}`, 'cancel'],
    ['100 USDC yatırma', 'cancel'],
    ['10 USDC gönderme ne olur', 'cancel'],
    ['gönderme tamam mı?', 'cancel'],
    ['para yatırma nasıl yapılır?', 'read-only'],
    [`gönderme nasıl olur, send 10 USDC to ${TO}`, 'read-only'],
    [`ne kadar USDC gönder ${TO}`, 'read-only'],
    ['Can you swap USDC to EURC?', 'read-only'],
    ['bakiyemden 10 USDC gönderebilir miyim?', 'read-only'],
    ['I want to send 10 USDC, is that safe?', 'read-only'],
  ])('stays blocked: %s', (prompt, kind) => {
    expect(classifyCopilotIntent(prompt).kind).toBe(kind)
    expect(parse(prompt, swapDraft).actionPayload).toBeUndefined()
  })
})

describe('questions reach the assistant but can never carry a transaction (11)', () => {
  it.each(['Arcis nedir?', 'What is EURC?', 'What is a balance sheet?', 'Köprüleme nasıl çalışır?', 'Vault nedir?', 'portföyüm nasıl?', 'para yatırma nasıl yapılır?'])('%s', async (prompt) => {
    const fetchMock = vi.fn(async () => Response.json({ success: true, message: 'The answer.', actionPayload: swapDraft[0].actionPayload }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await queryArcisLLM(prompt, WALLET, [], snapshot)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(result.message).toBe('The answer.')
    expect(result.actionPayload).toBeUndefined()
  })

  it.each(['portföyümün riski nedir?', 'portföyüm nasıl?', 'what is my portfolio risk?'])('answers a portfolio question without a deposit card: %s', async (prompt) => {
    const idle = { liquidUsdc: 5000, recommendedVaultDeposit: 3465 } as unknown as PortfolioSnapshot
    const deposit = { type: 'interactive_deposit', title: '', data: { amount: 3465 } }
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, message: 'The answer.', actionPayload: deposit })))
    expect(await queryArcisLLM(prompt, WALLET, [], idle)).toMatchObject({ message: 'The answer.', actionPayload: undefined })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    const offline = await queryArcisLLM(prompt, WALLET, [], idle)
    expect(offline.message).toContain('5000.00 USDC')
    expect(offline.actionPayload).toBeUndefined()
    // A request, unlike a question, may still come with the recommendation card.
    expect((await queryArcisLLM('portföyümü analiz et', WALLET, [], idle)).actionPayload?.type).toBe('interactive_deposit')
  })

  it('says so when the assistant cannot be reached, in both modes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    for (const mode of ['testnet', 'mainnet'] as const) {
      const result = await queryArcisLLM('What is EURC?', WALLET, [], snapshot, undefined, mode)
      expect(result.message).toContain('could not reach the AI assistant')
      expect(result.actionPayload).toBeUndefined()
    }
  })
})

describe('shares of a balance (13)', () => {
  it.each<[string, number | undefined]>([
    ['swap all my USDC to EURC', 100], ["USDC'min yarısını EURC'ye çevir", 50], ["USDC'min %25'ini çevir", 25],
    ['yüzde 10 USDC', 10], ['a quarter of my WETH', 25],
    ['swap half a USDC to EURC', undefined], ['swap USDC to EURC with max slippage 1%', undefined],
    ['swap USDC to EURC 1% max slippage', undefined], ['swap USDC to EURC slippage 0.5%', undefined],
    ['use the 0.3% fee pool', undefined], ['150% of my USDC', undefined], ['all or half of my USDC', undefined],
  ])('%s', (prompt, percent) => expect(parseBalanceShare(prompt)).toBe(percent))

  it('never reads a percentage as a token amount', () => {
    for (const p of ['yüzde 50 USDC çevir', "USDC'min %50'sini çevir", '50 % of my USDC', '50 percent of my USDC']) {
      expect(parseCopilotPromptAmount(p).status).toBe('missing')
    }
    expect(parseCopilotPromptAmount("miktarı 200'e çıkar")).toMatchObject({ status: 'valid', amount: 200 })
  })

  const ask = (prompt: string, mode: NetworkMode = 'testnet') => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    return queryArcisLLM(prompt, WALLET, [], snapshot, undefined, mode).then((r) => {
      expect(fetchMock).not.toHaveBeenCalled()
      return r
    })
  }

  it('uses the exact live balance and keeps the network fee when USDC is spent in full', async () => {
    const half = await ask("USDC'min yarısını EURC'ye çevir")
    expect(half.actionPayload).toMatchObject({ type: 'interactive_swap', data: { fromToken: 'USDC', toToken: 'EURC', amountDecimal: '50.061728' } })
    const all = await ask("tüm USDC'mi vault'a yatır")
    expect(all.actionPayload?.type).toBe('interactive_deposit')
    // 0.01 USDC estimated gas plus the 50% pool margin stays in the wallet.
    expect(all.actionPayload?.data?.amountDecimal).toBe('100.108456')
  })

  it('spends an ERC-20 in full even though the snapshot rounds it down', async () => {
    chain.readContract.mockResolvedValue(10_454_321n)
    expect((await ask('sell all my EURC')).actionPayload?.data).toMatchObject({ fromToken: 'EURC', toToken: 'USDC', amountDecimal: '10.454321' })
    chain.readContract.mockResolvedValue(5_125_000n)
    expect((await ask('sell all my EURC')).actionPayload?.data?.amount).toBe(5.125)
  })

  it('reads the balance on the named Mainnet network', async () => {
    chain.estimate.mockResolvedValue({ reserveWei: 1n, nativeDecimals: 18, nativeSymbol: 'ETH' })
    const result = await ask("Base'de USDC'min yarısını ETH'ye çevir", 'mainnet')
    expect(result.actionPayload?.data).toMatchObject({ chain: 'Base', fromToken: 'USDC', toToken: 'ETH', amountDecimal: '50.061728' })
    expect(chain.estimate).toHaveBeenCalledWith(expect.objectContaining({ chainKey: 'Base' }))
  })

  it('prepares nothing when the balance is unreadable, empty or only covers the fee', async () => {
    chain.readContract.mockRejectedValueOnce(new Error('rpc'))
    const unreadable = await ask('deposit all my USDC')
    expect(unreadable.actionPayload).toBeUndefined()
    expect(unreadable.message).toContain('unavailable')
    chain.readContract.mockResolvedValueOnce(0n)
    expect((await ask('deposit all my USDC')).actionPayload).toBeUndefined()
    chain.readContract.mockResolvedValueOnce(10_000n)
    chain.getBalance.mockResolvedValueOnce(10_000_000_000_000_000n)
    expect((await ask('deposit all my USDC')).actionPayload).toBeUndefined()
  })

  it.each(["hepsini EURC'ye çevir", "EURC'nin yarısını al", "tüm EURC'mi vault'a yatır"])('asks when the share is not of the spent token: %s', async (prompt) => {
    expect((await ask(prompt)).actionPayload).toBeUndefined()
  })
})

describe('follow-up messages on an open draft (14)', () => {
  it.each<[string, number]>([
    ['250 yap', 250], ['250 USDC yap', 250], ['250 yapar mısın', 250], ['can you make it 250?', 250], ['200 olsun', 200],
    ['miktarı 200e çıkar', 200], ["miktarı 200'e çıkar", 200], ["tutarı 50'ye düşür", 50], ['increase it to 200', 200],
    ['miktarı 300 olarak değiştir', 300],
  ])('%s', (prompt, amount) => {
    expect(parse(prompt, swapDraft).actionPayload).toMatchObject({ draftId: 'd', revision: 2, data: { fromToken: 'USDC', toToken: 'EURC', amount } })
    expect(parse(prompt).actionPayload).toBeUndefined()
  })

  it.each(['50 artır', '100 USDC azalt', '%50 artır', 'increase by 50', 'increase it by 50 USDC'])('does not take a difference as the new total: %s', (prompt) => {
    const result = parse(prompt, swapDraft)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('new total')
  })

  it('resizes an open deposit instead of withdrawing, and still reads a real withdrawal', () => {
    const deposit = draft('interactive_deposit', { amount: 50 })
    expect(parse('vault miktarını 200e çıkar', deposit).actionPayload).toMatchObject({ type: 'interactive_deposit', data: { amount: 200 } })
    expect(parse("vault'tan 200 USDC çıkar", deposit).actionPayload?.type).toBe('interactive_vault_withdraw')
  })

  it('changes only the token for "WETH olsun" and nothing for "tamam yap" or "200 yapma"', () => {
    expect(parse('WETH olsun', swapDraft).actionPayload?.data).toMatchObject({ fromToken: 'USDC', toToken: 'WETH', amount: 100 })
    expect(parse('tamam yap', swapDraft).actionPayload).toBeUndefined()
    expect(classifyCopilotIntent('200 yapma').kind).toBe('cancel')
  })

  it('explains a bare number without editing or closing the draft', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const reply = await queryArcisLLM('250 USDC', WALLET, swapDraft, snapshot)
    expect(reply).toMatchObject({ keepsDraft: true })
    expect(reply.message).toContain('250 yap')
    expect(reply.actionPayload).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
    const after: CopilotMessage[] = [...swapDraft, { id: 'a', role: 'assistant', content: reply.message, timestamp: 1, preservesActiveDraft: true }]
    expect(latestEditableCopilotDraft(after)?.draftId).toBe('d')
  })
})

describe('strategy answers and plain commands (22, 23)', () => {
  const idle = { liquidUsdc: 5000, recommendedVaultDeposit: 3465 } as unknown as PortfolioSnapshot
  const answer = (body: Record<string, unknown> = {}) => {
    const fetchMock = vi.fn(async () => Response.json({ success: true, message: 'The full analysis.', ...body }))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it.each(['strateji öner', 'ne yapmalıyım', 'Analyze my wallet portfolio and propose the optimal DeFi yield strategy.'])(
    'keeps the analysis and adds the recommended deposit: %s', async (prompt) => {
      // An amount in the reply is ignored: the snapshot decides.
      answer({ actionPayload: { type: 'interactive_deposit', title: '', data: { amount: 4999 } } })
      expect(await queryArcisLLM(prompt, WALLET, [], idle)).toMatchObject({
        message: 'The full analysis.', actionPayload: { type: 'interactive_deposit', data: { amount: 3465 } },
      })
    }
  )

  it('adds no card without idle USDC, for a named amount, for a plain message or on Mainnet', async () => {
    answer()
    const card = async (prompt: string, portfolio = idle, mode: 'testnet' | 'mainnet' = 'testnet') => {
      const result = await queryArcisLLM(prompt, WALLET, [], portfolio, undefined, mode)
      expect(result.message).toBe('The full analysis.')
      return result.actionPayload
    }
    expect(await card('strateji öner', { liquidUsdc: 20, recommendedVaultDeposit: 0 } as unknown as PortfolioSnapshot)).toBeUndefined()
    expect(await card('100 EURC için strateji öner')).toBeUndefined()
    expect(await card('merhaba')).toBeUndefined()
    expect(await card('strateji öner', idle, 'mainnet')).toBeUndefined()
  })

  it('keeps the analysis when the balance check refuses the card', async () => {
    answer()
    const result = await queryArcisLLM('strateji öner', WALLET, [], { liquidUsdc: 10, recommendedVaultDeposit: 3465 } as unknown as PortfolioSnapshot)
    expect(result).toMatchObject({ message: 'The full analysis.', actionPayload: undefined })
  })

  it.each([
    ['deposit 2 USDC into vault', 'interactive_deposit'], ['swap 10 USDC to EURC', 'interactive_swap'],
    [`send 5 USDC to 0x2222222222222222222222222222222222222222`, 'interactive_send'], ["Base'e 5 USDC köprüle", 'interactive_bridge'],
    // A command that lacks something is answered at once too.
    ['swap USDC to EURC', undefined],
  ])('prepares a Testnet command without the model: %s', async (prompt, type) => {
    const fetchMock = answer()
    const result = await queryArcisLLM(prompt, WALLET, [], idle)
    expect(fetchMock.mock.calls.filter(([url]: any[]) => String(url).includes('/api/copilot'))).toEqual([])
    expect(result.actionPayload?.type).toBe(type)
    expect(result.message).not.toBe('')
    expect(result.message).not.toBe('The full analysis.')
  })

  it('still asks the model about a Mainnet command, whose answer is used', async () => {
    const fetchMock = answer()
    expect((await queryArcisLLM('swap 10 USDC to EURC', WALLET, [], idle, undefined, 'mainnet')).message).toBe('The full analysis.')
    expect(fetchMock).toHaveBeenCalled()
  })
})

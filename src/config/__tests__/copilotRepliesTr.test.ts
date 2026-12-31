import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseLocalIntentFallback } from '../../services/llmService'
import type { PortfolioSnapshot } from '../../services/portfolioContextService'
import type { CopilotActionPayload, CopilotMessage } from '../../types/marketplace'
import { detectCopilotLanguage } from '../../utils/copilotLanguage'
import { TURKISH_CARD_TITLES, TURKISH_REPLIES, toTurkishCardTitle, toTurkishReply } from '../copilotRepliesTr'
import { MAINNET_ANSWER_FOR_TOPIC, TESTNET_TOPIC_ANSWERS, type CopilotTopicId } from '../copilotTopicAnswers'
import { networkDetailsAnswer, topicAnswer } from '../copilotTopicAnswersTr'

const WALLET = '0x1111111111111111111111111111111111111111'
const TO = '0x2222222222222222222222222222222222222222'
/** Words of a sentence that was left in English. */
const ENGLISH = /\b(?:the|your|please|review|confirm|below|have|has|prepared|updated|available|required|with|this|that)\b/i

const parse = (prompt: string, history?: CopilotMessage[], portfolio?: Partial<PortfolioSnapshot>, mode: 'testnet' | 'mainnet' = 'testnet') =>
  parseLocalIntentFallback(prompt, WALLET, undefined, history, portfolio as PortfolioSnapshot, undefined, mode)
const draft = (type: string, data: Record<string, unknown>): CopilotMessage[] => [{
  id: 'd', role: 'assistant', content: 'Prepared.', timestamp: 0,
  actionPayload: { type, title: '', draftId: 'd', revision: 1, data } as CopilotActionPayload,
}]

describe('Turkish replies (20)', () => {
  it.each([
    "10 USDC'yi EURC'ye çevir", "vault'a 5 USDC yatır", "vault'tan 5 USDC çek", "Base'e 5 USDC köprüle", `${TO} adresine 5 USDC gönder`,
    `${TO} adresine 5 USDC gönder not: kira`, 'USDC/EURC havuzuna 10 USDC ekle', 'USDC/EURC havuzuna 10 USDC zaple', 'USDC/EURC havuzundan %50 LP çek',
    'tüm ücretleri topla', 'USDC/EURC havuzunun ücretlerini topla', "vault'a USDC yatır", `${WALLET} adresine 5 USDC gönder`,
  ])('prepares in Turkish: %s', (prompt) => {
    const message = toTurkishReply(parse(prompt).message)
    expect(message).not.toMatch(ENGLISH)
    expect(detectCopilotLanguage(message)).toBe('tr')
  })

  it.each([
    ['interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 10, slippageBps: 50 }],
    ['interactive_deposit', { amount: 10 }],
    ['interactive_vault_withdraw', { withdrawMode: 'usdc', withdrawValue: '10', slippageBps: 50 }],
    ['interactive_send', { recipient: TO, amount: 10, tokenSymbol: 'USDC', chain: 'Arc_Testnet', memo: 'kira' }],
    ['interactive_bridge', { fromChain: 'Arc Testnet', toChain: 'Base Sepolia', amount: 10 }],
  ])('updates in Turkish: %s', (type, data) => {
    const result = parse('miktarı 5 yap', draft(type, data))
    expect(result.actionPayload?.type).toBe(type)
    expect(toTurkishReply(result.message)).not.toMatch(ENGLISH)
  })

  it('prepares a Mainnet swap in Turkish', () => {
    const { message, actionPayload } = parse("Arc'ta 10 USDC'yi EURC'ye çevir", undefined, undefined, 'mainnet')
    expect(actionPayload?.type).toBe('interactive_swap')
    expect(toTurkishReply(message)).not.toMatch(ENGLISH)
  })

  it('keeps every figure of the portfolio summary', () => {
    for (const portfolio of [
      { liquidUsdc: 0, totalNetWorthUsd: 0 },
      { liquidUsdc: 150.5, vaultStakedUsdc: 20, gatewayTotalUsdc: 3, totalNetWorthUsd: 173.5, healthScore: 80, recommendedVaultDeposit: 70 },
      { liquidUsdc: 10, vaultStakedUsdc: 90, totalNetWorthUsd: 100, healthScore: 98 },
    ]) {
      const { message } = parse('portföyümü analiz et', undefined, portfolio)
      const turkish = toTurkishReply(message)
      expect(turkish).not.toMatch(ENGLISH)
      const figures = (text: string) => (text.match(/\d+\.\d{2}/g) || []).sort()
      expect(figures(turkish)).toEqual(figures(message))
    }
  })

  it('keeps amounts, networks and "$" as they were', () => {
    expect(toTurkishReply('<strong>Insufficient EURC balance.</strong><br/><br/>You have 1.5 EURC available on Arc Testnet, but requested to swap 20 EURC.'))
      .toBe('<strong>Yetersiz EURC bakiyesi.</strong><br/><br/>Arc Testnet ağında 1.5 EURC bakiyeniz var, ama 20 EURC swap etmek istediniz.')
    expect(toTurkishReply('Choose one of: $1, $&.')).toBe('Şunlardan birini seçin: $1, $&.')
  })

  it('leaves the words of the model alone', () => {
    for (const text of ['Boşta 50 USDC var; bir kısmını vault\'a yatırabilirsiniz.', 'You could keep 50 USDC liquid.']) expect(toTurkishReply(text)).toBe(text)
  })

  it('has no entry for a sentence the app no longer writes', () => {
    const files = [
      'api/_routes/copilot.ts', 'src/services/llmService.ts', 'src/hooks/useArcCopilot.ts', 'src/services/sessionKeyService.ts', 'src/components/copilot/InlineActionCard.tsx',
      ...['src/services/copilot', 'src/utils'].flatMap((dir) => readdirSync(dir).filter((name) => name.endsWith('.ts')).map((name) => `${dir}/${name}`)),
    ]
    const source = files.map((file) => readFileSync(file, 'utf8')).join('\n').replace(/\\'/g, "'").replace(/\\n/g, '\n')
    // Sentences put together from parts; the cases above drive them through the real parser.
    const composed = /^I have (?:prepared|updated) your (?:non-custodial swap|yield vault withdrawal|transfer on)|1-Click Zap deposit on|Dual-Asset LP deposit on|^<strong>\{0\}<\/strong> is|swap 100 USDC to|^Autonomous session mode/
    for (const [english] of [...TURKISH_REPLIES, ...TURKISH_CARD_TITLES]) {
      if (composed.test(english)) continue
      for (const part of english.split(/\{\d\}/)) expect(source.includes(part), `${english} → "${part}"`).toBe(true)
    }
  })
})

describe('Turkish topic answers (20)', () => {
  it('answers every topic in Turkish on both networks', () => {
    for (const topic of Object.keys(TESTNET_TOPIC_ANSWERS) as CopilotTopicId[]) {
      for (const mode of ['testnet', 'mainnet'] as const) {
        const turkish = topicAnswer(topic, mode, 'tr')
        // Without the word that opens a memo, which the detector skips.
        expect(detectCopilotLanguage(turkish.replace(/memo/gi, '')), `${topic} ${mode}`).toBe('tr')
        expect(turkish, `${topic} ${mode}`).not.toMatch(/\b(?:the|your|please|with|this|that)\b/i)
        expect(topicAnswer(topic, mode)).not.toBe(turkish)
      }
    }
    expect(MAINNET_ANSWER_FOR_TOPIC.vaultYield).toBe('vault')
  })

  it('quotes the same prices and network facts in both languages', () => {
    const prices = (text: string) => (text.match(/\$0\.\d+|0\.50%/g) || []).sort()
    for (const topic of ['paidPricing', 'chooseService', 'sellServices'] as const) {
      expect(prices(topicAnswer(topic, 'testnet', 'tr')), topic).toEqual(prices(topicAnswer(topic, 'testnet')))
    }
    for (const mode of ['testnet', 'mainnet'] as const) {
      const facts = (text: string) => text.match(/https:\/\/\S+|<\/strong> \d+/g)
      expect(facts(networkDetailsAnswer(mode, 'tr'))).toEqual(facts(networkDetailsAnswer(mode)))
    }
  })

  it('makes no security promise the English answer does not make', () => {
    for (const mode of ['testnet', 'mainnet'] as const) expect(topicAnswer('security', mode, 'tr')).toContain('yayımlanmış bir denetim raporu yok')
    expect(topicAnswer('aps', 'testnet', 'tr')).toContain('şifrelemez')
  })
})

it('translates the heading of a card as a whole, or not at all', () => {
  expect(toTurkishCardTitle('USDC / EURC Pool')).toBe('USDC / EURC Havuzu')
  expect(toTurkishCardTitle('Earn Preview: Steakhouse USDC')).toBe('Earn Önizlemesi: Steakhouse USDC')
  expect(toTurkishCardTitle('My Token Transfer Vault')).toBe('My Token Transfer Vault')
})

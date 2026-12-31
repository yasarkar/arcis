// E4, E5, E6 (ASK-ARCO-INCELEME.md): commands that open a tab, offer a network switch, or show the balance.
import { describe, expect, it } from 'vitest'
import type { NetworkMode } from '../../config/networks/networkRegistry'
import { toTurkishCardTitle, toTurkishReply } from '../../config/copilotRepliesTr'
import { parseLocalIntentFallback } from '../../services/llmService'
import type { CopilotActionPayload, CopilotMessage } from '../../types/marketplace'
import { answerCopilotAppCommand } from '../copilotAppCommands'
import { classifyCopilotIntent, latestEditableCopilotDraft } from '../copilotIntent'
import { describeTestnetBalances } from '../portfolioPrompt'

const WALLET = '0x1111111111111111111111111111111111111111'
const TO = '0x2222222222222222222222222222222222222222'
const parse = (prompt: string, mode: NetworkMode = 'testnet') => parseLocalIntentFallback(prompt, WALLET, undefined, undefined, undefined, undefined, mode)
const command = (prompt: string) => {
  const intent = classifyCopilotIntent(prompt)
  return intent.kind === 'app' ? intent.command : undefined
}

describe('E6. tabs', () => {
  it.each([
    ['köprü sekmesini aç', 'bridge'], ['Köprüyü aç', 'bridge'], ["Bridge'e git", 'bridge'], ['köprü sekmesini açar mısın?', 'bridge'],
    ['open the bridge tab', 'bridge'], ['can you open the bridge tab?', 'bridge'], ['go to Bridge', 'bridge'], ['bridge tab', 'bridge'],
    ['swap sayfasına geç', 'swap'], ['takas ekranını aç', 'swap'], ['open swap', 'swap'], ['gönderim sekmesini aç', 'send'], ['take me to send', 'send'],
    ['havuzları aç', 'pools'], ['Pools sekmesine git', 'pools'], ['open the vault page', 'pools'], ['earn sekmesini aç', 'earn'], ['open the borrow tab', 'borrow'],
    ['birleşik bakiye sekmesini aç', 'unified'], ['open Unified Balance', 'unified'], ['gateway sekmesine geç', 'unified'],
    ['yapay zekâ servislerini aç', 'ai-services'], ['open AI Services', 'ai-services'], ['ana sayfaya dön', undefined], ['ana sayfaya git', 'home'],
  ])('%s → %s', (prompt, tab) => {
    expect(command(prompt)).toEqual(tab ? { kind: 'tab', tab } : undefined)
  })

  it.each([
    'işlem geçmişimi göster', 'işlem geçmişim', 'son işlemlerimi göster', 'son işlemlerim', 'geçmişi aç', 'geçmiş sekmesini aç', 'show my transaction history',
    'show history', 'my recent transactions', 'open history', 'view my transactions',
  ])('E5. opens the history: %s', (prompt) => expect(command(prompt)).toEqual({ kind: 'tab', tab: 'history' }))

  it('names the tab as the header does, per mode', () => {
    const open = (tab: 'pools' | 'earn' | 'borrow' | 'history', mode: NetworkMode) => answerCopilotAppCommand({ kind: 'tab', tab }, mode)
    expect(open('pools', 'testnet')).toMatchObject({ message: 'Opened the Pools tab.', openTab: { tab: 'pools' } })
    expect(open('earn', 'testnet').openTab).toEqual({ tab: 'pools' })
    expect(open('borrow', 'mainnet')).toMatchObject({ message: 'Opened the Earn & Borrow tab.', openTab: { tab: 'pools', options: { poolsPrefill: { subTab: 'borrow' } } } })
    expect(open('borrow', 'testnet').openTab).toBeUndefined()
    expect(toTurkishReply(open('history', 'testnet').message)).toBe('History sekmesini açtım. İşlemleriniz orada listeleniyor.')
  })
})

describe('E6. network mode', () => {
  it.each([
    ["mainnet'e geç", 'mainnet'], ["Mainnet'e geçer misin?", 'mainnet'], ['switch to mainnet', 'mainnet'], ['change network to Mainnet', 'mainnet'],
    ['ağı mainnet yap', 'mainnet'], ['mainnet moduna geç', 'mainnet'], ['switch back to testnet', 'testnet'], ['testnete geç', 'testnet'], ['use testnet', 'testnet'],
  ])('%s → %s', (prompt, mode) => expect(command(prompt)).toEqual({ kind: 'network', mode }))

  it('only offers the button, and says so when the mode is already on', () => {
    const offer = parse("mainnet'e geç")
    expect(offer.actionPayload).toEqual({ type: 'switch_network', title: 'Switch to Arc Mainnet', data: { networkMode: 'mainnet' } })
    expect(offer.message).toContain('real funds')
    expect(toTurkishCardTitle(offer.actionPayload!.title)).toBe('Arc Mainnet Ağına Geç')
    expect(parse('switch to mainnet', 'mainnet')).toMatchObject({ message: 'You are already on Arc Mainnet.' })
    expect(parse('switch to mainnet', 'mainnet').actionPayload).toBeUndefined()
  })
})

describe('E5. balance', () => {
  it.each([
    'bakiyemi göster', 'bakiyem', 'bakiyem ne kadar?', 'USDC bakiyem nedir', 'cüzdan bakiyemi göster', "ne kadar USDC'm var?", 'cüzdanımda ne var?',
    'show my balance', 'What is my balance?', "what's my USDC balance", 'balance', 'check my wallet balance', 'how much USDC do I have?', 'what is in my wallet?',
  ])('%s', (prompt) => expect(command(prompt)).toEqual({ kind: 'balance' }))

  it('shows the snapshot, and an unread balance is never zero', () => {
    const text = describeTestnetBalances({ walletAddress: WALLET, liquidUsdc: 12.5, liquidEurc: 0, vaultStakedUsdc: 3, gatewayTotalUsdc: 1, totalNetWorthUsd: 16.5, unreadable: ['liquidEurc'] })
    for (const part of ['12.50 USDC', 'EURC:</strong> could not be read', '3.00 USDC', '~$16.50 (incomplete']) expect(text).toContain(part)
    expect(describeTestnetBalances({ walletAddress: '0xDemo...Wallet' })).toContain('Connect a wallet first')
  })
})

describe('E4. a loan on Testnet', () => {
  it.each(['borrow 100 USDC', '100 USDC borç al', 'borç almak istiyorum', '50 USDC borç öde', 'repay my loan', 'kredi al', 'deposit 100 USDC and borrow 50 EURC'])('%s', (prompt) => {
    const result = parse(prompt)
    expect(result.message).toContain('Borrowing works only on Arc Mainnet')
    expect(result.actionPayload).toBeUndefined()
    expect(toTurkishReply(result.message)).not.toMatch(/\b(?:the|your|only|nothing|below)\b/i)
  })

  it('keeps the Mainnet preview, and a transfer that mentions a debt', () => {
    expect(parse('borrow 100 USDC', 'mainnet').actionPayload?.type).toBe('interactive_borrow_preview')
    expect(parse(`borcum için ${TO} adresine 5 USDC gönder`).actionPayload).toMatchObject({ type: 'interactive_send', data: { amount: 5, recipient: TO } })
  })
})

describe('an app command never swallows a transaction, a question or a draft', () => {
  it.each([
    'bridge 5 USDC to Base', `send 5 USDC to ${TO}`, 'open the bridge tab and send all my USDC', 'köprü sekmesini aç ve 5 USDC köprüle', 'köprü nasıl açılır?',
    'how do I open the bridge tab?', 'köprü sekmesini açma', "don't open the bridge tab", 'swap all my USDC to EURC', "bakiyemin yarısını EURC'ye çevir",
    'send my balance to Ali', 'portföyümü analiz et', 'What is a balance sheet?', "Base'e geç", 'change network to Base', 'geç', 'aç', 'havuzdan çık', 'vault', 'gönder', 'köprü',
  ])('%s', (prompt) => expect(command(prompt)).toBeUndefined())

  it('leaves the open card editable, also under a network button', () => {
    const send = { type: 'interactive_send', title: '', draftId: 'd', revision: 1, data: { amount: 5, recipient: TO, tokenSymbol: 'USDC' } } as CopilotActionPayload
    const base = { id: 'x', timestamp: 0 }
    const history = (reply: Partial<CopilotMessage>): CopilotMessage[] => [
      { ...base, role: 'assistant', content: 'Prepared.', actionPayload: send },
      { ...base, role: 'user', content: 'köprü sekmesini aç' },
      { ...base, role: 'assistant', content: 'Reply', preservesActiveDraft: true, ...reply },
    ]
    expect(latestEditableCopilotDraft(history({}))).toBe(send)
    expect(latestEditableCopilotDraft(history({ actionPayload: parse("mainnet'e geç").actionPayload }))).toBe(send)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { toTurkishReply } from '../../config/copilotRepliesTr'
import { classifyCopilotIntent } from '../../utils/copilotIntent'
import { unreadCommandGuidance, withoutFalseCard } from '../../utils/copilotUnreadCommand'
import { queryArcisLLM } from '../llmService'

vi.mock('../tokenPriceService', () => ({ getLiveTokenPrices: vi.fn(async () => ({ USDC: 1, EURC: 1 })), tokenAmountToUsd: (_: string, amount: number) => amount }))

const WALLET = `0x${'1'.repeat(40)}`
const TO = '0x36176FB9EEeeEB12A48945DA7e441dc1cE6596A2'
const PORTFOLIO = { walletAddress: WALLET, networkMode: 'mainnet', liquidUsdc: 1.29, unreadable: [] } as any
/** What the model answered to "… 1 USDC gnder" on Mainnet, 2026-12-26; no card opened. */
const FALSE_REPLY = `Gönderim talebi alındı\n\n- Ağ: Arc Mainnet\n- Tutar: 1 USDC\n\nOnay kartı açılıyor; işlem yalnızca cüzdanınızda imzalandığında gerçekleşir.`

afterEach(() => vi.unstubAllGlobals())

describe('a command with a misspelled or missing verb', () => {
  it.each([
    [`${TO} adresine 1 USDC gnder`, 'gönder'],
    [`${TO} adresine 1 usdc gondr`, 'gönder'],
    [`${TO} adresine 1 USDC göndre`, 'gönder'],
    [`sned 1 USDC to ${TO}`, 'send'],
    [`transfr 1 USDC to ${TO}`, 'transfer'],
    ["10 USDC'yi EURC'ye çevr", 'çevir'],
    ['swpa 10 USDC to EURC', 'swap'],
    ["Ahmet'e 1 USDC gnder", 'gönder'],
  ])('%s → "%s"?', async (prompt, verb) => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const result = await queryArcisLLM(prompt, WALLET, [], PORTFOLIO, undefined, 'mainnet')
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain(`Did you mean "${verb}"?`)
    expect(toTurkishReply(result.message)).toContain(`"${verb}" mi demek istediniz`)
    // The model never sees it, so it cannot announce a card.
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('asks what to do with an address and an amount', () => {
    const intent = classifyCopilotIntent(`${TO} adresine 1 USDC`)
    expect(intent.kind === 'ambiguous' && intent.message).toContain('What should happen with this amount')
  })

  it.each([
    'merhaba', '100 USDC ile ne yapmalıyım', 'boşta 500 USDC var, strateji öner', 'I have 500 USDC', 'I sent 5 USDC yesterday',
    'sen 5 USDC dedin', 'I spend 20 USDC a day', 'miktar 5 USDC',
  ])('leaves an ordinary message alone: %s', (prompt) => {
    expect(unreadCommandGuidance(prompt, true)).toBeUndefined()
    expect(classifyCopilotIntent(prompt).kind).not.toBe('command')
  })
})

describe('a contact the model says it saved', () => {
  it.each([
    'Adresi Yasar olarak kaydettim.', '<strong>Kişi kaydedildi:</strong> Yasar', 'Yasar kişilerinizden silindi.', "I've saved the address as Yasar.", 'The contact has been added.',
  ])('is not shown: %s', (message) => expect(withoutFalseCard({ message }).message).toContain('Your contacts were not changed'))
})

describe('a card the model only talks about', () => {
  it.each([
    FALSE_REPLY, 'Onay kartı hazır, kontrol edin.', '1 USDC transferini hazırladım.', 'I have prepared your transfer. Confirm on the card below.',
    'Your transfer request has been received.', '<strong>İşleminiz</strong> gönderildi.',
  ])('is never announced: %s', (message) => {
    expect(withoutFalseCard({ message }).message).toContain('No card was opened')
    expect(withoutFalseCard({ message, actionPayload: { type: 'interactive_send' } }).message).toBe(message)
  })

  it.each([
    'Göndermek için "0x... adresine 5 USDC gönder" yazın; ardından bir onay kartı açılır.',
    'Hiçbir işlem hazırlanmadı.', 'Once the transaction is sent, the receipt appears in History.', 'No card has been opened.',
    'Likit USDC bakiyeniz 1.29. İşlem tamamlandığında makbuz görünür.', 'I have prepared a summary of your portfolio.',
    'Kişi kaydını uygulama yapar; "0x... adresini Ahmet olarak kaydet" yazın.', 'Once the contact is saved, you can send to that name.', 'Adres kaydedildikten sonra adı kullanabilirsiniz.',
  ])('does not touch an explanation: %s', (message) => expect(withoutFalseCard({ message }).message).toBe(message))

  it('is replaced before the reply reaches the chat', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, message: FALSE_REPLY, source: 'openrouter/x' })))
    const result = await queryArcisLLM('selam, para işini hallet', WALLET, [], PORTFOLIO, undefined, 'mainnet')
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('No card was opened')
    expect(toTurkishReply(result.message)).toContain('Kart açılmadı')
  })
})

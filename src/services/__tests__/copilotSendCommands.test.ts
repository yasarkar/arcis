import { describe, expect, it, vi } from 'vitest'
import type { CopilotMessage } from '../../types/marketplace'
import { classifyCopilotIntent, extractCopilotMemo } from '../../utils/copilotIntent'
import { completeSendCommand } from '../../utils/copilotSendAnswer'
import { readCopilotSteps } from '../../utils/copilotSteps'
import { toTurkishReply } from '../../config/copilotRepliesTr'
import { sendPrefillProblem, sendPrefillsFor } from '../../utils/copilotTransferList'
import { parseLocalIntentFallback, prepareTransferList, sendRecipientGuidance } from '../llmService'

// The sentences of ASK-ARCO-MAINNET-SEND-TESTLERI.md that opened a wrong card or were not understood (2026-12-26).
const WALLET = `0x${'1'.repeat(40)}`
const TO = `0x${'2'.repeat(40)}`
const OTHER = `0x${'3'.repeat(40)}`
type Mode = 'testnet' | 'mainnet'

const parse = (prompt: string, mode: Mode = 'mainnet', history?: CopilotMessage[]) =>
  parseLocalIntentFallback(prompt, WALLET, undefined, history, undefined, undefined, mode)
const card = (memo?: string): CopilotMessage[] => [{
  id: 'd', role: 'assistant', content: 'Prepared.', timestamp: 0,
  actionPayload: { type: 'interactive_send', title: '', draftId: 'd', revision: 1, data: { recipient: TO, amount: 1, tokenSymbol: 'USDC', chain: 'Arc', memo } },
}]
const refused = (prompt: string, mode: Mode = 'mainnet') => {
  const { message, actionPayload } = parse(prompt, mode)
  expect(actionPayload, prompt).toBeUndefined()
  return message
}

describe('words no card can honor', () => {
  it.each([
    [`${TO} adresine 5 dakika sonra 1 USDC gönder`, 'schedule'],
    [`yarın ${TO} adresine 1 USDC gönder`, 'schedule'],
    [`her ay ${TO} adresine 1 USDC gönder`, 'schedule'],
    [`saat 15'te ${TO} adresine 1 USDC gönder`, 'schedule'],
    [`15 Ocak'ta ${TO} adresine 1 USDC gönder`, 'schedule'],
    [`ayın 5'inde ${TO} adresine 1 USDC gönder`, 'schedule'],
    [`send 1 USDC to ${TO} tomorrow`, 'schedule'],
    [`send 1 USDC to ${TO} every month`, 'schedule'],
    ["yarın 100 USDC'yi EURC'ye çevir", 'schedule'],
    [`USDC 1 doları geçerse ${TO} adresine 1 USDC gönder`, 'condition'],
    ["ETH 2000 dolara düşerse 100 USDC'yi WETH'e çevir", 'condition'],
    [`${TO} adresine 1 USDC gönder 2 kere`, 'one transaction'],
    [`${TO} adresine 1 USDC gönder iki kez`, 'one transaction'],
    [`${TO} adresine 1 USDC hariç hepsini gönder`, 'exact amount'],
    [`${TO} adresine 5 USDC kalsın gerisini gönder`, 'exact amount'],
    [`send all but 1 USDC to ${TO}`, 'exact amount'],
    ["5 USDC hariç hepsini EURC'ye çevir", 'exact amount'],
  ])('opens no card: %s', (prompt, reason) => {
    const intent = classifyCopilotIntent(prompt)
    expect(intent.kind).toBe('ambiguous')
    expect(intent.kind === 'ambiguous' && intent.message).toContain(reason)
    expect(toTurkishReply(intent.kind === 'ambiguous' ? intent.message : '')).not.toMatch(/\b(?:the|Nothing|write)\b/)
    expect(readCopilotSteps(prompt)).toBeUndefined()
    refused(prompt)
  })

  it.each([
    `${TO} adresine 1 USDC gönder not: yarın 5 dakika sonra ara`,
    `send 1 USDC to ${TO} memo: twice every month if possible`,
    "tüm USDC'mi EURC'ye çevir",
    "10 USDC'yi EURC'ye çevir",
    `Avalanche'da ${TO} adresine 1 USDC gönder`,
  ])('still reads as a command: %s', (prompt) => expect(classifyCopilotIntent(prompt).kind).toBe('command'))
})

describe('what is sent, and where', () => {
  it.each(['1 ARC', '1 AAVE', '1 USDC.e'])('never sends USDC for %s', (amount) => {
    expect(refused(`${TO} adresine ${amount} gönder`)).toContain('Unsupported currency')
  })

  it.each(['fatura 42 için 1 USDC', '42 numaralı fatura için 1 USDC', '1 ya da 2 USDC', '2 adet 1 USDC'])('asks which number is the amount: %s', (words) => {
    expect(refused(`${TO} adresine ${words} gönder`)).toContain('Which number is the amount')
  })

  it('reads one number next to a share, a memo or a scaled amount', () => {
    expect(parse(`${TO} adresine 1 USDC gönder not: fatura 42`).actionPayload?.data?.amount).toBe(1)
    expect(parse(`${TO} adresine 5 bin 500 USDC gönder`).actionPayload?.data?.amount).toBe(5500)
  })

  it('asks which token "1 token" means', () => expect(refused(`${TO} adresine 1 token gönder`)).toContain('Which token'))

  it.each([
    [`${TO} adresine Ethereum'da 0.001 ETH gönder`, 'ETH', 'Ethereum'],
    [`${TO} adresine Ethereum'da 0.001 WETH gönder`, 'WETH', 'Ethereum'],
    [`Base'de ${TO} adresine 0.001 ETH gönder`, 'ETH', 'Base'],
    [`Base'de ${TO} adresine 0.001 WETH gönder`, 'WETH', 'Base'],
    [`send 0.001 ETH to ${TO} on Ethereum`, 'ETH', 'Ethereum'],
    [`send 0.001 WETH to ${TO} on Ethereum`, 'WETH', 'Ethereum'],
    // Arc has no native ETH, so there both words mean WETH.
    [`${TO} adresine 0.001 ETH gönder`, 'WETH', 'Arc'],
    [`${TO} adresine 0.001 WETH gönder`, 'WETH', 'Arc'],
  ])('sends the token that was written: %s', (prompt, tokenSymbol, chain) => {
    const { actionPayload } = parse(prompt)
    expect(actionPayload?.data).toMatchObject({ tokenSymbol, chain, amount: 0.001, recipient: TO })
    expect(actionPayload?.title).toContain(`0.001 ${tokenSymbol} to`)
  })

  it('does the same on Testnet, and refuses ETH where the network has another coin', () => {
    expect(parse(`${TO} adresine Base'de 0.001 ETH gönder`, 'testnet').actionPayload?.data).toMatchObject({ tokenSymbol: 'ETH', chain: 'Base_Sepolia' })
    for (const network of ['Polygon', 'Avalanche']) expect(refused(`${network}'da ${TO} adresine 0.001 ETH gönder`)).toContain('ETH cannot be sent on')
  })

  it('keeps ETH and WETH apart in a correction', () => {
    const on = (tokenSymbol: string, chain = 'Base'): CopilotMessage[] => [{ ...card()[0], actionPayload: { ...card()[0].actionPayload!, data: { recipient: TO, amount: 0.001, tokenSymbol, chain } } }]
    const token = (prompt: string, history: CopilotMessage[]) => parse(prompt, 'mainnet', history).actionPayload?.data?.tokenSymbol
    expect(token('miktarı 0.002 yap', on('ETH'))).toBe('ETH')
    expect(token('miktarı 0.002 yap', on('WETH'))).toBe('WETH')
    expect(token('ETH yerine WETH olsun', on('ETH'))).toBe('WETH')
    expect(token('WETH yerine ETH olsun', on('WETH'))).toBe('ETH')
    expect(token('ağı Ethereum olarak değiştir', on('ETH'))).toBe('ETH')
    // Arc cannot hold the native ETH of this card, and WETH was not asked for.
    expect(token('ağı Arc olarak değiştir', on('ETH'))).toBeUndefined()
  })

  it('fills the Send form of a list with the token that was written', () => {
    const list = (token: string) => prepareTransferList(`${TO} ve ${OTHER} adreslerine Base'de 0.001'er ${token} gönder`, WALLET, undefined, 'mainnet')?.actionPayload
    for (const token of ['ETH', 'WETH']) {
      const forms = sendPrefillsFor(list(token)!)
      expect(forms.map((form) => form.token)).toEqual([token, token])
      expect(sendPrefillProblem(forms[0], { networkMode: 'mainnet', authSource: 'evm', walletAddress: WALLET })).toBeUndefined()
    }
  })

  it('names no network of the other mode when it refuses BTC', () => {
    expect(refused(`${TO} adresine 0.0001 BTC gönder`)).not.toContain('Testnet')
  })

  it.each([
    [`${TO} adresine testnette 1 USDC gönder`, 'mainnet', 'You are in Mainnet mode'],
    [`send 1 USDC to ${TO} on testnet`, 'mainnet', 'You are in Mainnet mode'],
    [`${TO} adresine 1 test USDC gönder`, 'mainnet', 'You are in Mainnet mode'],
    [`mainnette ${TO} adresine 1 USDC gönder`, 'testnet', 'You are in Testnet mode'],
  ] as const)('does not spend on the network the user did not mean: %s', (prompt, mode, reason) => expect(refused(prompt, mode)).toContain(reason))

  it('accepts the name of the mode the user is in', () => {
    expect(parse(`testnette ${TO} adresine 1 USDC gönder`, 'testnet').actionPayload?.data?.chain).toBe('Arc_Testnet')
    expect(parse(`mainnette ${TO} adresine 1 USDC gönder`).actionPayload?.data?.chain).toBe('Arc')
  })

  it('offers only tokens the network holds, on a new card, a correction and a list', () => {
    expect(refused(`${TO} adresine Base'de 0.0001 cirBTC gönder`)).toContain('USDC, EURC, WETH')
    expect(refused(`${TO} adresine Arbitrum'da 1 EURC gönder`)).toContain('USDC, WETH')
    expect(parse("Arbitrum'da 5 EURC yap", 'mainnet', card()).actionPayload).toBeUndefined()
    expect(prepareTransferList(`${TO} ve ${OTHER} adreslerine Base'de 0.001'er cirBTC gönder`, WALLET, undefined, 'mainnet')?.actionPayload).toBeUndefined()
  })
})

describe('who receives it', () => {
  it.each([
    [`0x36${'0'.repeat(38)}`, 'USDC token contract'],
    ['0x5aAeb6053F3E94C9b9A09f33669435E7Ef1Beaed', 'looks mistyped'],
    ['0x000000000000000000000000000000000000dEaD', 'burn address'],
  ])('refuses %s everywhere', (address, reason) => {
    expect(sendRecipientGuidance(`${address} adresine 1 USDC gönder`)?.message).toContain(reason)
    expect(refused(`${address} adresine 1 USDC gönder`)).toContain(reason)
    expect(refused(`Base'deki ${address} adresine 5 USDC köprüle`)).toContain(reason)
    const corrected = parse(`alıcıyı ${address} yap`, 'mainnet', card())
    expect(corrected.actionPayload).toBeUndefined()
    expect(corrected.message).toContain(reason)
    expect(prepareTransferList(`${TO} ve ${address} adreslerine 1'er USDC gönder`, WALLET, undefined, 'mainnet')?.message).toContain(reason)
  })

  it('accepts a correct checksum and an address in one case', () => {
    for (const address of ['0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed', '0x5AAEB6053F3E94C9B9A09F33669435E7EF1BEAED']) {
      expect(parse(`${address} adresine 1 USDC gönder`).actionPayload?.data?.recipient).toBe(address)
    }
  })
})

describe('sentences that were not understood', () => {
  it.each(['ilet', 'havale et', 'iletir misin', 'iletmek istiyorum', 'havale yapar mısın'])('"%s" sends', (verb) => {
    expect(parse(`${TO} adresine 1 USDC ${verb}`).actionPayload?.data).toMatchObject({ amount: 1, recipient: TO })
  })

  it('"iletme" does not', () => expect(classifyCopilotIntent(`${TO} adresine 1 USDC iletme`).kind).toBe('cancel'))

  it.each([
    ['1 USDC gönder mesaj: selam', 'selam'],
    ['1 USDC gönder referans: 42', '42'],
    ['1 USDC gönder etiket: kira', 'kira'],
    ['"kira" notuyla 1 USDC gönder', 'kira'],
    ['not olarak "kira 5 ay" yaz ve 1 USDC gönder', 'kira 5 ay'],
  ])('keeps the memo: %s', (command, memo) => {
    expect(parse(`${TO} adresine ${command}`).actionPayload?.data).toMatchObject({ amount: 1, memo })
  })

  it('asks where a memo without quotation marks starts, and keeps a real quotation read-only', () => {
    expect(refused(`${TO} adresine kira notuyla 1 USDC gönder`)).toContain('Where does the memo start')
    expect(classifyCopilotIntent(`"${TO} adresine 1 USDC gönder"`).kind).toBe('read-only')
    expect(extractCopilotMemo('please note that I hold USDC')).toBeUndefined()
  })
})

describe('an open transfer card', () => {
  it.each(['not ekle: kira', 'memo ekle kira', 'notu kira yap', 'add memo kira'])('sets the memo: %s', (prompt) => {
    expect(parse(prompt, 'mainnet', card('eski')).actionPayload?.data).toMatchObject({ amount: 1, recipient: TO, memo: 'kira' })
  })

  it.each(['notu sil', 'memoyu kaldır', 'notsuz olsun', 'remove the memo'])('removes the memo: %s', (prompt) => {
    const data = parse(prompt, 'mainnet', card('eski')).actionPayload?.data
    expect(data).toMatchObject({ amount: 1, recipient: TO })
    expect(data?.memo).toBeUndefined()
  })

  it('changes the recipient and the amount', () => {
    expect(parse(`${OTHER} adresine olsun`, 'mainnet', card()).actionPayload?.data).toMatchObject({ amount: 1, recipient: OTHER })
    expect(parse("5 USDC'ye çıkar", 'mainnet', card()).actionPayload?.data).toMatchObject({ amount: 5, recipient: TO })
  })

  it('stays open when the memo has no text', () => expect(classifyCopilotIntent('not ekle').kind).toBe('ambiguous'))
})

describe('an answer to "to whom?" or "how much?"', () => {
  const complete = (asked: string, answer: string) => parse(completeSendCommand(asked, answer) ?? '').actionPayload?.data

  it('completes the command that was asked about', () => {
    expect(complete('1 USDC gönder', TO)).toMatchObject({ amount: 1, recipient: TO })
    expect(complete('send 1 USDC', `to ${TO}`)).toMatchObject({ amount: 1, recipient: TO })
    expect(complete('1 USDC gönder not: kira', TO)).toMatchObject({ recipient: TO, memo: 'kira' })
    expect(complete(`${TO} adresine gönder`, '1 USDC')).toMatchObject({ amount: 1, recipient: TO })
    expect(complete(`send to ${TO}`, '1 EURC')).toMatchObject({ amount: 1, tokenSymbol: 'EURC', recipient: TO })
  })

  it('takes a saved name', () => {
    const saved = JSON.stringify([{ address: TO, chainFamily: 'evm', label: 'Ayşe', lastUsedAt: 1 }])
    const localStorage = { getItem: (key: string) => (key.includes('recent_recipients') ? saved : null), setItem() {}, removeItem() {} }
    vi.stubGlobal('localStorage', localStorage)
    vi.stubGlobal('window', { localStorage })
    expect(completeSendCommand('1 USDC gönder', 'Ayşe')).toBe(`${TO} adresine 1 USDC gönder`)
    expect(completeSendCommand('1 USDC gönder', 'Zeynep')).toBeUndefined()
    vi.unstubAllGlobals()
  })

  it('never touches a complete command, another action or a bare number', () => {
    expect(completeSendCommand(`${TO} adresine 1 USDC gönder`, OTHER)).toBeUndefined()
    expect(completeSendCommand(`${TO} adresine 1 USDC gönder`, '5 USDC')).toBeUndefined()
    expect(completeSendCommand("vault'a yatır", '5 USDC')).toBeUndefined()
    expect(completeSendCommand(`${TO} adresine gönder`, '5')).toBeUndefined()
    expect(completeSendCommand(undefined, TO)).toBeUndefined()
  })
})

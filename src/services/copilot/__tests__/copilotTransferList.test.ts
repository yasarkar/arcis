// E7 (ASK-ARCO-INCELEME.md): a transfer to a saved name, and one command for several recipients. A name that is
// skipped, matched loosely or read twice would pay the wrong person, so each such case is refused, not guessed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toTurkishCardTitle, toTurkishReply } from '../../../config/copilotRepliesTr'
import type { NetworkMode } from '../../../config/networks/networkRegistry'
import { isTransactionalAction } from '../../../hooks/useArcCopilot'
import type { CopilotActionPayload, CopilotMessage } from '../../../types/marketplace'
import { getContacts, readContactCommand } from '../../../utils/copilotContacts'
import { classifyCopilotIntent, invalidateCopilotDrafts, latestEditableCopilotDraft } from '../../../utils/copilotIntent'
import { readRecipientNames } from '../../../utils/copilotRecipients'
import { sendPrefillProblem, sendPrefillsFor } from '../../../utils/copilotTransferList'
import { MAX_RECENT_RECIPIENTS, saveRecipient, setRecipientOwner } from '../../../utils/recentRecipients'
import type { PortfolioSnapshot } from '../../portfolioContextService'
import { queryArcisLLM } from '../../llmService'

vi.mock('../../tokenPriceService', async (original) => ({ ...await original<typeof import('../../tokenPriceService')>(), getLiveTokenPrices: async () => ({ USDC: 1, EURC: 1 }) }))
vi.mock('../../arcGasService', async (original) => ({ ...await original<typeof import('../../arcGasService')>(), getDynamicArcGasOptions: async () => ({ isDynamic: false }) }))
// Balances and fees outside Arc are read from their own RPC; this file checks who is paid, not what is left.
vi.mock('../copilotSpendCheck', async (original) => ({ ...await original<typeof import('../copilotSpendCheck')>(), checkDraftSpend: async <T>(result: T) => result, transferFeeOutsideArc: async () => undefined }))

const WALLET = '0x1111111111111111111111111111111111111111'
const [AHMET, AYSE, CAN, YILMAZ, OTHER] = ['a', 'b', 'c', 'd', 'e'].map((digit) => `0x${digit.repeat(40)}`)
/** A correct checksum, and the same address with one letter in the wrong case. */
const CHECKSUMMED = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const MODES = ['testnet', 'mainnet'] as const
const ENGLISH = /\b(?:the|your|write|nothing|was|prepared|saved|with|this|that|each)\b/i

let fetched: string[] = []
beforeEach(() => {
  const store = new Map<string, string>()
  const localStorage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) }
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('window', { localStorage, dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} })
  fetched = []
  vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: RequestInit) => {
    if (String(url).includes('/api/copilot')) fetched.push(String(init?.body))
    throw new Error('offline')
  }))
  for (const [label, address] of [['Ahmet', AHMET], ['Ayşe', AYSE], ['Can', CAN], ['Ahmet Yılmaz', YILMAZ]]) saveRecipient({ address, chainFamily: 'evm', label })
})
afterEach(() => {
  setRecipientOwner('')
  vi.unstubAllGlobals()
})

const portfolio = (mode: NetworkMode, liquidUsdc = 1000) =>
  ({ networkMode: mode, walletAddress: WALLET, liquidUsdc, liquidEurc: 1000, liquidWeth: 10, liquidCirbtc: 1 }) as unknown as PortfolioSnapshot
const ask = (prompt: string, mode: NetworkMode = 'testnet', history: CopilotMessage[] = [], liquidUsdc?: number) =>
  queryArcisLLM(prompt, WALLET, history, portfolio(mode, liquidUsdc), undefined, mode)
const listOf = async (prompt: string, mode: NetworkMode = 'testnet') =>
  ((await ask(prompt, mode)).actionPayload?.data?.transfers as Array<{ recipient: string; amount: string }> | undefined)?.map(({ recipient, amount }) => [recipient, amount])

describe('E7. a saved name in a transfer', () => {
  it.each([
    ["Ahmet'e 5 USDC gönder", AHMET], ['ahmete 5 usdc gönder', AHMET], ["AYŞE'YE 5 USDC gönder", AYSE], ['ayseye 5 usdc yolla', AYSE],
    ["Ahmet'in cüzdanına 5 USDC gönder", AHMET], ["Ahmet'e 5 USDC aktar", AHMET], ["Ahmet'e 5 USDC göndermek istiyorum", AHMET],
    ["Can'a 5 USDC gönder", CAN], ['send 5 USDC to Can', CAN], ['can you send 5 USDC to Can?', CAN], ['send Ayşe 5 USDC', AYSE],
    // The longer name wins, and a purpose or a memo is no recipient.
    ["Ahmet Yılmaz'a 5 USDC gönder", YILMAZ], ["Ahmet için Ayşe'ye 5 USDC gönder", AYSE], ["Ahmet'e 5 USDC gönder not: Ayşe kira", AHMET],
  ])('%s', async (prompt, recipient) => {
    const { actionPayload } = await ask(prompt)
    expect(actionPayload).toMatchObject({ type: 'interactive_send', data: { recipient, amount: 5, tokenSymbol: 'USDC', chain: 'Arc_Testnet' } })
  })

  it('keeps the memo, the network and the token of the sentence', async () => {
    expect((await ask("Ahmet'e 5 USDC gönder not: Ayşe kira")).actionPayload?.data?.memo).toBe('Ayşe kira')
    expect((await ask("Base ağında Ahmet'e 5 EURC gönder")).actionPayload?.data).toMatchObject({ recipient: AHMET, chain: 'Base_Sepolia', tokenSymbol: 'EURC' })
    // Without the name this sentence would be a bridge to the user's own wallet.
    expect((await ask("Ahmet'e Base'e 5 USDC gönder")).actionPayload?.data).toMatchObject({ recipient: AHMET })
  })

  it('also names the recipient of a bridge, a Gateway transfer and a correction', async () => {
    expect(readRecipientNames("50 USDC'yi Base'e Ahmet'e köprüle").text).toContain(AHMET)
    expect((await ask("Gateway'den Ahmet'e 20 USDC gönder")).actionPayload).toMatchObject({ type: 'gateway_preview', data: { recipient: AHMET } })
    for (const prompt of ["Gateway'den Ahmet'e 20 USDC çek", 'withdraw 20 USDC from Gateway to Ahmet']) {
      expect((await ask(prompt)).actionPayload, prompt).toMatchObject({ type: 'gateway_preview', data: { recipient: AHMET } })
      expect((await ask(prompt.replace('Ahmet', 'Zeynep'))).actionPayload, prompt).toBeUndefined()
    }
    expect(readRecipientNames("vault'tan 5 USDC çek")).toEqual({ text: "vault'tan 5 USDC çek", named: [] })
    const draft: CopilotMessage[] = [{ id: 'd', role: 'assistant', content: '', timestamp: 0, actionPayload: { type: 'interactive_send', title: '', draftId: 'd', revision: 1, data: { recipient: OTHER, amount: 5, tokenSymbol: 'USDC', chain: 'Arc_Testnet' } } }]
    expect((await ask('alıcıyı Ahmet yap', 'testnet', draft)).actionPayload?.data).toMatchObject({ recipient: AHMET, amount: 5 })
    expect((await ask('alıcıyı Zeynep yap', 'testnet', draft)).message).toContain('"Zeynep" is not one of your saved contacts')
  })

  it.each([
    "Zeynep'e 5 USDC gönder", 'zeynepe 5 usdc gönder', 'send 5 USDC to Bob', "Ahmet Demir'e 5 USDC gönder", "Mehmet Ahmet'e 5 USDC gönder", "Ahme'e 5 USDC gönder",
    "Ahmet ve Zeynep'e 5'er USDC gönder", `${OTHER} ve Zeynep'e 5 USDC gönder`, `send 5 USDC to ${OTHER} and Bob`, `${OTHER}, Zeynep adreslerine 5 USDC gönder`,
    `${OTHER} adresine 5 USDC gönder ve Zeynep'e 10 USDC gönder`, "Gateway'den Zeynep'e 20 USDC gönder",
  ])('never pays a near match or only the others: %s', async (prompt) => {
    for (const mode of MODES) {
      const result = await ask(prompt, mode)
      expect(result.actionPayload, mode).toBeUndefined()
      expect(result.message, mode).toContain('is not one of your saved contacts')
    }
    expect(fetched).toEqual([])
  })

  it('refuses an unknown name in "aktar", which may be a network, and an ENS name beside a contact', async () => {
    expect((await ask("Zeynep'e 5 USDC aktar")).message).toContain('neither a network Ask Arco supports nor one of your saved contacts')
    const ens = await ask("vitalik.eth ve Ahmet'e 5'er USDC gönder")
    expect(ens.actionPayload).toBeUndefined()
    expect(ens.message).toContain('ENS names are not supported')
  })

  it('asks who gets a bridge that is made "for" a contact', async () => {
    for (const prompt of ["Ahmet için Base'e 50 USDC köprüle", 'bridge 50 USDC to Base for Ahmet', "Gateway'den Base'e 20 USDC çek Ahmet için"]) {
      const result = await ask(prompt)
      expect(result.actionPayload, prompt).toBeUndefined()
      expect(result.message, prompt).toContain('Should this go to Ahmet')
    }
    expect((await ask("Ahmet için Base'e Ayşe'ye 50 USDC köprüle")).actionPayload?.data).toMatchObject({ recipient: AYSE })
    expect((await ask("kira için Base'e 50 USDC köprüle")).actionPayload).toMatchObject({ type: 'interactive_bridge' })
  })

  it('asks when two contacts fit', () => {
    const contacts = [{ name: 'Ay', address: AHMET }, { name: 'Aya', address: AYSE }]
    expect(readRecipientNames('aya 5 USDC gönder', contacts)).toMatchObject({ problem: 'ambiguous' })
    // Only the list can tell that the "n" of "cana" belongs to the name and the "y" of "ayseye" does not.
    expect(readRecipientNames('cana 5 usdc gönder')).toMatchObject({ named: [{ name: 'Can' }] })
    expect(readRecipientNames("Aya'ya 5 USDC gönder", contacts)).toMatchObject({ text: `${AYSE}'e 5 USDC gönder` })
  })

  it('leaves other sentences alone', () => {
    for (const prompt of ["10 USDC'yi EURC'ye çevir", "vault'a 5 USDC yatır", 'Ahmet kim?', "50 USDC'yi Base'e gönder", `${OTHER} adresine kira için 5 USDC gönder`, `Can'a 5 USDC gönder ${OTHER}`]) {
      const contacts = prompt.startsWith("Can'a") ? [] : getContacts()
      expect(readRecipientNames(prompt, contacts), prompt).toEqual({ text: prompt, named: [] })
    }
  })
})

describe('E7. several recipients', () => {
  it.each<[string, Array<[string, string]>]>([
    ["Ahmet ve Ayşe'ye 5'er USDC gönder", [[AHMET, '5'], [AYSE, '5']]],
    ['send 5 USDC each to Ahmet, Ayşe and Can', [[AHMET, '5'], [AYSE, '5'], [CAN, '5']]],
    [`${OTHER} ve Ahmet'e kişi başı 2,5 USDC gönder`, [[OTHER, '2.5'], [AHMET, '2.5']]],
    ["Ahmet'e 5, Ayşe'ye 10 USDC gönder", [[AHMET, '5'], [AYSE, '10']]],
    ['send 5 USDC to Ahmet and 10 USDC to Ayşe', [[AHMET, '5'], [AYSE, '10']]],
    ["Ahmet ve Ayşe'ye toplam 10 USDC gönder", [[AHMET, '5'], [AYSE, '5']]],
    ["1 USDC'yi Ahmet ve Ayşe arasında paylaştır", [[AHMET, '0.5'], [AYSE, '0.5']]],
    ['split 10 USDC between Ahmet and Ayşe', [[AHMET, '5'], [AYSE, '5']]],
  ])('%s', async (prompt, transfers) => {
    for (const mode of MODES) expect(await listOf(prompt, mode), mode).toEqual(transfers)
    expect(fetched).toEqual([])
  })

  it('adds up the total exactly and keeps the network and the token', async () => {
    const { actionPayload } = await ask("Ahmet'e 0.1, Ayşe'ye 0.2 EURC gönder Base ağında")
    expect(actionPayload).toMatchObject({ type: 'transfer_list', data: { totalDecimal: '0.3', tokenSymbol: 'EURC', chain: 'Base_Sepolia', networkMode: 'testnet' } })
  })

  it.each([
    ["Ahmet ve Ayşe'ye 5 USDC gönder", 'Is 5 USDC for each recipient, or for all of them together?'],
    ["Ahmet ve Ayşe'ye toplam 5'er USDC gönder", 'for each recipient, or for all'],
    ["Ahmet ve Ayşe'ye USDC gönder", 'Amount required'],
    ["10 USDC'yi Ahmet, Ayşe ve Can'a eşit paylaştır", '10 USDC cannot be divided evenly by 3'],
    ["Ahmet, Ayşe ve Can'a 5 ve 10 USDC gönder", 'amounts of this list are unclear'],
    ["Ahmet ve Ayşe'ye 5'er TL gönder", 'amounts of this list are unclear'],
    ["Ahmet'e 5 USDC, Ayşe'ye 10 EURC gönder", 'Hangi token'],
    ["Ahmet ve Ayşe'ye bakiyemin yarısını gönder", 'Write the amount for a list'],
    ["Ahmet ve Ayşe'ye 5'er USDC gönder memo kira", 'cannot carry a memo'],
    [`Ahmet, Ayşe ve ${AHMET} adreslerine 5'er USDC gönder`, 'named twice'],
    [`Ahmet ve ${WALLET} adreslerine 5'er USDC gönder`, 'Your own wallet is on this list'],
    [`Ahmet ve 0x${'0'.repeat(40)} adreslerine 5'er USDC gönder`, 'Invalid recipient'],
    [`Ahmet ve 0x1234 adreslerine 5'er USDC gönder`, 'Geçersiz alıcı'],
    ["Ahmet ve Ayşe'ye 0.0000001'er USDC gönder", 'Invalid amount'],
    ["Ahmet ve Ayşe'ye 600'er USDC gönder", 'You have 1000 USDC available on Arc Testnet, but this list needs 1200 USDC.'],
  ])('refuses or asks: %s', async (prompt, message) => {
    const result = await ask(prompt)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain(message)
  })

  it('stops at ten recipients', async () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => `0x${(i + 16).toString(16).padStart(40, '2')}`).join(', ')
    expect(await listOf(`send 1 USDC each to ${many(10)}`)).toHaveLength(10)
    expect((await ask(`send 1 USDC each to ${many(11)}`)).message).toContain('This list is too long')
  })

  it('can never run in the chat, and a confirmation or a correction does not touch it', async () => {
    const { actionPayload } = await ask("Ahmet ve Ayşe'ye 5'er USDC gönder")
    const history: CopilotMessage[] = [{ id: 'a', role: 'assistant', content: '', timestamp: 0, actionPayload }]
    expect(isTransactionalAction(actionPayload!.type)).toBe(false)
    expect(latestEditableCopilotDraft(history)).toBeUndefined()
    expect(invalidateCopilotDrafts(history)[0].actionPayload).toBeUndefined()
    expect((await ask('evet', 'testnet', history)).message).toContain('Confirm with the button')
    expect((await ask('miktarı 10 yap', 'testnet', history)).actionPayload).toBeUndefined()
    const { executeDirectCopilotAction } = await import('../../copilotExecutionService')
    const request = vi.fn()
    const receipt = await executeDirectCopilotAction(actionPayload!, WALLET, { request }, undefined, undefined, 'testnet')
    expect(receipt.status).toBe('FAILED')
    expect(request).not.toHaveBeenCalled()
  })

  it('fills one Send form per recipient, only for the wallet and network it was written for', async () => {
    const { actionPayload } = await ask("Ahmet'e 5, Ayşe'ye 10 USDC gönder")
    const [first, second] = sendPrefillsFor(actionPayload as CopilotActionPayload)
    expect(first).toEqual({ networkMode: 'testnet', chainKey: 'Arc_Testnet', token: 'USDC', amount: '5', recipient: AHMET })
    expect(second).toMatchObject({ amount: '10', recipient: AYSE })
    const wallet = { networkMode: 'testnet', authSource: 'evm', walletAddress: WALLET } as const
    expect(sendPrefillProblem(first, wallet)).toBeUndefined()
    expect(sendPrefillProblem(first, { ...wallet, networkMode: 'mainnet' })).toContain('prepared for Arc Testnet')
    expect(sendPrefillProblem(first, { ...wallet, walletAddress: AHMET })).toContain('the wallet you are connected with')
    expect(sendPrefillProblem(first, { ...wallet, walletAddress: '' })).toContain('Connect an EVM wallet')
    expect(sendPrefillProblem({ ...first, chainKey: 'Ethereum' }, wallet)).toContain('cannot send on')
    expect(sendPrefillProblem({ ...first, token: 'cirBTC', chainKey: 'Base_Sepolia' }, wallet)).toContain('cannot send cirBTC')
    expect(sendPrefillProblem({ ...first, recipient: CHECKSUMMED.replace('dA6', 'DA6') }, wallet)).toContain('looks mistyped')
  })
})

describe('E7. contacts', () => {
  it.each([
    [`${OTHER} adresini Zeynep olarak kaydet`, 'Zeynep'], [`${OTHER}'yı Zeynep olarak kaydeder misin?`, 'Zeynep'], [`Zeynep'i kişilere ekle: ${OTHER}`, 'Zeynep'],
    [`save ${OTHER} as Bob Stone`, 'Bob Stone'], [`can you add ${OTHER} to my contacts as Bob?`, 'Bob'], [`${OTHER} adresini kişilere Ali Can diye ekle`, 'Ali Can'],
  ])('saves: %s', async (prompt, name) => {
    const result = await ask(prompt)
    expect(result).toMatchObject({ keepsDraft: true })
    expect(result.message).toContain(OTHER)
    expect(getContacts()[0]).toEqual({ name, address: OTHER })
  })

  // The first row is the user's own sentence of 2026-12-26: it was taken for an amount without a command.
  it.each([
    ['A adresini Metamask2 olarak kayıt et', 'Metamask2'], ['A adresini Zeynep olarak kayıt et', 'Zeynep'], ['save A as Metamask2', 'Metamask2'],
    ['A adresini Zeynep olarak kayıt eder misin?', 'Zeynep'], ['A adresini Zeynep olarak kayıt edebilir misin', 'Zeynep'], ['A adresini Zeynep olarak kaydedebilir misin', 'Zeynep'],
    ['A adresini Zeynep olarak kayıt etmek istiyorum', 'Zeynep'], ['A adresini Zeynep olarak kayit yap', 'Zeynep'], ['A ADRESİNİ ZEYNEP OLARAK KAYIT ET', 'ZEYNEP'],
    ['A adresini kişi listeme Zeynep olarak ekler misin', 'Zeynep'], ['A adresini Zeynep adında kaydet', 'Zeynep'], ['A adresinin adını Zeynep yap', 'Zeynep'],
    ['A adresine Zeynep adını ver', 'Zeynep'], ['A Zeynep kaydet', 'Zeynep'], ['save A Zeynep', 'Zeynep'], ['register A as Zeynep', 'Zeynep'], ['A adresini Ali Can olarak kayıt et', 'Ali Can'],
  ])('saves another wording: %s', async (prompt, name) => {
    const result = await ask(prompt.replace('A', OTHER), 'mainnet')
    expect(result).toMatchObject({ keepsDraft: true })
    expect(result.actionPayload).toBeUndefined()
    expect(getContacts()[0]).toEqual({ name, address: OTHER })
    expect(fetched).toHaveLength(0)
  })

  it.each([
    ['A adresini Zeynep olarak kaydt', 'Did you want to save'], ['A adresini Zeynep olrak kaydet', 'Which name?'], ['A adresini Ali Can kaydet', 'Which name?'], ['save A to history', 'Which name?'],
    ['bu adresi Zeynep olarak kaydet', 'Which address?'], ["Zeynep'i kişilere ekle", 'Which address?'], ['kişi ekle', 'Which address?'], ['Zeynep: A', 'What should happen with this address?'],
    ['A adresini Metamask 2 olarak kaydet', 'without a space'], ['A adresini 2Zeynep olarak kaydet', 'cannot be used'], ['save A as USDC2', 'cannot be used as a name'], ['save A as Base2', 'cannot be used as a name'],
    [`A adresini Zeynep, ${AHMET} adresini Ali olarak kaydet`, 'One contact at a time'],
  ])('asks instead of leaving it to the model: %s', async (prompt, message) => {
    expect((await ask(prompt.replace('A', OTHER), 'mainnet')).message).toContain(message)
    expect(getContacts()).toHaveLength(4)
    expect(fetched).toHaveLength(0)
  })

  it('pays a name that ends in a number, and names an unknown one', async () => {
    await ask(`${OTHER} adresini Metamask2 olarak kayıt et`)
    for (const prompt of ["Metamask2'ye 5 USDC gönder", 'metamask2ye 5 USDC gönder', 'Metamask2 adresine 5 USDC gönder', "Metamask2'nin cüzdanına 5 USDC gönder", 'send 5 USDC to Metamask2']) {
      expect((await ask(prompt)).actionPayload?.data, prompt).toMatchObject({ recipient: OTHER, amount: 5 })
    }
    expect((await ask('Metamask3 adresine 5 USDC gönder')).message).toContain('"Metamask3" is not one of your saved contacts')
    expect((await ask("Metamask2'yi kişilerden sil")).message).toContain('was removed')
  })

  it('lists, renames and removes', async () => {
    expect((await ask('kişilerim')).message).toContain(`<strong>Ayşe</strong>: <code>${AYSE}</code>`)
    await ask(`save ${AHMET} as Mehmet`)
    expect(getContacts().filter(({ address }) => address === AHMET)).toEqual([{ name: 'Mehmet', address: AHMET }])
    expect((await ask("Mehmet'i kişilerden sil")).message).toContain('<strong>Mehmet</strong> was removed')
    expect(getContacts()).toHaveLength(3)
    expect((await ask("Mehmet'e 5 USDC gönder")).message).toContain('is not one of your saved contacts')
    expect((await ask("Mehmet'i kişilerden sil")).message).toContain('No saved contact has this name')
  })

  it.each([
    [`save ${OTHER} as ahmet`, 'already saved with another address'], [`save ${OTHER} as USDC`, 'cannot be used as a name'], [`save ${OTHER} as Base`, 'cannot be used as a name'],
    [`${OTHER} adresini Kasa olarak kaydet`, 'cannot be used as a name'], [`save ${OTHER} as Bob now`, 'cannot be used as a name'], [`${OTHER} adresini kaydet`, 'Which name?'],
    [`save ${WALLET} as Zeynep`, 'your own wallet'], [`save ${OTHER}4 as Zeynep`, 'Invalid address'], [`save 0x${'0'.repeat(40)} as Zeynep`, 'Invalid address'],
    [`save ${CHECKSUMMED.replace('dA6', 'DA6')} as Zeynep`, 'looks mistyped'], [`save ${OTHER} as Bob <b>`, 'cannot be used'],
  ])('refuses: %s', async (prompt, message) => {
    expect((await ask(prompt)).message).toContain(message)
    expect(getContacts()).toHaveLength(4)
  })

  it('says so when the browser does not store it', async () => {
    vi.mocked(localStorage).setItem = () => { throw new Error('blocked') }
    const silent = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await ask(`save ${OTHER} as Zeynep`)).message).toContain('could not be changed')
    silent.mockRestore()
  })

  // The user's report of 2026-12-26: the list was stored, but this sentence went to the model, which has no list.
  it.each(['kayıtlı adresleri sırala', 'kayıtlı adreslerim neler?', 'kaydettiğim adresleri göster', 'bana kayıtlı tüm adresleri listeler misin?', 'kaydettiğim adresleri hatırlıyor musun?',
    'hangi adresleri kaydettim?', 'adres defterimi aç', 'show my saved addresses', 'what addresses did I save?', 'who are my contacts?',
  ])('lists: %s', async (prompt) => {
    const { message } = await ask(prompt, 'mainnet')
    expect([...message.matchAll(/• <strong>(.+?)<\/strong>/g)].map(([, name]) => name)).toEqual(['Ahmet', 'Ahmet Yılmaz', 'Ayşe', 'Can'])
    expect(fetched).toHaveLength(0)
  })

  it.each([["Ahmet'in adresi ne?", AHMET], ['Ayşe kim?', AYSE], ["what is Can's address?", CAN], ['Ahmet Yılmaz kayıtlı mı?', YILMAZ], [`${AYSE} kimin adresi?`, 'Ayşe'], [`whose address is ${CAN}?`, 'Can'],
    [`${OTHER} kayıtlı mı?`, 'Not in the contacts of this wallet'], ['Mehmet kayıtlı mı?', 'Not in the contacts of this wallet'], [`${WALLET} kimin adresi?`, 'your own wallet'],
    ['kayıtlı adresleri sil', 'removed one at a time'],
  ])('looks up: %s', async (prompt, answer) => {
    expect((await ask(prompt, 'mainnet')).message).toContain(answer)
    expect(getContacts()).toHaveLength(4)
    expect(fetched).toHaveLength(0)
  })

  it('leaves other questions about addresses and people to the assistant', () => {
    for (const prompt of ["USDC'nin adresi ne?", 'cüzdan adresim ne?', 'Vitalik kim?', 'who is Satoshi?', 'kayıtlı işlemleri göster', `${OTHER} nedir?`, 'son gönderdiğim adresler', "Ahmet'e 5 USDC gönder"]) {
      expect(readContactCommand(prompt), prompt).toBeUndefined()
    }
  })

  it('pays the contact of the connected wallet only', async () => {
    setRecipientOwner(WALLET)
    expect((await ask("Ahmet'e 5 USDC gönder")).actionPayload?.data?.recipient).toBe(AHMET)
    setRecipientOwner(CAN)
    const refused = await ask("Ahmet'e 5 USDC gönder")
    expect(refused.actionPayload).toBeUndefined()
    expect(refused.message).toContain('Each wallet has its own contacts')
    expect((await ask('kayıtlı adresleri sırala')).message).toContain('This wallet has no saved contacts')
    await ask(`${OTHER} adresini Ahmet olarak kaydet`)
    expect((await ask("Ahmet'e 5 USDC gönder")).actionPayload?.data?.recipient).toBe(OTHER)
    setRecipientOwner(WALLET)
    expect((await ask("Ahmet'e 5 USDC gönder")).actionPayload?.data?.recipient).toBe(AHMET)
  })

  it('saves and lists nothing without a wallet', async () => {
    for (const prompt of [`${OTHER} adresini Zeynep olarak kaydet`, 'kişilerim', "Ahmet'i kişilerden sil"]) {
      expect((await queryArcisLLM(prompt, '', [], undefined, undefined, 'mainnet')).message, prompt).toContain('Connect a wallet first')
    }
    expect(getContacts()).toHaveLength(4)
  })

  it('never drops a contact for a newer address', () => {
    for (let i = 1; i <= MAX_RECENT_RECIPIENTS + 5; i++) saveRecipient({ address: `0x${i.toString(16).padStart(40, '3')}` })
    expect(getContacts()).toHaveLength(4)
  })

  it('is not read from a transfer, a question or another command', () => {
    for (const prompt of [`${OTHER} adresine 5 USDC gönder ve Zeynep olarak kaydet`, `${OTHER} adresini nasıl kaydederim?`, `can i save ${OTHER} as Bob?`, `don't save ${OTHER} as Bob`, 'USDC/EURC havuzundan likidite çıkar', 'add 50 USDC to pool as LP', "Ahmet'i sil", `${OTHER} adresine 5$ öde Zeynep olarak kaydet`, `${OTHER} adresini Zeynep olarak kaydet ve 5 USDC gönder`, `${OTHER} adresini Zeynep olarak kayıt etme`, 'bunu favori olarak kaydet', 'notu sil', `${OTHER} adresini alıcı yap`]) {
      expect(readContactCommand(prompt), prompt).toBeUndefined()
    }
    expect(classifyCopilotIntent('kişilerim')).toMatchObject({ kind: 'app' })
  })

  it('keeps a name of another wallet out of the history sent to the server', async () => {
    const turn = (id: string, role: 'user' | 'assistant', content: string): CopilotMessage => ({ id, role, content, timestamp: 0 })
    setRecipientOwner(CAN)
    await ask('How does Arc finality work?', 'testnet', [turn('1', 'user', "Ahmet'in adresi ne?"), turn('2', 'assistant', `Ahmet: ${AHMET}`), turn('3', 'user', 'merhaba')])
    expect(fetched.length).toBeGreaterThan(0)
    expect(fetched.join()).toContain('merhaba')
    expect(fetched.join()).not.toContain(AHMET)
  })

  it('sends neither the list nor its commands to the server', async () => {
    const turn = (id: string, role: 'user' | 'assistant', content: string): CopilotMessage => ({ id, role, content, timestamp: 0 })
    await ask('How does Arc finality work?', 'testnet', [
      turn('1', 'user', `${AHMET} adresini Ahmet olarak kaydet`), turn('2', 'assistant', `Ahmet: ${AHMET}`), turn('3', 'user', 'merhaba'), turn('4', 'assistant', 'Merhaba!'),
    ])
    expect(fetched.length).toBeGreaterThan(0)
    expect(fetched.join()).toContain('merhaba')
    expect(fetched.join()).not.toContain('Ahmet')
  })
})

describe('E7. Turkish', () => {
  it.each([
    "Ahmet için Base'e 50 USDC köprüle", "Ahmet ve Ayşe'ye 5'er USDC gönder", "Ahmet ve Ayşe'ye 5 USDC gönder", "Zeynep'e 5 USDC gönder", 'kişilerim', `${OTHER} adresini Zeynep olarak kaydet`, `${OTHER} adresini USDC olarak kaydet`,
    `${OTHER} adresini Ahmet olarak kaydet`, "Ahmet'i kişilerden sil", "Mert'i kişilerden sil", `${OTHER} adresini kaydet`, "Ahmet ve Ayşe'ye 5'er USDC gönder memo kira", "10 USDC'yi Ahmet, Ayşe ve Can'a eşit paylaştır",
    "Ahmet ve Ayşe'ye 5'er TL gönder", "Ahmet ve Ayşe'ye 600'er USDC gönder", "Ahmet ve Ayşe'ye bakiyemin yarısını gönder",
  ])('answers in Turkish: %s', async (prompt) => {
    expect(toTurkishReply((await ask(prompt)).message)).not.toMatch(ENGLISH)
  })

  it('has a Turkish card heading', () => expect(toTurkishCardTitle('Transfer List')).toBe('Transfer Listesi'))
})

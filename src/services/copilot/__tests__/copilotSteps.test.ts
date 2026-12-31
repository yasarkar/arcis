// E8 (ASK-ARCO-INCELEME.md): "çevir ve gönder" in one message. The steps run in the order they were written, each
// behind its own confirmation, and a step that spends the result of another one uses the measured amount only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toTurkishCardTitle, toTurkishReply } from '../../../config/copilotRepliesTr'
import type { NetworkMode } from '../../../config/networks/networkRegistry'
import type { CopilotActionPayload } from '../../../types/marketplace'
import type { InlineExecutionReceipt } from '../../../types/sessionKey'
import { invalidateCopilotDrafts } from '../../../utils/copilotIntent'
import { carriedAmount, carriedPercent, readCopilotSteps } from '../../../utils/copilotSteps'
import { saveRecipient } from '../../../utils/recentRecipients'
import { parseLocalIntentFallback } from '../../llmService'
import { checkCopilotSteps, nextCopilotStep } from '../copilotStepPlan'

const WALLET = '0x1111111111111111111111111111111111111111'
const TO = '0x2222222222222222222222222222222222222222'
const OTHER = '0x3333333333333333333333333333333333333333'
const AHMET = `0x${'a'.repeat(40)}`
const ENGLISH = /\b(?:the|your|write|nothing|was|prepared|step|with|this|that|each)\b/i

beforeEach(() => {
  const store = new Map<string, string>()
  const localStorage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) }
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('window', { localStorage, dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} })
  saveRecipient({ address: AHMET, chainFamily: 'evm', label: 'Ahmet' })
})
afterEach(() => vi.unstubAllGlobals())

const texts = (prompt: string) => readCopilotSteps(prompt)?.map((step) => step.text)
const check = (prompt: string, mode: NetworkMode = 'testnet') => {
  const steps = readCopilotSteps(prompt)
  if (!steps) throw new Error(`not read as steps: ${prompt}`)
  return checkCopilotSteps(steps, WALLET, mode)
}
const refusal = (prompt: string, mode?: NetworkMode) => {
  const result = check(prompt, mode)
  return result.ok ? 'ok' : result.message
}

describe('E8. reading the steps', () => {
  const swap = "50 USDC'yi EURC'ye çevir"
  it.each<[string, string[]]>([
    [`${swap} ve Ahmet'e gönder`, [swap, "Ahmet'e gönder"]],
    [`50 USDC'yi EURC'ye çevirip Ahmet'e gönder`, [swap, "Ahmet'e gönder"]],
    [`50 USDC'yi EURC'ye çevirdikten sonra Ahmet'e gönder`, [swap, "Ahmet'e gönder"]],
    [`50 USDC'yi EURC'ye çevirip Ahmet'e gönderir misin?`, [swap, "Ahmet'e gönder"]],
    [`Önce 50 USDC'yi EURC'ye çevir, sonra Ahmet'e gönder.`, [swap, "Ahmet'e gönder"]],
    [`swap 50 USDC to EURC and then send it to ${TO}`, ['swap 50 USDC to EURC', `send it to ${TO}`]],
    [`can you swap 50 USDC to EURC and send it to ${TO}?`, ['swap 50 USDC to EURC', `send it to ${TO}`]],
    [`vault'tan 50 USDC çek, EURC'ye çevir ve Ahmet'e gönder`, ["vault'tan 50 USDC çek", "EURC'ye çevir", "Ahmet'e gönder"]],
    // The memo belongs to the last step, whatever it says.
    [`${swap} ve Ahmet'e gönder not: kira ve aidat, çevir`, [swap, "Ahmet'e gönder not: kira ve aidat, çevir"]],
  ])('%s', (prompt, steps) => expect(texts(prompt)).toEqual(steps))

  it.each([
    swap, `50 USDC ve 50 EURC'yi havuza ekle`, 'add 50 USDC and 50 EURC to the USDC/EURC pool', "Ahmet'e 5 USDC gönder ve " + TO + ' adresine 10 USDC gönder',
    `${swap} ve bakiyemi göster`, `${swap} ama gönderme`, `50 USDC'yi EURC'ye çevirip Ahmet'e gönderirsem ne olur?`, `"${swap} ve Ahmet'e gönder"`,
    // Another order or time than the written one is never guessed.
    `Ahmet'e göndermeden önce ${swap}`, `send 5 USDC to ${TO} after you swap 10 EURC to USDC`, `${swap} 10 dakika sonra Ahmet'e gönder`, `swap 50 USDC to EURC and send it to ${TO} when it reaches 1.2`,
  ])('is not a list of steps: %s', (prompt) => expect(readCopilotSteps(prompt)).toBeUndefined())
})

describe('E8. checking them before the first card', () => {
  it.each([
    "50 USDC'yi EURC'ye çevir ve Ahmet'e gönder", `swap 50 USDC to EURC, then send half to ${TO}`, "100 USDC'yi EURC'ye çevir ve onunla WETH al",
    "vault'tan 50 USDC çek ve Base'e köprüle", "50 USDC'yi EURC'ye çevir ve Base'e köprüle", "Base'den Arc'a 50 USDC köprüle, sonra vault'a yatır",
    "50 USDC'yi Base'e köprüle ve Ahmet'e gönder", 'swap 50 USDC to EURC and add it to the USDC/EURC pool', "USDC'min yarısını EURC'ye çevir ve Ahmet'e gönder",
    "50 USDC'yi EURC'ye çevir ve 10 USDC'yi vault'a yatır", "ücretleri topla ve 10 USDC'yi vault'a yatır",
  ])('accepts on Testnet: %s', (prompt) => expect(refusal(prompt)).toBe('ok'))

  it.each(["50 USDC'yi EURC'ye çevir ve Ahmet'e gönder", "50 USDC'yi Base'e köprüle ve Ahmet'e gönder"])('accepts on Mainnet: %s', (prompt) => expect(refusal(prompt, 'mainnet')).toBe('ok'))

  it.each<[string, string]>([
    ["50 USDC'yi EURC'ye çevir ve Zeynep'e gönder", 'is not one of your saved contacts'],
    ["50 USDC'yi EURC'ye çevir ve gönder", 'Recipient required'],
    ["50 USDC'yi EURC'ye çevir ve vitalik.eth adresine gönder", 'ENS'],
    ["USDC'yi EURC'ye çevir ve Ahmet'e gönder", 'Step 1 cannot be prepared'],
    [`50 USDC'yi EURC'ye çevir ve ${TO} ve ${OTHER} adreslerine gönder`, 'Step 2 cannot be prepared'],
    // The vault takes USDC only; the user's other USDC must not replace the EURC.
    ["50 USDC'yi EURC'ye çevir ve vault'a yatır", 'Step 2'],
    ["50 USDC'yi EURC'ye çevir ve WETH'i Ahmet'e gönder", 'Step 2'],
    ["ücretleri topla ve vault'a yatır", 'Step 2 needs an amount'],
    [`Base'e ${TO} adresine 50 USDC köprüle ve Ahmet'e gönder`, 'Step 2 needs an amount'],
    ["50 USDC'yi Base'e köprüle ve Ahmet'e 10 USDC gönder", 'On which network is step 2?'],
    ["50 USDC'yi Base'e köprüle ve vault'a yatır", 'Step 2'],
    ["50 EURC'yi Base'e köprüle ve Ahmet'e gönder", 'Step 1 is signed in another tab'],
    ["Gateway'e 50 USDC yatır ve 10 USDC'yi EURC'ye çevir", 'Step 1 is signed in another tab'],
    ["10 USDC'yi EURC'ye çevir ve WETH'e çevir ve EURC'ye çevir ve Ahmet'e gönder", 'too many steps'],
  ])('starts nothing: %s', (prompt, reason) => {
    const message = refusal(prompt)
    expect(message).toContain(reason)
    expect(toTurkishReply(message).split('\n')[0]).not.toMatch(ENGLISH)
  })
})

it('E8. a memo a Circle Wallet cannot send stops the message before its first step', () => {
  const steps = readCopilotSteps("50 USDC'yi EURC'ye çevir ve Ahmet'e gönder not: kira")!
  for (const mode of ['testnet', 'mainnet'] as const) {
    const result = checkCopilotSteps(steps, WALLET, mode, 'ucw')
    expect(result).toMatchObject({ ok: false })
    expect((result as { message: string }).message).toContain('A Circle Wallet transfer cannot carry a memo')
    for (const other of ['evm', 'passkey', undefined] as const) expect(checkCopilotSteps(steps, WALLET, mode, other)).toEqual({ ok: true })
  }
})

describe('E8. the amount of the next step', () => {
  const card = (prompt: string, mode: NetworkMode = 'testnet') => parseLocalIntentFallback(prompt, WALLET, undefined, undefined, undefined, undefined, mode).actionPayload!
  const receipt = (fields: Partial<InlineExecutionReceipt>): InlineExecutionReceipt =>
    ({ id: 'r', actionType: 'swap', title: '', status: 'SUCCESS', txHash: '0x1', gasUsdc: 0, settlementLatencyMs: 0, timestamp: 0, ...fields })
  const next = (prompt: string, first: string, fields: Partial<InlineExecutionReceipt>, mode: NetworkMode = 'testnet') =>
    nextCopilotStep(readCopilotSteps(prompt)![1], 2, card(first, mode), receipt(fields), WALLET, mode)
  const SWAP = "50 USDC'yi EURC'ye çevir"

  it('is what arrived, and the step then reads as an ordinary command', () => {
    const step = next(`${SWAP} ve Ahmet'e gönder not: kira`, SWAP, { amountOut: 45.987654 })
    expect(step).toEqual({ ok: true, prompt: "45.987654 EURC'yi Ahmet'e gönder not: kira", received: '45.987654 EURC' })
    expect(card(`45.987654 EURC'yi ${AHMET} adresine gönder not: kira`).data).toMatchObject({ amount: 45.987654, tokenSymbol: 'EURC', recipient: AHMET, memo: 'kira' })
    expect(next(`${SWAP} ve yarısını Ahmet'e gönder`, SWAP, { amountOut: 45 })).toMatchObject({ prompt: "22.5 EURC'yi Ahmet'e gönder" })
  })

  it('follows a bridge to its network, less the bridge fee', () => {
    const step = next("50 USDC'yi Base'e köprüle ve Ahmet'e gönder", "50 USDC'yi Base'e köprüle", { actionType: 'bridge', amountIn: 50, amountOut: 49.9 })
    expect(step).toMatchObject({ ok: true, received: '49.9 USDC' })
    expect(card((step as { prompt: string }).prompt.replace('Ahmet', AHMET)).data).toMatchObject({ chain: 'Base_Sepolia', amount: 49.9, tokenSymbol: 'USDC' })
  })

  it('uses the redeemed USDC of a vault withdrawal', () => {
    expect(next("vault'tan 50 USDC çek ve EURC'ye çevir", "vault'tan 50 USDC çek", { actionType: 'withdraw', receivedAmountA: '49.999999' })).toMatchObject({ prompt: "49.999999 USDC'yi EURC'ye çevir" })
  })

  it('leaves a step with its own amount as it was written', () => {
    expect(next(`${SWAP} ve 10 USDC'yi vault'a yatır`, SWAP, {})).toEqual({ ok: true, prompt: "10 USDC'yi vault'a yatır" })
  })

  it.each<[string, Partial<InlineExecutionReceipt>, string]>([
    ['unknown', {}, 'could not be read'],
    ['only quoted', { amountOut: 45, isAmountOutQuoted: true }, 'could not be read'],
    ['not a number', { amountOut: Number.NaN }, 'could not be read'],
    ['pending', { status: 'PENDING', amountOut: 45 }, 'not confirmed yet'],
    ['in the session account', { amountOut: 45, sessionCustody: {} as InlineExecutionReceipt['sessionCustody'] }, 'still in your session account'],
  ])('is not guessed when it is %s', (_name, fields, reason) => {
    const step = next(`${SWAP} ve Ahmet'e gönder`, SWAP, fields)
    expect(step).toMatchObject({ ok: false })
    const { message } = step as { message: string }
    expect(message).toContain(reason)
    expect(message).toContain("Ahmet'e gönder")
    expect(toTurkishReply(message)).not.toMatch(ENGLISH)
  })

  it('is rounded down, and never written as "1.234", which could mean one thousand', () => {
    expect(carriedAmount('1.234', 100, 6)).toBe('1.2340')
    expect(carriedAmount('0.000001', 50, 6)).toBeUndefined()
    expect(carriedAmount('0.123456789012345678', 100, 18)).toBe('0.123456789012')
    expect(carriedAmount('10', 33.3, 6)).toBe('3.33')
    expect(carriedAmount('NaN', 100, 6)).toBeUndefined()
  })

  it('takes "my EURC" as the whole balance and "all of it" as the result', () => {
    const second = (prompt: string) => carriedPercent(readCopilotSteps(prompt)![1])
    expect(second(`${SWAP} ve tüm EURC'mi Ahmet'e gönder`)).toBeUndefined()
    expect(second(`swap 50 USDC to EURC and send all my EURC to ${TO}`)).toBeUndefined()
    expect(second(`${SWAP} ve EURC'nin tamamını Ahmet'e gönder`)).toBe(100)
    expect(second(`swap 50 USDC to EURC and send half of it to ${TO}`)).toBe(50)
  })
})

it('E8. a waiting step disappears with a new command, and has a Turkish heading', () => {
  const actionPayload: CopilotActionPayload = { type: 'next_step', title: 'Next Step', data: {} }
  expect(invalidateCopilotDrafts([{ id: 'n', role: 'assistant', content: '', timestamp: 0, actionPayload }])[0].actionPayload).toBeUndefined()
  expect(toTurkishCardTitle('Next Step')).toBe('Sıradaki Adım')
})

describe('ETH and WETH stay two tokens between steps outside Arc', () => {
  it('sends the ETH a swap brought, and never sends it as WETH', () => {
    expect(refusal(`Base'de 100 USDC'yi ETH'ye çevir ve ETH'yi ${TO} adresine gönder`, 'mainnet')).toBe('ok')
    expect(refusal(`Base'de 100 USDC'yi ETH'ye çevir ve ${TO} adresine gönder`, 'mainnet')).toBe('ok')
    expect(refusal(`Base'de 100 USDC'yi ETH'ye çevir ve WETH'i ${TO} adresine gönder`, 'mainnet')).not.toBe('ok')
    expect(refusal(`Base'de 100 USDC'yi WETH'e çevir ve ETH'yi ${TO} adresine gönder`, 'mainnet')).not.toBe('ok')
  })
})

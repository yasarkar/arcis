// The token, amount, recipient and destination a user writes must reach the confirmation card unchanged.
// Each case below once produced a valid-looking card for a different transaction (ASK-ARCO-INCELEME.md, 1–5).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { NetworkMode } from '../../config/networks/networkRegistry'
import type { CopilotActionPayload, CopilotMessage } from '../../types/marketplace'
import { normalizeAmountWords, parseCopilotPromptAmount } from '../../utils/copilotAmount'
import { parseLocalIntentFallback, sendRecipientGuidance } from '../llmService'

const WALLET = '0x1111111111111111111111111111111111111111'
const TO = '0x2222222222222222222222222222222222222222'
const OTHER = '0x3333333333333333333333333333333333333333'
const MODES: NetworkMode[] = ['testnet', 'mainnet']

const parse = (prompt: string, mode: NetworkMode = 'testnet', history?: CopilotMessage[]) =>
  parseLocalIntentFallback(prompt, WALLET, undefined, history, undefined, undefined, mode)
const draft = (type: string, data: Record<string, unknown>): CopilotMessage[] => [{
  id: 'd', role: 'assistant', content: 'Prepared.', timestamp: 0,
  actionPayload: { type, title: '', draftId: 'd', revision: 1, data } as CopilotActionPayload,
}]

describe.each(MODES)('1. a network name is not a token (%s)', (mode) => {
  const chain = mode === 'mainnet' ? 'Ethereum' : 'Ethereum_Sepolia'
  it.each([
    [`send 50 USDC to ${TO} on Ethereum`, 'USDC'],
    [`send 50 USDC to ${TO} on eth`, 'USDC'],
    [`Ethereum ağında ${TO} adresine 50 USDC gönder`, 'USDC'],
    [`${TO} adresine Ethereum ağından 50 USDC gönder`, 'USDC'],
    [`send 50 EURC to ${TO} on Ethereum`, 'EURC'],
    [`send 50 WETH to ${TO} on Ethereum`, 'WETH'],
  ])('%s', (prompt, tokenSymbol) => {
    expect(parse(prompt, mode).actionPayload?.data).toMatchObject({ tokenSymbol, amount: 50, chain, recipient: TO })
  })

  it('still reads ETH as the token when it is the amount', () => {
    expect(parse(`send 0.5 ETH to ${TO}`, mode).actionPayload?.data).toMatchObject({ tokenSymbol: 'WETH', amount: 0.5 })
    expect(parse(`${TO} adresine 0,5 ETH gönder`, mode).actionPayload?.data).toMatchObject({ tokenSymbol: 'WETH', amount: 0.5 })
  })

  it.each([`send 10 USDC worth of EURC to ${TO}`, `Ethereum gönder ${TO} 5`])('asks instead of guessing: %s', (prompt) => {
    const result = parse(prompt, mode)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('Hangi token')
  })

  it('keeps the draft token when only the network changes', () => {
    const history = draft('interactive_send', { tokenSymbol: 'EURC', amount: 5, recipient: TO, chain: mode === 'mainnet' ? 'Arc' : 'Arc_Testnet' })
    expect(parse('ağı Ethereum olarak değiştir', mode, history).actionPayload?.data).toMatchObject({ tokenSymbol: 'EURC', chain })
  })
})

describe('2. number words scale the amount', () => {
  it.each([
    ['5 bin USDC', '5000'], ['5k USDC', '5000'], ['5kUSDC', '5000'], ['2,5 bin dolar', '2500'], ['2.5k USDC', '2500'],
    ['1 milyon USDC', '1000000'], ['1m USDC', '1000000'], ['5 bin 500 USDC', '5500'], ['1 milyon 500 bin USDC', '1500000'],
    ['5 buçuk USDC', '5.5'], ['5 thousand USDC', '5000'], ['0.0005k USDC', '0.5'], ['miktarı 2 bine çıkar', '2000'],
  ])('%s → %s', (prompt, decimal) => {
    expect(parseCopilotPromptAmount(prompt)).toMatchObject({ status: 'valid', decimal })
  })

  it.each([['2.500 bin USDC', 'ambiguous'], ['1,5 bin 500 USDC', 'invalid'], ['-5k USDC', 'invalid'], ['1e3k USDC', 'invalid']])(
    'refuses %s', (prompt, status) => {
      expect(parseCopilotPromptAmount(prompt).status).toBe(status)
    }
  )

  it.each(['5 mi', '5 me', '10 minutes', '%5 kayma', 'yüzde 5'])('does not touch "%s"', (text) => {
    expect(normalizeAmountWords(text)).toBe(text)
  })

  it.each<[string, Record<string, unknown>]>([
    ["5 bin USDC'yi EURC'ye çevir", { fromToken: 'USDC', toToken: 'EURC', amount: 5000 }],
    ['swap 5k USDC to EURC', { fromToken: 'USDC', toToken: 'EURC', amount: 5000 }],
    ["2,5 bin dolar yatır vault'a", { amount: 2500 }],
    ['add 5k USDC to USDC/EURC pool', { amountA: 5000 }],
    ['withdraw 2k USDC from vault', { withdrawMode: 'usdc', withdrawValue: '2000' }],
    ['withdraw 2k af-USDC from vault', { withdrawMode: 'shares', withdrawValue: '2000' }],
    ['bridge 5k USDC to Base', { amount: 5000 }],
  ])('%s', (prompt, data) => {
    expect(parse(prompt).actionPayload?.data).toMatchObject(data)
  })

  it.each(['2 bin yap', 'make it 2k', 'miktarı 2 bine çıkar'])('scales a draft correction: %s', (prompt) => {
    const history = draft('interactive_send', { tokenSymbol: 'USDC', amount: 100, recipient: TO, chain: 'Arc_Testnet' })
    expect(parse(prompt, 'testnet', history).actionPayload?.data).toMatchObject({ amount: 2000, tokenSymbol: 'USDC' })
  })

  it.each(['2 bin', '2k', '€25'])('a bare amount still never edits the open draft: %s', (prompt) => {
    const history = draft('interactive_send', { tokenSymbol: 'USDC', amount: 100, recipient: TO, chain: 'Arc_Testnet' })
    expect(parse(prompt, 'testnet', history).actionPayload).toBeUndefined()
  })

  it('does not spend USDC when a scaled amount belongs to the received token', () => {
    expect(parse('USDC ile 5k EURC al').actionPayload).toBeUndefined()
  })

  it('asks when letters after the number cannot be read', () => {
    expect(parse(`send 5x USDC to ${TO}`).actionPayload).toBeUndefined()
  })
})

describe('3. a currency is never replaced by USDC', () => {
  it.each(MODES.flatMap((mode) => [
    [mode, `${TO} adresine 25 euro gönder`], [mode, `send 25 euros to ${TO}`], [mode, `send €25 to ${TO}`],
    [mode, `${TO} adresine 25€ gönder`], [mode, `${TO} adresine 25 euroluk gönder`], [mode, `${TO} adresine 25 avro gönder`],
  ] as Array<[NetworkMode, string]>))('%s: %s → EURC', (mode, prompt) => {
    expect(parse(prompt, mode).actionPayload?.data).toMatchObject({ tokenSymbol: 'EURC', amount: 25, recipient: TO })
  })

  it.each([`${TO} adresine 25 dolar gönder`, `send $25 to ${TO}`])('%s → USDC', (prompt) => {
    expect(parse(prompt).actionPayload?.data).toMatchObject({ tokenSymbol: 'USDC', amount: 25 })
  })

  it.each([`${TO} adresine 25 TL gönder`, `${TO} adresine 25 lira gönder`, `send 25 USDT to ${TO}`, '100 TL ile EURC al', "vault'a 100 TL yatır"])(
    'refuses a currency the app does not hold: %s', (prompt) => {
      const result = parse(prompt)
      expect(result.actionPayload).toBeUndefined()
      expect(result.message).toContain('Desteklenmeyen para birimi')
    }
  )

  it('keeps a Mainnet swap of a native coin available', () => {
    expect(parse('swap 5 AVAX to USDC on Avalanche', 'mainnet').actionPayload?.data).toMatchObject({ fromToken: 'AVAX', amount: 5 })
  })

  it.each(["vault'a 50 euro yatır", "vault'a €50 yatır"])('is not a USDC deposit: %s', (prompt) => {
    expect(parse(prompt).actionPayload?.data?.amount).toBeUndefined()
  })

  it.each(MODES)('%s: a bridge in euros is an EURC bridge', (mode) => {
    expect(parse("25 euro Base'e köprüle", mode).actionPayload).toMatchObject({ type: 'bridge_preview', data: { tokenSymbol: 'EURC', amount: 25 } })
  })

  it('applies the token named in a draft correction, in the right direction', () => {
    const history = draft('interactive_send', { tokenSymbol: 'USDC', amount: 100, recipient: TO, chain: 'Arc_Testnet' })
    expect(parse('25 euro yap', 'testnet', history).actionPayload?.data).toMatchObject({ tokenSymbol: 'EURC', amount: 25 })
    expect(parse('USDC yerine EURC', 'testnet', history).actionPayload?.data).toMatchObject({ tokenSymbol: 'EURC', amount: 100 })
    expect(parse('change USDC to EURC', 'testnet', history).actionPayload?.data).toMatchObject({ tokenSymbol: 'EURC', amount: 100 })
    expect(parse('EURC yerine USDC', 'testnet', history).actionPayload).toBeUndefined()
  })
})

describe('4. a bridge keeps the recipient the user wrote', () => {
  it.each(MODES.flatMap((mode) => [
    [mode, `bridge 5 USDC to Base to ${TO}`], [mode, `Base ağındaki ${TO} adresine 5 USDC köprüle`], [mode, `${TO}'ya Base'e 5 USDC köprüle`],
  ] as Array<[NetworkMode, string]>))('%s: %s', (mode, prompt) => {
    expect(parse(prompt, mode).actionPayload).toMatchObject({ type: 'interactive_bridge', data: { amount: 5, recipient: TO } })
  })

  it('names no recipient when the user names none', () => {
    expect(parse('bridge 5 USDC to Base').actionPayload?.data).not.toHaveProperty('recipient')
  })

  it.each([
    'bridge 5 USDC to Base to 0x1234', `bridge 5 USDC to Base to ${TO}f`, `bridge 5 USDC to Base ${TO} ${OTHER}`,
    'bridge 5 USDC to Base to 0x0000000000000000000000000000000000000000',
  ])('refuses a malformed, zero or second address: %s', (prompt) => {
    expect(parse(prompt).actionPayload).toBeUndefined()
  })

  it('keeps or replaces the recipient in a correction', () => {
    const history = draft('interactive_bridge', { amount: 5, fromChain: 'Arc Testnet', toChain: 'Base Sepolia', recipient: TO })
    expect(parse('10 yap', 'testnet', history).actionPayload?.data).toMatchObject({ amount: 10, recipient: TO })
    expect(parse('change destination to Polygon', 'testnet', history).actionPayload?.data).toMatchObject({ recipient: TO })
    expect(parse(`change recipient to ${OTHER}`, 'testnet', history).actionPayload?.data).toMatchObject({ amount: 5, recipient: OTHER })
  })
})

describe('a send never shortens or guesses the recipient address', () => {
  const short = TO.slice(0, -1)
  it.each(MODES.flatMap((mode) => [
    [mode, `send 5 USDC to ${TO}4`], [mode, `${TO}44 adresine 5 USDC gönder`], [mode, `${TO}e 5 USDC gönder`],
    [mode, `send 5 USDC to ${short}`], [mode, `${short} adresine 5 USDC gönder`], [mode, '0x1234 adresine 5 USDC gönder'],
    [mode, `send 5 USDC to ${TO}zz`], [mode, `send 5 USDC to ${TO}4 memo rent`], [mode, `send 5 USDC memo "rent" to ${TO}4`],
  ] as Array<[NetworkMode, string]>))('%s refuses: %s', (mode, prompt) => {
    const result = parse(prompt, mode)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('Geçersiz alıcı')
  })

  it.each([
    `send 5 USDC to ${TO}`, `send 5 USDC to ${TO}.`, `send 5 USDC to (${TO})`, `${TO} adresine 5 USDC gönder`, `${TO}'e 5 USDC gönder`,
    `${TO}’ye 5 USDC gönder`, `${TO}ya 5 USDC gönder`, `send 5 USDC to ${TO} memo 0x1234`, `send 5 USDC to ${TO} memo ${OTHER}4`,
    `send 5 USDC memo "0x12" to ${TO}`,
  ])('accepts a whole address: %s', (prompt) => {
    expect(parse(prompt).actionPayload?.data).toMatchObject({ amount: 5, recipient: TO })
  })

  it.each(MODES.flatMap((mode) => [
    [mode, `send 5 USDC to ${TO} and ${OTHER}`], [mode, `${TO} ve ${OTHER} adreslerine 5 USDC gönder`],
    [mode, `send 5 USDC to ${TO}, ${OTHER}`], [mode, `send 5 USDC from ${WALLET} to ${TO}`],
    [mode, `send 5 USDC to ${TO} and ${OTHER} memo rent`], [mode, `send 5 USDC memo "${OTHER}" to ${TO}`],
  ] as Array<[NetworkMode, string]>))('%s asks which of several addresses to pay: %s', (mode, prompt) => {
    const result = parse(prompt, mode)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('Hangi alıcı')
  })

  it('accepts one address written twice, or another one inside the memo', () => {
    expect(parse(`send 5 USDC to ${TO} (${TO})`).actionPayload?.data).toMatchObject({ recipient: TO })
    expect(parse(`send 5 USDC to ${TO} memo ${OTHER}`).actionPayload?.data).toMatchObject({ recipient: TO, memo: OTHER })
  })

  it('asks when a draft correction names two addresses', () => {
    const history = draft('interactive_send', { tokenSymbol: 'USDC', amount: 9, recipient: TO, chain: 'Arc_Testnet' })
    const result = parse(`change recipient from ${TO} to ${OTHER}`, 'testnet', history)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('Hangi alıcı')
  })

  it.each([`change recipient to ${OTHER}4`, `alıcıyı ${OTHER}4 olarak değiştir`, 'change recipient to 0x1234'])(
    'refuses it in a draft correction: %s', (prompt) => {
      const history = draft('interactive_send', { tokenSymbol: 'USDC', amount: 9, recipient: TO, chain: 'Arc_Testnet' })
      const result = parse(prompt, 'testnet', history)
      expect(result.actionPayload).toBeUndefined()
      expect(result.message).toContain('Geçersiz alıcı')
    }
  )
})

describe('5. a Gateway deposit is not a vault deposit', () => {
  it.each(MODES.flatMap((mode) => [
    [mode, "gateway'e 50 USDC yatır"], [mode, 'deposit 50 USDC into gateway'], [mode, 'birleşik bakiyeme 50 USDC yatır'],
  ] as Array<[NetworkMode, string]>))('%s: %s', (mode, prompt) => {
    expect(parse(prompt, mode).actionPayload).toMatchObject({ type: 'gateway_preview', data: { action: 'deposit', amountDecimal: '50', networkMode: mode } })
  })

  it.each(['deposit 50 USDC', 'deposit 50 USDC into vault', "vault'a 50 USDC yatır"])('keeps vault deposits: %s', (prompt) => {
    expect(parse(prompt).actionPayload).toMatchObject({ type: 'interactive_deposit', data: { amount: 50 } })
  })
})

describe('32. a short name is not a question, a token or a network', () => {
  it.each([`Can'a 5 USDC gönder ${TO}`, `Can’a ${TO} adresine 5 USDC gönderir misin`, `Can Yılmaz'a 5 USDC gönder ${TO}`])(
    'reads "Can" as a person: %s', (prompt) => {
      expect(parse(prompt).actionPayload).toMatchObject({ type: 'interactive_send', data: { amount: 5, tokenSymbol: 'USDC', recipient: TO } })
    }
  )

  it("asks for the address when only the name is given", () => {
    const result = parse("Can'a 5 USDC gönder")
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('Recipient required')
  })

  it.each([`can I send 5 USDC to ${TO}`, `can't send 5 USDC to ${TO}`, `Can'a 5 USDC gönderebilir miyim ${TO}`, `can we send 5 USDC to ${TO}?`])(
    'still never prepares a question: %s', (prompt) => {
      expect(parse(prompt).actionPayload).toBeUndefined()
    }
  )

  it.each(MODES.flatMap((mode) => [
    'send 10 USDC to vitalik.eth', 'vitalik.eth adresine 10 USDC gönder',
    // This one opened a bridge card to Ethereum.
    "vitalik.eth'e 5 USDC gönder", 'vitalik.ethe 5 USDC gönder', "vitalik.eth'e 5 USDC aktar",
    'send 10 USDC to pay.vitalik.base.eth', 'send 5 USDC to 1234.eth',
    'bridge 5 USDC to vitalik.eth on Base', 'swap 5 USDC to vitalik.eth',
  ].map((prompt) => [mode, prompt] as [NetworkMode, string])))('refuses an ENS name (%s): %s', (mode, prompt) => {
    const result = parse(prompt, mode)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('ENS names are not supported')
  })

  it('refuses it before a model is called', () => {
    expect(sendRecipientGuidance('bridge 5 USDC to vitalik.eth on Base')?.message).toContain('ENS')
  })

  it.each(['change recipient to vitalik.eth', 'alıcı vitalik.eth olsun', 'alıcıyı vitalik.eth yap'])(
    'never keeps the old recipient silently: %s', (prompt) => {
      const send = draft('interactive_send', { tokenSymbol: 'USDC', amount: 9, recipient: TO, chain: 'Arc_Testnet' })
      const bridge = draft('interactive_bridge', { amount: 9, fromChain: 'Arc Testnet', toChain: 'Base Sepolia' })
      for (const history of [send, bridge]) {
        const result = parse(prompt, 'testnet', history)
        expect(result.actionPayload).toBeUndefined()
        expect(result.message).toContain('ENS')
      }
    }
  )

  it('uses a full address written next to the name, and leaves a memo alone', () => {
    expect(parse(`send 10 USDC to vitalik.eth ${TO}`).actionPayload?.data).toMatchObject({ recipient: TO, tokenSymbol: 'USDC' })
    expect(parse(`send 10 USDC to ${TO} memo: vitalik.eth`).actionPayload?.data).toMatchObject({ recipient: TO, memo: 'vitalik.eth' })
  })
})

describe('33. a memo reaches the card, or no card opens', () => {
  it.each(MODES.flatMap((mode) => [
    [mode, `send 5 USDC to ${TO} note: rent`], [mode, `send 5 USDC to ${TO} Note = rent`], [mode, `send 5 USDC to ${TO} note rent`],
    [mode, `send 5 USDC to ${TO} with a note: rent`], [mode, `send 5 USDC note "rent" to ${TO}`], [mode, `send 5 USDC to ${TO} memo rent`],
    [mode, `${TO} adresine 5 USDC gönder note: rent`],
  ] as Array<[NetworkMode, string]>))('%s keeps the memo: %s', (mode, prompt) => {
    expect(parse(prompt, mode).actionPayload?.data).toMatchObject({ amount: 5, recipient: TO, memo: 'rent' })
  })

  it.each([`please note that I want to send 5 USDC to ${TO}`, `Please note, send 5 USDC to ${TO}`])('never invents a memo: %s', (prompt) => {
    expect(parse(prompt).actionPayload?.data?.memo).toBeUndefined()
  })

  it.each(MODES.flatMap((mode) => [
    `send 5 USDC to ${TO} on Base memo: rent`, `send 5 USDC to ${TO} on Base note: rent`, `Base ağında ${TO} adresine 5 USDC gönder not: kira`,
  ].map((prompt) => [mode, prompt] as [NetworkMode, string])))('%s refuses a memo outside Arc before the card: %s', (mode, prompt) => {
    const result = parse(prompt, mode)
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('Not yalnızca Arc')
    expect(result.message).toContain(mode === 'mainnet' ? 'on Base cannot' : 'on Base Sepolia cannot')
  })

  it('refuses the correction that would put a memo and another network on one card', () => {
    const onArc = draft('interactive_send', { tokenSymbol: 'USDC', amount: 9, recipient: TO, chain: 'Arc_Testnet', memo: 'rent' })
    const onBase = draft('interactive_send', { tokenSymbol: 'USDC', amount: 9, recipient: TO, chain: 'Base_Sepolia' })
    for (const result of [parse('change network to Base', 'testnet', onArc), parse('note: rent', 'testnet', onBase)]) {
      expect(result.actionPayload).toBeUndefined()
      expect(result.message).toContain('Not yalnızca Arc')
    }
    expect(parse('make it 5', 'testnet', onBase).actionPayload?.data).toMatchObject({ amount: 5, chain: 'Base_Sepolia' })
  })

  it.each([['note: kira', 'kira'], ['change note to rent', 'rent']])('edits the memo of an Arc draft: %s', (prompt, memo) => {
    const history = draft('interactive_send', { tokenSymbol: 'USDC', amount: 9, recipient: TO, chain: 'Arc_Testnet' })
    expect(parse(prompt, 'testnet', history).actionPayload?.data).toMatchObject({ amount: 9, recipient: TO, memo })
  })

  it('writes real line breaks, never a visible "\\n"', () => {
    for (const file of ['src/services/llmService.ts', 'api/_routes/copilot.ts', 'src/hooks/useArcCopilot.ts']) {
      expect(readFileSync(file, 'utf8').includes(String.raw`\\n`), file).toBe(false)
    }
  })
})

// E1 (ASK-ARCO-INCELEME.md): Gateway sentences open a card that only fills a tab's form. A wrong direction, a wrong
// source or an invented recipient would move real USDC, so each of those is refused rather than guessed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NetworkMode } from '../../../config/networks/networkRegistry'
import { toTurkishCardTitle, toTurkishReply } from '../../../config/copilotRepliesTr'
import { isTransactionalAction } from '../../../hooks/useArcCopilot'
import type { CopilotActionPayload, CopilotMessage } from '../../../types/marketplace'
import { gatewayPrefillFor, gatewayPrefillProblem } from '../../../utils/copilotGatewayCard'
import { classifyCopilotIntent, invalidateCopilotDrafts } from '../../../utils/copilotIntent'
import { parseLocalIntentFallback, queryArcisLLM } from '../../llmService'

const WALLET = '0x1111111111111111111111111111111111111111'
const TO = '0x2222222222222222222222222222222222222222'
const parse = (prompt: string, mode: NetworkMode = 'testnet', history?: CopilotMessage[], wallet: string | undefined = WALLET) =>
  parseLocalIntentFallback(prompt, wallet, undefined, history, undefined, undefined, mode)
const deposit = (chain: string, amountDecimal?: string) => ({ action: 'deposit', chain, amountDecimal })
const spend = (chain: string, recipient: string, amountDecimal?: string) => ({ action: 'spend', chain, recipient, amountDecimal })
const history = (action: CopilotActionPayload): CopilotMessage[] => [{ id: 'a', role: 'assistant', content: '', timestamp: 0, actionPayload: action }]

afterEach(() => vi.unstubAllGlobals())

describe('E1. deposits', () => {
  it.each([
    ["Gateway'e 50 USDC yatır", 'Arc_Testnet'],
    ['gatewaye 50 usdc yükle', 'Arc_Testnet'],
    ["cüzdanımdan gateway'e 50 USDC gönder", 'Arc_Testnet'],
    ['Gateway bakiyeme 50 USDC eklemek istiyorum', 'Arc_Testnet'],
    ['fund my gateway with 50 USDC', 'Arc_Testnet'],
    ['put 50 USDC in my gateway', 'Arc_Testnet'],
    ['move 50 USDC from my wallet to gateway', 'Arc_Testnet'],
    ["Base'den Gateway'e 50 USDC yatır", 'Base_Sepolia'],
    ["Ethereum'dan Gateway'e 50 USDC yatır", 'Ethereum_Sepolia'],
    ['deposit 50 USDC to Gateway from Base', 'Base_Sepolia'],
  ])('%s', (prompt, chain) => {
    const { actionPayload } = parse(prompt)
    expect(actionPayload).toMatchObject({ type: 'gateway_preview', title: 'Gateway Deposit', data: { ...deposit(chain, '50'), networkMode: 'testnet' } })
    expect(actionPayload?.data).not.toHaveProperty('recipient')
  })

  it('uses the Mainnet keys on Mainnet', () => {
    expect(parse("Base'den Gateway'e 50 USDC yatır", 'mainnet').actionPayload?.data).toMatchObject({ ...deposit('Base', '50'), networkMode: 'mainnet' })
    expect(parse("Gateway'e 50 USDC yatır", 'mainnet').actionPayload?.data).toMatchObject(deposit('Arc', '50'))
  })
})

describe('E1. spending', () => {
  it.each([
    ["Gateway'den 20 USDC çek", 'Arc_Testnet', WALLET],
    ["Gateway'den cüzdanıma 20 USDC aktar", 'Arc_Testnet', WALLET],
    ['transfer 20 USDC from gateway to my wallet', 'Arc_Testnet', WALLET],
    ["Gateway'den Base'e 20 USDC çek", 'Base_Sepolia', WALLET],
    ["Gateway'deki 20 USDC'yi Base'e gönder", 'Base_Sepolia', WALLET],
    ["Gateway ile Base'e 20 USDC köprüle", 'Base_Sepolia', WALLET],
    ['bridge 20 USDC from my unified balance to Arbitrum', 'Arbitrum_Sepolia', WALLET],
    [`Gateway bakiyemden Base'deki ${TO} adresine 20 USDC gönder`, 'Base_Sepolia', TO],
    [`send 20 USDC from my Gateway balance to ${TO} on Base`, 'Base_Sepolia', TO],
    [`use my gateway balance to send 20 USDC to ${TO}`, 'Arc_Testnet', TO],
  ])('%s', (prompt, chain, recipient) => {
    const { actionPayload } = parse(prompt)
    expect(actionPayload).toMatchObject({ type: 'gateway_preview', title: 'Gateway Transfer', data: spend(chain, recipient, '20') })
    expect(Boolean(actionPayload?.data?.toOwnWallet)).toBe(recipient === WALLET)
  })
})

describe('E1. nothing is guessed', () => {
  it.each([
    ['Gateway bakiyemden 20 USDC gönder', 'Where should it go?'],
    ["Gateway bakiyemden Ahmet'e 20 USDC gönder", 'Where should it go?'],
    ["Base'deki Gateway bakiyemden Arc'a 20 USDC aktar", 'Only the destination network'],
    ['Arc Gateway bakiyemden 20 USDC çek', 'Only the destination network'],
    ["Base'ten Arc Gateway'ine 50 USDC yatır", 'Which network should the USDC leave?'],
    ["Gateway'e 0.5 ETH yatır", 'holds USDC only'],
    ["Gateway'den 20 EURC çek", 'holds USDC only'],
    ["Linea'dan Gateway'e 50 USDC yatır", 'does not work on Linea'],
    ["Gateway bakiyemden Solana'ya 5 USDC gönder", 'EVM networks only'],
    ["Gateway bakiyemden Tron'a 20 USDC çek", 'Unsupported network'],
    ["Gateway'e 0.1234567 USDC yatır", 'max 6 decimals'],
    [`Gateway bakiyemden ${TO} adresine 20 USDC gönder not: kira`, 'cannot carry a memo'],
    ['Gateway bakiyemden vitalik.eth adresine 20 USDC gönder', 'ENS'],
    ["Gateway'den 0x1234 adresine 20 USDC gönder", 'Invalid recipient'],
    [`Gateway'den 0x${'0'.repeat(40)} adresine 20 USDC gönder`, 'zero address'],
    [`Gateway'e 50 USDC ${TO} yatır`, 'your own Gateway balance'],
    ["Gateway bakiyemden vault'a 20 USDC yatır", 'only be sent to a wallet'],
    ["Gateway bakiyemle 20 USDC'yi EURC'ye çevir", 'only be sent to a wallet'],
    ["Gateway'den Aave'ye 20 USDC yatır", 'only be sent to a wallet'],
    ["vault'tan 20 USDC çek Gateway'e yatır", 'one transaction at a time'],
    ["Gateway'e 50 USDC yatır ve Base'e gönder", 'one transaction at a time'],
    [`Gateway'den 20 USDC çek ve ${TO} adresine 5 USDC gönder`, 'one transaction at a time'],
  ])('%s', (prompt, reason) => {
    for (const mode of ['testnet', 'mainnet'] as const) {
      const result = parse(prompt, mode)
      expect(result.actionPayload, mode).toBeUndefined()
      expect(result.message, mode).toContain(reason)
    }
  })

  it('leaves a share or a missing amount to the tab, which reads the exact balance', () => {
    for (const prompt of ["Gateway'e tüm USDC'mi yatır", "Gateway'den %50 çek", 'withdraw all from gateway', "Gateway'e USDC yatır"]) {
      const result = parse(prompt)
      expect(result.actionPayload?.type, prompt).toBe('gateway_preview')
      expect(result.actionPayload?.data, prompt).not.toHaveProperty('amountDecimal')
      expect(result.message, prompt).toContain('The amount is left empty')
    }
  })

  it('asks for a wallet before a transfer to the user\'s own wallet, but not for a named address', () => {
    expect(parse("Gateway'den 20 USDC çek", 'testnet', undefined, '').message).toContain('Connect a wallet first')
    expect(parse(`Gateway'den ${TO} adresine 20 USDC gönder`, 'testnet', undefined, '').actionPayload?.data).toMatchObject(spend('Arc_Testnet', TO, '20'))
  })

  it.each([
    ["Gateway'den 20 USDC çekme", 'cancel'], ["Gateway'e 50 USDC yatırma", 'cancel'], ["Gateway'e nasıl 50 USDC yatırırım?", 'read-only'],
    ['How do I deposit funds into Gateway from Sepolia or Base?', 'read-only'], ["gateway'e git", 'app'], ['son 24 saatin gateway akış raporu', 'other'],
  ])('is not a command: %s', (prompt, kind) => {
    expect(classifyCopilotIntent(prompt).kind).toBe(kind)
    expect(parse(prompt).actionPayload).toBeUndefined()
  })

  it('leaves sentences without the Gateway as they were', () => {
    expect(parse("vault'a 50 USDC yatır").actionPayload?.type).toBe('interactive_deposit')
    expect(parse("Base'e 20 USDC köprüle").actionPayload?.type).toBe('interactive_bridge')
    expect(parse(`send 20 USDC to ${TO}`).actionPayload?.type).toBe('interactive_send')
  })
})

describe('E1. corrections', () => {
  const card = parse("Gateway'den Base'e 20 USDC çek").actionPayload!
  it.each([
    ['25 USDC yap', spend('Base_Sepolia', WALLET, '25')],
    ['change network to Arbitrum', spend('Arbitrum_Sepolia', WALLET, '20')],
    [`change recipient to ${TO}`, spend('Base_Sepolia', TO, '20')],
  ])('%s', (prompt, data) => {
    const { actionPayload } = parse(prompt, 'testnet', history(card))
    expect(actionPayload).toMatchObject({ type: 'gateway_preview', draftId: card.draftId, revision: 2, data })
    expect(Boolean(actionPayload?.data?.toOwnWallet)).toBe(data.recipient === WALLET)
  })

  it('refuses a recipient for a deposit and another token for either card', () => {
    const depositCard = parse("Gateway'e 50 USDC yatır").actionPayload!
    expect(parse(`change recipient to ${TO}`, 'testnet', history(depositCard)).actionPayload).toBeUndefined()
    expect(parse('change token to EURC', 'testnet', history(card)).actionPayload).toBeUndefined()
  })

  it('goes away when a new command or a cancellation closes the open drafts', () => {
    expect(invalidateCopilotDrafts(history(card))[0].actionPayload).toBeUndefined()
  })
})

describe('E1. the card only opens a tab', () => {
  const wallet = { networkMode: 'testnet' as const, authSource: 'evm' as const, walletAddress: WALLET }
  const prefill = (prompt: string) => gatewayPrefillFor(parse(prompt).actionPayload!)

  it('fills Unified Balance for a deposit and Send for a transfer', () => {
    expect(prefill("Base'den Gateway'e 50 USDC yatır")).toEqual({ tab: 'unified', gatewayPrefill: { action: 'deposit', networkMode: 'testnet', chainKey: 'Base_Sepolia', amount: '50' } })
    expect(prefill(`Gateway'den ${TO} adresine 20 USDC gönder`)).toEqual({ tab: 'send', gatewayPrefill: { action: 'spend', networkMode: 'testnet', chainKey: 'Arc_Testnet', amount: '20', recipient: TO } })
  })

  it('needs no session, because it spends nothing itself', () => {
    expect(isTransactionalAction('gateway_preview')).toBe(false)
  })

  it('stops a form the current wallet or network cannot carry out', () => {
    const own = prefill("Gateway'den 20 USDC çek").gatewayPrefill
    const fromBase = prefill("Base'den Gateway'e 50 USDC yatır").gatewayPrefill
    const fromArc = prefill("Gateway'e 50 USDC yatır").gatewayPrefill
    expect(gatewayPrefillProblem(own, wallet)).toBeUndefined()
    expect(gatewayPrefillProblem(own, { ...wallet, authSource: 'ucw' })).toBeUndefined()
    expect(gatewayPrefillProblem(own, { ...wallet, networkMode: 'mainnet' })).toContain('prepared for Arc Testnet')
    expect(gatewayPrefillProblem(own, { ...wallet, walletAddress: TO })).toContain('current wallet')
    expect(gatewayPrefillProblem(own, { ...wallet, authSource: 'passkey' })).toContain('passkey')
    expect(gatewayPrefillProblem(fromArc, { ...wallet, authSource: 'passkey' })).toBeUndefined()
    expect(gatewayPrefillProblem(fromBase, { ...wallet, authSource: 'passkey' })).toContain('Base Sepolia')
    expect(gatewayPrefillProblem({ ...fromBase, chainKey: 'Linea_Sepolia' }, wallet)).toContain('Choose another network')
  })
})

describe('E1. the chat path', () => {
  it.each(['testnet', 'mainnet'] as const)('answers without the model (%s)', async (mode) => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const result = await queryArcisLLM("Gateway'den Base'e 20 USDC çek", WALLET, [], undefined, undefined, mode)
    expect(fetchSpy.mock.calls.filter(([url]) => String(url).includes('/api/copilot'))).toHaveLength(0)
    expect(result.source).toBe('local-nlp')
    expect(result.actionPayload?.data).toMatchObject(spend(mode === 'mainnet' ? 'Base' : 'Base_Sepolia', WALLET, '20'))
  })

  it('is written in Turkish for a Turkish conversation', () => {
    for (const prompt of [
      "Gateway'e 50 USDC yatır", "Gateway'den %50 çek", 'Gateway bakiyemden 20 USDC gönder', 'Arc Gateway bakiyemden 20 USDC çek', "Base'ten Arc Gateway'ine 50 USDC yatır",
      "Gateway'e 0.5 ETH yatır", "Linea'dan Gateway'e 50 USDC yatır", "Gateway bakiyemden Solana'ya 5 USDC gönder", `Gateway'e 50 USDC ${TO} yatır`, "Gateway bakiyemden vault'a 20 USDC yatır",
      `Gateway bakiyemden ${TO} adresine 20 USDC gönder not: kira`,
    ]) expect(toTurkishReply(parse(prompt).message), prompt).not.toMatch(/\b(?:the|your|was|network|prepared|should|only)\b/i)
    expect(toTurkishReply(parse("Gateway'den 20 USDC çek", 'testnet', undefined, '').message)).toContain('Önce cüzdan bağlayın')
    expect(toTurkishCardTitle('Gateway Deposit')).toBe("Gateway'e Yatırma")
    expect(toTurkishCardTitle('Gateway Transfer')).toBe("Gateway'den Transfer")
  })
})

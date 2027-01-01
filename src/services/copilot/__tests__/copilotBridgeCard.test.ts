// E2 (ASK-ARCO-INCELEME.md): EURC, WETH and cirBTC bridges open a card that only fills the Bridge tab. Another token,
// network or recipient than the one written would move real funds, so each is refused rather than guessed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isBridgeRouteSupported } from '../../../config/bridgeRouteMatrix'
import type { NetworkMode } from '../../../config/networks/networkRegistry'
import { toTurkishCardTitle, toTurkishReply } from '../../../config/copilotRepliesTr'
import { isTransactionalAction } from '../../../hooks/useArcCopilot'
import type { CopilotActionPayload, CopilotMessage } from '../../../types/marketplace'
import { bridgePrefillFor, bridgePrefillProblem } from '../../../utils/copilotBridgeCard'
import { invalidateCopilotDrafts, isCopilotActionAllowedInMode } from '../../../utils/copilotIntent'
import { parseLocalIntentFallback, queryArcisLLM } from '../../llmService'

const WALLET = '0x1111111111111111111111111111111111111111'
const TO = '0x2222222222222222222222222222222222222222'
const parse = (prompt: string, mode: NetworkMode = 'testnet', history?: CopilotMessage[]) =>
  parseLocalIntentFallback(prompt, WALLET, undefined, history, undefined, undefined, mode)
const history = (action: CopilotActionPayload): CopilotMessage[] => [{ id: 'a', role: 'assistant', content: '', timestamp: 0, actionPayload: action }]
const MODES = ['testnet', 'mainnet'] as const
const KEYS = {
  testnet: { Arc: 'Arc_Testnet', Base: 'Base_Sepolia', Avalanche: 'Avalanche_Fuji', Ethereum: 'Ethereum_Sepolia' },
  mainnet: { Arc: 'Arc', Base: 'Base', Avalanche: 'Avalanche', Ethereum: 'Ethereum' },
}
type Chain = keyof typeof KEYS.testnet

afterEach(() => vi.unstubAllGlobals())

describe('E2. commands', () => {
  it.each<[string, string, Chain, Chain, string]>([
    ["50 EURC'yi Arc'tan Base'e köprüle", 'EURC', 'Arc', 'Base', '50'],
    ["Base'den Arc'a 50 EURC köprüle", 'EURC', 'Base', 'Arc', '50'],
    ["50 EURC'yi köprülemek istiyorum Base'e", 'EURC', 'Arc', 'Base', '50'],
    ['bridge 50 EURC from Arc to Avalanche', 'EURC', 'Arc', 'Avalanche', '50'],
    ['send 5 EURC from Arc to Base', 'EURC', 'Arc', 'Base', '5'],
    ["1,5 WETH'i Ethereum'a köprüle", 'WETH', 'Arc', 'Ethereum', '1.5'],
    ['bridge 0.1 WETH from Ethereum to Arc', 'WETH', 'Ethereum', 'Arc', '0.1'],
    ["0.05 cirBTC'yi Ethereum'dan Arc'a köprüle", 'cirBTC', 'Ethereum', 'Arc', '0.05'],
    // Native ETH leaves Ethereum through the tab's wrap step; on Arc, "ETH" is WETH.
    ["Ethereum'dan Arc'a 0.1 ETH köprüle", 'ETH', 'Ethereum', 'Arc', '0.1'],
    ["0.1 ETH'yi Arc'tan Ethereum'a köprüle", 'WETH', 'Arc', 'Ethereum', '0.1'],
  ])('%s', (prompt, tokenSymbol, from, to, amountDecimal) => {
    for (const mode of MODES) {
      const { actionPayload } = parse(prompt, mode)
      const [fromKey, toKey] = [KEYS[mode][from], KEYS[mode][to]]
      expect(actionPayload, mode).toMatchObject({ type: 'bridge_preview', title: `${tokenSymbol} Bridge`, data: { tokenSymbol, fromKey, toKey, amountDecimal, networkMode: mode } })
      expect(actionPayload?.data).not.toHaveProperty('recipient')
      expect(isBridgeRouteSupported(tokenSymbol, fromKey, toKey)).toBe(true)
    }
  })

  it('keeps a named recipient', () => {
    expect(parse(`50 EURC'yi Base'e ${TO} adresine köprüle`).actionPayload?.data).toMatchObject({ recipient: TO, toKey: 'Base_Sepolia' })
  })

  it('leaves the USDC card as it was', () => {
    for (const prompt of ["Base'e 20 USDC köprüle", 'bridge 20 USDC to Base', "bridge 20 to Base"]) {
      for (const mode of MODES) expect(parse(prompt, mode).actionPayload?.type, prompt).toBe('interactive_bridge')
    }
    expect(parse('bridge USDC to Base').message).toContain('Valid amount required')
  })
})

describe('E2. nothing is guessed', () => {
  it.each([
    ['100 EURC köprüle', '"bridge 50 EURC from Arc to Base"'],
    ['0.05 cirBTC bridge et', '"bridge 0.1 cirBTC from Ethereum to Arc"'],
    ['bridge 1 WETH to Base', 'WETH cannot be bridged'],
    ["50 EURC'yi Arbitrum'a köprüle", 'EURC cannot be bridged'],
    ["50 EURC'yi Solana'ya köprüle", 'EURC cannot be bridged'],
    ['bridge 50 EURC to Tron', 'Unsupported network'],
    ['0.01 BTC köprüle', 'Which Bitcoin token?'],
    ["0.01 WBTC'yi Ethereum'a köprüle", 'Which Bitcoin token?'],
    ['1 ethereum köprüle', 'Which token should be bridged?'],
    ["50 USDC'yi EURC olarak Base'e köprüle", 'Which token should be bridged?'],
    ['bridge 50 EURC and 20 USDC to Base', 'Which token should be bridged?'],
    ['bridge 5 afUSDC to Base', 'Vault shares cannot be bridged'],
    ['bridge 1.1234567 EURC to Base', 'max 6 decimals'],
    ["0.123456789 cirBTC'yi Ethereum'a köprüle", 'max 8 decimals'],
    ['bridge 0 EURC to Base', 'Invalid amount'],
    ["50 EURC'yi Base'e 0x1234 adresine köprüle", 'Invalid recipient'],
    [`50 EURC'yi Base'e 0x${'0'.repeat(40)} adresine köprüle`, 'non-zero'],
    [`50 EURC'yi Base'e ${TO} ve ${WALLET} adreslerine köprüle`, 'Which recipient?'],
    ["50 EURC'yi Base'e ali.eth adresine köprüle", 'ENS'],
    ['bridge 50 EURC to Base memo: rent', 'cannot carry a memo'],
    ['bridge 50 USDC to Base memo: rent', 'cannot carry a memo'],
  ])('%s', (prompt, reason) => {
    for (const mode of MODES) {
      const result = parse(prompt, mode)
      expect(result.actionPayload, mode).toBeUndefined()
      expect(result.message, mode).toContain(reason)
    }
  })

  it('names the networks the token can reach', () => {
    const eurc = parse("50 EURC'yi Arbitrum'a köprüle").message
    for (const name of ['Arc Testnet', 'Base Sepolia', 'Ethereum Sepolia', 'Avalanche Fuji']) expect(eurc).toContain(name)
    expect(parse('bridge 1 WETH to Base').message).toContain('between these networks: Ethereum Sepolia, Arc Testnet.')
  })

  it('leaves a share or a missing amount to the tab, which reads the exact balance', async () => {
    for (const prompt of ["tüm EURC'mi Base'e köprüle", "EURC'nin yarısını Base'e köprüle", 'bridge EURC to Base']) {
      for (const result of [parse(prompt), await queryArcisLLM(prompt, WALLET, [], undefined, undefined, 'testnet')]) {
        expect(result.actionPayload?.type, prompt).toBe('bridge_preview')
        expect(result.actionPayload?.data, prompt).not.toHaveProperty('amountDecimal')
        expect(result.message, prompt).toContain('The amount is left empty')
      }
    }
  })
})

describe('E2. corrections', () => {
  const eurc = parse("50 EURC'yi Base'e köprüle").actionPayload!
  const usdc = parse("50 USDC'yi Base'e köprüle").actionPayload!

  it.each<[string, CopilotActionPayload, string, Record<string, unknown>]>([
    ['25 yap', eurc, 'bridge_preview', { tokenSymbol: 'EURC', amountDecimal: '25', toKey: 'Base_Sepolia' }],
    ['Avalanche olsun', eurc, 'bridge_preview', { amountDecimal: '50', toKey: 'Avalanche_Fuji' }],
    [`change recipient to ${TO}`, eurc, 'bridge_preview', { recipient: TO }],
    ['EURC yerine USDC', eurc, 'interactive_bridge', { amount: 50, toChain: 'Base Sepolia' }],
    ['EURC yap', usdc, 'bridge_preview', { tokenSymbol: 'EURC', amountDecimal: '50', toKey: 'Base_Sepolia' }],
    ['Arbitrum olsun', usdc, 'interactive_bridge', { amount: 50, toChain: 'Arbitrum Sepolia' }],
  ])('%s', (prompt, card, type, data) => {
    expect(parse(prompt, 'testnet', history(card)).actionPayload).toMatchObject({ type, draftId: card.draftId, revision: 2, data })
  })

  it('never keeps an amount the user replaced with a share', async () => {
    for (const [prompt, card] of [['hepsi olsun', eurc], ['make it all', eurc]] as const) {
      const result = await queryArcisLLM(prompt, WALLET, history(card), undefined, undefined, 'testnet')
      expect(result.actionPayload?.type).toBe('bridge_preview')
      expect(result.actionPayload?.data).not.toHaveProperty('amountDecimal')
    }
  })

  it.each([
    ['Arbitrum olsun', eurc, 'EURC cannot be bridged'], ['WETH yap', eurc, 'WETH cannot be bridged'], ['cirBTC olsun', usdc, 'cirBTC cannot be bridged'],
    ['1.1234567 yap', eurc, 'max 6 decimals'], ['memo: kira', eurc, 'does not have a memo'],
  ] as const)('refuses %s', (prompt, card, reason) => {
    const result = parse(prompt, 'testnet', history(card))
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain(reason)
  })

  it('starts nothing on "evet" or a bare number, and closes with the other drafts', () => {
    for (const prompt of ['evet', '250']) expect(parse(prompt, 'testnet', history(eurc)).actionPayload).toBeUndefined()
    expect(invalidateCopilotDrafts(history(eurc))[0].actionPayload).toBeUndefined()
  })
})

describe('E2. the card only opens the Bridge tab', () => {
  const wallet = { networkMode: 'testnet' as const, authSource: 'evm' as const }
  const prefill = (prompt: string, mode: NetworkMode = 'testnet') => bridgePrefillFor(parse(prompt, mode).actionPayload!)

  it('carries exactly what the user wrote', () => {
    expect(prefill(`50 EURC'yi Base'e ${TO} adresine köprüle`)).toEqual({ networkMode: 'testnet', token: 'EURC', sourceChain: 'Arc_Testnet', destChain: 'Base_Sepolia', amount: '50', recipient: TO })
    expect(prefill('bridge EURC to Base', 'mainnet')).toEqual({ networkMode: 'mainnet', token: 'EURC', sourceChain: 'Arc', destChain: 'Base' })
  })

  it('needs no session and cannot be executed in the chat', () => {
    expect(isTransactionalAction('bridge_preview')).toBe(false)
    expect(isCopilotActionAllowedInMode('bridge_preview', 'mainnet')).toBe(false)
  })

  it('stops a form the current wallet or network cannot carry out', () => {
    const fromArc = prefill("50 EURC'yi Base'e köprüle")
    const fromEthereum = prefill("Ethereum'dan Arc'a 0.1 WETH köprüle")
    const eth = prefill("Ethereum'dan Arc'a 0.1 ETH köprüle")
    for (const item of [fromArc, fromEthereum, eth]) expect(bridgePrefillProblem(item, wallet)).toBeUndefined()
    expect(bridgePrefillProblem(fromArc, { ...wallet, networkMode: 'mainnet' })).toContain('prepared for Arc Testnet')
    expect(bridgePrefillProblem(fromEthereum, { ...wallet, authSource: 'ucw' })).toBeUndefined()
    expect(bridgePrefillProblem(fromArc, { ...wallet, authSource: 'ucw' })).toContain('cannot bridge EURC')
    expect(bridgePrefillProblem(eth, { ...wallet, authSource: 'ucw' })).toContain('cannot wrap ETH')
    expect(bridgePrefillProblem(fromEthereum, { ...wallet, authSource: 'passkey' })).toContain('Ethereum Sepolia')
    expect(bridgePrefillProblem({ ...fromArc, destChain: 'Arbitrum_Sepolia' }, wallet)).toContain('cannot bridge EURC')
  })
})

describe('E2. the chat path', () => {
  it.each(MODES)('answers without the model (%s)', async (mode) => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    for (const prompt of ["50 EURC'yi Base'e köprüle", 'bridge 1 WETH to Base']) {
      const result = await queryArcisLLM(prompt, WALLET, [], undefined, undefined, mode)
      expect(result.source).toBe('local-nlp')
      expect(result.actionPayload?.type).toBe(prompt.includes('EURC') ? 'bridge_preview' : undefined)
    }
    expect(fetchSpy.mock.calls.filter(([url]) => String(url).includes('/api/copilot'))).toHaveLength(0)
  })

  it('is written in Turkish for a Turkish conversation', () => {
    for (const prompt of [
      "50 EURC'yi Base'e köprüle", "Base'e EURC köprüle", '0.01 BTC köprüle', '1 ethereum köprüle', "5 afUSDC'yi Base'e köprüle",
      "Base'e 50 EURC köprüle not: kira", "0.123456789 cirBTC'yi Ethereum'a köprüle", "50 EURC'yi Arbitrum'a köprüle",
    ]) expect(toTurkishReply(parse(prompt).message), prompt).not.toMatch(/\b(?:the|your|was|networks?|prepared|cannot|only|supports)\b/i)
    expect(toTurkishCardTitle('EURC Bridge')).toBe('EURC Köprüsü')
  })
})

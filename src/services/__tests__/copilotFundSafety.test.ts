import { describe, expect, it } from 'vitest'
import { findNetworkKey, type NetworkMode } from '../../config/networks/networkRegistry'
import type { CopilotActionPayload, CopilotMessage } from '../../types/marketplace'
import { classifyCopilotIntent } from '../../utils/copilotIntent'
import { parseLocalIntentFallback } from '../llmService'

const TO = '0x1111111111111111111111111111111111111111'

function parse(prompt: string, mode: NetworkMode = 'testnet', history?: CopilotMessage[]) {
  return parseLocalIntentFallback(prompt, undefined, undefined, history, undefined, undefined, mode)
}
function draft(type: string, data: Record<string, unknown>): CopilotMessage[] {
  const actionPayload = { type, title: '', draftId: 'd', revision: 1, data } as CopilotActionPayload
  return [{ id: 'd', role: 'assistant', content: 'Prepared.', timestamp: 0, actionPayload }]
}

describe('bridge networks are the ones the user named', () => {
  it.each<[NetworkMode, string, string, string]>([
    ['mainnet', 'bridge 100 USDC to Linea', 'Arc', 'Linea'],
    ['mainnet', "Polygon'a 100 USDC köprüle", 'Arc', 'Polygon'],
    ['mainnet', "100 USDC'yi Linea'ya köprüle", 'Arc', 'Linea'],
    ['mainnet', "100 USDC'yi Base'den Arc'a köprüle", 'Base', 'Arc'],
    ['mainnet', 'bridge 100 USDC from Optimism to Arc', 'Optimism', 'Arc'],
    ['mainnet', 'bridge 100 USDC from Arc to eth', 'Arc', 'Ethereum'],
    ['mainnet', 'bridge 100 USDC to World Chain', 'Arc', 'World_Chain'],
    ['testnet', 'bridge 50 USDC to Polygon', 'Arc_Testnet', 'Polygon_Amoy_Testnet'],
    ['testnet', 'bridge 50 USDC to Base Sepolia', 'Arc_Testnet', 'Base_Sepolia'],
    ['testnet', 'bridge 50 USDC to Optimism', 'Arc_Testnet', 'Optimism_Sepolia'],
    ['testnet', 'bridge 50 USDC to sepolia', 'Arc_Testnet', 'Ethereum_Sepolia'],
    ['testnet', "100 USDC'yi Base'e aktar", 'Arc_Testnet', 'Base_Sepolia'],
    ['testnet', 'Arbitrum ağına 100 USDC köprüle', 'Arc_Testnet', 'Arbitrum_Sepolia'],
    ['testnet', 'Arbitrum ağından Arc ağına 100 USDC köprüle', 'Arbitrum_Sepolia', 'Arc_Testnet'],
    ['testnet', '/bridge 50 Base', 'Arc_Testnet', 'Base_Sepolia'],
    ['testnet', 'bridge 50 USDC Arc -> Avalanche', 'Arc_Testnet', 'Avalanche_Fuji'],
    ['testnet', 'bridge 500 USDC from Base', 'Base_Sepolia', 'Arc_Testnet'],
    ['testnet', 'bridge 5 USDC from my Base wallet to Arc', 'Base_Sepolia', 'Arc_Testnet'],
  ])('%s: %s', (mode, prompt, from, to) => {
    const data = parse(prompt, mode).actionPayload?.data
    expect(findNetworkKey(data?.fromChain, mode)).toBe(from)
    expect(findNetworkKey(data?.toChain, mode)).toBe(to)
  })

  it.each<[NetworkMode, string]>([
    ['mainnet', 'bridge 100 USDC to Tron'],
    ['mainnet', "100 USDC'yi Tron'a köprüle"],
    ['mainnet', 'BNB ağına 100 USDC köprüle'],
    ['mainnet', 'bridge 100 USDC to Base Sepolia'],
    ['mainnet', 'bridge 100 USDC from Tron to Arc'],
    ['mainnet', 'bridge 100 USDC to Solana'],
    ['mainnet', 'bridge 100 USDC'],
    ['testnet', '/bridge 50 Tron'],
    ['testnet', 'bridge 50 USDC to Arc'],
    ['testnet', 'bridge 50 USDC to Base mainnet'],
    ['testnet', 'bridge 50 USDC to Base and to Polygon'],
    ['testnet', 'bridge 50 USDC to Solana'],
  ])('prepares no card instead of guessing, %s: %s', (mode, prompt) => {
    expect(classifyCopilotIntent(prompt)).toEqual({ kind: 'command', action: 'bridge' })
    expect(parse(prompt, mode).actionPayload).toBeUndefined()
  })
})

describe('send and swap run on the named network', () => {
  it.each<[NetworkMode, string, string]>([
    ['mainnet', `Base ağında ${TO} adresine 10 USDC gönder`, 'Base'],
    ['mainnet', `Base'de ${TO} adresine 10 USDC gönder`, 'Base'],
    ['mainnet', `Base üzerinden ${TO} adresine 10 USDC gönder`, 'Base'],
    ['mainnet', `send 10 USDC to ${TO} on Polygon`, 'Polygon'],
    ['mainnet', `send 10 USDC on Arbitrum to ${TO}`, 'Arbitrum'],
    ['mainnet', `send 10 USDC to ${TO}`, 'Arc'],
    ['testnet', `${TO} adresine 10 USDC gönder`, 'Arc_Testnet'],
    ['testnet', `${TO} adresine 50 USDC aktar`, 'Arc_Testnet'],
    ['testnet', `send 0.1 ETH to ${TO}`, 'Arc_Testnet'],
    ['testnet', `send 10 USDC to ${TO} memo: sent on Tron`, 'Arc_Testnet'],
  ])('%s: %s', (mode, prompt, chain) => {
    expect(parse(prompt, mode).actionPayload?.data?.chain).toBe(chain)
  })

  it.each<[NetworkMode, string]>([
    ['mainnet', `send 10 USDC to ${TO} on Tron`],
    ['mainnet', `Tron ağında ${TO} adresine 10 USDC gönder`],
    ['mainnet', `send 10 USDC to ${TO} on Base Sepolia`],
    ['mainnet', `send 10 USDC to ${TO} on Solana`],
    ['testnet', `Tron'da ${TO} adresine 10 USDC gönder`],
    ['mainnet', 'swap 100 USDC to ETH on Tron'],
    ['mainnet', 'swap 100 USDC to ETH on Base Sepolia'],
    ['testnet', 'swap 100 USDC to EURC on Base'],
  ])('refuses %s: %s', (mode, prompt) => {
    expect(parse(prompt, mode).actionPayload).toBeUndefined()
  })

  it('reads a Turkish swap network and does not mistake a token for a network', () => {
    expect(parse("Base'de 100 USDC ile ETH al", 'mainnet').actionPayload?.data).toMatchObject({ chain: 'Base', fromToken: 'USDC', toToken: 'ETH' })
    expect(parse('swap 100 USDC to ETH on Base', 'mainnet').actionPayload?.data?.chain).toBe('Base')
    expect(parse('swap 100 USDC to ETH').actionPayload?.data).toMatchObject({ fromToken: 'USDC', toToken: 'WETH' })
  })
})

describe('strict network lookup', () => {
  it('never falls back to Arc or crosses environments', () => {
    expect(findNetworkKey('Tron', 'mainnet')).toBeUndefined()
    expect(findNetworkKey('', 'mainnet')).toBeUndefined()
    expect(findNetworkKey('Base Sepolia', 'mainnet')).toBeUndefined()
    expect(findNetworkKey('Base', 'testnet')).toBeUndefined()
    expect(findNetworkKey('OP Mainnet', 'mainnet')).toBe('Optimism')
    expect(findNetworkKey('Polygon PoS Amoy', 'testnet')).toBe('Polygon_Amoy_Testnet')
  })
})

describe('vault direction and asset', () => {
  it.each(["vault'tan 50 USDC çek", 'withdraw 50 USDC from vault', 'kasadan 50 USDC çek', 'redeem 50 af-USDC', 'kasadan 50 USDC geri al'])(
    'never deposits for a withdrawal: %s',
    (prompt) => {
      expect(classifyCopilotIntent(prompt)).toEqual({ kind: 'command', action: 'vault_withdraw' })
      const isShares = prompt.includes('af-USDC')
      expect(parse(prompt).actionPayload).toMatchObject({
        type: 'interactive_vault_withdraw',
        data: { withdrawMode: isShares ? 'shares' : 'usdc', withdrawValue: '50' },
      })
      expect(parse(prompt, 'mainnet').actionPayload).toMatchObject({ type: 'interactive_earn_preview', data: { mode: 'withdraw' } })
    }
  )

  it.each([
    ["vault'tan %25 çek", 'percent', '25'],
    ['withdraw all from vault', 'percent', '100'],
    ["kasadaki tüm USDC'yi çek", 'percent', '100'],
    ['kasanın yarısını çek', 'percent', '50'],
    ['withdraw $12.5 from vault', 'usdc', '12.5'],
    ["vault'tan 0,5 USDC çek", 'usdc', '0.5'],
  ])('reads the withdrawal size: %s', (prompt, withdrawMode, withdrawValue) => {
    expect(parse(prompt).actionPayload?.data).toMatchObject({ withdrawMode, withdrawValue })
  })

  it.each([
    'withdraw from vault',
    'withdraw half a USDC from vault',
    'withdraw 150% from vault',
    'withdraw 1.234 USDC from vault',
    'withdraw 0 USDC from vault',
    'withdraw 50 EURC from vault',
    `withdraw 50 USDC from vault to ${TO}`,
    'can I withdraw 50 USDC from vault?',
    "vault'tan 50 USDC çekme",
  ])('prepares no withdrawal for: %s', (prompt) => {
    expect(parse(prompt).actionPayload).toBeUndefined()
  })

  it('revises only the named part of a withdrawal draft', () => {
    const vault = draft('interactive_vault_withdraw', { amount: 50, withdrawMode: 'usdc', withdrawValue: '50', slippageBps: 50 })
    const revise = (prompt: string) => parse(prompt, 'testnet', vault).actionPayload
    expect(revise('actually 25%')).toMatchObject({ draftId: 'd', revision: 2, data: { withdrawMode: 'percent', withdrawValue: '25', slippageBps: 50 } })
    expect(revise('change slippage 1%')?.data).toMatchObject({ withdrawMode: 'usdc', withdrawValue: '50', slippageBps: 100 })
    expect(revise('actually EURC')).toBeUndefined()
  })

  it('keeps real deposits and refuses another asset', () => {
    expect(parse("vault'a 50 USDC yatır").actionPayload).toMatchObject({ type: 'interactive_deposit', data: { amount: 50 } })
    expect(parse('deposit 50 USDC into vault').actionPayload?.type).toBe('interactive_deposit')
    expect(parse('deposit 100 EURC into vault').actionPayload).toBeUndefined()
    expect(parse('actually 100 EURC', 'testnet', draft('interactive_deposit', { amount: 5 })).actionPayload).toBeUndefined()
  })
})

describe('swap direction and size', () => {
  it.each<[string, string, string, number]>([
    ['buy EURC with 50 USDC', 'USDC', 'EURC', 50],
    ['buy WETH with 50 EURC', 'EURC', 'WETH', 50],
    ['50 USDC ile EURC al', 'USDC', 'EURC', 50],
    ['sell 50 EURC for USDC', 'EURC', 'USDC', 50],
    ['50 EURC sat', 'EURC', 'USDC', 50],
    ["100 USDC'yi EURC'ye çevir", 'USDC', 'EURC', 100],
    ['100 USDC bozdur EURC', 'USDC', 'EURC', 100],
  ])('%s', (prompt, fromToken, toToken, amount) => {
    expect(parse(prompt).actionPayload).toMatchObject({ type: 'interactive_swap', data: { fromToken, toToken, amount } })
  })

  it.each(['buy 50 EURC with USDC', 'buy 50 EURC with 60 USDC', 'buy 50 EURC', '50 EURC al', '50 EURC satın al', 'USDC ile 50 EURC al', 'swap USDC to 50 EURC', 'buy 50 USDC with EURC', '50 USDC al'])(
    'asks for the amount to spend instead of spending the amount to receive: %s',
    (prompt) => {
      expect(classifyCopilotIntent(prompt)).toEqual({ kind: 'command', action: 'swap' })
      expect(parse(prompt).actionPayload).toBeUndefined()
    }
  )

  it('applies the same rule on Mainnet', () => {
    expect(parse('buy 50 EURC for USDC', 'mainnet').actionPayload).toBeUndefined()
    expect(parse('buy EURC with 50 USDC', 'mainnet').actionPayload?.data).toMatchObject({ fromToken: 'USDC', toToken: 'EURC', amount: 50 })
  })

  it.each([
    ['100 USDC borç al', 'borrow'],
    ['100 USDC ödünç al', 'borrow'],
    ['50 USDC borç öde', 'repay'],
    ['borcumu öde', 'repay'],
  ])('treats a loan request as a loan: %s', (prompt, mode) => {
    expect(parse(prompt, 'mainnet').actionPayload).toMatchObject({ type: 'interactive_borrow_preview', data: { mode } })
    expect(parse(prompt).actionPayload).toBeUndefined()
  })
})

describe('draft corrections change only the named side', () => {
  const bridge = draft('interactive_bridge', { fromChain: 'Arc Testnet', toChain: 'Base Sepolia', amount: 50 })
  it.each<[string, string, string]>([
    ['Base yerine Polygon olsun', 'Arc_Testnet', 'Polygon_Amoy_Testnet'],
    ['actually Polygon instead of Base', 'Arc_Testnet', 'Polygon_Amoy_Testnet'],
    ['change destination to Optimism', 'Arc_Testnet', 'Optimism_Sepolia'],
    ['aslında Arbitrum olsun', 'Arc_Testnet', 'Arbitrum_Sepolia'],
    ['actually from Arbitrum', 'Arbitrum_Sepolia', 'Base_Sepolia'],
    ['actually make it 75', 'Arc_Testnet', 'Base_Sepolia'],
  ])('bridge: %s', (prompt, from, to) => {
    const data = parse(prompt, 'testnet', bridge).actionPayload?.data
    expect(findNetworkKey(data?.fromChain, 'testnet')).toBe(from)
    expect(findNetworkKey(data?.toChain, 'testnet')).toBe(to)
  })
  it.each(['actually to Tron', 'actually to Arc', 'Polygon yerine Optimism olsun'])('bridge refuses: %s', (prompt) => {
    expect(parse(prompt, 'testnet', bridge).actionPayload).toBeUndefined()
  })

  it.each<[string, string, string, string, string]>([
    ['actually from WETH', 'USDC', 'EURC', 'WETH', 'EURC'],
    ['change it to WETH', 'USDC', 'EURC', 'USDC', 'WETH'],
    ['EURC yerine WETH olsun', 'USDC', 'EURC', 'USDC', 'WETH'],
    ['EURC yerine WETH olsun', 'EURC', 'USDC', 'WETH', 'USDC'],
    ['change EURC to WETH', 'USDC', 'EURC', 'USDC', 'WETH'],
    ['actually WETH to USDC', 'USDC', 'EURC', 'WETH', 'USDC'],
  ])('swap: %s (%s to %s)', (prompt, fromToken, toToken, nextFrom, nextTo) => {
    const history = draft('interactive_swap', { fromToken, toToken, amount: 1, slippageBps: 50 })
    expect(parse(prompt, 'testnet', history).actionPayload?.data).toMatchObject({ fromToken: nextFrom, toToken: nextTo, amount: 1 })
  })
  it.each(['aslında 50 EURC olsun', 'actually to USDC'])('swap refuses: %s', (prompt) => {
    const history = draft('interactive_swap', { fromToken: 'USDC', toToken: 'EURC', amount: 1, slippageBps: 50 })
    expect(parse(prompt, 'testnet', history).actionPayload).toBeUndefined()
  })

  it('keeps a send draft on its network when only the amount changes', () => {
    const history = draft('interactive_send', { recipient: TO, tokenSymbol: 'USDC', amount: 5, chain: 'Base_Sepolia' })
    expect(parse('actually make it 7', 'testnet', history).actionPayload?.data).toMatchObject({ chain: 'Base_Sepolia', amount: 7 })
    expect(parse('actually on Polygon', 'testnet', history).actionPayload?.data?.chain).toBe('Polygon_Amoy_Testnet')
    expect(parse('actually on Tron', 'testnet', history).actionPayload).toBeUndefined()
  })
})

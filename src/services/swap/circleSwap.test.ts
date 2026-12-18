import { describe, expect, it } from 'vitest'
import { MAINNET_NETWORKS } from '../../config/networks/mainnetNetworks'
import { getMainnetSwapTokensForChain } from '../mainnetSwapService'
import { CIRCLE_SWAP_CHAINS, getCircleSwapChainDefinition, circleSwapParams, createCircleSwapAdapter, exactSwapUnits, SWAP_PREVIEW_ACCOUNT, circleSwapTokenAllowed } from './circleSwap'

describe('Circle mainnet swap SDK contract', () => {
  it('uses the installed SDK chain matrix and exposes Arc USDC as a single six-decimal asset', () => {
    expect(CIRCLE_SWAP_CHAINS).toHaveLength(19)
    expect(CIRCLE_SWAP_CHAINS).toEqual(expect.arrayContaining(['Arc', 'Base', 'HyperEVM', 'Monad', 'Morph', 'Plume', 'XDC']))
    expect(CIRCLE_SWAP_CHAINS).not.toContain('Arc_Testnet')
    expect(CIRCLE_SWAP_CHAINS).not.toContain('Solana')
    for (const chain of CIRCLE_SWAP_CHAINS) {
      expect(MAINNET_NETWORKS[chain]?.capabilities.swap, `${chain} capabilities.swap`).toBe(true)
      expect(MAINNET_NETWORKS[chain]?.rpcUrls.fallbacks.length, `${chain} fallback RPCs`).toBeGreaterThanOrEqual(1)
    }
    const arc = getMainnetSwapTokensForChain('Arc')
    expect(arc.map((token) => token.symbol)).toEqual(['USDC', 'EURC', 'WETH', 'cirBTC'])
    expect(arc.find((token) => token.symbol === 'USDC')).toMatchObject({ isNative: false, decimals: 6 })
    expect(arc.every((token) => circleSwapTokenAllowed('Arc', token.address))).toBe(true)
    expect(circleSwapTokenAllowed('Arc', 'NATIVE')).toBe(false)
  })

  it('binds the read-only adapter to the requested account and source chain', async () => {
    const adapter = await createCircleSwapAdapter('Base', SWAP_PREVIEW_ACCOUNT)
    const base = getCircleSwapChainDefinition('Base')
    await expect(adapter.getAddress(base)).resolves.toBe(SWAP_PREVIEW_ACCOUNT)
    const request = circleSwapParams({
      chain: 'Base', destination: 'Arc', from: SWAP_PREVIEW_ACCOUNT, recipient: SWAP_PREVIEW_ACCOUNT,
      tokenIn: 'USDC', tokenOut: 'EURC', amount: '2.5', slippageBps: 50, stopLimit: '2.03',
      allowanceStrategy: 'approve',
    }, adapter)
    expect(request.from).not.toHaveProperty('address')
    expect(request.to).toEqual({ chain: 'Arc', recipientAddress: SWAP_PREVIEW_ACCOUNT })
    expect(request.config).toMatchObject({ stopLimit: '2.03', batchTransactions: false })
  })

  it('rejects amounts that would round above or below the approved precision', () => {
    expect(exactSwapUnits('2.000001', 6)).toBe(2_000_001n)
    expect(() => exactSwapUnits('2.0000009', 6)).toThrow('precision')
    expect(() => exactSwapUnits('0.0', 6)).toThrow('greater than zero')
  })
})

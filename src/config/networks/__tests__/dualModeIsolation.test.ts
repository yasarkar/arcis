import { describe, expect, it } from 'vitest'
import {
  MAINNET_NETWORKS,
  TESTNET_NETWORKS,
  getExplorerTxUrl,
  getNetwork,
  getTokenAddress,
} from '../networkRegistry'
import { resolveChainAndFallbacks } from '../../../services/rpc/resilientRpcService'

const TESTNET_URL_MARKERS = [
  'testnet',
  'sepolia',
  'fuji',
  'amoy',
  'devnet',
  'apothem',
  'hoodi',
  'codex-stg',
  'evm-t3',
  'atlantic',
]

describe('Dual-Mode Isolation Guard (All 26 Testnet + 26 Mainnet Networks)', () => {
  it('has zero key, chainId, or circleBlockchain collisions across all 52 networks', () => {
    const testnetKeys = Object.keys(TESTNET_NETWORKS)
    const mainnetKeys = Object.keys(MAINNET_NETWORKS)
    expect(testnetKeys).toHaveLength(26)
    expect(mainnetKeys).toHaveLength(26)

    const overlapKeys = testnetKeys.filter((k) => mainnetKeys.includes(k))
    expect(overlapKeys).toEqual([])

    const allNets = [...Object.values(TESTNET_NETWORKS), ...Object.values(MAINNET_NETWORKS)]
    const chainIds = allNets.map((n) => n.chainId)
    expect(new Set(chainIds).size).toBe(52)

    const circleCodes = allNets.map((n) => n.circleBlockchain).filter(Boolean)
    expect(new Set(circleCodes).size).toBe(circleCodes.length)
  })

  it('resolves every single Mainnet chain to its exact mainnet chainId, RPCs, and explorer without testnet leakage', () => {
    for (const [key, net] of Object.entries(MAINNET_NETWORKS)) {
      expect(getNetwork(key)?.testnet, `getNetwork(${key}).testnet`).toBe(false)
      expect(getTokenAddress(key, 'USDC'), `USDC address for ${key}`).toBe(net.tokens.USDC)

      const explorerUrl = getExplorerTxUrl(key, '0x1234', 'mainnet').toLowerCase()
      for (const marker of TESTNET_URL_MARKERS) {
        expect(explorerUrl, `Mainnet explorer for ${key} must not contain "${marker}"`).not.toContain(marker)
      }

      if (net.ui.isSolana) continue

      const resolved = resolveChainAndFallbacks(key)
      expect(resolved.chain.id, `resolveChainAndFallbacks(${key}).chain.id`).toBe(net.chainId)
      expect(Boolean(resolved.chain.testnet), `resolveChainAndFallbacks(${key}).chain.testnet`).toBe(false)
      expect(resolved.poolKey, `resolveChainAndFallbacks(${key}).poolKey`).toBe(net.chainId)
      expect(resolved.rpcUrls.length, `RPC URLs for ${key}`).toBeGreaterThan(0)

      for (const url of resolved.rpcUrls) {
        const lower = url.toLowerCase()
        for (const marker of TESTNET_URL_MARKERS) {
          expect(lower, `Mainnet RPC "${url}" for ${key} must not contain "${marker}"`).not.toContain(marker)
        }
      }
    }
  })

  it('resolves every single Testnet chain to its exact testnet chainId and poolKey', () => {
    for (const [key, net] of Object.entries(TESTNET_NETWORKS)) {
      expect(getNetwork(key)?.testnet, `getNetwork(${key}).testnet`).toBe(true)
      expect(getTokenAddress(key, 'USDC'), `USDC address for ${key}`).toBe(net.tokens.USDC)

      if (net.ui.isSolana) continue

      const resolved = resolveChainAndFallbacks(key)
      expect(resolved.chain.id, `resolveChainAndFallbacks(${key}).chain.id`).toBe(net.chainId)
      expect(resolved.chain.testnet, `resolveChainAndFallbacks(${key}).chain.testnet`).toBe(true)
      expect(resolved.poolKey, `resolveChainAndFallbacks(${key}).poolKey`).toBe(net.chainId)
      expect(resolved.rpcUrls.length, `RPC URLs for ${key}`).toBeGreaterThan(0)
    }
  })
})

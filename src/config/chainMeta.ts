// Centralized Chain Metadata, Web3 Icons, and Viem Chain Definitions
// Backwards-compatible adapter backed by src/config/networks/networkRegistry.ts
// (Decoupled from Wagmi/RainbowKit to prevent SSR module leaks)
import {
  CHAIN_META as REGISTRY_CHAIN_META,
  CHAIN_DEFS as REGISTRY_CHAIN_DEFS,
  getNetwork,
  getNetworksByCapability,
  supportsCapability,
  getNetworkCapabilities,
  getNetworksByAdapter,
  supportsAdapter,
  getNetworkAdapters,
  getNetworkShortName,
  resolveNetworkKey,
  type NetworkConfig,
  type NetworkCapabilities,
  type NetworkAdapters,
} from './networks/networkRegistry.js'
import type { NetworkUiConfig } from './networks/types.js'

export type ChainMetaItem = NetworkUiConfig

// ── Master Mapping of Supported Testnets & Chains ──────────────────────────
export const CHAIN_META: Record<string, ChainMetaItem> = REGISTRY_CHAIN_META

// ── Viem Chain Definitions Map ──────────────────────────────────────────────
export const CHAIN_DEFS: Record<string, any> = REGISTRY_CHAIN_DEFS

// ── Robust Chain Icon Resolver ──────────────────────────────────────────────
export function getChainIconId(chainKey?: string): string {
  if (!chainKey) return 'arc'
  const trimmed = chainKey.trim()
  if (CHAIN_META[trimmed]?.iconId) return CHAIN_META[trimmed].iconId

  const lower = trimmed.toLowerCase()
  if (CHAIN_META[lower]?.iconId) return CHAIN_META[lower].iconId

  const clean = lower.replace(/[\s_-]+/g, '')
  for (const [k, v] of Object.entries(CHAIN_META)) {
    if (clean === k.toLowerCase().replace(/[\s_-]+/g, '')) return v.iconId
  }

  if (clean.includes('arc')) return 'arc'
  if (clean.includes('arbitrum')) return 'arbitrum-sepolia'
  if (clean.includes('base')) return 'base-sepolia'
  if (clean.includes('optimism') || clean.includes('op')) return 'optimism-sepolia'
  if (clean.includes('polygon') || clean.includes('amoy')) return 'polygon-amoy'
  if (clean.includes('avalanche') || clean.includes('fuji')) return 'avalanche-fuji'
  if (clean.includes('hyper')) return 'hyper-evm'
  if (clean.includes('sei')) return 'sei-network'
  if (clean.includes('solana')) return 'solana'
  if (clean.includes('sonic')) return 'sonic'
  if (clean.includes('unichain')) return 'unichain'
  if (clean.includes('world')) return 'world'
  if (clean.includes('injective')) return 'injective'
  if (clean.includes('ink')) return 'ink'
  if (clean.includes('linea')) return 'linea-sepolia'
  if (clean.includes('monad')) return 'monad-testnet'
  if (clean.includes('plume')) return 'plume'
  if (clean.includes('xdc') || clean.includes('apothem')) return 'xdc'
  if (clean.includes('cronos')) return 'cronos'
  if (clean.includes('codex')) return 'codex'
  if (clean.includes('edge')) return 'edgeless'
  if (clean.includes('morph')) return 'morph'
  if (clean.includes('pharos')) return 'pharos'
  if (clean.includes('plasma')) return 'plasma'
  if (clean.includes('xlayer') || clean.includes('x_layer') || clean.includes('okb')) return 'x-layer'
  if (clean.includes('sepolia') || clean.includes('ether')) return 'ethereum'

  return 'ethereum'
}

// ── Robust Chain Display Name Resolver ──────────────────────────────────────
export function getChainDisplayName(chainKey?: string): string {
  if (!chainKey) return ''
  const trimmed = chainKey.trim()
  if (CHAIN_META[trimmed]?.name) return CHAIN_META[trimmed].name

  const lower = trimmed.toLowerCase()
  const clean = lower.replace(/[\s_-]+/g, '')
  for (const [k, v] of Object.entries(CHAIN_META)) {
    if (clean === k.toLowerCase().replace(/[\s_-]+/g, '')) return v.name || ''
  }

  return chainKey.replace(/_/g, ' ')
}

export function isSolanaChain(chainKey?: string): boolean {
  if (!chainKey) return false
  return chainKey.toLowerCase().includes('solana')
}

// ── Check if a string is a recognized blockchain network ───────────────────
export function isKnownChain(chainKey?: string): boolean {
  if (!chainKey) return false
  const trimmed = chainKey.trim()
  // Reject Ethereum addresses, hashes, or common token symbols
  if (trimmed.startsWith('0x') || trimmed.length > 35) return false
  if (['usdc', 'eurc', 'cirbtc', 'usdt', 'btc', 'eth', 'sol'].includes(trimmed.toLowerCase())) return false
  
  if (CHAIN_META[trimmed]) return true
  const lower = trimmed.toLowerCase()
  if (CHAIN_META[lower]) return true

  const clean = lower.replace(/[\s_-]+/g, '')
  for (const [k, v] of Object.entries(CHAIN_META)) {
    if (clean === k.toLowerCase().replace(/[\s_-]+/g, '')) return true
    if (v.name && clean === v.name.toLowerCase().replace(/[\s_-]+/g, '')) return true
  }

  const knownKeywords = [
    'arc', 'arbitrum', 'base', 'optimism', 'polygon', 'amoy', 'avalanche',
    'fuji', 'hyper', 'sei', 'solana', 'sonic', 'unichain', 'world',
    'injective', 'ink', 'linea', 'monad', 'plume', 'xdc', 'apothem',
    'codex', 'cronos', 'edge', 'morph', 'pharos', 'plasma', 'xlayer', 'x_layer',
    'sepolia'
  ]
  return knownKeywords.some(kw => clean.includes(kw))
}

// ── Canonical Chain Key Resolver (SDK Bridge & Gateway) ────────────────────
export function resolveCanonicalChainKey(chainNameOrKey?: string): string {
  if (!chainNameOrKey) return resolveNetworkKey()
  const trimmed = chainNameOrKey.trim()
  if (CHAIN_META[trimmed]) return trimmed
  return resolveNetworkKey(trimmed)
}

export {
  getNetwork,
  getNetworksByCapability,
  supportsCapability,
  getNetworkCapabilities,
  getNetworksByAdapter,
  supportsAdapter,
  getNetworkAdapters,
  getNetworkShortName,
  resolveNetworkKey,
  type NetworkConfig,
  type NetworkCapabilities,
  type NetworkAdapters,
}

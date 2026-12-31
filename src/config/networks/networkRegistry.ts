// Centralized Master Blockchain Network Registry for Arcis Protocol.
// Clean aggregator over isolated Testnet (testnetNetworks.ts) and Mainnet (mainnetNetworks.ts) registries.
// Single source of truth for Viem chains, RPC fallbacks, tokens, CCTP/Gateway domains, and UI metadata.
import { fallback, http, type Chain, type Transport } from 'viem'
import type { NetworkAdapters, NetworkCapabilities, NetworkConfig, NetworkUiConfig } from './types.js'
import {
  ACTIVE_ARC_KEY,
  ACTIVE_CIRCLE_IRIS_URL,
  APP_ENV,
  CCTP_CONTRACTS,
  CIRCLE_ENDPOINTS,
  CIRCLE_FAUCET_CHAIN_KEYS,
  GATEWAY_CONTRACTS,
  INJECTIVE_COSMOS_CONFIG,
  IS_TESTNET,
  LEGACY_TOKEN_ADDRESSES,
  MULTICALL3_CONTRACTS,
  type NetworkMode,
} from './shared.js'
import {
  arcTestnet,
  codexTestnet,
  cronosTestnet,
  edgeTestnet,
  ethereumSepolia,
  hyperEVMTestnet,
  injectiveTestnet,
  inkTestnet,
  lineaSepolia,
  monadTestnet,
  morphTestnet,
  pharosTestnet,
  plasmaTestnet,
  plumeTestnet,
  seiTestnet,
  sonicTestnet,
  TESTNET_NETWORKS,
  unichainSepolia,
  worldChainSepolia,
  xdcApothem,
  xLayerTestnet,
} from './testnetNetworks.js'
import {
  arcMainnet,
  codexMainnet,
  cronosMainnet,
  edgeMainnet,
  hyperEVMMainnet,
  injectiveMainnet,
  inkMainnet,
  lineaMainnet,
  MAINNET_NETWORKS,
  monadMainnet,
  morphMainnet,
  pharosMainnet,
  plasmaMainnet,
  plumeMainnet,
  seiMainnet,
  sonicMainnet,
  unichainMainnet,
  worldChainMainnet,
  xdcMainnet,
  xLayerMainnet,
} from './mainnetNetworks.js'

export type { NetworkAdapters, NetworkCapabilities, NetworkConfig, NetworkUiConfig, NetworkMode }

// Re-export shared constants & contracts
export {
  ACTIVE_ARC_KEY,
  ACTIVE_CIRCLE_IRIS_URL,
  APP_ENV,
  CCTP_CONTRACTS,
  CIRCLE_ENDPOINTS,
  CIRCLE_FAUCET_CHAIN_KEYS,
  GATEWAY_CONTRACTS,
  INJECTIVE_COSMOS_CONFIG,
  IS_TESTNET,
  LEGACY_TOKEN_ADDRESSES,
  MULTICALL3_CONTRACTS,
}

// Re-export isolated Testnet & Mainnet chain definitions and registries
export {
  arcTestnet,
  codexTestnet,
  cronosTestnet,
  edgeTestnet,
  ethereumSepolia,
  hyperEVMTestnet,
  injectiveTestnet,
  inkTestnet,
  lineaSepolia,
  monadTestnet,
  morphTestnet,
  pharosTestnet,
  plasmaTestnet,
  plumeTestnet,
  seiTestnet,
  sonicTestnet,
  TESTNET_NETWORKS,
  unichainSepolia,
  worldChainSepolia,
  xdcApothem,
  xLayerTestnet,
}

export {
  arcMainnet,
  codexMainnet,
  cronosMainnet,
  edgeMainnet,
  hyperEVMMainnet,
  injectiveMainnet,
  inkMainnet,
  lineaMainnet,
  MAINNET_NETWORKS,
  monadMainnet,
  morphMainnet,
  pharosMainnet,
  plasmaMainnet,
  plumeMainnet,
  seiMainnet,
  sonicMainnet,
  unichainMainnet,
  worldChainMainnet,
  xdcMainnet,
  xLayerMainnet,
}

// ─────────────────────────────────────────────────────────────
// ACTIVE NETWORK ADAPTER & RUNTIME HELPERS
// ─────────────────────────────────────────────────────────────

export const ALL_NETWORKS: Record<string, NetworkConfig> = {
  ...TESTNET_NETWORKS,
  ...MAINNET_NETWORKS,
}

export const ACTIVE_NETWORKS: Record<string, NetworkConfig> = IS_TESTNET
  ? TESTNET_NETWORKS
  : MAINNET_NETWORKS

/** Active Arc chain definition according to environment */
export const arcActiveChain: Chain = IS_TESTNET ? arcTestnet : arcMainnet

/** Runtime network helpers parameterized by NetworkMode (used by dual-mode UI & hooks) */
export function getNetworksForMode(mode: NetworkMode): Record<string, NetworkConfig> {
  return mode === 'mainnet' ? MAINNET_NETWORKS : TESTNET_NETWORKS
}

export function getActiveArcChain(mode: NetworkMode): Chain {
  return mode === 'mainnet' ? arcMainnet : arcTestnet
}

export function getActiveArcKey(mode: NetworkMode): 'Arc_Testnet' | 'Arc' {
  return mode === 'mainnet' ? 'Arc' : 'Arc_Testnet'
}

export function getArcExplorerUrl(mode: NetworkMode): string {
  return mode === 'mainnet'
    ? MAINNET_NETWORKS.Arc.blockExplorers.url
    : TESTNET_NETWORKS.Arc_Testnet.blockExplorers.url
}

export function getEvmChainIdsForMode(mode: NetworkMode): number[] {
  return Object.values(getNetworksForMode(mode))
    .filter((net) => !net.ui.isSolana)
    .map((net) => net.viemChain.id)
}

const TESTNET_KEY_SUFFIX_RE = /_(?:Amoy_Testnet|Testnet|Sepolia|Fuji|Devnet|Apothem)$/

/**
 * Resolves the counterpart EVM chain in `targetMode` for `chainId` (e.g.
 * Base Sepolia <-> Base), falling back to the active Arc chain when no
 * counterpart exists.
 */
export function resolveModeCounterpartChain(
  chainId: number | undefined,
  targetMode: NetworkMode
): Chain {
  const fallback = getActiveArcChain(targetMode)
  if (!chainId) return fallback
  const current = getNetworkByChainId(chainId)
  if (!current || current.ui.isSolana) return fallback

  const targetPool = Object.values(getNetworksForMode(targetMode)).filter((net) => !net.ui.isSolana)
  if (targetPool.some((net) => net.viemChain.id === chainId)) {
    return current.viemChain
  }

  const baseKey = current.key.replace(TESTNET_KEY_SUFFIX_RE, '')
  const counterpart = targetPool.find(
    (net) => net.key.replace(TESTNET_KEY_SUFFIX_RE, '') === baseKey
  )
  return counterpart ? counterpart.viemChain : fallback
}

/** Retrieve full network configuration by key (fuzzy match supported) */
export function getNetwork(chainKey?: string): NetworkConfig | undefined {
  if (!chainKey) return undefined
  const trimmed = chainKey.trim()

  if (ACTIVE_NETWORKS[trimmed]) return ACTIVE_NETWORKS[trimmed]
  if (ALL_NETWORKS[trimmed]) return ALL_NETWORKS[trimmed]

  const clean = trimmed.toLowerCase().replace(/[\s_-]+/g, '')
  for (const [key, net] of Object.entries(ALL_NETWORKS)) {
    if (key.toLowerCase().replace(/[\s_-]+/g, '') === clean) return net
    if (net.name.toLowerCase().replace(/[\s_-]+/g, '') === clean) return net
  }

  return undefined
}

/** Retrieve full network configuration by Circle blockchain identifier (e.g. 'ARC-TESTNET', 'BASE') */
export function getNetworkByCircleBlockchain(code?: string): NetworkConfig | undefined {
  if (!code) return undefined
  const target = code.trim().toUpperCase()
  for (const net of Object.values(ALL_NETWORKS)) {
    if (net.circleBlockchain?.toUpperCase() === target) {
      return net
    }
  }
  return undefined
}

/** Retrieve full network configuration by numeric EVM Chain ID */
export function getNetworkByChainId(chainId?: number): NetworkConfig | undefined {
  if (!chainId) return undefined
  for (const net of Object.values(ALL_NETWORKS)) {
    if (net.chainId === chainId || net.viemChain.id === chainId) {
      return net
    }
  }
  return undefined
}

/** Resolves a Chain object from a numeric ID, string key/name, or existing Chain object. */
export function resolveChain(target?: string | number | Chain): Chain | undefined {
  if (!target) return undefined
  if (typeof target === 'object' && 'id' in target && 'name' in target) {
    return target as Chain
  }
  if (typeof target === 'number') {
    if (target === arcActiveChain.id) return arcActiveChain
    if (target === arcTestnet.id) return arcTestnet
    if (target === arcMainnet.id) return arcMainnet
    return getNetworkByChainId(target)?.viemChain
  }
  if (typeof target === 'string') {
    return getNetwork(target)?.viemChain
  }
  return undefined
}

/** Get Viem Chain definition */
export function getViemChain(chainKey?: string): Chain | undefined {
  return getNetwork(chainKey)?.viemChain
}

/** Get list of primary + fallback RPC URLs for a chain */
export function getNetworkRpcUrls(chainKey?: string): string[] {
  const net = getNetwork(chainKey)
  if (!net) return []
  return [net.rpcUrls.primary, ...net.rpcUrls.fallbacks].filter(
    (url, idx, arr) => arr.indexOf(url) === idx
  )
}

/** Get contract address for token on chain */
export function getTokenAddress(chainKey: string, symbol: string = 'USDC'): string | undefined {
  const net = getNetwork(chainKey)
  return net?.tokens[symbol]
}

/** Get decimal precision for native gas or token on chain */
export function getDecimals(chainKey: string, symbol?: string): number {
  const net = getNetwork(chainKey)
  if (!net) return 18
  if (!symbol || symbol === net.nativeCurrency.symbol) {
    return net.nativeCurrency.decimals
  }
  return net.tokenDecimals?.[symbol] ?? 6
}

/** Retrieve CCTP v2 contracts for a chain, honoring per-chain non-CREATE2 overrides (e.g. Edge Mainnet) */
export function getCctpContractsForChain(chainKey?: string): {
  tokenMessenger: `0x${string}`
  messageTransmitter: `0x${string}`
} {
  const net = chainKey ? getNetwork(chainKey) : undefined
  if (net?.cctpContracts) return net.cctpContracts
  const isTestnet = net ? net.testnet : IS_TESTNET
  return isTestnet ? CCTP_CONTRACTS.testnet : CCTP_CONTRACTS.mainnet
}

/** Retrieve all networks supporting a given capability (send, bridge, swap, gateway, unifiedBalance, ucw, etc.) */
export function getNetworksByCapability(
  capability: keyof NetworkCapabilities,
  testnetOnly?: boolean
): NetworkConfig[] {
  const pool = testnetOnly === undefined
    ? Object.values(ACTIVE_NETWORKS)
    : testnetOnly
      ? Object.values(TESTNET_NETWORKS)
      : Object.values(MAINNET_NETWORKS)

  return pool.filter((net) => {
    if (capability === 'unifiedBalance') {
      return Boolean(net.capabilities?.unifiedBalance ?? net.capabilities?.gateway)
    }
    return Boolean(net.capabilities?.[capability])
  })
}

/** Check if a network supports a specific capability */
export function supportsCapability(
  target?: string | number | Chain,
  capability?: keyof NetworkCapabilities
): boolean {
  if (!target || !capability) return false
  const net = typeof target === 'number'
    ? getNetworkByChainId(target)
    : typeof target === 'string'
      ? getNetwork(target)
      : getNetworkByChainId((target as Chain)?.id)

  if (!net?.capabilities) return false
  if (capability === 'unifiedBalance') {
    return Boolean(net.capabilities.unifiedBalance ?? net.capabilities.gateway)
  }
  return Boolean(net.capabilities[capability])
}

/** Retrieve network capabilities object */
export function getNetworkCapabilities(chainKey?: string): NetworkCapabilities | undefined {
  return getNetwork(chainKey)?.capabilities
}

/** Retrieve all networks supporting a given wallet adapter (viem, ethers, circleWallets, solana) */
export function getNetworksByAdapter(
  adapter: keyof NetworkAdapters,
  testnetOnly?: boolean
): NetworkConfig[] {
  const pool = testnetOnly === undefined
    ? Object.values(ACTIVE_NETWORKS)
    : testnetOnly
      ? Object.values(TESTNET_NETWORKS)
      : Object.values(MAINNET_NETWORKS)

  return pool.filter((net) => Boolean(net.adapters?.[adapter]))
}

/** Check if a network supports a specific wallet adapter */
export function supportsAdapter(
  target?: string | number | Chain,
  adapter?: keyof NetworkAdapters
): boolean {
  if (!target || !adapter) return false
  const net = typeof target === 'number'
    ? getNetworkByChainId(target)
    : typeof target === 'string'
      ? getNetwork(target)
      : getNetworkByChainId((target as Chain)?.id)

  return Boolean(net?.adapters?.[adapter])
}

/** Retrieve network adapters object */
export function getNetworkAdapters(chainKey?: string): NetworkAdapters | undefined {
  return getNetwork(chainKey)?.adapters
}

/** Retrieve network short name / abbreviation (e.g. 'ARC', 'ETH', 'BASE', 'MON') */
export function getNetworkShortName(chainKey?: string): string {
  const net = getNetwork(chainKey)
  return net?.shortName || net?.name || chainKey || ''
}

/** Build a Viem HTTP transport with automatic multi-RPC failover from the registry */
export function createNetworkTransport(
  chainKey: string = ACTIVE_ARC_KEY,
  options?: { timeout?: number; retryCount?: number }
): Transport {
  const urls = getNetworkRpcUrls(chainKey)
  const effectiveUrls =
    urls.length > 0
      ? urls
      : [
          getNetwork(chainKey)?.viemChain?.rpcUrls?.default?.http?.[0] ||
            arcActiveChain.rpcUrls.default.http[0],
        ]
  const httpOptions =
    options?.timeout !== undefined || options?.retryCount !== undefined
      ? {
          ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
          ...(options.retryCount !== undefined ? { retryCount: options.retryCount } : {}),
        }
      : undefined
  const transports = effectiveUrls.map((url) => http(url, httpOptions))
  return transports.length > 1 ? fallback(transports) : transports[0]
}

function resolveNetworkFuzzy(chainKeyOrName?: string, mode: NetworkMode = APP_ENV): NetworkConfig | undefined {
  const scopedNetworks = getNetworksForMode(mode)
  const defaultArcKey = getActiveArcKey(mode)
  const isTest = mode === 'testnet'

  if (!chainKeyOrName) return scopedNetworks[defaultArcKey]
  const trimmed = chainKeyOrName.trim()
  if (scopedNetworks[trimmed]) return scopedNetworks[trimmed]

  // Check scoped environment exact key/name/circleBlockchain first so short names
  // like "solana" or "base" in testnet mode do not resolve to mainnet explorers.
  const clean = trimmed.toLowerCase().replace(/[\s_-]+/g, '')
  const upper = trimmed.toUpperCase()
  for (const [key, net] of Object.entries(scopedNetworks)) {
    if (
      key.toLowerCase().replace(/[\s_-]+/g, '') === clean ||
      net.name.toLowerCase().replace(/[\s_-]+/g, '') === clean ||
      net.circleBlockchain?.toUpperCase() === upper
    ) {
      return net
    }
  }

  // Exact match across the other environment (e.g. explicit 'Arc' passed while in testnet mode)
  if (ALL_NETWORKS[trimmed]) return ALL_NETWORKS[trimmed]

  const norm = trimmed.toLowerCase().replace(/_/g, '-')
  const rules: Array<[RegExp, string]> = [
    [/\barc\b|arc-testnet|arcscan/, isTest ? 'Arc_Testnet' : 'Arc'],
    [/\bbase\b|basescan/, isTest ? 'Base_Sepolia' : 'Base'],
    [/\barbitrum\b|\barb\b|arbiscan/, isTest ? 'Arbitrum_Sepolia' : 'Arbitrum'],
    [/\boptimism\b|\bop-sepolia\b|\bop\b/, isTest ? 'Optimism_Sepolia' : 'Optimism'],
    [/\bpolygon\b|\bamoy\b|\bmatic\b/, isTest ? 'Polygon_Amoy_Testnet' : 'Polygon'],
    [/\bavalanche\b|\bfuji\b|\bavax\b/, isTest ? 'Avalanche_Fuji' : 'Avalanche'],
    [/\bsolana\b|\bsol\b/, isTest ? 'Solana_Devnet' : 'Solana'],
    [/\binjective\b|\binj\b/, isTest ? 'Injective_Testnet' : 'Injective'],
    [/\bmonad\b/, isTest ? 'Monad_Testnet' : 'Monad'],
    [/\bhyper(?:evm)?\b/, isTest ? 'HyperEVM_Testnet' : 'HyperEVM'],
    [/\bsei\b|seitrace/, isTest ? 'Sei_Testnet' : 'Sei'],
    [/\bink\b/, isTest ? 'Ink_Testnet' : 'Ink'],
    [/\bplume\b/, isTest ? 'Plume_Testnet' : 'Plume'],
    [/\bsonic\b/, isTest ? 'Sonic_Testnet' : 'Sonic'],
    [/\bunichain\b|\buni-sepolia\b/, isTest ? 'Unichain_Sepolia' : 'Unichain'],
    [/\bworld(?:chain)?\b/, isTest ? 'World_Chain_Sepolia' : 'World_Chain'],
    [/\blinea\b/, isTest ? 'Linea_Sepolia' : 'Linea'],
    [/\bxdc\b|\bapothem\b/, isTest ? 'XDC_Apothem' : 'XDC'],
    [/\bcodex\b/, isTest ? 'Codex_Testnet' : 'Codex'],
    [/\bcronos\b/, isTest ? 'Cronos_Testnet' : 'Cronos'],
    [/\bedge(?:less)?\b/, isTest ? 'Edge_Testnet' : 'Edge'],
    [/\bmorph\b/, isTest ? 'Morph_Testnet' : 'Morph'],
    [/\bpharos\b/, isTest ? 'Pharos_Testnet' : 'Pharos'],
    [/\bplasma\b/, isTest ? 'Plasma_Testnet' : 'Plasma'],
    [/\bxlayer\b|\bx-layer\b|\bokb\b/, isTest ? 'X_Layer_Testnet' : 'X_Layer'],
    [/\bsepolia\b|\bethereum\b|\bether\b|\beth\b/, isTest ? 'Ethereum_Sepolia' : 'Ethereum'],
  ]
  for (const [re, key] of rules) {
    if (re.test(norm)) {
      return ALL_NETWORKS[key]
    }
  }
  return getNetwork(trimmed) || getNetworkByCircleBlockchain(trimmed)
}

/** Resolves any chain key, display name, or Circle ID to its canonical registry key */
export function resolveNetworkKey(chainKeyOrName?: string, mode: NetworkMode = APP_ENV): string {
  return resolveNetworkFuzzy(chainKeyOrName, mode)?.key || getActiveArcKey(mode)
}

/**
 * Strict lookup for fund-moving paths: undefined for an unknown name or one that belongs to the other
 * environment. Unlike `resolveNetworkKey`, it never falls back to Arc.
 */
export function findNetworkKey(chainKeyOrName: string | undefined, mode: NetworkMode): string | undefined {
  const name = chainKeyOrName?.trim()
  if (!name) return undefined
  const exact = getNetworksForMode(mode)
  const net = resolveNetworkFuzzy(name, mode)
  if (!net || !exact[net.key]) return undefined
  // The fuzzy rules read "Base Sepolia" as Base in Mainnet mode; an explicit testnet name is a mismatch.
  if (mode === 'mainnet' && /sepolia|testnet|devnet|amoy|fuji|apothem|hoodi/i.test(name)) return undefined
  return net.key
}

function getDefaultExplorerBaseUrl(mode: NetworkMode = APP_ENV): string {
  return getArcExplorerUrl(mode)
}

function formatExplorerUrl(baseUrl: string, pathSegment: string): string {
  const [originAndPath, query] = baseUrl.split('?')
  const cleanBase = originAndPath.replace(/\/+$/, '')
  return query ? `${cleanBase}${pathSegment}?${query}` : `${cleanBase}${pathSegment}`
}

function getInjectiveCosmosExplorerUrl(net?: NetworkConfig, mode: NetworkMode = APP_ENV): string {
  const isTest = net ? net.testnet : mode === 'testnet'
  return isTest ? 'https://testnet.injscan.com' : 'https://injscan.com'
}

/** Resolves the transaction link on the appropriate block explorer for any chain. */
export function getExplorerTxUrl(chainKeyOrName?: string, txHash?: string, mode: NetworkMode = APP_ENV): string {
  if (!txHash) return '#'
  const net = resolveNetworkFuzzy(chainKeyOrName, mode)
  const isInjective = net?.key.toLowerCase().includes('injective')
  if (isInjective && !txHash.startsWith('0x')) {
    return formatExplorerUrl(getInjectiveCosmosExplorerUrl(net, mode), `/transaction/${txHash}`)
  }
  const baseUrl = net?.blockExplorers?.url || getDefaultExplorerBaseUrl(mode)
  return formatExplorerUrl(baseUrl, `/tx/${txHash}`)
}

/** Resolves the address link on the appropriate block explorer for any chain. */
export function getExplorerAddressUrl(chainKeyOrName?: string, address?: string, mode: NetworkMode = APP_ENV): string {
  if (!address) return '#'
  const net = resolveNetworkFuzzy(chainKeyOrName, mode)
  const isInjective = net?.key.toLowerCase().includes('injective')
  if (isInjective && address.startsWith('inj1')) {
    return formatExplorerUrl(getInjectiveCosmosExplorerUrl(net, mode), `/account/${address}`)
  }
  const baseUrl = net?.blockExplorers?.url || getDefaultExplorerBaseUrl(mode)
  return formatExplorerUrl(baseUrl, `/address/${address}`)
}

/** Returns the human-readable block explorer name (e.g. ArcScan, Basescan, Arbiscan). */
export function getExplorerName(chainKeyOrName?: string, mode: NetworkMode = APP_ENV): string {
  const net = resolveNetworkFuzzy(chainKeyOrName, mode)
  return net?.blockExplorers?.name || getActiveArcChain(mode).blockExplorers?.default.name || 'ArcScan'
}

// ─────────────────────────────────────────────────────────────
// BACKWARD COMPATIBLE EXPORTS (For existing UI components)
// ─────────────────────────────────────────────────────────────

/** Viem Chain mapping dictionary (used by SendModal, BridgeModal, resilientRpcService) */
export const CHAIN_DEFS: Record<string, Chain> = Object.fromEntries(
  Object.entries(ALL_NETWORKS).map(([key, net]) => [key, net.viemChain])
)

/** UI Visual metadata dictionary (used by icons, colors, dropdowns) */
export const CHAIN_META: Record<string, NetworkUiConfig> = {
  Unified_Gateway: {
    iconId: 'arc',
    name: 'Unified Gateway (Multi-Chain)',
    color: '#38bdf8',
    gradient: 'linear-gradient(135deg, #0052ff, #38bdf8)',
  },
  ...Object.fromEntries(
    Object.entries(ALL_NETWORKS).map(([key, net]) => [
      key,
      {
        iconId: net.ui.iconId,
        name: net.name,
        color: net.ui.color,
        gradient: net.ui.gradient,
        isSolana: net.ui.isSolana,
      },
    ])
  ),
}

/** Multi-chain fallback RPC configuration dictionary for RPC service */
export const MULTI_CHAIN_RPC_FALLBACKS: Record<string, { chainId: number; urls: string[] }> =
  Object.fromEntries(
    Object.entries(ALL_NETWORKS).map(([key, net]) => [
      key,
      {
        chainId: net.chainId,
        urls: [net.rpcUrls.primary, ...net.rpcUrls.fallbacks].filter(
          (u, idx, arr) => arr.indexOf(u) === idx
        ),
      },
    ])
  )

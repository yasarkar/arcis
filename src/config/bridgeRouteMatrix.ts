// src/config/bridgeRouteMatrix.ts
//
// Typed CCTP route matrix: which non-USDC token bridges between which chains.
//
// Circle's "CCTP for non-USDC" (CCTP-X) support is a *pair* property, not a
// chain property. App Kit's `bridge.mjs` requires both gates to open:
//
//   1. Both chains must be CCTP-X eligible — their SDK chain definition carries
//      `cctpx.serviceAddress` (a shared CrossChainTokenService proxy per
//      environment). On testnet that is the ten chains below.
//   2. Circle's IRIS registry must list the token with a deployment on BOTH
//      chains' CCTP domains — `assertCCTPXTokenDeployments` in the SDK:
//      "a token routes iff the registry lists it with a deployment on both the
//      source and destination CCTP domains".
//
// Both facts were measured, not guessed (see docs/cctp-arc-testnet-route-matrix.md
// for the registry rows, the 24 live route checks and their results). Keeping the
// data here means the Bridge tab and its tests read the same source of truth
// instead of re-deriving routes from a token's presence on a chain.
//
// The registry's per-deployment `enabled` flag is intentionally NOT modelled: the
// SDK's token schema strips it and matches on `domainId` alone.

import type { SupportedBridgeToken } from '../types/bridge.js'

/** Tokens carried by the CCTP-X registry (USDC uses standard CCTPv2 instead). */
export type NonUsdcBridgeToken = 'EURC' | 'WETH' | 'cirBTC'

/**
 * Chains a USDC bridge can actually complete, measured live from Arc Testnet in
 * both directions via `npm run verify:cctp-routes` (2026-11-24, `useForwarder: true`,
 * the app's own `kit.estimateBridge` path): all 42 pairs across 22 EVM testnets resolved.
 *
 * USDC rides standard CCTPv2, whose route table is local to the SDK, so nothing
 * here is registry-gated — but "the SDK knows the route" is not the same as "this
 * app can deliver it". A chain only belongs here after a live check, and the
 * offline suite pins this list to `BRIDGE_SELECTABLE_CHAINS`, so adding a chain to
 * the selector forces a decision instead of silently widening USDC's promise.
 */
export const USDC_BRIDGE_CHAINS: readonly string[] = [
  'Arc_Testnet',
  'Ethereum_Sepolia',
  'Base_Sepolia',
  'Arbitrum_Sepolia',
  'Optimism_Sepolia',
  'Polygon_Amoy_Testnet',
  'Avalanche_Fuji',
  'HyperEVM_Testnet',
  'Sei_Testnet',
  'Sonic_Testnet',
  'Unichain_Sepolia',
  'World_Chain_Sepolia',
  'Monad_Testnet',
  'Ink_Testnet',
  'Linea_Sepolia',
  'Plume_Testnet',
  'XDC_Apothem',
  'Codex_Testnet',
  'Cronos_Testnet',
  'Edge_Testnet',
  'Plasma_Testnet',
  'X_Layer_Testnet',
]

/**
 * Chains deliberately kept out of the USDC matrix, with the reason. A key here
 * must never appear in {@link USDC_BRIDGE_CHAINS} (the suite enforces it).
 */
export const USDC_EXCLUDED_CHAINS: Readonly<Record<string, string>> = {
  Solana_Devnet:
    'CCTP does support Solana, but this app cannot deliver there: the Bridge tab is EVM-only (wallet balances, destination-delivery verification and address handling), so no USDC route is offered.',
  Injective_Testnet:
    'Circle CCTP Forwarding Service is not supported on Injective Testnet as a destination, so forwarder-based direct bridges from Arc Testnet cannot complete automatically.',
  Morph_Testnet:
    'Circle CCTP Forwarding Service is not supported on Morph Hoodi Testnet as a destination, so forwarder-based direct bridges from Arc Testnet cannot complete automatically.',
  Pharos_Testnet:
    'Circle CCTP Forwarding Service is not supported on Pharos Atlantic Testnet as a destination, so forwarder-based direct bridges from Arc Testnet cannot complete automatically.',
}

/**
 * Chain keys whose SDK chain definition carries `cctpx.serviceAddress`, mapped to
 * their CCTP domain. A chain missing here can NEVER route a non-USDC token; the
 * opposite is not true (eligibility alone does not imply a token is deployed).
 */
export const CCTPX_ELIGIBLE_CHAINS: Readonly<Record<string, number>> = {
  Ethereum_Sepolia: 0,
  Avalanche_Fuji: 1,
  Optimism_Sepolia: 2,
  Arbitrum_Sepolia: 3,
  Base_Sepolia: 6,
  Polygon_Amoy_Testnet: 7,
  World_Chain_Sepolia: 14,
  HyperEVM_Testnet: 19,
  Ink_Testnet: 21,
  Arc_Testnet: 26,
}

/**
 * EVM mainnet chains verified in Circle App Kit CCTP v2 (22 chains, mirroring the
 * forwarder-compatible testnet set; Solana and non-forwarder chains stay excluded).
 */
export const USDC_BRIDGE_MAINNET_CHAINS: readonly string[] = [
  'Arc',
  'Ethereum',
  'Base',
  'Arbitrum',
  'Optimism',
  'Polygon',
  'Avalanche',
  'HyperEVM',
  'Sei',
  'Sonic',
  'Unichain',
  'World_Chain',
  'Monad',
  'Ink',
  'Linea',
  'Plume',
  'XDC',
  'Codex',
  'Cronos',
  'Edge',
  'Plasma',
  'X_Layer',
]

export const USDC_EXCLUDED_MAINNET_CHAINS: Readonly<Record<string, string>> = {
  Solana:
    'CCTP supports Solana, but the Bridge tab is EVM-only (wallet balances, destination-delivery verification and address handling).',
  Injective:
    'Circle CCTP Forwarding Service is not enabled on Injective as an automatic bridge destination.',
  Morph:
    'Circle CCTP Forwarding Service is not enabled on Morph as an automatic bridge destination.',
  Pharos:
    'Circle CCTP Forwarding Service is not enabled on Pharos as an automatic bridge destination.',
}

/**
 * Mainnet EVM chains whose Circle App Kit definition carries `cctpx.serviceAddress`,
 * mapped to their CCTP domain.
 */
export const CCTPX_ELIGIBLE_MAINNET_CHAINS: Readonly<Record<string, number>> = {
  Ethereum: 0,
  Avalanche: 1,
  Optimism: 2,
  Arbitrum: 3,
  Base: 6,
  Polygon: 7,
  World_Chain: 14,
  HyperEVM: 19,
  Ink: 21,
  Arc: 26,
}

/** Mainnet CCTP-X eligible domains with live EURC deployments (measured on iris-api.circle.com). */
export const MAINNET_EURC_BRIDGE_DOMAINS: readonly number[] = [0, 1, 6, 14, 21, 26]

export interface NonUsdcTokenDeployments {
  /** bytes32 CCTP-X token id the registry lists on the testnet CCTS deployment. */
  tokenId: `0x${string}`
  decimals: number
  /** CCTP domains with a registry deployment (eligible or not, see the note). */
  domains: readonly number[]
}

/**
 * Measured registry deployments (sandbox host, 2027-01-01). EURC is also listed on
 * Cronos (32) and Plasma (33) Testnet, but the SDK does not mark those chains
 * CCTP-X eligible, so no route exists there.
 */
export const NON_USDC_TOKEN_DEPLOYMENTS: Readonly<
  Record<NonUsdcBridgeToken, NonUsdcTokenDeployments>
> = {
  EURC: {
    tokenId: '0x2587821a0ee7daa174b95436b5dab1731cfa1844775b010217d3c0dd02a4eecd',
    decimals: 6,
    domains: [0, 1, 2, 6, 14, 21, 26, 32, 33],
  },
  WETH: {
    tokenId: '0xaa3cf4df2d82ec4b91da19afe54d414f637d068fe9cd52ba5e0e7e0d94f9eac8',
    decimals: 18,
    domains: [0, 26],
  },
  cirBTC: {
    tokenId: '0x7c27b7b6485f3ea49b7d1a439e288d3c3116f533302afabb7e372dfc0770cc7d',
    decimals: 8,
    domains: [0, 26],
  },
}

/**
 * Live-measured Mainnet CCTP-X registry deployments (`https://iris-api.circle.com/v2/cctpx/tokens`
 * + bidirectional `AppKit.estimateBridge` probes):
 *   - EURC: Ethereum (0), Avalanche (1), Base (6), World_Chain (14), Ink (21), Arc (26)
 *     (Cronos & Plasma definitively rejected by Circle App Kit for EURC)
 *   - WETH & cirBTC: Ethereum (0) ↔ Arc (26)
 */
export const NON_USDC_MAINNET_TOKEN_DEPLOYMENTS: Readonly<
  Record<NonUsdcBridgeToken, NonUsdcTokenDeployments>
> = {
  EURC: {
    tokenId: '0x6ca9e29fa53becc29becaf4a90b9ca7a995ad4d2234880da13ca38c657fb241c',
    decimals: 6,
    domains: MAINNET_EURC_BRIDGE_DOMAINS,
  },
  WETH: {
    tokenId: '0x5c2cf12eccf48ab63313169ce192dc00af7c37a58bbc546ba4becf54df4962ea',
    decimals: 18,
    domains: [0, 26],
  },
  cirBTC: {
    tokenId: '0x3d26699fb5d40190fc3fa0dcbc1cd24e558355043c1997572ff9fd6efbb3fdca',
    decimals: 8,
    domains: [0, 26],
  },
}

export function getCctpxEligibleChainsForMode(
  mode: 'mainnet' | 'testnet'
): Readonly<Record<string, number>> {
  return mode === 'mainnet' ? CCTPX_ELIGIBLE_MAINNET_CHAINS : CCTPX_ELIGIBLE_CHAINS
}

export function getNonUsdcTokenDeploymentsForMode(
  mode: 'mainnet' | 'testnet'
): Readonly<Record<NonUsdcBridgeToken, NonUsdcTokenDeployments>> {
  return mode === 'mainnet' ? NON_USDC_MAINNET_TOKEN_DEPLOYMENTS : NON_USDC_TOKEN_DEPLOYMENTS
}

/**
 * Alias used by the Bridge tab: `ETH` is the auto-wrap source form of `WETH`, so
 * it must resolve to the same routes. USDC keeps its own native CCTPv2 behaviour.
 */
export function normalizeMatrixToken(token?: SupportedBridgeToken | string): string {
  const upper = (token ?? '').trim().toUpperCase()
  if (upper === 'ETH' || upper === 'WETH') return 'WETH'
  // Registry symbols are case-sensitive (`cirBTC`), so fold the aliases back to
  // the exact keys used above instead of returning the upper-cased form. `BTC`
  // means cirBTC here: Arc has no WBTC, and leaving it as `BTC` would make the
  // route check fall through to USDC.
  if (upper === 'CIRBTC' || upper === 'BTC') return 'cirBTC'
  return upper
}

function isNonUsdcToken(token: string): token is NonUsdcBridgeToken {
  return token === 'EURC' || token === 'WETH' || token === 'cirBTC'
}

/** Chain keys the token can reach from `fromChain` (empty when it is not eligible). */
export function getNonUsdcRoutePartners(token: string, fromChain: string): string[] {
  const normalized = normalizeMatrixToken(token)
  if (!isNonUsdcToken(normalized)) return []

  const testnetFromDomain = CCTPX_ELIGIBLE_CHAINS[fromChain]
  if (testnetFromDomain !== undefined) {
    const domains = NON_USDC_TOKEN_DEPLOYMENTS[normalized].domains
    if (!domains.includes(testnetFromDomain)) return []

    return Object.entries(CCTPX_ELIGIBLE_CHAINS)
      .filter(([chainKey, domain]) => chainKey !== fromChain && domains.includes(domain))
      .map(([chainKey]) => chainKey)
  }

  const mainnetFromDomain = CCTPX_ELIGIBLE_MAINNET_CHAINS[fromChain]
  if (mainnetFromDomain !== undefined) {
    const domains = NON_USDC_MAINNET_TOKEN_DEPLOYMENTS[normalized].domains
    if (!domains.includes(mainnetFromDomain)) return []

    return Object.entries(CCTPX_ELIGIBLE_MAINNET_CHAINS)
      .filter(([chainKey, domain]) => chainKey !== fromChain && domains.includes(domain))
      .map(([chainKey]) => chainKey)
  }

  return []
}

/**
 * Whether `token` can be bridged from `fromChain` to `toChain`.
 *
 * USDC rides standard CCTPv2 and is strictly isolated by environment (never mixes
 * testnet and mainnet); non-USDC tokens follow the two-gate registry + eligibility rule.
 * A bridge always needs two distinct chains, so `fromChain === toChain` is never
 * supported.
 */
export function isBridgeRouteSupported(token: string, fromChain: string, toChain: string): boolean {
  if (!fromChain || !toChain || fromChain === toChain) return false

  const normalized = normalizeMatrixToken(token)
  if (!isNonUsdcToken(normalized)) {
    const bothTestnet =
      USDC_BRIDGE_CHAINS.includes(fromChain) && USDC_BRIDGE_CHAINS.includes(toChain)
    const bothMainnet =
      USDC_BRIDGE_MAINNET_CHAINS.includes(fromChain) && USDC_BRIDGE_MAINNET_CHAINS.includes(toChain)
    return bothTestnet || bothMainnet
  }

  return getNonUsdcRoutePartners(normalized, fromChain).includes(toChain)
}

/**
 * Which on-chain mechanism a Circle-UCW direct bridge must use for `token`.
 *
 *   • `cctp-v2` — `TokenMessengerV2.depositForBurn(WithHook)`. Carries USDC.
 *   • `cctpx` — `crossChainTransfer` on the chain's CrossChainTokenService
 *     (`cctpx.serviceAddress`), which needs the token's bytes32 registry id, a
 *     per-token manager approval, an IRIS-signed fee quote and the fee as
 *     `msg.value`. Carries wETH and cirBTC.
 *
 * `null` means neither can carry it, so the token must not be offered on this
 * signer path at all. EURC is `null`: the Testnet `TokenMinterV2` has no burn
 * limit for it, so a simulated `depositForBurn` reverts with `Burn token not
 * supported` (2027-01-01), and on Mainnet Circle quotes that burn for USDC only.
 */
export type UcwBridgeMechanism = 'cctp-v2' | 'cctpx'

export function getUcwBridgeMechanism(token: string): UcwBridgeMechanism | null {
  // `ETH` in the Bridge tab means "wrap native ETH first", and wrapping needs an
  // EIP-1193 provider to sign `deposit()` — a Circle UCW wallet only signs
  // challenges, so the auto-wrap tier is never available on that signer path.
  if ((token ?? '').trim().toUpperCase() === 'ETH') return null
  const normalized = normalizeMatrixToken(token)
  if (normalized === 'USDC') return 'cctp-v2'
  if (normalized === 'WETH' || normalized === 'cirBTC') return 'cctpx'
  return null
}

/** The pair rule for a Circle-UCW direct bridge: the route exists and the wallet has a mechanism for the token. */
export function isUcwBridgeRouteSupported(
  token: string,
  fromChain: string,
  toChain: string
): boolean {
  return getUcwBridgeMechanism(token) !== null && isBridgeRouteSupported(token, fromChain, toChain)
}

/** Whether the Circle-UCW direct bridge path can carry `token` at all. */
export function canUcwDirectBridgeToken(token: string): boolean {
  return getUcwBridgeMechanism(token) !== null
}

/**
 * Why no bridge is offered for `token` involving `chainKey`, or `null` when the
 * chain is fine. Only app-level exclusions are reported here: a chain that is
 * merely unsupported for one token is described by the pair, not by the chain.
 */
export function getBridgeRouteExclusionReason(chainKey: string): string | null {
  return USDC_EXCLUDED_CHAINS[chainKey] ?? USDC_EXCLUDED_MAINNET_CHAINS[chainKey] ?? null
}

/** Non-USDC answer without the USDC/distinct-chain shortcuts (tests pin this). */
export function isNonUsdcRouteSupported(token: string, fromChain: string, toChain: string): boolean {
  return getNonUsdcRoutePartners(token, fromChain).includes(toChain)
}

/**
 * Narrows a token list to the tokens that can actually leave `sourceChain`
 * somewhere inside `universe` — e.g. WETH disappears when the source is a chain
 * where the registry has no wETH deployment.
 */
export function filterBridgeableTokens(
  tokens: readonly string[],
  sourceChain: string,
  universe: readonly string[]
): string[] {
  return tokens.filter((token) =>
    universe.some((candidate) => isBridgeRouteSupported(token, sourceChain, candidate))
  )
}

/** Destination chains reachable from `sourceChain` with `token`. */
export function filterReachableDestinations(
  token: string,
  sourceChain: string,
  candidates: readonly string[]
): string[] {
  return candidates.filter((candidate) => isBridgeRouteSupported(token, sourceChain, candidate))
}

/** Source chains that can reach `destChain` with `token`. */
export function filterReachableSources(
  token: string,
  destChain: string,
  candidates: readonly string[]
): string[] {
  return candidates.filter((candidate) => isBridgeRouteSupported(token, candidate, destChain))
}

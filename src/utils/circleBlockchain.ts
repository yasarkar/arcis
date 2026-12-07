// src/utils/circleBlockchain.ts
//
// Single source of truth for Circle UCW TokenBlockchain identifiers.
// Shared by the Send flow (normalizeCircleBlockchain) and the Bridge/Gateway
// flows (mapChainKeyToCircleBlockchain).

import { ALL_NETWORKS } from '../config/networks/networkRegistry.js'

/**
 * Explicit chainKey → Circle TokenBlockchain map derived from Master Network
 * Registry (`adapters.circleWallets` + `circleBlockchain`). Unknown chains MUST
 * fail closed: guessing a substitute chain risks signing on the wrong network.
 */
export const CIRCLE_UCW_BLOCKCHAIN_MAP: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(ALL_NETWORKS)
      .filter(([, net]) => Boolean(net.adapters?.circleWallets && net.circleBlockchain))
      .map(([key, net]) => [key, net.circleBlockchain!])
  ),
  // Legacy alias & mainnet identifiers not yet in MAINNET_NETWORKS
  Polygon_Amoy: ALL_NETWORKS.Polygon_Amoy_Testnet?.circleBlockchain || 'MATIC-AMOY',
  Unichain: 'UNI',
  Monad: 'MONAD',
}

/** Whether Circle UCW can execute transfers on the given app chain. */
export function isCircleUcwChain(chainStr?: string): boolean {
  return !!chainStr && Object.prototype.hasOwnProperty.call(CIRCLE_UCW_BLOCKCHAIN_MAP, chainStr)
}

/** Helper to map app chain names to Circle UCW TokenBlockchain enum */
export function normalizeCircleBlockchain(chainStr?: string): string {
  if (!chainStr) return 'ARC-TESTNET'
  const trimmed = chainStr.trim()
  const exact = CIRCLE_UCW_BLOCKCHAIN_MAP[trimmed]
  if (exact) return exact
  // Canonicalize separators so both display-style keys ("Arc Testnet",
  // "base sepolia") and already-normalized identifiers ("ETH", "ETH-SEPOLIA")
  // resolve — but only ever to an explicitly whitelisted chain.
  const canonical = trimmed.replace(/[\s-]+/g, '_').toLowerCase()
  for (const value of new Set(Object.values(CIRCLE_UCW_BLOCKCHAIN_MAP))) {
    if (value.replace(/[\s-]+/g, '_').toLowerCase() === canonical) return value
  }
  for (const [key, value] of Object.entries(CIRCLE_UCW_BLOCKCHAIN_MAP)) {
    if (key.toLowerCase() === canonical) return value
  }
  throw new Error(
    `Circle UCW transfers are not supported on "${chainStr}". Select a supported network and try again.`
  )
}

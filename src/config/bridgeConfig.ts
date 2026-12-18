// src/config/bridgeConfig.ts
// Arcis Protocol Bridge Configuration Facade (100% English)
// Chains backed by src/config/chainMeta.ts, fees backed by src/config/fees.ts.

import {
  CHAIN_META,
  CHAIN_DEFS,
  getChainIconId,
  getChainDisplayName,
  resolveCanonicalChainKey,
  isSolanaChain,
  getNetworksByCapability,
  type ChainMetaItem,
} from './chainMeta'
import { APP_ENV, getNetworkByChainId, type NetworkMode } from './networks/networkRegistry'
import { getGatewaySupportedChainsForMode } from './gatewayConfig'
import { USDC_EXCLUDED_CHAINS, USDC_EXCLUDED_MAINNET_CHAINS } from './bridgeRouteMatrix'

export {
  CHAIN_META,
  CHAIN_DEFS,
  getChainIconId,
  getChainDisplayName,
  resolveCanonicalChainKey,
  type ChainMetaItem,
}

export const BRIDGE_CHAIN_META = CHAIN_META
export const BRIDGE_CHAIN_DEFS = CHAIN_DEFS

/**
 * EVM chains offered by the Bridge tab's Direct CCTP route selectors for a given mode.
 */
export function getBridgeSelectableChainsForMode(mode: NetworkMode = APP_ENV): string[] {
  const excluded = mode === 'mainnet' ? USDC_EXCLUDED_MAINNET_CHAINS : USDC_EXCLUDED_CHAINS
  return getNetworksByCapability('bridge', mode === 'testnet')
    .map((net) => net.key)
    .filter((chainKey) => !isSolanaChain(chainKey) && !excluded[chainKey])
}

/**
 * EVM chains offered by the Bridge tab's Gateway (Unified Balance) mode for a given mode.
 */
export function getBridgeGatewaySelectableChainsForMode(mode: NetworkMode = APP_ENV): string[] {
  return getGatewaySupportedChainsForMode(mode).filter((chainKey) => !isSolanaChain(chainKey))
}

export const BRIDGE_SELECTABLE_CHAINS: string[] = getBridgeSelectableChainsForMode(APP_ENV)

export const BRIDGE_GATEWAY_SELECTABLE_CHAINS: string[] = getBridgeGatewaySelectableChainsForMode(APP_ENV)

/**
 * Whether the Bridge tab can serve `chainKey` at all in the active (or specified) environment.
 */
export function isBridgeSelectableChain(chainKey?: string | null, mode?: NetworkMode): boolean {
  const list = mode ? getBridgeSelectableChainsForMode(mode) : BRIDGE_SELECTABLE_CHAINS
  return Boolean(chainKey) && list.includes(chainKey as string)
}

/**
 * Resolves the initial Bridge source chain: explicit prefill always wins,
 * otherwise an EVM wallet connected to a selectable bridge chain seeds the
 * source selector so users can bridge directly from their active network.
 */
export function resolveInitialBridgeSourceChain(opts: {
  initialSelectableChain: string
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  currentChainId?: number
  networkMode: NetworkMode
  walletSourceUniverse: string[]
  fallbackChainKey: string
}): string {
  const {
    initialSelectableChain,
    authSource,
    currentChainId,
    networkMode,
    walletSourceUniverse,
    fallbackChainKey,
  } = opts
  if (initialSelectableChain) return initialSelectableChain
  if (authSource === 'evm' && currentChainId) {
    const netKey = getNetworkByChainId(currentChainId)?.key
    if (netKey) {
      const canonical = resolveCanonicalChainKey(netKey)
      if (isBridgeSelectableChain(canonical, networkMode) && walletSourceUniverse.includes(canonical)) {
        return canonical
      }
    }
  }
  return fallbackChainKey
}

export const getBridgeChainIconId = getChainIconId
export const getBridgeChainDisplayName = getChainDisplayName
export const resolveBridgeChainKey = resolveCanonicalChainKey

// Re-export centralized bridge fee configuration
export {
  type BridgeCustomFeeConfig,
  BRIDGE_CUSTOM_FEE_CONFIG,
  getBridgeCustomFeeConfig,
  getBridgeProtocolFee,
  getBridgeProtocolFeeBps,
  getBridgeProtocolFeePercent,
  calculateBridgeProtocolFeeAmount,
} from './fees'
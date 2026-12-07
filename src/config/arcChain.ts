// src/config/arcChain.ts
// Arc L1 Chain Configuration Facade (100% English)
// Backed by the Master Network Registry (src/config/networks/networkRegistry.ts)
// Single Source of Truth for Arc Testnet & Mainnet definitions.

import {
  APP_ENV,
  IS_TESTNET,
  arcTestnet,
  arcMainnet,
  TESTNET_NETWORKS,
  MAINNET_NETWORKS,
  CIRCLE_ENDPOINTS,
} from './networks/networkRegistry.js'

export { APP_ENV, IS_TESTNET, arcTestnet, arcMainnet }

/** Active Arc chain definition according to environment */
export const arcActiveChain = IS_TESTNET ? arcTestnet : arcMainnet
const activeArcNetwork = IS_TESTNET ? TESTNET_NETWORKS.Arc_Testnet : MAINNET_NETWORKS.Arc

/** Token addresses for Arc Testnet */
export const ARC_TESTNET_TOKENS = {
  USDC: TESTNET_NETWORKS.Arc_Testnet.tokens.USDC as `0x${string}`,
  EURC: TESTNET_NETWORKS.Arc_Testnet.tokens.EURC as `0x${string}`,
  cirBTC: TESTNET_NETWORKS.Arc_Testnet.tokens.cirBTC as `0x${string}`,
  WETH: TESTNET_NETWORKS.Arc_Testnet.tokens.WETH as `0x${string}`,
} as const

/** Token addresses for Arc Mainnet */
export const ARC_MAINNET_TOKENS = {
  USDC: (MAINNET_NETWORKS.Arc?.tokens.USDC) as `0x${string}`,
  EURC: (MAINNET_NETWORKS.Arc?.tokens.EURC) as `0x${string}`,
  cirBTC: (MAINNET_NETWORKS.Arc?.tokens.cirBTC) as `0x${string}`,
  WETH: (MAINNET_NETWORKS.Arc?.tokens.WETH) as `0x${string}`,
} as const

/** Active token addresses according to environment */
export const ARC_TOKENS = IS_TESTNET ? ARC_TESTNET_TOKENS : ARC_MAINNET_TOKENS

/** Arc network metadata for UI and telemetry */
export const ARC_METADATA = {
  cctpDomain: activeArcNetwork?.cctpDomain ?? 26,
  faucetUrl: CIRCLE_ENDPOINTS.faucet.webUrl,
  rpcHttpUrl: activeArcNetwork?.rpcUrls.primary || arcActiveChain.rpcUrls.default.http[0],
  rpcWsUrl: activeArcNetwork?.rpcUrls.ws || arcActiveChain.rpcUrls.default.webSocket?.[0] || '',
  explorerUrl: activeArcNetwork?.blockExplorers.url || arcActiveChain.blockExplorers?.default.url || '',
  isTestnet: IS_TESTNET,
}

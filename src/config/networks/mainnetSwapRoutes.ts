import { MAINNET_NETWORKS } from './mainnetNetworks.js'

// LI.FI /v1/chains publishes the Diamond deployment for each network.
const LIFI_DIAMOND = '0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae'
const LIFI_DIAMOND_V2 = '0x864b314d4c5a0399368609581d3e8933a63b9232'
const LIFI_ARC_DIAMOND = '0xa4072583658fae592a3506a42431cb6316a8d40b'

const sameChainDeployments = {
  Arc: LIFI_ARC_DIAMOND,
  Base: LIFI_DIAMOND,
  Ethereum: LIFI_DIAMOND,
  Arbitrum: LIFI_DIAMOND,
  Optimism: LIFI_DIAMOND,
  Polygon: LIFI_DIAMOND,
  Avalanche: LIFI_DIAMOND,
  Sonic: LIFI_DIAMOND,
  Unichain: LIFI_DIAMOND_V2,
  World_Chain: LIFI_DIAMOND,
  Linea: '0xde1e598b81620773454588b85d6b5d4eec32573e',
  Ink: LIFI_DIAMOND_V2,
  Sei: LIFI_DIAMOND,
  Cronos: LIFI_DIAMOND,
} as const

export type MainnetSwapChainKey = keyof typeof sameChainDeployments
export const MAINNET_SWAP_CHAIN_KEYS = (Object.keys(sameChainDeployments) as MainnetSwapChainKey[])
  .filter((chain) => MAINNET_NETWORKS[chain]?.capabilities.swap)

export const LIFI_ARC_BASE_ROUTERS = {
  Arc: LIFI_ARC_DIAMOND,
  Base: LIFI_DIAMOND,
} as const

export const LIFI_SAME_CHAIN_ROUTERS = new Map(MAINNET_SWAP_CHAIN_KEYS.map((chain) => [
  MAINNET_NETWORKS[chain].chainId, sameChainDeployments[chain],
]))

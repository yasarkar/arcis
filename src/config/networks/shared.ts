// src/config/networks/shared.ts
// Shared environment flags, Circle protocol endpoints, deterministic CREATE2 contracts,
// and common chain constants used by both Testnet and Mainnet registries.

export type NetworkMode = 'testnet' | 'mainnet'

const envSetting = (
  (typeof process !== 'undefined' && process.env && (process.env.VITE_APP_ENV || process.env.VITE_NETWORK || process.env.APP_ENV)) ||
  (typeof import.meta !== 'undefined' && import.meta.env && (import.meta.env.VITE_APP_ENV || import.meta.env.VITE_NETWORK)) ||
  'testnet'
).toLowerCase()

export const APP_ENV: NetworkMode = envSetting === 'mainnet' ? 'mainnet' : 'testnet'
export const IS_TESTNET = APP_ENV === 'testnet'
export const ACTIVE_ARC_KEY = IS_TESTNET ? 'Arc_Testnet' : 'Arc'

// Environment-based RPC overrides for Arc (strictly isolated between Testnet and Mainnet)
export const customArcRpc = (
  (typeof process !== 'undefined' && process.env && process.env.VITE_ARC_TESTNET_RPC_URL) ||
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_ARC_TESTNET_RPC_URL) ||
  ''
).trim()

function parseRpcUrlList(...rawValues: Array<string | undefined>): string[] {
  const seen = new Set<string>()
  const urls: string[] = []
  for (const raw of rawValues) {
    if (!raw) continue
    for (const entry of raw.split(',')) {
      const url = entry.trim()
      if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) continue
      seen.add(url)
      urls.push(url)
    }
  }
  return urls
}

const rawArcMainnetRpc = (
  (typeof process !== 'undefined' && process.env && process.env.VITE_ARC_MAINNET_RPC_URL) ||
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_ARC_MAINNET_RPC_URL) ||
  ''
).trim()

const rawArcMainnetFallbackRpcs = (
  (typeof process !== 'undefined' && process.env && process.env.VITE_ARC_MAINNET_RPC_FALLBACK_URLS) ||
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_ARC_MAINNET_RPC_FALLBACK_URLS) ||
  ''
).trim()

export const customArcMainnetRpcs: readonly string[] = parseRpcUrlList(
  rawArcMainnetRpc,
  rawArcMainnetFallbackRpcs
)

export const customArcMainnetRpc = customArcMainnetRpcs[0] ?? ''

const rawSolanaMainnetRpc = (
  (typeof process !== 'undefined' && process.env && process.env.VITE_SOLANA_MAINNET_RPC_URL) ||
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_SOLANA_MAINNET_RPC_URL) ||
  ''
).trim()

const rawSolanaMainnetFallbackRpcs = (
  (typeof process !== 'undefined' && process.env && process.env.VITE_SOLANA_MAINNET_RPC_FALLBACK_URLS) ||
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_SOLANA_MAINNET_RPC_FALLBACK_URLS) ||
  ''
).trim()

export const customSolanaMainnetRpcs: readonly string[] = parseRpcUrlList(
  rawSolanaMainnetRpc,
  rawSolanaMainnetFallbackRpcs
)

export const customSolanaMainnetRpc = customSolanaMainnetRpcs[0] ?? ''

export const CIRCLE_ENDPOINTS = {
  iris: {
    testnet: 'https://iris-api-sandbox.circle.com',
    mainnet: 'https://iris-api.circle.com',
  },
  gateway: {
    testnet: 'https://gateway-api-testnet.circle.com',
    mainnet: 'https://gateway-api.circle.com',
  },
  faucet: {
    dripsApi: 'https://api.circle.com/v1/faucet/drips',
    webUrl: 'https://faucet.circle.com',
  },
} as const

export const ACTIVE_CIRCLE_IRIS_URL: string = IS_TESTNET
  ? CIRCLE_ENDPOINTS.iris.testnet
  : CIRCLE_ENDPOINTS.iris.mainnet

/** Circle CCTP V2 deterministic CREATE2 contract addresses across EVM chains */
export const CCTP_CONTRACTS = {
  testnet: {
    tokenMessenger: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA' as `0x${string}`,
    messageTransmitter: '0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275' as `0x${string}`,
  },
  mainnet: {
    tokenMessenger: '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d' as `0x${string}`,
    messageTransmitter: '0x81D40F21F12A8F0E3252Bccb954D722d4c464B64' as `0x${string}`,
  },
} as const

/** Circle Gateway deterministic CREATE2 contract addresses across EVM chains */
export const GATEWAY_CONTRACTS = {
  testnet: {
    gatewayWallet: '0x0077777d7EBA4688BDeF3E311b846F25870A19B9' as `0x${string}`,
    gatewayMinter: '0x0022222ABE238Cc2C7Bb1f21003F0a260052475B' as `0x${string}`,
  },
  mainnet: {
    gatewayWallet: '0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE' as `0x${string}`,
    gatewayMinter: '0x2222222d7164433c4C09B0b0D809a9b52C04C205' as `0x${string}`,
  },
} as const

/** Legacy token deployments kept out of active send/bridge dropdowns */
export const LEGACY_TOKEN_ADDRESSES = {
  sepoliaWeth: '0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9' as `0x${string}`,
} as const

/** Canonical testnet chains supported by Circle's Faucet Drips API */
export const CIRCLE_FAUCET_CHAIN_KEYS = [
  'Arc_Testnet',
  'Base_Sepolia',
  'Ethereum_Sepolia',
  'Arbitrum_Sepolia',
  'Optimism_Sepolia',
  'Polygon_Amoy_Testnet',
  'Avalanche_Fuji',
  'Unichain_Sepolia',
  'Solana_Devnet',
] as const

/** Injective Cosmos/Tendermint layer config for Keplr (distinct from Injective EVM JSON-RPC) */
export const INJECTIVE_COSMOS_CONFIG = {
  testnet: {
    chainId: 'injective-888',
    rpc: 'https://testnet.sentry.tm.injective.network:443',
    rest: 'https://testnet.sentry.lcd.injective.network:443',
    usdcDenom: 'peggy0x87aB3B4C8661e07D6372361211B96ed4Dc36B1B5',
  },
  mainnet: {
    chainId: 'injective-1',
    rpc: 'https://sentry.tm.injective.network:443',
    rest: 'https://sentry.lcd.injective.network:443',
  },
} as const

/** Standard Multicall3 deployment across EVM chains */
export const MULTICALL3_CONTRACTS = {
  multicall3: {
    address: '0xca11bde05977b3631167028862be2a173976ca11' as `0x${string}`,
    blockCreated: 0,
  },
} as const

// src/config/gatewayConfig.ts
// Circle Gateway Configuration (100% English)
// Master contract addresses, domain IDs, and API endpoints.
// Backed dynamically by src/config/networks/networkRegistry.ts.

import {
  APP_ENV,
  IS_TESTNET,
  TESTNET_NETWORKS,
  MAINNET_NETWORKS,
  ACTIVE_NETWORKS,
  CIRCLE_ENDPOINTS,
  GATEWAY_CONTRACTS as REGISTRY_GATEWAY_CONTRACTS,
  getNetworksByCapability,
  getNetworksForMode,
  type NetworkConfig,
  type NetworkMode,
} from './networks/networkRegistry.js'

// ── Gateway REST API ─────────────────────────────────────────────────────────
export const GATEWAY_API = {
  testnet: `${CIRCLE_ENDPOINTS.gateway.testnet}/v1`,
  mainnet: `${CIRCLE_ENDPOINTS.gateway.mainnet}/v1`,
} as const

export const ACTIVE_GATEWAY_API = IS_TESTNET ? GATEWAY_API.testnet : GATEWAY_API.mainnet

// ── Gateway Contract Addresses (Testnet & Mainnet) ──────────────────────────
export const GATEWAY_CONTRACTS = REGISTRY_GATEWAY_CONTRACTS

export const ACTIVE_GATEWAY_CONTRACTS = IS_TESTNET ? GATEWAY_CONTRACTS.testnet : GATEWAY_CONTRACTS.mainnet

// ── Gateway Domain IDs (Derived dynamically from Master Network Registry) ────
export const GATEWAY_DOMAINS_TESTNET: Record<string, number> = Object.fromEntries(
  Object.entries(TESTNET_NETWORKS)
    .filter(([_, net]) => Boolean(net.capabilities?.unifiedBalance ?? net.capabilities?.gateway) && net.cctpDomain !== undefined)
    .map(([key, net]) => [key, net.cctpDomain!])
)

export const GATEWAY_DOMAINS_MAINNET: Record<string, number> = Object.fromEntries(
  Object.entries(MAINNET_NETWORKS)
    .filter(([_, net]) => Boolean(net.capabilities?.unifiedBalance ?? net.capabilities?.gateway) && net.cctpDomain !== undefined)
    .map(([key, net]) => [key, net.cctpDomain!])
)

export const GATEWAY_DOMAINS = IS_TESTNET ? GATEWAY_DOMAINS_TESTNET : GATEWAY_DOMAINS_MAINNET

/**
 * Returns all NetworkConfig records supporting Circle Gateway (Unified Balance).
 * Single source of truth from Master Network Registry.
 */
export function getGatewaySupportedNetworks(mode?: NetworkMode): NetworkConfig[] {
  const isTest = mode ? mode === 'testnet' : IS_TESTNET
  return getNetworksByCapability('unifiedBalance', isTest)
}

export function getGatewayApiUrl(mode: NetworkMode = APP_ENV): string {
  return mode === 'mainnet' ? GATEWAY_API.mainnet : GATEWAY_API.testnet
}

export function getGatewayContractsForMode(mode: NetworkMode = APP_ENV) {
  return mode === 'mainnet' ? GATEWAY_CONTRACTS.mainnet : GATEWAY_CONTRACTS.testnet
}

export function getGatewayDomainsForMode(mode: NetworkMode = APP_ENV): Record<string, number> {
  return mode === 'mainnet' ? GATEWAY_DOMAINS_MAINNET : GATEWAY_DOMAINS_TESTNET
}

export function getDomainToChainForMode(mode: NetworkMode = APP_ENV): Record<number, string> {
  return Object.entries(getGatewayDomainsForMode(mode)).reduce(
    (acc, [chainKey, domainId]) => {
      acc[domainId] = chainKey
      return acc
    },
    {} as Record<number, string>
  )
}

export function getUsdcAddressesForMode(mode: NetworkMode = APP_ENV): Record<string, `0x${string}`> {
  return mode === 'mainnet' ? USDC_ADDRESSES_MAINNET : USDC_ADDRESSES_TESTNET
}

export function getGatewayChainNamesForMode(mode: NetworkMode = APP_ENV): Record<string, string> {
  return Object.fromEntries(
    Object.entries(getNetworksForMode(mode)).map(([key, net]) => [key, net.name])
  )
}

export function getGatewaySupportedChainsForMode(mode: NetworkMode = APP_ENV): string[] {
  return Object.keys(getGatewayDomainsForMode(mode))
}

export interface GatewayNetworkFeature {
  chainKey: string
  name: string
  shortName: string
  domainId: number
  cctpDomain: number
  isSolana: boolean
  canDeposit: boolean
  iconId: string
  token: string
  settlementSpeed: string
  feeTier: string
  explorerUrl?: string
}

/**
 * Returns structured feature descriptors for each network supporting Unified Balance.
 */
export function getGatewayNetworkFeatures(): GatewayNetworkFeature[] {
  const networks = getGatewaySupportedNetworks()
  return networks.map((net) => ({
    chainKey: net.key,
    name: net.name,
    shortName: net.shortName || net.name,
    domainId: net.cctpDomain ?? 0,
    cctpDomain: net.cctpDomain ?? 0,
    isSolana: Boolean(net.ui?.isSolana || net.adapters?.solana),
    canDeposit: !net.ui?.isSolana && Boolean(net.tokens?.USDC),
    iconId: net.ui?.iconId || 'ethereum',
    token: 'USDC',
    settlementSpeed: '< 1s Instant',
    feeTier: '0% Platform Fee',
    explorerUrl: net.blockExplorers?.url,
  }))
}


export const DOMAIN_TO_CHAIN: Record<number, string> = Object.entries(GATEWAY_DOMAINS).reduce(
  (acc, [chainKey, domainId]) => {
    acc[domainId] = chainKey
    return acc
  },
  {} as Record<number, string>
)

// ── USDC Contract Addresses (Derived dynamically from Master Network Registry)
export const USDC_ADDRESSES_TESTNET: Record<string, `0x${string}`> = Object.fromEntries(
  Object.entries(TESTNET_NETWORKS)
    .filter(([_, net]) => net.tokens.USDC && !net.ui.isSolana)
    .map(([key, net]) => [key, net.tokens.USDC as `0x${string}`])
)

export const USDC_ADDRESSES_MAINNET: Record<string, `0x${string}`> = Object.fromEntries(
  Object.entries(MAINNET_NETWORKS)
    .filter(([_, net]) => net.tokens.USDC && !net.ui.isSolana)
    .map(([key, net]) => [key, net.tokens.USDC as `0x${string}`])
)

export const USDC_ADDRESSES = IS_TESTNET ? USDC_ADDRESSES_TESTNET : USDC_ADDRESSES_MAINNET

// ── EURC Contract Addresses (Derived dynamically from Master Network Registry)
export const EURC_ADDRESSES_TESTNET: Record<string, `0x${string}`> = Object.fromEntries(
  Object.entries(TESTNET_NETWORKS)
    .filter(([_, net]) => net.tokens.EURC && !net.ui.isSolana)
    .map(([key, net]) => [key, net.tokens.EURC as `0x${string}`])
)

export const EURC_ADDRESSES_MAINNET: Record<string, `0x${string}`> = Object.fromEntries(
  Object.entries(MAINNET_NETWORKS)
    .filter(([_, net]) => net.tokens.EURC && !net.ui.isSolana)
    .map(([key, net]) => [key, net.tokens.EURC as `0x${string}`])
)

export const EURC_ADDRESSES = IS_TESTNET ? EURC_ADDRESSES_TESTNET : EURC_ADDRESSES_MAINNET

// ── cirBTC Contract Addresses ────────────────────────────────────────────────
export const CIRBTC_ADDRESSES: Record<string, `0x${string}`> = Object.fromEntries(
  Object.entries(ACTIVE_NETWORKS)
    .filter(([_, net]) => net.tokens.cirBTC)
    .map(([key, net]) => [key, net.tokens.cirBTC as `0x${string}`])
)

// ── WETH Contract Addresses ──────────────────────────────────────────────────
export const WETH_ADDRESSES: Record<string, `0x${string}`> = Object.fromEntries(
  Object.entries(ACTIVE_NETWORKS)
    .filter(([_, net]) => net.tokens.WETH)
    .map(([key, net]) => [key, net.tokens.WETH as `0x${string}`])
)


// ── Chain Display Names ──────────────────────────────────────────────────────
export const GATEWAY_CHAIN_NAMES: Record<string, string> = Object.fromEntries(
  Object.entries(ACTIVE_NETWORKS).map(([key, net]) => [key, net.name])
)

// ── Supported Gateway Chains ─────────────────────────────────────────────────
export const GATEWAY_SUPPORTED_CHAINS = Object.keys(GATEWAY_DOMAINS)

// NOTE on Gateway fees: Circle charges its own Gateway cost (0.005% transfer fee
// plus a per-chain source gas fee, and the forwarding fee when it submits the
// destination mint) from the unified Gateway balance at burn time, never out of
// the minted principal — a live `gatewayMint` receipt holds exactly one USDC mint
// (the full amount, to the recipient) and no fee movement.
// Circle and Arc provide that route end to end, Arcis charges no platform fee on
// it, and the Bridge UI therefore quotes and shows no Gateway fee at all.
// Reference: https://developers.circle.com/gateway/references/fees

// ── EIP-712 Typed Data for Burn Intents ─────────────────────────────────────
export const GATEWAY_EIP712_DOMAIN = {
  name: 'GatewayWallet',
  version: '1',
} as const

export const GATEWAY_EIP712_TYPES = {
  EIP712Domain: [
    { name: 'name', type: 'string' },
    { name: 'version', type: 'string' },
  ],
  BurnIntent: [
    { name: 'maxBlockHeight', type: 'uint256' },
    { name: 'maxFee', type: 'uint256' },
    { name: 'spec', type: 'TransferSpec' },
  ],
  TransferSpec: [
    { name: 'version', type: 'uint32' },
    { name: 'sourceDomain', type: 'uint32' },
    { name: 'destinationDomain', type: 'uint32' },
    { name: 'sourceContract', type: 'bytes32' },
    { name: 'destinationContract', type: 'bytes32' },
    { name: 'sourceToken', type: 'bytes32' },
    { name: 'destinationToken', type: 'bytes32' },
    { name: 'sourceDepositor', type: 'bytes32' },
    { name: 'destinationRecipient', type: 'bytes32' },
    { name: 'sourceSigner', type: 'bytes32' },
    { name: 'destinationCaller', type: 'bytes32' },
    { name: 'value', type: 'uint256' },
    { name: 'salt', type: 'bytes32' },
    { name: 'hookData', type: 'bytes' },
  ],
} as const

// ── ABIs ─────────────────────────────────────────────────────────────────────
export const GATEWAY_WALLET_ABI = [
  {
    name: 'deposit',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'token', type: 'address' },
      { name: 'value', type: 'uint256' },
    ],
    outputs: [],
  },
] as const

export const GATEWAY_MINTER_ABI = [
  {
    name: 'gatewayMint',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'attestation', type: 'bytes' },
      { name: 'signature', type: 'bytes' },
    ],
    outputs: [],
  },
] as const

// ── Gas Limits ───────────────────────────────────────────────────────────────
export const GATEWAY_GAS_LIMITS = {
  approve: 65_000n,
  deposit: 120_000n,
  mint: 150_000n,
} as const

export const GATEWAY_MAX_FEE = 10_000_000n // 10 USDC max fee
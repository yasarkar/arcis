// Centralized Arcis Protocol Fee, Treasury, and Speed Tiers Architecture (100% English)
// Single source of truth for:
// - Multi-Chain Treasury Addresses (EVM, Solana, Injective)
// - Transaction Speed & Priority Tiers (Standard / Fast / Turbo)
// - Arc L1 Native USDC Gas Calculations & Dynamic Options
// - Module Protocol Fee Rates (Send, Swap, Bridge) & Circle AppKit Revenue Sharing
import { parseGwei } from 'viem'
import { APP_ENV, ACTIVE_ARC_KEY, getExplorerAddressUrl, type NetworkMode } from './networks/networkRegistry.js'

// ─────────────────────────────────────────────────────────────
// 0. ENVIRONMENT ACCESS
// `import.meta.env` is inlined by Vite in the browser bundle, but the API server loads these
// same modules through tsx (`npm run start`), where it is undefined. Read process.env first and
// guard the Vite access with static property reads so Vite inlines both testnet and mainnet keys.
// ─────────────────────────────────────────────────────────────
const VITE_FEE_ENV: Record<NetworkMode, Record<string, string | undefined>> = {
  testnet: {
    EVM_TREASURY_ADDRESS: import.meta.env?.VITE_TESTNET_EVM_TREASURY_ADDRESS,
    SOLANA_TREASURY_ADDRESS: import.meta.env?.VITE_TESTNET_SOLANA_TREASURY_ADDRESS,
    INJECTIVE_TREASURY_ADDRESS: import.meta.env?.VITE_TESTNET_INJECTIVE_TREASURY_ADDRESS,
    BRIDGE_FEE_ENABLED: import.meta.env?.VITE_TESTNET_BRIDGE_FEE_ENABLED,
    BRIDGE_FEE_BPS: import.meta.env?.VITE_TESTNET_BRIDGE_FEE_BPS,
    BRIDGE_FEE_MIN_USDC: import.meta.env?.VITE_TESTNET_BRIDGE_FEE_MIN_USDC,
    BRIDGE_FEE_MAX_USDC: import.meta.env?.VITE_TESTNET_BRIDGE_FEE_MAX_USDC,
    BRIDGE_FEE_RECIPIENT: import.meta.env?.VITE_TESTNET_BRIDGE_FEE_RECIPIENT,
    SWAP_FEE_ENABLED: import.meta.env?.VITE_TESTNET_SWAP_FEE_ENABLED,
    SWAP_FEE_BPS: import.meta.env?.VITE_TESTNET_SWAP_FEE_BPS,
    SWAP_FEE_RECIPIENT: import.meta.env?.VITE_TESTNET_SWAP_FEE_RECIPIENT,
  },
  mainnet: {
    EVM_TREASURY_ADDRESS: import.meta.env?.VITE_MAINNET_EVM_TREASURY_ADDRESS,
    SOLANA_TREASURY_ADDRESS: import.meta.env?.VITE_MAINNET_SOLANA_TREASURY_ADDRESS,
    INJECTIVE_TREASURY_ADDRESS: import.meta.env?.VITE_MAINNET_INJECTIVE_TREASURY_ADDRESS,
    BRIDGE_FEE_ENABLED: import.meta.env?.VITE_MAINNET_BRIDGE_FEE_ENABLED,
    BRIDGE_FEE_BPS: import.meta.env?.VITE_MAINNET_BRIDGE_FEE_BPS,
    BRIDGE_FEE_MIN_USDC: import.meta.env?.VITE_MAINNET_BRIDGE_FEE_MIN_USDC,
    BRIDGE_FEE_MAX_USDC: import.meta.env?.VITE_MAINNET_BRIDGE_FEE_MAX_USDC,
    BRIDGE_FEE_RECIPIENT: import.meta.env?.VITE_MAINNET_BRIDGE_FEE_RECIPIENT,
    SWAP_FEE_ENABLED: import.meta.env?.VITE_MAINNET_SWAP_FEE_ENABLED,
    SWAP_FEE_BPS: import.meta.env?.VITE_MAINNET_SWAP_FEE_BPS,
    SWAP_FEE_RECIPIENT: import.meta.env?.VITE_MAINNET_SWAP_FEE_RECIPIENT,
  },
}

function feeEnv(setting: string, mode: NetworkMode = APP_ENV): string | undefined {
  const key = `VITE_${mode.toUpperCase()}_${setting}`
  return (typeof process !== 'undefined' ? process.env?.[key] : undefined) ?? VITE_FEE_ENV[mode]?.[setting]
}

// ─────────────────────────────────────────────────────────────
// 1. MULTI-CHAIN TREASURY ADDRESSES & RESOLUTION
// ─────────────────────────────────────────────────────────────

// Circle AppKit rule: custom fee recipient MUST be on the source blockchain where the fee is debited.
export function getTreasuryAddressesForMode(mode: NetworkMode = APP_ENV) {
  return {
    evm: (feeEnv('EVM_TREASURY_ADDRESS', mode) as `0x${string}`),
    solana: (feeEnv('SOLANA_TREASURY_ADDRESS', mode) as string),
    injective: (feeEnv('INJECTIVE_TREASURY_ADDRESS', mode) as string),
  } as const
}

export const TREASURY_ADDRESSES = getTreasuryAddressesForMode(APP_ENV)

// Backwards-compatible default (EVM)
export const TREASURY_ADDRESS = TREASURY_ADDRESSES.evm

export const TREASURY_EXPLORER_URL = getExplorerAddressUrl(ACTIVE_ARC_KEY, TREASURY_ADDRESS || '')

/**
 * Resolves the appropriate treasury recipient address based on the source blockchain and runtime mode.
 */
export function getTreasuryRecipientAddress(chainKeyOrName?: string, mode: NetworkMode = APP_ENV): string {
  const treasuries = getTreasuryAddressesForMode(mode)
  if (!chainKeyOrName) return treasuries.evm

  const chainLower = chainKeyOrName.toLowerCase()

  if (chainLower.includes('solana')) {
    return treasuries.solana
  }

  if (chainLower.includes('injective')) {
    return treasuries.injective
  }

  return treasuries.evm
}

/**
 * Resolves the swap custom fee recipient address.
 * Chain-specific resolution strictly following Circle AppKit rule:
 * Recipient MUST be on the source blockchain where the fee is debited.
 */
export function getSwapFeeRecipient(chainKeyOrName?: string): string {
  const chainLower = (chainKeyOrName || '').toLowerCase()

  // 1. Solana Source Chain -> Must be a valid Solana address
  if (chainLower.includes('solana')) {
    return TREASURY_ADDRESSES.solana || ''
  }

  // 2. Injective Source Chain -> Must be a valid Injective Cosmos address
  if (chainLower.includes('injective')) {
    return TREASURY_ADDRESSES.injective || ''
  }

  // 3. EVM Source Chain (Arc Testnet, Base, Ethereum, etc.)
  const { enabled, recipientAddress } = SWAP_CUSTOM_FEE_CONFIG
  if (enabled && recipientAddress && isLikelyAddress(recipientAddress)) {
    return recipientAddress
  }
  return TREASURY_ADDRESSES.evm
}

/**
 * Resolves the bridge custom fee recipient address for the active runtime network mode.
 * Chain-specific resolution strictly following Circle AppKit rule:
 * Recipient MUST be on the source blockchain where the fee is debited.
 */
export function getBridgeFeeRecipient(chainKeyOrName?: string, mode: NetworkMode = APP_ENV): string {
  const treasuries = getTreasuryAddressesForMode(mode)
  const chainLower = (chainKeyOrName || '').toLowerCase()

  // 1. Solana Source Chain -> Must be a valid Solana address
  if (chainLower.includes('solana')) {
    return treasuries.solana || ''
  }

  // 2. Injective Source Chain -> Must be a valid Injective Cosmos address
  if (chainLower.includes('injective')) {
    return treasuries.injective || ''
  }

  // 3. EVM Source Chain (Arc, Base, Ethereum, etc.) — isolated strictly to `mode`
  const { enabled, recipientAddress } = getBridgeCustomFeeConfig(mode)
  if (enabled && recipientAddress && isLikelyAddress(recipientAddress)) {
    return recipientAddress
  }
  return treasuries.evm || ''
}

/**
 * Returns the block explorer URL for the treasury address on a given chain.
 */
export function getTreasuryExplorerUrl(
  chainKey: string = ACTIVE_ARC_KEY,
  mode: NetworkMode = APP_ENV
): string {
  const address = getTreasuryRecipientAddress(chainKey, mode)
  return getExplorerAddressUrl(chainKey, address || '')
}

/**
 * Formats a treasury address for clean UI display (e.g. 0x5f8f...2e70)
 */
export function formatTreasuryAddress(address: string = TREASURY_ADDRESS): string {
  if (!address || address.length < 10) return address
  return `${address.slice(0, 6)}...${address.slice(-4)}`
}

/**
 * Multi-chain address format validator supporting EVM, Solana, and Injective formats.
 */
export function isValidChainAddress(address: string, chainKeyOrName?: string): boolean {
  if (!address || typeof address !== 'string') return false
  const trimmed = address.trim()
  const chainLower = (chainKeyOrName || '').toLowerCase()

  if (chainLower.includes('solana')) {
    return !trimmed.startsWith('0x') && trimmed.length >= 32 && trimmed.length <= 44
  }
  if (chainLower.includes('injective')) {
    return trimmed.startsWith('inj1') && trimmed.length >= 38
  }
  return /^0x[a-fA-F0-9]{40}$/.test(trimmed)
}

export interface ChainTreasuryInfo {
  id: 'evm' | 'solana' | 'injective'
  chainKey: string
  chainName: string
  networkType: 'EVM' | 'SVM (Solana)' | 'Cosmos (Injective)'
  address: string
  explorerUrl: string
  role: string
  activeChannels: string[]
}

/**
 * Returns structured metadata for all 3 active Arcis multi-chain treasuries.
 */
export function getAllTreasuryDetails(mode: NetworkMode = APP_ENV): ChainTreasuryInfo[] {
  const isMainnet = mode === 'mainnet'
  const addresses = getTreasuryAddressesForMode(mode)
  const evmKey = isMainnet ? 'Arc' : 'Arc_Testnet'
  const solKey = isMainnet ? 'Solana' : 'Solana_Devnet'
  const injKey = isMainnet ? 'Injective' : 'Injective_Testnet'
  return [
    {
      id: 'evm',
      chainKey: evmKey,
      chainName: isMainnet ? 'Arc Mainnet / EVM Ecosystem' : 'Arc Testnet / EVM Ecosystem',
      networkType: 'EVM',
      address: addresses.evm,
      explorerUrl: getTreasuryExplorerUrl(evmKey, mode),
      role: 'Primary Protocol Treasury, Gasless Sponsor Relayer & EVM Fee Vault',
      activeChannels: ['Arc L1 Native DEX', 'EVM CCTP Bridges', 'Gasless Relayer Sponsor'],
    },
    {
      id: 'solana',
      chainKey: solKey,
      chainName: isMainnet ? 'Solana Mainnet' : 'Solana Devnet',
      networkType: 'SVM (Solana)',
      address: addresses.solana,
      explorerUrl: getTreasuryExplorerUrl(solKey, mode),
      role: 'Solana Ecosystem Source Bridge & Cross-Chain Swap Fee Vault',
      activeChannels: ['Solana CCTP V2 Bridge', 'Solana AppKit Custom Fees'],
    },
    {
      id: 'injective',
      chainKey: injKey,
      chainName: isMainnet ? 'Injective Mainnet' : 'Injective Testnet',
      networkType: 'Cosmos (Injective)',
      address: addresses.injective,
      explorerUrl: getTreasuryExplorerUrl(injKey, mode),
      role: 'Injective Ecosystem Source Bridge & Fee Collection Vault',
      activeChannels: ['Injective CCTP Bridge', 'IBC Cross-Chain Fee Routing'],
    },
  ]
}

// Revenue sharing model according to Circle AppKit & Arc documentation
export const REVENUE_SHARE_LABEL = '90% Dev / 10% Arc'
export const REVENUE_SHARE_TOOLTIP =
  'Circle AppKit Revenue Sharing: 90% of the protocol fee goes to the Arcis Treasury and 10% supports the Arc Network ecosystem.'

// ─────────────────────────────────────────────────────────────
// 2. WALLET SPEED & FEE TIERS (Standard / Fast / Turbo)
// ─────────────────────────────────────────────────────────────

import {
  type SpeedTier,
  type SpeedTierConfig,
  SPEED_TIERS,
} from './gasTierConstants.js'

export {
  type SpeedTier,
  type SpeedTierConfig,
  SPEED_TIERS,
}

/**
 * Calculates estimated Arc L1 gas cost in USDC for a given gas limit and speed tier.
 * Formula: gasLimit * (baseFee + priorityFee) in Gwei * 10^-9
 */
export function calculateArcGasCostUsdc(
  gasLimit: number | bigint = 21000n,
  tier: SpeedTier = 'fast'
): string {
  const tierConfig = SPEED_TIERS[tier]
  const gas = BigInt(gasLimit)
  const totalGwei = BigInt(tierConfig.arcGas.maxFeePerGasGwei)

  // 1 Gwei = 10^-9 USDC. With 21,000 gas @ 25 Gwei:
  // 21000 * 25 = 525,000 Gwei = 0.000525 USDC
  const totalGweiSpent = Number(gas * totalGwei)
  const usdcCost = totalGweiSpent / 1_000_000_000

  return usdcCost < 0.00001 ? '0.00001' : usdcCost.toFixed(5)
}

/**
 * Returns static Viem transaction options (maxFeePerGas & maxPriorityFeePerGas) for a tier.
 */
export function getViemGasOptions(tier: SpeedTier = 'fast') {
  const config = SPEED_TIERS[tier]
  return {
    maxFeePerGas: config.arcGas.maxFeePerGas,
    maxPriorityFeePerGas: config.arcGas.maxPriorityFeePerGas,
  }
}

// ─────────────────────────────────────────────────────────────
// 3. PROTOCOL FEE RATES & CALCULATION HELPERS
// NOTE on `bridge`: PROTOCOL_FEE_RATES.bridge below is a PUBLISHED rate
// schedule only — the Bridge tab does not charge it. The platform-fee ladder in
// BRIDGE_CUSTOM_FEE_CONFIG (flat value + per-speed overrides) is the single
// source of truth for what is actually charged (see isBridgePlatformFeeCharged /
// getBridgePlatformFeeValue / getBridgePlatformFeeDisplay).
// ─────────────────────────────────────────────────────────────

export interface ModuleProtocolFeeConfig {
  send: Record<SpeedTier, { valueUsdc: number; label: string; description: string }>
  swap: Record<SpeedTier, { bps: number; label: string; description: string }>
  bridge: Record<SpeedTier, { bps: number; valueUsdc?: number; label: string; description: string }>
}

export const PROTOCOL_FEE_RATES: ModuleProtocolFeeConfig = {
  send: {
    standard: {
      valueUsdc: 0.0,
      label: 'Free Platform Fee',
      description: 'Standard 20 Gwei Base Fee',
    },
    fast: {
      valueUsdc: 0.0,
      label: 'Free Platform Fee',
      description: 'Recommended 25 Gwei Priority',
    },
    turbo: {
      valueUsdc: 0.0,
      label: 'Free Platform Fee',
      description: 'Turbo 50 Gwei Priority',
    },
  },
  swap: {
    standard: {
      bps: 5, // 0.05%
      label: '0.05% Protocol Fee',
      description: 'Standard liquidity routing',
    },
    fast: {
      bps: 10, // 0.10%
      label: '0.10% Protocol Fee',
      description: 'Fast execution & slippage-optimized routing',
    },
    turbo: {
      bps: 20, // 0.20%
      label: '0.20% Protocol Fee',
      description: 'MEV-protected ultra-fast execution',
    },
  },
  bridge: {
    standard: {
      bps: 5, // 0.05%
      valueUsdc: 0.1,
      label: '0.05% Dynamic Platform Fee',
      description: 'Min 0.10 USDC, Max 1.00 USDC cap',
    },
    fast: {
      bps: 5, // 0.05%
      valueUsdc: 0.1,
      label: '0.05% Dynamic Platform Fee',
      description: 'Min 0.10 USDC, Max 1.00 USDC cap',
    },
    turbo: {
      bps: 5, // 0.05%
      valueUsdc: 0.1,
      label: '0.05% Dynamic Platform Fee',
      description: 'Min 0.10 USDC, Max 1.00 USDC cap',
    },
  },
}

// ── Send Helpers ─────────────────────────────────────────────
export function getSendProtocolFee(tier: SpeedTier): number {
  return PROTOCOL_FEE_RATES.send[tier]?.valueUsdc ?? 0.0
}

// ── Swap Helpers ─────────────────────────────────────────────
export function getSwapProtocolFeeBps(tier: SpeedTier): number {
  return PROTOCOL_FEE_RATES.swap[tier]?.bps ?? 10
}

export function getSwapProtocolFeePercent(tier: SpeedTier): string {
  const bps = getSwapProtocolFeeBps(tier)
  return `${(bps / 100).toFixed(2)}%`
}

export function calculateSwapProtocolFeeAmount(tier: SpeedTier, amountIn: string): string | null {
  const amt = parseFloat(amountIn)
  const bps = getSwapProtocolFeeBps(tier)
  if (!Number.isFinite(amt) || amt <= 0 || bps <= 0) return null
  const fee = (amt * bps) / 10000
  return fee.toFixed(6)
}

// ── Bridge Helpers ───────────────────────────────────────────
export function getBridgeProtocolFeeBps(mode: NetworkMode = APP_ENV): number {
  return getBridgeCustomFeeConfig(mode).percentageBps
}

export function getBridgeProtocolFee(amount?: number | string | null, mode: NetworkMode = APP_ENV): number {
  return getBridgePlatformFeeValue(amount, mode)
}

export function getBridgeProtocolFeePercent(mode: NetworkMode = APP_ENV): string {
  const bps = getBridgeProtocolFeeBps(mode)
  return `${(bps / 100).toFixed(2)}%`
}

export function calculateBridgeProtocolFeeAmount(amountIn: string | number, mode: NetworkMode = APP_ENV): number {
  return getBridgePlatformFeeValue(amountIn, mode)
}

// ─────────────────────────────────────────────────────────────
// 4. ENVIRONMENT-DRIVEN CUSTOM FEE CONFIGURATION
// ─────────────────────────────────────────────────────────────

export interface BridgeCustomFeeConfig {
  enabled: boolean
  percentageBps: number
  minUsdc: number
  maxUsdc: number
  recipientAddress: string
}

export interface SwapCustomFeeConfig {
  enabled: boolean
  percentageBps: number
  recipientAddress: string
}

function isLikelyAddress(value: string | undefined): boolean {
  return !!value && /^0x[a-fA-F0-9]{40}$/.test(value)
}

function loadBridgeFeeConfig(mode: NetworkMode = APP_ENV): BridgeCustomFeeConfig {
  const envEnabled = feeEnv('BRIDGE_FEE_ENABLED', mode)
  const envBpsRaw = feeEnv('BRIDGE_FEE_BPS', mode)
  const envMinRaw = feeEnv('BRIDGE_FEE_MIN_USDC', mode)
  const envMaxRaw = feeEnv('BRIDGE_FEE_MAX_USDC', mode)
  const envRecipient = feeEnv('BRIDGE_FEE_RECIPIENT', mode)

  const envBps = envBpsRaw !== undefined && envBpsRaw.trim() !== '' ? Number(envBpsRaw) : Number.NaN
  const envMin = envMinRaw !== undefined && envMinRaw.trim() !== '' ? Number(envMinRaw) : Number.NaN
  const envMax = envMaxRaw !== undefined && envMaxRaw.trim() !== '' ? Number(envMaxRaw) : Number.NaN

  const bps = Number.isFinite(envBps) && envBps >= 0 ? envBps : 5
  const minUsdc = Number.isFinite(envMin) && envMin >= 0 ? envMin : 0.10
  const maxUsdc = Number.isFinite(envMax) && envMax >= minUsdc ? envMax : 1.00
  const evmTreasury = getTreasuryAddressesForMode(mode).evm || ''
  const recipient = isLikelyAddress(envRecipient) ? envRecipient! : (isLikelyAddress(evmTreasury) ? evmTreasury : '')
  // The Bridge tab is EVM-only, and Circle's rule is that the custom-fee
  // recipient must exist on the SOURCE chain where the fee is debited — so a
  // Solana/Injective treasury (or another environment's treasury) can never satisfy
  // an EVM bridge fee. Requiring the mode-scoped EVM address keeps `enabled` false
  // whenever the active environment's recipient is missing.
  const enabled = envEnabled === 'true' && isLikelyAddress(recipient)

  return { enabled, percentageBps: bps, minUsdc, maxUsdc, recipientAddress: recipient }
}

function loadSwapFeeConfig(mode: NetworkMode = APP_ENV): SwapCustomFeeConfig {
  const envEnabled = feeEnv('SWAP_FEE_ENABLED', mode)
  const envBpsRaw = feeEnv('SWAP_FEE_BPS', mode)
  const envRecipient = feeEnv('SWAP_FEE_RECIPIENT', mode)

  const envBps = envBpsRaw !== undefined && envBpsRaw.trim() !== '' ? Number(envBpsRaw) : Number.NaN
  const bps = Number.isFinite(envBps) && envBps >= 0 ? Math.round(envBps) : 25
  const evmTreasury = getTreasuryAddressesForMode(mode).evm || ''
  const recipient = isLikelyAddress(envRecipient) ? envRecipient! : (isLikelyAddress(evmTreasury) ? evmTreasury : '')
  // Same rule as the bridge fee: the Swap tab is Arc(EVM)-only and the fee is
  // debited on the source chain, so only an EVM-format recipient can carry it.
  // Accepting a Solana/Injective-only treasury would mark the fee enabled while
  // `recipientAddress` stayed empty, sending an unusable custom-fee recipient.
  const enabled = envEnabled === 'true' && isLikelyAddress(recipient)

  return { enabled, percentageBps: bps, recipientAddress: recipient }
}

export function getBridgeCustomFeeConfig(mode: NetworkMode = APP_ENV): BridgeCustomFeeConfig {
  return loadBridgeFeeConfig(mode)
}

export const BRIDGE_CUSTOM_FEE_CONFIG: BridgeCustomFeeConfig = loadBridgeFeeConfig(APP_ENV)
export const SWAP_CUSTOM_FEE_CONFIG: SwapCustomFeeConfig = loadSwapFeeConfig(APP_ENV)

/**
 * Single source of truth for whether the Bridge tab charges its platform fee on
 * a given execution path and runtime network mode.
 *
 * The fee is collected through Circle App Kit's `customFee` on the Direct CCTP
 * path only: the UCW path has no custom-fee parameter and the Gateway paths
 * charge their own protocol fee.
 */
export function isBridgePlatformFeeCharged(params: {
  bridgeMode: 'direct' | 'gateway'
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  networkMode?: NetworkMode
}): boolean {
  if (params.bridgeMode !== 'direct') return false
  if (params.authSource === 'ucw') return false
  const config = getBridgeCustomFeeConfig(params.networkMode ?? APP_ENV)
  return config.enabled && (config.minUsdc > 0 || config.percentageBps > 0)
}

/**
 * Dynamic platform fee (USDC) collected on Direct CCTP based on volume:
 * clamp(amount * percentageBps / 10000, minUsdc, maxUsdc).
 * If amount is not provided or <= 0, returns the min floor (0.10 USDC).
 */
export function getBridgePlatformFeeValue(
  amount?: number | string | null,
  mode: NetworkMode = APP_ENV
): number {
  const config = getBridgeCustomFeeConfig(mode)
  if (!config.enabled) return 0
  const amt = typeof amount === 'string' ? parseFloat(amount) : Number(amount)
  if (!Number.isFinite(amt) || amt <= 0) {
    return config.minUsdc
  }
  const rawFee = (amt * config.percentageBps) / 10000
  const clamped = Math.min(Math.max(rawFee, config.minUsdc), config.maxUsdc)
  return Math.round(clamped * 10000) / 10000
}

/**
 * The fee an Ask Arco bridge adds on top of its amount, as `executeCopilotBridgeAction` charges it: a Circle UCW
 * signature carries no fee, but on Arc Testnet the session account may pay instead, and then it is charged.
 */
export function getCopilotBridgeFee(params: {
  amount: number
  sourceIsArcTestnet: boolean
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  networkMode: NetworkMode
}): { usdc: number; certain: boolean } {
  const { amount, sourceIsArcTestnet, authSource, networkMode } = params
  const isUcw = authSource === 'ucw'
  if (isUcw && !sourceIsArcTestnet) return { usdc: 0, certain: true }
  if (!isBridgePlatformFeeCharged({ bridgeMode: 'direct', authSource: 'evm', networkMode })) return { usdc: 0, certain: true }
  return { usdc: getBridgePlatformFeeValue(amount, networkMode), certain: !isUcw }
}

/**
 * Human-readable platform-fee line for the Bridge tab.
 */
export function getBridgePlatformFeeDisplay(
  amount?: number | string | null,
  mode: NetworkMode = APP_ENV
): { amount: string; description: string } {
  const config = getBridgeCustomFeeConfig(mode)
  if (!config.enabled) {
    return { amount: 'Free', description: 'No platform fee on this bridge route' }
  }
  const fee = getBridgePlatformFeeValue(amount, mode)
  const bpsPercent = (config.percentageBps / 100).toFixed(2)
  return {
    amount: `${fee.toFixed(2)} USDC`,
    description: `Direct CCTP dynamic routing fee: ${bpsPercent}% (Min ${config.minUsdc.toFixed(2)} USDC, Max ${config.maxUsdc.toFixed(2)} USDC cap; UCW & Gateway routes are free)`,
  }
}

export function getSwapFeePercent(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`
}

export function calculateSwapFeeAmount(bps: number, amountIn: string): string | null {
  const amt = parseFloat(amountIn)
  if (!Number.isFinite(amt) || amt <= 0 || bps <= 0) return null
  const fee = (amt * bps) / 10000
  return fee.toFixed(6)
}

// ─────────────────────────────────────────────────────────────
// 5. RE-EXPORT DYNAMIC ARC GAS SERVICE HELPERS
// ─────────────────────────────────────────────────────────────
export {
  ARC_MIN_BASE_FEE_FLOOR,
  ARC_MAX_BASE_FEE_CEILING,
  ARC_GAS_LIMITS,
  extractBaseFeeFromHeaderExtraData,
  getDynamicArcGasOptions,
  estimateArcPriorityTiers,
  calculateArcGasCostFromFee,
  calculateStaticTierGasCostUsdc,
  arcTransferGasLimit,
  arcTransferFeeFallbackUsdc,
  resolveArcActualFeeUsdc,
  getObservedArcPriorityFee,
  type ArcActualFeeResult,
  type ArcPriorityTiersPreview,
  type DynamicArcGasResult,
} from '../services/arcGasService.js'

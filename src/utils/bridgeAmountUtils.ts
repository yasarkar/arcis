// src/utils/bridgeAmountUtils.ts
//
// Shared amount/budget helpers for cross-chain flows (Bridge, Send).

import { formatUnits } from 'viem'
import type { SpeedTier } from '../config/feeTiers.js'

/**
 * Parses a decimal USDC string/number into exact 6-decimal base units (truncating
 * past 6 decimal places, never rounding up). Returns `0n` for invalid/non-positive values.
 */
export function parseUsdcUnits(value: string | number): bigint {
  const raw = typeof value === 'number'
    ? (Number.isFinite(value) && value > 0 ? value.toFixed(10) : '')
    : String(value ?? '').trim()
  if (!raw || raw.startsWith('-')) return 0n
  const match = raw.match(/^(\d+)(?:\.(\d*))?$/)
  if (!match) return 0n
  const whole = BigInt(match[1])
  const frac = (match[2] || '').slice(0, 6).padEnd(6, '0')
  return whole * 1_000_000n + BigInt(frac)
}

/**
 * Exact 6-decimal check for Circle Gateway balance sufficiency: `amount + fee > balance`.
 * Avoids IEEE-754 boundary errors when combining 2-decimal displayed balances with 6-decimal quotes.
 */
export function isGatewayBalanceInsufficient(
  amount: string | number,
  balance: string | number,
  requiredFeeUnits: bigint
): boolean {
  const amountUnits = parseUsdcUnits(amount)
  if (amountUnits <= 0n) return false
  const balanceUnits = parseUsdcUnits(balance)
  const fee = requiredFeeUnits > 0n ? requiredFeeUnits : 0n
  return amountUnits + fee > balanceUnits
}

/**
 * Largest exact USDC amount sendable from `balance` after reserving `feeUnits` (6 decimals).
 */
export function maxUsdcAfterFee(balance: string | number, feeUnits: bigint): string {
  const balanceUnits = parseUsdcUnits(balance)
  const fee = feeUnits > 0n ? feeUnits : 0n
  if (balanceUnits <= fee) return '0'
  return formatUnits(balanceUnits - fee, 6).replace(/\.?0+$/, '') || '0'
}

export interface BridgeAmountReserves {
  /** Flat USDC debited on top of the amount (Direct CCTP platform fee). */
  platformFeeUsdc: number
  /** Gateway maxFee headroom the pre-flight requires (0 outside Gateway mode). */
  gatewayMaxFeeUsdc: number
  /** Arc native USDC gas reserve so MAX on Arc Direct CCTP never zeroes gas. */
  nativeGasReserveUsdc?: number
}

/** One entry of the fee list Circle's App Kit `estimateBridge` returns. */
export interface BridgeEstimatedFee {
  /** 'provider' (CCTP burn fee), 'forwarder' (destination gas) or 'kit' (Arcis platform fee). */
  type?: string
  /** Token symbol the fee is denominated in (e.g. 'USDC', 'ETH', 'EURC'). */
  token?: string | null
  amount?: string | null
}

function normalizeFeeToken(token?: string | null): string {
  const upper = (token || '').trim().toUpperCase()
  if (upper === 'WETH') return 'WETH'
  return upper
}

/**
 * Sum of the fees actually deducted from the bridged amount: the CCTP provider
 * fee and the forwarder fee. The `kit` entry is Arcis's own platform fee, which
 * Circle adds ON TOP of the transfer amount — the amount proceeds through CCTPv2
 * unchanged — so it must NOT reduce Net Received.
 *
 * When `bridgedToken` is supplied and an entry carries a `token` field, fees
 * denominated in another asset (such as native-gas CCTP-X relayer fees) are
 * excluded so they are never subtracted from the bridged token principal.
 */
export function sumBridgeDeductedFees(
  fees?: BridgeEstimatedFee[] | null,
  bridgedToken?: string
): number {
  const expected = bridgedToken ? normalizeFeeToken(bridgedToken) : null
  return (fees ?? []).reduce((acc, fee) => {
    if (fee?.type === 'kit') return acc
    if (expected && fee?.token) {
      const feeTok = normalizeFeeToken(fee.token)
      const matches =
        feeTok === expected || (expected === 'ETH' && feeTok === 'WETH')
      if (!matches) return acc
    }
    const parsed = fee?.amount ? parseFloat(fee.amount) : 0
    return acc + (Number.isFinite(parsed) ? parsed : 0)
  }, 0)
}

/**
 * Sum of non-kit App Kit fees denominated in the source chain's native gas
 * currency (used on CCTP-X routes where Circle's relayer fee is paid as
 * `msg.value` on top of the bridged token rather than deducted from it).
 */
export function sumBridgeNativeRelayerFees(
  fees: BridgeEstimatedFee[] | null | undefined,
  nativeSymbol: string
): number {
  const expected = normalizeFeeToken(nativeSymbol)
  if (!expected) return 0
  return (fees ?? []).reduce((acc, fee) => {
    if (fee?.type === 'kit') return acc
    if (!fee?.token || normalizeFeeToken(fee.token) !== expected) return acc
    const parsed = fee?.amount ? parseFloat(fee.amount) : 0
    return acc + (Number.isFinite(parsed) && parsed > 0 ? parsed : 0)
  }, 0)
}

function toPositiveNumber(value: string | number): number {
  const n = typeof value === 'number' ? value : parseFloat(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function clampToDecimals(value: number, decimals: number = 6): string {
  // Truncate (never round up) at the token's decimal precision (capped at 10 for
  // safe IEEE-754 scaling) and format without scientific notation (`1e-7`) so
  // small cirBTC (8 dec) / WETH amounts stay valid decimal strings.
  const d = Math.min(Math.max(0, Math.trunc(Number.isFinite(decimals) ? decimals : 6)), 10)
  const factor = 10 ** d
  const truncated = Math.trunc(Math.max(0, value) * factor + 1e-12) / factor
  if (truncated <= 0) return '0'
  return truncated.toFixed(d).replace(/\.?0+$/, '') || '0'
}

/**
 * Largest amount that can actually be bridged from `balance` right now.
 *
 * Clicking MAX must never produce a request the execution layer rejects:
 * Direct CCTP debits the platform fee on top of the amount, and the Gateway
 * pre-flight requires balance ≥ amount + maxFee. Reserving both up-front is what
 * makes MAX safe in every mode.
 */
export function maxBridgeAmount(
  balance: string | number,
  reserves: BridgeAmountReserves,
  decimals: number = 6
): string {
  const available =
    toPositiveNumber(balance) -
    reserves.platformFeeUsdc -
    reserves.gatewayMaxFeeUsdc -
    (reserves.nativeGasReserveUsdc ?? 0)
  return clampToDecimals(available, decimals)
}

/**
 * Percentage-of-balance amount, clamped to the same available budget as MAX so
 * the 100% button can never exceed what `maxBridgeAmount` allows.
 */
export function bridgeAmountForPercentage(
  balance: string | number,
  percentage: number,
  reserves: BridgeAmountReserves,
  decimals: number = 6
): string {
  const balanceValue = toPositiveNumber(balance)
  const pct = Math.min(100, Math.max(0, Number.isFinite(percentage) ? percentage : 0))
  const requested = (balanceValue * pct) / 100
  const available =
    balanceValue -
    reserves.platformFeeUsdc -
    reserves.gatewayMaxFeeUsdc -
    (reserves.nativeGasReserveUsdc ?? 0)
  return clampToDecimals(Math.min(requested, available), decimals)
}

export interface BridgeGasFeeEntry {
  blockchain?: string
  token?: string
  fees?: { fee?: string | null } | null
}

/**
 * Sums App Kit `estimateBridge().gasFees` entries belonging to `sourceChain`.
 * Circle reports `fees.fee` in native base units (wei); returns `null` when no
 * usable source-chain gas estimate is present.
 */
export function sumBridgeSourceGasFee(
  gasFees: readonly BridgeGasFeeEntry[] | null | undefined,
  sourceChain: string,
  nativeDecimals: number = 18
): number | null {
  if (!Array.isArray(gasFees) || !sourceChain) return null
  let totalWei = 0n
  let matched = false
  for (const entry of gasFees) {
    if (entry?.blockchain !== sourceChain) continue
    const raw = entry?.fees?.fee
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) continue
    totalWei += BigInt(raw)
    matched = true
  }
  if (!matched) return null
  const value = Number(formatUnits(totalWei, nativeDecimals))
  return Number.isFinite(value) && value >= 0 ? value : null
}

export interface BridgeEtaBaseline {
  label: string
  minSec: number
  maxSec: number
}

const STANDARD_FINALITY_BASELINES: Readonly<Record<string, BridgeEtaBaseline>> = {
  // Sub-second / instant finality chains (+ ~5-15s Circle Forwarding Service overhead)
  Arc: { label: '~10-20 sec', minSec: 10, maxSec: 20 },
  Arc_Testnet: { label: '~10-20 sec', minSec: 10, maxSec: 20 },
  HyperEVM: { label: '~15-25 sec', minSec: 15, maxSec: 25 },
  Monad: { label: '~15-25 sec', minSec: 15, maxSec: 25 },
  Sei: { label: '~15-25 sec', minSec: 15, maxSec: 25 },
  Injective: { label: '~15-25 sec', minSec: 15, maxSec: 25 },
  Avalanche: { label: '~15-30 sec', minSec: 15, maxSec: 30 },
  Polygon: { label: '~15-30 sec', minSec: 15, maxSec: 30 },
  Sonic: { label: '~15-30 sec', minSec: 15, maxSec: 30 },
  XDC: { label: '~15-30 sec', minSec: 15, maxSec: 30 },
  // Rollups with longer hard-finality windows than Ethereum's ~15-20 min epoch
  EDGE: { label: '~16-21 min', minSec: 960, maxSec: 1260 },
  Morph: { label: '~20-30 min', minSec: 1200, maxSec: 1800 },
  Ink: { label: '~30 min', minSec: 1680, maxSec: 1920 },
  Linea: { label: '~6-32 hours', minSec: 21600, maxSec: 115200 },
}

const FAST_FINALITY_CHAINS = new Set([
  'Arc',
  'Arc_Testnet',
  'Avalanche',
  'Polygon',
  'HyperEVM',
  'Monad',
  'Sei',
  'Sonic',
  'XDC',
  'Injective',
])

const DEFAULT_STANDARD_BASELINE: BridgeEtaBaseline = { label: '~15-20 min', minSec: 900, maxSec: 1200 }
const DEFAULT_FAST_L2_BASELINE: BridgeEtaBaseline = { label: '~15-25 sec', minSec: 15, maxSec: 25 }
const ETHEREUM_FAST_BASELINE: BridgeEtaBaseline = { label: '~25-40 sec', minSec: 25, maxSec: 40 }
const FAST_CHAIN_BASELINE: BridgeEtaBaseline = { label: '~10-25 sec', minSec: 10, maxSec: 25 }
const GATEWAY_BASELINE: BridgeEtaBaseline = { label: '~2-5 sec (Instant)', minSec: 2, maxSec: 5 }

/**
 * Layer 1 baseline ETA derived from Circle's published CCTP v2 finality &
 * block-confirmation windows plus Forwarding Service delivery overhead.
 */
export function getBridgeEtaBaseline(params: {
  mode: 'direct' | 'gateway'
  speed: 'FAST' | 'SLOW'
  sourceChain: string
}): BridgeEtaBaseline {
  if (params.mode === 'gateway') return GATEWAY_BASELINE
  if (params.speed === 'SLOW') {
    return STANDARD_FINALITY_BASELINES[params.sourceChain] ?? DEFAULT_STANDARD_BASELINE
  }
  if (params.sourceChain === 'Ethereum' || params.sourceChain === 'Ethereum_Sepolia') {
    return ETHEREUM_FAST_BASELINE
  }
  if (FAST_FINALITY_CHAINS.has(params.sourceChain)) {
    return FAST_CHAIN_BASELINE
  }
  return DEFAULT_FAST_L2_BASELINE
}

/**
 * Formats a measured [p50Sec, p85Sec] arrival window into a compact UI label.
 */
export function formatEtaRangeSeconds(p50Sec: number, p85Sec: number): string {
  const low = Math.max(1, Math.round(Math.min(p50Sec, p85Sec)))
  const high = Math.max(low, Math.round(Math.max(p50Sec, p85Sec)))
  const isNarrow = high - low <= 3 || (high - low) / low <= 0.15

  if (high < 90) {
    return isNarrow ? `~${low} sec` : `~${low}-${high} sec`
  }
  if (high < 5400) {
    const lowMin = Math.max(1, Math.round(low / 60))
    const highMin = Math.max(lowMin, Math.round(high / 60))
    return lowMin === highMin ? `~${lowMin} min` : `~${lowMin}-${highMin} min`
  }
  const lowHr = Math.max(1, Math.round((low / 3600) * 10) / 10)
  const highHr = Math.max(lowHr, Math.round((high / 3600) * 10) / 10)
  return lowHr === highHr ? `~${lowHr} hours` : `~${lowHr}-${highHr} hours`
}

/**
 * Direct CCTP estimated arrival window (Layer 1 baseline).
 */
export function getDirectCctpTimeEstimate(speedTier: SpeedTier, sourceChain: string): string {
  return getBridgeEtaBaseline({
    mode: 'direct',
    speed: speedTier === 'standard' ? 'SLOW' : 'FAST',
    sourceChain,
  }).label
}

// src/utils/bridgeAmountUtils.ts
//
// Shared amount/budget helpers for cross-chain flows (Bridge, Send).

import { formatUnits } from 'viem'
import { SPEED_TIERS, type SpeedTier } from '../config/feeTiers'

/**
 * Circle Gateway draws a transfer from a single source domain whose balance must
 * cover amount + maxFee. maxFee is floored at 1.0 USDC by Circle; cross-domain
 * transfers add a 0.005% transfer fee plus a 0.05 USDC gas buffer.
 *
 * Mirrors the requirement enforced by `transferFromGateway`'s pre-flight check.
 */
export function gatewayMaxFeeUsdc(amount: number): number {
  const transferFee = Number.isFinite(amount) && amount > 0 ? amount * 0.00005 : 0
  return Math.max(1, transferFee + 0.05)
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
  amount?: string | null
}

/**
 * Sum of the fees actually deducted from the bridged amount: the CCTP provider
 * fee and the forwarder fee. The `kit` entry is Arcis's own platform fee, which
 * Circle adds ON TOP of the transfer amount — the amount proceeds through CCTPv2
 * unchanged — so it must NOT reduce Net Received. It is disclosed in its own
 * Platform Fee row; counting it here understated Net Received by the platform fee.
 */
export function sumBridgeDeductedFees(fees?: BridgeEstimatedFee[] | null): number {
  return (fees ?? []).reduce((acc, fee) => {
    if (fee?.type === 'kit') return acc
    const parsed = fee?.amount ? parseFloat(fee.amount) : 0
    return acc + (Number.isFinite(parsed) ? parsed : 0)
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

/**
 * Direct CCTP estimated arrival window.
 * Standard (SLOW) transfers wait for hard finality: Arc finalizes in <1s (~1-2 min
 * with forwarding), while Ethereum L1 and EVM L2s take ~13-19 minutes.
 */
export function getDirectCctpTimeEstimate(speedTier: SpeedTier, sourceChain: string): string {
  if (speedTier === 'standard') {
    return sourceChain === 'Arc' || sourceChain === 'Arc_Testnet' ? '1-2 min' : '~13-19 min'
  }
  return (SPEED_TIERS[speedTier] || SPEED_TIERS.fast).timeEstimate.cctpBridge
}

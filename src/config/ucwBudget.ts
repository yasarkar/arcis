// src/config/ucwBudget.ts
// Single source of truth for Circle Developer Services (KB0010546) UCW Mainnet
// free-tier limits, billing thresholds, and Arcis's monthly MAW safety cap.

/** Official Circle free-tier allowance: first 1,000 Monthly Active Wallets are $0 every month. */
export const CIRCLE_FREE_TIER_MAW_LIMIT = 1_000

/** Combined Circle Wallets + Circle Contracts monthly charges below $5.00 are not billed. */
export const CIRCLE_MIN_BILLING_THRESHOLD_USD = 5.0

/** Circle Wallets "All Included" tier price for MAWs 1,001–5,000 ($0.050 / MAW). */
export const CIRCLE_ALL_INCLUDED_UNIT_PRICE_USD = 0.05

/** Automatic rebate per MAW (above the first 1,000) holding >= 10 USDC throughout the month. */
export const CIRCLE_USDC_REBATE_USD = 0.01

/** Effective zero-bill MAW ceiling under All Included without USDC rebates (99 * $0.05 = $4.95 < $5.00). */
export const CIRCLE_EFFECTIVE_ZERO_BILL_MAW_STANDARD = 1_099

/** Effective zero-bill MAW ceiling when all excess MAWs qualify for the $0.01 USDC rebate (124 * $0.04 = $4.96 < $5.00). */
export const CIRCLE_EFFECTIVE_ZERO_BILL_MAW_REBATED = 1_124

/**
 * Default hard cap for Arcis Mainnet UCW Monthly Active Wallets.
 * Leaves a 50-MAW safety buffer below Circle's 1,000-MAW free tier so Mainnet stays $0
 * even under concurrent wallet activations. Override via `UCW_MAINNET_MONTHLY_MAW_CAP`.
 */
export const DEFAULT_UCW_MAINNET_MAW_CAP = 950

/** Ratio at which budget status transitions from 'ok' to 'warning' (85% of configured cap). */
export const UCW_MAINNET_WARN_RATIO = 0.85

export type UcwMawBudgetStatus = 'ok' | 'warning' | 'capped'

export interface UcwMawBudgetSnapshot {
  monthKey: string
  activeWallets: number
  cap: number
  remaining: number
  freeTierLimit: number
  effectiveZeroBillLimit: number
  status: UcwMawBudgetStatus
  estimatedBillUsd: number
}

/** Returns the UTC billing calendar month key (`YYYY-MM`) matching Circle's monthly MAW cycle. */
export function getCurrentUtcMonthKey(date: Date = new Date()): string {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  return `${year}-${month}`
}

/**
 * Parses `UCW_MAINNET_MONTHLY_MAW_CAP` safely. Non-positive or invalid values fall back
 * to `DEFAULT_UCW_MAINNET_MAW_CAP` so misconfiguration can never disable the free-tier guard.
 */
export function resolveUcwMainnetMawCap(rawCap?: string | number | null): number {
  if (rawCap === undefined || rawCap === null || rawCap === '') {
    return DEFAULT_UCW_MAINNET_MAW_CAP
  }
  const parsed = typeof rawCap === 'number' ? rawCap : Number.parseInt(String(rawCap).trim(), 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_UCW_MAINNET_MAW_CAP
  }
  return Math.floor(parsed)
}

/**
 * Computes Circle's estimated monthly UCW bill under the "All Included" tier (KB0010546),
 * including the 1,000 free MAW allowance and the $5.00 minimum billing waiver.
 */
export function estimateCircleUcwMonthlyBillUsd(
  activeWallets: number,
  options?: { rebated?: boolean }
): number {
  const safeCount = Math.max(0, Math.floor(activeWallets))
  const billable = Math.max(0, safeCount - CIRCLE_FREE_TIER_MAW_LIMIT)
  if (billable === 0) return 0
  const unitPrice = options?.rebated
    ? CIRCLE_ALL_INCLUDED_UNIT_PRICE_USD - CIRCLE_USDC_REBATE_USD
    : CIRCLE_ALL_INCLUDED_UNIT_PRICE_USD
  const gross = Number((billable * unitPrice).toFixed(4))
  return gross < CIRCLE_MIN_BILLING_THRESHOLD_USD ? 0 : Number(gross.toFixed(2))
}

/** Evaluates current Mainnet UCW MAW usage against the configured monthly cap. */
export function evaluateUcwMawBudget(
  activeWallets: number,
  cap: number = DEFAULT_UCW_MAINNET_MAW_CAP,
  monthKey: string = getCurrentUtcMonthKey()
): UcwMawBudgetSnapshot {
  const safeActive = Math.max(0, Math.floor(activeWallets))
  const safeCap = resolveUcwMainnetMawCap(cap)
  const remaining = Math.max(0, safeCap - safeActive)
  const status: UcwMawBudgetStatus =
    safeActive >= safeCap
      ? 'capped'
      : safeActive >= Math.ceil(safeCap * UCW_MAINNET_WARN_RATIO)
        ? 'warning'
        : 'ok'

  return {
    monthKey,
    activeWallets: safeActive,
    cap: safeCap,
    remaining,
    freeTierLimit: CIRCLE_FREE_TIER_MAW_LIMIT,
    effectiveZeroBillLimit: CIRCLE_EFFECTIVE_ZERO_BILL_MAW_STANDARD,
    status,
    estimatedBillUsd: estimateCircleUcwMonthlyBillUsd(safeActive),
  }
}

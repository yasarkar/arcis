// src/utils/swapAmountUtils.ts
//
// Shared rounding helpers for swap input amounts and MAX / quick-% actions.
//
// Balances and swap inputs are always FLOORED to the displayed precision. `toFixed()` rounds
// half-up, so `12.345678 USDC` used to display (and MAX-fill) as `12.35` — an amount larger than
// the wallet actually holds, which made swaps revert after the allowance check passed.

/** Floors a value to `places` decimals; never returns a value above the real amount. */
export function floorToPlaces(value: number, places: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  const factor = 10 ** places
  // Small epsilon absorbs binary float error (1.13 * 100 === 112.99999999999999) without ever
  // pushing a genuinely sub-integer value over the next step.
  return Math.floor(value * factor + 1e-6) / factor
}

/** A wallet balance's USD value, when both the amount and a price are available. */
export function getSwapBalanceUsd(balance?: string, price?: number): number | undefined {
  if (!balance?.trim() || price === undefined || !Number.isFinite(price) || price <= 0) return undefined
  const amount = Number(balance)
  const value = amount * price
  return Number.isFinite(value) && amount >= 0 ? value : undefined
}

export function sortSwapTokensByUsdValue<T extends { usdValue?: number }>(tokens: readonly T[]): T[] {
  return [...tokens].sort((a, b) => (b.usdValue ?? -1) - (a.usdValue ?? -1))
}

/**
 * Clamps a decimal input string to `maxDecimals` fractional digits (audit #13): `parseUnits`
 * throws on excess precision and that raw error used to leak into the quote panel.
 * Returns the (possibly truncated) value, or null when it is not a well-formed decimal number.
 */
export function clampDecimalInput(value: string, maxDecimals?: number): string | null {
  const normalized = String(value ?? '').replace(/,/g, '.')
  if (normalized === '') return ''
  if (!/^\d*\.?\d*$/.test(normalized)) return null
  if (maxDecimals === undefined || !Number.isFinite(maxDecimals) || maxDecimals < 0) return normalized

  const dot = normalized.indexOf('.')
  if (dot === -1) return normalized
  const fraction = normalized.slice(dot + 1)
  if (fraction.length <= maxDecimals) return normalized
  return normalized.slice(0, dot + 1 + maxDecimals)
}

/** Floors a quick-percentage selection (25/50/75/100) against the spendable cap. */
export function computeQuickAmount(cap: number, pct: number, places: number): number {
  if (!Number.isFinite(cap) || cap <= 0 || !Number.isFinite(pct) || pct <= 0) return 0
  const calculated = pct >= 100 ? cap : (cap * pct) / 100
  return floorToPlaces(calculated, places)
}

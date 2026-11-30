// src/services/x402/tradeExecutionThresholds.ts
// Single source of truth for Smart Trade & Execution Advisor risk thresholds and classifiers.
// Zero runtime dependencies so both Node API routes and browser UI bundles can share it cleanly.

export const HIGH_SLIPPAGE_THRESHOLD_PCT = 1.0
export const SEVERE_SLIPPAGE_THRESHOLD_PCT = 5.0
export const HIGH_RESERVE_EXPOSURE_THRESHOLD_PCT = 5.0
export const MODERATE_RESERVE_EXPOSURE_THRESHOLD_PCT = 2.0
export const TARGET_PER_BATCH_RESERVE_PCT = 2.5
export const MAX_RECOMMENDED_BATCHES = 10
export const HIGH_GAS_RATIO_THRESHOLD_PCT = 5.0

export type ReserveExposureBand = 'LOW' | 'MODERATE' | 'HIGH'
export type PriceImpactBand = 'LOW' | 'ELEVATED' | 'SEVERE'

/** Canonical reserve exposure classifier: <= 2% LOW, (2%, 5%] MODERATE, > 5% HIGH. */
export function classifyReserveExposure(pct: number): ReserveExposureBand {
  if (pct > HIGH_RESERVE_EXPOSURE_THRESHOLD_PCT) return 'HIGH'
  if (pct > MODERATE_RESERVE_EXPOSURE_THRESHOLD_PCT) return 'MODERATE'
  return 'LOW'
}

/** Canonical AMM/adverse price impact classifier: < 1% LOW, [1%, 5%) ELEVATED, >= 5% SEVERE. */
export function classifyPriceImpact(pct: number): PriceImpactBand {
  if (pct >= SEVERE_SLIPPAGE_THRESHOLD_PCT) return 'SEVERE'
  if (pct >= HIGH_SLIPPAGE_THRESHOLD_PCT) return 'ELEVATED'
  return 'LOW'
}

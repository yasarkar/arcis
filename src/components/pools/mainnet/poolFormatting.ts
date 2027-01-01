// src/components/pools/mainnet/poolFormatting.ts
// Single formatting contract for Arc Mainnet Earn & Borrow (Morpho, Aave V4, Veda).

export function formatProtocolLabel(protocol: string | null | undefined): string {
  const upper = String(protocol ?? '').trim().toUpperCase()
  if (upper === 'AAVE') return 'Aave V4'
  if (upper === 'MORPHO') return 'Morpho'
  if (upper === 'VEDA') return 'Veda'
  return String(protocol ?? '').trim() || '—'
}

export function formatTokenAmount(
  value: number | null | undefined,
  options?: { mode?: 'catalog' | 'position' }
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const mode = options?.mode ?? 'catalog'
  if (value === 0) return mode === 'position' ? '0.00' : '0'
  const sign = value < 0 ? '-' : ''
  const abs = Math.abs(value)
  if (abs < 0.000001) return `${sign}<0.000001`
  if (abs < 0.01) return `${sign}${abs.toFixed(6).replace(/\.?0+$/, '')}`
  if (abs < 1) return `${sign}${abs.toFixed(4).replace(/\.?0+$/, '')}`
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(2)}B`
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(2)}K`
  return `${sign}${abs.toFixed(2)}`
}

export function formatCompactAmount(value: number | null | undefined): string {
  return formatTokenAmount(value, { mode: 'catalog' })
}

export function formatPositionAmount(value: number | null | undefined): string {
  return formatTokenAmount(value, { mode: 'position' })
}

export function formatAssetAmount(
  value: number | null | undefined,
  symbol: string | null | undefined,
  options?: { mode?: 'catalog' | 'position' }
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const formatted = formatTokenAmount(value, options)
  const cleanSymbol = String(symbol ?? '').trim()
  return cleanSymbol && cleanSymbol !== '—' ? `${formatted} ${cleanSymbol}` : formatted
}

export function formatUsdValue(
  value: number | null | undefined,
  options?: { zeroAsNull?: boolean }
): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  if (value === 0) return options?.zeroAsNull ? null : '$0.00'
  const sign = value < 0 ? '-' : ''
  const abs = Math.abs(value)
  if (abs < 0.01) return `${sign}<$0.01`
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(2)}K`
  return `${sign}$${abs.toFixed(2)}`
}

export function formatCompactUsd(value: number | null | undefined): string {
  return formatUsdValue(value) ?? '—'
}

export function formatCompactUsdBadge(
  value: number | null | undefined,
  options?: { hideZero?: boolean }
): string | null {
  return formatUsdValue(value, { zeroAsNull: options?.hideZero ?? true })
}

export function formatSignedUsdBadge(value: number | null | undefined): string | null {
  return formatUsdValue(value)
}

export function formatHealthFactor(
  hf: number | null | undefined,
  options?: { suffix?: string }
): string {
  if (hf === null || hf === undefined || !Number.isFinite(hf)) return '—'
  const suffix = options?.suffix ?? ''
  if (hf > 99) return `>99${suffix}`
  return `${hf.toFixed(2)}${suffix}`
}

export function formatRatePct(decimalRatio: number | null | undefined, digits = 2): string {
  if (decimalRatio === null || decimalRatio === undefined || !Number.isFinite(decimalRatio)) return '—'
  return `${(decimalRatio * 100).toFixed(digits)}%`
}

export function formatApyPct(decimalApy: number | null | undefined): string {
  return formatRatePct(decimalApy, 2)
}

export function formatTrimmedPct(decimalRatio: number | null | undefined): string {
  if (decimalRatio === null || decimalRatio === undefined || !Number.isFinite(decimalRatio)) return '—'
  return `${Number((decimalRatio * 100).toFixed(2))}%`
}

export function formatCollateralFactorRange(
  collaterals: readonly { collateralFactor?: number | null }[]
): string {
  const values = collaterals
    .map((c) => c.collateralFactor)
    .filter((cf): cf is number => cf !== null && cf !== undefined && Number.isFinite(cf) && cf > 0)
  if (values.length === 0) return '—'
  const min = Math.min(...values)
  const max = Math.max(...values)
  if (Math.abs(max - min) < 1e-6) return formatRatePct(min, 2)
  return `${formatRatePct(min, 2)} – ${formatRatePct(max, 2)}`
}

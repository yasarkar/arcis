// src/components/marketplace/marketplaceDesign.ts
// Centralized DESIGN.md semantic status palette, status classifiers, and token/chain
// metadata extractors for Arcis AI Services (Aave Luxury + Arc Blockchain Obsidian).

import {
  classifyPriceImpact,
  classifyReserveExposure,
} from '../../services/x402/tradeExecutionThresholds'
import type { x402ExecutionResult, x402Service } from '../../types/marketplace'
import type { X402FailureDiagnosis } from '../../utils/x402FailureDiagnosis'

export type MarketplaceStatusTone = 'success' | 'error' | 'cancelled' | 'info' | 'pending'

export interface StatusToneStyle {
  tone: MarketplaceStatusTone
  fg: string
  accent: string
  dot: string
  bg: string
  border: string
  glow: string
  pillBg: string
  pillBorder: string
}

/**
 * Institutional Obsidian + Indigo/Aave Purple monochromatic status palette.
 * Avoids eye-fatiguing neon green, bright orange, and stark red surface fills;
 * communicates status through subtle indigo/slate hierarchy and 6px muted dots.
 */
export const STATUS_TONES: Record<MarketplaceStatusTone, StatusToneStyle> = {
  success: {
    tone: 'success',
    fg: '#c4c2ff',
    accent: 'var(--purple-1, #9896ff)',
    dot: '#818cf8',
    bg: 'rgba(99, 102, 241, 0.08)',
    border: 'rgba(152, 150, 255, 0.24)',
    glow: 'rgba(99, 102, 241, 0.14)',
    pillBg: 'rgba(99, 102, 241, 0.14)',
    pillBorder: 'rgba(152, 150, 255, 0.30)',
  },
  error: {
    tone: 'error',
    fg: '#e8ced3',
    accent: '#d898a2',
    dot: '#e88c8c',
    bg: 'rgba(22, 25, 38, 0.82)',
    border: 'rgba(232, 140, 140, 0.24)',
    glow: 'rgba(232, 140, 140, 0.08)',
    pillBg: 'rgba(22, 25, 38, 0.94)',
    pillBorder: 'rgba(232, 140, 140, 0.26)',
  },
  cancelled: {
    tone: 'cancelled',
    fg: '#dcd9f8',
    accent: '#b4b0e6',
    dot: '#c9b896',
    bg: 'rgba(22, 25, 38, 0.76)',
    border: 'rgba(152, 150, 255, 0.22)',
    glow: 'rgba(99, 102, 241, 0.10)',
    pillBg: 'rgba(22, 25, 38, 0.92)',
    pillBorder: 'rgba(152, 150, 255, 0.24)',
  },
  info: {
    tone: 'info',
    fg: 'var(--secondary-colors--static-ether, #d5e0e7)',
    accent: 'var(--secondary-colors--sky-sync, #acc6e9)',
    dot: '#acc6e9',
    bg: 'rgba(15, 17, 26, 0.72)',
    border: 'rgba(152, 150, 255, 0.16)',
    glow: 'rgba(47, 87, 140, 0.12)',
    pillBg: 'rgba(22, 25, 38, 0.88)',
    pillBorder: 'rgba(152, 150, 255, 0.20)',
  },
  pending: {
    tone: 'pending',
    fg: 'var(--purple-8, #e5e5ff)',
    accent: '#818cf8',
    dot: '#6366f1',
    bg: 'rgba(99, 102, 241, 0.10)',
    border: 'rgba(152, 150, 255, 0.28)',
    glow: 'rgba(99, 102, 241, 0.16)',
    pillBg: 'rgba(99, 102, 241, 0.16)',
    pillBorder: 'rgba(152, 150, 255, 0.34)',
  },
}

export function getStatusToneStyle(tone: MarketplaceStatusTone): StatusToneStyle {
  return STATUS_TONES[tone] ?? STATUS_TONES.info
}

export interface ServiceStatusMeta {
  tone: MarketplaceStatusTone
  heading: string
  badgeLabel: string
}

/**
 * Maps an x402 service payload `status` to its headline, semantic tone, and compact badge label.
 * Portfolio reports always keep `PORTFOLIO ANALYSIS REPORT`; REPORT_READY keeps `ANALYSIS REPORT`.
 * UNAVAILABLE and INVALID_ADDRESS return null (UNAVAILABLE will use a dedicated cross-service modal;
 * INVALID_ADDRESS is enforced upfront during Configure validation).
 */
export function resolveServiceStatusMeta(status: string | null | undefined): ServiceStatusMeta | null {
  if (!status || typeof status !== 'string') return null
  const upper = status.trim().toUpperCase()
  if (!upper) return null

  if (upper === 'UNAVAILABLE' || upper === 'INVALID_ADDRESS') {
    return null
  }
  if (upper === 'PORTFOLIO_ANALYZED') {
    return { tone: 'success', heading: 'PORTFOLIO ANALYSIS REPORT', badgeLabel: 'Verified Read' }
  }
  if (upper === 'REPORT_READY') {
    return { tone: 'success', heading: 'ANALYSIS REPORT', badgeLabel: 'Verified Read' }
  }
  if (upper === 'ROUTE_OPTIMIZED') {
    return { tone: 'success', heading: 'ROUTE OPTIMIZED', badgeLabel: 'Optimal Route' }
  }
  if (upper === 'OPPORTUNITY_DETECTED') {
    return { tone: 'success', heading: 'OPPORTUNITY DETECTED', badgeLabel: 'Target Met' }
  }
  if (upper === 'QUOTE_READY') {
    return { tone: 'success', heading: 'QUOTE READY', badgeLabel: 'Live Quote' }
  }
  if (upper === 'LIVE' || upper === 'ANALYSIS_COMPLETE') {
    return { tone: 'success', heading: upper.replace(/_/g, ' '), badgeLabel: 'Live Read' }
  }
  if (upper === 'VAULT_READ') {
    return { tone: 'info', heading: 'VAULT READ', badgeLabel: 'On-Chain State' }
  }
  if (upper === 'SPREAD_BELOW_THRESHOLD') {
    return { tone: 'info', heading: 'NO OPPORTUNITY', badgeLabel: 'Below Target' }
  }
  if (upper === 'VAULT_EMPTY' || upper === 'NO_POSITION') {
    return {
      tone: 'info',
      heading: upper.replace(/_/g, ' '),
      badgeLabel: 'Advisory Info',
    }
  }
  if (upper === 'PARTIAL' || upper === 'STALE') {
    return {
      tone: 'cancelled',
      heading: upper.replace(/_/g, ' '),
      badgeLabel: upper === 'STALE' ? 'Stale Read' : 'Partial Data',
    }
  }
  return { tone: 'info', heading: upper.replace(/_/g, ' '), badgeLabel: 'Report Info' }
}

/**
 * Maps institutional RiskRegister severity to DESIGN.md semantic status tones.
 */
export function resolveRiskSeverityTone(severity: unknown): MarketplaceStatusTone {
  const s = String(severity ?? 'INFO').toUpperCase()
  if (s === 'CRITICAL' || s === 'HIGH') return 'error'
  if (s === 'MEDIUM') return 'cancelled'
  return 'info'
}

const RISK_SEVERITY_RANK: Record<string, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
  INFO: 0,
}

/** Returns the risk-register entry with the highest severity (CRITICAL > HIGH > MEDIUM > LOW > INFO). */
export function pickHighestSeverityEntry<T extends { severity?: unknown }>(entries: T[]): T | null {
  let best: T | null = null
  let bestRank = -1
  for (const entry of entries) {
    const rank = RISK_SEVERITY_RANK[String(entry?.severity ?? 'INFO').toUpperCase()] ?? 0
    if (rank > bestRank) {
      bestRank = rank
      best = entry
    }
  }
  return best
}

const USER_CANCEL_PATTERN = /cancel|canceled by user|cancelled by user|user rejected|user denied|rejected the request/i

export function isUserCanceledMessage(message?: string | null): boolean {
  return typeof message === 'string' && USER_CANCEL_PATTERN.test(message)
}

export interface FailurePresentation {
  tone: MarketplaceStatusTone
  badgeLabel: string
  defaultTitle: string
}

/**
 * Separates user cancellations and uncharged voided calls (Blockstream Gold / Cancelled)
 * from true technical/settlement errors (Obsidian Crimson / Error) and wallet scope notices (Sky Sync / Info).
 */
export function resolveFailurePresentation(
  diagnosis: X402FailureDiagnosis | null,
  result: Pick<x402ExecutionResult, 'error' | 'costUsdc'>
): FailurePresentation {
  const charged = diagnosis ? diagnosis.charged : (result.costUsdc ?? 0) > 0
  if (isUserCanceledMessage(result.error) || isUserCanceledMessage(diagnosis?.detail)) {
    return {
      tone: 'cancelled',
      badgeLabel: 'Cancelled · No charge',
      defaultTitle: 'Request Cancelled',
    }
  }
  if (diagnosis?.kind === 'payer_unsupported') {
    return {
      tone: 'info',
      badgeLabel: 'Wallet Scope · No charge',
      defaultTitle: 'Wallet Signature Required',
    }
  }
  if (
    !charged &&
    (diagnosis?.kind === 'payment_voided' ||
      diagnosis?.kind === 'model_budget' ||
      diagnosis?.kind === 'measurement_missing')
  ) {
    return {
      tone: 'cancelled',
      badgeLabel: 'Voided · No charge',
      defaultTitle: 'Call Voided',
    }
  }
  return {
    tone: 'error',
    badgeLabel: charged ? 'Execution Failed' : 'Failed · No charge',
    defaultTitle: 'Execution Error',
  }
}

const KNOWN_SYMBOL_CANONICAL: Record<string, string> = {
  USDC: 'USDC',
  EURC: 'EURC',
  WETH: 'WETH',
  ETH: 'ETH',
  CIRBTC: 'cirBTC',
  BTC: 'cirBTC',
  WBTC: 'cirBTC',
  'AF-USDC': 'af-USDC',
  AFUSDC: 'af-USDC',
  SOL: 'SOL',
  AVAX: 'AVAX',
  POL: 'POL',
  MATIC: 'POL',
  SEI: 'SEI',
  PHRS: 'PHRS',
  OKB: 'OKB',
  XPL: 'XPL',
}

const TOKEN_MATCH_REGEX = /\b(af-USDC|cirBTC|USDC|EURC|wETH|WETH|ETH|WBTC|BTC)\b/gi

/**
 * Extracts canonical Arcis token symbols in display order from any label, pair, or route string.
 */
export function extractTokenSymbols(text: string | null | undefined, maxCount = 6): string[] {
  if (!text || typeof text !== 'string') return []
  const found: string[] = []
  const seen = new Set<string>()
  const matches = text.match(TOKEN_MATCH_REGEX)
  if (!matches) return []
  for (const raw of matches) {
    const canonical = KNOWN_SYMBOL_CANONICAL[raw.toUpperCase()] ?? raw
    const key = canonical.toUpperCase()
    if (!seen.has(key)) {
      seen.add(key)
      found.push(canonical)
      if (found.length >= maxCount) break
    }
  }
  return found
}

/**
 * Parses a route path like "USDC → EURC → WETH" preserving repeated hops in exact order.
 */
export function parseRouteTokenSequence(path: string | null | undefined): string[] {
  if (!path || typeof path !== 'string') return []
  const parts = path
    .split(/\s*(?:→|->|\/)\s*/)
    .map((p) => p.trim())
    .filter(Boolean)
  const resolved: string[] = []
  for (const part of parts) {
    const upper = part.toUpperCase()
    if (KNOWN_SYMBOL_CANONICAL[upper]) {
      resolved.push(KNOWN_SYMBOL_CANONICAL[upper])
    } else {
      const inner = extractTokenSymbols(part, 1)
      if (inner.length > 0) resolved.push(inner[0])
    }
  }
  return resolved
}

const SERVICE_TOKEN_PRESETS: Record<string, string[]> = {
  'arc-deep-liquidity-slippage-optimizer': ['USDC', 'EURC', 'WETH', 'cirBTC'],
  'arc-cross-dex-arbitrage-sentinel': ['USDC', 'EURC', 'WETH', 'cirBTC'],
  'arc-gateway-fee-route-scout': ['USDC', 'EURC', 'WETH', 'cirBTC'],
  'arc-portfolio-risk-exposure': ['USDC', 'EURC', 'WETH', 'cirBTC'],
  'arc-cross-chain-gateway-flow-indexer': ['USDC'],
}

/**
 * Returns the primary token symbols a service operates on, for catalog cards and headers.
 */
export function getServiceTokenSymbols(service: x402Service): string[] {
  if (SERVICE_TOKEN_PRESETS[service.id]) {
    return SERVICE_TOKEN_PRESETS[service.id]
  }
  const combined: string[] = []
  const seen = new Set<string>()
  const push = (sym: string) => {
    const key = sym.toUpperCase()
    if (!seen.has(key)) {
      seen.add(key)
      combined.push(sym)
    }
  }
  for (const field of service.ui?.form ?? []) {
    for (const opt of field.options ?? []) {
      for (const sym of extractTokenSymbols(`${opt.value} ${opt.label}`, 4)) {
        push(sym)
      }
    }
  }
  for (const sym of extractTokenSymbols(`${service.name} ${service.tagline} ${service.description}`, 4)) {
    push(sym)
  }
  if (combined.length === 0) push('USDC')
  return combined.slice(0, 4)
}

/**
 * Infers a coin icon symbol for a KPI metric key when the metric is explicitly USDC-denominated.
 */
export function inferMetricTokenSymbol(metricKey: string): string | null {
  if (/usdc$/i.test(metricKey) || metricKey === 'tvlUsdc' || metricKey === 'sharePriceUsdc') {
    return 'USDC'
  }
  if (/eurc$/i.test(metricKey)) return 'EURC'
  if (/weth$/i.test(metricKey)) return 'WETH'
  if (/cirbtc$/i.test(metricKey)) return 'cirBTC'
  return null
}

/**
 * Infers an optional semantic tone for a numeric KPI card based on key and numeric value.
 */
export function inferMetricAccentTone(
  metricKey: string,
  numericValue: number
): MarketplaceStatusTone | null {
  if (
    metricKey === 'estimatedProfitUsdc' ||
    metricKey === 'netProfitUsdc' ||
    metricKey === 'netProfitPct' ||
    metricKey === 'savingsUsdc' ||
    metricKey === 'pendingYieldUsdc' ||
    metricKey === 'unrealizedYieldUsdc' ||
    metricKey === 'totalPendingLpFeesUsd' ||
    metricKey === 'totalHarvestableYieldAndFeesUsd' ||
    metricKey === 'apy' ||
    metricKey === 'yieldApy'
  ) {
    return numericValue > 0 ? 'success' : null
  }
  if (metricKey === 'grossInflowUsdc') {
    return numericValue > 0 ? 'success' : 'info'
  }
  if (metricKey === 'grossOutflowUsdc') {
    return numericValue > 0 ? 'cancelled' : 'info'
  }
  if (metricKey === 'netUsdcInflowUsdc') {
    if (numericValue > 0) return 'success'
    if (numericValue < 0) return 'cancelled'
    return 'info'
  }
  if (
    metricKey === 'overallPriceImpactPct' ||
    metricKey === 'priceImpactPct' ||
    metricKey === 'ammPriceImpactPct'
  ) {
    const band = classifyPriceImpact(numericValue)
    if (band === 'SEVERE') return 'error'
    if (band === 'ELEVATED') return 'cancelled'
    return 'success'
  }
  if (metricKey === 'concentrationPct') {
    if (numericValue >= 75) return 'error'
    if (numericValue > 50) return 'cancelled'
    return 'success'
  }
  if (metricKey === 'stablecoinSharePct') {
    if (numericValue < 25) return 'cancelled'
    if (numericValue < 50) return 'info'
    return 'success'
  }
  if (metricKey === 'tradeReserveExposurePct') {
    const band = classifyReserveExposure(numericValue)
    if (band === 'HIGH') return 'error'
    if (band === 'MODERATE') return 'cancelled'
    return 'success'
  }
  return null
}

export interface PortfolioHealthRatingBreakdown {
  concentrationPenalty: number
  stablecoinPenalty: number
  volatileLpPenalty: number
  vaultHealthPenalty: number
  rpcReadPenalty: number
  unpricedPenalty: number
  partialReadPenalty: number
  emptyPortfolioPenalty: number
}

export interface PortfolioHealthRating {
  rating: number
  maxRating: 5
  reason: string
  deductions: string[]
  tooltip: string
  breakdown: PortfolioHealthRatingBreakdown
}

/**
 * Deterministic 1.0–5.0 star portfolio health & data completeness rating computed strictly from
 * measured portfolio report fields (`concentrationPct`, `stablecoinSharePct`, LP volatile share,
 * vault health, `report.coverage`, and DATA_QUALITY / NO_BALANCES findings).
 */
export function resolvePortfolioHealthRating(
  data: Record<string, any> | null | undefined,
  riskRegister: Array<Record<string, any>> = []
): PortfolioHealthRating | null {
  if (!data || typeof data !== 'object') return null

  const findRisk = (id: string) =>
    riskRegister.find((entry) => String(entry?.id ?? '').toUpperCase() === id)
  const hasRisk = (id: string) => Boolean(findRisk(id))

  const statusUpper = typeof data.status === 'string' ? data.status.trim().toUpperCase() : ''
  const totalUsd = typeof data.totalUsd === 'number' && Number.isFinite(data.totalUsd) ? data.totalUsd : null
  const concentrationPct =
    typeof data.concentrationPct === 'number' && Number.isFinite(data.concentrationPct)
      ? data.concentrationPct
      : null
  const stablecoinSharePct =
    typeof data.stablecoinSharePct === 'number' && Number.isFinite(data.stablecoinSharePct)
      ? data.stablecoinSharePct
      : null

  // 1. Single-asset concentration penalty (aligned with portfolioRisk.ts: >50% MEDIUM, >=75% HIGH)
  let concentrationPenalty = 0
  if (concentrationPct !== null) {
    if (concentrationPct >= 75) concentrationPenalty = 1.5
    else if (concentrationPct > 50) concentrationPenalty = 0.5
  }

  // 2. Stablecoin reserve cushion penalty (<50% LOW, <25% MEDIUM)
  let stablecoinPenalty = 0
  if (stablecoinSharePct !== null) {
    if (stablecoinSharePct < 25) stablecoinPenalty = 1.0
    else if (stablecoinSharePct < 50) stablecoinPenalty = 0.5
  }

  // 3. Volatile AMM LP impermanent loss exposure (>=30% of portfolio in volatile pools)
  let volatileLpPenalty = 0
  const ilRisk = findRisk('LP_IMPERMANENT_LOSS_EXPOSURE')
  if (ilRisk) {
    if (String(ilRisk.severity ?? '').toUpperCase() === 'MEDIUM') {
      volatileLpPenalty = 0.5
    }
  } else if (totalUsd !== null && totalUsd > 0 && Array.isArray(data.defiPositions?.lpPools)) {
    const volatileLpUsd = (data.defiPositions.lpPools as Array<Record<string, any>>)
      .filter((pool) => pool?.isVolatile && typeof pool.valueUsd === 'number' && Number.isFinite(pool.valueUsd))
      .reduce((sum, pool) => sum + (pool.valueUsd as number), 0)
    if ((volatileLpUsd / totalUsd) * 100 >= 30) {
      volatileLpPenalty = 0.5
    }
  }

  // 4. Vault principal impairment
  const vaultHealthPenalty = hasRisk('PRINCIPAL_IMPAIRMENT') ? 1.0 : 0

  // 5. Data completeness & live oracle pricing coverage
  const coverageState = String(data.report?.coverage?.state ?? '').toUpperCase()
  const rpcReadPenalty = hasRisk('BALANCE_READ_FAILED') || coverageState === 'INSUFFICIENT' ? 1.5 : 0
  const unpricedPenalty =
    hasRisk('PRICE_UNAVAILABLE') ||
    (Array.isArray(data.holdings) &&
      data.holdings.some(
        (h: any) =>
          typeof h?.balance === 'number' &&
          Number.isFinite(h.balance) &&
          h.balance > 0 &&
          h.valueUsd === null
      ))
      ? 1.0
      : 0
  const partialReadPenalty =
    rpcReadPenalty === 0 &&
    (hasRisk('GATEWAY_BALANCE_UNAVAILABLE') ||
      statusUpper === 'PARTIAL' ||
      coverageState === 'PARTIAL')
      ? 0.5
      : 0

  // 6. Empty wallet / zero active holdings guard (avoid showing 5.0/5 when no balances exist)
  const hasRewards = hasRisk('UNCLAIMED_DEFI_REWARDS')
  const emptyPortfolioPenalty =
    hasRisk('NO_BALANCES') || (totalUsd === 0 && !hasRewards && rpcReadPenalty === 0 && unpricedPenalty === 0)
      ? 2.0
      : 0

  const raw =
    5.0 -
    (concentrationPenalty +
      stablecoinPenalty +
      volatileLpPenalty +
      vaultHealthPenalty +
      rpcReadPenalty +
      unpricedPenalty +
      partialReadPenalty +
      emptyPortfolioPenalty)

  const rating = Math.round(Math.min(5, Math.max(1, raw)) * 2) / 2

  const deductionEntries: Array<[number, string]> = [
    [concentrationPenalty, 'Concentration'],
    [stablecoinPenalty, 'Low stablecoins'],
    [volatileLpPenalty, 'Volatile LP IL'],
    [vaultHealthPenalty, 'Vault impairment'],
    [rpcReadPenalty, 'RPC read gap'],
    [unpricedPenalty, 'Unpriced assets'],
    [partialReadPenalty, 'Partial coverage'],
    [emptyPortfolioPenalty, 'No active holdings'],
  ]
  const deductions = deductionEntries
    .filter(([penalty]) => penalty > 0)
    .map(([penalty, label]) => `${label} (-${penalty.toFixed(1)})`)

  let reason: string
  if (emptyPortfolioPenalty > 0) {
    reason = 'No active on-chain balances or DeFi positions were detected across inspected networks.'
  } else if (rpcReadPenalty > 0 || unpricedPenalty > 0 || partialReadPenalty > 0) {
    reason =
      totalUsd === null
        ? 'Total USD valuation is withheld until all required RPC reads and live oracle prices succeed.'
        : 'Score reflects partial on-chain read coverage alongside measured portfolio exposure.'
  } else if (deductions.length === 0) {
    reason = 'Balanced asset allocation, >=50% stablecoin cushion, and complete on-chain read coverage.'
  } else {
    reason = 'Score reflects measured asset concentration, stablecoin reserves, and DeFi LP exposure.'
  }

  const tooltip =
    deductions.length > 0
      ? `${rating.toFixed(1)}/5 (${deductions.join(', ')}): ${reason}`
      : `${rating.toFixed(1)}/5 — ${reason}`

  return {
    rating,
    maxRating: 5,
    reason,
    deductions,
    tooltip,
    breakdown: {
      concentrationPenalty,
      stablecoinPenalty,
      volatileLpPenalty,
      vaultHealthPenalty,
      rpcReadPenalty,
      unpricedPenalty,
      partialReadPenalty,
      emptyPortfolioPenalty,
    },
  }
}

export interface GatewayFlowRatingBreakdown {
  outflowScanPenalty: number
  stalePenalty: number
  partialWindowPenalty: number
  concentrationPenalty: number
  dormantPenalty: number
}

export interface GatewayFlowRating {
  rating: number
  maxRating: 5
  reason: string
  deductions: string[]
  tooltip: string
  breakdown: GatewayFlowRatingBreakdown
}

/**
 * Deterministic 1.0–5.0 star data-quality & flow-completeness score for Cross-Chain Gateway
 * Flow Monitor, computed strictly from measured read coverage, freshness, and flow findings.
 */
export function resolveGatewayFlowRating(
  data: Record<string, any> | null | undefined,
  riskRegister: Array<Record<string, any>> = []
): GatewayFlowRating | null {
  if (!data || typeof data !== 'object') return null

  const statusUpper = typeof data.status === 'string' ? data.status.trim().toUpperCase() : ''
  if (statusUpper === 'UNAVAILABLE' || statusUpper === 'EXAMPLE') return null

  const hasRisk = (id: string) =>
    riskRegister.some((entry) => String(entry?.id ?? '').toUpperCase() === id)

  const outflowScanPenalty =
    data.grossOutflowUsdc === null || hasRisk('OUTFLOW_SCAN_FAILED') ? 1.5 : 0
  const stalePenalty = statusUpper === 'STALE' || hasRisk('GATEWAY_FLOW_STALE') ? 1.0 : 0

  let partialWindowPenalty = 0
  if (data.window?.partialWindow === true || hasRisk('WINDOW_COVERAGE_PARTIAL')) {
    const reqSec =
      typeof data.window?.requestedSeconds === 'number' && data.window.requestedSeconds > 0
        ? data.window.requestedSeconds
        : null
    const covSec =
      typeof data.window?.coveredSeconds === 'number' && Number.isFinite(data.window.coveredSeconds)
        ? data.window.coveredSeconds
        : null
    const pct =
      reqSec !== null && covSec !== null
        ? Math.max(0, Math.min(100, (covSec / reqSec) * 100))
        : typeof data.report?.coverage?.coveragePct === 'number'
          ? data.report.coverage.coveragePct
          : 50
    if (pct < 50) partialWindowPenalty = 1.5
    else if (pct < 90) partialWindowPenalty = 1.0
    else partialWindowPenalty = 0.5
  }

  const concentrationPenalty = hasRisk('SINGLE_SOURCE_CONCENTRATION') ? 0.5 : 0
  const dormantPenalty =
    outflowScanPenalty === 0 &&
    stalePenalty === 0 &&
    partialWindowPenalty === 0 &&
    hasRisk('NO_GATEWAY_ACTIVITY')
      ? 0.5
      : 0

  const raw =
    5.0 -
    (outflowScanPenalty +
      stalePenalty +
      partialWindowPenalty +
      concentrationPenalty +
      dormantPenalty)
  const rating = Math.round(Math.min(5, Math.max(1, raw)) * 2) / 2

  const deductionEntries: Array<[number, string]> = [
    [outflowScanPenalty, 'Outflow scan missing'],
    [stalePenalty, 'Stale replay'],
    [partialWindowPenalty, 'Partial coverage'],
    [concentrationPenalty, 'Source concentration'],
    [dormantPenalty, 'Dormant window'],
  ]
  const deductions = deductionEntries
    .filter(([penalty]) => penalty > 0)
    .map(([penalty, label]) => `${label} (-${penalty.toFixed(1)})`)

  let reason: string
  if (outflowScanPenalty > 0) {
    reason = 'Outbound GatewayBurned scan failed, so gross outflow and net USDC flow are withheld.'
  } else if (stalePenalty > 0) {
    reason = 'Live refresh failed; figures replay the last verified on-chain snapshot within the stale window.'
  } else if (partialWindowPenalty > 0) {
    reason = 'Scanned blocks covered only part of the requested timeframe; totals reflect the covered span only.'
  } else if (dormantPenalty > 0) {
    reason = 'Both mint and burn scans succeeded with zero Gateway transfers observed in this window.'
  } else if (concentrationPenalty > 0) {
    reason = 'Complete mint and burn coverage verified; inflows were concentrated in one source domain.'
  } else {
    reason = 'Complete live Arc L1 mint and burn coverage with verified source-domain attribution.'
  }

  const tooltip =
    deductions.length > 0
      ? `${rating.toFixed(1)}/5 (${deductions.join(', ')}): ${reason}`
      : `${rating.toFixed(1)}/5 — ${reason}`

  return {
    rating,
    maxRating: 5,
    reason,
    deductions,
    tooltip,
    breakdown: {
      outflowScanPenalty,
      stalePenalty,
      partialWindowPenalty,
      concentrationPenalty,
      dormantPenalty,
    },
  }
}

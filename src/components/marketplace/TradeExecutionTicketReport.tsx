// src/components/marketplace/TradeExecutionTicketReport.tsx
// Zero-Fluff Execution Ticket for Smart Trade & Execution Advisor (`arc-deep-liquidity-slippage-optimizer`).
// Styled with the Arcis USDC Liquid Meridian design system (`--v2-*` tokens).

import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import { useState } from 'react'
import type { CopilotUcwHandlers } from '../../services/copilot/copilotCommon'
import { soundService } from '../../services/soundService'
import { formatRatingDeductions, resolveTradeExecutionVerdict } from '../../services/x402/tradeExecutionAdvisor'
import {
  classifyPriceImpact,
  classifyReserveExposure,
  HIGH_RESERVE_EXPOSURE_THRESHOLD_PCT,
  MAX_RECOMMENDED_BATCHES,
} from '../../services/x402/tradeExecutionThresholds'
import type { ActionableSignalPayload, TabNavigationOptions } from '../../types/marketplace'
import { PortfolioAssetIcon } from '../portfolio/PortfolioAssetIcon'
import {
  extractTokenSymbols,
  getStatusToneStyle,
  pickHighestSeverityEntry,
  resolveRiskSeverityTone,
  STATUS_TONES,
  type MarketplaceStatusTone,
  type StatusToneStyle,
} from './marketplaceDesign'
import { ExecutionStarRating, TokenIconBadge, TokenPairIcons } from './MarketplaceVisualPrimitives'
import ServiceActionCard from './ServiceActionCard'

interface TradeExecutionTicketReportProps {
  data: Record<string, any>
  actionablePayload?: ActionableSignalPayload
  walletAddress?: string
  walletConnected?: boolean
  ucwHandlers?: CopilotUcwHandlers
  onNavigateTab?: (tab: string, options?: TabNavigationOptions) => void
}

function formatRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '—'
  if (rate < 0.001) return rate.toLocaleString('en-US', { maximumFractionDigits: 6 })
  if (rate < 1) return rate.toLocaleString('en-US', { maximumFractionDigits: 6 })
  return rate.toLocaleString('en-US', { maximumFractionDigits: 4 })
}

function formatGasUsdc(gas: number): string {
  if (!Number.isFinite(gas)) return '—'
  if (gas > 0 && gas < 0.01) {
    return `${gas.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })} USDC`
  }
  return `${gas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`
}

function formatShortGasUsdc(gas: number): string {
  if (!Number.isFinite(gas)) return '—'
  return gas > 0 && gas < 0.01 ? `${gas.toFixed(4)} USDC` : `${gas.toFixed(2)} USDC`
}

function formatCompactAmount(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value >= 100) return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (value >= 0.1) return value.toLocaleString('en-US', { maximumFractionDigits: 4 })
  return value.toLocaleString('en-US', { maximumFractionDigits: 6 })
}

export function extractAuditMetric(entry: any): string | null {
  const ev = entry?.evidence && typeof entry.evidence === 'object' ? entry.evidence : null
  if (!ev) return null
  if (typeof ev.tradeReserveExposurePct === 'number') return `${ev.tradeReserveExposurePct.toFixed(2)}%`
  if (typeof ev.gasCostPct === 'number') return `${ev.gasCostPct.toFixed(1)}%`
  if (typeof ev.twoHopOutputGainPct === 'number' && ev.twoHopOutputGainPct > 0) {
    return `+${ev.twoHopOutputGainPct.toFixed(2)}%`
  }
  if (typeof ev.ammPriceImpactPct === 'number' && typeof ev.priceImpactPct === 'number') {
    return `${Math.max(ev.ammPriceImpactPct, ev.priceImpactPct).toFixed(2)}%`
  }
  if (typeof ev.ammPriceImpactPct === 'number') return `${ev.ammPriceImpactPct.toFixed(2)}%`
  if (typeof ev.priceImpactPct === 'number') return `${ev.priceImpactPct.toFixed(2)}%`
  return null
}

function getAmmImpactTone(pct: number): StatusToneStyle {
  const band = classifyPriceImpact(pct)
  return getStatusToneStyle(band === 'SEVERE' ? 'error' : band === 'ELEVATED' ? 'cancelled' : 'success')
}

function resolveSignalValueColor(tone: StatusToneStyle | null, fallback = 'var(--v2-ink)'): string {
  if (!tone) return fallback
  return tone.fg
}

const AUDIT_ROW_SURFACES: Record<MarketplaceStatusTone, { bg: string; border: string }> = {
  error: { bg: 'var(--v2-danger-soft)', border: 'rgba(200, 30, 30, 0.22)' },
  cancelled: { bg: 'var(--v2-testnet-soft)', border: 'rgba(163, 81, 10, 0.22)' },
  success: { bg: 'var(--v2-mainnet-soft)', border: 'rgba(12, 138, 97, 0.22)' },
  info: { bg: 'var(--v2-canvas)', border: 'var(--v2-border)' },
  pending: { bg: 'var(--v2-accent-soft)', border: 'rgba(11, 83, 191, 0.22)' },
}

export default function TradeExecutionTicketReport({
  data,
  actionablePayload,
  walletAddress,
  walletConnected,
  ucwHandlers,
  onNavigateTab,
}: TradeExecutionTicketReportProps) {
  const [auditOpen, setAuditOpen] = useState(false)

  const fromSym =
    typeof data.fromToken === 'string'
      ? data.fromToken
      : extractTokenSymbols(String(data.inputAmount || ''), 1)[0] || 'USDC'
  const toSym =
    typeof data.toToken === 'string'
      ? data.toToken
      : extractTokenSymbols(String(data.expectedOutput || ''), 1)[0] || 'WETH'

  const recommendedHops: 1 | 2 = data.recommendedHops === 2 ? 2 : 1
  const twoHopGainPct =
    typeof data.twoHopOutputGainPct === 'number' && Number.isFinite(data.twoHopOutputGainPct)
      ? data.twoHopOutputGainPct
      : 0

  const ammImpact = typeof data.ammPriceImpactPct === 'number' ? data.ammPriceImpactPct : null
  const poolFee = typeof data.poolFeePct === 'number' ? data.poolFeePct : null
  const signedOracle = typeof data.signedPriceImpactPct === 'number' ? data.signedPriceImpactPct : null
  const reserveExp = typeof data.tradeReserveExposurePct === 'number' ? data.tradeReserveExposurePct : null
  const poolReserveUsd =
    typeof data.poolReserveUsdc === 'number'
      ? data.poolReserveUsdc
      : typeof data.flashReserveDepthUsdc === 'number'
        ? data.flashReserveDepthUsdc
        : null
  const estGas = typeof data.estimatedGasCostUsdc === 'number' ? data.estimatedGasCostUsdc : null
  const execRate = typeof data.effectiveExecutionPrice === 'number' ? data.effectiveExecutionPrice : null
  const minGuaranteed = typeof data.minGuaranteedOutput === 'string' ? data.minGuaranteedOutput : null

  const executionSizing =
    data.executionSizing && typeof data.executionSizing === 'object' && !Array.isArray(data.executionSizing)
      ? (data.executionSizing as Record<string, any>)
      : null
  const batchCount =
    typeof executionSizing?.recommendedBatchCount === 'number' && executionSizing.recommendedBatchCount > 1
      ? executionSizing.recommendedBatchCount
      : 1
  const isSplitRecommended = batchCount > 1
  const slippagePct =
    typeof executionSizing?.suggestedMaxSlippagePct === 'number'
      ? executionSizing.suggestedMaxSlippagePct
      : 0.5
  const slippageClampedFrom =
    typeof executionSizing?.slippageClampedFromPct === 'number' &&
    Number.isFinite(executionSizing.slippageClampedFromPct)
      ? executionSizing.slippageClampedFromPct
      : null

  const routeComparison: any[] = Array.isArray(data.routeComparison) ? data.routeComparison : []
  const bestRouteEntry = routeComparison.find((r) => r?.recommended) ?? routeComparison[0] ?? null
  const bestRouteOut = bestRouteEntry?.expectedOutput ?? null
  const bestRouteNetUsd =
    typeof bestRouteEntry?.netOutputUsdc === 'number' &&
    Number.isFinite(bestRouteEntry.netOutputUsdc) &&
    bestRouteEntry.netOutputUsdc > 0
      ? bestRouteEntry.netOutputUsdc
      : null

  const riskRegister: any[] = Array.isArray(data.riskRegister) ? data.riskRegister : []
  const elevatedAlerts = riskRegister.filter((entry) => {
    const sev = String(entry?.severity ?? 'INFO').toUpperCase()
    return sev === 'CRITICAL' || sev === 'HIGH' || sev === 'MEDIUM'
  })

  const ammTone = ammImpact === null ? null : getAmmImpactTone(ammImpact)
  const oracleTone =
    signedOracle === null
      ? null
      : getStatusToneStyle(
        signedOracle < 0 ? 'success' : signedOracle >= 5 ? 'error' : signedOracle >= 1 ? 'cancelled' : 'info'
      )
  const reserveBand = reserveExp === null ? null : classifyReserveExposure(reserveExp)
  const reserveTone =
    reserveBand === null
      ? null
      : getStatusToneStyle(reserveBand === 'HIGH' ? 'error' : reserveBand === 'MODERATE' ? 'cancelled' : 'success')

  // Gauge fill fractions (0–1)
  const ammGaugePct = ammImpact === null ? 0 : Math.min(1, Math.max(0.06, ammImpact / 12))
  // Scale reserve gauge so 5% caution line sits cleanly at 50% (when <= 10%) or 35% (when > 10%)
  const reserveScaleMax = reserveExp !== null && reserveExp > 10 ? Math.max(15, reserveExp) : 10
  const reserveGaugePct =
    reserveExp === null ? 0 : Math.min(1, Math.max(0.05, reserveExp / reserveScaleMax))
  const reserveTickPct = Math.min(0.85, 5 / reserveScaleMax)

  const gasLabel = isSplitRecommended
    ? recommendedHops === 2
      ? `Total Gas (${batchCount * 2} txs)`
      : `Total Batch Gas (${batchCount}×)`
    : recommendedHops === 2
      ? 'Est. 2-Hop Gas'
      : 'Est. Network Gas'

  const highestAlert = pickHighestSeverityEntry(elevatedAlerts)
  const auditTone: MarketplaceStatusTone =
    highestAlert
      ? resolveRiskSeverityTone(highestAlert.severity)
      : recommendedHops === 2
        ? 'pending'
        : 'success'
  const auditToneStyle = getStatusToneStyle(auditTone)

  const parsedInputAmount =
    typeof data.inputAmount === 'string'
      ? Number.parseFloat(data.inputAmount.replace(/,/g, ''))
      : Number.NaN

  const exceedsCappedBatchDepth =
    Boolean(executionSizing?.exceedsCappedBatchDepth) ||
    (batchCount >= MAX_RECOMMENDED_BATCHES &&
      reserveExp !== null &&
      Number((reserveExp / batchCount).toFixed(2)) > HIGH_RESERVE_EXPOSURE_THRESHOLD_PCT)

  const computedVerdict = resolveTradeExecutionVerdict({
    ammPriceImpactPct: ammImpact,
    poolFeePct: poolFee,
    signedPriceImpactPct: signedOracle,
    overallPriceImpactPct:
      typeof data.overallPriceImpactPct === 'number' ? data.overallPriceImpactPct : null,
    tradeReserveExposurePct: reserveExp,
    recommendedBatchCount: batchCount,
    perBatchAmmPriceImpactPct:
      typeof executionSizing?.perBatchAmmPriceImpactPct === 'number'
        ? executionSizing.perBatchAmmPriceImpactPct
        : null,
    exceedsCappedBatchDepth,
    recommendedHops,
    twoHopOutputGainPct: twoHopGainPct,
    intermediateToken: typeof data.twoHopSteps?.step1To === 'string' ? data.twoHopSteps.step1To : null,
    estimatedTotalGasUsdc: estGas,
    tradeValueUsdc: typeof data.tradeValueUsdc === 'number' ? data.tradeValueUsdc : null,
    fromToken: fromSym,
    toToken: toSym,
    amount: Number.isFinite(parsedInputAmount) && parsedInputAmount > 0 ? parsedInputAmount : null,
    expectedOutputText: typeof data.expectedOutput === 'string' ? data.expectedOutput : null,
    minGuaranteedOutput: minGuaranteed,
    slippageTolerancePct: slippagePct,
    perBatchInputAmount:
      typeof executionSizing?.perBatchInputAmount === 'number'
        ? executionSizing.perBatchInputAmount
        : null,
    step1EstimatedOut:
      typeof data.twoHopSteps?.step1EstimatedOut === 'number'
        ? data.twoHopSteps.step1EstimatedOut
        : null,
  })
  const strategistVerdict =
    data.executionVerdict &&
    typeof data.executionVerdict === 'object' &&
    typeof data.executionVerdict.label === 'string' &&
    typeof data.executionVerdict.tone === 'string'
      ? {
          ...computedVerdict,
          ...(data.executionVerdict as Partial<ReturnType<typeof resolveTradeExecutionVerdict>>),
          ratingBreakdown: {
            ...computedVerdict.ratingBreakdown,
            ...(data.executionVerdict.ratingBreakdown ?? {}),
          },
          rating:
            typeof data.executionVerdict.rating === 'number' && Number.isFinite(data.executionVerdict.rating)
              ? data.executionVerdict.rating
              : computedVerdict.rating,
          maxRating: 5 as const,
        }
      : computedVerdict
  const strategistTone = getStatusToneStyle(strategistVerdict.tone)
  const splitTone = strategistVerdict.tone === 'error' ? STATUS_TONES.error : STATUS_TONES.cancelled
  const perSwapImpactPct =
    typeof executionSizing?.perBatchAmmPriceImpactPct === 'number' &&
    Number.isFinite(executionSizing.perBatchAmmPriceImpactPct)
      ? executionSizing.perBatchAmmPriceImpactPct
      : null
  const perSwapImpactTone = perSwapImpactPct === null ? null : getAmmImpactTone(perSwapImpactPct)
  const ratingDeductions = formatRatingDeductions(strategistVerdict.ratingBreakdown)
  const ratingTooltip =
    ratingDeductions.length > 0
      ? `${strategistVerdict.rating.toFixed(1)}/${strategistVerdict.maxRating} (${ratingDeductions.join(', ')}): ${strategistVerdict.reason}`
      : `${strategistVerdict.rating.toFixed(1)}/${strategistVerdict.maxRating}: ${strategistVerdict.reason}`

  const isSevereVerdict = strategistVerdict.code === 'DO_NOT_EXECUTE'

  const auditSummaryLine =
    elevatedAlerts.length > 0
      ? `${elevatedAlerts.length} ${elevatedAlerts.length === 1 ? 'advisory' : 'advisories'} · ${
          exceedsCappedBatchDepth
            ? `Order exceeds ${MAX_RECOMMENDED_BATCHES}-batch pool depth cap · Reduce trade size`
            : isSevereVerdict
              ? `${strategistVerdict.label} · Review execution risk details`
              : isSplitRecommended
                ? `Split into ${batchCount} swaps to stay within 5% pool depth`
                : String(highestAlert?.title || 'Review execution trade-off details')
        }`
      : recommendedHops === 2
        ? twoHopGainPct > 0
          ? `2-Step route adds +${twoHopGainPct.toFixed(2)}% net output · Step 2 auto-quotes live`
          : `2-Step route optimal · Step 2 auto-quotes live · Max slippage ${slippagePct}%`
        : `All checks passed · Single swap optimal · Max slippage ${slippagePct}%`

  return (
    <div className="space-y-4">
      {/* ── BLOCK 1: STRATEGIST HERO TRADE TICKET ── */}
      <div className="meridian-glass p-4 sm:p-5 rounded-2xl space-y-4 relative overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--v2-border)]">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: strategistTone.dot }}
                  aria-hidden="true"
                />
                <span
                  className="text-lg font-semibold text-[var(--v2-ink)] tracking-tight"
                  style={{ fontFamily: 'var(--v2-font-sans)' }}
                >
                  {strategistVerdict.label}
                </span>
              </div>
              <ExecutionStarRating
                rating={strategistVerdict.rating}
                maxRating={strategistVerdict.maxRating}
                size={18}
                tooltip={ratingTooltip}
                ariaLabel={`Execution rating: ${strategistVerdict.rating.toFixed(1)} out of ${strategistVerdict.maxRating} stars`}
              />
            </div>
            <p className="text-xs leading-relaxed text-[var(--v2-ink-muted)]">
              {strategistVerdict.reason}
            </p>
          </div>
          {typeof data.recommendedPath === 'string' && (
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] text-[10px] text-[var(--v2-accent-hover)] tracking-wide shrink-0"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              <TokenPairIcons symbols={extractTokenSymbols(data.recommendedPath, 3)} size={12} />
              <span>{data.recommendedPath}</span>
            </span>
          )}
        </div>

        {/* Center Trade Flow */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="space-y-1 min-w-0">
            <span
              className="text-[10px] uppercase tracking-[0.1em] block text-[var(--v2-ink-muted)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              Sell Amount
            </span>
            <div className="inline-flex items-center gap-2">
              <TokenIconBadge symbol={fromSym} size={24} />
              <span
                className="text-xl sm:text-2xl font-semibold text-[var(--v2-ink)] v2-tabular tracking-tight"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                {data.inputAmount}
              </span>
            </div>
          </div>

          <div className="hidden sm:flex items-center justify-center w-9 h-9 rounded-full border border-[var(--v2-border)] bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] shrink-0">
            <ArrowRight className="w-4 h-4" />
          </div>

          <div className="space-y-1 sm:text-right min-w-0">
            <span
              className="text-[10px] uppercase tracking-[0.1em] block text-[var(--v2-ink-muted)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              {isSplitRecommended ? 'Expected Output (Single-Tx)' : 'Expected Output'}
            </span>
            <div className="inline-flex items-center gap-2 sm:justify-end">
              <TokenIconBadge symbol={toSym} size={24} />
              <span
                className="text-xl sm:text-2xl font-semibold text-[var(--v2-ink)] v2-tabular tracking-tight"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                {data.expectedOutput}
              </span>
            </div>
          </div>
        </div>

        {/* 3-Column Key Specs Pills */}
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_1.3fr_1fr] gap-2.5">
          <div className="px-3.5 py-2.5 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] space-y-1">
            <span
              className="text-[10px] uppercase tracking-[0.08em] block text-[var(--v2-ink-muted)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              {recommendedHops === 2
                ? `Min. Guaranteed (${Number(((1 - (1 - slippagePct / 100) ** 2) * 100).toFixed(2))}% · 2-step)`
                : `Min. Guaranteed (${slippagePct}%)`}
            </span>
            <span
              className="text-[13px] font-semibold text-[var(--v2-ink)] v2-tabular inline-flex items-center gap-1.5"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              {minGuaranteed ? (
                <>
                  <PortfolioAssetIcon symbol={toSym} size={14} className="w-3.5 h-3.5 object-contain shrink-0" />
                  <span>{minGuaranteed}</span>
                </>
              ) : (
                <span>—</span>
              )}
            </span>
            {slippageClampedFrom !== null && (
              <span
                className="text-[10px] block text-[var(--v2-ink-subtle)]"
                style={{ fontFamily: 'var(--v2-font-mono)' }}
              >
                Clamped from {slippageClampedFrom}% (DEX limit)
              </span>
            )}
          </div>

          <div className="px-3.5 py-2.5 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] space-y-1">
            <span
              className="text-[10px] uppercase tracking-[0.08em] block text-[var(--v2-ink-muted)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              Effective Rate
            </span>
            <span
              className="text-[13px] font-semibold text-[var(--v2-ink)] v2-tabular inline-flex items-center gap-1 flex-wrap"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              {execRate !== null ? (
                <>
                  <span className="inline-flex items-center gap-1">
                    <PortfolioAssetIcon symbol={fromSym} size={13} className="w-3.5 h-3.5 object-contain shrink-0" />
                    <span>{`1 ${fromSym}`}</span>
                  </span>
                  <span className="text-[var(--v2-ink-subtle)]">=</span>
                  <span className="inline-flex items-center gap-1">
                    <PortfolioAssetIcon symbol={toSym} size={13} className="w-3.5 h-3.5 object-contain shrink-0" />
                    <span>{`${formatRate(execRate)} ${toSym}`}</span>
                  </span>
                </>
              ) : (
                <span>—</span>
              )}
            </span>
          </div>

          <div className="px-3.5 py-2.5 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] space-y-1 sm:text-left">
            <span
              className="text-[10px] uppercase tracking-[0.08em] block text-[var(--v2-ink-muted)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              {gasLabel}
            </span>
            <span
              className="text-[13px] font-semibold text-[var(--v2-ink)] v2-tabular inline-flex items-center gap-1.5"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              {estGas !== null ? (
                <>
                  <PortfolioAssetIcon symbol="USDC" size={14} className="w-3.5 h-3.5 object-contain shrink-0" />
                  <span>{formatGasUsdc(estGas)}</span>
                </>
              ) : (
                <span>—</span>
              )}
            </span>
          </div>
        </div>

        {/* Visual Split-Batch Plan */}
        {isSplitRecommended && executionSizing && (
          <div
            className="p-3.5 rounded-xl border space-y-2.5"
            style={{
              backgroundColor: 'var(--v2-surface-solid)',
              borderColor: splitTone.border,
            }}
          >
            <div className="flex items-start gap-2">
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0 mt-1.5"
                style={{ backgroundColor: splitTone.dot }}
                aria-hidden="true"
              />
              <span
                className="text-xs font-medium leading-snug"
                style={{ color: splitTone.fg }}
              >
                {exceedsCappedBatchDepth
                  ? `Split Cap Exceeded: ${batchCount} swaps still exceed 5% pool depth${reserveExp !== null ? ` (${reserveExp.toFixed(1)}% of pool liquidity)` : ''} — reduce total order size.`
                  : isSevereVerdict
                    ? `Split Plan Warning: ${batchCount} swaps still face severe execution loss${typeof executionSizing.perBatchAmmPriceImpactPct === 'number' ? ` (${executionSizing.perBatchAmmPriceImpactPct.toFixed(1)}% per swap)` : ''} — ${strategistVerdict.label.toLowerCase()}.`
                    : typeof executionSizing.singleSwapAmmPriceImpactPct === 'number' &&
                        typeof executionSizing.perBatchAmmPriceImpactPct === 'number' &&
                        executionSizing.perBatchAmmPriceImpactPct < executionSizing.singleSwapAmmPriceImpactPct
                      ? `Split Plan: ${batchCount} spaced swaps lower price impact from ${executionSizing.singleSwapAmmPriceImpactPct.toFixed(1)}% to ${executionSizing.perBatchAmmPriceImpactPct.toFixed(1)}%${reserveExp !== null ? ` (${reserveExp.toFixed(1)}% of pool liquidity)` : ''}.`
                      : `Split Plan: ${batchCount} spaced swaps keep each trade within safe pool liquidity.`}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="px-2.5 py-2 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-canvas)]">
                <span
                  className="text-[9px] uppercase tracking-[0.08em] block text-[var(--v2-ink-muted)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  Batches
                </span>
                <span
                  className="text-xs font-semibold text-[var(--v2-ink)] v2-tabular mt-0.5 block"
                  style={{ fontFamily: 'var(--v2-font-sans)' }}
                >
                  {batchCount} × Swaps
                </span>
              </div>

              <div className="px-2.5 py-2 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-canvas)]">
                <span
                  className="text-[9px] uppercase tracking-[0.08em] block text-[var(--v2-ink-muted)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  Per Swap
                </span>
                <span
                  className="text-xs font-semibold text-[var(--v2-ink)] v2-tabular mt-0.5 inline-flex items-center gap-1.5"
                  style={{ fontFamily: 'var(--v2-font-sans)' }}
                >
                  <PortfolioAssetIcon symbol={fromSym} size={14} className="w-3.5 h-3.5 object-contain shrink-0" />
                  <span>
                    {formatCompactAmount(Number(executionSizing.perBatchInputAmount))} {fromSym}
                  </span>
                </span>
              </div>

              <div className="px-2.5 py-2 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-canvas)]">
                <span
                  className="text-[9px] uppercase tracking-[0.08em] block text-[var(--v2-ink-muted)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  {recommendedHops === 2 ? 'Batch 1 (2-Step) Out' : 'First Swap Out'}
                </span>
                <span
                  className="text-xs font-semibold text-[var(--v2-ink)] v2-tabular mt-0.5 inline-flex items-center gap-1.5"
                  style={{ fontFamily: 'var(--v2-font-sans)' }}
                >
                  {typeof executionSizing.perBatchExpectedOutput === 'number' ? (
                    <>
                      <PortfolioAssetIcon symbol={toSym} size={14} className="w-3.5 h-3.5 object-contain shrink-0" />
                      <span>
                        {formatCompactAmount(executionSizing.perBatchExpectedOutput)} {toSym}
                      </span>
                    </>
                  ) : (
                    <span>—</span>
                  )}
                </span>
              </div>

              <div className="px-2.5 py-2 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-canvas)]">
                <span
                  className="text-[9px] uppercase tracking-[0.08em] block text-[var(--v2-ink-muted)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  Impact / Swap
                </span>
                <span
                  className="text-xs font-semibold v2-tabular mt-0.5 block"
                  style={{
                    fontFamily: 'var(--v2-font-sans)',
                    color: resolveSignalValueColor(perSwapImpactTone, 'var(--v2-ink-muted)'),
                  }}
                >
                  {perSwapImpactPct !== null ? `${perSwapImpactPct.toFixed(2)}%` : '—'}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Integrated 1-Click Action Bar */}
        {actionablePayload && (
          <div className="pt-1">
            <ServiceActionCard
              variant="inline"
              payload={
                actionablePayload.details?.buttonTone
                  ? actionablePayload
                  : {
                      ...actionablePayload,
                      details: { ...actionablePayload.details, buttonTone: strategistVerdict.tone },
                    }
              }
              walletAddress={walletAddress}
              walletConnected={walletConnected}
              ucwHandlers={ucwHandlers}
              onNavigateTab={onNavigateTab}
            />
          </div>
        )}
      </div>

      {/* ── BLOCK 2: 3-COLUMN VISUAL SIGNAL & GAUGE STRIP ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] flex flex-col justify-between gap-2">
          <span
            className="text-[10px] font-semibold uppercase tracking-[0.1em] block truncate text-[var(--v2-accent-hover)]"
            style={{ fontFamily: 'var(--v2-font-mono)' }}
          >
            {isSplitRecommended
              ? 'Full-Order Impact'
              : recommendedHops === 2
                ? 'Combined AMM Impact'
                : 'AMM Price Impact'}
          </span>
          <div
            className="text-[17px] font-semibold v2-tabular leading-none"
            style={{
              fontFamily: 'var(--v2-font-sans)',
              color: resolveSignalValueColor(ammTone),
            }}
          >
            {ammImpact !== null ? `${ammImpact.toFixed(2)}%` : '—'}
          </div>
          {ammImpact !== null && (
            <div className="w-full h-1.5 rounded-full bg-[rgba(11,83,191,0.09)] overflow-hidden">
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{
                  width: `${Math.round(ammGaugePct * 100)}%`,
                  backgroundColor: ammTone ? ammTone.dot : 'var(--v2-accent)',
                }}
              />
            </div>
          )}
          <span
            className="text-[11px] block v2-tabular text-[var(--v2-ink-subtle)]"
            style={{ fontFamily: 'var(--v2-font-mono)' }}
          >
            {isSplitRecommended && typeof executionSizing?.perBatchAmmPriceImpactPct === 'number'
              ? poolFee !== null
                ? `LP Fee: ${poolFee.toFixed(2)}% · Batch 1: ${executionSizing.perBatchAmmPriceImpactPct.toFixed(2)}%`
                : `Batch 1 drops to ${executionSizing.perBatchAmmPriceImpactPct.toFixed(2)}%`
              : poolFee !== null
                ? `LP Fee: ${poolFee.toFixed(2)}%${recommendedHops === 2 ? ' (2 legs)' : ' · Curve only'}`
                : 'Measured from live reserves'}
          </span>
        </div>

        <div className="p-3.5 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] flex flex-col justify-between gap-2">
          <span
            className="text-[10px] font-semibold uppercase tracking-[0.1em] block text-[var(--v2-accent-hover)]"
            style={{ fontFamily: 'var(--v2-font-mono)' }}
          >
            vs. Oracle Spot
          </span>
          <div
            className="text-[17px] font-semibold v2-tabular leading-none"
            style={{
              fontFamily: 'var(--v2-font-sans)',
              color: resolveSignalValueColor(oracleTone),
            }}
          >
            {signedOracle === null
              ? '—'
              : signedOracle < 0
                ? `+${Math.abs(signedOracle).toFixed(2)}%`
                : signedOracle === 0
                  ? '0.00%'
                  : `-${signedOracle.toFixed(2)}%`}
          </div>
          {signedOracle !== null && (() => {
            const halfSpan = Math.min(50, Math.max(4, (Math.abs(signedOracle) / 10) * 50))
            const fillLeft = signedOracle < 0 ? 50 : signedOracle > 0 ? 50 - halfSpan : 50
            const fillWidth = signedOracle === 0 ? 0 : halfSpan
            return (
              <div
                className="relative w-full h-1.5 rounded-full bg-[rgba(11,83,191,0.09)] overflow-hidden"
                title="Centered at 0% oracle spot parity"
              >
                {fillWidth > 0 && (
                  <div
                    className="absolute top-0 bottom-0 rounded-full transition-[left,width] duration-300"
                    style={{
                      left: `${fillLeft}%`,
                      width: `${fillWidth}%`,
                      backgroundColor: oracleTone ? oracleTone.dot : STATUS_TONES.info.dot,
                    }}
                  />
                )}
                <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[2px] bg-[var(--v2-ink)]/45" />
              </div>
            )
          })()}
          <span
            className="text-[11px] block text-[var(--v2-ink-subtle)]"
            style={{ fontFamily: 'var(--v2-font-mono)' }}
          >
            {signedOracle === null
              ? 'Oracle feed unavailable'
              : signedOracle === 0
                ? 'Matches oracle spot'
                : signedOracle < 0
                  ? 'Better than market spot'
                  : signedOracle >= 5
                    ? ammImpact !== null && ammImpact < 1
                      ? 'Pool spot lags oracle'
                      : 'Elevated curve & spot gap'
                    : 'Below oracle spot'}
          </span>
        </div>

        <div className="p-3.5 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] flex flex-col justify-between gap-2">
          <span
            className="text-[10px] font-semibold uppercase tracking-[0.1em] block truncate text-[var(--v2-accent-hover)]"
            style={{ fontFamily: 'var(--v2-font-mono)' }}
          >
            {recommendedHops === 2 ? 'Bottleneck Pressure' : 'Reserve Pressure'}
          </span>
          <div
            className="text-[17px] font-semibold v2-tabular leading-none"
            style={{
              fontFamily: 'var(--v2-font-sans)',
              color: resolveSignalValueColor(reserveTone),
            }}
          >
            {reserveExp !== null ? `${reserveExp.toFixed(2)}%` : '—'}
          </div>
          {reserveExp !== null && (
            <div className="relative w-full h-1.5 rounded-full bg-[rgba(11,83,191,0.09)] overflow-hidden">
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{
                  width: `${Math.round(reserveGaugePct * 100)}%`,
                  backgroundColor: reserveTone ? reserveTone.dot : STATUS_TONES.info.dot,
                }}
              />
              <div
                className="absolute top-0 bottom-0 w-[2px] bg-[var(--v2-ink)]/55"
                style={{ left: `${Math.round(reserveTickPct * 100)}%` }}
                title="5% pool depth threshold"
              />
            </div>
          )}
          <span
            className="text-[11px] inline-flex items-center gap-1 v2-tabular truncate text-[var(--v2-ink-subtle)]"
            style={{ fontFamily: 'var(--v2-font-mono)' }}
          >
            {poolReserveUsd !== null ? (
              <span className="truncate">
                {`Depth: ${Math.round(poolReserveUsd).toLocaleString('en-US')} USDC · ${
                  reserveBand === 'HIGH' ? 'Over 5%' : reserveBand === 'MODERATE' ? 'Caution (2–5%)' : 'Limit 5%'
                }`}
              </span>
            ) : data.sandwichRiskLevel ? (
              <span>{`Risk: ${data.sandwichRiskLevel}`}</span>
            ) : (
              <span>Pool depth unavailable</span>
            )}
          </span>
        </div>
      </div>

      {/* ── BLOCK 3: EXECUTION PATH COMPARISON TABLE ── */}
      {routeComparison.length > 0 && (
        <div className="rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] overflow-hidden">
          <div className="px-4 py-2.5 flex items-center justify-between gap-2 border-b border-[var(--v2-border)] bg-[var(--v2-canvas)]">
            <span
              className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--v2-accent-hover)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              Route Comparison
            </span>
            {isSplitRecommended && (
              <span
                className="text-[10px] text-[var(--v2-ink-muted)]"
                style={{ fontFamily: 'var(--v2-font-mono)' }}
              >
                Full-order baseline (1× route gas)
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr
                  className="border-b border-[var(--v2-border)] text-[10px] uppercase tracking-[0.08em] text-[var(--v2-ink-muted)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  <th className="py-2.5 pl-4 pr-2 font-medium">Path</th>
                  <th className="py-2.5 px-2 font-medium text-right">Expected Out</th>
                  <th className="py-2.5 px-2 font-medium text-right">vs Best</th>
                  <th className="py-2.5 px-2 font-medium text-right">Impact / Fee</th>
                  <th className="py-2.5 pl-2 pr-4 font-medium text-right">Gas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--v2-border)] text-xs v2-tabular">
                {routeComparison.map((route: any, idx: number) => {
                  const isBest = Boolean(route.recommended)
                  const outNum = typeof route.expectedOutput === 'number' ? route.expectedOutput : null
                  const netUsd =
                    typeof route.netOutputUsdc === 'number' && Number.isFinite(route.netOutputUsdc)
                      ? route.netOutputUsdc
                      : null
                  const deltaPct = !isBest
                    ? netUsd !== null && bestRouteNetUsd !== null
                      ? ((netUsd - bestRouteNetUsd) / bestRouteNetUsd) * 100
                      : outNum !== null && typeof bestRouteOut === 'number' && bestRouteOut > 0
                        ? ((outNum - bestRouteOut) / bestRouteOut) * 100
                        : null
                    : null
                  const ammPct = typeof route.ammPriceImpactPct === 'number' ? route.ammPriceImpactPct : null
                  const feePct = typeof route.poolFeePct === 'number' ? route.poolFeePct : null
                  const gasNum = typeof route.estimatedGasUsdc === 'number' ? route.estimatedGasUsdc : null
                  const routeSymbols = extractTokenSymbols(String(route.path || ''), 3)

                  return (
                    <tr
                      key={route.path || idx}
                      className="transition-colors hover:bg-[var(--v2-surface-subtle)]/70"
                      style={
                        isBest
                          ? {
                              backgroundColor: 'var(--v2-accent-soft)',
                              boxShadow: 'inset 3px 0 0 var(--v2-accent)',
                            }
                          : undefined
                      }
                    >
                      <td className="py-3 pl-4 pr-2 whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {routeSymbols.length > 0 && <TokenPairIcons symbols={routeSymbols} size={14} />}
                          <span
                            className={`text-xs ${isBest ? 'font-semibold text-[var(--v2-ink)]' : 'text-[var(--v2-ink-muted)]'}`}
                            style={{ fontFamily: 'var(--v2-font-sans)' }}
                          >
                            {route.path}
                          </span>
                          {isBest && (
                            <span
                              className="px-2 py-0.5 rounded-full border text-[9px] font-semibold uppercase tracking-wider"
                              style={{
                                fontFamily: 'var(--v2-font-mono)',
                                color: STATUS_TONES.success.fg,
                                backgroundColor: STATUS_TONES.success.pillBg,
                                borderColor: STATUS_TONES.success.pillBorder,
                              }}
                            >
                              Best
                            </span>
                          )}
                        </div>
                      </td>
                      <td
                        className={`py-3 px-2 text-right whitespace-nowrap ${isBest ? 'font-semibold text-[var(--v2-ink)]' : 'text-[var(--v2-ink-muted)]'}`}
                        style={{ fontFamily: 'var(--v2-font-sans)' }}
                      >
                        {outNum !== null ? (
                          <span className="inline-flex items-center justify-end gap-1.5">
                            <PortfolioAssetIcon symbol={toSym} size={13} className="w-3.5 h-3.5 object-contain shrink-0" />
                            <span>
                              {formatCompactAmount(outNum)} {toSym}
                            </span>
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td
                        className="py-3 px-2 text-right text-[11px] font-semibold whitespace-nowrap"
                        style={{
                          fontFamily: 'var(--v2-font-mono)',
                          color: isBest ? STATUS_TONES.success.fg : 'var(--v2-ink-muted)',
                        }}
                      >
                        {isBest
                          ? recommendedHops === 2 && twoHopGainPct > 0
                            ? `+${twoHopGainPct.toFixed(2)}%`
                            : 'Optimal'
                          : deltaPct !== null
                            ? `${deltaPct.toFixed(2)}%`
                            : '—'}
                      </td>
                      <td
                        className="py-3 px-2 text-right text-[11px] whitespace-nowrap"
                        style={{
                          fontFamily: 'var(--v2-font-mono)',
                          color:
                            ammPct !== null
                              ? classifyPriceImpact(ammPct) === 'SEVERE'
                                ? STATUS_TONES.error.fg
                                : classifyPriceImpact(ammPct) === 'ELEVATED'
                                  ? STATUS_TONES.cancelled.fg
                                  : 'var(--v2-ink)'
                              : 'var(--v2-ink-muted)',
                        }}
                      >
                        {ammPct !== null ? `${ammPct.toFixed(2)}%` : '—'}
                        {' / '}
                        {feePct !== null ? `${feePct.toFixed(2)}%` : '—'}
                      </td>
                      <td
                        className="py-3 pl-2 pr-4 text-right text-[11px] whitespace-nowrap text-[var(--v2-ink-muted)]"
                        style={{ fontFamily: 'var(--v2-font-mono)' }}
                      >
                        {gasNum !== null ? (
                          <span className="inline-flex items-center justify-end gap-1">
                            <PortfolioAssetIcon symbol="USDC" size={12} className="w-3 h-3 object-contain shrink-0" />
                            <span>{formatShortGasUsdc(gasNum)}</span>
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── BLOCK 4: TECHNICAL EVIDENCE & AUDIT ACCORDION ── */}
      {riskRegister.length > 0 && (
        <div className="rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] overflow-hidden transition-colors">
          <button
            type="button"
            aria-expanded={auditOpen}
            onClick={() => {
              soundService.play('pop')
              setAuditOpen((prev) => !prev)
            }}
            className="v2-focus-ring w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-[var(--v2-surface-subtle)]/70 transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: auditToneStyle.dot }}
                aria-hidden="true"
              />
              <span className="text-xs font-medium text-[var(--v2-ink)] truncate">
                {auditSummaryLine}
              </span>
            </div>

            <span className="inline-flex items-center gap-1.5 text-[var(--v2-accent-hover)] shrink-0">
              {auditOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </span>
          </button>

          {auditOpen && (
            <div className="px-4 pb-3.5 pt-3 border-t border-[var(--v2-border)] space-y-2 animate-fade-in">
              {riskRegister.map((entry, idx) => {
                const sev = String(entry?.severity ?? 'INFO').toUpperCase()
                const toneKey = resolveRiskSeverityTone(sev)
                const tone = getStatusToneStyle(toneKey)
                const surface = AUDIT_ROW_SURFACES[toneKey] ?? AUDIT_ROW_SURFACES.info
                const metric = extractAuditMetric(entry)
                return (
                  <div
                    key={`${String(entry?.id ?? 'audit')}-${idx}`}
                    className="px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3"
                    style={{
                      backgroundColor: surface.bg,
                      borderColor: surface.border,
                    }}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-semibold text-[var(--v2-ink)] leading-snug">
                        {String(entry?.title || 'Execution Check')}
                      </div>
                      <div
                        className="text-[11px] text-[var(--v2-ink-muted)] leading-snug"
                        style={{ fontFamily: 'var(--v2-font-mono)' }}
                      >
                        {String(entry?.remediation || entry?.finding || '')}
                      </div>
                    </div>
                    {metric && (
                      <span
                        className="text-xs font-semibold v2-tabular shrink-0"
                        style={{
                          fontFamily: 'var(--v2-font-sans)',
                          color: resolveSignalValueColor(tone),
                        }}
                      >
                        {metric}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

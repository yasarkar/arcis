// src/components/marketplace/SpreadScannerTicketReport.tsx
// Zero-Fluff 1-Click Opportunity Ticket for Arc Pool Spread Scanner
// (`arc-cross-dex-arbitrage-sentinel`).
// Follows the Arcis USDC Liquid Meridian design system and mirrors TradeExecutionTicketReport:
// Block 1: Active Opportunity & 1-Click Swap Ticket (embedded ServiceActionCard + Swap Prefill)
// Block 2: Interactive Ranked Pools Table (click any pool to load its 1-click swap)
// Block 3: Collapsed Audit & Oracle Reference Bar

import { ArrowRight, ChevronDown, ChevronUp, SlidersHorizontal } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { CopilotUcwHandlers } from '../../services/copilot/copilotCommon'
import { soundService } from '../../services/soundService'
import {
  buildSpreadPoolSwapPayload,
  DEFAULT_MIN_NET_PROFIT_PCT,
  resolveSpreadOpportunityVerdict,
  type ScannedPoolSpread,
  type SpreadOpportunityVerdict,
} from '../../services/x402/poolSpreadScanner'
import type {
  ActionableSignalPayload,
  SwapPrefillIntent,
  TabNavigationOptions,
} from '../../types/marketplace'
import { PortfolioAssetIcon } from '../portfolio/PortfolioAssetIcon'
import {
  extractTokenSymbols,
  getStatusToneStyle,
  pickHighestSeverityEntry,
  resolveRiskSeverityTone,
  STATUS_TONES,
  type MarketplaceStatusTone,
} from './marketplaceDesign'
import { ExecutionStarRating, TokenIconBadge, TokenPairIcons } from './MarketplaceVisualPrimitives'
import ServiceActionCard from './ServiceActionCard'

interface SpreadScannerTicketReportProps {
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
  if (rate >= 1000) return rate.toLocaleString('en-US', { maximumFractionDigits: 2 })
  return rate.toLocaleString('en-US', { maximumFractionDigits: 4 })
}

function formatCompactAmount(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value >= 100) return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (value >= 0.1) return value.toLocaleString('en-US', { maximumFractionDigits: 4 })
  return value.toLocaleString('en-US', { maximumFractionDigits: 6 })
}

function formatGasUsdc(gas: number): string {
  if (!Number.isFinite(gas)) return '—'
  if (gas > 0 && gas < 0.01) {
    return `${gas.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })} USDC`
  }
  return `${gas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`
}

function formatSignedUsdc(amount: number): string {
  if (!Number.isFinite(amount)) return '—'
  const sign = amount > 0 ? '+' : amount < 0 ? '-' : ''
  const abs = Math.abs(amount)
  return `${sign}${abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`
}

function formatPlainUsdc(amount: number): string {
  if (!Number.isFinite(amount)) return '—'
  return `${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`
}

/** Semantic value color calibrated for AA contrast on Meridian light surfaces. */
function resolveQuotedEdgeColor(
  edgeUsdc: number | null,
  edgePct: number | null,
  fallback: string
): string {
  if (edgeUsdc === null) return fallback
  if (edgeUsdc > 0) return STATUS_TONES.success.fg
  if (edgeUsdc === 0) return STATUS_TONES.info.fg
  return edgePct !== null && edgePct <= -5
    ? STATUS_TONES.error.fg
    : STATUS_TONES.cancelled.fg
}

/** Truncates (floors) a decimal string for display so guaranteed minimums never round upward. */
function formatFloorMinReceived(raw: string): string {
  const clean = raw.trim()
  if (!/^\d+(?:\.\d+)?$/.test(clean)) return clean
  const [intPart = '0', fracPart = ''] = clean.split('.')
  const num = Number(clean)
  const maxFrac = Number.isFinite(num) && num >= 100 ? 2 : Number.isFinite(num) && num >= 1 ? 4 : 6
  const truncated = fracPart.slice(0, maxFrac).replace(/0+$/, '')
  if (intPart === '0' && truncated === '' && fracPart.length > 0) return clean
  const intFormatted = Number(intPart).toLocaleString('en-US')
  return truncated ? `${intFormatted}.${truncated}` : intFormatted
}

function deriveFallbackSwap(pool: ScannedPoolSpread): {
  fromToken: string
  toToken: string
  amountIn: number | null
  actionSummary: string
} {
  const [symA = 'USDC', symB = 'EURC'] = String(pool.pair || 'USDC/EURC').split('/')
  const isAtParity = pool.grossSpreadPct === 0 || Number(pool.poolRate) === Number(pool.oracleRate)
  const buyBase = Number(pool.poolRate) < Number(pool.oracleRate)
  return {
    fromToken: buyBase ? symA : symB,
    toToken: buyBase ? symB : symA,
    amountIn: null,
    actionSummary: isAtParity
      ? 'At parity with external oracle (0% spread)'
      : buyBase
        ? `Buy ${symB} at ${pool.grossSpreadPct}% discount vs oracle`
        : `Sell ${symB} at ${pool.grossSpreadPct}% premium vs oracle`,
  }
}

export default function SpreadScannerTicketReport({
  data,
  actionablePayload,
  walletAddress,
  walletConnected,
  ucwHandlers,
  onNavigateTab,
}: SpreadScannerTicketReportProps) {
  const scannedPools: ScannedPoolSpread[] = Array.isArray(data.scannedPools)
    ? (data.scannedPools as ScannedPoolSpread[])
    : []
  const topPair = scannedPools[0]?.pair ?? ''

  const [selectedPair, setSelectedPair] = useState<string>(topPair)
  const [auditOpen, setAuditOpen] = useState(false)

  useEffect(() => {
    setSelectedPair(topPair)
  }, [topPair, data.timestamp])

  const activePool =
    scannedPools.find((pool) => pool.pair === selectedPair) ?? scannedPools[0] ?? null

  if (!activePool) {
    return null
  }

  const isTopPool = activePool.pair === scannedPools[0]?.pair
  const swap = activePool.executableSwap
  const fallbackSwap = deriveFallbackSwap(activePool)
  const fromSym = swap?.fromToken || fallbackSwap.fromToken
  const toSym = swap?.toToken || fallbackSwap.toToken
  const amountIn = swap?.amountIn ?? fallbackSwap.amountIn
  const actionSummary = swap?.actionSummary || fallbackSwap.actionSummary
  const hasLiveQuote = Boolean(swap?.quoteAvailable && swap.expectedOutput && swap.expectedOutput > 0)
  const quotedEdgeUsdc =
    hasLiveQuote && typeof swap?.quotedNetEdgeUsdc === 'number' && Number.isFinite(swap.quotedNetEdgeUsdc)
      ? swap.quotedNetEdgeUsdc
      : null
  const quotedEdgePct =
    hasLiveQuote && typeof swap?.quotedNetEdgePct === 'number' && Number.isFinite(swap.quotedNetEdgePct)
      ? swap.quotedNetEdgePct
      : null

  // Build the 1-click executable swap payload for whichever pool row is currently selected
  const activeActionPayload: ActionableSignalPayload | undefined =
    buildSpreadPoolSwapPayload(activePool) ?? (isTopPool ? actionablePayload : undefined)

  const minNetProfitPct =
    typeof data.minNetProfitPct === 'number' && Number.isFinite(data.minNetProfitPct)
      ? data.minNetProfitPct
      : DEFAULT_MIN_NET_PROFIT_PCT

  const getPoolVerdict = (pool: ScannedPoolSpread): SpreadOpportunityVerdict => {
    const computed = resolveSpreadOpportunityVerdict(pool, minNetProfitPct)
    const raw = pool.opportunityVerdict
    if (
      raw &&
      typeof raw === 'object' &&
      typeof raw.rating === 'number' &&
      Number.isFinite(raw.rating) &&
      typeof raw.tone === 'string'
    ) {
      return {
        ...computed,
        ...raw,
        maxRating: 5 as const,
      }
    }
    return computed
  }

  const activeVerdict = getPoolVerdict(activePool)
  const statusTone = getStatusToneStyle(activeVerdict.tone)
  const headlineSummary =
    quotedEdgeUsdc !== null && quotedEdgeUsdc < 0
      ? quotedEdgePct !== null
        ? `Net Loss After AMM Impact (${quotedEdgePct}% vs. Oracle)`
        : `Net Loss After AMM Impact (${formatSignedUsdc(quotedEdgeUsdc)})`
      : actionSummary
  const quotePairSymbols = extractTokenSymbols(activePool.quoteUnit || activePool.pair, 2)
  const quoteSymbol = quotePairSymbols[0] || ''

  const swapPrefill: SwapPrefillIntent = {
    fromToken: fromSym,
    toToken: toSym,
    amount: amountIn !== null && amountIn > 0 ? String(amountIn) : undefined,
    chainKey: 'Arc_Testnet',
  }

  const handleOpenSwap = () => {
    soundService.play('pop')
    onNavigateTab?.('swap', { chainKey: 'Arc_Testnet', swapPrefill })
  }

  const poolsScannedCount =
    typeof data.poolsScannedCount === 'number' ? data.poolsScannedCount : scannedPools.length
  const poolsMeasuredCount =
    typeof data.poolsMeasuredCount === 'number' ? data.poolsMeasuredCount : scannedPools.length
  const opportunitiesCount =
    typeof data.opportunitiesCount === 'number'
      ? data.opportunitiesCount
      : scannedPools.filter((p) => p.meetsThreshold).length
  const riskRegister: any[] = Array.isArray(data.riskRegister) ? data.riskRegister : []
  const oracleEntries =
    data.liveOraclePrices && typeof data.liveOraclePrices === 'object'
      ? Object.entries(data.liveOraclePrices as Record<string, unknown>).filter(
          ([, v]) => typeof v === 'number' && Number.isFinite(v)
        )
      : []

  const elevatedRisks = riskRegister.filter((entry) => {
    const sev = String(entry?.severity ?? 'INFO').toUpperCase()
    return sev === 'CRITICAL' || sev === 'HIGH' || sev === 'MEDIUM'
  })
  const highestRisk = pickHighestSeverityEntry(elevatedRisks)
  const hasPartialCoverage = poolsMeasuredCount < poolsScannedCount
  const topVerdict = getPoolVerdict(scannedPools[0])
  const auditTone: MarketplaceStatusTone = highestRisk
    ? resolveRiskSeverityTone(highestRisk.severity)
    : hasPartialCoverage
      ? 'cancelled'
      : topVerdict.tone === 'error' || topVerdict.tone === 'cancelled'
        ? topVerdict.tone
        : opportunitiesCount > 0
          ? 'success'
          : 'info'
  const auditToneStyle = getStatusToneStyle(auditTone)
  const auditSummaryLine = `${poolsMeasuredCount}/${poolsScannedCount} Arc pools measured · ${opportunitiesCount} above hurdle${
    oracleEntries.length > 0 ? ` · ${oracleEntries.length} live oracle feeds` : ''
  }`

  return (
    <div className="space-y-4">
      {/* ── BLOCK 1: HERO OPPORTUNITY & 1-CLICK EXECUTION TICKET ── */}
      <div className="meridian-glass p-4 sm:p-5 rounded-2xl space-y-4 relative overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--v2-border)]">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: statusTone.dot }}
                  aria-hidden="true"
                />
                <span
                  className="text-sm font-semibold text-[var(--v2-ink)]"
                  style={{ fontFamily: 'var(--v2-font-sans)' }}
                >
                  {headlineSummary}
                </span>
              </div>
              <ExecutionStarRating
                rating={activeVerdict.rating}
                maxRating={activeVerdict.maxRating}
                size={18}
                tooltip={`${activeVerdict.rating.toFixed(1)}/${activeVerdict.maxRating} — ${activeVerdict.reason}`}
                ariaLabel={`Opportunity rating: ${activeVerdict.rating.toFixed(1)} out of ${activeVerdict.maxRating} stars`}
              />
            </div>
            <p className="text-xs leading-relaxed text-[var(--v2-ink-muted)]">
              {activeVerdict.reason}
            </p>
          </div>

          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] text-[10px] text-[var(--v2-accent-hover)] tracking-wide shrink-0"
            style={{ fontFamily: 'var(--v2-font-mono)' }}
          >
            <TokenPairIcons symbols={extractTokenSymbols(activePool.pair, 2)} size={12} />
            <span>{activePool.dexName || activePool.pair}</span>
          </span>
        </div>

        {/* Center Trade Flow */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="space-y-1 min-w-0">
            <span
              className="text-[10px] uppercase tracking-[0.1em] block text-[var(--v2-ink-muted)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              Sell on Arc DEX
            </span>
            <div className="inline-flex items-center gap-2">
              <TokenIconBadge symbol={fromSym} size={24} />
              <span
                className="text-xl sm:text-2xl font-semibold text-[var(--v2-ink)] v2-tabular tracking-tight"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                {amountIn !== null ? `${formatCompactAmount(amountIn)} ${fromSym}` : fromSym}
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
              {hasLiveQuote ? 'Live Quoted Output' : 'Receive Token'}
            </span>
            <div className="inline-flex items-center gap-2 sm:justify-end">
              <TokenIconBadge symbol={toSym} size={24} />
              <span
                className="text-xl sm:text-2xl font-semibold text-[var(--v2-ink)] v2-tabular tracking-tight"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                {hasLiveQuote && swap?.expectedOutput !== null
                  ? `${formatCompactAmount(swap!.expectedOutput!)} ${toSym}`
                  : toSym}
              </span>
            </div>
          </div>
        </div>

        {/* 3-Column Key Specs Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-[1.2fr_1.1fr_0.9fr] gap-2.5">
          <div className="px-3.5 py-2.5 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] space-y-1">
            <span
              className="text-[10px] uppercase tracking-[0.08em] block text-[var(--v2-ink-muted)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              Pool vs. Oracle ({activePool.grossSpreadPct}% Spot)
            </span>
            <div
              className="text-[13px] font-semibold text-[var(--v2-ink)] v2-tabular flex items-center gap-1.5 flex-wrap"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              <span className="inline-flex items-center gap-1">
                {quoteSymbol && (
                  <PortfolioAssetIcon
                    symbol={quoteSymbol}
                    size={13}
                    className="w-3.5 h-3.5 object-contain shrink-0"
                  />
                )}
                <span>{formatRate(activePool.poolRate)}</span>
              </span>
              <span className="text-[var(--v2-ink-subtle)] font-normal">vs</span>
              <span className="inline-flex items-center gap-1">
                {quoteSymbol && (
                  <PortfolioAssetIcon
                    symbol={quoteSymbol}
                    size={13}
                    className="w-3.5 h-3.5 object-contain shrink-0"
                  />
                )}
                <span>{formatRate(activePool.oracleRate)}</span>
              </span>
            </div>
            <div
              className="inline-flex items-center gap-1.5 text-[10px] text-[var(--v2-ink-subtle)] max-w-full"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              {quotePairSymbols.length > 0 && <TokenPairIcons symbols={quotePairSymbols} size={12} />}
              <span className="truncate">{activePool.quoteUnit}</span>
            </div>
          </div>

          <div className="px-3.5 py-2.5 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] space-y-1">
            <span
              className="text-[10px] uppercase tracking-[0.08em] block text-[var(--v2-ink-muted)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              {hasLiveQuote ? 'Quoted Edge vs. Oracle' : 'Spot Est. (Pre-Slippage)'}
            </span>
            <div
              className="text-[13px] font-semibold v2-tabular inline-flex items-center gap-1.5"
              style={{
                fontFamily: 'var(--v2-font-sans)',
                color: resolveQuotedEdgeColor(quotedEdgeUsdc, quotedEdgePct, 'var(--v2-ink)'),
              }}
            >
              <PortfolioAssetIcon symbol="USDC" size={13} className="w-3.5 h-3.5 object-contain shrink-0" />
              <span>
                {quotedEdgeUsdc !== null
                  ? formatSignedUsdc(quotedEdgeUsdc)
                  : formatPlainUsdc(activePool.netProfitUsdc)}
              </span>
              {quotedEdgePct !== null ? (
                <span className="text-[11px] opacity-90" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  ({quotedEdgePct > 0 ? '+' : ''}
                  {quotedEdgePct}%)
                </span>
              ) : Number.isFinite(activePool.netProfitPct) ? (
                <span className="text-[11px] opacity-85" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  ({activePool.netProfitPct}%)
                </span>
              ) : null}
            </div>
            <span
              className="text-[10px] block truncate text-[var(--v2-ink-subtle)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              {hasLiveQuote && swap?.minReceived
                ? `Min. guaranteed: ${formatFloorMinReceived(swap.minReceived)} ${toSym} (${swap.slippageTolerancePct}%)`
                : 'Live AMM quote unavailable'}
            </span>
          </div>

          <div className="px-3.5 py-2.5 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] space-y-1">
            <span
              className="text-[10px] uppercase tracking-[0.08em] block text-[var(--v2-ink-muted)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              Est. Network Gas
            </span>
            <div
              className="text-[13px] font-semibold text-[var(--v2-ink)] v2-tabular inline-flex items-center gap-1.5"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              <PortfolioAssetIcon symbol="USDC" size={13} className="w-3.5 h-3.5 object-contain shrink-0" />
              <span>{formatGasUsdc(activePool.estimatedGasCostUsdc)}</span>
            </div>
            <span
              className="text-[10px] block truncate text-[var(--v2-ink-subtle)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              Arc L1 · Single-leg swap
            </span>
          </div>
        </div>

        {/* Integrated 1-Click Action Bar + Prefilled Swap Handoff */}
        <div className="pt-1 space-y-2.5">
          {activeActionPayload ? (
            <ServiceActionCard
              variant="inline"
              payload={activeActionPayload}
              walletAddress={walletAddress}
              walletConnected={walletConnected}
              ucwHandlers={ucwHandlers}
              onNavigateTab={onNavigateTab}
            />
          ) : onNavigateTab ? (
            <button
              type="button"
              onClick={handleOpenSwap}
              className="meridian-cta-btn v2-focus-ring w-full px-5 py-3 rounded-full font-semibold text-xs sm:text-[13px] text-white bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] shadow-[0_10px_24px_-10px_rgba(11,83,191,0.48)] transition-[transform,background-color,box-shadow] duration-150 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] select-none"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              <span>
                Open {fromSym} → {toSym} in Swap
              </span>
              <ArrowRight className="w-3.5 h-3.5 shrink-0" />
            </button>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span
              className="text-[10px] text-[var(--v2-ink-muted)] leading-relaxed"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              Single-leg Arc DEX swap using live pool quote. External oracle is a price reference, not a second DEX venue.
            </span>
            {activeActionPayload && onNavigateTab && (
              <button
                type="button"
                onClick={handleOpenSwap}
                className="v2-focus-ring inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] text-[11px] font-medium text-[var(--v2-accent-hover)] hover:border-[var(--v2-border-strong)] hover:bg-[var(--v2-accent-soft)] transition-colors cursor-pointer shrink-0"
                style={{ fontFamily: 'var(--v2-font-mono)' }}
              >
                <SlidersHorizontal className="w-3 h-3 text-[var(--v2-accent)]" />
                <span>Customize in Swap</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── BLOCK 2: INTERACTIVE RANKED POOLS TABLE ── */}
      {scannedPools.length > 0 && (
        <div className="rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--v2-border)] bg-[var(--v2-canvas)] flex flex-wrap items-center justify-between gap-2">
            <span
              className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--v2-accent-hover)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              Scanned Arc Pools
            </span>
            {scannedPools.length > 1 && (
              <span
                className="text-[10px] text-[var(--v2-ink-muted)]"
                style={{ fontFamily: 'var(--v2-font-mono)' }}
              >
                Select a pool to load 1-click swap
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
                  <th className="py-2.5 pl-4 pr-2 font-medium">Pool</th>
                  <th className="py-2.5 px-2 font-medium text-right">Pool / Oracle</th>
                  <th className="py-2.5 px-2 font-medium text-right">Spread</th>
                  <th className="py-2.5 px-2 font-medium text-right">Quoted Edge</th>
                  <th className="py-2.5 pl-2 pr-4 font-medium text-right">Suitability</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--v2-border)] text-xs v2-tabular">
                {scannedPools.map((pool) => {
                  const isSelected = pool.pair === activePool.pair
                  const rowSwap = pool.executableSwap
                  const rowFallback = deriveFallbackSwap(pool)
                  const rowFrom = rowSwap?.fromToken || rowFallback.fromToken
                  const rowTo = rowSwap?.toToken || rowFallback.toToken
                  const rowQuotedEdge =
                    rowSwap?.quoteAvailable &&
                    typeof rowSwap.quotedNetEdgeUsdc === 'number' &&
                    Number.isFinite(rowSwap.quotedNetEdgeUsdc)
                      ? rowSwap.quotedNetEdgeUsdc
                      : null
                  const rowQuotedEdgePct =
                    rowSwap?.quoteAvailable &&
                    typeof rowSwap.quotedNetEdgePct === 'number' &&
                    Number.isFinite(rowSwap.quotedNetEdgePct)
                      ? rowSwap.quotedNetEdgePct
                      : null
                  const rowVerdict = getPoolVerdict(pool)

                  const handleSelectPool = () => {
                    soundService.play('pop')
                    setSelectedPair(pool.pair)
                  }

                  return (
                    <tr
                      key={pool.pair}
                      tabIndex={0}
                      aria-selected={isSelected}
                      aria-label={`Select ${pool.pair} pool for 1-click swap`}
                      onClick={handleSelectPool}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          handleSelectPool()
                        }
                      }}
                      className="v2-focus-ring transition-colors hover:bg-[var(--v2-surface-subtle)]/70 cursor-pointer"
                      style={
                        isSelected
                          ? {
                              backgroundColor: 'var(--v2-accent-soft)',
                              boxShadow: 'inset 3px 0 0 var(--v2-accent)',
                            }
                          : undefined
                      }
                    >
                      <td className="py-3 pl-4 pr-2 whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <TokenPairIcons symbols={extractTokenSymbols(pool.pair, 2)} size={15} />
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`text-xs ${isSelected ? 'font-semibold text-[var(--v2-ink)]' : 'font-medium text-[var(--v2-ink)]'}`}
                              style={{ fontFamily: 'var(--v2-font-sans)' }}
                            >
                              {pool.pair}
                            </span>
                            <span
                              className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)]"
                              style={{ fontFamily: 'var(--v2-font-mono)' }}
                            >
                              {rowFrom} → {rowTo}
                            </span>
                          </div>
                        </div>
                      </td>

                      <td
                        className="py-3 px-2 text-right text-[11px] text-[var(--v2-ink-muted)] whitespace-nowrap"
                        style={{ fontFamily: 'var(--v2-font-mono)' }}
                      >
                        {formatRate(pool.poolRate)} / {formatRate(pool.oracleRate)}
                      </td>

                      <td
                        className="py-3 px-2 text-right text-[11px] font-semibold text-[var(--v2-ink)] whitespace-nowrap"
                        style={{ fontFamily: 'var(--v2-font-mono)' }}
                      >
                        {pool.grossSpreadPct}%
                      </td>

                      <td
                        className="py-3 px-2 text-right whitespace-nowrap font-semibold"
                        style={{
                          fontFamily: 'var(--v2-font-sans)',
                          color: resolveQuotedEdgeColor(
                            rowQuotedEdge,
                            rowQuotedEdgePct,
                            'var(--v2-ink)'
                          ),
                        }}
                      >
                        <span className="inline-flex items-center justify-end gap-1">
                          <PortfolioAssetIcon symbol="USDC" size={12} className="w-3 h-3 object-contain shrink-0" />
                          {rowQuotedEdge !== null ? (
                            <span>{formatSignedUsdc(rowQuotedEdge)}</span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 text-[var(--v2-ink-muted)]"
                              title="Live AMM quote unavailable; showing pre-slippage spot estimate"
                            >
                              <span>~{formatPlainUsdc(pool.netProfitUsdc)}</span>
                              <span
                                className="text-[9px] uppercase tracking-wide px-1 py-0.5 rounded bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)]"
                                style={{ fontFamily: 'var(--v2-font-mono)' }}
                              >
                                spot
                              </span>
                            </span>
                          )}
                        </span>
                      </td>

                      <td className="py-3 pl-2 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end">
                          <ExecutionStarRating
                            rating={rowVerdict.rating}
                            maxRating={rowVerdict.maxRating}
                            size={13}
                            tooltip={`${rowVerdict.rating.toFixed(1)}/${rowVerdict.maxRating} — ${rowVerdict.reason}`}
                            ariaLabel={`${pool.pair} rating: ${rowVerdict.rating.toFixed(1)} out of ${rowVerdict.maxRating} stars`}
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── BLOCK 3: COLLAPSED AUDIT & ORACLE REFERENCE BAR ── */}
      {(riskRegister.length > 0 || oracleEntries.length > 0) && (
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
            <div className="px-4 pb-3.5 pt-3 border-t border-[var(--v2-border)] space-y-2.5 animate-fade-in">
              {oracleEntries.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {oracleEntries.map(([sym, price]) => (
                    <span
                      key={sym}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--v2-border)] bg-[var(--v2-canvas)] text-[11px] text-[var(--v2-ink)] v2-tabular"
                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                    >
                      <PortfolioAssetIcon symbol={sym} size={13} className="w-3.5 h-3.5 object-contain shrink-0" />
                      <span>
                        {sym}: ${formatRate(Number(price))}
                      </span>
                    </span>
                  ))}
                </div>
              )}

              {riskRegister.map((entry, idx) => {
                const sev = String(entry?.severity ?? 'INFO').toUpperCase()
                const tone = getStatusToneStyle(resolveRiskSeverityTone(sev))
                return (
                  <div
                    key={`${String(entry?.id ?? 'audit')}-${idx}`}
                    className="px-3.5 py-2.5 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-canvas)] flex items-start gap-2.5"
                  >
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[9px] font-semibold uppercase tracking-wider shrink-0 mt-0.5"
                      style={{
                        fontFamily: 'var(--v2-font-mono)',
                        color: tone.fg,
                        backgroundColor: tone.pillBg,
                        borderColor: tone.pillBorder,
                      }}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: tone.dot }}
                        aria-hidden="true"
                      />
                      <span>{sev}</span>
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-semibold text-[var(--v2-ink)] leading-snug">
                        {String(entry?.title || 'Spread Scan Check')}
                      </div>
                      <div
                        className="text-[11px] text-[var(--v2-ink-muted)] leading-snug"
                        style={{ fontFamily: 'var(--v2-font-mono)' }}
                      >
                        {String(entry?.finding || entry?.remediation || '')}
                      </div>
                    </div>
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

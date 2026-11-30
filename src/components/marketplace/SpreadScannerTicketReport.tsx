// src/components/marketplace/SpreadScannerTicketReport.tsx
// Zero-Fluff 1-Click Opportunity Ticket for Arc Pool Spread Scanner
// (`arc-cross-dex-arbitrage-sentinel`).
// Follows the Arcis DESIGN.md Obsidian aesthetic and mirrors TradeExecutionTicketReport:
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

/** Semantic value color matching TradeExecutionTicketReport: distinct warm-sand/crimson contrast on losses. */
function resolveQuotedEdgeColor(
  edgeUsdc: number | null,
  edgePct: number | null,
  fallback: string
): string {
  if (edgeUsdc === null) return fallback
  if (edgeUsdc > 0) return STATUS_TONES.success.fg
  if (edgeUsdc === 0) return STATUS_TONES.info.fg
  return edgePct !== null && edgePct <= -5
    ? STATUS_TONES.error.dot
    : STATUS_TONES.cancelled.dot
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
      <div
        className="p-4 sm:p-5 rounded-2xl border space-y-4 relative overflow-hidden"
        style={{
          background:
            'radial-gradient(circle at top left, rgba(99, 102, 241, 0.10) 0%, rgba(22, 25, 38, 0.94) 45%, #0f111a 100%)',
          borderColor: 'rgba(152, 150, 255, 0.22)',
          boxShadow: '0 12px 32px -12px rgba(0, 0, 0, 0.6)',
        }}
      >
        {/* Top Row: Opportunity Verdict + 5-Star Suitability + Pool Identity Pill */}
        <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[rgba(152,150,255,0.12)]">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2">
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: statusTone.dot }}
                  aria-hidden="true"
                />
                <span
                  className="text-[13px] sm:text-sm font-semibold tracking-[0.01em] text-white"
                  style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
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
            <p className="text-xs leading-relaxed text-white/70">
              {activeVerdict.reason}
            </p>
          </div>

          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-mono tracking-wide shrink-0"
            style={{
              fontFamily: 'var(--fonts--space-mono)',
              backgroundColor: '#0f111a',
              borderColor: 'rgba(152, 150, 255, 0.20)',
              color: 'var(--secondary-colors--sky-sync, #acc6e9)',
            }}
          >
            <TokenPairIcons symbols={extractTokenSymbols(activePool.pair, 2)} size={12} />
            <span>{activePool.dexName || activePool.pair}</span>
          </span>
        </div>

        {/* Center Trade Flow: Sell ⟶ Live Quoted Output */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="space-y-1 min-w-0">
            <span
              className="text-[9.5px] font-mono uppercase tracking-[1.3px] block"
              style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
            >
              Sell on Arc DEX
            </span>
            <div className="inline-flex items-center gap-2">
              <TokenIconBadge symbol={fromSym} size={24} />
              <span
                className="text-xl sm:text-2xl font-bold text-white tabular-nums tracking-tight"
                style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
              >
                {amountIn !== null ? `${formatCompactAmount(amountIn)} ${fromSym}` : fromSym}
              </span>
            </div>
          </div>

          <div
            className="hidden sm:flex items-center justify-center w-9 h-9 rounded-full border shrink-0"
            style={{
              backgroundColor: 'rgba(99, 102, 241, 0.12)',
              borderColor: 'rgba(152, 150, 255, 0.28)',
              color: 'var(--purple-1)',
            }}
          >
            <ArrowRight className="w-4 h-4" />
          </div>

          <div className="space-y-1 sm:text-right min-w-0">
            <span
              className="text-[9.5px] font-mono uppercase tracking-[1.3px] block"
              style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
            >
              {hasLiveQuote ? 'Live Quoted Output' : 'Receive Token'}
            </span>
            <div className="inline-flex items-center gap-2 sm:justify-end">
              <TokenIconBadge symbol={toSym} size={24} />
              <span
                className="text-xl sm:text-2xl font-bold text-white tabular-nums tracking-tight"
                style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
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
          {/* 1. Pool vs Oracle Rate */}
          <div
            className="px-3.5 py-2.5 rounded-xl border space-y-1"
            style={{
              backgroundColor: '#0f111a',
              borderColor: 'rgba(152, 150, 255, 0.16)',
            }}
          >
            <span
              className="text-[9.5px] font-mono uppercase tracking-[1.1px] block"
              style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
            >
              Pool vs. Oracle ({activePool.grossSpreadPct}% Spot)
            </span>
            <div
              className="text-[13px] font-semibold text-white tabular-nums flex items-center gap-1.5 flex-wrap"
              style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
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
              <span className="text-white/45 font-normal">vs</span>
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
              className="inline-flex items-center gap-1.5 text-[10px] font-mono max-w-full"
              style={{ color: 'var(--fp-4)' }}
            >
              {quotePairSymbols.length > 0 && <TokenPairIcons symbols={quotePairSymbols} size={12} />}
              <span className="truncate">{activePool.quoteUnit}</span>
            </div>
          </div>

          {/* 2. Quoted Edge vs Oracle (After AMM Slippage & Gas) */}
          <div
            className="px-3.5 py-2.5 rounded-xl border space-y-1"
            style={{
              backgroundColor: '#0f111a',
              borderColor: 'rgba(152, 150, 255, 0.16)',
            }}
          >
            <span
              className="text-[9.5px] font-mono uppercase tracking-[1.1px] block"
              style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
            >
              {hasLiveQuote ? 'Quoted Edge vs. Oracle' : 'Spot Est. (Pre-Slippage)'}
            </span>
            <div
              className="text-[13px] font-semibold tabular-nums inline-flex items-center gap-1.5"
              style={{
                fontFamily: 'var(--fonts--space-grotesk)',
                color: resolveQuotedEdgeColor(quotedEdgeUsdc, quotedEdgePct, '#ffffff'),
              }}
            >
              <PortfolioAssetIcon symbol="USDC" size={13} className="w-3.5 h-3.5 object-contain shrink-0" />
              <span>
                {quotedEdgeUsdc !== null
                  ? formatSignedUsdc(quotedEdgeUsdc)
                  : formatPlainUsdc(activePool.netProfitUsdc)}
              </span>
              {quotedEdgePct !== null ? (
                <span className="text-[11px] font-mono opacity-85">
                  ({quotedEdgePct > 0 ? '+' : ''}
                  {quotedEdgePct}%)
                </span>
              ) : Number.isFinite(activePool.netProfitPct) ? (
                <span className="text-[11px] font-mono opacity-75">
                  ({activePool.netProfitPct}%)
                </span>
              ) : null}
            </div>
            <span className="text-[10px] font-mono block truncate" style={{ color: 'var(--fp-4)' }}>
              {hasLiveQuote && swap?.minReceived
                ? `Min. guaranteed: ${formatFloorMinReceived(swap.minReceived)} ${toSym} (${swap.slippageTolerancePct}%)`
                : 'Live AMM quote unavailable'}
            </span>
          </div>

          {/* 3. Est. Network Gas */}
          <div
            className="px-3.5 py-2.5 rounded-xl border space-y-1"
            style={{
              backgroundColor: '#0f111a',
              borderColor: 'rgba(152, 150, 255, 0.16)',
            }}
          >
            <span
              className="text-[9.5px] font-mono uppercase tracking-[1.1px] block"
              style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
            >
              Est. Network Gas
            </span>
            <div
              className="text-[13px] font-semibold text-white tabular-nums inline-flex items-center gap-1.5"
              style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
            >
              <PortfolioAssetIcon symbol="USDC" size={13} className="w-3.5 h-3.5 object-contain shrink-0" />
              <span>{formatGasUsdc(activePool.estimatedGasCostUsdc)}</span>
            </div>
            <span className="text-[10px] font-mono block truncate" style={{ color: 'var(--fp-4)' }}>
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
              className="ai-focus-ring w-full px-5 py-3 rounded-full font-semibold text-xs sm:text-[13px] tracking-wide text-white transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer hover:brightness-110 hover:scale-[1.01] active:scale-[0.98] select-none"
              style={{
                fontFamily: 'var(--font-app)',
                background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
                boxShadow: '0 6px 22px rgba(152, 150, 255, 0.28)',
              }}
            >
              <span>
                Open {fromSym} → {toSym} in Swap
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-white shrink-0" />
            </button>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span className="text-[10px] font-mono text-white/45 leading-relaxed">
              Single-leg Arc DEX swap using live pool quote. External oracle is a price reference, not a second DEX venue.
            </span>
            {activeActionPayload && onNavigateTab && (
              <button
                type="button"
                onClick={handleOpenSwap}
                className="ai-focus-ring inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[10.5px] font-mono font-semibold text-white/80 hover:text-white hover:border-[rgba(152,150,255,0.38)] transition-colors cursor-pointer shrink-0"
                style={{
                  fontFamily: 'var(--fonts--space-mono)',
                  backgroundColor: '#0f111a',
                  borderColor: 'rgba(152, 150, 255, 0.20)',
                }}
              >
                <SlidersHorizontal className="w-3 h-3 text-[var(--secondary-colors--sky-sync)]" />
                <span>Customize in Swap</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── BLOCK 2: INTERACTIVE RANKED POOLS TABLE ── */}
      {scannedPools.length > 0 && (
        <div
          className="rounded-2xl border overflow-hidden"
          style={{
            backgroundColor: '#0f111a',
            borderColor: 'rgba(152, 150, 255, 0.16)',
          }}
        >
          <div
            className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2"
            style={{ borderColor: 'rgba(152, 150, 255, 0.12)' }}
          >
            <div className="flex items-center gap-2">
              <span
                className="text-[10.5px] font-mono font-semibold uppercase tracking-[1.6px]"
                style={{
                  fontFamily: 'var(--fonts--space-mono)',
                  color: 'var(--secondary-colors--sky-sync)',
                }}
              >
                Scanned Arc Pools
              </span>
            </div>
            {scannedPools.length > 1 && (
              <span
                className="text-[10px] font-mono"
                style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
              >
                Select a pool to load 1-click swap
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr
                  className="border-b text-[9px] font-mono uppercase tracking-[1px]"
                  style={{
                    fontFamily: 'var(--fonts--space-mono)',
                    color: 'var(--fp-4)',
                    borderColor: 'rgba(152, 150, 255, 0.10)',
                  }}
                >
                  <th className="py-2.5 pl-4 pr-2 font-normal">Pool</th>
                  <th className="py-2.5 px-2 font-normal text-right">Pool / Oracle</th>
                  <th className="py-2.5 px-2 font-normal text-right">Spread</th>
                  <th className="py-2.5 px-2 font-normal text-right">Quoted Edge</th>
                  <th className="py-2.5 pl-2 pr-4 font-normal text-right">Suitability</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[rgba(152,150,255,0.08)] text-xs tabular-nums">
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
                      className="ai-focus-ring transition-colors hover:bg-[#161926]/80 cursor-pointer"
                      style={
                        isSelected
                          ? {
                              backgroundColor: 'rgba(99, 102, 241, 0.09)',
                              boxShadow: 'inset 2px 0 0 #6366f1',
                            }
                          : undefined
                      }
                    >
                      <td className="py-3 pl-4 pr-2 whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <TokenPairIcons symbols={extractTokenSymbols(pool.pair, 2)} size={15} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`text-xs ${isSelected ? 'font-semibold text-white' : 'text-white/85'}`}
                                style={{ fontFamily: 'var(--font-app)' }}
                              >
                                {pool.pair}
                              </span>
                              <span
                                className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-white/[0.04] text-white/65"
                                style={{ fontFamily: 'var(--fonts--space-mono)' }}
                              >
                                {rowFrom} → {rowTo}
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>

                      <td
                        className="py-3 px-2 text-right font-mono text-[10.5px] text-white/75 whitespace-nowrap"
                        style={{ fontFamily: 'var(--fonts--space-mono)' }}
                      >
                        {formatRate(pool.poolRate)} / {formatRate(pool.oracleRate)}
                      </td>

                      <td
                        className="py-3 px-2 text-right font-mono text-[11px] font-bold text-white whitespace-nowrap"
                        style={{ fontFamily: 'var(--fonts--space-mono)' }}
                      >
                        {pool.grossSpreadPct}%
                      </td>

                      <td
                        className="py-3 px-2 text-right whitespace-nowrap font-semibold"
                        style={{
                          fontFamily: 'var(--fonts--space-grotesk)',
                          color: resolveQuotedEdgeColor(
                            rowQuotedEdge,
                            rowQuotedEdgePct,
                            'rgba(255, 255, 255, 0.8)'
                          ),
                        }}
                      >
                        <span className="inline-flex items-center justify-end gap-1">
                          <PortfolioAssetIcon symbol="USDC" size={12} className="w-3 h-3 object-contain shrink-0" />
                          {rowQuotedEdge !== null ? (
                            <span>{formatSignedUsdc(rowQuotedEdge)}</span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1"
                              style={{ color: 'rgba(255, 255, 255, 0.55)' }}
                              title="Live AMM quote unavailable; showing pre-slippage spot estimate"
                            >
                              <span>~{formatPlainUsdc(pool.netProfitUsdc)}</span>
                              <span
                                className="text-[9px] font-mono uppercase tracking-wide px-1 py-0.5 rounded bg-white/[0.04]"
                                style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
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
        <div
          className="rounded-2xl border overflow-hidden transition-colors"
          style={{
            backgroundColor: '#0f111a',
            borderColor: 'rgba(152, 150, 255, 0.16)',
          }}
        >
          <button
            type="button"
            aria-expanded={auditOpen}
            onClick={() => {
              soundService.play('pop')
              setAuditOpen((prev) => !prev)
            }}
            className="ai-focus-ring w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-[#161926]/80 transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: auditToneStyle.dot }}
                aria-hidden="true"
              />
              <span
                className="text-xs font-medium truncate"
                style={{ color: 'rgba(255, 255, 255, 0.84)' }}
              >
                {auditSummaryLine}
              </span>
            </div>

            <span
              className="inline-flex items-center gap-1.5 text-[10px] font-mono font-semibold shrink-0"
              style={{
                fontFamily: 'var(--fonts--space-mono)',
                color: 'var(--secondary-colors--sky-sync)',
              }}
            >
              {auditOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </span>
          </button>

          {auditOpen && (
            <div
              className="px-4 pb-3.5 pt-3 border-t space-y-2.5 animate-fade-in"
              style={{ borderColor: 'rgba(152, 150, 255, 0.10)' }}
            >
              {oracleEntries.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {oracleEntries.map(([sym, price]) => (
                    <span
                      key={sym}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10.5px] font-mono tabular-nums"
                      style={{
                        backgroundColor: '#161926',
                        borderColor: 'rgba(152, 150, 255, 0.14)',
                        color: 'rgba(255, 255, 255, 0.82)',
                      }}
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
                    className="px-3.5 py-2.5 rounded-xl border flex items-start gap-2.5"
                    style={{
                      backgroundColor: '#161926',
                      borderColor: 'rgba(152, 150, 255, 0.14)',
                    }}
                  >
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[8.5px] font-mono font-semibold uppercase tracking-wider shrink-0 mt-0.5"
                      style={{
                        fontFamily: 'var(--fonts--space-mono)',
                        color: tone.fg,
                        backgroundColor: '#0f111a',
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
                      <div className="text-xs font-semibold text-white leading-snug">
                        {String(entry?.title || 'Spread Scan Check')}
                      </div>
                      <div
                        className="text-[10.5px] font-mono leading-snug"
                        style={{ color: 'var(--fp-4)' }}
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

// src/components/pools/mainnet/BorrowPositionsTable.tsx
// Collapsible active borrow positions table styled with USDC Liquid Meridian tokens.

import { isCircleLoanId } from '../../../services/loanIdentity'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Shield,
  XCircle,
} from 'lucide-react'
import NetworkArc from '@web3icons/react/icons/networks/NetworkArc'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import CirBtcIcon from '../../../assets/Token-Icon/cirBTC Token.svg'
import { getExplorerAddressUrl } from '../../../config/networks/networkRegistry'
import { getTokenIcon } from '../../../config/tokenIcons'
import { classifyHealthFactor, type HealthFactorTier, type PendingLoanNotice } from '../../../services/borrowService'
import { Tooltip } from '../../common/Tooltip'
import { ProtocolIcon } from './ProtocolIcon'
import {
  formatApyPct,
  formatAssetAmount,
  formatHealthFactor,
  formatPositionAmount,
  formatRatePct,
  formatSignedUsdBadge,
  formatUsdValue,
  type EarnSortDirection,
} from './earnTableConfig'
import {
  getBorrowSpokeKey,
  sortBorrowPositionRows,
  summarizeBorrowPositions,
  type BorrowPositionRow,
  type BorrowPositionSortField,
} from './borrowTableConfig'

const POSITIONS_OPEN_STORAGE_KEY = 'arcis:borrow-positions-open:v1'

const POPOVER_SURFACE_STYLE: React.CSSProperties = {
  background: 'var(--v2-surface-solid)',
  border: '1px solid var(--v2-border)',
  boxShadow: '0 20px 44px -12px rgba(11, 26, 51, 0.16), 0 4px 12px -4px rgba(11, 83, 191, 0.08)',
  fontFamily: 'var(--v2-font-sans)',
}

const USD_BADGE_STYLE: React.CSSProperties = {
  color: 'var(--v2-ink-muted)',
  background: 'var(--v2-surface-subtle)',
  border: '1px solid var(--v2-border)',
}

const MORPHO_APP_URL = 'https://app.morpho.org'
const MENU_EDGE_MARGIN_PX = 12
const MENU_OFFSET_PX = 6

const HF_TIER_STYLES: Record<HealthFactorTier, { label: string; color: string; bg: string; border: string }> = {
  safe: {
    label: 'Safe',
    color: 'var(--v2-mainnet-text)',
    bg: 'var(--v2-mainnet-soft)',
    border: 'color-mix(in srgb, var(--v2-mainnet) 25%, transparent)',
  },
  caution: {
    label: 'Caution',
    color: 'var(--v2-testnet)',
    bg: 'var(--v2-testnet-soft)',
    border: 'color-mix(in srgb, var(--v2-testnet) 28%, transparent)',
  },
  danger: {
    label: 'Danger',
    color: 'var(--v2-danger)',
    bg: 'var(--v2-danger-soft)',
    border: 'color-mix(in srgb, var(--v2-danger) 28%, transparent)',
  },
  neutral: {
    label: 'Unknown',
    color: 'var(--v2-ink-muted)',
    bg: 'var(--v2-surface-subtle)',
    border: 'var(--v2-border)',
  },
}

function getMorphoMarketUrl(chain: string, marketId: string): string | null {
  if (chain.trim().toLowerCase() !== 'arc' || !/^0x[a-fA-F0-9]{64}$/.test(marketId)) return null
  return `${MORPHO_APP_URL}/arc/variable/${marketId}`
}

export type BorrowRowAction = 'repay' | 'borrow' | 'collateral' | 'close'
export type BorrowSourceStatus = 'ready' | 'loading' | 'partial' | 'stale' | 'unavailable'

function isFiniteNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function formatSourceIssue(label: string, state: BorrowSourceStatus): string | null {
  if (state === 'unavailable') return `${label} positions unavailable`
  if (state === 'stale') return `${label} positions stale (cached)`
  if (state === 'partial') return `${label} positions incomplete`
  return null
}

export interface BorrowPositionsTableProps {
  rows: readonly BorrowPositionRow[]
  walletConnected: boolean
  isLoadingAccrued?: boolean
  pendingMarketIds?: readonly string[]
  pendingVerification?: readonly PendingLoanNotice[]
  status?: {
    morpho: BorrowSourceStatus
    aave: BorrowSourceStatus
    onRetry?: () => void
  }
  onSelectRow: (row: BorrowPositionRow, action: BorrowRowAction) => void
  onManageCollateral?: (reserveId: string) => void
}

function loadPositionsOpenPreference(): boolean {
  if (typeof window === 'undefined') return true
  try {
    const raw = window.localStorage.getItem(POSITIONS_OPEN_STORAGE_KEY)
    if (raw === '0' || raw === 'false') return false
    return true
  } catch {
    return true
  }
}

function savePositionsOpenPreference(open: boolean): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(POSITIONS_OPEN_STORAGE_KEY, open ? '1' : '0')
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

function resolveBorrowTokenIcon(symbol: string, logoUri?: string | null): string {
  if (logoUri) return logoUri
  const upper = symbol.trim().toUpperCase()
  if (upper === 'EURC') return EurcIcon
  if (upper === 'CIRBTC' || upper === 'BTC') return CirBtcIcon
  return getTokenIcon(symbol) ?? UsdcIcon
}

export default function BorrowPositionsTable({
  rows,
  walletConnected,
  isLoadingAccrued = false,
  pendingMarketIds = [],
  pendingVerification = [],
  status,
  onSelectRow,
  onManageCollateral,
}: BorrowPositionsTableProps) {
  const [isOpen, setIsOpen] = useState<boolean>(() => loadPositionsOpenPreference())
  const [sortField, setSortField] = useState<BorrowPositionSortField>('loan')
  const [sortDirection, setSortDirection] = useState<EarnSortDirection>('desc')
  const [menuRowKey, setMenuRowKey] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  const closeMenu = useCallback((restoreFocus = false) => {
    setMenuRowKey((current) => {
      if (restoreFocus && current) {
        triggerRefs.current[current]?.focus({ preventScroll: true })
      }
      return null
    })
  }, [])

  // Position the unzoomed portal menu within the visual viewport (flip above if clipped below).
  useLayoutEffect(() => {
    if (!menuRowKey) return
    const menu = menuRef.current
    const trigger = triggerRefs.current[menuRowKey]
    if (!menu || !trigger) return

    const place = () => {
      const rect = trigger.getBoundingClientRect()
      const viewport = window.visualViewport
      const vw = viewport?.width ?? window.innerWidth
      const vh = viewport?.height ?? window.innerHeight
      const menuRect = menu.getBoundingClientRect()
      const menuW = menuRect.width || 192
      const menuH = menuRect.height || 160

      const left = Math.max(
        MENU_EDGE_MARGIN_PX,
        Math.min(rect.right - menuW, vw - menuW - MENU_EDGE_MARGIN_PX)
      )
      const fitsBelow = rect.bottom + MENU_OFFSET_PX + menuH <= vh - MENU_EDGE_MARGIN_PX
      const top = fitsBelow
        ? rect.bottom + MENU_OFFSET_PX
        : Math.max(MENU_EDGE_MARGIN_PX, rect.top - MENU_OFFSET_PX - menuH)

      menu.style.left = `${left}px`
      menu.style.top = `${top}px`
      menu.style.visibility = 'visible'
    }

    place()
    const firstItem = menu.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')
    firstItem?.focus({ preventScroll: true })

    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    return () => {
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
    }
  }, [menuRowKey])

  useEffect(() => {
    if (!menuRowKey) return
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (menuRef.current?.contains(target)) return
      const trigger = triggerRefs.current[menuRowKey]
      if (trigger?.contains(target)) return
      closeMenu(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeMenu(true)
      }
    }
    const handleViewportChange = () => closeMenu(false)
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('scroll', handleViewportChange, true)
    window.addEventListener('resize', handleViewportChange)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('scroll', handleViewportChange, true)
      window.removeEventListener('resize', handleViewportChange)
    }
  }, [menuRowKey, closeMenu])

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')
    )
    if (items.length === 0) return
    const index = items.indexOf(document.activeElement as HTMLElement)
    let nextIndex: number | null = null
    if (event.key === 'ArrowDown') nextIndex = index < 0 ? 0 : (index + 1) % items.length
    else if (event.key === 'ArrowUp') nextIndex = index <= 0 ? items.length - 1 : index - 1
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = items.length - 1
    else if (event.key === 'Tab') {
      closeMenu(true)
      return
    }
    if (nextIndex !== null) {
      event.preventDefault()
      items[nextIndex].focus({ preventScroll: true })
    }
  }

  const sortedRows = useMemo(
    () => sortBorrowPositionRows(rows, { field: sortField, direction: sortDirection }),
    [rows, sortField, sortDirection]
  )
  const summary = useMemo(() => summarizeBorrowPositions(rows), [rows])
  const pendingMarketSet = useMemo(
    () => new Set(pendingMarketIds.map((id) => id.toLowerCase())),
    [pendingMarketIds]
  )
  const isIndexing = pendingMarketSet.size > 0
  const lowestHfTier = classifyHealthFactor(summary.lowestHealthFactor)
  const lowestHfStyle = HF_TIER_STYLES[lowestHfTier]
  const totalDebtLabel = formatUsdValue(summary.totalDebtUsd)
  const totalCollateralLabel = formatUsdValue(summary.totalCollateralUsd)

  const statusIssues = useMemo(() => {
    if (!status) return []
    return [
      formatSourceIssue('Morpho', status.morpho),
      formatSourceIssue('Aave V4', status.aave),
    ].filter((msg): msg is string => Boolean(msg))
  }, [status])

  // Hide only when wallet is disconnected, or when there are no loans, errors, or pending notices to show.
  if (!walletConnected || (rows.length === 0 && statusIssues.length === 0 && pendingVerification.length === 0)) {
    return null
  }

  const handleToggleOpen = () => {
    setIsOpen((prev) => {
      const next = !prev
      savePositionsOpenPreference(next)
      if (!next) closeMenu()
      return next
    })
  }

  const handleSort = (field: BorrowPositionSortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortField(field)
      setSortDirection(field === 'network' ? 'asc' : 'desc')
    }
  }

  const handleOpenMenu = (rowKey: string, event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    setMenuRowKey((prev) => (prev === rowKey ? null : rowKey))
  }

  const activeMenuRow = menuRowKey ? rows.find((r) => r.rowKey === menuRowKey) ?? null : null
  const activeMenuCollateralReserveId = activeMenuRow?.spokeCollateralItems?.find((item) => item.reserveId)?.reserveId
  const activeMenuMorphoUrl = activeMenuRow ? getMorphoMarketUrl(activeMenuRow.chain, activeMenuRow.marketId) : null

  const renderSortHeader = (label: string, field: BorrowPositionSortField, padClass: string) => {
    const isSorted = sortField === field
    return (
      <th
        scope="col"
        aria-sort={isSorted ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}
        className={`group/header py-3 ${padClass} text-left font-medium whitespace-nowrap select-none`}
      >
        <button
          type="button"
          aria-label={`Sort by ${label}`}
          onClick={() => handleSort(field)}
          className="inline-flex items-center gap-1 hover:text-[var(--v2-ink)] transition-colors cursor-pointer rounded-sm v2-focus-ring"
          style={{ color: isSorted ? 'var(--v2-ink)' : 'var(--v2-ink-muted)' }}
        >
          <span>{label}</span>
          <ArrowDown
            size={12}
            className={`transition-[transform,opacity] duration-200 ${
              isSorted
                ? `opacity-100 ${sortDirection === 'asc' ? 'rotate-180' : ''}`
                : 'opacity-0 group-hover/header:opacity-70'
            }`}
            style={{ color: isSorted ? 'var(--v2-accent)' : 'var(--v2-ink-muted)' }}
            aria-hidden="true"
          />
        </button>
      </th>
    )
  }

  return (
    <section
      data-testid="borrow-positions-section"
      className="meridian-glass w-full rounded-2xl overflow-hidden"
    >
      {/* ── Collapsible Header Bar ── */}
      <button
        type="button"
        data-testid="borrow-positions-toggle"
        aria-expanded={isOpen}
        aria-controls="borrow-positions-panel"
        onClick={handleToggleOpen}
        className={`w-full flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3.5 text-left transition-colors hover:bg-[var(--v2-surface-subtle)]/55 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--v2-accent)] cursor-pointer bg-[rgba(244,249,255,0.62)] ${
          isOpen ? 'border-b border-[var(--v2-border)]' : ''
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <h3 className="text-sm sm:text-base font-semibold text-[var(--v2-ink)] tracking-[-0.015em] truncate">
            Your Loans
          </h3>
          <span
            data-testid="borrow-positions-count"
            className="inline-flex items-center justify-center min-w-[22px] h-[20px] px-1.5 rounded-full text-[11px] font-semibold v2-tabular shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-[var(--v2-accent)]/20"
            style={{ fontFamily: 'var(--v2-font-mono)' }}
          >
            {statusIssues.length > 0 && rows.length === 0 ? '—' : rows.length}
          </span>
          {isIndexing && (
            <span
              data-testid="borrow-positions-indexing"
              aria-live="polite"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0"
              style={{
                color: 'var(--v2-testnet)',
                background: 'var(--v2-testnet-soft)',
                border: '1px solid color-mix(in srgb, var(--v2-testnet) 28%, transparent)',
              }}
            >
              <RefreshCw size={10} className="arcis-spin" aria-hidden="true" />
              <span>Indexing…</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
          <div
            data-testid="borrow-positions-summary"
            className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] v2-tabular"
          >
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full"
              style={USD_BADGE_STYLE}
              title={summary.missingDebtCount > 0 ? `Partial · ${summary.missingDebtCount} loan(s) unpriced` : 'Total active debt'}
            >
              <span className="text-[var(--v2-ink-muted)]">Debt</span>
              <span className="font-semibold text-[var(--v2-ink)]">
                {totalDebtLabel ?? '—'}
                {summary.missingDebtCount > 0 && totalDebtLabel ? ' · Partial' : ''}
              </span>
            </span>
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full"
              style={USD_BADGE_STYLE}
              title={summary.missingCollateralCount > 0 ? `Partial · ${summary.missingCollateralCount} collateral source(s) unpriced` : 'Total collateral (shared Aave spokes counted once)'}
            >
              <span className="text-[var(--v2-ink-muted)]">Collateral</span>
              <span className="font-semibold text-[var(--v2-ink)]">
                {totalCollateralLabel ?? '—'}
                {summary.missingCollateralCount > 0 && totalCollateralLabel ? ' · Partial' : ''}
              </span>
            </span>
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full"
              style={{
                color: lowestHfStyle.color,
                background: lowestHfStyle.bg,
                border: `1px solid ${lowestHfStyle.border}`,
              }}
              title="Lowest Health Factor across active loans"
            >
              <span className="opacity-85">Min HF</span>
              <span className="font-semibold">
                {summary.lowestHealthFactor !== null
                  ? `${formatHealthFactor(summary.lowestHealthFactor)} ${lowestHfStyle.label}`
                  : '—'}
              </span>
            </span>
          </div>
          <ChevronDown
            size={16}
            className={`text-[var(--v2-ink-muted)] transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
            style={{ willChange: 'transform' }}
            aria-hidden="true"
          />
        </div>
      </button>

      {/* ── Collapsible Table Panel ── */}
      {isOpen && (
        <div id="borrow-positions-panel">
          {statusIssues.length > 0 && (
            <div
              role="alert"
              data-testid="borrow-positions-status-alert"
              className={`flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs ${
                rows.length > 0 ? 'border-b border-[var(--v2-border)]' : ''
              }`}
              style={{
                color: statusIssues.some((m) => m.includes('unavailable'))
                  ? 'var(--v2-danger)'
                  : 'var(--v2-testnet)',
                background: statusIssues.some((m) => m.includes('unavailable'))
                  ? 'var(--v2-danger-soft)'
                  : 'var(--v2-testnet-soft)',
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
                <span>
                  {statusIssues.join(' · ')}
                  {rows.length > 0 ? '. Actions are paused until data refreshes.' : '.'}
                </span>
              </div>
              {status?.onRetry && (
                <button
                  type="button"
                  onClick={status.onRetry}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--v2-surface-solid)] border border-current/25 text-current text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer shrink-0 v2-focus-ring"
                >
                  Retry
                </button>
              )}
            </div>
          )}
          {rows.length > 0 && (
          <div data-testid="borrow-positions-table-container" className="overflow-x-auto">
          <table
            data-testid="borrow-positions-table"
            className="w-full text-left border-collapse min-w-[880px]"
          >
            <thead className="bg-[rgba(244,249,255,0.55)]">
              <tr className="border-b border-[var(--v2-border)] text-xs text-[var(--v2-ink-muted)]">
                {renderSortHeader('Network', 'network', 'pl-5 pr-3 w-[96px]')}
                {renderSortHeader('Loan', 'loan', 'px-3 min-w-[160px]')}
                {renderSortHeader('Collateral', 'collateral', 'px-3 min-w-[170px]')}
                {renderSortHeader('Rate', 'rate', 'px-3 min-w-[110px]')}
                {renderSortHeader('Health', 'health', 'px-3 min-w-[100px]')}
                {renderSortHeader('Utilization', 'utilization', 'px-3 min-w-[105px]')}
                {renderSortHeader('Interest / Net Borrow Cost to Date', 'accruedInterest', 'px-3 min-w-[155px]')}
                <th scope="col" className="py-3 pl-3 pr-5 text-right font-medium w-[132px]">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>

            <tbody>
              {sortedRows.map((row) => {
                const isAave = row.protocol.toUpperCase() === 'AAVE'
                const spokeShareCount = row.isSpokeCollateral
                  ? (summary.sharedSpokeCounts[getBorrowSpokeKey(row)] ?? 1)
                  : 1
                const isSharedSpoke = spokeShareCount > 1
                const isRowIndexing = pendingMarketSet.has(row.marketId.toLowerCase())
                const loanIcon = resolveBorrowTokenIcon(row.loanSymbol, row.loanLogoUri)
                const collateralIcon = row.collateralSymbol
                  ? resolveBorrowTokenIcon(row.collateralSymbol, row.collateralLogoUri)
                  : null
                const loanUsdLabel = formatUsdValue(row.loanUsd)
                const collateralUsdLabel = formatUsdValue(row.collateralUsd)
                const accruedUsdLabel = formatSignedUsdBadge(row.accruedInterestUsd)

                const hfTier = classifyHealthFactor(row.healthFactor)
                const hfStyle = HF_TIER_STYLES[hfTier]
                const mobileRiskMeta = row.liquidationPrice
                  ? `Liq. ${row.liquidationPrice}${row.liquidationPriceSymbol ? ` ${row.liquidationPriceSymbol}` : ''}`
                  : row.ltv !== null && Number.isFinite(row.ltv)
                    ? `LTV ${formatRatePct(row.ltv)}`
                    : null

                const rateTooltip = (
                  <div className="space-y-1 text-[11px]">
                    <div className="flex justify-between gap-4">
                      <span className="text-[var(--v2-ink-muted)]">Variable Instant</span>
                      <span className="v2-tabular text-[var(--v2-ink)]">{formatApyPct(row.rateApy)}</span>
                    </div>
                    {row.market?.borrowRate6h != null && (
                      <div className="flex justify-between gap-4">
                        <span className="text-[var(--v2-ink-muted)]">6h Avg</span>
                        <span className="v2-tabular text-[var(--v2-ink)]">{formatApyPct(row.market.borrowRate6h)}</span>
                      </div>
                    )}
                    {row.market?.borrowRate7d != null && (
                      <div className="flex justify-between gap-4">
                        <span className="text-[var(--v2-ink-muted)]">7d Avg</span>
                        <span className="v2-tabular text-[var(--v2-ink)]">{formatApyPct(row.market.borrowRate7d)}</span>
                      </div>
                    )}
                    {row.market?.borrowRate30d != null && (
                      <div className="flex justify-between gap-4">
                        <span className="text-[var(--v2-ink-muted)]">30d Avg</span>
                        <span className="v2-tabular text-[var(--v2-ink)]">{formatApyPct(row.market.borrowRate30d)}</span>
                      </div>
                    )}
                  </div>
                )

                const healthTooltip = (
                  <div className="space-y-1 text-[11px]">
                    <div className="flex justify-between gap-4">
                      <span className="text-[var(--v2-ink-muted)]">LTV</span>
                      <span className="v2-tabular text-[var(--v2-ink)]">
                        {isFiniteNumber(row.ltv) ? `${(row.ltv * 100).toFixed(2)}%` : '—'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span className="text-[var(--v2-ink-muted)]">{isAave ? 'Weighted CF' : 'LLTV'}</span>
                      <span className="v2-tabular text-[var(--v2-ink)]">
                        {isFiniteNumber(row.lltv) ? `${(row.lltv * 100).toFixed(2)}%` : '—'}
                      </span>
                    </div>
                    {row.liquidationPrice && (
                      <div className="flex justify-between gap-4">
                        <span className="text-[var(--v2-ink-muted)]">Liquidation</span>
                        <span className="v2-tabular text-[var(--v2-ink)]">
                          {row.liquidationPrice} {row.liquidationPriceSymbol ?? ''}
                        </span>
                      </div>
                    )}
                  </div>
                )

                const collateralTooltip = row.isSpokeCollateral ? (
                  <div className="min-w-[200px] space-y-1.5 text-[11px]">
                    <div className="font-medium text-[var(--v2-ink)]">Spoke Collateral (Aave V4)</div>
                    {isSharedSpoke && (
                      <div className="text-[var(--v2-testnet)] font-medium">
                        Shared across {spokeShareCount} loans on this spoke (counted once in total).
                      </div>
                    )}
                    {row.spokeCollateralItems && row.spokeCollateralItems.length > 0 ? (
                      row.spokeCollateralItems.map((item) => (
                        <div key={item.reserveId ?? item.symbol} className="flex items-center justify-between gap-4">
                          <span className="text-[var(--v2-ink-muted)]">
                            {formatPositionAmount(item.amount)} {item.symbol}
                          </span>
                          <span className="v2-tabular text-[var(--v2-ink)]">
                            {formatUsdValue(item.usd) ?? '—'}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="text-[var(--v2-ink-muted)]">Shared across this spoke.</div>
                    )}
                  </div>
                ) : (
                  `Exact: ${row.collateralFormatted ?? '—'} ${row.collateralSymbol ?? ''}`.trim()
                )

                const isAaveReadOnly = isAave && (row.aaveBorrow?.canRepay === false || !row.market)
                const isMorphoReadOnly = !isAave && Boolean(row.loan && (!isCircleLoanId(row.loan.loanId) || row.loan.borrowedNumber == null))
                const readOnly = isAaveReadOnly || isMorphoReadOnly
                const rowSourceState: BorrowSourceStatus = status ? (isAave ? status.aave : status.morpho) : 'ready'
                const actionsBlocked = !readOnly && rowSourceState !== 'ready'
                const rowInteractive = !readOnly && !actionsBlocked
                const isMenuOpen = menuRowKey === row.rowKey

                return (
                  <tr
                    key={row.rowKey}
                    data-testid={`borrow-position-row-${row.rowKey}`}
                    role={rowInteractive ? 'button' : undefined}
                    tabIndex={rowInteractive ? 0 : undefined}
                    aria-label={rowInteractive ? `Manage ${row.loanSymbol} borrow position` : undefined}
                    onClick={rowInteractive ? () => onSelectRow(row, 'repay') : undefined}
                    onKeyDown={rowInteractive ? (e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        onSelectRow(row, 'repay')
                      }
                    } : undefined}
                    className={`pool-row group border-b border-[var(--v2-border)] last:border-b-0 transition-colors ${
                      rowInteractive
                        ? 'hover:bg-[var(--v2-surface-subtle)]/65 cursor-pointer focus-visible:bg-[var(--v2-accent-soft)]/70'
                        : 'cursor-default'
                    }`}
                  >
                    {/* 1. Network */}
                    <td className="py-3.5 pl-5 pr-3">
                      <span
                        title={row.chain}
                        className="inline-flex items-center justify-center w-7 h-7 rounded-full overflow-hidden ring-1 ring-[var(--v2-border)]"
                      >
                        <NetworkArc variant="background" size={28} aria-label={row.chain} />
                      </span>
                    </td>

                    {/* 2. Loan */}
                    <td className="py-3.5 px-3 v2-tabular">
                      <Tooltip
                        surface="light"
                        portal
                        content={`Exact: ${row.loanFormatted || '—'} ${row.loanSymbol} (${isAave ? 'Aave V4' : 'Morpho Blue'})`}
                        position="top"
                        align="start"
                        maxWidth={260}
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="relative inline-flex shrink-0">
                            <ProtocolIcon protocol={row.protocol} size={24} />
                            <img
                              src={loanIcon}
                              alt={row.loanSymbol}
                              className="absolute -bottom-1 -right-1 w-[17px] h-[17px] rounded-full bg-[var(--v2-surface-solid)] ring-2 ring-[var(--v2-surface-solid)] object-contain"
                            />
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="text-sm font-semibold text-[var(--v2-ink)] whitespace-nowrap">
                              {formatAssetAmount(row.loanAmount, row.loanSymbol, { mode: 'position' })}
                            </span>
                            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                              {loanUsdLabel ? (
                                <span
                                  className="block w-fit px-1.5 py-px rounded-full text-[10px]"
                                  style={USD_BADGE_STYLE}
                                >
                                  {loanUsdLabel}
                                </span>
                              ) : (
                                <span
                                  className="block text-[11px] text-[var(--v2-ink-muted)] cursor-help"
                                  title="USD price unavailable"
                                >
                                  —
                                </span>
                              )}
                              {isRowIndexing && (
                                <span
                                  className="inline-flex items-center gap-1 px-1.5 py-px rounded-full text-[10px] font-semibold whitespace-nowrap"
                                  style={{
                                    color: 'var(--v2-testnet)',
                                    background: 'var(--v2-testnet-soft)',
                                    border: '1px solid color-mix(in srgb, var(--v2-testnet) 28%, transparent)',
                                  }}
                                >
                                  <RefreshCw size={9} className="arcis-spin" aria-hidden="true" />
                                  <span>Syncing</span>
                                </span>
                              )}
                              {!isAave && row.loan?.dataStatus === 'PENDING' && (
                                <span
                                  className="inline-flex items-center px-1.5 py-px rounded-full text-[10px] font-semibold whitespace-nowrap"
                                  style={{
                                    color: 'var(--v2-testnet)',
                                    background: 'var(--v2-testnet-soft)',
                                    border: '1px solid color-mix(in srgb, var(--v2-testnet) 28%, transparent)',
                                  }}
                                  title="Circle loan indexing is still pending."
                                >
                                  Pending
                                </span>
                              )}
                              {!isAave && row.loan?.dataStatus === 'PARTIAL' && (
                                <span
                                  className="inline-flex items-center px-1.5 py-px rounded-full text-[10px] font-semibold whitespace-nowrap"
                                  style={{
                                    color: 'var(--v2-testnet)',
                                    background: 'var(--v2-testnet-soft)',
                                    border: '1px solid color-mix(in srgb, var(--v2-testnet) 28%, transparent)',
                                  }}
                                  title="Some secondary metrics are unavailable for this position."
                                >
                                  Partial
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </Tooltip>
                    </td>

                    {/* 3. Collateral */}
                    <td className="py-3.5 px-3 v2-tabular">
                      {row.isSpokeCollateral ? (() => {
                        const items = row.spokeCollateralItems ?? []
                        const spokeTag = row.aaveBorrow?.spokeName
                          ? `Spoke · ${row.aaveBorrow.spokeName}${isSharedSpoke ? ` · Shared (${spokeShareCount})` : ''}`
                          : isSharedSpoke
                            ? `Shared spoke (${spokeShareCount})`
                            : 'Spoke'
                        return (
                          <Tooltip surface="light" portal content={collateralTooltip} position="top" align="start" maxWidth={260}>
                            <div>
                              {items.length === 1 ? (
                                <div className="inline-flex items-center gap-2 whitespace-nowrap">
                                  <img
                                    src={resolveBorrowTokenIcon(items[0].symbol, items[0].logoUri)}
                                    alt={items[0].symbol}
                                    className="w-4 h-4 rounded-full bg-[var(--v2-surface-subtle)] shrink-0 object-contain"
                                  />
                                  <span className="text-sm font-medium text-[var(--v2-ink)]">
                                    {formatPositionAmount(items[0].amount)} {items[0].symbol}
                                  </span>
                                </div>
                              ) : items.length > 1 ? (
                                <div className="inline-flex items-center gap-2 whitespace-nowrap">
                                  <span className="inline-flex items-center -space-x-1.5 shrink-0">
                                    {items.slice(0, 3).map((item) => (
                                      <img
                                        key={item.reserveId ?? item.symbol}
                                        src={resolveBorrowTokenIcon(item.symbol, item.logoUri)}
                                        alt={item.symbol}
                                        className="w-4 h-4 rounded-full bg-[var(--v2-surface-solid)] ring-1 ring-[var(--v2-surface-solid)] object-contain"
                                      />
                                    ))}
                                  </span>
                                  <span className="text-sm font-medium text-[var(--v2-ink)]">
                                    {items.slice(0, 2).map((item) => item.symbol).join(' · ')}
                                    {items.length > 2 ? ` +${items.length - 2}` : ''}
                                  </span>
                                </div>
                              ) : (
                                <div className="text-sm font-medium text-[var(--v2-ink)] whitespace-nowrap">
                                  {collateralUsdLabel ?? '—'}
                                </div>
                              )}
                              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                {items.length > 0 && (
                                  collateralUsdLabel ? (
                                    <span
                                      className="inline-block px-1.5 py-px rounded-full text-[10px]"
                                      style={USD_BADGE_STYLE}
                                    >
                                      {collateralUsdLabel}
                                    </span>
                                  ) : (
                                    <span
                                      className="text-[11px] text-[var(--v2-ink-muted)] cursor-help"
                                      title="USD price unavailable"
                                    >
                                      —
                                    </span>
                                  )
                                )}
                                <span
                                  className="block w-fit px-1.5 py-px rounded-full text-[10px]"
                                  style={USD_BADGE_STYLE}
                                >
                                  {spokeTag}
                                </span>
                              </div>
                            </div>
                          </Tooltip>
                        )
                      })() : row.collateralAmount !== null && row.collateralSymbol ? (
                        <Tooltip surface="light" portal content={collateralTooltip} position="top" align="start" maxWidth={260}>
                          <div>
                            <div className="inline-flex items-center gap-2 whitespace-nowrap">
                              {collateralIcon && (
                                <img
                                  src={collateralIcon}
                                  alt={row.collateralSymbol}
                                  className="w-4 h-4 rounded-full bg-[var(--v2-surface-subtle)] shrink-0 object-contain"
                                />
                              )}
                              <span className="text-sm font-medium text-[var(--v2-ink)]">
                                {formatPositionAmount(row.collateralAmount)} {row.collateralSymbol}
                              </span>
                            </div>
                            {collateralUsdLabel ? (
                              <span
                                className="block w-fit mt-0.5 px-1.5 py-px rounded-full text-[10px]"
                                style={USD_BADGE_STYLE}
                              >
                                {collateralUsdLabel}
                              </span>
                            ) : (
                              <span
                                className="block mt-0.5 text-[11px] text-[var(--v2-ink-muted)] cursor-help"
                                title="USD price unavailable"
                              >
                                —
                              </span>
                            )}
                          </div>
                        </Tooltip>
                      ) : (
                        <span className="text-sm text-[var(--v2-ink-muted)]">—</span>
                      )}
                    </td>

                    {/* 4. Rate */}
                    <td className="py-3.5 px-3 text-left v2-tabular text-sm font-semibold text-[var(--v2-ink)] whitespace-nowrap">
                      <Tooltip surface="light" portal content={rateTooltip} position="top" align="start" maxWidth={220}>
                        <span>{formatApyPct(row.rateApy)}</span>
                      </Tooltip>
                    </td>

                    {/* 5. Health */}
                    <td className="py-3.5 px-3 text-left v2-tabular whitespace-nowrap">
                      <Tooltip surface="light" portal content={healthTooltip} position="top" align="start" maxWidth={220}>
                        <div className="cursor-help">
                          {isFiniteNumber(row.healthFactor) ? (
                            <>
                              <div className="inline-flex items-center gap-1.5">
                                <span
                                  className="text-sm font-semibold"
                                  style={{ color: hfStyle.color }}
                                >
                                  {formatHealthFactor(row.healthFactor)}
                                </span>
                                <span
                                  className="px-1.5 py-px rounded-full text-[10px] font-semibold"
                                  style={{
                                    color: hfStyle.color,
                                    background: hfStyle.bg,
                                    border: `1px solid ${hfStyle.border}`,
                                  }}
                                >
                                  {hfStyle.label}
                                </span>
                              </div>
                              {mobileRiskMeta && (
                                <span className="block mt-0.5 text-[10px] font-medium text-[var(--v2-ink-muted)]">
                                  {mobileRiskMeta}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-sm font-semibold text-[var(--v2-ink-muted)]">—</span>
                          )}
                        </div>
                      </Tooltip>
                    </td>

                    {/* 6. Utilization */}
                    <td className="py-3.5 px-3 text-left v2-tabular text-sm text-[var(--v2-ink)] whitespace-nowrap">
                      {isFiniteNumber(row.utilization) ? `${(row.utilization * 100).toFixed(2)}%` : '—'}
                    </td>

                    {/* 7. Accrued Interest */}
                    <td className="py-3.5 px-3 v2-tabular text-[var(--v2-ink)] whitespace-nowrap">
                      {isLoadingAccrued && row.accruedInterestAmount === null ? (
                        <div
                          className="space-y-1.5"
                          aria-label="Loading accrued interest"
                          data-testid="accrued-interest-skeleton"
                        >
                          <div className="h-4 w-20 rounded-md animate-pulse bg-[var(--v2-surface-subtle)]" />
                          <div className="h-3 w-12 rounded-full animate-pulse bg-[var(--v2-surface-subtle)]" />
                        </div>
                      ) : row.accruedInterestAmount !== null ? (
                        <Tooltip
                          surface="light"
                          portal
                          content={`${!isAave && row.loan?.netBorrowCost != null ? 'Net borrow cost to date' : 'Accrued interest'} · Exact: ${row.accruedInterestFormatted ?? formatPositionAmount(row.accruedInterestAmount)} ${row.loanSymbol}`}
                          position="top"
                          align="start"
                          maxWidth={280}
                        >
                          <div>
                            <div className="inline-flex items-center gap-2 whitespace-nowrap">
                              <img
                                src={loanIcon}
                                alt={row.loanSymbol}
                                className="w-4 h-4 rounded-full bg-[var(--v2-surface-subtle)] shrink-0 object-contain"
                              />
                              <span className="text-sm font-medium text-[var(--v2-ink)]">
                                {formatPositionAmount(row.accruedInterestAmount)} {row.loanSymbol}
                              </span>
                            </div>
                            {accruedUsdLabel ? (
                              <span
                                className="block w-fit mt-0.5 px-1.5 py-px rounded-full text-[10px]"
                                style={USD_BADGE_STYLE}
                              >
                                {accruedUsdLabel}
                              </span>
                            ) : (
                              <span
                                className="block mt-0.5 text-[11px] text-[var(--v2-ink-muted)] cursor-help"
                                title="USD price unavailable"
                              >
                                —
                              </span>
                            )}
                          </div>
                        </Tooltip>
                      ) : (
                        <Tooltip
                          surface="light"
                          portal
                          content="Accrued interest is currently unavailable for this position."
                          position="top"
                          align="start"
                          maxWidth={240}
                        >
                          <span
                            className="text-sm text-[var(--v2-ink-muted)] cursor-help"
                            aria-label="Accrued interest is currently unavailable for this position."
                          >
                            —
                          </span>
                        </Tooltip>
                      )}
                    </td>

                    {/* 8. Row Action Menu (...) */}
                    <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                      {isAaveReadOnly ? (
                        row.aaveBorrow?.spokeAddress ? (
                          <a
                            href={getExplorerAddressUrl(row.chain, row.aaveBorrow.spokeAddress, 'mainnet')}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs font-medium text-[var(--v2-accent-hover)] hover:underline whitespace-nowrap rounded-sm v2-focus-ring"
                            title="This Aave V4 position cannot be managed right now. View the spoke on the explorer."
                          >
                            Read only · Explorer
                          </a>
                        ) : (
                          <span
                            className="text-xs font-medium text-[var(--v2-ink-muted)] whitespace-nowrap"
                            title="This Aave V4 position cannot be managed right now."
                          >
                            Read only
                          </span>
                        )
                      ) : isMorphoReadOnly ? (
                        <a
                          href={getMorphoMarketUrl(row.chain, row.marketId) ?? `${MORPHO_APP_URL}/`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="morpho-review-link inline-flex items-center gap-0.5 text-xs font-medium text-[var(--v2-accent-hover)] hover:underline whitespace-nowrap rounded-sm v2-focus-ring"
                          title={
                            row.loan?.dataStatus === 'PENDING'
                              ? 'Circle loan indexing is still pending. Check the position on Morpho.'
                              : row.loan?.borrowedNumber == null
                                ? 'Borrowed balance unavailable. Manage the position on Morpho.'
                                : 'Circle loan ID unavailable for this market. Manage the position on Morpho.'
                          }
                        >
                          {row.loan?.dataStatus === 'PENDING' ? (
                            'Pending · Open Morpho'
                          ) : (
                            <>
                              <span>Review on Morpho</span>
                              <ChevronRight
                                size={14}
                                aria-hidden="true"
                                className="morpho-review-chevron shrink-0"
                              />
                            </>
                          )}
                        </a>
                      ) : (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={actionsBlocked}
                            title={
                              actionsBlocked
                                ? rowSourceState === 'loading'
                                  ? 'Syncing position…'
                                  : 'Position data is incomplete or stale — retry to manage.'
                                : undefined
                            }
                            onClick={(e) => {
                              e.stopPropagation()
                              onSelectRow(row, 'repay')
                            }}
                            aria-label={`Repay ${row.loanSymbol} loan`}
                            className="meridian-glass-quiet inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold text-[var(--v2-accent-hover)] hover:bg-[var(--v2-accent-soft)] transition-[background-color,border-color,color,transform,opacity] duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed v2-focus-ring"
                          >
                            Repay
                          </button>
                          <button
                            ref={(el) => {
                              triggerRefs.current[row.rowKey] = el
                            }}
                            type="button"
                            disabled={actionsBlocked}
                            data-testid="borrow-position-manage-button"
                            aria-label="Manage your position"
                            aria-haspopup="menu"
                            aria-expanded={isMenuOpen}
                            title={
                              actionsBlocked
                                ? rowSourceState === 'loading'
                                  ? 'Syncing position…'
                                  : 'Position data is incomplete or stale — retry to manage.'
                                : undefined
                            }
                            onClick={(e) => handleOpenMenu(row.rowKey, e)}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-full transition-colors cursor-pointer hover:bg-[var(--v2-surface-subtle)] hover:text-[var(--v2-ink)] disabled:opacity-50 disabled:cursor-not-allowed v2-focus-ring"
                            style={{ color: isMenuOpen ? 'var(--v2-ink)' : 'var(--v2-ink-muted)' }}
                          >
                            <MoreHorizontal size={16} />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
          )}
          {pendingVerification.length > 0 && (
            <div
              data-testid="borrow-positions-pending-note"
              className={`px-5 py-2.5 text-[11px] text-[var(--v2-ink-muted)] bg-[var(--v2-surface-subtle)]/55 ${
                rows.length > 0 || statusIssues.length > 0 ? 'border-t border-[var(--v2-border)]' : ''
              }`}
              title={pendingVerification
                .map((p) => `${p.marketId}${p.lastIndexedBlock ? ` @ block ${p.lastIndexedBlock}` : ''} (${p.loanId})`)
                .join('\n')}
            >
              {pendingVerification.length === 1
                ? 'Confirming recent borrow…'
                : `Confirming ${pendingVerification.length} recent borrows…`}
            </div>
          )}
        </div>
      )}

      {/* Portal Action Menu so overflow-x-auto never clips the dropdown */}
      {menuRowKey &&
        activeMenuRow &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            data-arcis-surface="light"
            role="menu"
            aria-label={`Actions for ${activeMenuRow.loanSymbol} loan`}
            className="modal-unzoom-100 fixed z-[9999] w-48 rounded-xl p-1.5 space-y-0.5"
            style={{
              ...POPOVER_SURFACE_STYLE,
              top: 0,
              left: 0,
              visibility: 'hidden',
            }}
            onKeyDown={handleMenuKeyDown}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                closeMenu(true)
                onSelectRow(activeMenuRow, 'repay')
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer v2-focus-ring"
            >
              <ArrowUpRight size={14} className="text-[var(--v2-accent)]" />
              <span>Repay</span>
            </button>

            {activeMenuRow.protocol.toUpperCase() === 'AAVE' ? (
              <>
                {activeMenuRow.market && activeMenuRow.market.canBorrow !== false && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenu(true)
                      onSelectRow(activeMenuRow, 'borrow')
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer v2-focus-ring"
                  >
                    <ArrowDownLeft size={14} className="text-[var(--v2-accent-mid)]" />
                    <span>Borrow More</span>
                  </button>
                )}
                {onManageCollateral && activeMenuCollateralReserveId && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenu(true)
                      onManageCollateral(activeMenuCollateralReserveId)
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer v2-focus-ring"
                  >
                    <Shield size={14} className="text-[var(--v2-accent-mid)]" />
                    <span>Manage Collateral</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu(true)
                    onSelectRow(activeMenuRow, 'collateral')
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer v2-focus-ring"
                >
                  <Plus size={14} className="text-[var(--v2-accent-mid)]" />
                  <span>Add Collateral</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu(true)
                    onSelectRow(activeMenuRow, 'close')
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer v2-focus-ring"
                >
                  <XCircle size={14} className="text-[var(--v2-testnet)]" />
                  <span>Close Loan</span>
                </button>
              </>
            )}

            {activeMenuRow.protocol.toUpperCase() === 'AAVE' && activeMenuRow.aaveBorrow?.spokeAddress ? (
              <a
                role="menuitem"
                href={getExplorerAddressUrl(
                  activeMenuRow.chain,
                  activeMenuRow.aaveBorrow.spokeAddress,
                  'mainnet'
                )}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => closeMenu(false)}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors v2-focus-ring"
              >
                <ExternalLink size={14} />
                <span>View on Explorer</span>
              </a>
            ) : activeMenuMorphoUrl ? (
              <a
                role="menuitem"
                href={activeMenuMorphoUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => closeMenu(false)}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors v2-focus-ring"
              >
                <ExternalLink size={14} />
                <span>View on Morpho</span>
              </a>
            ) : null}
          </div>,
          document.body
        )}
    </section>
  )
}

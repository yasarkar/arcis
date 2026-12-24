// src/components/pools/mainnet/BorrowPositionsTable.tsx
// Collapsible Morpho Portfolio-inspired active borrow positions table styled with Arcis obsidian tokens.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDown,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ExternalLink,
  MoreHorizontal,
  Plus,
  XCircle,
} from 'lucide-react'
import NetworkArc from '@web3icons/react/icons/networks/NetworkArc'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import CirBtcIcon from '../../../assets/Token-Icon/cirBTC Token.svg'
import { getExplorerAddressUrl } from '../../../config/networks/networkRegistry'
import { getTokenIcon } from '../../../config/tokenIcons'
import { classifyHealthFactor } from '../../../services/borrowService'
import { Tooltip } from '../../common/Tooltip'
import {
  formatApyPct,
  formatCompactUsdBadge,
  formatPositionAmount,
  formatSignedUsdBadge,
  type EarnSortDirection,
} from './earnTableConfig'
import {
  sortBorrowPositionRows,
  type BorrowPositionRow,
  type BorrowPositionSortField,
} from './borrowTableConfig'

const POSITIONS_OPEN_STORAGE_KEY = 'arcis:borrow-positions-open:v1'

const POPOVER_SURFACE_STYLE: React.CSSProperties = {
  background: 'rgba(13, 16, 28, 0.96)',
  backdropFilter: 'blur(24px)',
  WebkitBackdropFilter: 'blur(24px)',
  border: '1px solid rgba(255, 255, 255, 0.1)',
  boxShadow: '0 20px 48px -12px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.04)',
}

const USD_BADGE_STYLE: React.CSSProperties = {
  color: 'var(--fp-3)',
  background: 'rgba(255, 255, 255, 0.04)',
  border: '1px solid rgba(255, 255, 255, 0.06)',
}

export type BorrowRowAction = 'repay' | 'borrow' | 'collateral' | 'close'

export interface BorrowPositionsTableProps {
  rows: readonly BorrowPositionRow[]
  walletConnected: boolean
  isLoadingAccrued?: boolean
  onSelectRow: (row: BorrowPositionRow, action: BorrowRowAction) => void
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

function computeBodyZoom(): number {
  if (typeof document === 'undefined' || typeof window === 'undefined') return 1
  const rawZoom = window.getComputedStyle(document.body).zoom
  return rawZoom && rawZoom !== 'normal' ? parseFloat(rawZoom) || 1 : 1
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
  onSelectRow,
}: BorrowPositionsTableProps) {
  const [isOpen, setIsOpen] = useState<boolean>(() => loadPositionsOpenPreference())
  const [sortField, setSortField] = useState<BorrowPositionSortField>('loan')
  const [sortDirection, setSortDirection] = useState<EarnSortDirection>('desc')
  const [menuState, setMenuState] = useState<{
    rowKey: string
    top: number
    left: number
  } | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  const closeMenu = useCallback(() => setMenuState(null), [])

  useEffect(() => {
    if (!menuState) return
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (menuRef.current?.contains(target)) return
      const trigger = triggerRefs.current[menuState.rowKey]
      if (trigger?.contains(target)) return
      closeMenu()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu()
    }
    const handleViewportChange = () => closeMenu()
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
  }, [menuState, closeMenu])

  const sortedRows = useMemo(
    () => sortBorrowPositionRows(rows, { field: sortField, direction: sortDirection }),
    [rows, sortField, sortDirection]
  )

  // Hide entirely when wallet is disconnected or user has no active loans.
  if (!walletConnected || rows.length === 0) {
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
    if (menuState?.rowKey === rowKey) {
      closeMenu()
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const zoom = computeBodyZoom()
    setMenuState({
      rowKey,
      top: rect.bottom / zoom + 6,
      left: rect.right / zoom,
    })
  }

  const activeMenuRow = menuState ? rows.find((r) => r.rowKey === menuState.rowKey) ?? null : null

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
          className="inline-flex items-center gap-1 hover:text-white transition-colors cursor-pointer"
          style={{ color: isSorted ? '#ffffff' : 'var(--fp-4)' }}
        >
          <span>{label}</span>
          <ArrowDown
            size={12}
            className={`transition-all duration-200 ${
              isSorted
                ? `opacity-100 ${sortDirection === 'asc' ? 'rotate-180' : ''}`
                : 'opacity-0 group-hover/header:opacity-70'
            }`}
            style={{ color: isSorted ? 'var(--purple-1)' : 'var(--fp-4)' }}
            aria-hidden="true"
          />
        </button>
      </th>
    )
  }

  return (
    <section
      data-testid="borrow-positions-section"
      className="w-full rounded-[28px] overflow-hidden"
      style={{
        background: 'linear-gradient(180deg, rgba(16, 20, 36, 0.96) 0%, rgba(11, 14, 25, 0.99) 100%)',
        backdropFilter: 'blur(24px)',
        WebkitBackdropFilter: 'blur(24px)',
        border: '1px solid rgba(255, 255, 255, 0.08)',
        boxShadow: '0 0 0 1px rgba(255, 255, 255, 0.04), 0 20px 48px -12px rgba(0, 0, 0, 0.65)',
      }}
    >
      {/* ── Collapsible Header Bar ── */}
      <button
        type="button"
        data-testid="borrow-positions-toggle"
        aria-expanded={isOpen}
        aria-controls="borrow-positions-panel"
        onClick={handleToggleOpen}
        className={`w-full flex items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-white/[0.025] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[rgba(152,150,255,0.65)] cursor-pointer ${
          isOpen ? 'border-b border-white/[0.08]' : ''
        }`}
        style={{ background: 'rgba(255, 255, 255, 0.015)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <h3
            className="text-sm sm:text-base font-semibold text-white tracking-tight truncate"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Your Loans
          </h3>
          <span
            data-testid="borrow-positions-count"
            className="inline-flex items-center justify-center min-w-[22px] h-[20px] px-1.5 rounded-full text-[11px] font-medium tabular-nums shrink-0"
            style={{
              fontFamily: 'var(--fonts--space-mono)',
              color: 'var(--purple-1)',
              background: 'rgba(152, 150, 255, 0.14)',
              border: '1px solid rgba(152, 150, 255, 0.3)',
            }}
          >
            {rows.length}
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <ChevronDown
            size={16}
            className={`transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
            style={{ color: 'var(--fp-3)', willChange: 'transform' }}
            aria-hidden="true"
          />
        </div>
      </button>

      {/* ── Collapsible Table Panel ── */}
      {isOpen && (
        <div id="borrow-positions-panel" data-testid="borrow-positions-table-container" className="overflow-x-auto">
          <table
            data-testid="borrow-positions-table"
            className="w-full text-left border-collapse min-w-[880px]"
          >
            <thead style={{ background: '#101424' }}>
              <tr
                className="border-b border-white/[0.08] text-xs"
                style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
              >
                {renderSortHeader('Network', 'network', 'pl-5 pr-3 w-[96px]')}
                {renderSortHeader('Loan', 'loan', 'px-3 min-w-[160px]')}
                {renderSortHeader('Collateral', 'collateral', 'px-3 min-w-[170px]')}
                {renderSortHeader('Rate', 'rate', 'px-3 min-w-[110px]')}
                {renderSortHeader('Health', 'health', 'px-3 min-w-[100px]')}
                {renderSortHeader('Utilization', 'utilization', 'px-3 min-w-[105px]')}
                {renderSortHeader('Accrued Interest', 'accruedInterest', 'px-3 min-w-[155px]')}
                <th scope="col" className="py-3 pl-3 pr-5 text-right font-medium w-[56px]">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>

            <tbody>
              {sortedRows.map((row) => {
                const isAave = row.protocol.toUpperCase() === 'AAVE'
                const loanIcon = resolveBorrowTokenIcon(row.loanSymbol, row.loanLogoUri)
                const collateralIcon = row.collateralSymbol
                  ? resolveBorrowTokenIcon(row.collateralSymbol, row.collateralLogoUri)
                  : null
                const loanUsdLabel = formatCompactUsdBadge(row.loanUsd)
                const collateralUsdLabel = formatCompactUsdBadge(row.collateralUsd)
                const accruedUsdLabel = formatSignedUsdBadge(row.accruedInterestUsd)

                const hfTier = classifyHealthFactor(row.healthFactor)
                const hfColor =
                  hfTier === 'safe'
                    ? 'var(--earned-green)'
                    : hfTier === 'caution'
                      ? 'var(--secondary-colors--blockstream-gold)'
                      : hfTier === 'danger'
                        ? '#f87171'
                        : 'var(--fp-4)'

                const rateTooltip = (
                  <div className="space-y-1 text-[11px]">
                    <div className="flex justify-between gap-4">
                      <span style={{ color: 'var(--fp-4)' }}>Variable Instant</span>
                      <span className="tabular-nums text-white">{formatApyPct(row.rateApy)}</span>
                    </div>
                    {row.market?.borrowRate6h != null && (
                      <div className="flex justify-between gap-4">
                        <span style={{ color: 'var(--fp-4)' }}>6h Avg</span>
                        <span className="tabular-nums text-white">{formatApyPct(row.market.borrowRate6h)}</span>
                      </div>
                    )}
                    {row.market?.borrowRate7d != null && (
                      <div className="flex justify-between gap-4">
                        <span style={{ color: 'var(--fp-4)' }}>7d Avg</span>
                        <span className="tabular-nums text-white">{formatApyPct(row.market.borrowRate7d)}</span>
                      </div>
                    )}
                    {row.market?.borrowRate30d != null && (
                      <div className="flex justify-between gap-4">
                        <span style={{ color: 'var(--fp-4)' }}>30d Avg</span>
                        <span className="tabular-nums text-white">{formatApyPct(row.market.borrowRate30d)}</span>
                      </div>
                    )}
                  </div>
                )

                const healthTooltip = (
                  <div className="space-y-1 text-[11px]">
                    <div className="flex justify-between gap-4">
                      <span style={{ color: 'var(--fp-4)' }}>LTV</span>
                      <span className="tabular-nums text-white">
                        {row.ltv !== null ? `${(row.ltv * 100).toFixed(2)}%` : '—'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span style={{ color: 'var(--fp-4)' }}>LLTV</span>
                      <span className="tabular-nums text-white">
                        {row.lltv !== null ? `${(row.lltv * 100).toFixed(2)}%` : '—'}
                      </span>
                    </div>
                    {row.liquidationPrice && (
                      <div className="flex justify-between gap-4">
                        <span style={{ color: 'var(--fp-4)' }}>Liquidation</span>
                        <span className="tabular-nums text-white">
                          {row.liquidationPrice} {row.liquidationPriceSymbol ?? ''}
                        </span>
                      </div>
                    )}
                  </div>
                )

                const collateralTooltip = row.isSpokeCollateral ? (
                  <div className="min-w-[200px] space-y-1.5 text-[11px]">
                    <div className="font-medium text-white">Spoke Collateral (Aave V4)</div>
                    {row.spokeCollateralItems && row.spokeCollateralItems.length > 0 ? (
                      row.spokeCollateralItems.map((item) => (
                        <div key={item.symbol} className="flex items-center justify-between gap-4">
                          <span style={{ color: 'var(--fp-3)' }}>
                            {formatPositionAmount(item.amount)} {item.symbol}
                          </span>
                          <span className="tabular-nums text-white">
                            {formatCompactUsdBadge(item.usd) ?? '—'}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div style={{ color: 'var(--fp-4)' }}>Shared across this spoke.</div>
                    )}
                  </div>
                ) : (
                  `Exact: ${row.collateralFormatted ?? '—'} ${row.collateralSymbol ?? ''}`.trim()
                )

                const isMenuOpen = menuState?.rowKey === row.rowKey

                return (
                  <tr
                    key={row.rowKey}
                    data-testid={`borrow-position-row-${row.rowKey}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`Manage ${row.loanSymbol} borrow position`}
                    onClick={() => onSelectRow(row, 'repay')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onSelectRow(row, 'repay')
                      }
                    }}
                    className="group border-b border-white/[0.04] last:border-b-0 hover:bg-white/[0.035] transition-colors cursor-pointer focus:outline-none focus-visible:bg-white/[0.06]"
                  >
                    {/* 1. Network */}
                    <td className="py-3.5 pl-5 pr-3">
                      <span
                        title={row.chain}
                        className="inline-flex items-center justify-center w-7 h-7 rounded-full overflow-hidden ring-1 ring-white/10"
                      >
                        <NetworkArc variant="background" size={28} aria-label={row.chain} />
                      </span>
                    </td>

                    {/* 2. Loan */}
                    <td
                      className="py-3.5 px-3 tabular-nums"
                      style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                    >
                      <Tooltip
                        portal
                        content={`Exact: ${row.loanFormatted} ${row.loanSymbol} (${isAave ? 'Aave V4' : 'Morpho Blue'})`}
                        position="top"
                        align="start"
                        maxWidth={260}
                      >
                        <div>
                          <div className="inline-flex items-center gap-2 whitespace-nowrap">
                            <img
                              src={loanIcon}
                              alt={row.loanSymbol}
                              className="w-4 h-4 rounded-full bg-[#141727] shrink-0 object-contain"
                            />
                            <span className="text-sm font-medium text-white">
                              {formatPositionAmount(row.loanAmount)} {row.loanSymbol}
                            </span>
                          </div>
                          {loanUsdLabel ? (
                            <span
                              className="block w-fit mt-0.5 px-1.5 py-px rounded-full text-[10px]"
                              style={USD_BADGE_STYLE}
                            >
                              {loanUsdLabel}
                            </span>
                          ) : (
                            <span
                              className="block mt-0.5 text-[11px] cursor-help"
                              style={{ color: 'var(--fp-4)' }}
                              title="USD price unavailable"
                            >
                              —
                            </span>
                          )}
                        </div>
                      </Tooltip>
                    </td>

                    {/* 3. Collateral */}
                    <td
                      className="py-3.5 px-3 tabular-nums"
                      style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                    >
                      {row.isSpokeCollateral ? (
                        <Tooltip portal content={collateralTooltip} position="top" align="start" maxWidth={260}>
                          <div>
                            <div className="text-sm font-medium text-white whitespace-nowrap">
                              {collateralUsdLabel ?? '—'}
                            </div>
                            <span
                              className="block w-fit mt-0.5 px-1.5 py-px rounded-full text-[10px]"
                              style={USD_BADGE_STYLE}
                            >
                              {row.aaveBorrow?.spokeName ? `Spoke · ${row.aaveBorrow.spokeName}` : 'Spoke'}
                            </span>
                          </div>
                        </Tooltip>
                      ) : row.collateralAmount !== null && row.collateralSymbol ? (
                        <Tooltip portal content={collateralTooltip} position="top" align="start" maxWidth={260}>
                          <div>
                            <div className="inline-flex items-center gap-2 whitespace-nowrap">
                              {collateralIcon && (
                                <img
                                  src={collateralIcon}
                                  alt={row.collateralSymbol}
                                  className="w-4 h-4 rounded-full bg-[#141727] shrink-0 object-contain"
                                />
                              )}
                              <span className="text-sm font-medium text-white">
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
                                className="block mt-0.5 text-[11px] cursor-help"
                                style={{ color: 'var(--fp-4)' }}
                                title="USD price unavailable"
                              >
                                —
                              </span>
                            )}
                          </div>
                        </Tooltip>
                      ) : (
                        <span className="text-sm" style={{ color: 'var(--fp-4)' }}>—</span>
                      )}
                    </td>

                    {/* 4. Rate */}
                    <td
                      className="py-3.5 px-3 text-left tabular-nums text-sm font-semibold text-white whitespace-nowrap"
                      style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                    >
                      <Tooltip portal content={rateTooltip} position="top" align="start" maxWidth={220}>
                        <span>{formatApyPct(row.rateApy)}</span>
                      </Tooltip>
                    </td>

                    {/* 5. Health */}
                    <td
                      className="py-3.5 px-3 text-left tabular-nums text-sm font-semibold whitespace-nowrap"
                      style={{ fontFamily: 'var(--fonts--space-grotesk)', color: hfColor }}
                    >
                      <Tooltip portal content={healthTooltip} position="top" align="start" maxWidth={220}>
                        <span className="cursor-help">
                          {row.healthFactor !== null ? row.healthFactor.toFixed(3) : '—'}
                        </span>
                      </Tooltip>
                    </td>

                    {/* 6. Utilization */}
                    <td
                      className="py-3.5 px-3 text-left tabular-nums text-sm whitespace-nowrap"
                      style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-2)' }}
                    >
                      {row.utilization !== null ? `${(row.utilization * 100).toFixed(2)}%` : '—'}
                    </td>

                    {/* 7. Accrued Interest */}
                    <td
                      className="py-3.5 px-3 tabular-nums whitespace-nowrap"
                      style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-2)' }}
                    >
                      {isLoadingAccrued && row.accruedInterestAmount === null ? (
                        <div
                          className="space-y-1.5"
                          aria-label="Loading accrued interest"
                          data-testid="accrued-interest-skeleton"
                        >
                          <div
                            className="h-4 w-20 rounded-md animate-pulse"
                            style={{ background: 'rgba(255, 255, 255, 0.08)' }}
                          />
                          <div
                            className="h-3 w-12 rounded-full animate-pulse"
                            style={{ background: 'rgba(255, 255, 255, 0.05)' }}
                          />
                        </div>
                      ) : row.accruedInterestAmount !== null ? (
                        <Tooltip
                          portal
                          content={`Exact: ${row.accruedInterestFormatted ?? formatPositionAmount(row.accruedInterestAmount)} ${row.loanSymbol}`}
                          position="top"
                          align="start"
                          maxWidth={260}
                        >
                          <div>
                            <div className="inline-flex items-center gap-2 whitespace-nowrap">
                              <img
                                src={loanIcon}
                                alt={row.loanSymbol}
                                className="w-4 h-4 rounded-full bg-[#141727] shrink-0 object-contain"
                              />
                              <span className="text-sm font-medium text-white">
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
                                className="block mt-0.5 text-[11px] cursor-help"
                                style={{ color: 'var(--fp-4)' }}
                                title="USD price unavailable"
                              >
                                —
                              </span>
                            )}
                          </div>
                        </Tooltip>
                      ) : (
                        <Tooltip
                          portal
                          content="Accrued interest is currently unavailable for this position."
                          position="top"
                          align="start"
                          maxWidth={240}
                        >
                          <span
                            className="text-sm cursor-help"
                            style={{ color: 'var(--fp-4)' }}
                            aria-label="Accrued interest is currently unavailable for this position."
                          >
                            —
                          </span>
                        </Tooltip>
                      )}
                    </td>

                    {/* 8. Row Action Menu (...) */}
                    <td className="py-3.5 pl-3 pr-5 text-right">
                      <button
                        ref={(el) => {
                          triggerRefs.current[row.rowKey] = el
                        }}
                        type="button"
                        data-testid="borrow-position-manage-button"
                        aria-label="Manage your position"
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        onClick={(e) => handleOpenMenu(row.rowKey, e)}
                        className="inline-flex items-center justify-center w-8 h-8 rounded-full transition-colors cursor-pointer hover:bg-white/[0.08] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(152,150,255,0.65)]"
                        style={{ color: isMenuOpen ? '#ffffff' : 'var(--fp-3)' }}
                      >
                        <MoreHorizontal size={16} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Portal Action Menu so overflow-x-auto never clips the dropdown */}
      {menuState &&
        activeMenuRow &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Actions for ${activeMenuRow.loanSymbol} loan`}
            className="fixed z-[9999] w-48 rounded-2xl p-1.5 space-y-0.5"
            style={{
              ...POPOVER_SURFACE_STYLE,
              top: menuState.top,
              left: menuState.left,
              transform: 'translateX(-100%)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                closeMenu()
                onSelectRow(activeMenuRow, 'repay')
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-white hover:bg-white/[0.07] transition-colors cursor-pointer"
            >
              <ArrowUpRight size={14} style={{ color: 'var(--purple-1)' }} />
              <span>Repay</span>
            </button>

            {activeMenuRow.protocol.toUpperCase() === 'AAVE' ? (
              activeMenuRow.market && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu()
                    onSelectRow(activeMenuRow, 'borrow')
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-white hover:bg-white/[0.07] transition-colors cursor-pointer"
                >
                  <ArrowDownLeft size={14} style={{ color: 'var(--secondary-colors--sky-sync)' }} />
                  <span>Borrow More</span>
                </button>
              )
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu()
                    onSelectRow(activeMenuRow, 'collateral')
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-white hover:bg-white/[0.07] transition-colors cursor-pointer"
                >
                  <Plus size={14} style={{ color: 'var(--secondary-colors--sky-sync)' }} />
                  <span>Add Collateral</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu()
                    onSelectRow(activeMenuRow, 'close')
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-white hover:bg-white/[0.07] transition-colors cursor-pointer"
                >
                  <XCircle size={14} style={{ color: 'var(--secondary-colors--blockstream-gold)' }} />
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
                onClick={closeMenu}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium hover:text-white hover:bg-white/[0.07] transition-colors"
                style={{ color: 'var(--fp-3)' }}
              >
                <ExternalLink size={14} />
                <span>View on Explorer</span>
              </a>
            ) : /^0x[a-fA-F0-9]{64}$/.test(activeMenuRow.marketId) ? (
              <a
                role="menuitem"
                href={`https://app.morpho.org/arc/variable/${activeMenuRow.marketId}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={closeMenu}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium hover:text-white hover:bg-white/[0.07] transition-colors"
                style={{ color: 'var(--fp-3)' }}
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

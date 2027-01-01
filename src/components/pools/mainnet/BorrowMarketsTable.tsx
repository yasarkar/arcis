import { BalanceNotice, CatalogNotice, type CatalogNoticeProps } from './CatalogNotice'
import { FilterPanel } from './FilterPanel'
// src/components/pools/mainnet/BorrowMarketsTable.tsx
// Interactive Morpho Variable Rate Markets table (14-column layout) styled with USDC Liquid Meridian tokens.

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  BadgeCheck,
  ChevronDown,
  Eye,
  EyeOff,
  Filter,
  RotateCcw,
  GripVertical,
  Search,
  Settings,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import NetworkArc from '@web3icons/react/icons/networks/NetworkArc'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import ArcIcon from '../../../assets/Arc-Icon.svg'
import { getTokenIcon } from '../../../config/tokenIcons'
import type { BorrowMarket } from '../../../services/borrowService'
import type { TokenPriceMap } from '../../../services/tokenPriceService'
import { Tooltip } from '../../common/Tooltip'
import { ProtocolIcon } from './ProtocolIcon'
import {
  BORROW_TABLE_COLUMNS,
  DEFAULT_BORROW_COLUMN_ORDER,
  EMPTY_BORROW_FILTERS,
  countActiveBorrowAdvancedFilters,
  countActiveBorrowFilters,
  marketUsd, filterAndSortBorrowMarkets, eligibleCollateral,
  loadBorrowColumnOrder,
  loadBorrowVisibleColumns,
  resolveLoanAssetUsdValue,
  saveBorrowColumnOrder,
  saveBorrowVisibleColumns,
  type BorrowSortDirection,
  type BorrowSortField,
  type BorrowTableColumnId,
  type BorrowTableFilters,
} from './borrowTableConfig'
import {
  formatAssetAmount,
  formatCompactAmount,
  formatCompactUsdBadge,
  formatProtocolLabel,
  formatRatePct as formatPct,
} from './poolFormatting'

type OpenPopover = 'protocol' | 'loan' | 'collateral' | 'advanced' | 'columns' | null

export interface BorrowMarketsTableProps extends CatalogNoticeProps {
  markets: readonly BorrowMarket[]
  activeLoanMarketIds: ReadonlySet<string>
  walletConnected: boolean
  walletAssetBalances: Record<string, number>
  tokenPrices?: TokenPriceMap | null
  isLoading: boolean
  onSelectMarket: (market: BorrowMarket) => void
}

function resolveTokenIcon(symbol: string, logoUri?: string | null): string | undefined {
  if (logoUri) return logoUri
  const upper = symbol.trim().toUpperCase()
  if (upper === 'USDC') return UsdcIcon
  if (upper === 'EURC') return EurcIcon
  return getTokenIcon(symbol)
}

function toggleStringItem(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value]
}

const FILTER_PILL_STYLE = (active: boolean): React.CSSProperties => ({
  color: active ? 'var(--v2-accent-hover)' : 'var(--v2-ink-muted)',
  background: active ? 'var(--v2-accent-soft)' : 'var(--v2-surface-solid)',
  border: active ? '1px solid rgba(11, 83, 191, 0.25)' : '1px solid var(--v2-border)',
})

const USD_BADGE_STYLE: React.CSSProperties = {
  color: 'var(--v2-ink-muted)',
  background: 'var(--v2-surface-subtle)',
  border: '1px solid var(--v2-border)',
}

function TokenBadge({
  symbol,
  logoUri,
  size = 20,
  showArcBadge = false,
}: {
  symbol: string
  logoUri?: string | null
  size?: number
  showArcBadge?: boolean
}) {
  const icon = resolveTokenIcon(symbol, logoUri)
  const dimClass = size === 24 ? 'w-6 h-6' : 'w-5 h-5'
  const inner = icon ? (
    <img src={icon} alt={symbol} className={`${dimClass} rounded-full bg-[var(--v2-surface-subtle)] object-contain shrink-0`} />
  ) : (
    <span
      className={`inline-flex items-center justify-center ${dimClass} rounded-full text-[8px] font-semibold shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]`}
      style={{ fontFamily: 'var(--v2-font-mono)' }}
    >
      {symbol.slice(0, 2).toUpperCase()}
    </span>
  )

  if (!showArcBadge) return inner
  return (
    <span className="relative inline-flex shrink-0">
      {inner}
      <img
        src={ArcIcon}
        alt="Arc"
        className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[var(--v2-surface-solid)] ring-1 ring-[var(--v2-surface-solid)] object-contain"
      />
    </span>
  )
}

function RangeInputPair({
  label,
  minValue,
  maxValue,
  onMinChange,
  onMaxChange,
  suffix,
  allowNegative = false,
}: {
  label: string
  minValue: string
  maxValue: string
  onMinChange: (value: string) => void
  onMaxChange: (value: string) => void
  suffix: string
  allowNegative?: boolean
}) {
  return (
    <div className="space-y-1.5">
      <span className="text-xs font-medium text-[var(--v2-ink)] block">{label}</span>
      <div className="grid grid-cols-2 gap-2">
        <div className="relative">
          <input
            type="number"
            min={allowNegative ? undefined : 0}
            inputMode="decimal"
            aria-label={`Minimum ${label} in ${suffix === "$" ? "USD" : "percent"}`}
            value={minValue}
            onChange={(e) => onMinChange(e.target.value)}
            placeholder="Min"
            className="w-full pl-2.5 pr-6 py-1.5 rounded-lg text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-tabular bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus:border-[var(--v2-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--v2-accent)]/15"
          />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[var(--v2-ink-subtle)]">
            {suffix}
          </span>
        </div>
        <div className="relative">
          <input
            type="number"
            min={allowNegative ? undefined : 0}
            inputMode="decimal"
            aria-label={`Maximum ${label} in ${suffix === "$" ? "USD" : "percent"}`}
            value={maxValue}
            onChange={(e) => onMaxChange(e.target.value)}
            placeholder="Max"
            className="w-full pl-2.5 pr-6 py-1.5 rounded-lg text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-tabular bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus:border-[var(--v2-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--v2-accent)]/15"
          />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[var(--v2-ink-subtle)]">
            {suffix}
          </span>
        </div>
      </div>
    </div>
  )
}

function AmountWithUsdCell({
  amount,
  symbol,
  usd,
  subLabel,
}: {
  amount: number | null | undefined
  symbol: string
  usd: string | null
  subLabel?: string
}) {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return (
      <span className="text-xs text-[var(--v2-ink-muted)]">
        —
      </span>
    )
  }
  return (
    <div>
      <div className="text-sm font-medium text-[var(--v2-ink)] whitespace-nowrap v2-tabular">
        {formatAssetAmount(amount, symbol)}
      </div>
      {(usd || subLabel) && (
        <div className="mt-0.5 flex items-center gap-1.5 flex-wrap">
          {usd && (
            <span
              className="inline-block px-1.5 py-px rounded-full text-[10px] v2-tabular"
              style={USD_BADGE_STYLE}
            >
              {usd}
            </span>
          )}
          {subLabel && (
            <span className="text-[10px] font-medium text-[var(--v2-ink-muted)] whitespace-nowrap">
              {subLabel}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

export default function BorrowMarketsTable({
  markets,
  activeLoanMarketIds,
  walletConnected,
  walletAssetBalances,
  walletStatus, catalogError, onRefresh, onRetryBalances,
  tokenPrices,
  isLoading,
  onSelectMarket,
}: BorrowMarketsTableProps) {
  const [filters, setFilters] = useState<BorrowTableFilters>(EMPTY_BORROW_FILTERS)
  const [sortField, setSortField] = useState<BorrowSortField>('outstandingLoans')
  const [sortDirection, setSortDirection] = useState<BorrowSortDirection>('desc')
  const [visibleColumns, setVisibleColumns] = useState<Record<BorrowTableColumnId, boolean>>(
    () => loadBorrowVisibleColumns()
  )
  const [columnOrder, setColumnOrder] = useState<BorrowTableColumnId[]>(() => loadBorrowColumnOrder())
  const [columnSearch, setColumnSearch] = useState('')
  const [draggedColumnId, setDraggedColumnId] = useState<BorrowTableColumnId | null>(null)
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null)
  const [loanSearch, setLoanSearch] = useState('')
  const [collateralSearch, setCollateralSearch] = useState('')
  const [advancedCollateralSearch, setAdvancedCollateralSearch] = useState('')
  const [advancedSubSection, setAdvancedSubSection] = useState<'exposure' | 'exclusion' | null>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!walletConnected && filters.inWalletOnly) {
      setFilters((prev) => ({ ...prev, inWalletOnly: false }))
    }
  }, [walletConnected, filters.inWalletOnly])

  const facets = useMemo(() => {
    const protocolSet = new Set<string>()
    const loanAssetSet = new Set<string>()
    const collateralSet = new Set<string>()
    const loanCounts = new Map<string, number>()
    const collateralCounts = new Map<string, number>()
    const loanLogoBySymbol = new Map<string, string | null>()
    const collateralLogoBySymbol = new Map<string, string | null>()

    for (const m of markets) {
      protocolSet.add(m.protocol.toUpperCase())
      const loanSym = m.loanAsset.symbol.toUpperCase()
      loanAssetSet.add(loanSym)
      loanCounts.set(loanSym, (loanCounts.get(loanSym) ?? 0) + 1)
      for (const asset of eligibleCollateral(m)) {
        const colSym = asset.symbol
        if (!colSym) continue
        collateralSet.add(colSym)
        collateralCounts.set(colSym, (collateralCounts.get(colSym) ?? 0) + 1)
        if (!collateralLogoBySymbol.get(colSym) && asset.logoUri) collateralLogoBySymbol.set(colSym, asset.logoUri)
      }
      if (!loanLogoBySymbol.get(loanSym) && m.loanAsset.logoUri) {
        loanLogoBySymbol.set(loanSym, m.loanAsset.logoUri)
      }
    }

    return {
      protocols: [...protocolSet].sort(),
      loanAssets: [...loanAssetSet].sort(),
      collaterals: [...collateralSet].sort((a, b) => a.localeCompare(b)),
      loanCounts,
      collateralCounts,
      loanLogoBySymbol,
      collateralLogoBySymbol,
    }
  }, [markets])

  const rows = useMemo(
    () =>
      filterAndSortBorrowMarkets(
        markets,
        filters,
        { field: sortField, direction: sortDirection },
        walletAssetBalances,
        tokenPrices
      ),
    [markets, filters, sortField, sortDirection, walletAssetBalances, tokenPrices]
  )

  const activeFilterCount = countActiveBorrowFilters(filters)
  const activeAdvancedCount = countActiveBorrowAdvancedFilters(filters)

  const orderedColumns = useMemo(() => {
    const byId = new Map(BORROW_TABLE_COLUMNS.map((c) => [c.id, c]))
    return columnOrder
      .map((id) => byId.get(id))
      .filter((c): c is (typeof BORROW_TABLE_COLUMNS)[number] => Boolean(c))
  }, [columnOrder])

  const activeColumns = useMemo(
    () => orderedColumns.filter((col) => col.locked || visibleColumns[col.id]),
    [orderedColumns, visibleColumns]
  )

  const tableMinWidth = useMemo(
    () => activeColumns.reduce((sum, col) => sum + col.width, 0),
    [activeColumns]
  )

  const handleSort = (field: BorrowSortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortField(field)
      setSortDirection(field === 'loan' || field === 'collateral' ? 'asc' : 'desc')
    }
  }

  const handleToggleColumn = (id: BorrowTableColumnId) => {
    const col = BORROW_TABLE_COLUMNS.find((c) => c.id === id)
    if (!col || col.locked) return
    setVisibleColumns((prev) => {
      const next = { ...prev, [id]: !prev[id] }
      saveBorrowVisibleColumns(next)
      return next
    })
  }

  const handleReorderColumn = (sourceId: BorrowTableColumnId, targetId: BorrowTableColumnId) => {
    if (sourceId === targetId) return
    setColumnOrder((prev) => {
      const next = [...prev]
      const fromIdx = next.indexOf(sourceId)
      const toIdx = next.indexOf(targetId)
      if (fromIdx === -1 || toIdx === -1) return prev
      const [moved] = next.splice(fromIdx, 1)
      next.splice(toIdx, 0, moved)
      saveBorrowColumnOrder(next)
      return next
    })
  }

  const sortableColumns = BORROW_TABLE_COLUMNS.filter((c) => c.sortField)

  return (
    <div
      data-testid="borrow-markets-table"
      className="meridian-glass w-full rounded-2xl overflow-hidden"
    >
      {/* ── Table Toolbar (Protocol | Loan | Collateral | Advanced | In Wallet | Search | Column Settings) ── */}
      <div
        ref={toolbarRef}
        data-testid="listing-filters"
        className="relative z-20 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-[var(--v2-border)] bg-[rgba(244,249,255,0.62)]"
      >
        {/* Left: Filter pills + In Wallet switch */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Protocol multi-select */}
          <div className="relative">
            <button
              type="button"
              data-testid="filter-trigger-protocol"
              aria-haspopup="dialog"
              aria-expanded={openPopover === 'protocol'}
              onClick={() => setOpenPopover((p) => (p === 'protocol' ? null : 'protocol'))}
              className="v2-focus-ring inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-[background-color,border-color,color] duration-150 cursor-pointer hover:border-[var(--v2-border-strong)]"
              style={FILTER_PILL_STYLE(filters.protocols.length > 0)}
            >
              <Filter size={12} className="text-[var(--v2-ink-muted)]" />
              <span>Protocol{filters.protocols.length > 0 ? ` (${filters.protocols.length})` : ''}</span>
              <ChevronDown size={12} className={openPopover === 'protocol' ? 'rotate-180 transition-transform' : 'transition-transform'} />
            </button>

            {openPopover === 'protocol' && (
              <FilterPanel anchor={toolbarRef} label="Filter by protocol" width={192} close={() => setOpenPopover(null)}>
                <div className="p-2 space-y-1">
                  {facets.protocols.length === 0 ? (
                    <div className="px-2.5 py-2 text-xs text-[var(--v2-ink-muted)]">No protocols</div>
                  ) : (
                    facets.protocols.map((proto) => {
                      const checked = filters.protocols.includes(proto)
                      return (
                        <button
                          key={proto}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() =>
                            setFilters((prev) => ({
                              ...prev,
                              protocols: toggleStringItem(prev.protocols, proto),
                            }))
                          }
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] cursor-pointer transition-colors"
                        >
                          <span className="inline-flex items-center gap-2">
                            <ProtocolIcon protocol={proto} size={12} />
                            <span>{formatProtocolLabel(proto)}</span>
                          </span>
                          <span
                            className="w-3.5 h-3.5 rounded border flex items-center justify-center text-[10px]"
                            style={{
                              borderColor: checked ? 'var(--v2-accent)' : 'var(--v2-control-border)',
                              background: checked ? 'var(--v2-accent)' : 'var(--v2-surface-solid)',
                              color: '#fff',
                            }}
                          >
                            {checked ? '✓' : ''}
                          </span>
                        </button>
                      )
                    })
                  )}
                  {filters.protocols.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilters((prev) => ({ ...prev, protocols: [] }))}
                      className="w-full text-left px-2.5 pt-1.5 pb-1 text-[11px] border-t border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer"
                    >
                      Clear protocol
                    </button>
                  )}
                  </div>
              </FilterPanel>
            )}
          </div>

          {/* Loan multi-select */}
          <div className="relative">
            <button
              type="button"
              data-testid="filter-trigger-loan"
              aria-haspopup="dialog"
              aria-expanded={openPopover === 'loan'}
              onClick={() => setOpenPopover((p) => (p === 'loan' ? null : 'loan'))}
              className="v2-focus-ring inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-[background-color,border-color,color] duration-150 cursor-pointer hover:border-[var(--v2-border-strong)]"
              style={FILTER_PILL_STYLE(filters.loanAssets.length > 0)}
            >
              <Filter size={12} className="text-[var(--v2-ink-muted)]" />
              <span>Loan{filters.loanAssets.length > 0 ? ` (${filters.loanAssets.length})` : ''}</span>
              <ChevronDown size={12} className={openPopover === 'loan' ? 'rotate-180 transition-transform' : 'transition-transform'} />
            </button>

            {openPopover === 'loan' && (() => {
              const q = loanSearch.trim().toLowerCase()
              const visibleAssets = q
                ? facets.loanAssets.filter((asset) => asset.toLowerCase().includes(q))
                : facets.loanAssets
              const selectedCount =
                filters.loanAssets.length > 0
                  ? markets.filter((m) => filters.loanAssets.includes(m.loanAsset.symbol.toUpperCase())).length
                  : markets.length

              return (
                <FilterPanel anchor={toolbarRef} label="Filter by loan asset" width={320} close={() => setOpenPopover(null)}>
                  <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[var(--v2-border)]">
                    <Search size={14} className="shrink-0 text-[var(--v2-ink-muted)]" />
                    <input
                      type="text"
                      value={loanSearch}
                      onChange={(e) => setLoanSearch(e.target.value)}
                      aria-label="Search for loan asset"
                      placeholder="Search for loan asset"
                      className="w-full bg-transparent text-sm text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-focus-ring rounded-sm"
                    />
                    {loanSearch && (
                      <button
                        type="button"
                        aria-label="Clear loan search"
                        onClick={() => setLoanSearch('')}
                        className="text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer rounded-sm"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                    {visibleAssets.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-center text-[var(--v2-ink-muted)]">
                        No loan assets found
                      </div>
                    ) : (
                      visibleAssets.map((asset) => {
                        const checked = filters.loanAssets.includes(asset)
                        const count = facets.loanCounts.get(asset) ?? 0
                        return (
                          <button
                            key={asset}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() =>
                              setFilters((prev) => ({
                                ...prev,
                                loanAssets: toggleStringItem(prev.loanAssets, asset),
                              }))
                            }
                            className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-sm text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer text-left"
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="w-4 h-4 shrink-0 rounded-[5px] border flex items-center justify-center text-[10px] transition-colors"
                                style={{
                                  borderColor: checked ? 'var(--v2-accent)' : 'var(--v2-control-border)',
                                  background: checked ? 'var(--v2-accent)' : 'var(--v2-surface-solid)',
                                  color: '#fff',
                                }}
                              >
                                {checked ? '✓' : ''}
                              </span>
                              <TokenBadge symbol={asset} logoUri={facets.loanLogoBySymbol.get(asset)} showArcBadge />
                              <span className="truncate font-medium">{asset}</span>
                            </span>
                            <span className="text-xs v2-tabular shrink-0 text-[var(--v2-ink-muted)]">
                              {count}
                            </span>
                          </button>
                        )
                      })
                    )}
                  </div>

                  <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-[var(--v2-border)] text-xs">
                    <span className="v2-tabular text-[var(--v2-ink-muted)]">
                      {selectedCount} {selectedCount === 1 ? 'market' : 'markets'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setLoanSearch('')
                        setFilters((prev) => ({ ...prev, loanAssets: [] }))
                      }}
                      disabled={filters.loanAssets.length === 0 && !loanSearch}
                      className="font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Clear
                    </button>
                  </div>
                </FilterPanel>
              )
            })()}
          </div>

          {/* Collateral multi-select */}
          <div className="relative">
            <button
              type="button"
              data-testid="filter-trigger-collateral"
              aria-haspopup="dialog"
              aria-expanded={openPopover === 'collateral'}
              onClick={() => setOpenPopover((p) => (p === 'collateral' ? null : 'collateral'))}
              className="v2-focus-ring inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-[background-color,border-color,color] duration-150 cursor-pointer hover:border-[var(--v2-border-strong)]"
              style={FILTER_PILL_STYLE(filters.collaterals.length > 0)}
            >
              <Filter size={12} className="text-[var(--v2-ink-muted)]" />
              <span>Collateral{filters.collaterals.length > 0 ? ` (${filters.collaterals.length})` : ''}</span>
              <ChevronDown size={12} className={openPopover === 'collateral' ? 'rotate-180 transition-transform' : 'transition-transform'} />
            </button>

            {openPopover === 'collateral' && (() => {
              const q = collateralSearch.trim().toLowerCase()
              const visibleCollaterals = q
                ? facets.collaterals.filter((sym) => sym.toLowerCase().includes(q))
                : facets.collaterals
              const selectedCount =
                filters.collaterals.length > 0
                  ? markets.filter((m) => eligibleCollateral(m).some(asset => filters.collaterals.includes(asset.symbol))).length
                  : markets.length

              return (
                <FilterPanel anchor={toolbarRef} label="Filter by collateral" width={320} close={() => setOpenPopover(null)}>
                  <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[var(--v2-border)]">
                    <Search size={14} className="shrink-0 text-[var(--v2-ink-muted)]" />
                    <input
                      type="text"
                      value={collateralSearch}
                      onChange={(e) => setCollateralSearch(e.target.value)}
                      aria-label="Search for collateral"
                      placeholder="Search for collateral"
                      className="w-full bg-transparent text-sm text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-focus-ring rounded-sm"
                    />
                    {collateralSearch && (
                      <button
                        type="button"
                        aria-label="Clear collateral search"
                        onClick={() => setCollateralSearch('')}
                        className="text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer rounded-sm"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                    {visibleCollaterals.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-center text-[var(--v2-ink-muted)]">
                        No collateral assets found
                      </div>
                    ) : (
                      visibleCollaterals.map((sym) => {
                        const checked = filters.collaterals.includes(sym)
                        const count = facets.collateralCounts.get(sym) ?? 0
                        return (
                          <button
                            key={sym}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() =>
                              setFilters((prev) => ({
                                ...prev,
                                collaterals: toggleStringItem(prev.collaterals, sym),
                              }))
                            }
                            className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-sm text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer text-left"
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="w-4 h-4 shrink-0 rounded-[5px] border flex items-center justify-center text-[10px] transition-colors"
                                style={{
                                  borderColor: checked ? 'var(--v2-accent)' : 'var(--v2-control-border)',
                                  background: checked ? 'var(--v2-accent)' : 'var(--v2-surface-solid)',
                                  color: '#fff',
                                }}
                              >
                                {checked ? '✓' : ''}
                              </span>
                              <TokenBadge symbol={sym} logoUri={facets.collateralLogoBySymbol.get(sym)} showArcBadge />
                              <span className="truncate font-medium">{sym}</span>
                            </span>
                            <span className="text-xs v2-tabular shrink-0 text-[var(--v2-ink-muted)]">
                              {count}
                            </span>
                          </button>
                        )
                      })
                    )}
                  </div>

                  <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-[var(--v2-border)] text-xs">
                    <span className="v2-tabular text-[var(--v2-ink-muted)]">
                      {selectedCount} {selectedCount === 1 ? 'market' : 'markets'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setCollateralSearch('')
                        setFilters((prev) => ({ ...prev, collaterals: [] }))
                      }}
                      disabled={filters.collaterals.length === 0 && !collateralSearch}
                      className="font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Clear
                    </button>
                  </div>
                </FilterPanel>
              )
            })()}
          </div>

          {/* Advanced filters popover */}
          <div className="relative">
            <button
              type="button"
              data-testid="master-filter-trigger"
              aria-haspopup="dialog"
              aria-expanded={openPopover === 'advanced'}
              onClick={() => setOpenPopover((p) => (p === 'advanced' ? null : 'advanced'))}
              className="v2-focus-ring inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-[background-color,border-color,color] duration-150 cursor-pointer hover:border-[var(--v2-border-strong)]"
              style={FILTER_PILL_STYLE(activeAdvancedCount > 0)}
            >
              <SlidersHorizontal size={12} className="text-[var(--v2-ink-muted)]" />
              <span>Advanced{activeAdvancedCount > 0 ? ` (${activeAdvancedCount})` : ''}</span>
            </button>

            {openPopover === 'advanced' && (
              <FilterPanel anchor={toolbarRef} label="Advanced market filters" width={316} close={() => setOpenPopover(null)}>
                <div className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <Tooltip
                      surface="light"
                      portal
                      position="top"
                      align="start"
                      maxWidth={260}
                      content="All markets are shown by default. Turn this on to hide markets with zero market liquidity."
                    >
                      <span className="text-[13px] font-medium text-[var(--v2-ink)] border-b border-dotted border-[var(--v2-control-border)] pb-px cursor-help">
                        Has liquidity only
                      </span>
                    </Tooltip>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={filters.hasLiquidityOnly}
                      aria-label="Show markets with available liquidity only"
                      onClick={() => setFilters((prev) => ({ ...prev, hasLiquidityOnly: !prev.hasLiquidityOnly }))}
                      className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer"
                      style={{
                        background: filters.hasLiquidityOnly ? 'var(--v2-accent)' : 'rgba(100, 125, 155, 0.35)',
                        border: filters.hasLiquidityOnly ? '1px solid var(--v2-accent)' : '1px solid rgba(11, 83, 191, 0.16)',
                      }}
                    >
                      <span
                        className="block w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform duration-200"
                        style={{ transform: filters.hasLiquidityOnly ? 'translateX(16px)' : 'translateX(0)' }}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[var(--v2-ink)]">Collateral exposure</span>
                    <button
                      type="button"
                      onClick={() => {
                        setAdvancedCollateralSearch('')
                        setAdvancedSubSection((s) => (s === 'exposure' ? null : 'exposure'))
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer hover:text-[var(--v2-ink)] transition-colors"
                      style={{
                        color: filters.collaterals.length > 0 || advancedSubSection === 'exposure' ? 'var(--v2-accent-hover)' : 'var(--v2-ink-muted)',
                        background: advancedSubSection === 'exposure' ? 'var(--v2-accent-soft)' : 'transparent',
                        border: advancedSubSection === 'exposure' ? '1px solid rgba(11, 83, 191, 0.2)' : '1px solid transparent',
                      }}
                    >
                      <Filter size={12} />
                      <span>{filters.collaterals.length > 0 ? `${filters.collaterals.length} selected` : 'All'}</span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[var(--v2-ink)]">Collateral exclusion</span>
                    <button
                      type="button"
                      onClick={() => {
                        setAdvancedCollateralSearch('')
                        setAdvancedSubSection((s) => (s === 'exclusion' ? null : 'exclusion'))
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer hover:text-[var(--v2-ink)] transition-colors"
                      style={{
                        color: filters.excludedCollaterals.length > 0 || advancedSubSection === 'exclusion' ? 'var(--v2-accent-hover)' : 'var(--v2-ink-muted)',
                        background: advancedSubSection === 'exclusion' ? 'var(--v2-accent-soft)' : 'transparent',
                        border: advancedSubSection === 'exclusion' ? '1px solid rgba(11, 83, 191, 0.2)' : '1px solid transparent',
                      }}
                    >
                      <Filter size={12} />
                      <span>{filters.excludedCollaterals.length > 0 ? `${filters.excludedCollaterals.length} excluded` : 'None'}</span>
                    </button>
                  </div>

                  {advancedSubSection !== null && (() => {
                    const isExclusion = advancedSubSection === 'exclusion'
                    const selectedList = isExclusion ? filters.excludedCollaterals : filters.collaterals
                    const q = advancedCollateralSearch.trim().toLowerCase()
                    const visibleCollaterals = q
                      ? facets.collaterals.filter((sym) => sym.toLowerCase().includes(q))
                      : facets.collaterals

                    return (
                      <div className="rounded-xl overflow-hidden bg-[var(--v2-surface-solid)] border border-[var(--v2-border)]">
                        <div className="flex items-center gap-2 px-3 py-2 border-b border-[var(--v2-border)]">
                          <Search size={13} className="text-[var(--v2-ink-muted)]" />
                          <input
                            type="text"
                            value={advancedCollateralSearch}
                            onChange={(e) => setAdvancedCollateralSearch(e.target.value)}
                            aria-label={isExclusion ? "Exclude collateral" : "Include collateral"}
                            placeholder={isExclusion ? 'Exclude collateral...' : 'Include collateral...'}
                            className="w-full min-w-0 bg-transparent text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-focus-ring rounded-sm"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setAdvancedCollateralSearch('')
                              setFilters((prev) =>
                                isExclusion ? { ...prev, excludedCollaterals: [] } : { ...prev, collaterals: [] }
                              )
                            }}
                            className="text-[11px] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                        <div className="max-h-36 overflow-y-auto p-1 space-y-0.5">
                          {visibleCollaterals.map((sym) => {
                            const checked = selectedList.includes(sym)
                            return (
                              <button
                                key={`${advancedSubSection}-${sym}`}
                                type="button"
                                role="checkbox"
                                aria-checked={checked}
                                onClick={() =>
                                  setFilters((prev) =>
                                    isExclusion
                                      ? { ...prev, excludedCollaterals: toggleStringItem(prev.excludedCollaterals, sym) }
                                      : { ...prev, collaterals: toggleStringItem(prev.collaterals, sym) }
                                  )
                                }
                                className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] cursor-pointer text-left"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <span
                                    className="w-3.5 h-3.5 shrink-0 rounded border flex items-center justify-center text-[9px]"
                                    style={{
                                      borderColor: checked ? 'var(--v2-accent)' : 'var(--v2-control-border)',
                                      background: checked ? 'var(--v2-accent)' : 'var(--v2-surface-solid)',
                                      color: '#fff',
                                    }}
                                  >
                                    {checked ? '✓' : ''}
                                  </span>
                                  <TokenBadge symbol={sym} logoUri={facets.collateralLogoBySymbol.get(sym)} />
                                  <span className="truncate">{sym}</span>
                                </span>
                                <span className="v2-tabular text-[var(--v2-ink-muted)]">
                                  {facets.collateralCounts.get(sym) ?? 0}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })()}

                  <RangeInputPair
                    label="Outstanding Loans"
                    minValue={filters.minOutstandingLoans}
                    maxValue={filters.maxOutstandingLoans}
                    onMinChange={(v) => setFilters((prev) => ({ ...prev, minOutstandingLoans: v }))}
                    onMaxChange={(v) => setFilters((prev) => ({ ...prev, maxOutstandingLoans: v }))}
                    suffix="$"
                  />
                  <RangeInputPair
                    label="Hub / Total Liquidity"
                    minValue={filters.minTotalLiquidity}
                    maxValue={filters.maxTotalLiquidity}
                    onMinChange={(v) => setFilters((prev) => ({ ...prev, minTotalLiquidity: v }))}
                    onMaxChange={(v) => setFilters((prev) => ({ ...prev, maxTotalLiquidity: v }))}
                    suffix="$"
                  />
                  <RangeInputPair
                    label="Borrowable / Liquidity"
                    minValue={filters.minMarketLiquidity}
                    maxValue={filters.maxMarketLiquidity}
                    onMinChange={(v) => setFilters((prev) => ({ ...prev, minMarketLiquidity: v }))}
                    onMaxChange={(v) => setFilters((prev) => ({ ...prev, maxMarketLiquidity: v }))}
                    suffix="$"
                  />
                  <RangeInputPair
                    label="Reserve Supply / Total Collateral"
                    minValue={filters.minTotalCollateral}
                    maxValue={filters.maxTotalCollateral}
                    onMinChange={(v) => setFilters((prev) => ({ ...prev, minTotalCollateral: v }))}
                    onMaxChange={(v) => setFilters((prev) => ({ ...prev, maxTotalCollateral: v }))}
                    suffix="$"
                  />
                  <RangeInputPair
                    label="Borrow Rate (6h)"
                    minValue={filters.minBorrowRate6h}
                    maxValue={filters.maxBorrowRate6h}
                    onMinChange={(v) => setFilters((prev) => ({ ...prev, minBorrowRate6h: v }))}
                    onMaxChange={(v) => setFilters((prev) => ({ ...prev, maxBorrowRate6h: v }))}
                    suffix="%"
                    allowNegative
                  />
                  <RangeInputPair
                    label="Lend Rate (6h)"
                    minValue={filters.minLendRate6h}
                    maxValue={filters.maxLendRate6h}
                    onMinChange={(v) => setFilters((prev) => ({ ...prev, minLendRate6h: v }))}
                    onMaxChange={(v) => setFilters((prev) => ({ ...prev, maxLendRate6h: v }))}
                    suffix="%"
                    allowNegative
                  />
                  <RangeInputPair
                    label="CF / LLTV"
                    minValue={filters.minLltv}
                    maxValue={filters.maxLltv}
                    onMinChange={(v) => setFilters((prev) => ({ ...prev, minLltv: v }))}
                    onMaxChange={(v) => setFilters((prev) => ({ ...prev, maxLltv: v }))}
                    suffix="%"
                  />
                  <RangeInputPair
                    label="Utilization"
                    minValue={filters.minUtilization}
                    maxValue={filters.maxUtilization}
                    onMinChange={(v) => setFilters((prev) => ({ ...prev, minUtilization: v }))}
                    onMaxChange={(v) => setFilters((prev) => ({ ...prev, maxUtilization: v }))}
                    suffix="%"
                  />

                  <div className="pt-1">
                    <button
                      type="button"
                      disabled={activeAdvancedCount === 0}
                      onClick={() => {
                        setAdvancedSubSection(null)
                        setFilters((prev) => ({
                          ...prev,
                          collaterals: [],
                          excludedCollaterals: [],
                          hasLiquidityOnly: false,
                          minOutstandingLoans: '',
                          maxOutstandingLoans: '',
                          minTotalLiquidity: '',
                          maxTotalLiquidity: '',
                          minMarketLiquidity: '',
                          maxMarketLiquidity: '',
                          minTotalCollateral: '',
                          maxTotalCollateral: '',
                          minBorrowRate6h: '',
                          maxBorrowRate6h: '',
                          minLendRate6h: '',
                          maxLendRate6h: '',
                          minLltv: '',
                          maxLltv: '',
                          minUtilization: '',
                          maxUtilization: '',
                        }))
                      }}
                      className="px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)]"
                      style={{ color: activeAdvancedCount > 0 ? 'var(--v2-ink)' : 'var(--v2-ink-muted)' }}
                    >
                      Reset
                    </button>
                  </div>
                  </div>
              </FilterPanel>
            )}
          </div>

          {/* In Wallet switch */}
          <div
            className="inline-flex items-center gap-2 pl-2 pr-1 py-1 rounded-full"
            title={
              walletConnected
                ? 'Show only markets whose collateral asset is currently in your Arc wallet'
                : 'Connect a wallet to filter by collateral assets in your wallet'
            }
          >
            <span className="text-xs font-medium" style={{ color: walletConnected ? 'var(--v2-ink)' : 'var(--v2-ink-muted)' }}>
              In Wallet
            </span>
            <button
              type="button"
              role="switch"
              data-testid="in-wallet-filter-switch"
              aria-checked={filters.inWalletOnly}
              aria-label="Filter markets by collateral assets in wallet"
              disabled={!walletConnected || walletStatus === 'loading' || (walletStatus === 'error' && !filters.inWalletOnly)}
              onClick={() => setFilters((prev) => ({ ...prev, inWalletOnly: !prev.inWalletOnly }))}
              className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed v2-focus-ring"
              style={{
                background: filters.inWalletOnly ? 'var(--v2-accent)' : 'rgba(100, 125, 155, 0.35)',
                border: filters.inWalletOnly ? '1px solid var(--v2-accent)' : '1px solid rgba(11, 83, 191, 0.16)',
              }}
            >
              <span
                className="block w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform duration-200"
                style={{ transform: filters.inWalletOnly ? 'translateX(16px)' : 'translateX(0)' }}
              />
            </button>
          </div>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() => setFilters(EMPTY_BORROW_FILTERS)}
              className="v2-focus-ring inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold text-[var(--v2-accent-hover)] hover:bg-[var(--v2-accent-soft)] cursor-pointer transition-colors"
            >
              <RotateCcw size={11} />
              <span>Clear ({activeFilterCount})</span>
            </button>
          )}
        </div>

        {/* Right: Mobile sort + Search + Table properties */}
        <div data-testid="listing-search" className="flex items-center gap-2 flex-wrap sm:flex-nowrap justify-end">
          <div className="inline-flex lg:hidden items-center gap-1">
            <button
              type="button"
              data-testid="sort-by-direction"
              aria-label={`Sort direction: ${sortDirection === 'asc' ? 'ascending' : 'descending'}`}
              onClick={() => setSortDirection((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
              className="p-2 rounded-full cursor-pointer v2-focus-ring"
              style={FILTER_PILL_STYLE(false)}
            >
              <ArrowDown size={13} className={`transition-transform ${sortDirection === 'asc' ? 'rotate-180' : ''}`} />
            </button>
            <select
              data-testid="sort-by-trigger"
              aria-label="Sort markets by"
              value={sortField}
              onChange={(e) => setSortField(e.target.value as BorrowSortField)}
              className="px-2.5 py-1.5 rounded-full text-xs text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] v2-focus-ring cursor-pointer"
            >
              {sortableColumns.map((col) => (
                <option key={col.id} value={col.sortField}>
                  {col.label}
                </option>
              ))}
            </select>
          </div>

          <div className="relative flex-1 sm:w-56 sm:flex-none min-w-[160px]">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--v2-ink-muted)]" />
            <input
              type="text"
              data-testid="table-search"
              value={filters.search}
              onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
              aria-label="Filter markets"
              placeholder="Filter markets"
              className="w-full pl-8 pr-7 py-1.5 rounded-full text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus:border-[var(--v2-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--v2-accent)]/15 transition-[border-color,box-shadow]"
            />
            {filters.search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setFilters((prev) => ({ ...prev, search: '' }))}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer rounded-sm"
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              data-testid="table-properties-trigger"
              aria-label="Table properties"
              aria-haspopup="dialog"
              aria-expanded={openPopover === 'columns'}
              onClick={() => setOpenPopover((p) => (p === 'columns' ? null : 'columns'))}
              className="inline-flex items-center justify-center w-8 h-8 rounded-full transition-colors cursor-pointer hover:text-[var(--v2-ink)] v2-focus-ring"
              style={FILTER_PILL_STYLE(openPopover === 'columns')}
            >
              <Settings size={14} />
            </button>

            {openPopover === 'columns' && (() => {
              const q = columnSearch.trim().toLowerCase()
              const filteredCols = q
                ? orderedColumns.filter((col) => col.label.toLowerCase().includes(q))
                : orderedColumns
              const isDefaultOrder = columnOrder.every((id, i) => id === DEFAULT_BORROW_COLUMN_ORDER[i])
              const hasHidden = BORROW_TABLE_COLUMNS.some((col) => !col.locked && !visibleColumns[col.id])

              return (
                <FilterPanel anchor={toolbarRef} label="Toggle and reorder columns" width={256} close={() => setOpenPopover(null)}>
                  <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[var(--v2-border)]">
                    <Search size={14} className="shrink-0 text-[var(--v2-ink-muted)]" />
                    <input
                      type="text"
                      value={columnSearch}
                      onChange={(e) => setColumnSearch(e.target.value)}
                      aria-label="Search columns"
                      placeholder="Search"
                      className="w-full bg-transparent text-sm text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-focus-ring rounded-sm"
                    />
                    {columnSearch && (
                      <button
                        type="button"
                        aria-label="Clear column search"
                        onClick={() => setColumnSearch('')}
                        className="text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer rounded-sm"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  <div className="p-1.5 space-y-0.5 max-h-96 overflow-y-auto">
                    {filteredCols.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-center text-[var(--v2-ink-muted)]">
                        No columns found
                      </div>
                    ) : (
                      filteredCols.map((col) => {
                        const isVisible = col.locked || visibleColumns[col.id]
                        const isDragging = draggedColumnId === col.id
                        return (
                          <div
                            key={col.id}
                            draggable={!q}
                            onDragStart={(e) => {
                              setDraggedColumnId(col.id)
                              e.dataTransfer.effectAllowed = 'move'
                              e.dataTransfer.setData('text/plain', col.id)
                            }}
                            onDragOver={(e) => {
                              if (!draggedColumnId || draggedColumnId === col.id) return
                              e.preventDefault()
                              e.dataTransfer.dropEffect = 'move'
                            }}
                            onDrop={(e) => {
                              e.preventDefault()
                              const sourceId = draggedColumnId ?? (e.dataTransfer.getData('text/plain') as BorrowTableColumnId)
                              if (sourceId) handleReorderColumn(sourceId, col.id)
                              setDraggedColumnId(null)
                            }}
                            onDragEnd={() => setDraggedColumnId(null)}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-sm transition-colors ${
                              isDragging ? 'opacity-50 bg-[var(--v2-accent-soft)]' : 'hover:bg-[var(--v2-surface-subtle)]'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <GripVertical
                                size={14}
                                className={`shrink-0 text-[var(--v2-ink-muted)] ${!q ? 'cursor-grab active:cursor-grabbing' : 'opacity-30'}`}
                                aria-hidden="true"
                              />
                              <span
                                className="font-medium truncate"
                                style={{ color: isVisible ? 'var(--v2-ink)' : 'var(--v2-ink-muted)' }}
                              >
                                {col.label}
                              </span>
                            </div>
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={isVisible}
                              aria-label={
                                col.locked
                                  ? `${col.label} column is required`
                                  : `${isVisible ? 'Hide' : 'Show'} ${col.label} column`
                              }
                              disabled={col.locked}
                              onClick={() => handleToggleColumn(col.id)}
                              className="inline-flex items-center justify-center p-1 rounded-lg transition-colors cursor-pointer hover:bg-[var(--v2-accent-soft)] disabled:cursor-not-allowed disabled:opacity-45"
                              style={{ color: isVisible ? 'var(--v2-ink)' : 'var(--v2-ink-muted)' }}
                            >
                              {isVisible ? <Eye size={15} /> : <EyeOff size={15} />}
                            </button>
                          </div>
                        )
                      })
                    )}
                  </div>

                  {(!isDefaultOrder || hasHidden) && (
                    <div className="px-3 py-2 border-t border-[var(--v2-border)] flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          const resetVisible = Object.fromEntries(
                            BORROW_TABLE_COLUMNS.map((c) => [c.id, c.defaultVisible])
                          ) as Record<BorrowTableColumnId, boolean>
                          setVisibleColumns(resetVisible)
                          saveBorrowVisibleColumns(resetVisible)
                          setColumnOrder([...DEFAULT_BORROW_COLUMN_ORDER])
                          saveBorrowColumnOrder(DEFAULT_BORROW_COLUMN_ORDER)
                        }}
                        className="text-[11px] font-semibold text-[var(--v2-accent-hover)] hover:underline cursor-pointer"
                      >
                        Reset columns
                      </button>
                    </div>
                  )}
                </FilterPanel>
              )
            })()}
          </div>
        </div>
      </div>

      {/* ── Scrollable 14-Column Table Container with Sticky Header ── */}
      {!isLoading && <BalanceNotice walletStatus={walletStatus} onRetryBalances={onRetryBalances} />}
      {isLoading ? (
        <div className="p-4 space-y-3">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="h-14 rounded-xl animate-pulse bg-[var(--v2-surface-subtle)]" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <CatalogNotice noun="markets" catalogError={catalogError} onRefresh={onRefresh}
          filtered={activeFilterCount > 0 && markets.length > 0} clear={() => setFilters(EMPTY_BORROW_FILTERS)} />
      ) : (
        <div
          data-testid="table-scroll-container"
          className="overflow-auto"
          style={{ minHeight: 453, maxHeight: 590 }}
        >
          <table
            className="w-full text-left border-separate border-spacing-0 table-fixed"
            style={{ minWidth: `${tableMinWidth}px` }}
          >
            <thead data-testid="listing-table-header" className="sticky top-0 z-10 bg-[#F2F7FD]">
              <tr className="text-xs text-[var(--v2-ink-muted)]">
                {activeColumns.map((col, idx) => {
                  const isFirst = idx === 0
                  const isLast = idx === activeColumns.length - 1
                  const isSorted = col.sortField === sortField
                  const padClass = `${isFirst || col.id === 'loan' ? 'pl-5' : 'pl-3'} ${isLast ? 'pr-5' : col.id === 'network' ? 'pr-6' : 'pr-3'}`

                  return (
                    <th
                      key={col.id}
                      scope="col"
                      title={
                        col.id === 'totalCollateral'
                          ? 'Aave V4: lender reserve supply. Morpho: borrower collateral locked.'
                          : col.sortField
                            ? `Sort by ${col.label}`
                            : undefined
                      }
                      aria-sort={
                        col.sortField
                          ? isSorted
                            ? sortDirection === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                          : undefined
                      }
                      style={{ width: `${col.width}px` }}
                      className={`group/header py-3 ${padClass} border-b border-[var(--v2-border)] font-semibold whitespace-nowrap select-none`}
                    >
                      {col.sortField ? (
                        <button
                          type="button"
                          aria-label={`Sort by ${col.label}`}
                          onClick={() => handleSort(col.sortField!)}
                          className="inline-flex items-center gap-1 hover:text-[var(--v2-ink)] transition-colors cursor-pointer rounded-sm v2-focus-ring"
                          style={{ color: isSorted ? 'var(--v2-ink)' : 'var(--v2-ink-muted)' }}
                        >
                          <span>{col.label}</span>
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
                      ) : (
                        <span>{col.label}</span>
                      )}
                    </th>
                  )
                })}
              </tr>
            </thead>

            <tbody>
              {rows.map((market) => {
                const hasActiveLoan = activeLoanMarketIds.has(market.marketId)
                const trustedBy = market.trustedBy ?? []
                const usd = marketUsd(market, tokenPrices)
                const outstandingUsd = formatCompactUsdBadge(usd.outstandingLoans)
                const totalLiquidityUsd = formatCompactUsdBadge(usd.totalLiquidity)
                const marketLiquidityUsd = formatCompactUsdBadge(usd.marketLiquidity)
                const totalCollateralUsd = formatCompactUsdBadge(usd.totalCollateral)
                const walletCollBal = walletAssetBalances[market.collateralAsset.address.toLowerCase()]

                return (
                  <tr
                    key={market.marketId}
                    data-testid="table-row"
                    role="button"
                    tabIndex={0}
                    aria-label={`Borrow ${market.loanAsset.symbol} against ${eligibleCollateral(market).map(asset => asset.symbol).join(", ")}`}
                    onClick={() => onSelectMarket(market)}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        onSelectMarket(market)
                      }
                    }}
                    className="pool-row group hover:bg-[var(--v2-surface-subtle)]/65 transition-colors cursor-pointer v2-focus-ring focus-visible:bg-[var(--v2-accent-soft)]/70"
                  >
                    {activeColumns.map((col, idx) => {
                      const isFirst = idx === 0
                      const isLast = idx === activeColumns.length - 1
                      const padClass = `${isFirst || col.id === 'loan' ? 'pl-5' : 'pl-3'} ${isLast ? 'pr-5' : col.id === 'network' ? 'pr-6' : 'pr-3'}`
                      const cellBase = `py-3.5 ${padClass} border-b border-[var(--v2-border)] group-last:border-b-0 align-middle`

                      if (col.id === 'network') {
                        return (
                          <td key={col.id} className={cellBase}>
                            <span
                              title={market.chain}
                              className="inline-flex items-center justify-center w-7 h-7 rounded-full overflow-hidden ring-1 ring-[var(--v2-border)]"
                            >
                              <NetworkArc variant="background" size={28} aria-label={market.chain} />
                            </span>
                          </td>
                        )
                      }

                      if (col.id === 'loan') {
                        const isAave = market.protocol.toUpperCase() === 'AAVE'
                        const loanIcon = resolveTokenIcon(market.loanAsset.symbol, market.loanAsset.logoUri)
                        return (
                          <td key={col.id} className={cellBase}>
                            <div className="flex items-center gap-3.5 min-w-0">
                              <div className="relative inline-flex shrink-0">
                                <ProtocolIcon protocol={market.protocol} size={24} />
                                {loanIcon ? (
                                  <img
                                    src={loanIcon}
                                    alt={market.loanAsset.symbol}
                                    className="absolute -bottom-1 -right-1 w-[17px] h-[17px] rounded-full bg-[var(--v2-surface-solid)] ring-2 ring-[var(--v2-surface-solid)] object-contain"
                                  />
                                ) : (
                                  <span
                                    className="absolute -bottom-1 -right-1 inline-flex items-center justify-center w-[17px] h-[17px] rounded-full text-[7px] font-semibold ring-2 ring-[var(--v2-surface-solid)] bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]"
                                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                                  >
                                    {market.loanAsset.symbol.slice(0, 2).toUpperCase()}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-col min-w-0">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="text-sm font-semibold text-[var(--v2-ink)] truncate">
                                    {market.loanAsset.symbol}
                                  </span>
                                  {hasActiveLoan && (
                                    <span
                                      className="px-1.5 py-px rounded-full text-[9px] font-semibold uppercase tracking-wide shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-[var(--v2-accent)]/20"
                                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                                    >
                                      Active
                                    </span>
                                  )}
                                </div>
                                {isAave && market.spokeName && (
                                  <span
                                    className="text-[10px] text-[var(--v2-ink-muted)] truncate"
                                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                                  >
                                    {market.spokeName}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                        )
                      }

                      if (col.id === 'collateral') {
                        const isAave = market.protocol.toUpperCase() === 'AAVE'
                        const multiCollaterals = eligibleCollateral(market)
                        if (isAave) {
                          if (multiCollaterals.length === 0) {
                            return (
                              <td key={col.id} className={cellBase}>
                                <span className="text-xs text-[var(--v2-ink-muted)]">—</span>
                              </td>
                            )
                          }
                          const aaveCollTooltip = (
                            <div className="space-y-1.5 text-[11px] min-w-[190px]">
                              <div
                                className="text-[10px] uppercase tracking-wider pb-1 border-b border-[var(--v2-border)] text-[var(--v2-ink-muted)]"
                                style={{ fontFamily: 'var(--v2-font-mono)' }}
                              >
                                {market.spokeName ? `${market.spokeName} Spoke` : 'Accepted'} Collateral
                              </div>
                              {multiCollaterals.map((c) => (
                                <div key={`${market.marketId}-${c.reserveId ?? c.symbol}`} className="flex items-center justify-between gap-3">
                                  <span className="inline-flex items-center gap-1.5 text-[var(--v2-ink)]">
                                    <TokenBadge symbol={c.symbol} logoUri={c.logoUri} size={20} />
                                    <span>{c.symbol}</span>
                                  </span>
                                  <span className="v2-tabular text-[var(--v2-accent-hover)] font-medium">
                                    {c.collateralFactor != null ? `${formatPct(c.collateralFactor, 2)} CF` : '—'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )
                          return (
                            <td key={col.id} className={cellBase}>
                              <Tooltip surface="light" portal content={aaveCollTooltip} position="top" maxWidth={260}>
                                <div className="inline-flex items-center gap-2 min-w-0 max-w-full">
                                  <div className="inline-flex items-center -space-x-1.5">
                                    {multiCollaterals.slice(0, 3).map((c) => (
                                      <TokenBadge
                                        key={`${market.marketId}-ic-${c.reserveId ?? c.symbol}`}
                                        symbol={c.symbol}
                                        logoUri={c.logoUri}
                                        size={24}
                                      />
                                    ))}
                                  </div>
                                  <span className="text-sm font-semibold text-[var(--v2-ink)] truncate">
                                    {multiCollaterals[0].symbol}
                                  </span>
                                  {multiCollaterals.length > 1 && (
                                    <span
                                      className="px-1.5 py-px rounded-full text-[10px] font-semibold shrink-0 bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)] border border-[var(--v2-border)] v2-tabular"
                                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                                    >
                                      +{multiCollaterals.length - 1}
                                    </span>
                                  )}
                                </div>
                              </Tooltip>
                            </td>
                          )
                        }
                        const collateralTooltip = (
                          <div className="space-y-1 text-[11px] min-w-[190px]">
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">Market ID</span>
                              <span className="font-mono text-[var(--v2-ink)]">
                                {market.marketId.slice(0, 8)}…{market.marketId.slice(-4)}
                              </span>
                            </div>
                            {market.oracleAddress && (
                              <div className="flex justify-between gap-4">
                                <span className="text-[var(--v2-ink-muted)]">Oracle</span>
                                <span className="font-mono text-[var(--v2-ink)]">
                                  {market.oracleAddress.slice(0, 6)}…{market.oracleAddress.slice(-4)}
                                </span>
                              </div>
                            )}
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">Decimals</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{market.collateralAsset.decimals}</span>
                            </div>
                            {walletConnected && (
                              <div className="flex justify-between gap-4 pt-1 border-t border-[var(--v2-border)]">
                                <span className="text-[var(--v2-ink-muted)]">In Wallet</span>
                                <span className="v2-tabular text-[var(--v2-ink)]">
                                  {walletCollBal == null ? 'Unavailable' : walletCollBal > 0 ? formatAssetAmount(walletCollBal, market.collateralAsset.symbol) : '0'}
                                </span>
                              </div>
                            )}
                          </div>
                        )

                        return (
                          <td key={col.id} className={cellBase}>
                            <Tooltip surface="light" portal content={collateralTooltip} position="top" maxWidth={260}>
                              <div className="inline-flex items-center gap-2 min-w-0 max-w-full">
                                <TokenBadge
                                  symbol={market.collateralAsset.symbol}
                                  logoUri={market.collateralAsset.logoUri}
                                  size={24}
                                />
                                <span className="text-sm font-semibold text-[var(--v2-ink)] truncate">
                                  {market.collateralAsset.symbol}
                                </span>
                              </div>
                            </Tooltip>
                          </td>
                        )
                      }

                      if (col.id === 'lltv') {
                        const isAave = market.protocol.toUpperCase() === 'AAVE'
                        const aaveEligible = isAave ? eligibleCollateral(market) : null
                        const isAaveNoCol = aaveEligible !== null && aaveEligible.length === 0
                        return (
                          <td
                            key={col.id}
                            className={`${cellBase} v2-tabular text-sm font-medium whitespace-nowrap`}
                            style={{ color: isAaveNoCol ? 'var(--v2-ink-muted)' : 'var(--v2-accent-hover)' }}
                          >
                            {aaveEligible !== null
                              ? aaveEligible.length ? aaveEligible.map((c) => (
                                  <div key={c.reserveId ?? c.symbol}>{c.symbol} {formatPct(c.collateralFactor, 2)}</div>
                                )) : '—'
                              : formatPct(market.lltv, 2)}
                          </td>
                        )
                      }

                      if (col.id === 'trustedBy') {
                        if (trustedBy.length === 0) {
                          return (
                            <td key={col.id} className={cellBase}>
                              <span className="text-xs text-[var(--v2-ink-muted)]">—</span>
                            </td>
                          )
                        }
                        const visibleCurators = trustedBy.slice(0, 2)
                        const extraCount = trustedBy.length - visibleCurators.length
                        const trustTooltip = (
                          <div className="w-[230px] space-y-1.5 text-[11px]">
                            <div
                              className="text-[10px] uppercase tracking-wider pb-1 border-b border-[var(--v2-border)] text-[var(--v2-ink-muted)]"
                              style={{ fontFamily: 'var(--v2-font-mono)' }}
                            >
                              Trusted by {trustedBy.length} {trustedBy.length === 1 ? 'curator' : 'curators'}
                            </div>
                            {trustedBy.map((c) => (
                              <div key={c.name} className="flex items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 min-w-0">
                                  {c.imageUrl ? (
                                    <img src={c.imageUrl} alt={c.name} className="w-4 h-4 rounded-full object-cover shrink-0 bg-[var(--v2-surface-subtle)]" />
                                  ) : (
                                    <span className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[8px] font-semibold shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]">
                                      {(c.name[0] || '?').toUpperCase()}
                                    </span>
                                  )}
                                  <span className="text-[var(--v2-ink)] truncate">{c.name}</span>
                                  {c.verified && <BadgeCheck size={11} className="shrink-0 text-[var(--v2-accent)]" />}
                                </span>
                                <span className="v2-tabular shrink-0 text-[var(--v2-ink-muted)]">
                                  {c.allocatedAmount !== null && c.allocatedAmount > 0
                                    ? formatCompactAmount(c.allocatedAmount)
                                    : `${c.vaultCount}v`}
                                </span>
                              </div>
                            ))}
                          </div>
                        )

                        return (
                          <td key={col.id} className={cellBase}>
                            <Tooltip surface="light" portal content={trustTooltip} position="top" maxWidth={260}>
                              <div className="inline-flex items-center -space-x-1.5">
                                {visibleCurators.map((c) =>
                                  c.imageUrl ? (
                                    <img
                                      key={c.name}
                                      src={c.imageUrl}
                                      alt={c.name}
                                      className="w-6 h-6 rounded-full object-cover bg-[var(--v2-surface-solid)] ring-2 ring-[var(--v2-surface-solid)]"
                                    />
                                  ) : (
                                    <span
                                      key={c.name}
                                      className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[9px] font-semibold ring-2 ring-[var(--v2-surface-solid)] bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]"
                                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                                    >
                                      {(c.name[0] || '?').toUpperCase()}
                                    </span>
                                  )
                                )}
                                {extraCount > 0 && (
                                  <span
                                    className="inline-flex items-center justify-center px-1.5 h-6 rounded-full text-[10px] font-semibold ring-2 ring-[var(--v2-surface-solid)] bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)]"
                                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                                  >
                                    +{extraCount}
                                  </span>
                                )}
                              </div>
                            </Tooltip>
                          </td>
                        )
                      }

                      if (col.id === 'outstandingLoans') {
                        return (
                          <td key={col.id} className={cellBase}>
                            <AmountWithUsdCell amount={market.totalBorrowedAmount} symbol={market.loanAsset.symbol} usd={outstandingUsd} />
                          </td>
                        )
                      }

                      if (col.id === 'totalLiquidity') {
                        return (
                          <td key={col.id} className={cellBase}>
                            <AmountWithUsdCell
                              amount={market.totalLiquidityAmount}
                              symbol={market.loanAsset.symbol}
                              usd={totalLiquidityUsd}
                            />
                          </td>
                        )
                      }

                      if (col.id === 'borrowRate6h') {
                        const rateTooltip = (
                          <div className="space-y-1 text-[11px] min-w-[180px]">
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">Instant</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{formatPct(market.borrowApy)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">6h Avg</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{formatPct(market.borrowRate6h)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">24h Avg</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{formatPct(market.borrowRate24h)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">7d Avg</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{formatPct(market.borrowRate7d)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">30d Avg</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{formatPct(market.borrowRate30d)}</span>
                            </div>
                          </div>
                        )
                        return (
                          <td
                            key={col.id}
                            className={`${cellBase} v2-tabular text-sm font-semibold whitespace-nowrap`}
                            style={{ color: market.borrowRate6h == null ? 'var(--v2-ink-muted)' : 'var(--v2-ink)' }}
                          >
                            <Tooltip surface="light" portal content={rateTooltip} position="top" align="start" maxWidth={230}>
                              <span>{formatPct(market.borrowRate6h)}</span>
                            </Tooltip>
                          </td>
                        )
                      }

                      if (col.id === 'lendRate6h') {
                        const lendTooltip = (
                          <div className="space-y-1 text-[11px] min-w-[170px]">
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">6h Avg</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{formatPct(market.lendRate6h)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">24h Avg</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{formatPct(market.lendRate24h)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">7d Avg</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{formatPct(market.lendRate7d)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">30d Avg</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{formatPct(market.lendRate30d)}</span>
                            </div>
                          </div>
                        )
                        return (
                          <td
                            key={col.id}
                            className={`${cellBase} v2-tabular text-sm font-semibold whitespace-nowrap`}
                            style={{ color: market.lendRate6h == null ? 'var(--v2-ink-muted)' : 'var(--v2-mainnet-text)' }}
                          >
                            <Tooltip surface="light" portal content={lendTooltip} position="top" align="start" maxWidth={220}>
                              <span>{formatPct(market.lendRate6h)}</span>
                            </Tooltip>
                          </td>
                        )
                      }

                      if (col.id === 'utilization') {
                        return (
                          <td
                            key={col.id}
                            className={`${cellBase} v2-tabular text-sm text-[var(--v2-ink)] whitespace-nowrap`}
                          >
                            {formatPct(market.utilization, 2)}
                          </td>
                        )
                      }

                      if (col.id === 'marketLiquidity') {
                        return (
                          <td key={col.id} className={cellBase}>
                            <AmountWithUsdCell amount={market.liquidityAmount} symbol={market.loanAsset.symbol} usd={marketLiquidityUsd} />
                          </td>
                        )
                      }

                      if (col.id === 'totalCollateral') {
                        const isAave = market.protocol.toUpperCase() === 'AAVE'
                        return (
                          <td key={col.id} className={cellBase}>
                            <AmountWithUsdCell
                              amount={isAave ? market.reserveSupplyAmount : market.totalCollateralAmount}
                              symbol={isAave ? market.loanAsset.symbol : market.collateralAsset.symbol}
                              usd={totalCollateralUsd}
                              subLabel={isAave ? 'Reserve supply' : 'Collateral'}
                            />
                          </td>
                        )
                      }

                      if (col.id === 'instantRate') {
                        return (
                          <td
                            key={col.id}
                            className={`${cellBase} v2-tabular text-sm text-[var(--v2-ink)] whitespace-nowrap`}
                          >
                            {formatPct(market.borrowApy)}
                          </td>
                        )
                      }

                      return (
                        <td
                          key={col.id}
                          className={`${cellBase} v2-tabular text-sm text-[var(--v2-ink-muted)] whitespace-nowrap`}
                        >
                          {formatPct(market.borrowRate7d)}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

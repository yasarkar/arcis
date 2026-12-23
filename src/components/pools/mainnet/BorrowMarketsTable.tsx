// src/components/pools/mainnet/BorrowMarketsTable.tsx
// Interactive Morpho Variable Rate Markets table (14-column layout) styled with Arcis obsidian tokens.

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  BadgeCheck,
  ChevronDown,
  Eye,
  EyeOff,
  Filter,
  GripVertical,
  RotateCcw,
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
  filterAndSortBorrowMarkets,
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

type OpenPopover = 'protocol' | 'loan' | 'collateral' | 'advanced' | 'columns' | null

export interface BorrowMarketsTableProps {
  markets: readonly BorrowMarket[]
  activeLoanMarketIds: ReadonlySet<string>
  walletConnected: boolean
  walletAssetBalances: Record<string, number>
  tokenPrices?: TokenPriceMap | null
  isLoading: boolean
  onSelectMarket: (market: BorrowMarket) => void
}

function formatCompactAmount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (value <= 0) return '0'
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(2)}K`
  if (value >= 1) return value.toFixed(2)
  if (value >= 0.0001) return value.toFixed(4)
  return '< 0.0001'
}

function formatCompactUsdBadge(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return null
  if (value < 0.01) return '<$0.01'
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `$${(value / 1_000).toFixed(2)}K`
  return `$${value.toFixed(2)}`
}

function formatPct(decimalRatio: number | null | undefined, digits = 2): string {
  if (decimalRatio === null || decimalRatio === undefined || !Number.isFinite(decimalRatio)) return '—'
  return `${(decimalRatio * 100).toFixed(digits)}%`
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

const POPOVER_SURFACE_STYLE: React.CSSProperties = {
  background: 'rgba(13, 16, 28, 0.96)',
  backdropFilter: 'blur(24px)',
  WebkitBackdropFilter: 'blur(24px)',
  border: '1px solid rgba(255, 255, 255, 0.1)',
  boxShadow: '0 20px 48px -12px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.04)',
}

const FILTER_PILL_STYLE = (active: boolean): React.CSSProperties => ({
  color: active ? '#ffffff' : 'var(--fp-3)',
  background: active ? 'rgba(152, 150, 255, 0.18)' : 'rgba(255, 255, 255, 0.035)',
  border: active ? '1px solid rgba(152, 150, 255, 0.4)' : '1px solid rgba(255, 255, 255, 0.08)',
})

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
    <img src={icon} alt={symbol} className={`${dimClass} rounded-full bg-[#141727] object-contain shrink-0`} />
  ) : (
    <span
      className={`inline-flex items-center justify-center ${dimClass} rounded-full text-[8px] font-semibold shrink-0`}
      style={{
        fontFamily: 'var(--fonts--space-mono)',
        background: 'rgba(152, 150, 255, 0.2)',
        color: 'var(--purple-1)',
      }}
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
        className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#0f1324] ring-1 ring-[#0f1324] object-contain"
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
      <span className="text-xs font-medium text-white/90 block">{label}</span>
      <div className="grid grid-cols-2 gap-2">
        <div className="relative">
          <input
            type="number"
            min={allowNegative ? undefined : 0}
            inputMode="decimal"
            value={minValue}
            onChange={(e) => onMinChange(e.target.value)}
            placeholder="Min"
            className="w-full pl-2.5 pr-6 py-1.5 rounded-xl text-xs text-white placeholder-[var(--fp-4)] tabular-nums focus:outline-none"
            style={{ background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
          />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px]" style={{ color: 'var(--fp-4)' }}>
            {suffix}
          </span>
        </div>
        <div className="relative">
          <input
            type="number"
            min={allowNegative ? undefined : 0}
            inputMode="decimal"
            value={maxValue}
            onChange={(e) => onMaxChange(e.target.value)}
            placeholder="Max"
            className="w-full pl-2.5 pr-6 py-1.5 rounded-xl text-xs text-white placeholder-[var(--fp-4)] tabular-nums focus:outline-none"
            style={{ background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
          />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px]" style={{ color: 'var(--fp-4)' }}>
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
}: {
  amount: number | null | undefined
  symbol: string
  usd: string | null
}) {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return (
      <span className="text-xs" style={{ color: 'var(--fp-4)' }}>
        —
      </span>
    )
  }
  return (
    <div style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
      <div className="text-sm font-medium text-white whitespace-nowrap tabular-nums">
        {formatCompactAmount(amount)} {symbol}
      </div>
      {usd && (
        <span
          className="inline-block mt-0.5 px-1.5 py-px rounded-full text-[10px] tabular-nums"
          style={{
            color: 'var(--fp-3)',
            background: 'rgba(255, 255, 255, 0.04)',
            border: '1px solid rgba(255, 255, 255, 0.06)',
          }}
        >
          {usd}
        </span>
      )}
    </div>
  )
}

export default function BorrowMarketsTable({
  markets,
  activeLoanMarketIds,
  walletConnected,
  walletAssetBalances,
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

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (openPopover && toolbarRef.current && !toolbarRef.current.contains(event.target as Node)) {
        setOpenPopover(null)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && openPopover) {
        setOpenPopover(null)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [openPopover])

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
      const colSym = m.collateralAsset.symbol
      loanAssetSet.add(loanSym)
      collateralSet.add(colSym)
      loanCounts.set(loanSym, (loanCounts.get(loanSym) ?? 0) + 1)
      collateralCounts.set(colSym, (collateralCounts.get(colSym) ?? 0) + 1)
      if (!loanLogoBySymbol.get(loanSym) && m.loanAsset.logoUri) {
        loanLogoBySymbol.set(loanSym, m.loanAsset.logoUri)
      }
      if (!collateralLogoBySymbol.get(colSym) && m.collateralAsset.logoUri) {
        collateralLogoBySymbol.set(colSym, m.collateralAsset.logoUri)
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
      className="w-full rounded-[28px] overflow-hidden"
      style={{
        background: 'linear-gradient(180deg, rgba(16, 20, 36, 0.96) 0%, rgba(11, 14, 25, 0.99) 100%)',
        backdropFilter: 'blur(24px)',
        WebkitBackdropFilter: 'blur(24px)',
        border: '1px solid rgba(255, 255, 255, 0.08)',
        boxShadow: '0 0 0 1px rgba(255, 255, 255, 0.04), 0 20px 48px -12px rgba(0, 0, 0, 0.65)',
      }}
    >
      {/* ── Table Toolbar (Protocol | Loan | Collateral | Advanced | In Wallet | Search | Column Settings) ── */}
      <div
        ref={toolbarRef}
        data-testid="listing-filters"
        className="relative z-20 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-white/[0.08]"
        style={{ background: 'rgba(255, 255, 255, 0.015)' }}
      >
        {/* Left: Filter pills + In Wallet switch */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Protocol multi-select */}
          <div className="relative">
            <button
              type="button"
              data-testid="filter-trigger-protocol"
              aria-haspopup="menu"
              aria-expanded={openPopover === 'protocol'}
              onClick={() => setOpenPopover((p) => (p === 'protocol' ? null : 'protocol'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer"
              style={FILTER_PILL_STYLE(filters.protocols.length > 0)}
            >
              <Filter size={12} style={{ color: 'var(--fp-4)' }} />
              <span>Protocol{filters.protocols.length > 0 ? ` (${filters.protocols.length})` : ''}</span>
              <ChevronDown size={12} className={openPopover === 'protocol' ? 'rotate-180 transition-transform' : 'transition-transform'} />
            </button>

            {openPopover === 'protocol' && (
              <div
                role="menu"
                className="absolute left-0 top-full mt-2 w-48 rounded-2xl p-2 z-50 space-y-1"
                style={POPOVER_SURFACE_STYLE}
              >
                {facets.protocols.length === 0 ? (
                  <div className="px-2.5 py-2 text-xs" style={{ color: 'var(--fp-4)' }}>No protocols</div>
                ) : (
                  facets.protocols.map((proto) => {
                    const checked = filters.protocols.includes(proto)
                    return (
                      <button
                        key={proto}
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={checked}
                        onClick={() =>
                          setFilters((prev) => ({
                            ...prev,
                            protocols: toggleStringItem(prev.protocols, proto),
                          }))
                        }
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs text-white hover:bg-white/[0.06] cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2">
                          <ProtocolIcon protocol={proto} size={12} />
                          <span>{proto === 'MORPHO' ? 'Morpho' : proto}</span>
                        </span>
                        <span
                          className="w-3.5 h-3.5 rounded border flex items-center justify-center text-[10px]"
                          style={{
                            borderColor: checked ? 'var(--purple-1)' : 'rgba(255,255,255,0.22)',
                            background: checked ? 'rgba(152, 150, 255, 0.3)' : 'transparent',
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
                    className="w-full text-left px-2.5 pt-1.5 pb-1 text-[11px] border-t border-white/[0.06] hover:text-white cursor-pointer"
                    style={{ color: 'var(--fp-4)' }}
                  >
                    Clear protocol
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Loan multi-select */}
          <div className="relative">
            <button
              type="button"
              data-testid="filter-trigger-loan"
              aria-haspopup="menu"
              aria-expanded={openPopover === 'loan'}
              onClick={() => setOpenPopover((p) => (p === 'loan' ? null : 'loan'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer"
              style={FILTER_PILL_STYLE(filters.loanAssets.length > 0)}
            >
              <Filter size={12} style={{ color: 'var(--fp-4)' }} />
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
                <div
                  role="dialog"
                  aria-label="Filter by loan asset"
                  className="absolute left-0 top-full mt-2 w-80 rounded-2xl overflow-hidden z-50"
                  style={POPOVER_SURFACE_STYLE}
                >
                  <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-white/[0.08]">
                    <Search size={14} className="shrink-0" style={{ color: 'var(--fp-4)' }} />
                    <input
                      type="text"
                      value={loanSearch}
                      onChange={(e) => setLoanSearch(e.target.value)}
                      placeholder="Search for loan asset"
                      autoFocus
                      className="w-full bg-transparent text-sm text-white placeholder-[var(--fp-4)] focus:outline-none"
                    />
                    {loanSearch && (
                      <button
                        type="button"
                        aria-label="Clear loan search"
                        onClick={() => setLoanSearch('')}
                        className="hover:text-white cursor-pointer"
                        style={{ color: 'var(--fp-4)' }}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                    {visibleAssets.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-center" style={{ color: 'var(--fp-4)' }}>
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
                            className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl text-sm text-white hover:bg-white/[0.06] transition-colors cursor-pointer text-left"
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="w-4 h-4 shrink-0 rounded-[5px] border flex items-center justify-center text-[10px] transition-colors"
                                style={{
                                  borderColor: checked ? 'var(--purple-1)' : 'rgba(255,255,255,0.22)',
                                  background: checked ? 'rgba(152, 150, 255, 0.3)' : 'rgba(255,255,255,0.03)',
                                  color: '#fff',
                                }}
                              >
                                {checked ? '✓' : ''}
                              </span>
                              <TokenBadge symbol={asset} logoUri={facets.loanLogoBySymbol.get(asset)} showArcBadge />
                              <span className="truncate font-medium">{asset}</span>
                            </span>
                            <span
                              className="text-xs tabular-nums shrink-0"
                              style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-3)' }}
                            >
                              {count}
                            </span>
                          </button>
                        )
                      })
                    )}
                  </div>

                  <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-white/[0.08] text-xs">
                    <span className="tabular-nums" style={{ color: 'var(--fp-3)' }}>
                      {selectedCount} {selectedCount === 1 ? 'market' : 'markets'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setLoanSearch('')
                        setFilters((prev) => ({ ...prev, loanAssets: [] }))
                      }}
                      disabled={filters.loanAssets.length === 0 && !loanSearch}
                      className="font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:text-white"
                      style={{ color: 'var(--fp-3)' }}
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )
            })()}
          </div>

          {/* Collateral multi-select */}
          <div className="relative">
            <button
              type="button"
              data-testid="filter-trigger-collateral"
              aria-haspopup="menu"
              aria-expanded={openPopover === 'collateral'}
              onClick={() => setOpenPopover((p) => (p === 'collateral' ? null : 'collateral'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer"
              style={FILTER_PILL_STYLE(filters.collaterals.length > 0)}
            >
              <Filter size={12} style={{ color: 'var(--fp-4)' }} />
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
                  ? markets.filter((m) => filters.collaterals.includes(m.collateralAsset.symbol)).length
                  : markets.length

              return (
                <div
                  role="dialog"
                  aria-label="Filter by collateral"
                  className="absolute left-0 top-full mt-2 w-80 rounded-2xl overflow-hidden z-50"
                  style={POPOVER_SURFACE_STYLE}
                >
                  <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-white/[0.08]">
                    <Search size={14} className="shrink-0" style={{ color: 'var(--fp-4)' }} />
                    <input
                      type="text"
                      value={collateralSearch}
                      onChange={(e) => setCollateralSearch(e.target.value)}
                      placeholder="Search for collateral"
                      autoFocus
                      className="w-full bg-transparent text-sm text-white placeholder-[var(--fp-4)] focus:outline-none"
                    />
                    {collateralSearch && (
                      <button
                        type="button"
                        aria-label="Clear collateral search"
                        onClick={() => setCollateralSearch('')}
                        className="hover:text-white cursor-pointer"
                        style={{ color: 'var(--fp-4)' }}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                    {visibleCollaterals.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-center" style={{ color: 'var(--fp-4)' }}>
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
                            className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl text-sm text-white hover:bg-white/[0.06] transition-colors cursor-pointer text-left"
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="w-4 h-4 shrink-0 rounded-[5px] border flex items-center justify-center text-[10px] transition-colors"
                                style={{
                                  borderColor: checked ? 'var(--purple-1)' : 'rgba(255,255,255,0.22)',
                                  background: checked ? 'rgba(152, 150, 255, 0.3)' : 'rgba(255,255,255,0.03)',
                                  color: '#fff',
                                }}
                              >
                                {checked ? '✓' : ''}
                              </span>
                              <TokenBadge symbol={sym} logoUri={facets.collateralLogoBySymbol.get(sym)} showArcBadge />
                              <span className="truncate font-medium">{sym}</span>
                            </span>
                            <span
                              className="text-xs tabular-nums shrink-0"
                              style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-3)' }}
                            >
                              {count}
                            </span>
                          </button>
                        )
                      })
                    )}
                  </div>

                  <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-white/[0.08] text-xs">
                    <span className="tabular-nums" style={{ color: 'var(--fp-3)' }}>
                      {selectedCount} {selectedCount === 1 ? 'market' : 'markets'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setCollateralSearch('')
                        setFilters((prev) => ({ ...prev, collaterals: [] }))
                      }}
                      disabled={filters.collaterals.length === 0 && !collateralSearch}
                      className="font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:text-white"
                      style={{ color: 'var(--fp-3)' }}
                    >
                      Clear
                    </button>
                  </div>
                </div>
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer"
              style={FILTER_PILL_STYLE(activeAdvancedCount > 0)}
            >
              <SlidersHorizontal size={12} style={{ color: 'var(--fp-4)' }} />
              <span>Advanced{activeAdvancedCount > 0 ? ` (${activeAdvancedCount})` : ''}</span>
            </button>

            {openPopover === 'advanced' && (
              <div
                role="dialog"
                aria-label="Advanced market filters"
                className="absolute left-0 top-full mt-2 w-[316px] rounded-2xl p-4 z-50 space-y-3 max-h-[75vh] overflow-y-auto"
                style={POPOVER_SURFACE_STYLE}
              >
                <div className="flex items-center justify-between gap-3">
                  <Tooltip
                    portal
                    position="top"
                    align="start"
                    maxWidth={260}
                    content="All markets are shown by default. Turn this on to hide markets with zero market liquidity."
                  >
                    <span
                      className="text-[13px] font-medium text-white border-b border-dotted pb-px cursor-help"
                      style={{ borderColor: 'rgba(255, 255, 255, 0.35)' }}
                    >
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
                      background: filters.hasLiquidityOnly
                        ? 'linear-gradient(135deg, var(--purple-1) 0%, #6366f1 100%)'
                        : 'rgba(255, 255, 255, 0.14)',
                      border: '1px solid rgba(255, 255, 255, 0.12)',
                    }}
                  >
                    <span
                      className="block w-3.5 h-3.5 rounded-full bg-white transition-transform duration-200"
                      style={{ transform: filters.hasLiquidityOnly ? 'translateX(16px)' : 'translateX(0)' }}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium text-white">Collateral exposure</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAdvancedCollateralSearch('')
                      setAdvancedSubSection((s) => (s === 'exposure' ? null : 'exposure'))
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer hover:text-white transition-colors"
                    style={{
                      color: filters.collaterals.length > 0 || advancedSubSection === 'exposure' ? '#ffffff' : 'var(--fp-3)',
                      background: advancedSubSection === 'exposure' ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
                      border: advancedSubSection === 'exposure' ? '1px solid rgba(255, 255, 255, 0.12)' : '1px solid transparent',
                    }}
                  >
                    <Filter size={12} />
                    <span>{filters.collaterals.length > 0 ? `${filters.collaterals.length} selected` : 'All'}</span>
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium text-white">Collateral exclusion</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAdvancedCollateralSearch('')
                      setAdvancedSubSection((s) => (s === 'exclusion' ? null : 'exclusion'))
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer hover:text-white transition-colors"
                    style={{
                      color: filters.excludedCollaterals.length > 0 || advancedSubSection === 'exclusion' ? '#ffffff' : 'var(--fp-3)',
                      background: advancedSubSection === 'exclusion' ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
                      border: advancedSubSection === 'exclusion' ? '1px solid rgba(255, 255, 255, 0.12)' : '1px solid transparent',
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
                    <div
                      className="rounded-xl overflow-hidden"
                      style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
                    >
                      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/[0.08]">
                        <Search size={13} style={{ color: 'var(--fp-4)' }} />
                        <input
                          type="text"
                          value={advancedCollateralSearch}
                          onChange={(e) => setAdvancedCollateralSearch(e.target.value)}
                          placeholder={isExclusion ? 'Exclude collateral...' : 'Include collateral...'}
                          className="w-full min-w-0 bg-transparent text-xs text-white placeholder-[var(--fp-4)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setAdvancedCollateralSearch('')
                            setFilters((prev) =>
                              isExclusion ? { ...prev, excludedCollaterals: [] } : { ...prev, collaterals: [] }
                            )
                          }}
                          className="text-[11px] hover:text-white cursor-pointer"
                          style={{ color: 'var(--fp-3)' }}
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
                              className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs text-white hover:bg-white/[0.06] cursor-pointer text-left"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-3.5 h-3.5 shrink-0 rounded border flex items-center justify-center text-[9px]"
                                  style={{
                                    borderColor: checked ? 'var(--purple-1)' : 'rgba(255,255,255,0.22)',
                                    background: checked ? 'rgba(152, 150, 255, 0.3)' : 'transparent',
                                    color: '#fff',
                                  }}
                                >
                                  {checked ? '✓' : ''}
                                </span>
                                <TokenBadge symbol={sym} logoUri={facets.collateralLogoBySymbol.get(sym)} />
                                <span className="truncate">{sym}</span>
                              </span>
                              <span className="tabular-nums" style={{ color: 'var(--fp-4)' }}>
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
                  label="Total Liquidity"
                  minValue={filters.minTotalLiquidity}
                  maxValue={filters.maxTotalLiquidity}
                  onMinChange={(v) => setFilters((prev) => ({ ...prev, minTotalLiquidity: v }))}
                  onMaxChange={(v) => setFilters((prev) => ({ ...prev, maxTotalLiquidity: v }))}
                  suffix="$"
                />
                <RangeInputPair
                  label="Market Liquidity"
                  minValue={filters.minMarketLiquidity}
                  maxValue={filters.maxMarketLiquidity}
                  onMinChange={(v) => setFilters((prev) => ({ ...prev, minMarketLiquidity: v }))}
                  onMaxChange={(v) => setFilters((prev) => ({ ...prev, maxMarketLiquidity: v }))}
                  suffix="$"
                />
                <RangeInputPair
                  label="Total Collateral"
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
                  label="LLTV"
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
                    className="px-3.5 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08]"
                    style={{
                      color: activeAdvancedCount > 0 ? '#ffffff' : 'var(--fp-3)',
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                    }}
                  >
                    Reset
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* In Wallet switch */}
          <div
            className="inline-flex items-center gap-2 pl-2 pr-1 py-1 rounded-full"
            title={
              walletConnected
                ? 'Show only markets whose collateral asset is currently in your Arc Mainnet wallet'
                : 'Connect a wallet to filter by collateral assets in your wallet'
            }
          >
            <span className="text-xs font-medium" style={{ color: walletConnected ? 'var(--fp-3)' : 'var(--fp-4)' }}>
              In Wallet:
            </span>
            <button
              type="button"
              role="switch"
              data-testid="in-wallet-filter-switch"
              aria-checked={filters.inWalletOnly}
              aria-label="Filter markets by collateral assets in wallet"
              disabled={!walletConnected}
              onClick={() => setFilters((prev) => ({ ...prev, inWalletOnly: !prev.inWalletOnly }))}
              className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              style={{
                background: filters.inWalletOnly
                  ? 'linear-gradient(135deg, var(--purple-1) 0%, #6366f1 100%)'
                  : 'rgba(255, 255, 255, 0.12)',
                border: '1px solid rgba(255, 255, 255, 0.12)',
              }}
            >
              <span
                className="block w-3.5 h-3.5 rounded-full bg-white transition-transform duration-200"
                style={{ transform: filters.inWalletOnly ? 'translateX(16px)' : 'translateX(0)' }}
              />
            </button>
          </div>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() => setFilters(EMPTY_BORROW_FILTERS)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium hover:text-white cursor-pointer"
              style={{ color: 'var(--secondary-colors--sky-sync)' }}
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
              className="p-2 rounded-full cursor-pointer"
              style={FILTER_PILL_STYLE(false)}
            >
              <ArrowDown size={13} className={`transition-transform ${sortDirection === 'asc' ? 'rotate-180' : ''}`} />
            </button>
            <select
              data-testid="sort-by-trigger"
              aria-label="Sort markets by"
              value={sortField}
              onChange={(e) => setSortField(e.target.value as BorrowSortField)}
              className="px-2.5 py-1.5 rounded-full text-xs text-white focus:outline-none cursor-pointer"
              style={{ background: 'rgba(15, 18, 32, 0.9)', border: '1px solid rgba(255, 255, 255, 0.1)' }}
            >
              {sortableColumns.map((col) => (
                <option key={col.id} value={col.sortField}>
                  {col.label}
                </option>
              ))}
            </select>
          </div>

          <div className="relative flex-1 sm:w-56 sm:flex-none min-w-[160px]">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--fp-4)' }} />
            <input
              type="text"
              data-testid="table-search"
              value={filters.search}
              onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
              placeholder="Filter markets"
              className="w-full pl-8 pr-7 py-1.5 rounded-full text-xs text-white placeholder-[var(--fp-4)] focus:outline-none transition-all"
              style={{ background: 'rgba(11, 13, 24, 0.8)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
              onFocus={(e) => {
                e.currentTarget.style.borderColor = 'rgba(152, 150, 255, 0.45)'
                e.currentTarget.style.boxShadow = '0 0 12px rgba(152, 150, 255, 0.15)'
              }}
              onBlur={(e) => {
                e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.08)'
                e.currentTarget.style.boxShadow = 'none'
              }}
            />
            {filters.search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setFilters((prev) => ({ ...prev, search: '' }))}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 hover:text-white cursor-pointer"
                style={{ color: 'var(--fp-4)' }}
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
              aria-haspopup="menu"
              aria-expanded={openPopover === 'columns'}
              onClick={() => setOpenPopover((p) => (p === 'columns' ? null : 'columns'))}
              className="inline-flex items-center justify-center w-8 h-8 rounded-full transition-colors cursor-pointer hover:text-white"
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
                <div
                  role="menu"
                  aria-label="Toggle and reorder columns"
                  className="absolute right-0 top-full mt-2 w-64 rounded-2xl overflow-hidden z-50"
                  style={POPOVER_SURFACE_STYLE}
                >
                  <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-white/[0.08]">
                    <Search size={14} className="shrink-0" style={{ color: 'var(--fp-4)' }} />
                    <input
                      type="text"
                      value={columnSearch}
                      onChange={(e) => setColumnSearch(e.target.value)}
                      placeholder="Search"
                      autoFocus
                      className="w-full bg-transparent text-sm text-white placeholder-[var(--fp-4)] focus:outline-none"
                    />
                    {columnSearch && (
                      <button
                        type="button"
                        aria-label="Clear column search"
                        onClick={() => setColumnSearch('')}
                        className="hover:text-white cursor-pointer"
                        style={{ color: 'var(--fp-4)' }}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  <div className="p-1.5 space-y-0.5 max-h-96 overflow-y-auto">
                    {filteredCols.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-center" style={{ color: 'var(--fp-4)' }}>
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
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-sm transition-colors ${
                              isDragging ? 'opacity-50 bg-white/[0.08]' : 'hover:bg-white/[0.05]'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <GripVertical
                                size={14}
                                className={`shrink-0 ${!q ? 'cursor-grab active:cursor-grabbing' : 'opacity-30'}`}
                                style={{ color: 'var(--fp-4)' }}
                                aria-hidden="true"
                              />
                              <span
                                className="font-medium truncate"
                                style={{ color: isVisible ? '#ffffff' : 'var(--fp-4)' }}
                              >
                                {col.label}
                              </span>
                            </div>
                            <button
                              type="button"
                              role="menuitemcheckbox"
                              aria-checked={isVisible}
                              aria-label={
                                col.locked
                                  ? `${col.label} column is required`
                                  : `${isVisible ? 'Hide' : 'Show'} ${col.label} column`
                              }
                              disabled={col.locked}
                              onClick={() => handleToggleColumn(col.id)}
                              className="inline-flex items-center justify-center p-1 rounded-lg transition-colors cursor-pointer hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-45"
                              style={{ color: isVisible ? 'var(--fp-2)' : 'var(--fp-4)' }}
                            >
                              {isVisible ? <Eye size={15} /> : <EyeOff size={15} />}
                            </button>
                          </div>
                        )
                      })
                    )}
                  </div>

                  {(!isDefaultOrder || hasHidden) && (
                    <div className="px-3 py-2 border-t border-white/[0.08] flex justify-end">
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
                        className="text-[11px] font-medium hover:text-white cursor-pointer"
                        style={{ color: 'var(--secondary-colors--sky-sync)' }}
                      >
                        Reset columns
                      </button>
                    </div>
                  )}
                </div>
              )
            })()}
          </div>
        </div>
      </div>

      {/* ── Scrollable 14-Column Table Container with Sticky Header ── */}
      {isLoading ? (
        <div className="p-4 space-y-3">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="h-14 rounded-2xl animate-pulse" style={{ background: 'rgba(255, 255, 255, 0.04)' }} />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="p-10 text-center flex flex-col items-center justify-center space-y-3" style={{ minHeight: 453 }}>
          <p className="text-sm" style={{ color: 'var(--fp-3)' }}>
            No Morpho credit markets match your current filters.
          </p>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() => setFilters(EMPTY_BORROW_FILTERS)}
              className="ub-action-btn inline-flex items-center gap-1.5 text-xs cursor-pointer"
            >
              <RotateCcw size={12} />
              <span>Clear filters</span>
            </button>
          )}
        </div>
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
            <thead data-testid="listing-table-header" className="sticky top-0 z-10" style={{ background: '#101424' }}>
              <tr
                className="text-xs"
                style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
              >
                {activeColumns.map((col, idx) => {
                  const isFirst = idx === 0
                  const isLast = idx === activeColumns.length - 1
                  const isSorted = col.sortField === sortField
                  const padClass = `${isFirst || col.id === 'loan' ? 'pl-5' : 'pl-3'} ${isLast ? 'pr-5' : col.id === 'network' ? 'pr-6' : 'pr-3'}`

                  return (
                    <th
                      key={col.id}
                      scope="col"
                      title={col.sortField ? `Sort by ${col.label}` : undefined}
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
                      className={`group/header py-3 ${padClass} border-b border-white/[0.08] font-normal whitespace-nowrap select-none`}
                    >
                      {col.sortField ? (
                        <button
                          type="button"
                          aria-label={`Sort by ${col.label}`}
                          onClick={() => handleSort(col.sortField!)}
                          className="inline-flex items-center gap-1 hover:text-white transition-colors cursor-pointer"
                          style={{ color: isSorted ? '#ffffff' : 'var(--fp-4)' }}
                        >
                          <span>{col.label}</span>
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
                const outstandingUsd = formatCompactUsdBadge(
                  resolveLoanAssetUsdValue(market.totalBorrowedAmount, market.loanAsset.symbol, market.loanAsset.priceUsd, tokenPrices)
                )
                const totalLiquidityUsd = formatCompactUsdBadge(
                  resolveLoanAssetUsdValue(market.totalLiquidityAmount, market.loanAsset.symbol, market.loanAsset.priceUsd, tokenPrices)
                )
                const marketLiquidityUsd = formatCompactUsdBadge(
                  resolveLoanAssetUsdValue(market.liquidityAmount, market.loanAsset.symbol, market.loanAsset.priceUsd, tokenPrices)
                )
                const totalCollateralUsd = formatCompactUsdBadge(
                  market.totalCollateralUsd ??
                    resolveLoanAssetUsdValue(market.totalCollateralAmount, market.collateralAsset.symbol, market.collateralAsset.priceUsd, tokenPrices)
                )
                const walletCollBal = walletAssetBalances[market.collateralAsset.symbol.toUpperCase()] ?? 0

                return (
                  <tr
                    key={market.marketId}
                    data-testid="table-row"
                    role="button"
                    tabIndex={0}
                    aria-label={`Borrow ${market.loanAsset.symbol} against ${market.collateralAsset.symbol}`}
                    onClick={() => onSelectMarket(market)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onSelectMarket(market)
                      }
                    }}
                    className="group hover:bg-white/[0.035] transition-colors cursor-pointer focus:outline-none focus-visible:bg-white/[0.06]"
                  >
                    {activeColumns.map((col, idx) => {
                      const isFirst = idx === 0
                      const isLast = idx === activeColumns.length - 1
                      const padClass = `${isFirst || col.id === 'loan' ? 'pl-5' : 'pl-3'} ${isLast ? 'pr-5' : col.id === 'network' ? 'pr-6' : 'pr-3'}`
                      const cellBase = `py-3.5 ${padClass} border-b border-white/[0.04] group-last:border-b-0 align-middle`

                      if (col.id === 'network') {
                        return (
                          <td key={col.id} className={cellBase}>
                            <span
                              title={market.chain}
                              className="inline-flex items-center justify-center w-7 h-7 rounded-full overflow-hidden ring-1 ring-white/10"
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
                                    className="absolute -bottom-1 -right-1 w-[17px] h-[17px] rounded-full bg-[#141727] ring-2 ring-[#0f1324] object-contain"
                                  />
                                ) : (
                                  <span
                                    className="absolute -bottom-1 -right-1 inline-flex items-center justify-center w-[17px] h-[17px] rounded-full text-[7px] font-semibold ring-2 ring-[#0f1324]"
                                    style={{
                                      fontFamily: 'var(--fonts--space-mono)',
                                      background: '#1c2038',
                                      color: 'var(--purple-1)',
                                    }}
                                  >
                                    {market.loanAsset.symbol.slice(0, 2).toUpperCase()}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-col min-w-0">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className="text-sm font-semibold text-white truncate"
                                    style={{ fontFamily: 'var(--font-display)' }}
                                  >
                                    {market.loanAsset.symbol}
                                  </span>
                                  {hasActiveLoan && (
                                    <span
                                      className="px-1.5 py-px rounded-full text-[9px] font-semibold uppercase tracking-wide shrink-0"
                                      style={{
                                        fontFamily: 'var(--fonts--space-mono)',
                                        color: 'var(--purple-1)',
                                        background: 'rgba(152, 150, 255, 0.14)',
                                        border: '1px solid rgba(152, 150, 255, 0.3)',
                                      }}
                                    >
                                      Active
                                    </span>
                                  )}
                                </div>
                                {isAave && market.spokeName && (
                                  <span
                                    className="text-[10px] truncate"
                                    style={{ color: 'var(--fp-4)', fontFamily: 'var(--fonts--space-mono)' }}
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
                        const multiCollaterals = market.collateralAssets ?? []
                        if (isAave) {
                          if (multiCollaterals.length === 0) {
                            return (
                              <td key={col.id} className={cellBase}>
                                <span className="text-xs" style={{ color: 'var(--fp-4)' }}>—</span>
                              </td>
                            )
                          }
                          const aaveCollTooltip = (
                            <div className="space-y-1.5 text-[11px] min-w-[190px]">
                              <div
                                className="text-[10px] uppercase tracking-wider pb-1 border-b border-white/[0.08]"
                                style={{ color: 'var(--fp-4)', fontFamily: 'var(--fonts--space-mono)' }}
                              >
                                {market.spokeName ? `${market.spokeName} Spoke` : 'Accepted'} Collateral
                              </div>
                              {multiCollaterals.map((c) => (
                                <div key={`${market.marketId}-${c.symbol}`} className="flex items-center justify-between gap-3">
                                  <span className="inline-flex items-center gap-1.5 text-white">
                                    <TokenBadge symbol={c.symbol} logoUri={c.logoUri} size={20} />
                                    <span>{c.symbol}</span>
                                  </span>
                                  <span className="tabular-nums" style={{ color: 'var(--secondary-colors--sky-sync)' }}>
                                    {c.collateralFactor != null ? `${formatPct(c.collateralFactor, 0)} CF` : '—'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )
                          return (
                            <td key={col.id} className={cellBase}>
                              <Tooltip portal content={aaveCollTooltip} position="top" maxWidth={260}>
                                <div className="inline-flex items-center gap-2 min-w-0 max-w-full">
                                  <div className="inline-flex items-center -space-x-1.5">
                                    {multiCollaterals.slice(0, 3).map((c) => (
                                      <TokenBadge key={`${market.marketId}-ic-${c.symbol}`} symbol={c.symbol} logoUri={c.logoUri} size={24} />
                                    ))}
                                  </div>
                                  <span
                                    className="text-sm font-semibold text-white truncate"
                                    style={{ fontFamily: 'var(--font-display)' }}
                                  >
                                    {multiCollaterals[0].symbol}
                                  </span>
                                </div>
                              </Tooltip>
                            </td>
                          )
                        }
                        const collateralTooltip = (
                          <div className="space-y-1 text-[11px] min-w-[190px]">
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>Market ID</span>
                              <span className="font-mono text-white">
                                {market.marketId.slice(0, 8)}…{market.marketId.slice(-4)}
                              </span>
                            </div>
                            {market.oracleAddress && (
                              <div className="flex justify-between gap-4">
                                <span style={{ color: 'var(--fp-4)' }}>Oracle</span>
                                <span className="font-mono text-white">
                                  {market.oracleAddress.slice(0, 6)}…{market.oracleAddress.slice(-4)}
                                </span>
                              </div>
                            )}
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>Decimals</span>
                              <span className="tabular-nums text-white">{market.collateralAsset.decimals}</span>
                            </div>
                            {walletConnected && (
                              <div className="flex justify-between gap-4 pt-1 border-t border-white/[0.08]">
                                <span style={{ color: 'var(--fp-4)' }}>In Wallet</span>
                                <span className="tabular-nums text-white">
                                  {walletCollBal > 0 ? `${walletCollBal.toFixed(4)} ${market.collateralAsset.symbol}` : '0'}
                                </span>
                              </div>
                            )}
                          </div>
                        )

                        return (
                          <td key={col.id} className={cellBase}>
                            <Tooltip portal content={collateralTooltip} position="top" maxWidth={260}>
                              <div className="inline-flex items-center gap-2 min-w-0 max-w-full">
                                <TokenBadge
                                  symbol={market.collateralAsset.symbol}
                                  logoUri={market.collateralAsset.logoUri}
                                  size={24}
                                />
                                <span
                                  className="text-sm font-semibold text-white truncate"
                                  style={{ fontFamily: 'var(--font-display)' }}
                                >
                                  {market.collateralAsset.symbol}
                                </span>
                              </div>
                            </Tooltip>
                          </td>
                        )
                      }

                      if (col.id === 'lltv') {
                        const isAaveNoCol =
                          market.protocol.toUpperCase() === 'AAVE' &&
                          (market.collateralAssets?.length ?? 0) === 0
                        return (
                          <td
                            key={col.id}
                            className={`${cellBase} tabular-nums text-sm font-medium whitespace-nowrap`}
                            style={{
                              fontFamily: 'var(--fonts--space-grotesk)',
                              color: isAaveNoCol ? 'var(--fp-4)' : 'var(--secondary-colors--sky-sync)',
                            }}
                          >
                            {isAaveNoCol ? '—' : formatPct(market.lltv, 2)}
                          </td>
                        )
                      }

                      if (col.id === 'trustedBy') {
                        if (trustedBy.length === 0) {
                          return (
                            <td key={col.id} className={cellBase}>
                              <span className="text-xs" style={{ color: 'var(--fp-4)' }}>—</span>
                            </td>
                          )
                        }
                        const visibleCurators = trustedBy.slice(0, 2)
                        const extraCount = trustedBy.length - visibleCurators.length
                        const trustTooltip = (
                          <div className="w-[230px] space-y-1.5 text-[11px]">
                            <div className="text-[10px] uppercase tracking-wider pb-1 border-b border-white/[0.08]" style={{ color: 'var(--fp-4)', fontFamily: 'var(--fonts--space-mono)' }}>
                              Trusted by {trustedBy.length} {trustedBy.length === 1 ? 'curator' : 'curators'}
                            </div>
                            {trustedBy.map((c) => (
                              <div key={c.name} className="flex items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 min-w-0">
                                  {c.imageUrl ? (
                                    <img src={c.imageUrl} alt={c.name} className="w-4 h-4 rounded-full object-cover shrink-0 bg-[#141727]" />
                                  ) : (
                                    <span
                                      className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[8px] font-semibold shrink-0"
                                      style={{ background: 'rgba(172, 198, 233, 0.14)', color: 'var(--secondary-colors--sky-sync)' }}
                                    >
                                      {(c.name[0] || '?').toUpperCase()}
                                    </span>
                                  )}
                                  <span className="text-white truncate">{c.name}</span>
                                  {c.verified && <BadgeCheck size={11} className="shrink-0" style={{ color: 'var(--purple-1)' }} />}
                                </span>
                                <span className="tabular-nums shrink-0" style={{ color: 'var(--fp-3)' }}>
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
                            <Tooltip portal content={trustTooltip} position="top" maxWidth={260}>
                              <div className="inline-flex items-center -space-x-1.5">
                                {visibleCurators.map((c) =>
                                  c.imageUrl ? (
                                    <img
                                      key={c.name}
                                      src={c.imageUrl}
                                      alt={c.name}
                                      className="w-6 h-6 rounded-full object-cover bg-[#141727] ring-2 ring-[#0f1324]"
                                    />
                                  ) : (
                                    <span
                                      key={c.name}
                                      className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[9px] font-semibold ring-2 ring-[#0f1324]"
                                      style={{
                                        fontFamily: 'var(--fonts--space-mono)',
                                        background: 'rgba(172, 198, 233, 0.14)',
                                        color: 'var(--secondary-colors--sky-sync)',
                                      }}
                                    >
                                      {(c.name[0] || '?').toUpperCase()}
                                    </span>
                                  )
                                )}
                                {extraCount > 0 && (
                                  <span
                                    className="inline-flex items-center justify-center px-1.5 h-6 rounded-full text-[10px] font-semibold ring-2 ring-[#0f1324]"
                                    style={{
                                      fontFamily: 'var(--fonts--space-mono)',
                                      background: 'rgba(255, 255, 255, 0.08)',
                                      color: 'var(--fp-2)',
                                    }}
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
                              <span style={{ color: 'var(--fp-4)' }}>Instant</span>
                              <span className="tabular-nums text-white">{formatPct(market.borrowApy)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>6h Avg</span>
                              <span className="tabular-nums text-white">{formatPct(market.borrowRate6h)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>24h Avg</span>
                              <span className="tabular-nums text-white">{formatPct(market.borrowRate24h)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>7d Avg</span>
                              <span className="tabular-nums text-white">{formatPct(market.borrowRate7d)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>30d Avg</span>
                              <span className="tabular-nums text-white">{formatPct(market.borrowRate30d)}</span>
                            </div>
                          </div>
                        )
                        return (
                          <td
                            key={col.id}
                            className={`${cellBase} tabular-nums text-sm font-semibold whitespace-nowrap`}
                            style={{
                              fontFamily: 'var(--fonts--space-grotesk)',
                              color: market.borrowRate6h == null ? 'var(--fp-4)' : '#ffffff',
                            }}
                          >
                            <Tooltip portal content={rateTooltip} position="top" align="start" maxWidth={230}>
                              <span>{formatPct(market.borrowRate6h)}</span>
                            </Tooltip>
                          </td>
                        )
                      }

                      if (col.id === 'lendRate6h') {
                        const lendTooltip = (
                          <div className="space-y-1 text-[11px] min-w-[170px]">
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>6h Avg</span>
                              <span className="tabular-nums text-white">{formatPct(market.lendRate6h)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>24h Avg</span>
                              <span className="tabular-nums text-white">{formatPct(market.lendRate24h)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>7d Avg</span>
                              <span className="tabular-nums text-white">{formatPct(market.lendRate7d)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>30d Avg</span>
                              <span className="tabular-nums text-white">{formatPct(market.lendRate30d)}</span>
                            </div>
                          </div>
                        )
                        return (
                          <td
                            key={col.id}
                            className={`${cellBase} tabular-nums text-sm font-semibold whitespace-nowrap`}
                            style={{
                              fontFamily: 'var(--fonts--space-grotesk)',
                              color: market.lendRate6h == null ? 'var(--fp-4)' : 'var(--earned-green)',
                            }}
                          >
                            <Tooltip portal content={lendTooltip} position="top" align="start" maxWidth={220}>
                              <span>{formatPct(market.lendRate6h)}</span>
                            </Tooltip>
                          </td>
                        )
                      }

                      if (col.id === 'utilization') {
                        return (
                          <td
                            key={col.id}
                            className={`${cellBase} tabular-nums text-sm text-white/90 whitespace-nowrap`}
                            style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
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
                        return (
                          <td key={col.id} className={cellBase}>
                            <AmountWithUsdCell
                              amount={market.totalCollateralAmount}
                              symbol={market.collateralAsset.symbol}
                              usd={totalCollateralUsd}
                            />
                          </td>
                        )
                      }

                      if (col.id === 'instantRate') {
                        return (
                          <td
                            key={col.id}
                            className={`${cellBase} tabular-nums text-sm text-white/90 whitespace-nowrap`}
                            style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                          >
                            {formatPct(market.borrowApy)}
                          </td>
                        )
                      }

                      return (
                        <td
                          key={col.id}
                          className={`${cellBase} tabular-nums text-sm whitespace-nowrap`}
                          style={{
                            fontFamily: 'var(--fonts--space-grotesk)',
                            color: market.borrowRate7d == null ? 'var(--fp-4)' : 'var(--fp-2)',
                          }}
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

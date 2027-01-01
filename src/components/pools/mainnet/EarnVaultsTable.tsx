import { BalanceNotice, CatalogNotice, type CatalogNoticeProps } from './CatalogNotice'
import { FilterPanel } from './FilterPanel'
// src/components/pools/mainnet/EarnVaultsTable.tsx
// Interactive Morpho-style Vaults table styled with USDC Liquid Meridian design tokens.

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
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
import CircleIcon from '../../../assets/swap-routers/circle.svg'
import aaveIcon from '../../../assets/protocols/aave.svg'
import vedaIcon from '../../../assets/protocols/veda.svg'
import { getTokenIcon } from '../../../config/tokenIcons'
import type { EarnVault, EarnVaultPosition } from '../../../services/earnService'
import type { TokenPriceMap } from '../../../services/tokenPriceService'
import { Tooltip } from '../../common/Tooltip'
import { ProtocolIcon } from './ProtocolIcon'
import {
  DEFAULT_COLUMN_ORDER,
  DEFAULT_VISIBLE_COLUMNS,
  EARN_TABLE_COLUMNS,
  EMPTY_EARN_FILTERS,
  countActiveAdvancedFilters,
  countActiveEarnFilters,
  filterAndSortEarnVaults,
  formatApyPct,
  formatAssetAmount,
  formatCompactUsdBadge,
  formatCreationDate,
  formatProtocolLabel,
  formatRatePct,
  formatTrimmedPct,
  formatUsdValue,
  loadEarnColumnOrder,
  loadEarnVisibleColumns,
  resolveUsdValue,
  saveEarnColumnOrder,
  saveEarnVisibleColumns,
  type EarnSortDirection,
  type EarnSortField,
  type EarnTableColumnId,
  type EarnTableFilters,
} from './earnTableConfig'

type OpenPopover = 'protocol' | 'asset' | 'curator' | 'advanced' | 'columns' | null

export interface EarnVaultsTableProps extends CatalogNoticeProps {
  vaults: readonly EarnVault[]
  positions: Record<string, EarnVaultPosition>
  walletConnected: boolean
  walletAssetBalances: Record<string, number>
  tokenPrices?: TokenPriceMap | null
  isLoading: boolean
  onSelectVault: (vault: EarnVault) => void
}

export function resolveEarnAssetIcon(asset: string, logoUri?: string | null): string {
  if (logoUri) return logoUri
  const upper = asset.trim().toUpperCase()
  if (upper === 'EURC') return EurcIcon
  if (upper === 'USDC') return UsdcIcon
  return getTokenIcon(asset) ?? UsdcIcon
}

export const EXPOSURE_RING_COLORS = [
  'var(--v2-mainnet)',
  'var(--v2-accent)',
  'var(--v2-accent-mid)',
  'var(--v2-testnet)',
]

export function MiniDonutRing({ pct, color }: { pct: number; color: string }) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(pct) ? pct : 0))
  const r = 6.5
  const c = 2 * Math.PI * r
  const dash = clamped * c
  return (
    <svg width={18} height={18} viewBox="0 0 18 18" className="shrink-0 -rotate-90" aria-hidden="true">
      <circle cx={9} cy={9} r={r} fill="none" stroke="rgba(11, 83, 191, 0.14)" strokeWidth={3.5} />
      {clamped > 0 && (
        <circle
          cx={9}
          cy={9}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={3.5}
          strokeDasharray={`${dash} ${c}`}
        />
      )}
    </svg>
  )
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

export default function EarnVaultsTable({
  vaults,
  positions,
  walletConnected,
  walletAssetBalances,
  walletStatus, catalogError, onRefresh, onRetryBalances,
  tokenPrices,
  isLoading,
  onSelectVault,
}: EarnVaultsTableProps) {
  const [filters, setFilters] = useState<EarnTableFilters>(EMPTY_EARN_FILTERS)
  const [sortField, setSortField] = useState<EarnSortField>('deposits')
  const [sortDirection, setSortDirection] = useState<EarnSortDirection>('desc')
  const [visibleColumns, setVisibleColumns] = useState<Record<EarnTableColumnId, boolean>>(
    () => loadEarnVisibleColumns()
  )
  const [columnOrder, setColumnOrder] = useState<EarnTableColumnId[]>(() => loadEarnColumnOrder())
  const [columnSearch, setColumnSearch] = useState('')
  const [draggedColumnId, setDraggedColumnId] = useState<EarnTableColumnId | null>(null)
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null)
  const [assetSearch, setAssetSearch] = useState('')
  const [curatorSearch, setCuratorSearch] = useState('')
  const [collateralSearch, setCollateralSearch] = useState('')
  const [advancedSubSection, setAdvancedSubSection] = useState<'exposure' | 'exclusion' | null>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)

  // Reset In Wallet toggle if wallet disconnects.
  useEffect(() => {
    if (!walletConnected && filters.inWalletOnly) {
      setFilters((prev) => ({ ...prev, inWalletOnly: false }))
    }
  }, [walletConnected, filters.inWalletOnly])

  const facets = useMemo(() => {
    const protocolSet = new Set<string>()
    const assetSet = new Set<string>()
    const curatorSet = new Set<string>()
    const collateralSet = new Set<string>()
    const assetLogoBySymbol = new Map<string, string | null>()

    for (const v of vaults) {
      protocolSet.add(v.protocol.toUpperCase())
      const assetKey = v.asset.toUpperCase()
      assetSet.add(assetKey)
      if (!assetLogoBySymbol.get(assetKey) && v.assetLogoUri) {
        assetLogoBySymbol.set(assetKey, v.assetLogoUri)
      }
      if (v.curatorName) curatorSet.add(v.curatorName)
      for (const c of v.collateral) {
        if (c.asset && c.asset.toLowerCase() !== 'idle') {
          collateralSet.add(c.asset)
        }
      }
    }

    return {
      protocols: [...protocolSet].sort(),
      assets: [...assetSet].sort(),
      curators: [...curatorSet].sort((a, b) => a.localeCompare(b)),
      collaterals: [...collateralSet].sort((a, b) => a.localeCompare(b)),
      assetLogoBySymbol,
    }
  }, [vaults])

  const collateralMeta = useMemo(() => {
    const map = new Map<string, { count: number; logoUri: string | null }>()
    for (const v of vaults) {
      const seen = new Set<string>()
      for (const c of v.collateral) {
        if (!c.asset || c.asset.toLowerCase() === 'idle') continue
        const existing = map.get(c.asset) ?? { count: 0, logoUri: null }
        if (!existing.logoUri && c.logoUri) existing.logoUri = c.logoUri
        if (!seen.has(c.asset)) {
          existing.count += 1
          seen.add(c.asset)
        }
        map.set(c.asset, existing)
      }
    }
    return map
  }, [vaults])

  const curatorSummaryByName = useMemo(() => {
    const map = new Map<
      string,
      { totalUsd: number; pricedCount: number; hasUnpriced: boolean; vaults: Array<{ vault: EarnVault; usd: number | null }> }
    >()
    for (const v of vaults) {
      const key = v.curatorName
      const usd = resolveUsdValue(v.totalDeposits, v.asset, tokenPrices, v.assetPriceUsd)
      const existing = map.get(key) ?? { totalUsd: 0, pricedCount: 0, hasUnpriced: false, vaults: [] }
      if (usd !== null) {
        existing.totalUsd += usd
        existing.pricedCount += 1
      } else {
        existing.hasUnpriced = true
      }
      existing.vaults.push({ vault: v, usd })
      map.set(key, existing)
    }
    for (const entry of map.values()) {
      entry.vaults.sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1))
    }
    return map
  }, [vaults, tokenPrices])

  const rows = useMemo(
    () =>
      filterAndSortEarnVaults(
        vaults,
        filters,
        { field: sortField, direction: sortDirection },
        walletAssetBalances, tokenPrices
      ),
    [vaults, filters, sortField, sortDirection, walletAssetBalances, tokenPrices]
  )

  const activeFilterCount = countActiveEarnFilters(filters)
  const activeAdvancedCount = countActiveAdvancedFilters(filters)

  const orderedColumns = useMemo(() => {
    const byId = new Map(EARN_TABLE_COLUMNS.map((c) => [c.id, c]))
    return columnOrder.map((id) => byId.get(id)).filter((c): c is (typeof EARN_TABLE_COLUMNS)[number] => Boolean(c))
  }, [columnOrder])

  const activeColumns = useMemo(
    () => orderedColumns.filter((col) => col.locked || visibleColumns[col.id]),
    [orderedColumns, visibleColumns]
  )

  const handleSort = (field: EarnSortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortField(field)
      setSortDirection(field === 'vault' ? 'asc' : 'desc')
    }
  }

  const handleToggleColumn = (id: EarnTableColumnId) => {
    const col = EARN_TABLE_COLUMNS.find((c) => c.id === id)
    if (!col || col.locked) return
    setVisibleColumns((prev) => {
      const next = { ...prev, [id]: !prev[id] }
      saveEarnVisibleColumns(next)
      return next
    })
  }

  const handleReorderColumn = (sourceId: EarnTableColumnId, targetId: EarnTableColumnId) => {
    if (sourceId === targetId) return
    setColumnOrder((prev) => {
      const next = [...prev]
      const fromIdx = next.indexOf(sourceId)
      const toIdx = next.indexOf(targetId)
      if (fromIdx === -1 || toIdx === -1) return prev
      const [moved] = next.splice(fromIdx, 1)
      next.splice(toIdx, 0, moved)
      saveEarnColumnOrder(next)
      return next
    })
  }

  const sortableColumns = EARN_TABLE_COLUMNS.filter((c) => c.sortField)

  return (
      <div
        data-testid="earn-vaults-table"
        className="meridian-glass w-full rounded-2xl overflow-hidden"
      >
        {/* ── Table Toolbar (Filters | In Wallet | Search | Column Settings) ── */}
        <div
          ref={toolbarRef}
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
                <span>
                  Protocol{filters.protocols.length > 0 ? ` (${filters.protocols.length})` : ''}
                </span>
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

            {/* Asset multi-select */}
            <div className="relative">
              <button
                type="button"
                data-testid="filter-trigger-asset"
                aria-haspopup="dialog"
                aria-expanded={openPopover === 'asset'}
                onClick={() => setOpenPopover((p) => (p === 'asset' ? null : 'asset'))}
                className="v2-focus-ring inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-[background-color,border-color,color] duration-150 cursor-pointer hover:border-[var(--v2-border-strong)]"
                style={FILTER_PILL_STYLE(filters.assets.length > 0)}
              >
                <Filter size={12} className="text-[var(--v2-ink-muted)]" />
                <span>Asset{filters.assets.length > 0 ? ` (${filters.assets.length})` : ''}</span>
                <ChevronDown size={12} className={openPopover === 'asset' ? 'rotate-180 transition-transform' : 'transition-transform'} />
              </button>

              {openPopover === 'asset' && (() => {
                const q = assetSearch.trim().toLowerCase()
                const countByAsset = new Map<string, number>()
                for (const v of vaults) {
                  const key = v.asset.toUpperCase()
                  countByAsset.set(key, (countByAsset.get(key) ?? 0) + 1)
                }
                const visibleAssets = q
                  ? facets.assets.filter((asset) => asset.toLowerCase().includes(q))
                  : facets.assets
                const selectedVaultCount =
                  filters.assets.length > 0
                    ? vaults.filter((v) => filters.assets.includes(v.asset.toUpperCase())).length
                    : vaults.length

                return (
                  <FilterPanel anchor={toolbarRef} label="Filter by asset" width={320} close={() => setOpenPopover(null)}>
                    {/* Search header */}
                    <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[var(--v2-border)]">
                      <Search size={14} className="shrink-0 text-[var(--v2-ink-muted)]" />
                      <input
                        type="text"
                        value={assetSearch}
                        onChange={(e) => setAssetSearch(e.target.value)}
                        aria-label="Search for asset"
                        placeholder="Search for asset"
                        className="w-full bg-transparent text-sm text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-focus-ring rounded-sm"
                      />
                      {assetSearch && (
                        <button
                          type="button"
                          aria-label="Clear asset search"
                          onClick={() => setAssetSearch('')}
                          className="text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer rounded-sm"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>

                    {/* Asset rows */}
                    <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                      {visibleAssets.length === 0 ? (
                        <div className="px-3 py-3 text-xs text-center text-[var(--v2-ink-muted)]">
                          No assets found
                        </div>
                      ) : (
                        visibleAssets.map((asset) => {
                          const checked = filters.assets.includes(asset)
                          const icon =
                            facets.assetLogoBySymbol.get(asset) ??
                            (asset === 'EURC' ? EurcIcon : asset === 'USDC' ? UsdcIcon : getTokenIcon(asset))
                          const count = countByAsset.get(asset.toUpperCase()) ?? 0
                          return (
                            <button
                              key={asset}
                              type="button"
                              role="checkbox"
                              aria-checked={checked}
                              onClick={() =>
                                setFilters((prev) => ({
                                  ...prev,
                                  assets: toggleStringItem(prev.assets, asset),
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
                                <span className="relative inline-flex shrink-0">
                                  {icon ? (
                                    <img
                                      src={icon}
                                      alt={asset}
                                      className="w-5 h-5 rounded-full bg-[var(--v2-surface-subtle)] object-contain"
                                    />
                                  ) : (
                                    <span
                                      className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[8px] font-semibold bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]"
                                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                                    >
                                      {asset.slice(0, 2)}
                                    </span>
                                  )}
                                  <img
                                    src={ArcIcon}
                                    alt="Arc"
                                    className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[var(--v2-surface-solid)] ring-1 ring-[var(--v2-surface-solid)] object-contain"
                                  />
                                </span>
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

                    {/* Footer: count + Clear */}
                    <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-[var(--v2-border)] text-xs">
                      <span className="v2-tabular text-[var(--v2-ink-muted)]">
                        {selectedVaultCount} {selectedVaultCount === 1 ? 'vault' : 'vaults'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setAssetSearch('')
                          setFilters((prev) => ({ ...prev, assets: [] }))
                        }}
                        disabled={filters.assets.length === 0 && !assetSearch}
                        className="font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        Clear
                      </button>
                    </div>
                  </FilterPanel>
                )
              })()}
            </div>

            {/* Curator multi-select */}
            <div className="relative">
              <button
                type="button"
                data-testid="filter-trigger-curator"
                aria-haspopup="dialog"
                aria-expanded={openPopover === 'curator'}
                onClick={() => setOpenPopover((p) => (p === 'curator' ? null : 'curator'))}
                className="v2-focus-ring inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-[background-color,border-color,color] duration-150 cursor-pointer hover:border-[var(--v2-border-strong)]"
                style={FILTER_PILL_STYLE(filters.curators.length > 0)}
              >
                <Filter size={12} className="text-[var(--v2-ink-muted)]" />
                <span>Curator{filters.curators.length > 0 ? ` (${filters.curators.length})` : ''}</span>
                <ChevronDown size={12} className={openPopover === 'curator' ? 'rotate-180 transition-transform' : 'transition-transform'} />
              </button>

              {openPopover === 'curator' && (() => {
                const q = curatorSearch.trim().toLowerCase()
                const visibleCurators = q
                  ? facets.curators.filter((name) => name.toLowerCase().includes(q))
                  : facets.curators
                const selectedVaultCount =
                  filters.curators.length > 0
                    ? vaults.filter((v) => filters.curators.includes(v.curatorName)).length
                    : vaults.length

                return (
                  <FilterPanel anchor={toolbarRef} label="Filter by curator" width={320} close={() => setOpenPopover(null)}>
                    {/* Search header */}
                    <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[var(--v2-border)]">
                      <Search size={14} className="shrink-0 text-[var(--v2-ink-muted)]" />
                      <input
                        type="text"
                        value={curatorSearch}
                        onChange={(e) => setCuratorSearch(e.target.value)}
                        aria-label="Search for curator"
                        placeholder="Search for curator"
                        className="w-full bg-transparent text-sm text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-focus-ring rounded-sm"
                      />
                      {curatorSearch && (
                        <button
                          type="button"
                          aria-label="Clear curator search"
                          onClick={() => setCuratorSearch('')}
                          className="text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer rounded-sm"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>

                    {/* Curator rows */}
                    <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                      {visibleCurators.length === 0 ? (
                        <div className="px-3 py-3 text-xs text-center text-[var(--v2-ink-muted)]">
                          No curators found
                        </div>
                      ) : (
                        visibleCurators.map((curator) => {
                          const checked = filters.curators.includes(curator)
                          const summary = curatorSummaryByName.get(curator)
                          const image =
                            summary?.vaults.find((x) => x.vault.curatorImage)?.vault.curatorImage ??
                            (curator === 'Aave DAO' ? aaveIcon : curator === 'Veda Curator' ? vedaIcon : null)
                          const count = summary?.vaults.length ?? 0
                          const initial = (curator.trim()[0] || '?').toUpperCase()

                          return (
                            <button
                              key={curator}
                              type="button"
                              role="checkbox"
                              aria-checked={checked}
                              onClick={() =>
                                setFilters((prev) => ({
                                  ...prev,
                                  curators: toggleStringItem(prev.curators, curator),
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
                                {image ? (
                                  <img
                                    src={image}
                                    alt={curator}
                                    className="w-5 h-5 rounded-full shrink-0 object-contain p-0.5 bg-[var(--v2-surface-subtle)] ring-1 ring-[var(--v2-border)]"
                                  />
                                ) : (
                                  <span
                                    className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[9px] font-semibold shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]"
                                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                                    aria-hidden="true"
                                  >
                                    {initial}
                                  </span>
                                )}
                                <span className="truncate font-medium">{curator}</span>
                              </span>
                              <span className="text-xs v2-tabular shrink-0 text-[var(--v2-ink-muted)]">
                                {count}
                              </span>
                            </button>
                          )
                        })
                      )}
                    </div>

                    {/* Footer: count + Clear */}
                    <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-[var(--v2-border)] text-xs">
                      <span className="v2-tabular text-[var(--v2-ink-muted)]">
                        {selectedVaultCount} {selectedVaultCount === 1 ? 'vault' : 'vaults'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCuratorSearch('')
                          setFilters((prev) => ({ ...prev, curators: [] }))
                        }}
                        disabled={filters.curators.length === 0 && !curatorSearch}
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
                <FilterPanel anchor={toolbarRef} label="Advanced vault filters" width={316} close={() => setOpenPopover(null)}>
                  <div className="p-4 space-y-3">
                    {/* Toggle: Circle Sentinel Guarded only */}
                    <div className="flex items-center justify-between gap-3">
                      <Tooltip
                        surface="light"
                        portal
                        position="top"
                        align="start"
                        maxWidth={260}
                        content={
                          <div className="space-y-1 text-[11px]">
                            <div className="font-semibold text-[var(--v2-ink)]">Guarded only</div>
                            <div className="text-[var(--v2-ink-muted)]">
                              All vaults are shown by default. Turn this on to show only Circle Sentinel guarded vaults.
                            </div>
                          </div>
                        }
                      >
                        <span className="text-[13px] font-medium text-[var(--v2-ink)] border-b border-dotted border-[var(--v2-control-border)] pb-px cursor-help">
                          Guarded only
                        </span>
                      </Tooltip>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={filters.guardedOnly}
                        aria-label="Show Circle Sentinel guarded vaults only"
                        onClick={() => setFilters((prev) => ({ ...prev, guardedOnly: !prev.guardedOnly }))}
                        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer"
                        style={{
                          background: filters.guardedOnly ? 'var(--v2-accent)' : 'rgba(100, 125, 155, 0.35)',
                          border: filters.guardedOnly ? '1px solid var(--v2-accent)' : '1px solid rgba(11, 83, 191, 0.16)',
                        }}
                      >
                        <span
                          className="block w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform duration-200"
                          style={{ transform: filters.guardedOnly ? 'translateX(16px)' : 'translateX(0)' }}
                        />
                      </button>
                    </div>

                    {/* Collateral exposure selector */}
                    <div className="flex items-center justify-between gap-2">
                      <Tooltip
                        surface="light"
                        portal
                        position="top"
                        align="start"
                        maxWidth={240}
                        content="Include only vaults that allocate to at least one selected collateral asset."
                      >
                        <span className="text-[13px] font-medium text-[var(--v2-ink)] border-b border-dotted border-[var(--v2-control-border)] pb-px cursor-help">
                          Collateral exposure
                        </span>
                      </Tooltip>
                      <button
                        type="button"
                        onClick={() => {
                          setCollateralSearch('')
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

                    {/* Collateral exclusion selector */}
                    <div className="flex items-center justify-between gap-2">
                      <Tooltip
                        surface="light"
                        portal
                        position="top"
                        align="start"
                        maxWidth={240}
                        content="Hide any vault that has exposure to any of the selected collateral assets."
                      >
                        <span className="text-[13px] font-medium text-[var(--v2-ink)] border-b border-dotted border-[var(--v2-control-border)] pb-px cursor-help">
                          Collateral exclusion
                        </span>
                      </Tooltip>
                      <button
                        type="button"
                        onClick={() => {
                          setCollateralSearch('')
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

                    {/* Deposits Min / Max */}
                    <div className="space-y-1.5">
                      <span className="text-xs font-medium text-[var(--v2-ink)] block">Deposits</span>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="relative">
                          <input
                            type="number"
                            min={0}
                            inputMode="decimal"
                            aria-label="Minimum Deposits in USD"
                            value={filters.minDeposits}
                            onChange={(e) => setFilters((prev) => ({ ...prev, minDeposits: e.target.value }))}
                            placeholder="Min"
                            className="w-full pl-2.5 pr-6 py-1.5 rounded-lg text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-tabular bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus:border-[var(--v2-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--v2-accent)]/15"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[var(--v2-ink-subtle)]">$</span>
                        </div>
                        <div className="relative">
                          <input
                            type="number"
                            min={0}
                            inputMode="decimal"
                            aria-label="Maximum Deposits in USD"
                            value={filters.maxDeposits}
                            onChange={(e) => setFilters((prev) => ({ ...prev, maxDeposits: e.target.value }))}
                            placeholder="Max"
                            className="w-full pl-2.5 pr-6 py-1.5 rounded-lg text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-tabular bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus:border-[var(--v2-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--v2-accent)]/15"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[var(--v2-ink-subtle)]">$</span>
                        </div>
                      </div>
                    </div>

                    {/* Liquidity Min / Max */}
                    <div className="space-y-1.5">
                      <span className="text-xs font-medium text-[var(--v2-ink)] block">Liquidity</span>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="relative">
                          <input
                            type="number"
                            min={0}
                            inputMode="decimal"
                            aria-label="Minimum Liquidity in USD"
                            value={filters.minLiquidity}
                            onChange={(e) => setFilters((prev) => ({ ...prev, minLiquidity: e.target.value }))}
                            placeholder="Min"
                            className="w-full pl-2.5 pr-6 py-1.5 rounded-lg text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-tabular bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus:border-[var(--v2-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--v2-accent)]/15"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[var(--v2-ink-subtle)]">$</span>
                        </div>
                        <div className="relative">
                          <input
                            type="number"
                            min={0}
                            inputMode="decimal"
                            aria-label="Maximum Liquidity in USD"
                            value={filters.maxLiquidity}
                            onChange={(e) => setFilters((prev) => ({ ...prev, maxLiquidity: e.target.value }))}
                            placeholder="Max"
                            className="w-full pl-2.5 pr-6 py-1.5 rounded-lg text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-tabular bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus:border-[var(--v2-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--v2-accent)]/15"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[var(--v2-ink-subtle)]">$</span>
                        </div>
                      </div>
                    </div>

                    {/* Instant APY Min / Max */}
                    <div className="space-y-1.5">
                      <Tooltip
                        surface="light"
                        portal
                        position="top"
                        align="start"
                        maxWidth={240}
                        content="Filters by live current APY (shown in the APY tooltip and vault modal)."
                      >
                        <span className="inline-block text-xs font-medium text-[var(--v2-ink)] border-b border-dotted border-[var(--v2-control-border)] pb-px cursor-help">
                          Instant APY
                        </span>
                      </Tooltip>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="relative">
                          <input
                            type="number"
                            inputMode="decimal"
                            aria-label="Minimum Instant APY in percent"
                            value={filters.minApy}
                            onChange={(e) => setFilters((prev) => ({ ...prev, minApy: e.target.value }))}
                            placeholder="Min"
                            className="w-full pl-2.5 pr-6 py-1.5 rounded-lg text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-tabular bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus:border-[var(--v2-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--v2-accent)]/15"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[var(--v2-ink-subtle)]">%</span>
                        </div>
                        <div className="relative">
                          <input
                            type="number"
                            inputMode="decimal"
                            aria-label="Maximum Instant APY in percent"
                            value={filters.maxApy}
                            onChange={(e) => setFilters((prev) => ({ ...prev, maxApy: e.target.value }))}
                            placeholder="Max"
                            className="w-full pl-2.5 pr-6 py-1.5 rounded-lg text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-tabular bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus:border-[var(--v2-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--v2-accent)]/15"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[var(--v2-ink-subtle)]">%</span>
                        </div>
                      </div>
                    </div>

                    {/* Footer Reset */}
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
                            guardedOnly: false,
                            minDeposits: '',
                            maxDeposits: '',
                            minLiquidity: '',
                            maxLiquidity: '',
                            minApy: '',
                            maxApy: '',
                          }))
                        }}
                        className="px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)]"
                        style={{ color: activeAdvancedCount > 0 ? 'var(--v2-ink)' : 'var(--v2-ink-muted)' }}
                      >
                        Reset
                      </button>
                    </div>

                    {/* Side-by-side collateral picker panel */}
                    {advancedSubSection !== null && (() => {
                      const isExclusion = advancedSubSection === 'exclusion'
                      const selectedList = isExclusion ? filters.excludedCollaterals : filters.collaterals
                      const q = collateralSearch.trim().toLowerCase()
                      const visibleCollaterals = q
                        ? facets.collaterals.filter((sym) => sym.toLowerCase().includes(q))
                        : facets.collaterals

                      return (
                        <div
                          role="group"
                          aria-label={isExclusion ? 'Select collateral to exclude' : 'Select collateral exposure'}
                          className="rounded-xl overflow-hidden border border-[var(--v2-border)]"
                        >
                          {/* Search + Clear header */}
                          <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[var(--v2-border)]">
                            <Search size={14} className="shrink-0 text-[var(--v2-ink-muted)]" />
                            <input
                              type="text"
                              value={collateralSearch}
                              onChange={(e) => setCollateralSearch(e.target.value)}
                              aria-label="Search assets"
                              placeholder="Search assets..."
                              className="w-full min-w-0 bg-transparent text-sm text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-focus-ring rounded-sm"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                setCollateralSearch('')
                                setFilters((prev) =>
                                  isExclusion ? { ...prev, excludedCollaterals: [] } : { ...prev, collaterals: [] }
                                )
                              }}
                              disabled={selectedList.length === 0 && !collateralSearch}
                              className="text-xs font-medium shrink-0 text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              Clear
                            </button>
                          </div>

                          {/* Collateral rows */}
                          <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                            {visibleCollaterals.length === 0 ? (
                              <div className="px-3 py-3 text-xs text-center text-[var(--v2-ink-muted)]">
                                No collateral assets found
                              </div>
                            ) : (
                              visibleCollaterals.map((sym) => {
                                const checked = selectedList.includes(sym)
                                const meta = collateralMeta.get(sym)
                                const icon = meta?.logoUri ?? getTokenIcon(sym)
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
                                      <span className="relative inline-flex shrink-0">
                                        {icon ? (
                                          <img
                                            src={icon}
                                            alt={sym}
                                            className="w-5 h-5 rounded-full bg-[var(--v2-surface-subtle)] object-contain"
                                          />
                                        ) : (
                                          <span
                                            className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[8px] font-semibold bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]"
                                            style={{ fontFamily: 'var(--v2-font-mono)' }}
                                          >
                                            {sym.slice(0, 2).toUpperCase()}
                                          </span>
                                        )}
                                        <img
                                          src={ArcIcon}
                                          alt="Arc"
                                          className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[var(--v2-surface-solid)] ring-1 ring-[var(--v2-surface-solid)] object-contain"
                                        />
                                      </span>
                                      <span className="truncate font-medium">{sym}</span>
                                    </span>
                                    <span className="text-xs v2-tabular shrink-0 text-[var(--v2-ink-muted)]">
                                      {meta?.count ?? 0}
                                    </span>
                                  </button>
                                )
                              })
                            )}
                          </div>
                        </div>
                      )
                    })()}
                    </div>
                </FilterPanel>
              )}
            </div>

            {/* In Wallet switch */}
            <div
              className="inline-flex items-center gap-2 pl-2 pr-1 py-1 rounded-full"
              title={
                walletConnected
                  ? 'Show only vaults whose deposit asset is currently in your Arc wallet'
                  : 'Connect a wallet to filter by assets in your wallet'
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
                aria-label="Filter vaults by assets in wallet"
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
                onClick={() => setFilters(EMPTY_EARN_FILTERS)}
                className="v2-focus-ring inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold text-[var(--v2-accent-hover)] hover:bg-[var(--v2-accent-soft)] cursor-pointer transition-colors"
              >
                <RotateCcw size={11} />
                <span>Clear ({activeFilterCount})</span>
              </button>
            )}
          </div>

          {/* Right: Mobile sort + Search + Table properties + Fullscreen */}
          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap justify-end">
            {/* Mobile Sort Control (< lg) */}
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
                aria-label="Sort vaults by"
                value={sortField}
                onChange={(e) => setSortField(e.target.value as EarnSortField)}
                className="px-2.5 py-1.5 rounded-full text-xs text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] v2-focus-ring cursor-pointer"
              >
                {sortableColumns.map((col) => (
                  <option key={col.id} value={col.sortField}>
                    {col.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Search Input */}
            <div className="relative flex-1 sm:w-56 sm:flex-none min-w-[160px]">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--v2-ink-muted)]" />
              <input
                type="text"
                data-testid="table-search"
                value={filters.search}
                onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                aria-label="Filter vaults"
                placeholder="Filter vaults"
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

            {/* Table Properties / Column Visibility */}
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
                const isDefaultOrder = columnOrder.every((id, i) => id === DEFAULT_COLUMN_ORDER[i])
                const hasHidden = EARN_TABLE_COLUMNS.some((col) => !col.locked && !visibleColumns[col.id])
                void isDefaultOrder
                void hasHidden

                return (
                  <FilterPanel anchor={toolbarRef} label="Toggle and reorder columns" width={256} close={() => setOpenPopover(null)}>
                    {/* Search header */}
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

                    {/* Draggable column rows */}
                    <div className="p-1.5 space-y-0.5 max-h-100 overflow-y-auto">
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
                                const sourceId = draggedColumnId ?? (e.dataTransfer.getData('text/plain') as EarnTableColumnId)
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
                  </FilterPanel>
                )
              })()}
            </div>
          </div>
        </div>

        {/* ── Scrollable Table Container with Sticky Header ── */}
        {!isLoading && <BalanceNotice walletStatus={walletStatus} onRetryBalances={onRetryBalances} />}
        {isLoading ? (
          <div className="p-4 space-y-3">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="h-14 rounded-xl animate-pulse bg-[var(--v2-surface-subtle)]" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <CatalogNotice noun="vaults" catalogError={catalogError} onRefresh={onRefresh}
            filtered={activeFilterCount > 0 && vaults.length > 0} clear={() => setFilters(EMPTY_EARN_FILTERS)} />
        ) : (
          <div
            data-testid="table-scroll-container"
            className="overflow-auto"
            style={{ minHeight: 453, maxHeight: 590 }}
          >
            <table className="w-full text-left border-collapse min-w-[1040px]">
              <thead className="sticky top-0 z-10 bg-[#F2F7FD] border-b border-[var(--v2-border)]">
                <tr className="text-xs text-[var(--v2-ink-muted)]">
                  {activeColumns.map((col, idx) => {
                    const isFirst = idx === 0
                    const isLast = idx === activeColumns.length - 1
                    const isSorted = col.sortField === sortField
                    const padClass = isFirst ? 'pl-5 pr-3' : isLast ? 'pl-3 pr-5' : col.id === 'exposure' ? 'pl-3 pr-10 min-w-[140px]' : 'px-3'
                    const alignClass = col.align === 'right' ? 'text-right' : 'text-left'

                    return (
                      <th
                        key={col.id}
                        scope="col"
                        aria-sort={
                          col.sortField
                            ? isSorted
                              ? sortDirection === 'asc'
                                ? 'ascending'
                                : 'descending'
                              : 'none'
                            : undefined
                        }
                        className={`group/header py-3.5 ${padClass} ${alignClass} font-semibold whitespace-nowrap select-none`}
                      >
                        {col.sortField ? (
                          <button
                            type="button"
                            aria-label={`Sort by ${col.label}`}
                            onClick={() => handleSort(col.sortField!)}
                            className={`inline-flex items-center gap-1 hover:text-[var(--v2-ink)] transition-colors cursor-pointer rounded-sm v2-focus-ring ${
                              col.align === 'right' ? 'justify-end' : 'justify-start'
                            }`}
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
                {rows.map((vault) => {
                  const rowKey = vault.id ?? vault.vaultAddress
                  const isAave = vault.protocol.toUpperCase() === 'AAVE'
                  const pos = isAave ? undefined : positions[vault.vaultAddress.toLowerCase()]
                  const userDeposited = pos?.assetsNumber ?? 0
                  const assetIcon = resolveEarnAssetIcon(vault.asset, vault.assetLogoUri)
                  const exposureAssets = vault.collateral.filter((c) => c.asset.toLowerCase() !== 'idle')
                  const curatorInitial = (vault.curatorName.trim()[0] || '?').toUpperCase()
                  const depositsUsd = formatCompactUsdBadge(
                    resolveUsdValue(vault.totalDeposits, vault.asset, tokenPrices, vault.assetPriceUsd)
                  )
                  const liquidityUsd = formatCompactUsdBadge(
                    resolveUsdValue(vault.availableLiquidity, vault.asset, tokenPrices, vault.assetPriceUsd)
                  )
                  const apy7dColor =
                    vault.apy7d === null
                      ? 'var(--v2-ink-muted)'
                      : vault.apy7d < 0
                        ? 'var(--v2-danger)'
                        : 'var(--v2-mainnet-text)'
                  const hasWarnings = vault.warnings.length > 0

                  return (
                    <tr
                      key={rowKey}
                      role="button"
                      tabIndex={0}
                      aria-label={
                        isAave
                          ? `Manage ${vault.name} on Aave V4`
                          : `${userDeposited > 0 ? 'Manage' : 'Deposit into'} ${vault.name}`
                      }
                      onClick={() => onSelectVault(vault)}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault()
                          onSelectVault(vault)
                        }
                      }}
                      className="pool-row group border-b border-[var(--v2-border)] last:border-b-0 hover:bg-[var(--v2-surface-subtle)]/65 transition-colors cursor-pointer v2-focus-ring focus-visible:bg-[var(--v2-accent-soft)]/70"
                    >
                      {activeColumns.map((col, idx) => {
                        const isFirst = idx === 0
                        const isLast = idx === activeColumns.length - 1
                        const padClass = isFirst ? 'pl-5 pr-3' : isLast ? 'pl-3 pr-5' : col.id === 'exposure' ? 'pl-3 pr-10 min-w-[140px]' : 'px-3'

                        if (col.id === 'network') {
                          return (
                            <td key={col.id} className={`py-3.5 ${padClass}`}>
                              <span
                                title={vault.chain}
                                className="inline-flex items-center justify-center w-7 h-7 rounded-full overflow-hidden ring-1 ring-[var(--v2-border)]"
                              >
                                <NetworkArc variant="background" size={28} aria-label={vault.chain} />
                              </span>
                            </td>
                          )
                        }

                        if (col.id === 'vault') {
                          return (
                            <td key={col.id} className={`py-3.5 ${padClass}`}>
                              <div className="flex items-center gap-3.5 min-w-0">
                                <div className="relative inline-flex shrink-0">
                                  <ProtocolIcon protocol={vault.protocol} size={24} />
                                  <img
                                    src={assetIcon}
                                    alt={vault.asset}
                                    className="absolute -bottom-1 -right-1 w-[17px] h-[17px] rounded-full bg-[var(--v2-surface-solid)] ring-2 ring-[var(--v2-surface-solid)] object-contain"
                                  />
                                </div>
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-sm font-semibold text-[var(--v2-ink)] truncate max-w-[200px]">
                                    {vault.name}
                                  </span>
                                  {(vault.circleGuarded || vault.circleSentinel) && (
                                    <span title="Circle Sentinel Guarded" className="inline-flex shrink-0">
                                      <img
                                        src={CircleIcon}
                                        alt="Circle Sentinel Guarded"
                                        className="w-3.5 h-3.5 object-contain"
                                      />
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>
                          )
                        }

                        if (col.id === 'deposits') {
                          return (
                            <td key={col.id} className={`py-3.5 ${padClass} v2-tabular`}>
                              <div className="text-sm font-medium text-[var(--v2-ink)] whitespace-nowrap">
                                {formatAssetAmount(vault.totalDeposits, vault.asset)}
                              </div>
                              {depositsUsd && (
                                <span
                                  className="inline-block mt-0.5 px-1.5 py-px rounded-full text-[10px]"
                                  style={USD_BADGE_STYLE}
                                >
                                  {depositsUsd}
                                </span>
                              )}
                            </td>
                          )
                        }

                        if (col.id === 'liquidity') {
                          return (
                            <td key={col.id} className={`py-3.5 ${padClass} v2-tabular`}>
                              <div className="text-sm font-medium text-[var(--v2-ink)] whitespace-nowrap">
                                {formatAssetAmount(vault.availableLiquidity, vault.asset)}
                              </div>
                              {liquidityUsd && (
                                <span
                                  className="inline-block mt-0.5 px-1.5 py-px rounded-full text-[10px]"
                                  style={USD_BADGE_STYLE}
                                >
                                  {liquidityUsd}
                                </span>
                              )}
                            </td>
                          )
                        }

                        if (col.id === 'exposure') {
                          const circleIdle = vault.collateral.find((c) => c.asset.toLowerCase() === 'idle')
                          const idleAmt =
                            vault.idleAssets !== null && vault.idleAssets > 0
                              ? vault.idleAssets
                              : null
                          const idleUsd =
                            idleAmt !== null
                              ? resolveUsdValue(idleAmt, vault.asset, tokenPrices, vault.assetPriceUsd)
                              : circleIdle && circleIdle.supplyUsd > 0
                                ? circleIdle.supplyUsd
                                : null
                          const idlePct =
                            vault.idleAllocationPct !== null
                              ? vault.idleAllocationPct
                              : circleIdle?.allocationPct != null
                                ? circleIdle.allocationPct
                                : null
                          const hasIdle =
                            idleAmt !== null ||
                            (idleUsd !== null && idleUsd > 0) ||
                            (idlePct !== null && idlePct > 0)
                          const hasAnyExposure = hasIdle || exposureAssets.length > 0

                          const exposureTooltip = hasAnyExposure ? (
                            <div className="min-w-[230px] space-y-2 text-[12px]">
                              {hasIdle && (
                                <div className="flex items-center justify-between gap-4">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <img
                                      src={assetIcon}
                                      alt={vault.asset}
                                      className="w-5 h-5 rounded-full bg-[var(--v2-surface-subtle)] shrink-0 object-contain"
                                    />
                                    <span className="font-medium text-[var(--v2-ink)]">{vault.asset}</span>
                                    <span
                                      className="px-1.5 py-px rounded-full text-[10px] font-medium"
                                      style={USD_BADGE_STYLE}
                                    >
                                      Idle
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="v2-tabular font-medium text-[var(--v2-ink)]">
                                      {idleUsd !== null
                                        ? formatUsdValue(idleUsd)
                                        : idleAmt !== null
                                          ? formatAssetAmount(idleAmt, vault.asset)
                                          : '—'}
                                    </span>
                                    {idlePct !== null && (
                                      <span className="inline-flex items-center gap-1.5">
                                        <span className="v2-tabular text-[11px] text-[var(--v2-ink-muted)]">
                                          {formatTrimmedPct(idlePct)}
                                        </span>
                                        <MiniDonutRing pct={idlePct} color="var(--v2-accent-mid)" />
                                      </span>
                                    )}
                                  </div>
                                </div>
                              )}
                              {exposureAssets.map((c, i) => {
                                const icon = c.logoUri ?? getTokenIcon(c.asset)
                                const cUsd =
                                  c.allocatedAmount != null && c.allocatedAmount > 0
                                    ? resolveUsdValue(c.allocatedAmount, vault.asset, tokenPrices, vault.assetPriceUsd)
                                    : c.supplyUsd > 0
                                      ? c.supplyUsd
                                      : null
                                const amountLabel =
                                  cUsd !== null
                                    ? formatUsdValue(cUsd)
                                    : c.allocatedAmount != null && c.allocatedAmount > 0
                                      ? formatAssetAmount(c.allocatedAmount, vault.asset)
                                      : c.lltv > 0
                                        ? `${formatRatePct(c.lltv)} LLTV`
                                        : '—'
                                return (
                                  <div
                                    key={`${vault.vaultAddress}-tt-${c.assetAddress || c.asset}-${c.lltv}-${i}`}
                                    className="flex items-center justify-between gap-4"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      {icon ? (
                                        <img
                                          src={icon}
                                          alt={c.asset}
                                          className="w-5 h-5 rounded-full bg-[var(--v2-surface-subtle)] shrink-0 object-contain"
                                        />
                                      ) : (
                                        <span
                                          className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[8px] font-semibold shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]"
                                          style={{ fontFamily: 'var(--v2-font-mono)' }}
                                        >
                                          {c.asset.slice(0, 2).toUpperCase()}
                                        </span>
                                      )}
                                      <span className="font-medium text-[var(--v2-ink)] truncate">{c.asset}</span>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      <span className="v2-tabular font-medium text-[var(--v2-ink)]">
                                        {amountLabel}
                                      </span>
                                      {c.allocationPct == null ? (
                                        <span className="text-[11px] text-[var(--v2-ink-muted)]">—</span>
                                      ) : (
                                        <span className="inline-flex items-center gap-1.5">
                                          <span className="v2-tabular text-[11px] text-[var(--v2-ink-muted)]">
                                            {formatTrimmedPct(c.allocationPct)}
                                          </span>
                                          <MiniDonutRing
                                            pct={c.allocationPct}
                                            color={EXPOSURE_RING_COLORS[i % EXPOSURE_RING_COLORS.length]}
                                          />
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                )
                              })}
                            </div>
                          ) : null

                          return (
                            <td key={col.id} className={`py-3.5 ${padClass}`}>
                              {!hasAnyExposure ? (
                                vault.protocol.toUpperCase() === 'VEDA' ? (
                                  <Tooltip
                                    surface="light"
                                    portal
                                    content="Veda does not expose live strategy allocations via Circle API."
                                    position="top"
                                    maxWidth={260}
                                  >
                                    <span className="text-xs text-[var(--v2-ink-muted)] cursor-help">—</span>
                                  </Tooltip>
                                ) : (
                                  <span className="text-xs text-[var(--v2-ink-muted)]">—</span>
                                )
                              ) : (
                                <Tooltip surface="light" portal content={exposureTooltip} position="top" maxWidth={300}>
                                  <div className="inline-flex items-center -space-x-1.5">
                                    {(exposureAssets.length > 0 ? exposureAssets.slice(0, 4) : []).map((c, i) => {
                                      const icon = c.logoUri ?? getTokenIcon(c.asset)
                                      const iconKey = `${vault.vaultAddress}-${c.assetAddress || c.asset}-${c.lltv}-${i}`
                                      return icon ? (
                                        <img
                                          key={iconKey}
                                          src={icon}
                                          alt={c.asset}
                                          className="w-6 h-6 rounded-full bg-[var(--v2-surface-solid)] ring-2 ring-[var(--v2-surface-solid)] object-contain"
                                        />
                                      ) : (
                                        <span
                                          key={iconKey}
                                          className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[9px] font-semibold ring-2 ring-[var(--v2-surface-solid)] bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]"
                                          style={{ fontFamily: 'var(--v2-font-mono)' }}
                                        >
                                          {c.asset.slice(0, 2).toUpperCase()}
                                        </span>
                                      )
                                    })}
                                    {exposureAssets.length === 0 && hasIdle && (
                                      <img
                                        src={assetIcon}
                                        alt={`${vault.asset} Idle`}
                                        className="w-6 h-6 rounded-full bg-[var(--v2-surface-solid)] ring-2 ring-[var(--v2-surface-solid)] object-contain"
                                      />
                                    )}
                                    {exposureAssets.length > 4 && (
                                      <span
                                        className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[9px] font-semibold ring-2 ring-[var(--v2-surface-solid)] bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)]"
                                        style={{ fontFamily: 'var(--v2-font-mono)' }}
                                      >
                                        +{exposureAssets.length - 4}
                                      </span>
                                    )}
                                  </div>
                                </Tooltip>
                              )}
                            </td>
                          )
                        }

                        if (col.id === 'curator') {
                          const cSummary = curatorSummaryByName.get(vault.curatorName)
                          const curatorImgSrc =
                            vault.curatorImage ??
                            (isAave && vault.curatorName === 'Aave DAO'
                              ? aaveIcon
                              : vault.protocol.toUpperCase() === 'VEDA' && vault.curatorName === 'Veda Curator'
                                ? vedaIcon
                                : null)
                          const totalLabel =
                            cSummary && cSummary.pricedCount > 0
                              ? `${cSummary.hasUnpriced ? '≥ ' : ''}${formatUsdValue(cSummary.totalUsd)}`
                              : '—'

                          const curatorTooltip = cSummary ? (
                            <div className="w-[260px] space-y-2.5 text-left">
                              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--v2-border)]">
                                <div className="flex items-center gap-2 min-w-0">
                                  {curatorImgSrc ? (
                                    <img
                                      src={curatorImgSrc}
                                      alt={vault.curatorName}
                                      className="w-5 h-5 rounded-full shrink-0 object-contain p-0.5 bg-[var(--v2-surface-subtle)]"
                                    />
                                  ) : (
                                    <span
                                      className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[9px] font-semibold shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]"
                                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                                    >
                                      {curatorInitial}
                                    </span>
                                  )}
                                  <span className="text-xs font-semibold text-[var(--v2-ink)] truncate">
                                    {vault.curatorName}
                                  </span>
                                </div>
                                <span className="text-xs font-semibold text-[var(--v2-ink)] v2-tabular shrink-0">
                                  {totalLabel}
                                </span>
                              </div>

                              <div className="max-h-52 overflow-y-auto space-y-2 pr-0.5">
                                {cSummary.vaults.map(({ vault: cv, usd }) => {
                                  const cvIcon = resolveEarnAssetIcon(cv.asset, cv.assetLogoUri)
                                  const cvAmount =
                                    usd !== null
                                      ? formatUsdValue(usd)
                                      : formatAssetAmount(cv.totalDeposits, cv.asset)
                                  return (
                                    <div
                                      key={cv.id ?? cv.vaultAddress}
                                      className="flex items-center justify-between gap-2.5 text-[11px]"
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <div className="relative inline-flex shrink-0">
                                          <img
                                            src={cvIcon}
                                            alt={cv.asset}
                                            className="w-5 h-5 rounded-full bg-[var(--v2-surface-subtle)] object-contain"
                                          />
                                          <img
                                            src={ArcIcon}
                                            alt="Arc"
                                            className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[var(--v2-surface-solid)] ring-1 ring-[var(--v2-surface-solid)] object-contain"
                                          />
                                        </div>
                                        <span className="text-[var(--v2-ink)] truncate">{cv.name}</span>
                                      </div>
                                      <span className="v2-tabular shrink-0 text-[var(--v2-ink-muted)]">
                                        {cvAmount}
                                      </span>
                                    </div>
                                  )
                                })}
                              </div>
                            </div>
                          ) : null

                          return (
                            <td key={col.id} className={`py-3.5 ${padClass}`}>
                              <Tooltip surface="light" portal content={curatorTooltip} position="top" maxWidth={300}>
                                <div className="inline-flex items-center gap-2 min-w-0">
                                  {curatorImgSrc ? (
                                    <img
                                      src={curatorImgSrc}
                                      alt={vault.curatorName}
                                      className="w-6 h-6 rounded-full shrink-0 object-contain p-0.5 bg-[var(--v2-surface-solid)] ring-1 ring-[var(--v2-border)]"
                                    />
                                  ) : (
                                    <span
                                      className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[10px] font-semibold shrink-0 bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] text-[var(--v2-accent-hover)]"
                                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                                      aria-hidden="true"
                                    >
                                      {curatorInitial}
                                    </span>
                                  )}
                                  <span className="text-xs text-[var(--v2-ink)] truncate max-w-[130px]">
                                    {vault.curatorName}
                                  </span>
                                  {vault.curatorVerified && (
                                    <BadgeCheck
                                      size={13}
                                      className="shrink-0 text-[var(--v2-accent)]"
                                      aria-label="Verified curator"
                                    />
                                  )}
                                </div>
                              </Tooltip>
                            </td>
                          )
                        }

                        if (col.id === 'apy7d') {
                          const apyTooltip = (
                            <div className="space-y-1 text-[11px]">
                              <div className="flex justify-between gap-4">
                                <span className="text-[var(--v2-ink-muted)]">Variable Current</span>
                                <span className="v2-tabular text-[var(--v2-ink)]">{formatApyPct(vault.currentApy)}</span>
                              </div>
                              <div className="flex justify-between gap-4">
                                <span className="text-[var(--v2-ink-muted)]">7d Avg</span>
                                <span className="v2-tabular text-[var(--v2-ink)]">{formatApyPct(vault.apy7d)}</span>
                              </div>
                              <div className="flex justify-between gap-4">
                                <span className="text-[var(--v2-ink-muted)]">30d Avg</span>
                                <span className="v2-tabular text-[var(--v2-ink)]">{formatApyPct(vault.apy30d)}</span>
                              </div>
                              {hasWarnings && (
                                <div className="pt-1 border-t border-[var(--v2-border)] text-[10px] text-[var(--v2-testnet)]">
                                  {vault.warnings[0]}
                                </div>
                              )}
                            </div>
                          )
                          return (
                            <td
                              key={col.id}
                              className={`py-3.5 ${padClass} text-left v2-tabular text-sm font-semibold whitespace-nowrap`}
                              style={{ color: apy7dColor }}
                            >
                              <Tooltip surface="light" portal content={apyTooltip} position="top" align="start" maxWidth={220}>
                                <span className="inline-flex items-center justify-start gap-1">
                                  <span>{formatApyPct(vault.apy7d)}</span>
                                  {hasWarnings && (
                                    <AlertTriangle
                                      size={12}
                                      className="text-[var(--v2-testnet)]"
                                      aria-label="Vault warning"
                                    />
                                  )}
                                </span>
                              </Tooltip>
                            </td>
                          )
                        }

                        if (col.id === 'performanceFee') {
                          const feeCell = formatTrimmedPct(vault.performanceFee)
                          return (
                            <td
                              key={col.id}
                              className={`py-3.5 ${padClass} text-left v2-tabular text-xs text-[var(--v2-ink)] whitespace-nowrap`}
                            >
                              {isAave && vault.performanceFee !== null ? (
                                <Tooltip
                                  surface="light"
                                  portal
                                  content="Aave V4 liquidity fee (protocol share of borrow interest)."
                                  position="top"
                                  maxWidth={220}
                                >
                                  <span>{feeCell}</span>
                                </Tooltip>
                              ) : (
                                feeCell
                              )}
                            </td>
                          )
                        }

                        if (col.id === 'managementFee') {
                          const feeCell = formatTrimmedPct(vault.managementFee)
                          return (
                            <td
                              key={col.id}
                              className={`py-3.5 ${padClass} text-left v2-tabular text-xs text-[var(--v2-ink)] whitespace-nowrap`}
                            >
                              {isAave && vault.managementFee === 0 ? (
                                <Tooltip
                                  surface="light"
                                  portal
                                  content="Aave V4 charges no TVL management fee."
                                  position="top"
                                  maxWidth={220}
                                >
                                  <span>{feeCell}</span>
                                </Tooltip>
                              ) : (
                                feeCell
                              )}
                            </td>
                          )
                        }

                        const dateLabel = formatCreationDate(vault.creationTimestamp)
                        return (
                          <td
                            key={col.id}
                            className="py-3.5 px-3 text-left v2-tabular text-xs text-[var(--v2-ink-muted)] whitespace-nowrap"
                          >
                            {isAave && vault.creationTimestamp ? (
                              <Tooltip
                                surface="light"
                                portal
                                content="First indexed Aave V4 snapshot (approx.)."
                                position="top"
                                maxWidth={220}
                              >
                                <span>{dateLabel}</span>
                              </Tooltip>
                            ) : (
                              dateLabel
                            )}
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

// src/components/pools/mainnet/EarnVaultsTable.tsx
// Interactive Morpho-style Vaults table styled exclusively with Arcis obsidian design tokens.

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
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
  formatCreationDate,
  loadEarnColumnOrder,
  loadEarnVisibleColumns,
  saveEarnColumnOrder,
  saveEarnVisibleColumns,
  type EarnSortDirection,
  type EarnSortField,
  type EarnTableColumnId,
  type EarnTableFilters,
} from './earnTableConfig'

type OpenPopover = 'protocol' | 'asset' | 'curator' | 'advanced' | 'columns' | null

export interface EarnVaultsTableProps {
  vaults: readonly EarnVault[]
  positions: Record<string, EarnVaultPosition>
  walletConnected: boolean
  walletAssetBalances: Record<string, number>
  tokenPrices?: TokenPriceMap | null
  isLoading: boolean
  onSelectVault: (vault: EarnVault) => void
}

function formatCompactAmount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(2)}K`
  return value.toFixed(2)
}

const EXPOSURE_RING_COLORS = [
  'var(--earned-green)',
  'var(--purple-1)',
  'var(--secondary-colors--sky-sync)',
  'var(--secondary-colors--blockstream-gold)',
]

function MiniDonutRing({ pct, color }: { pct: number; color: string }) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(pct) ? pct : 0))
  const r = 6.5
  const c = 2 * Math.PI * r
  const dash = clamped * c
  return (
    <svg width={18} height={18} viewBox="0 0 18 18" className="shrink-0 -rotate-90" aria-hidden="true">
      <circle cx={9} cy={9} r={r} fill="none" stroke="rgba(255, 255, 255, 0.14)" strokeWidth={3.5} />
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

function formatCompactUsdBadge(value: number | null): string | null {
  if (value === null || !Number.isFinite(value) || value <= 0) return null
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `$${(value / 1_000).toFixed(2)}K`
  return `$${value.toFixed(2)}`
}

function resolveUsdValue(
  amount: number,
  asset: string,
  prices?: TokenPriceMap | null,
  unitPriceUsd?: number | null
): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null
  if (typeof unitPriceUsd === 'number' && Number.isFinite(unitPriceUsd) && unitPriceUsd > 0) {
    return amount * unitPriceUsd
  }
  const upper = asset.trim().toUpperCase()
  if (upper === 'USDC') return amount
  const price = prices?.[asset] ?? prices?.[upper] ?? (upper === 'EURC' ? prices?.EUR : undefined)
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return null
  return amount * price
}

function formatApyPct(decimalApy: number | null): string {
  if (decimalApy === null || !Number.isFinite(decimalApy)) return '—'
  return `${(decimalApy * 100).toFixed(2)}%`
}

function formatFeePct(decimalFee: number | null): string {
  if (decimalFee === null || !Number.isFinite(decimalFee)) return '—'
  const pct = decimalFee * 100
  return Number.isInteger(pct) ? `${pct}%` : `${Number(pct.toFixed(2))}%`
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

export default function EarnVaultsTable({
  vaults,
  positions,
  walletConnected,
  walletAssetBalances,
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

  // Close popovers on outside click or Escape.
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
    const assetSet = new Set<string>()
    const curatorSet = new Set<string>()
    const collateralSet = new Set<string>()

    for (const v of vaults) {
      protocolSet.add(v.protocol.toUpperCase())
      assetSet.add(v.asset.toUpperCase())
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
      { totalUsd: number; hasUnpriced: boolean; vaults: Array<{ vault: EarnVault; usd: number | null }> }
    >()
    for (const v of vaults) {
      const key = v.curatorName
      const usd = resolveUsdValue(v.totalDeposits, v.asset, tokenPrices)
      const existing = map.get(key) ?? { totalUsd: 0, hasUnpriced: false, vaults: [] }
      if (usd !== null) {
        existing.totalUsd += usd
      } else {
        existing.hasUnpriced = true
      }
      existing.vaults.push({ vault: v, usd })
      map.set(key, existing)
    }
    for (const entry of map.values()) {
      entry.vaults.sort((a, b) => (b.usd ?? b.vault.totalDeposits) - (a.usd ?? a.vault.totalDeposits))
    }
    return map
  }, [vaults, tokenPrices])

  const rows = useMemo(
    () =>
      filterAndSortEarnVaults(
        vaults,
        filters,
        { field: sortField, direction: sortDirection },
        walletAssetBalances
      ),
    [vaults, filters, sortField, sortDirection, walletAssetBalances]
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
        className="w-full rounded-[28px] overflow-hidden"
        style={{
          background: 'linear-gradient(180deg, rgba(16, 20, 36, 0.96) 0%, rgba(11, 14, 25, 0.99) 100%)',
          backdropFilter: 'blur(24px)',
          WebkitBackdropFilter: 'blur(24px)',
          border: '1px solid rgba(255, 255, 255, 0.08)',
          boxShadow: '0 0 0 1px rgba(255, 255, 255, 0.04), 0 20px 48px -12px rgba(0, 0, 0, 0.65)',
        }}
      >
        {/* ── Table Toolbar (Filters | In Wallet | Search | Column Settings) ── */}
        <div
          ref={toolbarRef}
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
                <span>
                  Protocol{filters.protocols.length > 0 ? ` (${filters.protocols.length})` : ''}
                </span>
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
                            <span>{proto === 'MORPHO' ? 'Morpho' : proto === 'VEDA' ? 'Veda' : proto}</span>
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

            {/* Asset multi-select */}
            <div className="relative">
              <button
                type="button"
                data-testid="filter-trigger-asset"
                aria-haspopup="menu"
                aria-expanded={openPopover === 'asset'}
                onClick={() => setOpenPopover((p) => (p === 'asset' ? null : 'asset'))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer"
                style={FILTER_PILL_STYLE(filters.assets.length > 0)}
              >
                <Filter size={12} style={{ color: 'var(--fp-4)' }} />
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
                  <div
                    role="dialog"
                    aria-label="Filter by asset"
                    className="absolute left-0 top-full mt-2 w-80 rounded-2xl overflow-hidden z-50"
                    style={POPOVER_SURFACE_STYLE}
                  >
                    {/* Search header */}
                    <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-white/[0.08]">
                      <Search size={14} className="shrink-0" style={{ color: 'var(--fp-4)' }} />
                      <input
                        type="text"
                        value={assetSearch}
                        onChange={(e) => setAssetSearch(e.target.value)}
                        placeholder="Search for asset"
                        autoFocus
                        className="w-full bg-transparent text-sm text-white placeholder-[var(--fp-4)] focus:outline-none"
                      />
                      {assetSearch && (
                        <button
                          type="button"
                          aria-label="Clear asset search"
                          onClick={() => setAssetSearch('')}
                          className="hover:text-white cursor-pointer"
                          style={{ color: 'var(--fp-4)' }}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>

                    {/* Asset rows */}
                    <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                      {visibleAssets.length === 0 ? (
                        <div className="px-3 py-3 text-xs text-center" style={{ color: 'var(--fp-4)' }}>
                          No assets found
                        </div>
                      ) : (
                        visibleAssets.map((asset) => {
                          const checked = filters.assets.includes(asset)
                          const icon = asset === 'EURC' ? EurcIcon : asset === 'USDC' ? UsdcIcon : getTokenIcon(asset)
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
                                <span className="relative inline-flex shrink-0">
                                  {icon ? (
                                    <img
                                      src={icon}
                                      alt={asset}
                                      className="w-5 h-5 rounded-full bg-[#141727] object-contain"
                                    />
                                  ) : (
                                    <span
                                      className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[8px] font-semibold"
                                      style={{
                                        fontFamily: 'var(--fonts--space-mono)',
                                        background: 'rgba(152, 150, 255, 0.2)',
                                        color: 'var(--purple-1)',
                                      }}
                                    >
                                      {asset.slice(0, 2)}
                                    </span>
                                  )}
                                  <img
                                    src={ArcIcon}
                                    alt="Arc"
                                    className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#0f1324] ring-1 ring-[#0f1324] object-contain"
                                  />
                                </span>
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

                    {/* Footer: count + Clear */}
                    <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-white/[0.08] text-xs">
                      <span className="tabular-nums" style={{ color: 'var(--fp-3)' }}>
                        {selectedVaultCount} {selectedVaultCount === 1 ? 'vault' : 'vaults'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setAssetSearch('')
                          setFilters((prev) => ({ ...prev, assets: [] }))
                        }}
                        disabled={filters.assets.length === 0 && !assetSearch}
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

            {/* Curator multi-select */}
            <div className="relative">
              <button
                type="button"
                data-testid="filter-trigger-curator"
                aria-haspopup="menu"
                aria-expanded={openPopover === 'curator'}
                onClick={() => setOpenPopover((p) => (p === 'curator' ? null : 'curator'))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer"
                style={FILTER_PILL_STYLE(filters.curators.length > 0)}
              >
                <Filter size={12} style={{ color: 'var(--fp-4)' }} />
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
                  <div
                    role="dialog"
                    aria-label="Filter by curator"
                    className="absolute left-0 top-full mt-2 w-80 rounded-2xl overflow-hidden z-50"
                    style={POPOVER_SURFACE_STYLE}
                  >
                    {/* Search header */}
                    <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-white/[0.08]">
                      <Search size={14} className="shrink-0" style={{ color: 'var(--fp-4)' }} />
                      <input
                        type="text"
                        value={curatorSearch}
                        onChange={(e) => setCuratorSearch(e.target.value)}
                        placeholder="Search for curator"
                        autoFocus
                        className="w-full bg-transparent text-sm text-white placeholder-[var(--fp-4)] focus:outline-none"
                      />
                      {curatorSearch && (
                        <button
                          type="button"
                          aria-label="Clear curator search"
                          onClick={() => setCuratorSearch('')}
                          className="hover:text-white cursor-pointer"
                          style={{ color: 'var(--fp-4)' }}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>

                    {/* Curator rows */}
                    <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                      {visibleCurators.length === 0 ? (
                        <div className="px-3 py-3 text-xs text-center" style={{ color: 'var(--fp-4)' }}>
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
                                {image ? (
                                  <img
                                    src={image}
                                    alt={curator}
                                    className="w-5 h-5 rounded-full shrink-0 object-contain p-0.5 bg-[#141727] ring-1 ring-white/10"
                                  />
                                ) : (
                                  <span
                                    className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[9px] font-semibold shrink-0"
                                    style={{
                                      fontFamily: 'var(--fonts--space-mono)',
                                      background: 'rgba(172, 198, 233, 0.12)',
                                      color: 'var(--secondary-colors--sky-sync)',
                                    }}
                                    aria-hidden="true"
                                  >
                                    {initial}
                                  </span>
                                )}
                                <span className="truncate font-medium">{curator}</span>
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

                    {/* Footer: count + Clear */}
                    <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-white/[0.08] text-xs">
                      <span className="tabular-nums" style={{ color: 'var(--fp-3)' }}>
                        {selectedVaultCount} {selectedVaultCount === 1 ? 'vault' : 'vaults'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCuratorSearch('')
                          setFilters((prev) => ({ ...prev, curators: [] }))
                        }}
                        disabled={filters.curators.length === 0 && !curatorSearch}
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
                  aria-label="Advanced vault filters"
                  className="absolute left-0 top-full mt-2 w-[316px] rounded-2xl p-4 z-50 space-y-3.5"
                  style={POPOVER_SURFACE_STYLE}
                >
                  {/* Toggle: Circle Sentinel Guarded only */}
                  <div className="flex items-center justify-between gap-3">
                    <Tooltip
                      portal
                      position="top"
                      align="start"
                      maxWidth={260}
                      content={
                        <div className="space-y-1 text-[11px]">
                          <div className="font-semibold text-white">Guarded only</div>
                          <div style={{ color: 'var(--fp-3)' }}>
                            All vaults are shown by default. Turn this on to show only Circle Sentinel guarded vaults.
                          </div>
                        </div>
                      }
                    >
                      <span
                        className="text-[13px] font-medium text-white border-b border-dotted pb-px cursor-help"
                        style={{ borderColor: 'rgba(255, 255, 255, 0.35)' }}
                      >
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
                        background: filters.guardedOnly
                          ? 'linear-gradient(135deg, var(--purple-1) 0%, #6366f1 100%)'
                          : 'rgba(255, 255, 255, 0.14)',
                        border: '1px solid rgba(255, 255, 255, 0.12)',
                      }}
                    >
                      <span
                        className="block w-3.5 h-3.5 rounded-full bg-white transition-transform duration-200"
                        style={{ transform: filters.guardedOnly ? 'translateX(16px)' : 'translateX(0)' }}
                      />
                    </button>
                  </div>

                  {/* Collateral exposure selector */}
                  <div className="flex items-center justify-between gap-2">
                    <Tooltip
                      portal
                      position="top"
                      align="start"
                      maxWidth={240}
                      content="Include only vaults that allocate to at least one selected collateral asset."
                    >
                      <span
                        className="text-[13px] font-medium text-white border-b border-dotted pb-px cursor-help"
                        style={{ borderColor: 'rgba(255, 255, 255, 0.35)' }}
                      >
                        Collateral exposure
                      </span>
                    </Tooltip>
                    <button
                      type="button"
                      onClick={() => {
                        setCollateralSearch('')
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

                  {/* Collateral exclusion selector */}
                  <div className="flex items-center justify-between gap-2">
                    <Tooltip
                      portal
                      position="top"
                      align="start"
                      maxWidth={240}
                      content="Hide any vault that has exposure to any of the selected collateral assets."
                    >
                      <span
                        className="text-[13px] font-medium text-white border-b border-dotted pb-px cursor-help"
                        style={{ borderColor: 'rgba(255, 255, 255, 0.35)' }}
                      >
                        Collateral exclusion
                      </span>
                    </Tooltip>
                    <button
                      type="button"
                      onClick={() => {
                        setCollateralSearch('')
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

                  {/* Deposits Min / Max */}
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-white/90 block">Deposits</span>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="relative">
                        <input
                          type="number"
                          min={0}
                          inputMode="decimal"
                          value={filters.minDeposits}
                          onChange={(e) => setFilters((prev) => ({ ...prev, minDeposits: e.target.value }))}
                          placeholder="Min"
                          className="w-full pl-2.5 pr-6 py-1.5 rounded-xl text-xs text-white placeholder-[var(--fp-4)] tabular-nums focus:outline-none"
                          style={{ background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px]" style={{ color: 'var(--fp-4)' }}>$</span>
                      </div>
                      <div className="relative">
                        <input
                          type="number"
                          min={0}
                          inputMode="decimal"
                          value={filters.maxDeposits}
                          onChange={(e) => setFilters((prev) => ({ ...prev, maxDeposits: e.target.value }))}
                          placeholder="Max"
                          className="w-full pl-2.5 pr-6 py-1.5 rounded-xl text-xs text-white placeholder-[var(--fp-4)] tabular-nums focus:outline-none"
                          style={{ background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px]" style={{ color: 'var(--fp-4)' }}>$</span>
                      </div>
                    </div>
                  </div>

                  {/* Liquidity Min / Max */}
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-white/90 block">Liquidity</span>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="relative">
                        <input
                          type="number"
                          min={0}
                          inputMode="decimal"
                          value={filters.minLiquidity}
                          onChange={(e) => setFilters((prev) => ({ ...prev, minLiquidity: e.target.value }))}
                          placeholder="Min"
                          className="w-full pl-2.5 pr-6 py-1.5 rounded-xl text-xs text-white placeholder-[var(--fp-4)] tabular-nums focus:outline-none"
                          style={{ background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px]" style={{ color: 'var(--fp-4)' }}>$</span>
                      </div>
                      <div className="relative">
                        <input
                          type="number"
                          min={0}
                          inputMode="decimal"
                          value={filters.maxLiquidity}
                          onChange={(e) => setFilters((prev) => ({ ...prev, maxLiquidity: e.target.value }))}
                          placeholder="Max"
                          className="w-full pl-2.5 pr-6 py-1.5 rounded-xl text-xs text-white placeholder-[var(--fp-4)] tabular-nums focus:outline-none"
                          style={{ background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px]" style={{ color: 'var(--fp-4)' }}>$</span>
                      </div>
                    </div>
                  </div>

                  {/* Instant APY Min / Max */}
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-white/90 block">Instant APY</span>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="relative">
                        <input
                          type="number"
                          inputMode="decimal"
                          value={filters.minApy}
                          onChange={(e) => setFilters((prev) => ({ ...prev, minApy: e.target.value }))}
                          placeholder="Min"
                          className="w-full pl-2.5 pr-6 py-1.5 rounded-xl text-xs text-white placeholder-[var(--fp-4)] tabular-nums focus:outline-none"
                          style={{ background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px]" style={{ color: 'var(--fp-4)' }}>%</span>
                      </div>
                      <div className="relative">
                        <input
                          type="number"
                          inputMode="decimal"
                          value={filters.maxApy}
                          onChange={(e) => setFilters((prev) => ({ ...prev, maxApy: e.target.value }))}
                          placeholder="Max"
                          className="w-full pl-2.5 pr-6 py-1.5 rounded-xl text-xs text-white placeholder-[var(--fp-4)] tabular-nums focus:outline-none"
                          style={{ background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px]" style={{ color: 'var(--fp-4)' }}>%</span>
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
                        role="dialog"
                        aria-label={isExclusion ? 'Select collateral to exclude' : 'Select collateral exposure'}
                        className="absolute left-0 top-full mt-2 sm:mt-0 sm:left-full sm:top-0 sm:ml-2 w-72 rounded-2xl overflow-hidden z-50"
                        style={POPOVER_SURFACE_STYLE}
                      >
                        {/* Search + Clear header */}
                        <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-white/[0.08]">
                          <Search size={14} className="shrink-0" style={{ color: 'var(--fp-4)' }} />
                          <input
                            type="text"
                            value={collateralSearch}
                            onChange={(e) => setCollateralSearch(e.target.value)}
                            placeholder="Search assets..."
                            autoFocus
                            className="w-full min-w-0 bg-transparent text-sm text-white placeholder-[var(--fp-4)] focus:outline-none"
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
                            className="text-xs font-medium shrink-0 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:text-white"
                            style={{ color: 'var(--fp-3)' }}
                          >
                            Clear
                          </button>
                        </div>

                        {/* Collateral rows */}
                        <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                          {visibleCollaterals.length === 0 ? (
                            <div className="px-3 py-3 text-xs text-center" style={{ color: 'var(--fp-4)' }}>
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
                                    <span className="relative inline-flex shrink-0">
                                      {icon ? (
                                        <img
                                          src={icon}
                                          alt={sym}
                                          className="w-5 h-5 rounded-full bg-[#141727] object-contain"
                                        />
                                      ) : (
                                        <span
                                          className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[8px] font-semibold"
                                          style={{
                                            fontFamily: 'var(--fonts--space-mono)',
                                            background: 'rgba(152, 150, 255, 0.2)',
                                            color: 'var(--purple-1)',
                                          }}
                                        >
                                          {sym.slice(0, 2).toUpperCase()}
                                        </span>
                                      )}
                                      <img
                                        src={ArcIcon}
                                        alt="Arc"
                                        className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#0f1324] ring-1 ring-[#0f1324] object-contain"
                                      />
                                    </span>
                                    <span className="truncate font-medium">{sym}</span>
                                  </span>
                                  <span
                                    className="text-xs tabular-nums shrink-0"
                                    style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-3)' }}
                                  >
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
              )}
            </div>

            {/* In Wallet switch */}
            <div
              className="inline-flex items-center gap-2 pl-2 pr-1 py-1 rounded-full"
              title={
                walletConnected
                  ? 'Show only vaults whose deposit asset is currently in your Arc Mainnet wallet'
                  : 'Connect a wallet to filter by assets in your wallet'
              }
            >
              <span className="text-xs font-medium" style={{ color: walletConnected ? 'var(--fp-3)' : 'var(--fp-4)' }}>
                In Wallet
              </span>
              <button
                type="button"
                role="switch"
                data-testid="in-wallet-filter-switch"
                aria-checked={filters.inWalletOnly}
                aria-label="Filter vaults by assets in wallet"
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
                onClick={() => setFilters(EMPTY_EARN_FILTERS)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium hover:text-white cursor-pointer"
                style={{ color: 'var(--secondary-colors--sky-sync)' }}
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
                className="p-2 rounded-full cursor-pointer"
                style={FILTER_PILL_STYLE(false)}
              >
                <ArrowDown size={13} className={`transition-transform ${sortDirection === 'asc' ? 'rotate-180' : ''}`} />
              </button>
              <select
                data-testid="sort-by-trigger"
                aria-label="Sort vaults by"
                value={sortField}
                onChange={(e) => setSortField(e.target.value as EarnSortField)}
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

            {/* Search Input */}
            <div className="relative flex-1 sm:w-56 sm:flex-none min-w-[160px]">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--fp-4)' }} />
              <input
                type="text"
                data-testid="table-search"
                value={filters.search}
                onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                placeholder="Filter vaults"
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

            {/* Table Properties / Column Visibility */}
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
                const isDefaultOrder = columnOrder.every((id, i) => id === DEFAULT_COLUMN_ORDER[i])
                const hasHidden = EARN_TABLE_COLUMNS.some((col) => !col.locked && !visibleColumns[col.id])

                return (
                  <div
                    role="menu"
                    aria-label="Toggle and reorder columns"
                    className="absolute right-0 top-full mt-2 w-64 rounded-2xl overflow-hidden z-50"
                    style={POPOVER_SURFACE_STYLE}
                  >
                    {/* Search header */}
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

                    {/* Draggable column rows */}
                    <div className="p-1.5 space-y-0.5 max-h-100 overflow-y-auto">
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
                                const sourceId = draggedColumnId ?? (e.dataTransfer.getData('text/plain') as EarnTableColumnId)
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
                  </div>
                )
              })()}
            </div>
          </div>
        </div>

        {/* ── Scrollable Table Container with Sticky Header ── */}
        {isLoading ? (
          <div className="p-4 space-y-3">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="h-14 rounded-2xl animate-pulse" style={{ background: 'rgba(255, 255, 255, 0.04)' }} />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center flex flex-col items-center justify-center space-y-3" style={{ minHeight: 453 }}>
            <p className="text-sm" style={{ color: 'var(--fp-3)' }}>
              No institutional vaults match your current filters.
            </p>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={() => setFilters(EMPTY_EARN_FILTERS)}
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
            <table className="w-full text-left border-collapse min-w-[1040px]">
              <thead className="sticky top-0 z-10" style={{ background: '#101424' }}>
                <tr
                  className="border-b border-white/[0.08] text-xs"
                  style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
                >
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
                        className={`group/header py-3.5 ${padClass} ${alignClass} font-medium whitespace-nowrap select-none`}
                      >
                        {col.sortField ? (
                          <button
                            type="button"
                            aria-label={`Sort by ${col.label}`}
                            onClick={() => handleSort(col.sortField!)}
                            className={`inline-flex items-center gap-1 hover:text-white transition-colors cursor-pointer ${
                              col.align === 'right' ? 'justify-end' : 'justify-start'
                            }`}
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
                {rows.map((vault) => {
                  const rowKey = vault.id ?? vault.vaultAddress
                  const isAave = vault.protocol.toUpperCase() === 'AAVE'
                  const pos = isAave ? undefined : positions[vault.vaultAddress.toLowerCase()]
                  const userDeposited = pos?.assetsNumber ?? 0
                  const assetIcon =
                    vault.assetLogoUri ??
                    (vault.asset === 'EURC'
                      ? EurcIcon
                      : vault.asset === 'USDC'
                        ? UsdcIcon
                        : getTokenIcon(vault.asset) ?? UsdcIcon)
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
                      ? 'var(--fp-3)'
                      : vault.apy7d < 0
                        ? '#f87171'
                        : 'var(--earned-green)'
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
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          onSelectVault(vault)
                        }
                      }}
                      className="group border-b border-white/[0.04] last:border-b-0 hover:bg-white/[0.035] transition-colors cursor-pointer focus:outline-none focus-visible:bg-white/[0.06]"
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
                                className="inline-flex items-center justify-center w-7 h-7 rounded-full overflow-hidden ring-1 ring-white/10"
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
                                    className="absolute -bottom-1 -right-1 w-[17px] h-[17px] rounded-full bg-[#141727] ring-2 ring-[#0f1324] object-contain"
                                  />
                                </div>
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className="text-sm font-semibold text-white truncate max-w-[200px]"
                                    style={{ fontFamily: 'var(--font-display)' }}
                                  >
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
                            <td key={col.id} className={`py-3.5 ${padClass} tabular-nums`} style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                              <div className="text-sm font-medium text-white whitespace-nowrap">
                                {formatCompactAmount(vault.totalDeposits)} {vault.asset}
                              </div>
                              {depositsUsd && (
                                <span
                                  className="inline-block mt-0.5 px-1.5 py-px rounded-full text-[10px]"
                                  style={{
                                    color: 'var(--fp-3)',
                                    background: 'rgba(255, 255, 255, 0.04)',
                                    border: '1px solid rgba(255, 255, 255, 0.06)',
                                  }}
                                >
                                  {depositsUsd}
                                </span>
                              )}
                            </td>
                          )
                        }

                        if (col.id === 'liquidity') {
                          return (
                            <td key={col.id} className={`py-3.5 ${padClass} tabular-nums`} style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                              <div className="text-sm font-medium text-white whitespace-nowrap">
                                {formatCompactAmount(vault.availableLiquidity)} {vault.asset}
                              </div>
                              {liquidityUsd && (
                                <span
                                  className="inline-block mt-0.5 px-1.5 py-px rounded-full text-[10px]"
                                  style={{
                                    color: 'var(--fp-3)',
                                    background: 'rgba(255, 255, 255, 0.04)',
                                    border: '1px solid rgba(255, 255, 255, 0.06)',
                                  }}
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
                              ? resolveUsdValue(idleAmt, vault.asset, tokenPrices)
                              : circleIdle && circleIdle.supplyUsd > 0
                                ? circleIdle.supplyUsd
                                : null
                          const idlePct =
                            vault.idleAllocationPct !== null
                              ? vault.idleAllocationPct
                              : circleIdle && circleIdle.allocationPct > 0
                                ? circleIdle.allocationPct
                                : null
                          const hasIdle = idleAmt !== null || (idleUsd !== null && idleUsd > 0)
                          const hasAnyExposure = hasIdle || exposureAssets.length > 0

                          const exposureTooltip = hasAnyExposure ? (
                            <div className="min-w-[230px] space-y-2 text-[12px]">
                              {hasIdle && (
                                <div className="flex items-center justify-between gap-4">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <img
                                      src={assetIcon}
                                      alt={vault.asset}
                                      className="w-5 h-5 rounded-full bg-[#141727] shrink-0 object-contain"
                                    />
                                    <span className="font-medium text-white">{vault.asset}</span>
                                    <span
                                      className="px-1.5 py-px rounded-full text-[10px] font-medium"
                                      style={{
                                        color: 'var(--fp-3)',
                                        background: 'rgba(255, 255, 255, 0.08)',
                                        border: '1px solid rgba(255, 255, 255, 0.08)',
                                      }}
                                    >
                                      Idle
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span
                                      className="tabular-nums font-medium text-white"
                                      style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                                    >
                                      {idleUsd !== null
                                        ? formatCompactUsdBadge(idleUsd)
                                        : `${formatCompactAmount(idleAmt ?? 0)} ${vault.asset}`}
                                    </span>
                                    {idlePct !== null && (
                                      <MiniDonutRing pct={idlePct} color="var(--usdc-1)" />
                                    )}
                                  </div>
                                </div>
                              )}
                              {exposureAssets.map((c, i) => {
                                const icon = c.logoUri ?? getTokenIcon(c.asset)
                                const cUsd =
                                  c.allocatedAmount != null && c.allocatedAmount > 0
                                    ? resolveUsdValue(c.allocatedAmount, vault.asset, tokenPrices)
                                    : c.supplyUsd > 0
                                      ? c.supplyUsd
                                      : null
                                const amountLabel =
                                  cUsd !== null
                                    ? formatCompactUsdBadge(cUsd)
                                    : c.allocatedAmount != null && c.allocatedAmount > 0
                                      ? `${formatCompactAmount(c.allocatedAmount)} ${vault.asset}`
                                      : c.lltv > 0
                                        ? `${Math.round(c.lltv * 100)}% LLTV`
                                        : '—'
                                return (
                                  <div
                                    key={`${vault.vaultAddress}-tt-${c.asset}`}
                                    className="flex items-center justify-between gap-4"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      {icon ? (
                                        <img
                                          src={icon}
                                          alt={c.asset}
                                          className="w-5 h-5 rounded-full bg-[#141727] shrink-0 object-contain"
                                        />
                                      ) : (
                                        <span
                                          className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[8px] font-semibold shrink-0"
                                          style={{
                                            fontFamily: 'var(--fonts--space-mono)',
                                            background: 'rgba(152, 150, 255, 0.2)',
                                            color: 'var(--purple-1)',
                                          }}
                                        >
                                          {c.asset.slice(0, 2).toUpperCase()}
                                        </span>
                                      )}
                                      <span className="font-medium text-white truncate">{c.asset}</span>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      <span
                                        className="tabular-nums font-medium text-white"
                                        style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                                      >
                                        {amountLabel}
                                      </span>
                                      {c.allocationPct > 0 && (
                                        <MiniDonutRing
                                          pct={c.allocationPct}
                                          color={EXPOSURE_RING_COLORS[i % EXPOSURE_RING_COLORS.length]}
                                        />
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
                                    portal
                                    content="Veda does not expose live strategy allocations via Circle API."
                                    position="top"
                                    maxWidth={260}
                                  >
                                    <span className="text-xs cursor-help" style={{ color: 'var(--fp-4)' }}>—</span>
                                  </Tooltip>
                                ) : (
                                  <span className="text-xs" style={{ color: 'var(--fp-4)' }}>—</span>
                                )
                              ) : (
                                <Tooltip portal content={exposureTooltip} position="top" maxWidth={300}>
                                  <div className="inline-flex items-center -space-x-1.5">
                                    {(exposureAssets.length > 0 ? exposureAssets.slice(0, 4) : []).map((c) => {
                                      const icon = c.logoUri ?? getTokenIcon(c.asset)
                                      return icon ? (
                                        <img
                                          key={`${vault.vaultAddress}-${c.asset}`}
                                          src={icon}
                                          alt={c.asset}
                                          className="w-6 h-6 rounded-full bg-[#141727] ring-2 ring-[#0f1324] object-contain"
                                        />
                                      ) : (
                                        <span
                                          key={`${vault.vaultAddress}-${c.asset}`}
                                          className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[9px] font-semibold ring-2 ring-[#0f1324]"
                                          style={{
                                            fontFamily: 'var(--fonts--space-mono)',
                                            background: 'rgba(152, 150, 255, 0.2)',
                                            color: 'var(--purple-1)',
                                          }}
                                        >
                                          {c.asset.slice(0, 2).toUpperCase()}
                                        </span>
                                      )
                                    })}
                                    {exposureAssets.length === 0 && hasIdle && (
                                      <img
                                        src={assetIcon}
                                        alt={`${vault.asset} Idle`}
                                        className="w-6 h-6 rounded-full bg-[#141727] ring-2 ring-[#0f1324] object-contain"
                                      />
                                    )}
                                    {exposureAssets.length > 4 && (
                                      <span
                                        className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[9px] font-semibold ring-2 ring-[#0f1324]"
                                        style={{
                                          fontFamily: 'var(--fonts--space-mono)',
                                          background: 'rgba(255, 255, 255, 0.08)',
                                          color: 'var(--fp-3)',
                                        }}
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
                            cSummary && cSummary.totalUsd > 0
                              ? `${cSummary.hasUnpriced ? '≥ ' : ''}${formatCompactUsdBadge(cSummary.totalUsd)}`
                              : '—'

                          const curatorTooltip = cSummary ? (
                            <div className="w-[260px] space-y-2.5 text-left">
                              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                                <div className="flex items-center gap-2 min-w-0">
                                  {curatorImgSrc ? (
                                    <img
                                      src={curatorImgSrc}
                                      alt={vault.curatorName}
                                      className="w-5 h-5 rounded-full shrink-0 object-contain p-0.5 bg-[#141727]"
                                    />
                                  ) : (
                                    <span
                                      className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[9px] font-semibold shrink-0"
                                      style={{
                                        fontFamily: 'var(--fonts--space-mono)',
                                        background: 'rgba(172, 198, 233, 0.12)',
                                        color: 'var(--secondary-colors--sky-sync)',
                                      }}
                                    >
                                      {curatorInitial}
                                    </span>
                                  )}
                                  <span className="text-xs font-semibold text-white truncate">
                                    {vault.curatorName}
                                  </span>
                                </div>
                                <span
                                  className="text-xs font-semibold text-white tabular-nums shrink-0"
                                  style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                                >
                                  {totalLabel}
                                </span>
                              </div>

                              <div className="max-h-52 overflow-y-auto space-y-2 pr-0.5">
                                {cSummary.vaults.map(({ vault: cv, usd }) => {
                                  const cvIcon = cv.asset === 'EURC' ? EurcIcon : UsdcIcon
                                  const cvAmount =
                                    usd !== null
                                      ? formatCompactUsdBadge(usd)
                                      : `${formatCompactAmount(cv.totalDeposits)} ${cv.asset}`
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
                                            className="w-5 h-5 rounded-full bg-[#141727] object-contain"
                                          />
                                          <img
                                            src={ArcIcon}
                                            alt="Arc"
                                            className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#0f1324] ring-1 ring-[#0f1324] object-contain"
                                          />
                                        </div>
                                        <span className="text-white/90 truncate">{cv.name}</span>
                                      </div>
                                      <span
                                        className="tabular-nums shrink-0"
                                        style={{
                                          fontFamily: 'var(--fonts--space-grotesk)',
                                          color: 'var(--fp-3)',
                                        }}
                                      >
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
                              <Tooltip portal content={curatorTooltip} position="top" maxWidth={300}>
                                <div className="inline-flex items-center gap-2 min-w-0">
                                  {curatorImgSrc ? (
                                    <img
                                      src={curatorImgSrc}
                                      alt={vault.curatorName}
                                      className="w-6 h-6 rounded-full shrink-0 object-contain p-0.5 bg-[#141727] ring-1 ring-white/10"
                                    />
                                  ) : (
                                    <span
                                      className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[10px] font-semibold shrink-0"
                                      style={{
                                        fontFamily: 'var(--fonts--space-mono)',
                                        background: 'rgba(172, 198, 233, 0.12)',
                                        border: '1px solid rgba(172, 198, 233, 0.22)',
                                        color: 'var(--secondary-colors--sky-sync)',
                                      }}
                                      aria-hidden="true"
                                    >
                                      {curatorInitial}
                                    </span>
                                  )}
                                  <span className="text-xs text-white/90 truncate max-w-[130px]">
                                    {vault.curatorName}
                                  </span>
                                  {vault.curatorVerified && (
                                    <BadgeCheck
                                      size={13}
                                      className="shrink-0"
                                      style={{ color: 'var(--purple-1)' }}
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
                                <span style={{ color: 'var(--fp-4)' }}>Variable Current</span>
                                <span className="tabular-nums text-white">{formatApyPct(vault.currentApy)}</span>
                              </div>
                              <div className="flex justify-between gap-4">
                                <span style={{ color: 'var(--fp-4)' }}>7d Avg</span>
                                <span className="tabular-nums text-white">{formatApyPct(vault.apy7d)}</span>
                              </div>
                              <div className="flex justify-between gap-4">
                                <span style={{ color: 'var(--fp-4)' }}>30d Avg</span>
                                <span className="tabular-nums text-white">{formatApyPct(vault.apy30d)}</span>
                              </div>
                              {hasWarnings && (
                                <div className="pt-1 border-t border-white/[0.08] text-[10px]" style={{ color: 'var(--secondary-colors--blockstream-gold)' }}>
                                  {vault.warnings[0]}
                                </div>
                              )}
                            </div>
                          )
                          return (
                            <td
                              key={col.id}
                              className={`py-3.5 ${padClass} text-left tabular-nums text-sm font-semibold whitespace-nowrap`}
                              style={{ fontFamily: 'var(--fonts--space-grotesk)', color: apy7dColor }}
                            >
                              <Tooltip portal content={apyTooltip} position="top" align="start" maxWidth={220}>
                                <span className="inline-flex items-center justify-start gap-1">
                                  <span>{formatApyPct(vault.apy7d)}</span>
                                  {hasWarnings && (
                                    <AlertTriangle
                                      size={12}
                                      style={{ color: 'var(--secondary-colors--blockstream-gold)' }}
                                      aria-label="Vault warning"
                                    />
                                  )}
                                </span>
                              </Tooltip>
                            </td>
                          )
                        }

                        if (col.id === 'performanceFee') {
                          const feeCell = formatFeePct(vault.performanceFee)
                          return (
                            <td
                              key={col.id}
                              className={`py-3.5 ${padClass} text-left tabular-nums text-xs text-white/85 whitespace-nowrap`}
                              style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                            >
                              {isAave && vault.performanceFee !== null ? (
                                <Tooltip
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
                          const feeCell = formatFeePct(vault.managementFee)
                          return (
                            <td
                              key={col.id}
                              className={`py-3.5 ${padClass} text-left tabular-nums text-xs text-white/85 whitespace-nowrap`}
                              style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                            >
                              {isAave && vault.managementFee === 0 ? (
                                <Tooltip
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
                            className={`py-3.5 ${padClass} text-left tabular-nums text-xs whitespace-nowrap`}
                            style={{ fontFamily: 'var(--fonts--space-grotesk)', color: vault.creationTimestamp ? 'var(--fp-3)' : 'var(--fp-4)' }}
                          >
                            {isAave && vault.creationTimestamp ? (
                              <Tooltip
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

// src/components/pools/mainnet/EarnPositionsTable.tsx
// Collapsible Morpho Portfolio-inspired active positions table styled with USDC Liquid Meridian tokens.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownLeft,
  ArrowUpRight,
  BadgeCheck,
  ChevronDown,
  ExternalLink,
  Gift,
  MoreHorizontal,
  RefreshCw,
} from 'lucide-react'
import NetworkArc from '@web3icons/react/icons/networks/NetworkArc'
import ArcIcon from '../../../assets/Arc-Icon.svg'
import CircleIcon from '../../../assets/swap-routers/circle.svg'
import aaveIcon from '../../../assets/protocols/aave.svg'
import vedaIcon from '../../../assets/protocols/veda.svg'
import { getExplorerAddressUrl } from '../../../config/networks/networkRegistry'
import { getTokenIcon } from '../../../config/tokenIcons'
import type { EarnVault } from '../../../services/earnService'
import type { TokenPriceMap } from '../../../services/tokenPriceService'
import { Tooltip } from '../../common/Tooltip'
import { EXPOSURE_RING_COLORS, MiniDonutRing, resolveEarnAssetIcon } from './EarnVaultsTable'
import { ProtocolIcon } from './ProtocolIcon'
import {
  formatApyPct,
  formatAssetAmount,
  formatPositionAmount,
  formatRatePct,
  formatSignedUsdBadge,
  formatTrimmedPct,
  formatUsdValue,
  resolveUsdValue,
  sortEarnPositionRows,
  type EarnPositionRow,
  type EarnPositionSortField,
  type EarnSortDirection,
} from './earnTableConfig'

const POSITIONS_OPEN_STORAGE_KEY = 'arcis:earn-positions-open:v1'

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

export type EarnSourceStatus = 'ready' | 'loading' | 'partial' | 'stale' | 'unavailable'

export interface UnreadableEarnPosition {
  vault: EarnVault
  sharesRaw: bigint
}

function formatEarnSourceIssue(label: string, state: EarnSourceStatus): string | null {
  if (state === 'unavailable') return `${label} positions unavailable`
  if (state === 'stale') return `${label} positions stale (cached)`
  if (state === 'partial') return `${label} positions incomplete`
  return null
}

export interface EarnPositionsTableProps {
  rows: readonly EarnPositionRow[]
  allVaults: readonly EarnVault[]
  walletConnected: boolean
  tokenPrices?: TokenPriceMap | null
  isLoadingPerformance?: boolean
  claimingVaultAddress?: string | null
  pendingVaultAddresses?: readonly string[]
  unreadablePositions?: readonly UnreadableEarnPosition[]
  status?: {
    vaults: EarnSourceStatus
    aave: EarnSourceStatus
    onRetry?: () => void
  }
  onSelectVault: (vault: EarnVault, initialAction: 'deposit' | 'withdraw') => void
  onClaimRewards?: (vault: EarnVault) => void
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

export default function EarnPositionsTable({
  rows,
  allVaults,
  walletConnected,
  tokenPrices,
  isLoadingPerformance = false,
  claimingVaultAddress = null,
  pendingVaultAddresses = [],
  unreadablePositions = [],
  status,
  onSelectVault,
  onClaimRewards,
}: EarnPositionsTableProps) {
  const [isOpen, setIsOpen] = useState<boolean>(() => loadPositionsOpenPreference())
  const [sortField, setSortField] = useState<EarnPositionSortField>('deposits')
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

  const curatorSummaryByName = useMemo(() => {
    const map = new Map<
      string,
      { totalUsd: number; pricedCount: number; hasUnpriced: boolean; vaults: Array<{ vault: EarnVault; usd: number | null }> }
    >()
    for (const v of allVaults) {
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
  }, [allVaults, tokenPrices])

  const sortedRows = useMemo(
    () => sortEarnPositionRows(rows, { field: sortField, direction: sortDirection }),
    [rows, sortField, sortDirection]
  )
  const pendingVaultSet = useMemo(
    () => new Set(pendingVaultAddresses.map((addr) => addr.toLowerCase())),
    [pendingVaultAddresses]
  )
  const isIndexing = pendingVaultSet.size > 0
  const statusIssues = useMemo(() => {
    if (!status) return []
    return [
      formatEarnSourceIssue('Morpho & Veda', status.vaults),
      formatEarnSourceIssue('Aave V4', status.aave),
    ].filter((msg): msg is string => Boolean(msg))
  }, [status])

  // Hide only when wallet is disconnected, or when there are no deposits, errors, or unreadable positions to show.
  if (!walletConnected || (rows.length === 0 && statusIssues.length === 0 && unreadablePositions.length === 0)) {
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

  const handleSort = (field: EarnPositionSortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortField(field)
      setSortDirection(field === 'vault' || field === 'network' ? 'asc' : 'desc')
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

  const renderSortHeader = (label: string, field: EarnPositionSortField, padClass: string) => {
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
      data-testid="earn-positions-section"
      className="meridian-glass w-full rounded-2xl overflow-hidden"
    >
      {/* ── Collapsible Header Bar ── */}
      <button
        type="button"
        data-testid="earn-positions-toggle"
        aria-expanded={isOpen}
        aria-controls="earn-positions-panel"
        onClick={handleToggleOpen}
        className={`w-full flex items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-[var(--v2-surface-subtle)]/55 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--v2-accent)] cursor-pointer bg-[rgba(244,249,255,0.62)] ${
          isOpen ? 'border-b border-[var(--v2-border)]' : ''
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <h3 className="text-sm sm:text-base font-semibold text-[var(--v2-ink)] tracking-[-0.015em] truncate">
            Your Deposits
          </h3>
          <span
            data-testid="earn-positions-count"
            className="inline-flex items-center justify-center min-w-[22px] h-[20px] px-1.5 rounded-full text-[11px] font-semibold v2-tabular shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-[var(--v2-accent)]/20"
            style={{ fontFamily: 'var(--v2-font-mono)' }}
          >
            {statusIssues.length > 0 && rows.length === 0 ? '—' : rows.length}
          </span>
          {isIndexing && (
            <span
              data-testid="earn-positions-indexing"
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

        <div className="flex items-center gap-3 shrink-0">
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
        <div id="earn-positions-panel">
          {statusIssues.length > 0 && (
            <div
              role="alert"
              data-testid="earn-positions-status-alert"
              className={`flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs ${
                rows.length > 0 || unreadablePositions.length > 0 ? 'border-b border-[var(--v2-border)]' : ''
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
          <div data-testid="earn-positions-table-container" className="overflow-x-auto">
          <table
            data-testid="earn-positions-table"
            className="w-full text-left border-collapse min-w-[860px]"
          >
            <thead className="bg-[rgba(244,249,255,0.55)]">
              <tr className="border-b border-[var(--v2-border)] text-xs text-[var(--v2-ink-muted)]">
                {renderSortHeader('Network', 'network', 'pl-5 pr-3 w-[96px]')}
                {renderSortHeader('Vault', 'vault', 'px-3 min-w-[200px]')}
                {renderSortHeader('Deposits', 'deposits', 'px-3 min-w-[140px]')}
                <th scope="col" className="py-3 px-3 text-left font-medium whitespace-nowrap w-[84px]">
                  Curator
                </th>
                <th scope="col" className="py-3 px-3 text-left font-medium whitespace-nowrap min-w-[110px]">
                  Exposure
                </th>
                {renderSortHeader('APY (7d)', 'apy7d', 'px-3 min-w-[110px]')}
                {renderSortHeader('Earned Interest', 'earnedInterest', 'px-3 min-w-[150px]')}
                <th scope="col" className="py-3 pl-3 pr-5 text-right font-medium w-[56px]">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>

            <tbody>
              {sortedRows.map((row) => {
                const { vault } = row
                const isAave = vault.protocol.toUpperCase() === 'AAVE'
                const isMorpho = vault.protocol.toUpperCase() === 'MORPHO'
                const isRowIndexing = pendingVaultSet.has(vault.vaultAddress.toLowerCase())
                const rowSourceState: EarnSourceStatus = status ? (isAave ? status.aave : status.vaults) : 'ready'
                const actionsBlocked = rowSourceState !== 'ready'
                const assetIcon = resolveEarnAssetIcon(vault.asset, vault.assetLogoUri)
                const exposureAssets = vault.collateral.filter((c) => c.asset.toLowerCase() !== 'idle')
                const curatorInitial = (vault.curatorName.trim()[0] || '?').toUpperCase()
                const curatorImgSrc =
                  vault.curatorImage ??
                  (isAave && vault.curatorName === 'Aave DAO'
                    ? aaveIcon
                    : vault.protocol.toUpperCase() === 'VEDA' && vault.curatorName === 'Veda Curator'
                      ? vedaIcon
                      : null)
                const cSummary = curatorSummaryByName.get(vault.curatorName)
                const curatorTotalLabel =
                  cSummary && cSummary.pricedCount > 0
                    ? `${cSummary.hasUnpriced ? '≥ ' : ''}${formatUsdValue(cSummary.totalUsd)}`
                    : '—'

                const depositUsdLabel = formatUsdValue(row.depositedUsd)
                const earnedUsdLabel = formatSignedUsdBadge(row.earnedUsd)
                const apy7dColor =
                  vault.apy7d === null
                    ? 'var(--v2-ink-muted)'
                    : vault.apy7d < 0
                      ? 'var(--v2-danger)'
                      : 'var(--v2-mainnet-text)'
                const earnedColor =
                  row.earnedAmount === null
                    ? 'var(--v2-ink-muted)'
                    : row.earnedAmount < 0
                      ? 'var(--v2-danger)'
                      : row.earnedAmount > 0
                        ? 'var(--v2-mainnet-text)'
                        : 'var(--v2-ink)'
                const hasWarnings = vault.warnings.length > 0

                const circleIdle = vault.collateral.find((c) => c.asset.toLowerCase() === 'idle')
                const idleAmt = vault.idleAssets !== null && vault.idleAssets > 0 ? vault.idleAssets : null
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
                          key={`${row.rowKey}-tt-${c.assetAddress || c.asset}-${c.lltv}-${i}`}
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
                        <span className="text-xs font-semibold text-[var(--v2-ink)] truncate">{vault.curatorName}</span>
                      </div>
                      <span className="text-xs font-semibold text-[var(--v2-ink)] v2-tabular shrink-0">
                        {curatorTotalLabel}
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

                const apyTooltip = (
                  <div className="space-y-1 text-[11px]">
                    <div className="flex justify-between gap-4">
                      <span className="text-[var(--v2-ink-muted)]">Variable Current</span>
                      <span className="v2-tabular text-[var(--v2-ink)]">{formatApyPct(vault.currentApy)}</span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span className="text-[var(--v2-ink-muted)]">Variable 7d Avg</span>
                      <span className="v2-tabular text-[var(--v2-ink)]">{formatApyPct(vault.apy7d)}</span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span className="text-[var(--v2-ink-muted)]">Variable 30d Avg</span>
                      <span className="v2-tabular text-[var(--v2-ink)]">{formatApyPct(vault.apy30d)}</span>
                    </div>
                    {hasWarnings && (
                      <div className="pt-1 border-t border-[var(--v2-border)] text-[10px] text-[var(--v2-testnet)]">
                        {vault.warnings[0]}
                      </div>
                    )}
                  </div>
                )

                const earnedUnavailableReason = isMorpho
                  ? isLoadingPerformance
                    ? 'Loading net earnings from Morpho indexer…'
                    : 'Net earnings are currently unavailable from the Morpho indexer.'
                  : `${isAave ? 'Aave V4' : 'Veda'} does not expose historical net earnings on this endpoint.`

                const earnedTooltip =
                  row.earnedSource === 'morpho-rest' && row.earnedAmount !== null ? (
                    <div className="space-y-1 text-[11px]">
                      <div className="font-medium text-[var(--v2-ink)]">Net Earnings (average cost)</div>
                      <div className="v2-tabular text-[var(--v2-ink-muted)]">
                        Exact: {row.earnedFormatted ?? formatPositionAmount(row.earnedAmount)} {vault.asset}
                      </div>
                      {row.earnedLastIndexedBlock && (
                        <div className="v2-tabular text-[10px] text-[var(--v2-ink-subtle)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                          Indexed block #{row.earnedLastIndexedBlock}
                        </div>
                      )}
                    </div>
                  ) : (
                    earnedUnavailableReason
                  )

                const isMenuOpen = menuState?.rowKey === row.rowKey

                return (
                  <tr
                    key={row.rowKey}
                    data-testid={`earn-position-row-${vault.vaultAddress.toLowerCase()}`}
                    role={actionsBlocked ? undefined : 'button'}
                    tabIndex={actionsBlocked ? undefined : 0}
                    aria-label={actionsBlocked ? undefined : `Manage ${vault.name} position`}
                    onClick={actionsBlocked ? undefined : () => onSelectVault(vault, 'withdraw')}
                    onKeyDown={actionsBlocked ? undefined : (e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        onSelectVault(vault, 'withdraw')
                      }
                    }}
                    className={`pool-row group border-b border-[var(--v2-border)] last:border-b-0 transition-colors ${
                      actionsBlocked
                        ? 'cursor-default'
                        : 'hover:bg-[var(--v2-surface-subtle)]/65 cursor-pointer focus-visible:bg-[var(--v2-accent-soft)]/70'
                    }`}
                  >
                    {/* 1. Network */}
                    <td className="py-3.5 pl-5 pr-3">
                      <span
                        title={vault.chain}
                        className="inline-flex items-center justify-center w-7 h-7 rounded-full overflow-hidden ring-1 ring-[var(--v2-border)]"
                      >
                        <NetworkArc variant="background" size={28} aria-label={vault.chain} />
                      </span>
                    </td>

                    {/* 2. Vault */}
                    <td className="py-3.5 px-3">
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
                          {isRowIndexing && (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-px rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0"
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
                        </div>
                      </div>
                    </td>

                    {/* 3. Deposits */}
                    <td className="py-3.5 px-3 v2-tabular">
                      <Tooltip
                        surface="light"
                        portal
                        content={`Exact: ${row.depositedFormatted} ${vault.asset}`}
                        position="top"
                        align="start"
                        maxWidth={260}
                      >
                        <div>
                          <div className="text-sm font-medium text-[var(--v2-ink)] whitespace-nowrap">
                            {formatPositionAmount(row.depositedAmount)} {vault.asset}
                          </div>
                          {depositUsdLabel ? (
                            <span
                              className="inline-block mt-0.5 px-1.5 py-px rounded-full text-[10px]"
                              style={USD_BADGE_STYLE}
                            >
                              {depositUsdLabel}
                            </span>
                          ) : (
                            <span
                              className="inline-block mt-0.5 text-[11px] text-[var(--v2-ink-muted)] cursor-help"
                              title="USD price unavailable"
                            >
                              —
                            </span>
                          )}
                        </div>
                      </Tooltip>
                    </td>

                    {/* 4. Curator */}
                    <td className="py-3.5 px-3">
                      <Tooltip surface="light" portal content={curatorTooltip} position="top" maxWidth={300}>
                        <div className="inline-flex items-center gap-1.5" aria-label={vault.curatorName}>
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

                    {/* 5. Exposure */}
                    <td className="py-3.5 px-3">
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
                              const iconKey = `${row.rowKey}-${c.assetAddress || c.asset}-${c.lltv}-${i}`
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

                    {/* 6. APY (7d) */}
                    <td
                      className="py-3.5 px-3 text-left v2-tabular text-sm font-semibold whitespace-nowrap"
                      style={{ color: apy7dColor }}
                    >
                      <Tooltip surface="light" portal content={apyTooltip} position="top" align="start" maxWidth={220}>
                        <span className="inline-flex items-center gap-1">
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

                    {/* 7. Earned Interest */}
                    <td
                      className="py-3.5 px-3 v2-tabular whitespace-nowrap"
                      style={{ color: earnedColor }}
                    >
                      {isMorpho && isLoadingPerformance && row.earnedAmount === null ? (
                        <div
                          className="space-y-1.5"
                          aria-label="Loading net earnings"
                          data-testid="earned-interest-skeleton"
                        >
                          <div className="h-4 w-20 rounded-md animate-pulse bg-[var(--v2-surface-subtle)]" />
                          <div className="h-3 w-12 rounded-full animate-pulse bg-[var(--v2-surface-subtle)]" />
                        </div>
                      ) : (
                        <Tooltip surface="light" portal content={earnedTooltip} position="top" align="start" maxWidth={260}>
                          {row.earnedAmount !== null ? (
                            <div>
                              <div className="inline-flex items-center gap-2 whitespace-nowrap">
                                <img
                                  src={assetIcon}
                                  alt={vault.asset}
                                  className="w-4 h-4 rounded-full bg-[var(--v2-surface-subtle)] shrink-0 object-contain"
                                />
                                <span className="text-sm font-medium">
                                  {formatPositionAmount(row.earnedAmount)} {vault.asset}
                                </span>
                              </div>
                              {earnedUsdLabel && (
                                <span
                                  className="block w-fit mt-0.5 px-1.5 py-px rounded-full text-[10px]"
                                  style={USD_BADGE_STYLE}
                                >
                                  {earnedUsdLabel}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-sm cursor-help" aria-label={earnedUnavailableReason}>
                              —
                            </span>
                          )}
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
                        disabled={actionsBlocked}
                        data-testid="earn-position-manage-button"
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
                        onClick={(e) => {
                          if (!actionsBlocked) handleOpenMenu(row.rowKey, e)
                        }}
                        className="inline-flex items-center justify-center w-8 h-8 rounded-full transition-colors cursor-pointer hover:bg-[var(--v2-surface-subtle)] hover:text-[var(--v2-ink)] disabled:opacity-50 disabled:cursor-not-allowed v2-focus-ring"
                        style={{ color: isMenuOpen ? 'var(--v2-ink)' : 'var(--v2-ink-muted)' }}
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
          {unreadablePositions.length > 0 && (
            <div
              role="status"
              data-testid="earn-positions-unreadable-note"
              className={`px-5 py-2.5 space-y-1 text-xs text-[var(--v2-ink-muted)] bg-[var(--v2-surface-subtle)]/55 ${
                rows.length > 0 || statusIssues.length > 0 ? 'border-t border-[var(--v2-border)]' : ''
              }`}
            >
              {unreadablePositions.map(({ vault, sharesRaw }) => (
                <p key={vault.vaultAddress}>
                  {vault.name} · {sharesRaw.toString()} raw share units · Asset value unavailable.
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Portal Action Menu so overflow-x-auto never clips the dropdown */}
      {menuState &&
        activeMenuRow &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            data-arcis-surface="light"
            role="menu"
            aria-label={`Actions for ${activeMenuRow.vault.name}`}
            className="fixed z-[9999] w-48 rounded-xl p-1.5 space-y-0.5"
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
              disabled={activeMenuRow.vault.canSupply === false}
              onClick={() => {
                closeMenu()
                onSelectVault(activeMenuRow.vault, 'deposit')
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed v2-focus-ring"
            >
              <ArrowDownLeft size={14} className="text-[var(--v2-accent)]" />
              <span>Deposit</span>
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={activeMenuRow.vault.canWithdraw === false}
              onClick={() => {
                closeMenu()
                onSelectVault(activeMenuRow.vault, 'withdraw')
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed v2-focus-ring"
            >
              <ArrowUpRight size={14} className="text-[var(--v2-accent-mid)]" />
              <span>Withdraw</span>
            </button>

            {onClaimRewards && activeMenuRow.vault.protocol.toUpperCase() !== 'AAVE' && (() => {
              const isClaimingThis =
                claimingVaultAddress?.toLowerCase() === activeMenuRow.vault.vaultAddress.toLowerCase()
              return (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="earn-position-claim-rewards"
                  disabled={isClaimingThis}
                  onClick={() => {
                    closeMenu()
                    onClaimRewards(activeMenuRow.vault)
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed v2-focus-ring"
                >
                  <Gift size={14} className="text-[var(--v2-mainnet-text)]" />
                  <span>{isClaimingThis ? 'Claiming…' : 'Claim Rewards'}</span>
                </button>
              )
            })()}

            <a
              role="menuitem"
              href={getExplorerAddressUrl(
                activeMenuRow.vault.chain,
                activeMenuRow.vault.vaultAddress,
                'mainnet'
              )}
              target="_blank"
              rel="noopener noreferrer"
              onClick={closeMenu}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors v2-focus-ring"
            >
              <ExternalLink size={14} />
              <span>View on Explorer</span>
            </a>
          </div>,
          document.body
        )}
    </section>
  )
}

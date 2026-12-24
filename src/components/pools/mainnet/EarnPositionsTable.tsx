// src/components/pools/mainnet/EarnPositionsTable.tsx
// Collapsible Morpho Portfolio-inspired active positions table styled with Arcis obsidian tokens.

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
} from 'lucide-react'
import NetworkArc from '@web3icons/react/icons/networks/NetworkArc'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import ArcIcon from '../../../assets/Arc-Icon.svg'
import CircleIcon from '../../../assets/swap-routers/circle.svg'
import aaveIcon from '../../../assets/protocols/aave.svg'
import vedaIcon from '../../../assets/protocols/veda.svg'
import { getExplorerAddressUrl } from '../../../config/networks/networkRegistry'
import { getTokenIcon } from '../../../config/tokenIcons'
import type { EarnVault } from '../../../services/earnService'
import type { TokenPriceMap } from '../../../services/tokenPriceService'
import { Tooltip } from '../../common/Tooltip'
import { EXPOSURE_RING_COLORS, MiniDonutRing } from './EarnVaultsTable'
import { ProtocolIcon } from './ProtocolIcon'
import {
  formatApyPct,
  formatCompactAmount,
  formatCompactUsdBadge,
  formatPositionAmount,
  formatSignedUsdBadge,
  resolveUsdValue,
  sortEarnPositionRows,
  type EarnPositionRow,
  type EarnPositionSortField,
  type EarnSortDirection,
} from './earnTableConfig'

const POSITIONS_OPEN_STORAGE_KEY = 'arcis:earn-positions-open:v1'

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

export interface EarnPositionsTableProps {
  rows: readonly EarnPositionRow[]
  allVaults: readonly EarnVault[]
  walletConnected: boolean
  tokenPrices?: TokenPriceMap | null
  isLoadingPerformance?: boolean
  claimingVaultAddress?: string | null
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
      { totalUsd: number; hasUnpriced: boolean; vaults: Array<{ vault: EarnVault; usd: number | null }> }
    >()
    for (const v of allVaults) {
      const key = v.curatorName
      const usd = resolveUsdValue(v.totalDeposits, v.asset, tokenPrices, v.assetPriceUsd)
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
  }, [allVaults, tokenPrices])

  const sortedRows = useMemo(
    () => sortEarnPositionRows(rows, { field: sortField, direction: sortDirection }),
    [rows, sortField, sortDirection]
  )

  // Hide entirely when wallet is disconnected or user has no active vault deposits.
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
      data-testid="earn-positions-section"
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
        data-testid="earn-positions-toggle"
        aria-expanded={isOpen}
        aria-controls="earn-positions-panel"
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
            Your Deposits
          </h3>
          <span
            data-testid="earn-positions-count"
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
        <div id="earn-positions-panel" data-testid="earn-positions-table-container" className="overflow-x-auto">
          <table
            data-testid="earn-positions-table"
            className="w-full text-left border-collapse min-w-[860px]"
          >
            <thead style={{ background: '#101424' }}>
              <tr
                className="border-b border-white/[0.08] text-xs"
                style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
              >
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
                const assetIcon =
                  vault.assetLogoUri ??
                  (vault.asset === 'EURC'
                    ? EurcIcon
                    : vault.asset === 'USDC'
                      ? UsdcIcon
                      : getTokenIcon(vault.asset) ?? UsdcIcon)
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
                  cSummary && cSummary.totalUsd > 0
                    ? `${cSummary.hasUnpriced ? '≥ ' : ''}${formatCompactUsdBadge(cSummary.totalUsd)}`
                    : '—'

                const depositUsdLabel = formatCompactUsdBadge(row.depositedUsd)
                const earnedUsdLabel = formatSignedUsdBadge(row.earnedUsd)
                const apy7dColor =
                  vault.apy7d === null
                    ? 'var(--fp-3)'
                    : vault.apy7d < 0
                      ? '#f87171'
                      : 'var(--earned-green)'
                const earnedColor =
                  row.earnedAmount === null
                    ? 'var(--fp-4)'
                    : row.earnedAmount < 0
                      ? '#f87171'
                      : row.earnedAmount > 0
                        ? 'var(--earned-green)'
                        : 'var(--fp-2)'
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
                          {idlePct !== null && <MiniDonutRing pct={idlePct} color="var(--usdc-1)" />}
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
                          ? formatCompactUsdBadge(cUsd)
                          : c.allocatedAmount != null && c.allocatedAmount > 0
                            ? `${formatCompactAmount(c.allocatedAmount)} ${vault.asset}`
                            : c.lltv > 0
                              ? `${Math.round(c.lltv * 100)}% LLTV`
                              : '—'
                      return (
                        <div key={`${row.rowKey}-tt-${c.asset}`} className="flex items-center justify-between gap-4">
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
                        <span className="text-xs font-semibold text-white truncate">{vault.curatorName}</span>
                      </div>
                      <span
                        className="text-xs font-semibold text-white tabular-nums shrink-0"
                        style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                      >
                        {curatorTotalLabel}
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
                              style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-3)' }}
                            >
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
                      <span style={{ color: 'var(--fp-4)' }}>Variable Current</span>
                      <span className="tabular-nums text-white">{formatApyPct(vault.currentApy)}</span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span style={{ color: 'var(--fp-4)' }}>Variable 7d Avg</span>
                      <span className="tabular-nums text-white">{formatApyPct(vault.apy7d)}</span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span style={{ color: 'var(--fp-4)' }}>Variable 30d Avg</span>
                      <span className="tabular-nums text-white">{formatApyPct(vault.apy30d)}</span>
                    </div>
                    {hasWarnings && (
                      <div
                        className="pt-1 border-t border-white/[0.08] text-[10px]"
                        style={{ color: 'var(--secondary-colors--blockstream-gold)' }}
                      >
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
                      <div className="font-medium text-white">Net Earnings (average cost)</div>
                      <div className="tabular-nums" style={{ color: 'var(--fp-3)' }}>
                        Exact: {row.earnedFormatted ?? formatPositionAmount(row.earnedAmount)} {vault.asset}
                      </div>
                      {row.earnedLastIndexedBlock && (
                        <div className="tabular-nums text-[10px]" style={{ color: 'var(--fp-4)', fontFamily: 'var(--fonts--space-mono)' }}>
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
                    role="button"
                    tabIndex={0}
                    aria-label={`Manage ${vault.name} position`}
                    onClick={() => onSelectVault(vault, 'withdraw')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onSelectVault(vault, 'withdraw')
                      }
                    }}
                    className="group border-b border-white/[0.04] last:border-b-0 hover:bg-white/[0.035] transition-colors cursor-pointer focus:outline-none focus-visible:bg-white/[0.06]"
                  >
                    {/* 1. Network */}
                    <td className="py-3.5 pl-5 pr-3">
                      <span
                        title={vault.chain}
                        className="inline-flex items-center justify-center w-7 h-7 rounded-full overflow-hidden ring-1 ring-white/10"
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

                    {/* 3. Deposits */}
                    <td
                      className="py-3.5 px-3 tabular-nums"
                      style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                    >
                      <Tooltip
                        portal
                        content={`Exact: ${row.depositedFormatted} ${vault.asset}`}
                        position="top"
                        align="start"
                        maxWidth={260}
                      >
                        <div>
                          <div className="text-sm font-medium text-white whitespace-nowrap">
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
                              className="inline-block mt-0.5 text-[11px] cursor-help"
                              style={{ color: 'var(--fp-4)' }}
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
                      <Tooltip portal content={curatorTooltip} position="top" maxWidth={300}>
                        <div className="inline-flex items-center gap-1.5" aria-label={vault.curatorName}>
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

                    {/* 5. Exposure */}
                    <td className="py-3.5 px-3">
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
                                  key={`${row.rowKey}-${c.asset}`}
                                  src={icon}
                                  alt={c.asset}
                                  className="w-6 h-6 rounded-full bg-[#141727] ring-2 ring-[#0f1324] object-contain"
                                />
                              ) : (
                                <span
                                  key={`${row.rowKey}-${c.asset}`}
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

                    {/* 6. APY (7d) */}
                    <td
                      className="py-3.5 px-3 text-left tabular-nums text-sm font-semibold whitespace-nowrap"
                      style={{ fontFamily: 'var(--fonts--space-grotesk)', color: apy7dColor }}
                    >
                      <Tooltip portal content={apyTooltip} position="top" align="start" maxWidth={220}>
                        <span className="inline-flex items-center gap-1">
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

                    {/* 7. Earned Interest */}
                    <td
                      className="py-3.5 px-3 tabular-nums whitespace-nowrap"
                      style={{ fontFamily: 'var(--fonts--space-grotesk)', color: earnedColor }}
                    >
                      {isMorpho && isLoadingPerformance && row.earnedAmount === null ? (
                        <div
                          className="space-y-1.5"
                          aria-label="Loading net earnings"
                          data-testid="earned-interest-skeleton"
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
                      ) : (
                        <Tooltip portal content={earnedTooltip} position="top" align="start" maxWidth={260}>
                          {row.earnedAmount !== null ? (
                            <div>
                              <div className="inline-flex items-center gap-2 whitespace-nowrap">
                                <img
                                  src={assetIcon}
                                  alt={vault.asset}
                                  className="w-4 h-4 rounded-full bg-[#141727] shrink-0 object-contain"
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
                        data-testid="earn-position-manage-button"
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
            aria-label={`Actions for ${activeMenuRow.vault.name}`}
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
                onSelectVault(activeMenuRow.vault, 'deposit')
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-white hover:bg-white/[0.07] transition-colors cursor-pointer"
            >
              <ArrowDownLeft size={14} style={{ color: 'var(--purple-1)' }} />
              <span>Deposit</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                closeMenu()
                onSelectVault(activeMenuRow.vault, 'withdraw')
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-white hover:bg-white/[0.07] transition-colors cursor-pointer"
            >
              <ArrowUpRight size={14} style={{ color: 'var(--secondary-colors--sky-sync)' }} />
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
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-white hover:bg-white/[0.07] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Gift size={14} style={{ color: 'var(--earned-green)' }} />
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
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium hover:text-white hover:bg-white/[0.07] transition-colors"
              style={{ color: 'var(--fp-3)' }}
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

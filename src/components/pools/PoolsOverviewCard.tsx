import React from 'react'
import { Info, Layers } from 'lucide-react'
import type { PoolConfig } from '../../config/poolsConfig'
import type { UserPoolPosition } from '../../hooks/usePoolsData'
import type { PriceFeedStatus } from '../../services/tokenPriceService'
import { Tooltip } from '../common/Tooltip'

interface PoolsOverviewCardProps {
  totalTvlUsd: number
  pools?: (PoolConfig & { userPosition?: UserPoolPosition })[]
  totalPoolTxCount?: number
  priceFeedStatus?: PriceFeedStatus
  userTotalDepositedUsd: number
  userTotalClaimableRewardsUsd: number
  dailyYieldGeneratedUsd: number
  walletConnected: boolean
  onClaimAll: () => void
  isClaiming?: boolean
  onOpenCalculator?: () => void
  timeframe?: '24H' | '7D' | '30D'
}

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

const isActiveLivePoolEntry = (pool: PoolConfig): boolean =>
  pool.isLiveOnChain !== false &&
  pool.executionMode !== 'preview' &&
  !pool.paused &&
  (!pool.contractAddress || pool.contractAddress !== ZERO_ADDRESS)

function formatSnapshotAge(updatedAt?: number): string {
  if (!updatedAt || !Number.isFinite(updatedAt)) return 'recently'
  const diffMin = Math.max(0, Math.round((Date.now() - updatedAt) / 60_000))
  if (diffMin < 1) return 'just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.round(diffMin / 60)
  return `${diffHr}h ago`
}

function getPriceSourceBadge(status?: PriceFeedStatus): { label: string; tooltip: string } | null {
  if (!status || status.source === 'live_oracle') return null
  if (status.source === 'redis_snapshot') {
    const age = formatSnapshotAge(status.snapshotUpdatedAt)
    return {
      label: 'Cached Oracle',
      tooltip: `Live price oracle is temporarily unavailable. Valuations use the last verified Redis snapshot (${age}).`,
    }
  }
  if (status.source === 'onchain_spot') {
    return {
      label: 'On-Chain Spot',
      tooltip: 'Live price oracle is unavailable. Valuations are estimated from live on-chain Arc USDC pool reserves.',
    }
  }
  return {
    label: 'Fallback Price',
    tooltip: 'Live price oracle and pool spot reserves are unavailable. Valuations use static fallback prices.',
  }
}

export const PoolsOverviewCard: React.FC<PoolsOverviewCardProps> = ({
  totalTvlUsd,
  pools = [],
  totalPoolTxCount,
  priceFeedStatus,
  userTotalClaimableRewardsUsd,
}) => {
  const priceSourceBadge = getPriceSourceBadge(priceFeedStatus)
  const activeEntries = pools.filter(isActiveLivePoolEntry)

  // Aggregate live 24h volume from active on-chain pools
  const liveVolume24h = activeEntries.reduce((acc, p) => acc + (p.volume24hUsd || 0), 0)
  const displayVolume24h = liveVolume24h

  // Derived 24h fees from each active pool's on-chain swapFeeBps (via feeTierPercent)
  const liveFees24h = activeEntries.reduce((acc, p) => {
    const feeTier = typeof p.feeTierPercent === 'number' && p.feeTierPercent > 0 ? p.feeTierPercent / 100 : 0
    return acc + (p.volume24hUsd || 0) * feeTier
  }, 0)
  const displayFees24h = liveFees24h

  // Active live AMM liquidity pools only (excludes vaults, paused, preview, and undeployed entries)
  const poolCount = activeEntries.filter((p) => p.category !== 'vault').length

  // Real on-chain verified transaction counter across all Arc pools & vaults
  const txCount = typeof totalPoolTxCount === 'number' && totalPoolTxCount >= 0
    ? totalPoolTxCount.toLocaleString('en-US')
    : '0'

  // Format TVL display from on-chain state
  const effectiveTvl = totalTvlUsd || activeEntries.reduce((acc, p) => acc + (p.tvlUsd || 0), 0)
  const formatTvlString = (val: number): string => {
    if (val <= 0) return '$0.00'
    if (val >= 1_000_000) {
      return `$${(val / 1_000_000).toFixed(2)}M`
    }
    if (val >= 1_000) {
      return `$${(val / 1_000).toFixed(2)}K`
    }
    return `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }

  // Format currency helpers for sub-stats
  const formatCompactUsd = (val: number): string => {
    if (val >= 1_000_000) {
      return `$${(val / 1_000_000).toFixed(2)}M`
    }
    if (val >= 1_000) {
      return `$${(val / 1_000).toFixed(2)}K`
    }
    return `$${val.toFixed(2)}`
  }

  return (
    <div
      className="relative flex flex-col justify-between p-5 sm:p-6 rounded-[28px] overflow-hidden transition-all duration-300 w-full h-full"
      style={{
        background: 'linear-gradient(145deg, rgba(20, 24, 40, 0.92) 0%, rgba(15, 18, 32, 0.95) 60%, rgba(10, 12, 22, 0.98) 100%)',
        backdropFilter: 'blur(28px)',
        WebkitBackdropFilter: 'blur(28px)',
        border: '1px solid rgba(255, 255, 255, 0.08)',
        boxShadow: '0 0 0 1px rgba(255, 255, 255, 0.04), 0 24px 50px -12px rgba(0, 0, 0, 0.6)',
        fontFamily: 'var(--font-app)',
      }}
    >
      {/* Top Ambient Light Accent */}
      <div
        className="pointer-events-none absolute -top-20 -left-16 w-56 h-56 rounded-full blur-3xl opacity-20"
        style={{
          background: 'radial-gradient(circle, rgba(152, 150, 255, 0.4) 0%, rgba(99, 102, 241, 0.15) 60%, transparent 80%)',
        }}
      />

      {/* ── Top Section: Title & Big TVL ── */}
      <div className="relative z-10 flex flex-col">
        {/* Title */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl flex items-center justify-center bg-white/[0.04] border border-white/[0.08] text-[var(--purple-1)] shadow-inner shrink-0">
              <Layers className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2
              className="text-xl sm:text-2xl font-semibold text-white tracking-tight"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Pools &amp; Vaults
            </h2>
          </div>
          {priceSourceBadge && (
            <Tooltip content={priceSourceBadge.tooltip} position="top" align="end">
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium tracking-wide cursor-help shrink-0"
                style={{
                  fontFamily: 'var(--fonts--space-mono, monospace)',
                  color: 'var(--purple-1)',
                  background: 'rgba(152, 150, 255, 0.10)',
                  border: '1px solid rgba(152, 150, 255, 0.25)',
                }}
              >
                <Info size={11} />
                <span>{priceSourceBadge.label}</span>
              </span>
            </Tooltip>
          )}
        </div>

        {/* Subtitle / Label */}
        <span className="text-[11px] sm:text-xs font-medium text-[var(--fp-4)] uppercase tracking-wider mt-3.5">
          Total Value Locked
        </span>

        {/* Main TVL Value */}
        <div className="mt-2 flex items-baseline gap-2">
          <span
            className="text-3xl sm:text-4xl font-bold text-white tracking-tight tabular-nums"
            style={{ fontFamily: 'var(--fonts--space-grotesk, var(--font-app))' }}
          >
            {formatTvlString(effectiveTvl)}
          </span>
        </div>
      </div>

      {/* ── Middle / Bottom: 2x2 Sub-Stats Grid ── */}
      <div className="relative z-10 grid grid-cols-2 gap-3.5 sm:gap-4 pt-5 mt-5 border-t border-white/[0.06]">
        {/* 24h Volume */}
        <div className="flex flex-col">
          <span className="text-xs text-[var(--fp-4)] font-medium">24h Volume</span>
          <span className="text-base sm:text-lg font-bold text-white mt-1 tabular-nums">
            {formatCompactUsd(displayVolume24h)}
          </span>
        </div>

        {/* 24h Fees */}
        <div className="flex flex-col">
          <span className="text-xs text-[var(--fp-4)] font-medium">24h Fees</span>
          <span className="text-base sm:text-lg font-bold text-white mt-1 tabular-nums">
            {formatCompactUsd(displayFees24h)}
          </span>
        </div>

        {/* Pools */}
        <div className="flex flex-col">
          <span className="text-xs text-[var(--fp-4)] font-medium">Pools</span>
          <span className="text-base sm:text-lg font-bold text-white mt-1 tabular-nums">
            {poolCount}
          </span>
        </div>

        {/* Transactions (Verified On-Chain Total) */}
        <div className="flex flex-col">
          <div className="flex items-center gap-1">
            <span className="text-xs text-[var(--fp-4)] font-medium">Total Txns</span>
            <Tooltip
              content="Total verified on-chain transactions across all Arc liquidity pools & vaults (Swaps, Deposits, Withdrawals, Harvests)"
              position="top"
              align="center"
            >
              <span className="cursor-help text-[11px] text-[var(--fp-4)]/70 hover:text-white transition-colors">
                ⓘ
              </span>
            </Tooltip>
          </div>
          <span className="text-base sm:text-lg font-bold text-white mt-1 tabular-nums">
            {txCount}
          </span>
        </div>
      </div>
    </div>
  )
}

export default PoolsOverviewCard

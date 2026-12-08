// src/components/pools/mainnet/MainnetEarnView.tsx
// Institutional Arc Mainnet Earn catalog powered by Circle App Kit (Morpho & Veda vaults).

import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import { useEarnVaults } from '../../../hooks/useEarnVaults'
import type { EarnVault } from '../../../services/earnService'
import EarnActionModal from './EarnActionModal'

export interface MainnetEarnViewProps {
  walletAddress: string
  walletConnected: boolean
  provider?: unknown
  authSource?: 'passkey' | 'ucw' | 'evm' | null
}

function formatCompactUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0.00'
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`
  return `$${value.toFixed(2)}`
}

function formatApyPct(decimalApy: number | null): string {
  if (decimalApy === null || !Number.isFinite(decimalApy)) return '—'
  return `${(decimalApy * 100).toFixed(2)}%`
}

export default function MainnetEarnView({
  walletAddress,
  walletConnected,
  provider,
  authSource,
}: MainnetEarnViewProps) {
  const { vaults, positions, isLoadingVaults, isFetchingVaults, error, refresh } = useEarnVaults(
    walletAddress,
    true
  )

  const [assetFilter, setAssetFilter] = useState<'ALL' | 'USDC' | 'EURC'>('ALL')
  const [protocolFilter, setProtocolFilter] = useState<'ALL' | 'MORPHO' | 'VEDA'>('ALL')
  const [sortBy, setSortBy] = useState<'tvl' | 'apy' | 'positions'>('tvl')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedVault, setSelectedVault] = useState<EarnVault | null>(null)

  const summary = useMemo(() => {
    let totalTvl = 0
    let userTotalDeposited = 0
    let weightedApyNumerator = 0
    let activePositionsCount = 0

    for (const v of vaults) {
      totalTvl += v.totalDeposits
      const pos = positions[v.vaultAddress.toLowerCase()]
      if (pos && pos.assetsNumber > 0) {
        userTotalDeposited += pos.assetsNumber
        weightedApyNumerator += pos.assetsNumber * v.currentApy
        activePositionsCount += 1
      }
    }

    const avgUserApy = userTotalDeposited > 0 ? weightedApyNumerator / userTotalDeposited : null
    const topApy = vaults.reduce((max, v) => Math.max(max, v.currentApy), 0)

    return { totalTvl, userTotalDeposited, avgUserApy, topApy, activePositionsCount }
  }, [vaults, positions])

  const filteredVaults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = vaults.filter((v) => {
      if (assetFilter !== 'ALL' && v.asset !== assetFilter) return false
      if (protocolFilter !== 'ALL' && v.protocol !== protocolFilter) return false
      if (q) {
        const hay = `${v.name} ${v.curatorName} ${v.protocol} ${v.asset}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    return [...list].sort((a, b) => {
      if (sortBy === 'positions') {
        const posA = positions[a.vaultAddress.toLowerCase()]?.assetsNumber ?? 0
        const posB = positions[b.vaultAddress.toLowerCase()]?.assetsNumber ?? 0
        if (Math.abs(posB - posA) > 1e-6) return posB - posA
      }
      if (sortBy === 'apy') {
        if (Math.abs(b.currentApy - a.currentApy) > 1e-6) return b.currentApy - a.currentApy
      }
      return b.totalDeposits - a.totalDeposits
    })
  }, [vaults, positions, assetFilter, protocolFilter, searchQuery, sortBy])

  return (
    <div className="space-y-6">
      {/* Flagship Overview Hero Card */}
      <div className="ub-hero-card">
        <div className="relative z-10">
          <div className="flex items-center justify-between gap-3 flex-wrap mb-5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="arc-eyebrow" style={{ fontSize: 18, color: 'var(--base-colors--white)', fontWeight: 600 }}>
                ARC MAINNET EARN
              </span>
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase"
                style={{
                  fontFamily: 'var(--fonts--space-mono)',
                  letterSpacing: '0.7px',
                  color: 'var(--earned-green)',
                  background: 'rgba(1, 208, 98, 0.12)',
                  border: '1px solid rgba(1, 208, 98, 0.35)',
                }}
              >
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--earned-green)' }} />
                Circle App Kit · Non-Custodial
              </span>
            </div>

            <button
              type="button"
              onClick={() => void refresh()}
              disabled={isFetchingVaults}
              className="ub-action-btn inline-flex items-center gap-1.5 text-xs cursor-pointer"
              aria-label="Refresh Earn vaults"
            >
              <RefreshCw size={13} className={isFetchingVaults ? 'arcis-spin' : ''} />
              <span>Sync Vaults</span>
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl p-4" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
              <div className="text-[11px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                Total Vault TVL
              </div>
              <div className="text-2xl sm:text-3xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                {isLoadingVaults ? '…' : formatCompactUsd(summary.totalTvl)}
              </div>
            </div>

            <div className="rounded-2xl p-4" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
              <div className="text-[11px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                Your Earn Balance
              </div>
              <div className="text-2xl sm:text-3xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                {walletConnected ? formatCompactUsd(summary.userTotalDeposited) : '—'}
              </div>
            </div>

            <div className="rounded-2xl p-4" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
              <div className="text-[11px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                Top Live APY
              </div>
              <div className="text-2xl sm:text-3xl font-medium mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--earned-green)' }}>
                {isLoadingVaults ? '…' : formatApyPct(summary.topApy)}
              </div>
            </div>

            <div className="rounded-2xl p-4" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
              <div className="text-[11px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                Curated Vaults
              </div>
              <div className="text-2xl sm:text-3xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                {isLoadingVaults ? '…' : vaults.length}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Asset filter */}
          <div className="flex items-center p-0.5 rounded-full" style={{ background: 'rgba(255, 255, 255, 0.035)', border: '1px solid rgba(255, 255, 255, 0.07)' }}>
            {(['ALL', 'USDC', 'EURC'] as const).map((asset) => {
              const active = assetFilter === asset
              return (
                <button
                  key={asset}
                  type="button"
                  onClick={() => setAssetFilter(asset)}
                  className="px-3 py-1 rounded-full text-xs font-medium transition-all cursor-pointer"
                  style={{
                    color: active ? '#ffffff' : 'var(--fp-3)',
                    background: active ? 'rgba(152, 150, 255, 0.22)' : 'transparent',
                    border: active ? '1px solid rgba(152, 150, 255, 0.35)' : '1px solid transparent',
                  }}
                >
                  {asset === 'ALL' ? 'All Assets' : asset}
                </button>
              )
            })}
          </div>

          {/* Protocol filter */}
          <div className="flex items-center p-0.5 rounded-full" style={{ background: 'rgba(255, 255, 255, 0.035)', border: '1px solid rgba(255, 255, 255, 0.07)' }}>
            {(['ALL', 'MORPHO', 'VEDA'] as const).map((proto) => {
              const active = protocolFilter === proto
              return (
                <button
                  key={proto}
                  type="button"
                  onClick={() => setProtocolFilter(proto)}
                  className="px-3 py-1 rounded-full text-xs font-medium transition-all cursor-pointer"
                  style={{
                    color: active ? '#ffffff' : 'var(--fp-3)',
                    background: active ? 'rgba(152, 150, 255, 0.22)' : 'transparent',
                    border: active ? '1px solid rgba(152, 150, 255, 0.35)' : '1px solid transparent',
                  }}
                >
                  {proto === 'ALL' ? 'All Protocols' : proto === 'MORPHO' ? 'Morpho' : 'Veda'}
                </button>
              )
            })}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
          <div className="relative flex-1 sm:w-56">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search curator or vault…"
              className="w-full pl-8 pr-3 py-1.5 rounded-full text-xs text-white placeholder-slate-400 focus:outline-none"
              style={{ background: 'rgba(15, 17, 26, 0.75)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
            />
          </div>

          <select
            aria-label="Sort vaults"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'tvl' | 'apy' | 'positions')}
            className="px-3 py-1.5 rounded-full text-xs text-white focus:outline-none cursor-pointer"
            style={{ background: 'rgba(15, 17, 26, 0.9)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
          >
            <option value="tvl">Sort: Highest TVL</option>
            <option value="apy">Sort: Highest APY</option>
            <option value="positions">Sort: My Positions</option>
          </select>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 p-4 rounded-2xl text-xs"
          style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#f87171' }}
        >
          <div className="flex items-center gap-2">
            <AlertTriangle size={15} />
            <span>Could not load Arc Mainnet Earn vaults: {error}</span>
          </div>
          <button type="button" onClick={() => void refresh()} className="ub-action-btn text-xs cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {/* Vault Grid */}
      {isLoadingVaults ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="arc-card p-5 h-48 animate-pulse opacity-60" />
          ))}
        </div>
      ) : filteredVaults.length === 0 ? (
        <div className="arc-card p-10 text-center text-sm" style={{ color: 'var(--fp-3)' }}>
          No institutional vaults match your current filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredVaults.map((vault) => {
            const pos = positions[vault.vaultAddress.toLowerCase()]
            const userDeposited = pos?.assetsNumber ?? 0
            const assetIcon = vault.asset === 'EURC' ? EurcIcon : UsdcIcon
            const isVeda = vault.protocol === 'VEDA'
            const topCollateral = vault.collateral.filter((c) => c.asset.toLowerCase() !== 'idle').slice(0, 2)

            return (
              <div
                key={vault.vaultAddress}
                className="arc-card p-5 flex flex-col justify-between gap-4 transition-all duration-200 hover:border-indigo-400/40"
              >
                <div>
                  {/* Card Top Row */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img src={assetIcon} alt={vault.asset} className="w-10 h-10 rounded-full shrink-0" />
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold text-white truncate" style={{ fontFamily: 'var(--font-display)' }}>
                          {vault.name}
                        </h3>
                        <p className="text-xs truncate" style={{ color: 'var(--fp-3)' }}>
                          {vault.curatorName}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase"
                        style={{
                          fontFamily: 'var(--fonts--space-mono)',
                          color: isVeda ? 'var(--secondary-colors--blockstream-gold)' : 'var(--purple-1)',
                          background: isVeda ? 'rgba(233, 161, 63, 0.14)' : 'rgba(152, 150, 255, 0.14)',
                          border: isVeda ? '1px solid rgba(233, 161, 63, 0.35)' : '1px solid rgba(152, 150, 255, 0.3)',
                        }}
                      >
                        {vault.protocol}
                      </span>
                      {vault.circleGuarded && (
                        <span
                          title="Circle Sentinel / Guarded Vault"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium"
                          style={{
                            color: 'var(--earned-green)',
                            background: 'rgba(1, 208, 98, 0.1)',
                            border: '1px solid rgba(1, 208, 98, 0.25)',
                          }}
                        >
                          <ShieldCheck size={11} />
                          <span>Guarded</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Metrics Row */}
                  <div className="grid grid-cols-3 gap-3 mt-4 pt-4 border-t border-white/[0.06]">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                        Current APY
                      </div>
                      <div className="text-lg font-semibold tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--earned-green)' }}>
                        {formatApyPct(vault.currentApy)}
                      </div>
                      {vault.apy30d !== null && (
                        <div className="text-[10px] tabular-nums" style={{ color: 'var(--fp-4)' }}>
                          30d: {formatApyPct(vault.apy30d)}
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="text-[10px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                        Total TVL
                      </div>
                      <div className="text-lg font-semibold text-white tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        {formatCompactUsd(vault.totalDeposits)}
                      </div>
                      <div className="text-[10px] tabular-nums" style={{ color: 'var(--fp-4)' }}>
                        Liq: {formatCompactUsd(vault.availableLiquidity)}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                        Your Balance
                      </div>
                      <div className="text-lg font-semibold text-white tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        {userDeposited > 0 ? `${userDeposited.toFixed(2)}` : '0.00'}
                      </div>
                      <div className="text-[10px]" style={{ color: 'var(--fp-4)' }}>
                        {vault.asset}
                      </div>
                    </div>
                  </div>

                  {/* Collateral / Protocol Pills */}
                  <div className="flex flex-wrap items-center gap-1.5 mt-3">
                    {topCollateral.map((c) => (
                      <span
                        key={`${vault.vaultAddress}-${c.asset}`}
                        className="px-2 py-0.5 rounded-full text-[10px]"
                        style={{
                          fontFamily: 'var(--fonts--space-mono)',
                          color: 'var(--secondary-colors--sky-sync)',
                          background: 'rgba(172, 198, 233, 0.08)',
                          border: '1px solid rgba(172, 198, 233, 0.16)',
                        }}
                      >
                        {c.asset} · {Math.round(c.lltv * 100)}% LLTV
                      </span>
                    ))}
                    {isVeda && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px]"
                        style={{
                          color: 'var(--secondary-colors--blockstream-gold)',
                          background: 'rgba(233, 161, 63, 0.08)',
                          border: '1px solid rgba(233, 161, 63, 0.22)',
                        }}
                      >
                        <Lock size={10} />
                        <span>Share Lock</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Footer Action */}
                <div className="flex items-center justify-between pt-3 border-t border-white/[0.06]">
                  <span className="text-[11px]" style={{ color: 'var(--fp-4)' }}>
                    Performance Fee: {(vault.performanceFee * 100).toFixed(1)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedVault(vault)}
                    className="ub-action-btn ub-action-btn-primary inline-flex items-center gap-1.5 text-xs cursor-pointer"
                  >
                    <Sparkles size={12} />
                    <span>{userDeposited > 0 ? 'Manage' : 'Deposit'}</span>
                    <ArrowUpRight size={12} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <EarnActionModal
        vault={selectedVault}
        position={selectedVault ? positions[selectedVault.vaultAddress.toLowerCase()] : undefined}
        walletAddress={walletAddress}
        walletConnected={walletConnected}
        provider={provider}
        authSource={authSource}
        onClose={() => setSelectedVault(null)}
        onSuccess={() => void refresh()}
      />
    </div>
  )
}

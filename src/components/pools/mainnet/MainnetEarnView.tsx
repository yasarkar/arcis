// src/components/pools/mainnet/MainnetEarnView.tsx
// Institutional Arc Mainnet Earn catalog powered by Circle App Kit (Morpho & Veda vaults).

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { useEarnVaults } from '../../../hooks/useEarnVaults'
import { useLiveTokenPrices } from '../../../hooks/useLiveTokenPrices'
import { useWalletTestnetBalances } from '../../../hooks/useWalletTestnetBalances'
import { fetchAaveUserSupplies, type AaveUserSupply } from '../../../services/aaveV4Service'
import type { EarnVault } from '../../../services/earnService'
import EarnActionModal from './EarnActionModal'
import EarnVaultsTable from './EarnVaultsTable'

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
  const { vaults, positions, isLoadingVaults, isFetchingVaults, lastUpdatedAt, error, refresh } = useEarnVaults(
    walletAddress,
    true
  )
  const { data: tokenPrices } = useLiveTokenPrices()
  const { walletBalances } = useWalletTestnetBalances(walletAddress, {
    tokens: ['USDC', 'EURC'],
    enabled: walletConnected && Boolean(walletAddress),
    networkMode: 'mainnet',
  })

  const [selectedVault, setSelectedVault] = useState<EarnVault | null>(null)

  const aaveSuppliesQuery = useQuery({
    queryKey: ['aaveUserSupplies', 'mainnet', 'Arc', walletAddress.toLowerCase()],
    queryFn: () => fetchAaveUserSupplies(walletAddress),
    enabled: walletConnected && Boolean(walletAddress),
    staleTime: 15_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  })

  const aaveSupplyByReserveId = useMemo(() => {
    const map = new Map<string, AaveUserSupply>()
    for (const s of aaveSuppliesQuery.data ?? []) {
      map.set(s.reserveId, s)
    }
    return map
  }, [aaveSuppliesQuery.data])

  const handleSelectVault = (vault: EarnVault) => {
    setSelectedVault(vault)
  }

  const refreshAll = async () => {
    await Promise.allSettled([
      refresh(),
      walletConnected && walletAddress ? aaveSuppliesQuery.refetch() : Promise.resolve(),
    ])
  }

  const walletAssetBalances = useMemo<Record<string, number>>(() => {
    const arc = walletBalances.Arc
    if (!arc) return {} as Record<string, number>
    return {
      USDC: Number.parseFloat(String(arc.usdc ?? '0')) || 0,
      EURC: Number.parseFloat(String(arc.eurc ?? '0')) || 0,
    }
  }, [walletBalances.Arc])

  const summary = useMemo(() => {
    let totalTvl = 0
    let userTotalDeposited = 0
    let weightedApyNumerator = 0
    let activePositionsCount = 0

    for (const v of vaults) {
      const depositUsd =
        typeof v.assetPriceUsd === 'number' && Number.isFinite(v.assetPriceUsd) && v.assetPriceUsd > 0
          ? v.totalDeposits * v.assetPriceUsd
          : v.totalDeposits
      totalTvl += depositUsd
      if (v.protocol.toUpperCase() === 'AAVE') {
        const aavePos = v.aaveReserveId ? aaveSupplyByReserveId.get(v.aaveReserveId) : undefined
        if (aavePos && aavePos.balance > 0) {
          const usdVal = aavePos.balanceUsd ?? (v.assetPriceUsd ? aavePos.balance * v.assetPriceUsd : aavePos.balance)
          userTotalDeposited += usdVal
          weightedApyNumerator += usdVal * v.currentApy
          activePositionsCount += 1
        }
        continue
      }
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
  }, [vaults, positions, aaveSupplyByReserveId])

  return (
    <div className="space-y-6">
      {/* Flagship Overview Hero Card */}
      <div className="ub-hero-card">
        <div className="relative z-10">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-5">
            <div>
              <span className="arc-eyebrow" style={{ color: 'var(--secondary-colors--sky-sync)' }}>
                ARC MAINNET · EARN &amp; BORROW
              </span>
              <h2 className="text-2xl sm:text-3xl font-semibold text-white mt-1 tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
                Earn Vaults
              </h2>
            </div>

            <div className="flex items-center gap-2.5 sm:ml-auto shrink-0">
              <span
                className="text-[11px] tabular-nums"
                style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
                title={lastUpdatedAt ? `Last synced ${new Date(lastUpdatedAt).toLocaleTimeString()}` : 'Auto-refreshes every 60s while this tab is active'}
              >
                Auto · 60s
              </span>
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={isFetchingVaults}
                className="ub-action-btn inline-flex items-center gap-1.5 text-xs cursor-pointer"
                aria-label="Refresh Earn vaults"
                title="Refresh now (bypasses server cache at most once every 15s)"
              >
                <RefreshCw size={13} className={isFetchingVaults ? 'arcis-spin' : ''} />
                <span>Sync Vaults</span>
              </button>
            </div>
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

      {/* Interactive Morpho-style Vaults Table */}
      <EarnVaultsTable
        vaults={vaults}
        positions={positions}
        walletConnected={walletConnected}
        walletAssetBalances={walletAssetBalances}
        tokenPrices={tokenPrices}
        isLoading={isLoadingVaults}
        onSelectVault={handleSelectVault}
      />

      <EarnActionModal
        vault={selectedVault}
        position={selectedVault ? positions[selectedVault.vaultAddress.toLowerCase()] : undefined}
        aaveSupplyPosition={
          selectedVault?.protocol.toUpperCase() === 'AAVE' && selectedVault.aaveReserveId
            ? aaveSupplyByReserveId.get(selectedVault.aaveReserveId)
            : undefined
        }
        walletAddress={walletAddress}
        walletConnected={walletConnected}
        provider={provider}
        authSource={authSource}
        onClose={() => setSelectedVault(null)}
        onSuccess={() => void refreshAll()}
      />
    </div>
  )
}

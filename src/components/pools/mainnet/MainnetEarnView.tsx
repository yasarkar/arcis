// src/components/pools/mainnet/MainnetEarnView.tsx
// Institutional Arc Mainnet Earn catalog powered by Circle App Kit (Morpho & Veda vaults).

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { formatUnits } from 'viem'
import { useEarnVaults } from '../../../hooks/useEarnVaults'
import { useLiveTokenPrices } from '../../../hooks/useLiveTokenPrices'
import { useWalletTestnetBalances } from '../../../hooks/useWalletTestnetBalances'
import { fetchAaveUserSupplies, type AaveUserSupply } from '../../../services/aaveV4Service'
import {
  executeEarnClaimRewards,
  fetchMorphoPositionPerformances,
  type EarnVault,
} from '../../../services/earnService'
import { formatBroadcastErrorMessage, normalizeAppError } from '../../../utils/errorNormalizer'
import { addTransaction } from '../../../utils/history'
import { useBroadcast } from '../../BroadcastNotification'
import EarnActionModal from './EarnActionModal'
import EarnPositionsTable from './EarnPositionsTable'
import EarnVaultsTable from './EarnVaultsTable'
import { formatApyPct, resolveUsdValue, type EarnPositionRow } from './earnTableConfig'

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

  const { addBroadcast, updateBroadcast } = useBroadcast()
  const [selectedVault, setSelectedVault] = useState<EarnVault | null>(null)
  const [selectedAction, setSelectedAction] = useState<'deposit' | 'withdraw'>('deposit')
  const [claimingVaultAddress, setClaimingVaultAddress] = useState<string | null>(null)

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

  const activeMorphoVaultAddresses = useMemo(
    () =>
      vaults
        .filter((v) => {
          if (v.protocol.toUpperCase() !== 'MORPHO') return false
          const pos = positions[v.vaultAddress.toLowerCase()]
          return Boolean(pos && pos.assetsNumber > 0)
        })
        .map((v) => v.vaultAddress.toLowerCase())
        .sort(),
    [vaults, positions]
  )

  const morphoPerfQuery = useQuery({
    queryKey: [
      'morphoPositionPerformance',
      'mainnet',
      'Arc',
      walletAddress.toLowerCase(),
      activeMorphoVaultAddresses.join(','),
    ],
    queryFn: () => fetchMorphoPositionPerformances(walletAddress, activeMorphoVaultAddresses),
    enabled: walletConnected && Boolean(walletAddress) && activeMorphoVaultAddresses.length > 0,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  })

  const handleSelectVault = (vault: EarnVault, initialAction: 'deposit' | 'withdraw' = 'deposit') => {
    setSelectedAction(initialAction)
    setSelectedVault(vault)
  }

  const handleClaimRewards = async (vault: EarnVault) => {
    if (claimingVaultAddress) return
    if (authSource !== 'evm' || !provider) {
      addBroadcast({
        type: 'pool',
        title: 'Wallet Required',
        status: 'failed',
        badgeText: 'Action Needed',
        message: 'Connect an EVM browser wallet to claim Earn rewards.',
      })
      return
    }
    setClaimingVaultAddress(vault.vaultAddress.toLowerCase())
    const toastId = addBroadcast({
      type: 'pool',
      title: `Claiming ${vault.name} Rewards`,
      status: 'pending',
      badgeText: 'Pending',
      message: 'Confirm the transaction in your wallet to claim accrued rewards.',
    })
    try {
      const res = await executeEarnClaimRewards({
        provider,
        vaultAddress: vault.vaultAddress,
        chain: 'Arc',
      })
      addTransaction({
        type: 'harvest',
        txHash: res.txHash,
        amount: '0',
        tokenSymbol: vault.asset,
        sourceChain: 'Arc',
        poolName: `${vault.name} Rewards`,
        userAddress: walletAddress,
        status: 'success',
      })
      updateBroadcast(toastId, {
        title: `Claimed ${vault.name} Rewards`,
        status: 'success',
        badgeText: 'Confirmed',
        message: 'Accrued rewards were sent to your wallet.',
        details: {
          tokenSymbol: vault.asset,
          poolName: `${vault.name} (${vault.protocol})`,
          network: 'Arc',
          networkMode: 'mainnet',
          ...(res.txHash ? { txHash: res.txHash, explorerUrl: res.explorerUrl } : {}),
        },
      })
      await refreshAll()
    } catch (err: unknown) {
      const normalized = normalizeAppError(err)
      updateBroadcast(toastId, {
        title: normalized.isCanceled ? 'Claim Canceled' : 'Claim Failed',
        status: normalized.isCanceled ? 'canceled' : 'failed',
        badgeText: normalized.isCanceled ? 'Canceled' : 'Failed',
        message: formatBroadcastErrorMessage(normalized),
      })
    } finally {
      setClaimingVaultAddress(null)
    }
  }

  const refreshAll = async () => {
    await Promise.allSettled([
      refresh(),
      walletConnected && walletAddress ? aaveSuppliesQuery.refetch() : Promise.resolve(),
      walletConnected && walletAddress && activeMorphoVaultAddresses.length > 0
        ? morphoPerfQuery.refetch()
        : Promise.resolve(),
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

  const positionRows = useMemo<EarnPositionRow[]>(() => {
    if (!walletConnected) return []
    const perfMap = morphoPerfQuery.data ?? {}
    const out: EarnPositionRow[] = []

    for (const v of vaults) {
      const protocolUpper = v.protocol.toUpperCase()
      if (protocolUpper === 'AAVE') {
        const aavePos = v.aaveReserveId ? aaveSupplyByReserveId.get(v.aaveReserveId) : undefined
        if (aavePos && aavePos.balance > 0) {
          const depositedUsd =
            aavePos.balanceUsd !== null && Number.isFinite(aavePos.balanceUsd)
              ? aavePos.balanceUsd
              : resolveUsdValue(aavePos.balance, v.asset, tokenPrices, v.assetPriceUsd)
          out.push({
            rowKey: v.id ?? v.vaultAddress,
            vault: v,
            depositedAmount: aavePos.balance,
            depositedFormatted: aavePos.balanceFormatted,
            depositedUsd,
            earnedAmount: null,
            earnedFormatted: null,
            earnedUsd: null,
            earnedSource: 'unavailable',
            earnedLastIndexedBlock: null,
            accruedRewards: [],
          })
        }
        continue
      }

      const pos = positions[v.vaultAddress.toLowerCase()]
      if (!pos || pos.assetsNumber <= 0) continue

      const depositedUsd = resolveUsdValue(pos.assetsNumber, v.asset, tokenPrices, v.assetPriceUsd)
      const perf = protocolUpper === 'MORPHO' ? perfMap[v.vaultAddress.toLowerCase()] : null
      let earnedAmount: number | null = null
      let earnedFormatted: string | null = null
      let earnedUsd: number | null = null
      let earnedSource: 'morpho-rest' | 'unavailable' = 'unavailable'
      let earnedLastIndexedBlock: string | null = null

      if (perf?.netEarningsAssets && /^-?\d+$/.test(perf.netEarningsAssets)) {
        const formatted = formatUnits(BigInt(perf.netEarningsAssets), v.assetDecimals)
        const parsed = Number.parseFloat(formatted)
        if (Number.isFinite(parsed)) {
          earnedAmount = parsed
          earnedFormatted = formatted
          earnedUsd = resolveUsdValue(parsed, v.asset, tokenPrices, v.assetPriceUsd)
          earnedSource = 'morpho-rest'
          earnedLastIndexedBlock = perf.lastIndexedBlock
        }
      }

      out.push({
        rowKey: v.id ?? v.vaultAddress,
        vault: v,
        depositedAmount: pos.assetsNumber,
        depositedFormatted: pos.assetsFormatted,
        depositedUsd,
        earnedAmount,
        earnedFormatted,
        earnedUsd,
        earnedSource,
        earnedLastIndexedBlock,
        accruedRewards: pos.accruedRewards,
      })
    }

    return out
  }, [walletConnected, vaults, positions, aaveSupplyByReserveId, tokenPrices, morphoPerfQuery.data])

  const summary = useMemo(() => {
    let totalTvl = 0
    for (const v of vaults) {
      const depositUsd = resolveUsdValue(v.totalDeposits, v.asset, tokenPrices, v.assetPriceUsd)
      if (depositUsd !== null) totalTvl += depositUsd
    }

    let userTotalDeposited = 0
    let userHasUnpriced = false
    let pricedCount = 0
    for (const row of positionRows) {
      if (row.depositedUsd !== null && Number.isFinite(row.depositedUsd)) {
        userTotalDeposited += row.depositedUsd
        pricedCount += 1
      } else {
        userHasUnpriced = true
      }
    }

    const topApy = vaults.reduce((max, v) => Math.max(max, v.currentApy), 0)

    return {
      totalTvl,
      userTotalDeposited,
      userHasUnpriced,
      hasPricedUserDeposit: pricedCount > 0,
      topApy,
      activePositionsCount: positionRows.length,
    }
  }, [vaults, positionRows, tokenPrices])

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
                onClick={() => void refreshAll()}
                disabled={isFetchingVaults || aaveSuppliesQuery.isFetching || morphoPerfQuery.isFetching}
                className="ub-action-btn inline-flex items-center gap-1.5 text-xs cursor-pointer"
                aria-label="Refresh Earn vaults"
                title="Refresh now (bypasses server cache at most once every 15s)"
              >
                <RefreshCw
                  size={13}
                  className={
                    isFetchingVaults || aaveSuppliesQuery.isFetching || morphoPerfQuery.isFetching
                      ? 'arcis-spin'
                      : ''
                  }
                />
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
                {!walletConnected
                  ? '—'
                  : summary.activePositionsCount === 0
                    ? '$0.00'
                    : !summary.hasPricedUserDeposit
                      ? '—'
                      : `${summary.userHasUnpriced ? '≥ ' : ''}${formatCompactUsd(summary.userTotalDeposited)}`}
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

      {/* Collapsible Active Vault Positions (shown only when user has >= 1 deposit) */}
      <EarnPositionsTable
        rows={positionRows}
        allVaults={vaults}
        walletConnected={walletConnected}
        tokenPrices={tokenPrices}
        isLoadingPerformance={morphoPerfQuery.isLoading}
        claimingVaultAddress={claimingVaultAddress}
        onSelectVault={(vault, initialAction) => handleSelectVault(vault, initialAction)}
        onClaimRewards={(vault) => void handleClaimRewards(vault)}
      />

      {/* Interactive Morpho-style Vaults Table */}
      <EarnVaultsTable
        vaults={vaults}
        positions={positions}
        walletConnected={walletConnected}
        walletAssetBalances={walletAssetBalances}
        tokenPrices={tokenPrices}
        isLoading={isLoadingVaults}
        onSelectVault={(vault) => handleSelectVault(vault, 'deposit')}
      />

      <EarnActionModal
        vault={selectedVault}
        initialAction={selectedAction}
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

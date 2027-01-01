import { usePoolIndexing, useTransactionBlock } from '../../../hooks/usePoolIndexing'
import { poolWallet } from '../../../services/poolWallet'
import { hasMorphoConsent, MorphoConsent } from './MorphoConsent'
import { aaveSupplyVault } from './aavePositions'
// src/components/pools/mainnet/MainnetEarnView.tsx
// Institutional Arc Mainnet Earn catalog powered by Circle App Kit (Morpho & Veda vaults).

import { positionState } from "./PositionStatus"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PoolsPrefillIntent } from '../../../types/marketplace'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { formatUnits } from 'viem'
import { useEarnVaults } from '../../../hooks/useEarnVaults'
import { useLiveTokenPrices } from '../../../hooks/useLiveTokenPrices'
import { useCatalogBalances } from '../../../hooks/useCatalogBalances'
import { fetchAaveUserPositions, type AaveUserSupply } from '../../../services/aaveV4Service'
import {
  executeEarnClaimRewards,
  fetchMorphoPositionPerformances,
  type EarnVault,
} from '../../../services/earnService'
import { formatBroadcastErrorMessage, normalizeAppError } from '../../../utils/errorNormalizer'
import { recordRewardClaim } from '../../../services/poolReceipt'
import { useBroadcast } from '../../BroadcastNotification'
import { CatalogSourcesNotice } from './CatalogNotice'
import EarnActionModal from './EarnActionModal'
import EarnPositionsTable from './EarnPositionsTable'
import EarnVaultsTable from './EarnVaultsTable'
import { formatApyPct, formatCompactUsd, formatProtocolLabel, resolveUsdValue, type EarnPositionRow } from './earnTableConfig'

export interface MainnetEarnViewProps {
  initialReserve?: string
  initialPrefill?: (PoolsPrefillIntent & { nonce: number }) | null
  walletAddress: string
  walletConnected: boolean
  provider?: unknown
  authSource?: 'passkey' | 'ucw' | 'evm' | null
}

function vaultKey(vault: EarnVault) {
  return `${vault.protocol}:${vault.aaveReserveId ?? vault.id ?? vault.vaultAddress}`
}

function EarnIndexWatcher({
  txHash,
  lastIndexedBlock,
  stale,
  onIndexed,
}: {
  txHash: `0x${string}`
  lastIndexedBlock?: string | null
  stale?: boolean
  onIndexed: () => void
}) {
  const txBlock = useTransactionBlock(txHash)
  useEffect(() => {
    if (
      !stale &&
      txBlock.data &&
      lastIndexedBlock &&
      /^\d+$/.test(lastIndexedBlock) &&
      BigInt(lastIndexedBlock) >= BigInt(txBlock.data)
    ) {
      onIndexed()
    }
  }, [txBlock.data, lastIndexedBlock, stale, onIndexed])
  return null
}

export default function MainnetEarnView({
  initialReserve,
  initialPrefill,
  walletAddress,
  walletConnected,
  provider,
  authSource,
}: MainnetEarnViewProps) {
  const { personal, vaults, positions, isLoadingVaults, isFetchingVaults, lastUpdatedAt, sources, error, refresh } = useEarnVaults(
    walletAddress,
    true,
    authSource === 'evm' ? provider : undefined
  )
  const prices = useLiveTokenPrices('Arc')
  const tokenPrices = prices.data
  const indexing = usePoolIndexing(walletAddress, 'earn')
  const pendingVaultAddresses = useMemo(() => Object.keys(indexing.pending), [indexing.pending])
  const balances = useCatalogBalances(walletAddress, walletConnected,
    vaults.filter(v => v.chain === 'Arc').map(v => ({ address: v.assetAddress, decimals: v.assetDecimals })))

  const { addBroadcast, updateBroadcast } = useBroadcast()
  const [selection, setSelectedVault] = useState<string | null>(initialReserve ? 'AAVE:' + initialReserve : null)
  const [session, setSession] = useState({ walletAddress, walletConnected, provider, authSource })
  useLayoutEffect(() => {
    if (session.walletAddress !== walletAddress || session.walletConnected !== walletConnected ||
        session.provider !== provider || session.authSource !== authSource) {
      setSelectedVault(null)
      setSession({ walletAddress, walletConnected, provider, authSource })
    }
  }, [session, walletAddress, walletConnected, provider, authSource])
  const [selectedAction, setSelectedAction] = useState<'deposit' | 'withdraw'>(initialReserve ? 'withdraw' : 'deposit')
  const [prefillAmount, setPrefillAmount] = useState<string | undefined>(undefined)
  const appliedPrefillNonceRef = useRef<number | null>(null)
  const [claimConsent, setClaimConsent] = useState(false)
  const [claimingVaultAddress, setClaimingVaultAddress] = useState<string | null>(null)

  const aaveSuppliesQuery = useQuery({
    queryKey: ['aaveUserPositions', 'mainnet', 'Arc', walletAddress.toLowerCase()],
    queryFn: () => fetchAaveUserPositions(walletAddress),
    enabled: walletConnected && Boolean(walletAddress),
    staleTime: 15_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  })

  const aaveSupplyByReserveId = useMemo(() => {
    const map = new Map<string, AaveUserSupply>()
    for (const s of aaveSuppliesQuery.data?.supplies ?? []) {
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
          return Boolean(pos && (pos.assetsNumber ?? 0) > 0)
        })
        .map((v) => v.vaultAddress.toLowerCase())
        .sort(),
    [vaults, positions]
  )

  const forcePerformance = useRef(false)
  const performanceIds = [...new Set([...Object.keys(indexing.pending), ...activeMorphoVaultAddresses])].sort()
  const morphoPerfQuery = useQuery({
    queryKey: [
      'morphoPositionPerformance',
      'mainnet',
      'Arc',
      walletAddress.toLowerCase(),
      performanceIds.join(','),
    ],
    queryFn: () => fetchMorphoPositionPerformances(walletAddress, performanceIds, forcePerformance.current || Object.keys(indexing.pending).length > 0),
    enabled: walletConnected && Boolean(walletAddress) && performanceIds.length > 0,
    staleTime: 30_000,
    refetchInterval: Object.keys(indexing.pending).length ? 15000 : 60_000,
    refetchIntervalInBackground: false,
  })

  const handleSelectVault = (vault: EarnVault, initialAction: 'deposit' | 'withdraw' = 'deposit') => {
    setPrefillAmount(undefined)
    setSelectedAction(initialAction)
    setSelectedVault(vaultKey(vault))
  }

  useEffect(() => {
    if (!initialPrefill || initialPrefill.subTab !== 'earn') return
    if (appliedPrefillNonceRef.current === initialPrefill.nonce) return
    if (vaults.length === 0) return

    const targetLower = initialPrefill.targetId?.trim().toLowerCase()
    const fill = (action: 'deposit' | 'withdraw', key: string) => {
      appliedPrefillNonceRef.current = initialPrefill.nonce
      setSelectedAction(action)
      setPrefillAmount(initialPrefill.amount)
      setSelectedVault(key)
    }
    // A supply can sit on a spoke the catalog does not list; `selected` finds it among the wallet's own rows.
    if (initialPrefill.mode === 'withdraw' && initialPrefill.protocol === 'AAVE' && initialPrefill.targetId) {
      fill('withdraw', `AAVE:${initialPrefill.targetId}`)
      return
    }
    const assetLower = initialPrefill.asset?.trim().toLowerCase()
    const match =
      (targetLower
        ? vaults.find(
            (v) =>
              v.vaultAddress.toLowerCase() === targetLower ||
              v.id?.toLowerCase() === targetLower ||
              v.aaveReserveId?.toLowerCase() === targetLower ||
              vaultKey(v).toLowerCase() === targetLower
          )
        : undefined) ??
      (assetLower
        ? [...vaults]
            .filter((v) => v.asset.toLowerCase() === assetLower && v.canSupply !== false)
            .sort((a, b) => (b.currentApy || 0) - (a.currentApy || 0))[0]
        : undefined)

    if (!match) return
    fill(initialPrefill.mode === 'withdraw' ? 'withdraw' : 'deposit', vaultKey(match))
  }, [initialPrefill, vaults])

  const handleClaimRewards = async (vault: EarnVault) => {
    if (claimingVaultAddress) return
    if (vault.protocol === 'MORPHO' && !hasMorphoConsent(walletAddress)) {
      setClaimConsent(true)
      return
    }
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
        provider: poolWallet(provider, walletAddress, vault.protocol),
        vaultAddress: vault.vaultAddress,
        chain: 'Arc',
      })
      if (res.status === 'no_rewards') {
        updateBroadcast(toastId, { status: 'info', badgeText: 'Info', title: 'No rewards to claim', message: 'No transaction was sent.' })
        await refreshAll()
        return
      }
      const rewards = res.rewards.map(r => r.amount + ' ' + r.symbol).join(', ')
      await recordRewardClaim(walletAddress, vault, res)
      updateBroadcast(toastId, {
        title: `Claimed ${vault.name} Rewards`,
        status: 'success',
        badgeText: 'Confirmed',
        message: rewards,
        details: {
          tokenSymbol: 'Rewards',
          poolName: `${vault.name} (${formatProtocolLabel(vault.protocol)})`,
          network: 'Arc',
          networkMode: 'mainnet',
          ...(res.txHash ? { txHash: res.txHash, explorerUrl: res.explorerUrl } : {}),
        },
      })
      indexing.confirmed(vault.protocol.toUpperCase() === 'MORPHO' ? vault.vaultAddress : undefined, res.txHash)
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
    forcePerformance.current = true
    await Promise.allSettled([
      refresh(),
      prices.refresh(),
      balances.refetch(),
      walletConnected && walletAddress ? aaveSuppliesQuery.refetch() : Promise.resolve(),
      walletConnected && walletAddress && performanceIds.length > 0
        ? morphoPerfQuery.refetch()
        : Promise.resolve(),
    ])
    forcePerformance.current = false
  }

  const positionRows = useMemo<EarnPositionRow[]>(() => {
    if (!walletConnected) return []
    const perfMap = morphoPerfQuery.data ?? {}
    const out: EarnPositionRow[] = []

    for (const aavePos of aaveSupplyByReserveId.values()) {
      if (aavePos.balance <= 0) continue
      const v = aaveSupplyVault(aavePos, vaults)
      out.push({
        rowKey: `${v.id}:${aavePos.spokeAddress.toLowerCase()}`, vault: v,
        depositedAmount: aavePos.balance, depositedFormatted: aavePos.balanceFormatted,
        depositedUsd: aavePos.balanceUsd ?? resolveUsdValue(aavePos.balance, v.assetAddress, tokenPrices, v.assetPriceUsd),
        earnedAmount: null, earnedFormatted: null, earnedUsd: null, earnedSource: 'unavailable',
        earnedLastIndexedBlock: null, accruedRewards: [],
      })
    }
    for (const v of vaults) {
      const protocolUpper = v.protocol.toUpperCase()
      if (protocolUpper === 'AAVE') continue
      const pos = positions[v.vaultAddress.toLowerCase()]
      if (!pos || pos.assetsNumber === null || pos.assetsNumber <= 0) continue

      const depositedUsd = resolveUsdValue(pos.assetsNumber, v.assetAddress, tokenPrices, v.assetPriceUsd)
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
          earnedUsd = resolveUsdValue(parsed, v.assetAddress, tokenPrices, v.assetPriceUsd)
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

  const personalState = positionState(personal)
  const aaveState = positionState(aaveSuppliesQuery)
  const personalReady = personalState === 'ready' && aaveState === 'ready' && !error
  const isLoadingPersonal = walletConnected && (isLoadingVaults || personalState === 'loading' || aaveState === 'loading')
  const unreadablePositions = useMemo(
    () =>
      walletConnected
        ? vaults.flatMap((v) => {
            const pos = positions[v.vaultAddress.toLowerCase()]
            return pos && pos.assetsNumber === null ? [{ vault: v, sharesRaw: pos.sharesRaw }] : []
          })
        : [],
    [walletConnected, vaults, positions]
  )
  const selected = positionRows.find(row => vaultKey(row.vault) === selection)?.vault
    ?? vaults.find(v => vaultKey(v) === selection)
  const selectedVault = selected && walletConnected &&
    (selected.protocol === 'AAVE' ? aaveState : personalState) === 'ready' ? selected : null

  const summary = useMemo(() => {
    let totalTvl = 0
    let missingTvl = 0
    for (const v of vaults) {
      const depositUsd = resolveUsdValue(v.totalDeposits, v.assetAddress, tokenPrices, v.assetPriceUsd)
      if (depositUsd !== null) totalTvl += depositUsd
      else missingTvl++
    }

    let userTotalDeposited = 0
    let userHasUnpriced = positionRows.some(p => p.depositedUsd === null)
    let pricedCount = 0
    for (const row of positionRows) {
      if (row.depositedUsd !== null && Number.isFinite(row.depositedUsd)) {
        userTotalDeposited += row.depositedUsd
        pricedCount += 1
      } else {
        userHasUnpriced = true
      }
    }

    const candidates = vaults.map(v => v.currentApy).filter(Number.isFinite)
    const topApy = candidates.length ? Math.max(...candidates) : null

    return {
      totalTvl: missingTvl === vaults.length ? null : totalTvl,
      missingTvl,
      userTotalDeposited,
      userHasUnpriced,
      missingPositions: positionRows.length - pricedCount,
      hasPricedUserDeposit: pricedCount > 0,
      topApy,
      activePositionsCount: positionRows.length,
    }
  }, [vaults, positionRows, tokenPrices, positions])

  return (
    <div className="space-y-6" style={{ fontFamily: 'var(--v2-font-sans)' }}>
      {/* Flagship Overview Hero Card */}
      <div className="meridian-glass rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[var(--v2-mainnet-text)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>
              <span className="w-2 h-2 rounded-full bg-[var(--v2-mainnet)] shrink-0" aria-hidden="true" />
              <span>Arc Mainnet · Earn &amp; Borrow</span>
            </div>
            <h2 className="text-2xl sm:text-[2rem] font-semibold text-[var(--v2-ink)] mt-1.5 tracking-[-0.03em] leading-[1.08]">
              Earn Vaults
            </h2>
          </div>

          <div className="flex items-center gap-2.5 sm:ml-auto shrink-0">
            <span
              className="text-xs text-[var(--v2-ink-muted)] v2-tabular"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
              title={lastUpdatedAt ? `Last synced ${new Date(lastUpdatedAt).toLocaleTimeString()}` : 'Auto-refreshes every 60s while this tab is active'}
            >
              Auto · 60s
            </span>
            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={isFetchingVaults || aaveSuppliesQuery.isFetching || morphoPerfQuery.isFetching}
              className="meridian-glass-quiet meridian-glass-interactive inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold text-[var(--v2-ink)] transition-[transform,background-color,border-color,color,opacity] duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed v2-focus-ring"
              aria-label="Refresh Earn vaults"
              title="Refresh now (bypasses server cache at most once every 15s)"
            >
              <RefreshCw
                size={13}
                aria-hidden="true"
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

        <div className="meridian-glass-bar rounded-xl border border-[var(--v2-border)] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--v2-border)] overflow-hidden">
          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
              Total Vault TVL
            </div>
            <div className="text-2xl sm:text-[1.75rem] font-semibold text-[var(--v2-ink)] mt-1 tracking-[-0.025em] v2-tabular">
              {isLoadingVaults
                ? '…'
                : summary.totalTvl === null
                  ? '—'
                  : `${summary.missingTvl > 0 ? '≥ ' : ''}${formatCompactUsd(summary.totalTvl)}`}
            </div>
            {!isLoadingVaults && summary.missingTvl > 0 && (
              <small className="text-[11px] text-[var(--v2-ink-muted)] block mt-0.5">
                {summary.totalTvl === null ? 'Price unavailable' : `Partial · ${summary.missingTvl} unpriced`}
              </small>
            )}
          </div>

          <div className="p-4 sm:p-5 max-lg:border-l max-lg:border-[var(--v2-border)]">
            <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
              Your Earn Balance
            </div>
            <div className="text-2xl sm:text-[1.75rem] font-semibold text-[var(--v2-ink)] mt-1 tracking-[-0.025em] v2-tabular">
              {!walletConnected
                ? '—'
                : isLoadingPersonal
                  ? '…'
                  : !personalReady
                    ? '—'
                    : summary.activePositionsCount === 0
                      ? '$0.00'
                      : !summary.hasPricedUserDeposit
                        ? '—'
                        : `${summary.userHasUnpriced ? '≥ ' : ''}${formatCompactUsd(summary.userTotalDeposited)}`}
            </div>
            {walletConnected && !isLoadingPersonal && (
              !personalReady ? (
                <small className="text-[11px] text-[var(--v2-ink-muted)] block mt-0.5">
                  {error || personalState === 'unavailable' || aaveState === 'unavailable'
                    ? 'Positions unavailable'
                    : 'Position data incomplete'}
                </small>
              ) : summary.missingPositions > 0 ? (
                <small className="text-[11px] text-[var(--v2-ink-muted)] block mt-0.5">
                  {summary.hasPricedUserDeposit
                    ? `Partial · ${summary.missingPositions} unpriced`
                    : 'Price unavailable'}
                </small>
              ) : null
            )}
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
              Top Live APY
            </div>
            <div className="text-2xl sm:text-[1.75rem] font-semibold text-[var(--v2-mainnet-text)] mt-1 tracking-[-0.025em] v2-tabular">
              {isLoadingVaults ? '…' : formatApyPct(summary.topApy)}
            </div>
          </div>

          <div className="p-4 sm:p-5 max-lg:border-l max-lg:border-[var(--v2-border)]">
            <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
              Curated Vaults
            </div>
            <div className="text-2xl sm:text-[1.75rem] font-semibold text-[var(--v2-ink)] mt-1 tracking-[-0.025em] v2-tabular">
              {isLoadingVaults ? '…' : vaults.length}
            </div>
          </div>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 p-4 rounded-xl text-xs bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/25 text-[var(--v2-danger)]"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
            <span>Could not load Earn vaults: {error}</span>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--v2-surface-solid)] border border-[var(--v2-danger)]/30 text-[var(--v2-danger)] hover:bg-[var(--v2-danger-soft)] text-xs font-semibold transition-colors cursor-pointer shrink-0 v2-focus-ring"
          >
            Retry
          </button>
        </div>
      )}

      <CatalogSourcesNotice
        noun="vaults"
        sources={sources}
        catalogError={Boolean(error)}
        isLoading={isLoadingVaults}
        onRefresh={() => void refreshAll()}
      />

      {/* Collapsible Active Vault Positions (shown when user has >= 1 deposit or a position issue) */}
      {claimConsent && walletConnected && (
        <MorphoConsent key={walletAddress} wallet={walletAddress} onAccept={() => setClaimConsent(false)} />
      )}
      <EarnPositionsTable
        rows={positionRows}
        allVaults={vaults}
        walletConnected={walletConnected}
        tokenPrices={tokenPrices}
        isLoadingPerformance={morphoPerfQuery.isLoading}
        claimingVaultAddress={claimingVaultAddress}
        pendingVaultAddresses={pendingVaultAddresses}
        unreadablePositions={unreadablePositions}
        status={{
          vaults: personalState,
          aave: aaveState,
          onRetry: () => void refreshAll(),
        }}
        onSelectVault={(vault, initialAction) => handleSelectVault(vault, initialAction)}
        onClaimRewards={(vault) => void handleClaimRewards(vault)}
      />

      {/* Interactive Morpho-style Vaults Table */}
      <EarnVaultsTable
        vaults={vaults}
        positions={positions}
        walletConnected={walletConnected}
        walletAssetBalances={balances.data}
        walletStatus={balances.status}
        onRetryBalances={() => void balances.refetch()}
        catalogError={Boolean(error)}
        onRefresh={() => void refreshAll()}
        tokenPrices={tokenPrices}
        isLoading={isLoadingVaults}
        onSelectVault={(vault) => handleSelectVault(vault, 'deposit')}
      />

      <EarnActionModal
        key={`${walletAddress}:${authSource}:${selection}:${selectedVault?.protocol}`}
        aaveReserveState={aaveSuppliesQuery.data?.userReserveStates[`aave:5042:${selectedVault?.aaveReserveId}`]}
        aaveSpokePosition={aaveSuppliesQuery.data?.spokePositions[selectedVault?.spokeAddress?.toLowerCase() ?? '']}
        positionUpdatedAt={personal.dataUpdatedAt}
        vault={selectedVault}
        initialAction={selectedAction}
        initialAmount={prefillAmount}
        position={selectedVault && selectedVault.protocol !== "AAVE" ? positions[selectedVault.vaultAddress.toLowerCase()] : undefined}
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
        onSuccess={hash => {
          indexing.confirmed(selectedVault?.protocol.toUpperCase() === 'MORPHO' ? selectedVault.vaultAddress : undefined, hash)
          void refreshAll()
        }}
      />
      {Object.entries(indexing.pending).map(([vaultAddr, txHash]) => {
        const perf = morphoPerfQuery.data?.[vaultAddr.toLowerCase()]
        return (
          <EarnIndexWatcher
            key={`${vaultAddr}:${txHash}`}
            txHash={txHash}
            lastIndexedBlock={perf?.lastIndexedBlock ?? null}
            stale={perf?.stale}
            onIndexed={() => indexing.indexed(vaultAddr, txHash)}
          />
        )
      })}
    </div>
  )
}

import { usePoolIndexing, useTransactionBlock } from '../../../hooks/usePoolIndexing'
import { aaveDebtMarket } from './aavePositions'
// src/components/pools/mainnet/MainnetBorrowView.tsx
// Institutional Arc Mainnet Borrow markets & active loans powered by Circle App Kit (Morpho).

import { isCircleLoanId } from '../../../services/loanIdentity'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { sameToken } from '../../../utils/copilotLending'
import type { PoolsPrefillIntent } from '../../../types/marketplace'
import { positionState } from "./PositionStatus"
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { useBorrowMarkets } from '../../../hooks/useBorrowMarkets'
import { useLiveTokenPrices } from '../../../hooks/useLiveTokenPrices'
import { useCatalogBalances } from '../../../hooks/useCatalogBalances'
import { eligibleCollateral, marketUsd, stableLiquidity, resolveLoanAssetUsdValue, type BorrowPositionRow } from './borrowTableConfig'
import { fetchAaveUserPositions, type AaveUserBorrow } from '../../../services/aaveV4Service'
import type { BorrowMarket } from '../../../services/borrowService'
import { CatalogSourcesNotice } from './CatalogNotice'
import BorrowActionModal, { type BorrowModalTarget } from './BorrowActionModal'
import BorrowMarketsTable from './BorrowMarketsTable'
import BorrowPositionsTable, { type BorrowRowAction } from './BorrowPositionsTable'
import { formatApyPct, formatCompactUsd } from './poolFormatting'

export interface MainnetBorrowViewProps {
  onManageCollateral?: (id: string) => void
  initialPrefill?: (PoolsPrefillIntent & { nonce: number }) | null
  walletAddress: string
  walletConnected: boolean
  provider?: unknown
  authSource?: 'passkey' | 'ucw' | 'evm' | null
}

function BorrowIndexWatcher({
  walletAddress,
  marketId,
  txHash,
  lastIndexedBlock,
  onIndexed,
}: {
  walletAddress: string
  marketId: string
  txHash: `0x${string}`
  lastIndexedBlock?: string | null
  onIndexed: () => void
}) {
  const txBlock = useTransactionBlock(txHash)
  const isMorphoMarketId = /^0x[a-f0-9]{64}$/i.test(marketId)
  const fallbackBlock = useQuery({
    queryKey: ['morphoIndexBlock', walletAddress.toLowerCase(), marketId.toLowerCase()],
    queryFn: async () => {
      const qs = new URLSearchParams({ action: 'morpho-index', chain: 'Arc', wallet: walletAddress, marketId })
      const res = await fetch(`/api/borrow?${qs}`, { cache: 'no-store', signal: AbortSignal.timeout(8_000) })
      if (!res.ok) return null
      const json = (await res.json()) as { lastIndexedBlock?: string | null }
      return json.lastIndexedBlock ?? null
    },
    enabled: Boolean(txBlock.data) && !lastIndexedBlock && isMorphoMarketId,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  })
  const indexedBlock = lastIndexedBlock ?? fallbackBlock.data ?? null
  useEffect(() => {
    if (txBlock.data && indexedBlock && /^\d+$/.test(indexedBlock) && BigInt(indexedBlock) >= BigInt(txBlock.data)) {
      onIndexed()
    }
  }, [txBlock.data, indexedBlock, onIndexed])
  return null
}

export default function MainnetBorrowView({
  onManageCollateral,
  initialPrefill,
  walletAddress,
  walletConnected,
  provider,
  authSource,
}: MainnetBorrowViewProps) {
  const indexing = usePoolIndexing(walletAddress, 'borrow')
  const pendingMarketIds = useMemo(() => Object.keys(indexing.pending), [indexing.pending])
  const isIndexing = pendingMarketIds.length > 0
  const {
    personal,
    markets,
    activeLoans,
    pendingVerification,
    isLoadingMarkets,
    isFetchingMarkets,
    lastUpdatedAt,
    sources,
    error,
    refresh,
  } = useBorrowMarkets(
    walletAddress,
    true,
    isIndexing
  )
  const prices = useLiveTokenPrices('Arc')
  const tokenPrices = prices.data
  const balances = useCatalogBalances(walletAddress, walletConnected,
    markets.filter(m => m.chain === 'Arc').flatMap(eligibleCollateral))

  const [selection, setSelection] = useState<BorrowModalTarget | null>(null)
  const [prefillAmount, setPrefillAmount] = useState<string | undefined>(undefined)
  const appliedPrefillNonceRef = useRef<number | null>(null)
  useLayoutEffect(() => setSelection(null), [walletAddress, walletConnected, provider, authSource])

  const aavePosQuery = useQuery({
    queryKey: ['aaveUserPositions', 'mainnet', 'Arc', walletAddress.toLowerCase()],
    queryFn: () => fetchAaveUserPositions(walletAddress),
    enabled: walletConnected && Boolean(walletAddress),
    staleTime: 15_000,
    refetchInterval: isIndexing ? 15_000 : 60_000,
    refetchIntervalInBackground: false,
  })

  const aaveBorrows = useMemo(() => aavePosQuery.data?.borrows ?? [], [aavePosQuery.data])
  const aaveBorrowByMarketId = useMemo(() => {
    const map = new Map<string, AaveUserBorrow>()
    for (const b of aaveBorrows) {
      map.set(b.marketId, b)
    }
    return map
  }, [aaveBorrows])

  const handleSelectMarket = (market: BorrowMarket) => {
    setPrefillAmount(undefined)
    setSelection({ kind: 'market', market })
  }

  useEffect(() => {
    if (!initialPrefill || initialPrefill.subTab !== 'borrow') return
    if (appliedPrefillNonceRef.current === initialPrefill.nonce) return
    if (markets.length === 0) return

    const targetLower = initialPrefill.targetId?.trim().toLowerCase()
    const assetLower = initialPrefill.asset?.trim().toLowerCase()
    const match =
      (targetLower
        ? markets.find(
            (m) =>
              m.marketId.toLowerCase() === targetLower ||
              m.aaveReserveId?.toLowerCase() === targetLower
          )
        : undefined) ??
      (assetLower
        ? [...markets]
            .filter((m) => m.loanAsset.symbol.toLowerCase() === assetLower && m.canBorrow !== false)
            .sort((a, b) => (Number.isFinite(a.borrowApy) ? a.borrowApy : Infinity) - (Number.isFinite(b.borrowApy) ? b.borrowApy : Infinity))[0]
        : undefined)

    if (!match) return
    appliedPrefillNonceRef.current = initialPrefill.nonce
    const isRepay = initialPrefill.mode === 'repay'
    // With `borrow` the window's amount is collateral, so it is filled in only for a token this market takes.
    const collateral = !isRepay && eligibleCollateral(match).some((option) => sameToken(option.symbol, initialPrefill.collateral))
      ? initialPrefill.collateral
      : undefined
    setPrefillAmount(isRepay || collateral ? initialPrefill.amount : undefined)
    setSelection({
      kind: 'market',
      market: match,
      initialAction: isRepay ? 'repay' : 'borrow',
      ...(collateral ? { initialCollateral: collateral } : {}),
    })
  }, [initialPrefill, markets])

  const handleSelectBorrowRow = (row: BorrowPositionRow, action: BorrowRowAction) => {
    if (row.protocol.toUpperCase() === 'AAVE') {
      if (!row.market || row.aaveBorrow?.canRepay === false || aaveState !== 'ready') return
      setSelection({
        kind: 'market',
        market: row.market,
        initialAction: action === 'borrow' ? 'borrow' : 'repay',
      })
      return
    }
    if (!row.loan || !isCircleLoanId(row.loan.loanId) || row.loan.borrowedNumber == null || personalState !== 'ready') return
    setSelection({
      kind: 'loan',
      loan: row.loan,
      market: row.market,
      initialAction: action === 'collateral' ? 'collateral' : action === 'close' ? 'close' : 'repay',
    })
  }

  const refreshAll = async (throwOnAaveError = false) => {
    const [, , , aaveRes] = await Promise.allSettled([
      refresh(),
      prices.refresh(),
      balances.refetch(),
      walletConnected && walletAddress ? aavePosQuery.refetch() : Promise.resolve(null),
    ])
    if (throwOnAaveError && (aaveRes.status === 'rejected' || aaveRes.value?.isError)) {
      throw new Error('Could not refresh Aave positions. Please try again.')
    }
  }

  const marketById = useMemo(() => {
    const map = new Map<string, BorrowMarket>()
    for (const m of markets) map.set(m.marketId, m)
    return map
  }, [markets])

  const activeLoanMarketIds = useMemo(
    () => new Set([...activeLoans.map((loan) => loan.marketId), ...aaveBorrows.map((b) => b.marketId)]),
    [activeLoans, aaveBorrows]
  )

  const lastIndexedBlockByMarket = useMemo(() => {
    const map = new Map<string, string>()
    for (const loan of activeLoans) {
      if (loan.marketId && loan.lastIndexedBlock && /^\d+$/.test(loan.lastIndexedBlock)) {
        map.set(loan.marketId.toLowerCase(), loan.lastIndexedBlock)
      }
    }
    return map
  }, [activeLoans])

  const positionRows = useMemo<BorrowPositionRow[]>(() => {
    if (!walletConnected) return []
    const out: BorrowPositionRow[] = []
    const supplies = aavePosQuery.data?.supplies ?? []
    const spokePositions = aavePosQuery.data?.spokePositions ?? {}

    for (const b of aaveBorrows) {
      const linkedMarket = aaveDebtMarket(b, marketById)
      const spokePos = spokePositions[b.spokeAddress.toLowerCase()]
      const spokeCollateralItems = supplies
        .filter((s) => s.isCollateral && s.spokeAddress.toLowerCase() === b.spokeAddress.toLowerCase() && s.balance > 0)
        .map((s) => ({
          reserveId: s.reserveId,
          symbol: s.symbol,
          address: s.assetAddress,
          logoUri:
            linkedMarket?.collateralAssets?.find(
              (c) => c.reserveId === s.reserveId || c.address.toLowerCase() === s.assetAddress.toLowerCase()
            )?.logoUri ?? null,
          amount: s.balance,
          usd:
            s.balanceUsd !== null && Number.isFinite(s.balanceUsd)
              ? s.balanceUsd
              : resolveLoanAssetUsdValue(s.balance, s.assetAddress, null, tokenPrices),
        }))
      const loanUsd =
        b.debtUsd !== null && Number.isFinite(b.debtUsd)
          ? b.debtUsd
          : resolveLoanAssetUsdValue(b.debt, b.assetAddress, linkedMarket?.loanAsset.priceUsd, tokenPrices)
      const accruedInterestAmount = b.interest !== null && Number.isFinite(b.interest) ? b.interest : null
      const accruedInterestUsd =
        accruedInterestAmount !== null
          ? accruedInterestAmount === 0
            ? 0
            : resolveLoanAssetUsdValue(accruedInterestAmount, b.assetAddress, linkedMarket?.loanAsset.priceUsd, tokenPrices)
          : null
      const collateralUsd =
        spokePos && Number.isFinite(spokePos.totalCollateralUsd) ? spokePos.totalCollateralUsd : null
      const ltv =
        spokePos && spokePos.totalCollateralUsd > 0 && Number.isFinite(spokePos.totalDebtUsd)
          ? spokePos.totalDebtUsd / spokePos.totalCollateralUsd
          : null

      out.push({
        rowKey: `${b.marketId}:${b.spokeAddress.toLowerCase()}`,
        protocol: 'AAVE',
        chain: linkedMarket?.chain ?? 'Arc',
        marketId: b.marketId,
        market: linkedMarket,
        aaveBorrow: b,
        spokeCollateralItems,
        loanSymbol: b.symbol,
        loanAddress: b.assetAddress,
        loanLogoUri: linkedMarket?.loanAsset.logoUri,
        loanAmount: b.debt,
        loanFormatted: b.debtFormatted,
        loanUsd,
        collateralSymbol: null,
        collateralLogoUri: null,
        collateralAmount: null,
        collateralFormatted: null,
        collateralUsd,
        isSpokeCollateral: true,
        rateApy: b.borrowApy ?? (linkedMarket && Number.isFinite(linkedMarket.borrowApy) ? linkedMarket.borrowApy : null),
        healthFactor: spokePos?.healthFactor ?? null,
        ltv,
        lltv: spokePos?.averageCollateralFactor ?? null,
        liquidationPrice: null,
        liquidationPriceSymbol: null,
        utilization: linkedMarket && Number.isFinite(linkedMarket.utilization) ? linkedMarket.utilization : null,
        accruedInterestAmount,
        accruedInterestFormatted: accruedInterestAmount !== null ? String(b.interest) : null,
        accruedInterestUsd,
      })
    }

    for (const loan of activeLoans) {
      const linkedMarket = marketById.get(loan.marketId)
      const loanAddress = loan.loanAssetAddress ?? linkedMarket?.loanAsset.address
      const collateralAddress = loan.collateralAssetAddress ?? linkedMarket?.collateralAsset.address
      const loanPriceUsd = loan.loanPriceUsd ?? linkedMarket?.loanAsset.priceUsd
      const collateralPriceUsd = loan.collateralPriceUsd ?? linkedMarket?.collateralAsset.priceUsd
      const loanUsd = resolveLoanAssetUsdValue(loan.borrowedNumber, loanAddress, loanPriceUsd, tokenPrices)
      const collateralUsd = resolveLoanAssetUsdValue(
        loan.collateralNumber,
        collateralAddress,
        collateralPriceUsd,
        tokenPrices
      )
      const rawInterest = loan.netBorrowCost ?? loan.accruedInterestAmount ?? null
      const parsedInterest = rawInterest !== null ? Number.parseFloat(rawInterest) : Number.NaN
      const accruedInterestAmount = Number.isFinite(parsedInterest) ? parsedInterest : null
      const accruedInterestUsd =
        accruedInterestAmount !== null
          ? accruedInterestAmount === 0
            ? 0
            : resolveLoanAssetUsdValue(accruedInterestAmount, loanAddress, loanPriceUsd, tokenPrices)
          : null

      out.push({
        rowKey: loan.positionKey ?? loan.loanId,
        protocol: 'MORPHO',
        chain: loan.chain || 'Arc',
        marketId: loan.marketId,
        market: linkedMarket,
        loan,
        loanSymbol: loan.borrowedSymbol,
        loanAddress,
        loanLogoUri: linkedMarket?.loanAsset.logoUri,
        loanAmount: loan.borrowedNumber,
        loanFormatted: loan.borrowedAmount,
        loanUsd,
        collateralSymbol: loan.collateralSymbol,
        collateralAddress,
        collateralLogoUri: linkedMarket?.collateralAsset.logoUri,
        collateralAmount: loan.collateralNumber,
        collateralFormatted: loan.collateralAmount,
        collateralUsd,
        isSpokeCollateral: false,
        rateApy: loan.borrowApy ?? (linkedMarket && Number.isFinite(linkedMarket.borrowApy) ? linkedMarket.borrowApy : null),
        healthFactor: loan.healthFactor,
        ltv: loan.ltv,
        lltv: loan.lltv ?? null,
        liquidationPrice: loan.liquidationPrice,
        liquidationPriceSymbol: loan.liquidationPriceSymbol,
        utilization: linkedMarket && Number.isFinite(linkedMarket.utilization) ? linkedMarket.utilization : null,
        accruedInterestAmount,
        accruedInterestFormatted: rawInterest,
        accruedInterestUsd,
      })
    }

    return out
  }, [walletConnected, aaveBorrows, activeLoans, aavePosQuery.data, marketById, tokenPrices])

  const personalState = positionState(personal)
  const aaveState = positionState(aavePosQuery)
  const personalReady = personalState === 'ready' && aaveState === 'ready'
  const isLoadingPersonal = walletConnected && (personalState === 'loading' || aaveState === 'loading')
  const modalTarget = useMemo(() => {
    if (!selection || !walletConnected) return null
    if (selection.kind === 'market') {
      const id = selection.market.marketId
      const market = positionRows.find(row => row.marketId === id)?.market ?? marketById.get(id)
      if (!market || (selection.initialAction === 'repay' && !aaveBorrowByMarketId.has(id)) ||
          (market.protocol === 'AAVE' && aaveState !== 'ready')) return null
      return { ...selection, market }
    }
    const loan = activeLoans.find(item => item.loanId === selection.loan.loanId && item.marketId === selection.loan.marketId)
    return loan && personalState === 'ready' ? { ...selection, loan, market: marketById.get(loan.marketId) } : null
  }, [selection, walletConnected, marketById, positionRows, activeLoans, aaveBorrowByMarketId, aaveState, personalState,
    aavePosQuery.dataUpdatedAt, personal.dataUpdatedAt])

  const summary = useMemo(() => {
    const usdcEurcLiquidity = stableLiquidity(markets, tokenPrices)
    let lowestApy = Number.POSITIVE_INFINITY
    for (const m of markets) {
      if (!Number.isFinite(m.borrowApy)) continue
      const liqUsd = marketUsd(m, tokenPrices).marketLiquidity
      const hasUsableLiquidity =
        liqUsd !== null
          ? liqUsd >= 100
          : Number.isFinite(m.liquidityAmount) && m.liquidityAmount > 0
      if (hasUsableLiquidity && m.borrowApy < lowestApy) {
        lowestApy = m.borrowApy
      }
    }
    return {
      usdcEurcLiquidity,
      lowestApy: Number.isFinite(lowestApy) ? lowestApy : null,
      marketCount: markets.length,
      activeLoansCount: activeLoans.length + aaveBorrows.length,
    }
  }, [markets, activeLoans, aaveBorrows, tokenPrices])

  return (
    <div className="space-y-6" style={{ fontFamily: 'var(--v2-font-sans)' }}>
      {/* Flagship Borrow Overview Hero Card */}
      <div className="meridian-glass rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[var(--v2-mainnet-text)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>
              <span className="w-2 h-2 rounded-full bg-[var(--v2-mainnet)] shrink-0" aria-hidden="true" />
              <span>Arc Mainnet · Earn &amp; Borrow</span>
            </div>
            <h2 className="text-2xl sm:text-[2rem] font-semibold text-[var(--v2-ink)] mt-1.5 tracking-[-0.03em] leading-[1.08]">
              Borrow Markets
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
              disabled={isFetchingMarkets || aavePosQuery.isFetching}
              className="meridian-glass-quiet meridian-glass-interactive inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold text-[var(--v2-ink)] transition-[transform,background-color,border-color,color,opacity] duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed v2-focus-ring"
              aria-label="Refresh Borrow markets"
              title="Refresh now (bypasses server cache at most once every 15s)"
            >
              <RefreshCw size={13} aria-hidden="true" className={isFetchingMarkets || aavePosQuery.isFetching ? 'arcis-spin' : ''} />
              <span>Sync Markets</span>
            </button>
          </div>
        </div>

        <div className="meridian-glass-bar rounded-xl border border-[var(--v2-border)] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--v2-border)] overflow-hidden">
          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
              Stablecoin liquidity · Hub / market
            </div>
            <div className="text-2xl sm:text-[1.75rem] font-semibold text-[var(--v2-ink)] mt-1 tracking-[-0.025em] v2-tabular">
              {isLoadingMarkets
                ? '…'
                : summary.usdcEurcLiquidity.total === null
                  ? '—'
                  : `${summary.usdcEurcLiquidity.missing > 0 ? '≥ ' : ''}${formatCompactUsd(summary.usdcEurcLiquidity.total)}`}
            </div>
            {!isLoadingMarkets && summary.usdcEurcLiquidity.missing > 0 && (
              <small className="text-[11px] text-[var(--v2-ink-muted)] block mt-0.5">
                {summary.usdcEurcLiquidity.total === null
                  ? 'Unavailable'
                  : `Partial · ${summary.usdcEurcLiquidity.missing} unavailable`}
              </small>
            )}
          </div>

          <div className="p-4 sm:p-5 max-lg:border-l max-lg:border-[var(--v2-border)]">
            <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
              Your Active Loans
            </div>
            <div className="text-2xl sm:text-[1.75rem] font-semibold text-[var(--v2-ink)] mt-1 tracking-[-0.025em] v2-tabular">
              {!walletConnected ? '—' : isLoadingPersonal ? '…' : personalReady ? summary.activeLoansCount : '—'}
            </div>
            {walletConnected && !isLoadingPersonal && !personalReady && (
              <small className="text-[11px] text-[var(--v2-ink-muted)] block mt-0.5">
                {personalState === 'unavailable' || aaveState === 'unavailable'
                  ? 'Positions unavailable'
                  : 'Position data incomplete'}
              </small>
            )}
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
              Lowest Borrow APY
            </div>
            <div className="text-2xl sm:text-[1.75rem] font-semibold text-[var(--v2-mainnet-text)] mt-1 tracking-[-0.025em] v2-tabular">
              {isLoadingMarkets ? '…' : formatApyPct(summary.lowestApy)}
            </div>
          </div>

          <div className="p-4 sm:p-5 max-lg:border-l max-lg:border-[var(--v2-border)]">
            <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
              Live Markets
            </div>
            <div className="text-2xl sm:text-[1.75rem] font-semibold text-[var(--v2-ink)] mt-1 tracking-[-0.025em] v2-tabular">
              {isLoadingMarkets ? '…' : summary.marketCount}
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
            <span>Could not load Borrow markets: {error}</span>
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
        noun="markets"
        sources={sources}
        catalogError={Boolean(error)}
        isLoading={isLoadingMarkets}
        onRefresh={() => void refreshAll()}
      />

      {/* Collapsible Active Borrow Positions (shown only when user has >= 1 loan) */}
      <BorrowPositionsTable
        rows={positionRows}
        walletConnected={walletConnected}
        isLoadingAccrued={aavePosQuery.isLoading || personal.isLoading}
        pendingMarketIds={pendingMarketIds}
        pendingVerification={pendingVerification}
        status={{
          morpho: personalState,
          aave: aaveState,
          onRetry: () => void refreshAll(),
        }}
        onSelectRow={handleSelectBorrowRow}
        onManageCollateral={onManageCollateral}
      />

      {/* Interactive Morpho-style Borrow Markets Table */}
      <BorrowMarketsTable
        markets={markets}
        activeLoanMarketIds={activeLoanMarketIds}
        walletConnected={walletConnected}
        walletAssetBalances={balances.data}
        walletStatus={balances.status}
        onRetryBalances={() => void balances.refetch()}
        catalogError={Boolean(error)}
        onRefresh={() => void refreshAll()}
        tokenPrices={tokenPrices}
        isLoading={isLoadingMarkets}
        onSelectMarket={handleSelectMarket}
      />

      <BorrowActionModal
        key={`${walletAddress}:${authSource}:${modalTarget?.market?.marketId}:${modalTarget?.kind === "loan" ? modalTarget.loan.loanId : ""}`}
        aaveReserveStates={aavePosQuery.data?.userReserveStates}
        aaveCollateralBalances={Object.fromEntries((aavePosQuery.data?.supplies ?? [])
          .filter(s => s.isCollateral).map(s => [s.reserveId, s.balance]))}
        target={modalTarget}
        initialAmount={prefillAmount}
        aaveBorrowPosition={
          modalTarget?.kind === 'market' ? aaveBorrowByMarketId.get(modalTarget.market.marketId) : undefined
        }
        aaveUserReserveState={
          modalTarget?.kind === 'market'
            ? aavePosQuery.data?.userReserveStates?.[modalTarget.market.marketId]
            : undefined
        }
        aaveSpokePosition={
          modalTarget?.kind === 'market' && modalTarget.market.spokeAddress
            ? aavePosQuery.data?.spokePositions?.[modalTarget.market.spokeAddress.toLowerCase()]
            : undefined
        }
        walletAddress={walletAddress}
        walletConnected={walletConnected}
        provider={provider}
        authSource={authSource}
        onClose={() => setSelection(null)}
        onSuccess={hash => {
          const morphoMarketId =
            modalTarget?.kind === 'loan'
              ? modalTarget.loan.marketId
              : modalTarget?.market?.protocol.toUpperCase() === 'MORPHO'
                ? modalTarget.market.marketId
                : undefined
          indexing.confirmed(morphoMarketId, hash)
          void refreshAll()
        }}
        onRefresh={() => refreshAll(true)}
        onManageCollateral={onManageCollateral}
      />
      {Object.entries(indexing.pending).map(([marketId, txHash]) => (
        <BorrowIndexWatcher
          key={`${marketId}:${txHash}`}
          walletAddress={walletAddress}
          marketId={marketId}
          txHash={txHash}
          lastIndexedBlock={lastIndexedBlockByMarket.get(marketId.toLowerCase()) ?? null}
          onIndexed={() => indexing.indexed(marketId, txHash)}
        />
      ))}
    </div>
  )
}

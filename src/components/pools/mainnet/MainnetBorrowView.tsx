// src/components/pools/mainnet/MainnetBorrowView.tsx
// Institutional Arc Mainnet Borrow markets & active loans powered by Circle App Kit (Morpho).

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { useBorrowMarkets } from '../../../hooks/useBorrowMarkets'
import { useLiveTokenPrices } from '../../../hooks/useLiveTokenPrices'
import { useWalletTestnetBalances } from '../../../hooks/useWalletTestnetBalances'
import { fetchAaveUserPositions, type AaveUserBorrow } from '../../../services/aaveV4Service'
import type { BorrowMarket } from '../../../services/borrowService'
import BorrowActionModal, { type BorrowModalTarget } from './BorrowActionModal'
import BorrowMarketsTable from './BorrowMarketsTable'
import BorrowPositionsTable, { type BorrowRowAction } from './BorrowPositionsTable'
import { resolveLoanAssetUsdValue, type BorrowPositionRow } from './borrowTableConfig'

export interface MainnetBorrowViewProps {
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

export default function MainnetBorrowView({
  walletAddress,
  walletConnected,
  provider,
  authSource,
}: MainnetBorrowViewProps) {
  const { markets, activeLoans, isLoadingMarkets, isFetchingMarkets, lastUpdatedAt, error, refresh } = useBorrowMarkets(
    walletAddress,
    true
  )
  const { data: tokenPrices } = useLiveTokenPrices()
  const { walletBalances } = useWalletTestnetBalances(walletAddress, {
    tokens: ['USDC', 'EURC', 'cirBTC', 'WETH'],
    chainKeys: ['Arc'],
    enabled: walletConnected && Boolean(walletAddress),
    networkMode: 'mainnet',
  })

  const [modalTarget, setModalTarget] = useState<BorrowModalTarget | null>(null)

  const aavePosQuery = useQuery({
    queryKey: ['aaveUserPositions', 'mainnet', 'Arc', walletAddress.toLowerCase()],
    queryFn: () => fetchAaveUserPositions(walletAddress),
    enabled: walletConnected && Boolean(walletAddress),
    staleTime: 15_000,
    refetchInterval: 60_000,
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
    setModalTarget({ kind: 'market', market })
  }

  const handleSelectBorrowRow = (row: BorrowPositionRow, action: BorrowRowAction) => {
    if (row.protocol.toUpperCase() === 'AAVE') {
      if (!row.market) return
      setModalTarget({
        kind: 'market',
        market: row.market,
        initialAction: action === 'borrow' ? 'borrow' : 'repay',
      })
      return
    }
    if (!row.loan) return
    setModalTarget({
      kind: 'loan',
      loan: row.loan,
      market: row.market,
      initialAction: action === 'collateral' ? 'collateral' : action === 'close' ? 'close' : 'repay',
    })
  }

  const refreshAll = async () => {
    await Promise.allSettled([
      refresh(),
      walletConnected && walletAddress ? aavePosQuery.refetch() : Promise.resolve(),
    ])
  }

  const walletAssetBalances = useMemo<Record<string, number>>(() => {
    const arc = walletBalances.Arc
    if (!arc) return {} as Record<string, number>
    return {
      USDC: Number.parseFloat(String(arc.usdc ?? '0')) || 0,
      EURC: Number.parseFloat(String(arc.eurc ?? '0')) || 0,
      CIRBTC: Number.parseFloat(String(arc.cirbtc ?? '0')) || 0,
      WETH: Number.parseFloat(String(arc.weth ?? '0')) || 0,
    }
  }, [walletBalances.Arc])

  const marketById = useMemo(() => {
    const map = new Map<string, BorrowMarket>()
    for (const m of markets) map.set(m.marketId, m)
    return map
  }, [markets])

  const activeLoanMarketIds = useMemo(
    () => new Set([...activeLoans.map((loan) => loan.marketId), ...aaveBorrows.map((b) => b.marketId)]),
    [activeLoans, aaveBorrows]
  )

  const positionRows = useMemo<BorrowPositionRow[]>(() => {
    if (!walletConnected) return []
    const out: BorrowPositionRow[] = []
    const supplies = aavePosQuery.data?.supplies ?? []
    const spokePositions = aavePosQuery.data?.spokePositions ?? {}

    for (const b of aaveBorrows) {
      const linkedMarket = marketById.get(b.marketId)
      const spokePos = spokePositions[b.spokeAddress.toLowerCase()]
      const spokeCollateralItems = supplies
        .filter((s) => s.isCollateral && s.spokeAddress.toLowerCase() === b.spokeAddress.toLowerCase() && s.balance > 0)
        .map((s) => ({
          symbol: s.symbol,
          amount: s.balance,
          usd:
            s.balanceUsd !== null && Number.isFinite(s.balanceUsd)
              ? s.balanceUsd
              : resolveLoanAssetUsdValue(s.balance, s.symbol, null, tokenPrices),
        }))
      const loanUsd =
        b.debtUsd !== null && Number.isFinite(b.debtUsd)
          ? b.debtUsd
          : resolveLoanAssetUsdValue(b.debt, b.symbol, linkedMarket?.loanAsset.priceUsd, tokenPrices)
      const accruedInterestAmount = Number.isFinite(b.interest) ? b.interest : null
      const accruedInterestUsd =
        accruedInterestAmount !== null
          ? accruedInterestAmount === 0
            ? 0
            : resolveLoanAssetUsdValue(accruedInterestAmount, b.symbol, linkedMarket?.loanAsset.priceUsd, tokenPrices)
          : null
      const collateralUsd =
        spokePos && Number.isFinite(spokePos.totalCollateralUsd) ? spokePos.totalCollateralUsd : null
      const ltv =
        spokePos && spokePos.totalCollateralUsd > 0 && Number.isFinite(spokePos.totalDebtUsd)
          ? spokePos.totalDebtUsd / spokePos.totalCollateralUsd
          : null

      out.push({
        rowKey: b.id,
        protocol: 'AAVE',
        chain: linkedMarket?.chain ?? 'Arc',
        marketId: b.marketId,
        market: linkedMarket,
        aaveBorrow: b,
        spokeCollateralItems,
        loanSymbol: b.symbol,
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
        rateApy: b.borrowApy ?? linkedMarket?.borrowApy ?? null,
        healthFactor: spokePos?.healthFactor ?? null,
        ltv,
        lltv: linkedMarket?.lltv ?? null,
        liquidationPrice: null,
        liquidationPriceSymbol: null,
        utilization: linkedMarket?.utilization ?? null,
        accruedInterestAmount,
        accruedInterestFormatted:
          accruedInterestAmount !== null ? accruedInterestAmount.toFixed(Math.min(b.decimals, 6)) : null,
        accruedInterestUsd,
      })
    }

    for (const loan of activeLoans) {
      const linkedMarket = marketById.get(loan.marketId)
      const loanUsd = resolveLoanAssetUsdValue(
        loan.borrowedNumber,
        loan.borrowedSymbol,
        linkedMarket?.loanAsset.priceUsd,
        tokenPrices
      )
      const collateralUsd = resolveLoanAssetUsdValue(
        loan.collateralNumber,
        loan.collateralSymbol,
        linkedMarket?.collateralAsset.priceUsd,
        tokenPrices
      )
      const rawInterest = loan.accruedInterestAmount
      const parsedInterest = rawInterest !== null ? Number.parseFloat(rawInterest) : Number.NaN
      const accruedInterestAmount = Number.isFinite(parsedInterest) ? parsedInterest : null
      const accruedInterestUsd =
        accruedInterestAmount !== null
          ? accruedInterestAmount === 0
            ? 0
            : resolveLoanAssetUsdValue(
                accruedInterestAmount,
                loan.borrowedSymbol,
                linkedMarket?.loanAsset.priceUsd,
                tokenPrices
              )
          : null

      out.push({
        rowKey: loan.loanId,
        protocol: 'MORPHO',
        chain: loan.chain || 'Arc',
        marketId: loan.marketId,
        market: linkedMarket,
        loan,
        loanSymbol: loan.borrowedSymbol,
        loanLogoUri: linkedMarket?.loanAsset.logoUri,
        loanAmount: loan.borrowedNumber,
        loanFormatted: loan.borrowedAmount,
        loanUsd,
        collateralSymbol: loan.collateralSymbol,
        collateralLogoUri: linkedMarket?.collateralAsset.logoUri,
        collateralAmount: loan.collateralNumber,
        collateralFormatted: loan.collateralAmount,
        collateralUsd,
        isSpokeCollateral: false,
        rateApy: loan.borrowApy ?? linkedMarket?.borrowApy ?? null,
        healthFactor: loan.healthFactor,
        ltv: loan.ltv,
        lltv: linkedMarket?.lltv ?? null,
        liquidationPrice: loan.liquidationPrice,
        liquidationPriceSymbol: loan.liquidationPriceSymbol,
        utilization: linkedMarket?.utilization ?? null,
        accruedInterestAmount,
        accruedInterestFormatted: rawInterest,
        accruedInterestUsd,
      })
    }

    return out
  }, [walletConnected, aaveBorrows, activeLoans, aavePosQuery.data, marketById, tokenPrices])

  const summary = useMemo(() => {
    let usdcEurcLiquidity = 0
    let lowestApy = Number.POSITIVE_INFINITY
    for (const m of markets) {
      const sym = m.loanAsset.symbol.toUpperCase()
      if (sym === 'USDC' || sym === 'EURC') {
        usdcEurcLiquidity += m.liquidityAmount
      }
      if (m.liquidityAmount >= 1 && m.borrowApy < lowestApy) {
        lowestApy = m.borrowApy
      }
    }
    return {
      usdcEurcLiquidity,
      lowestApy: Number.isFinite(lowestApy) ? lowestApy : null,
      marketCount: markets.length,
      activeLoansCount: activeLoans.length + aaveBorrows.length,
    }
  }, [markets, activeLoans, aaveBorrows])

  return (
    <div className="space-y-6">
      {/* Flagship Borrow Overview Hero Card */}
      <div className="ub-hero-card">
        <div className="relative z-10">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-5">
            <div>
              <span className="arc-eyebrow" style={{ color: 'var(--secondary-colors--sky-sync)' }}>
                ARC MAINNET · EARN &amp; BORROW
              </span>
              <h2 className="text-2xl sm:text-3xl font-semibold text-white mt-1 tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
                Borrow Markets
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
                disabled={isFetchingMarkets || aavePosQuery.isFetching}
                className="ub-action-btn inline-flex items-center gap-1.5 text-xs cursor-pointer"
                aria-label="Refresh Borrow markets"
                title="Refresh now (bypasses server cache at most once every 15s)"
              >
                <RefreshCw size={13} className={isFetchingMarkets || aavePosQuery.isFetching ? 'arcis-spin' : ''} />
                <span>Sync Markets</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl p-4" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
              <div className="text-[11px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                Stablecoin Liquidity
              </div>
              <div className="text-2xl sm:text-3xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                {isLoadingMarkets ? '…' : formatCompactUsd(summary.usdcEurcLiquidity)}
              </div>
            </div>

            <div className="rounded-2xl p-4" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
              <div className="text-[11px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                Your Active Loans
              </div>
              <div className="text-2xl sm:text-3xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                {walletConnected ? summary.activeLoansCount : '—'}
              </div>
            </div>

            <div className="rounded-2xl p-4" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
              <div className="text-[11px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                Lowest Borrow APY
              </div>
              <div className="text-2xl sm:text-3xl font-medium mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--earned-green)' }}>
                {isLoadingMarkets ? '…' : formatApyPct(summary.lowestApy)}
              </div>
            </div>

            <div className="rounded-2xl p-4" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
              <div className="text-[11px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                Live Markets
              </div>
              <div className="text-2xl sm:text-3xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                {isLoadingMarkets ? '…' : summary.marketCount}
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
            <span>Could not load Arc Mainnet Borrow markets: {error}</span>
          </div>
          <button type="button" onClick={() => void refresh()} className="ub-action-btn text-xs cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {/* Collapsible Active Borrow Positions (shown only when user has >= 1 loan) */}
      <BorrowPositionsTable
        rows={positionRows}
        walletConnected={walletConnected}
        isLoadingAccrued={aavePosQuery.isLoading}
        onSelectRow={handleSelectBorrowRow}
      />

      {/* Interactive Morpho-style Borrow Markets Table */}
      <BorrowMarketsTable
        markets={markets}
        activeLoanMarketIds={activeLoanMarketIds}
        walletConnected={walletConnected}
        walletAssetBalances={walletAssetBalances}
        tokenPrices={tokenPrices}
        isLoading={isLoadingMarkets}
        onSelectMarket={handleSelectMarket}
      />

      <BorrowActionModal
        target={modalTarget}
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
        onClose={() => setModalTarget(null)}
        onSuccess={() => void refreshAll()}
      />
    </div>
  )
}

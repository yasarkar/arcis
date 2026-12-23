// src/components/pools/mainnet/MainnetBorrowView.tsx
// Institutional Arc Mainnet Borrow markets & active loans powered by Circle App Kit (Morpho).

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import CirBtcIcon from '../../../assets/Token-Icon/cirBTC Token.svg'
import { useBorrowMarkets } from '../../../hooks/useBorrowMarkets'
import { useLiveTokenPrices } from '../../../hooks/useLiveTokenPrices'
import { useWalletTestnetBalances } from '../../../hooks/useWalletTestnetBalances'
import { fetchAaveUserPositions, type AaveUserBorrow } from '../../../services/aaveV4Service'
import { classifyHealthFactor, type BorrowMarket } from '../../../services/borrowService'
import BorrowActionModal, { type BorrowModalTarget } from './BorrowActionModal'
import BorrowMarketsTable from './BorrowMarketsTable'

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

function getTokenIcon(symbol: string): string {
  const upper = symbol.toUpperCase()
  if (upper === 'EURC') return EurcIcon
  if (upper === 'CIRBTC' || upper === 'BTC') return CirBtcIcon
  return UsdcIcon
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
                onClick={() => void refresh()}
                disabled={isFetchingMarkets}
                className="ub-action-btn inline-flex items-center gap-1.5 text-xs cursor-pointer"
                aria-label="Refresh Borrow markets"
                title="Refresh now (bypasses server cache at most once every 15s)"
              >
                <RefreshCw size={13} className={isFetchingMarkets ? 'arcis-spin' : ''} />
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

      {/* Active Loans Section (shown when user has open Morpho or Aave V4 loans) */}
      {(activeLoans.length > 0 || aaveBorrows.length > 0) && (
        <div className="space-y-3">
          <span className="arc-eyebrow text-xs" style={{ color: 'var(--secondary-colors--sky-sync)' }}>
            YOUR ACTIVE LOANS ({activeLoans.length + aaveBorrows.length})
          </span>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {aaveBorrows.map((b) => {
              const linkedMarket = marketById.get(b.marketId)
              return (
                <div
                  key={b.id}
                  className="arc-card p-5 space-y-3"
                  style={{ borderColor: 'rgba(152, 150, 255, 0.28)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <img src={getTokenIcon(b.symbol)} alt={b.symbol} className="w-8 h-8 rounded-full" />
                      <div>
                        <div className="text-sm font-semibold text-white">
                          {b.symbol} · {b.spokeName}
                        </div>
                        <div className="text-[11px] font-mono" style={{ color: 'var(--fp-4)' }}>
                          Aave V4 Borrow
                        </div>
                      </div>
                    </div>
                    <span
                      className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums"
                      style={{
                        fontFamily: 'var(--fonts--space-mono)',
                        color: 'var(--purple-1)',
                        background: 'rgba(152, 150, 255, 0.1)',
                        border: '1px solid rgba(152, 150, 255, 0.35)',
                      }}
                    >
                      {b.borrowApy != null ? `${(b.borrowApy * 100).toFixed(2)}% APY` : 'ACTIVE'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.06] text-xs">
                    <div>
                      <div className="text-[10px] uppercase" style={{ color: 'var(--fp-4)' }}>Debt</div>
                      <div className="font-mono font-semibold text-white mt-0.5">
                        {b.debt.toFixed(Math.min(b.decimals, 4))} {b.symbol}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase" style={{ color: 'var(--fp-4)' }}>Interest Accrued</div>
                      <div className="font-mono font-semibold text-white mt-0.5">
                        {b.interest.toFixed(Math.min(b.decimals, 6))} {b.symbol}
                      </div>
                    </div>
                  </div>

                  {linkedMarket && (
                    <div className="flex justify-end pt-2 border-t border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => setModalTarget({ kind: 'market', market: linkedMarket, initialAction: 'repay' })}
                        className="ub-action-btn ub-action-btn-primary text-xs cursor-pointer"
                      >
                        Repay / Borrow More
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
            {activeLoans.map((loan) => {
              const tier = classifyHealthFactor(loan.healthFactor)
              const tierColor =
                tier === 'safe'
                  ? 'var(--earned-green)'
                  : tier === 'caution'
                    ? 'var(--secondary-colors--blockstream-gold)'
                    : tier === 'danger'
                      ? '#f87171'
                      : 'var(--fp-3)'
              const linkedMarket = marketById.get(loan.marketId)

              return (
                <div
                  key={loan.loanId}
                  className="arc-card p-5 space-y-3"
                  style={{ borderColor: 'rgba(152, 150, 255, 0.28)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <img src={getTokenIcon(loan.borrowedSymbol)} alt={loan.borrowedSymbol} className="w-8 h-8 rounded-full" />
                      <div>
                        <div className="text-sm font-semibold text-white">
                          {loan.collateralSymbol} → {loan.borrowedSymbol}
                        </div>
                        <div className="text-[11px] font-mono" style={{ color: 'var(--fp-4)' }}>
                          Loan #{loan.loanId.slice(0, 8)}
                        </div>
                      </div>
                    </div>

                    <span
                      className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums"
                      style={{
                        fontFamily: 'var(--fonts--space-mono)',
                        color: tierColor,
                        background: 'rgba(255, 255, 255, 0.04)',
                        border: `1px solid ${tierColor}`,
                      }}
                    >
                      HF: {loan.healthFactor !== null ? `${loan.healthFactor.toFixed(2)}x` : loan.dataStatus}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/[0.06] text-xs">
                    <div>
                      <div className="text-[10px] uppercase" style={{ color: 'var(--fp-4)' }}>Collateral</div>
                      <div className="font-mono font-semibold text-white mt-0.5">
                        {loan.collateralNumber.toFixed(4)} {loan.collateralSymbol}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase" style={{ color: 'var(--fp-4)' }}>Borrowed</div>
                      <div className="font-mono font-semibold text-white mt-0.5">
                        {loan.borrowedNumber.toFixed(2)} {loan.borrowedSymbol}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase" style={{ color: 'var(--fp-4)' }}>LTV</div>
                      <div className="font-mono font-semibold text-white mt-0.5">
                        {loan.ltv !== null ? `${(loan.ltv * 100).toFixed(1)}%` : '—'}
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end pt-2 border-t border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => setModalTarget({ kind: 'loan', loan, market: linkedMarket })}
                      className="ub-action-btn ub-action-btn-primary text-xs cursor-pointer"
                    >
                      Repay / Manage Loan
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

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

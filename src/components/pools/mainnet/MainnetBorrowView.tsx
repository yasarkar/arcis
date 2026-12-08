// src/components/pools/mainnet/MainnetBorrowView.tsx
// Institutional Arc Mainnet Borrow markets & active loans powered by Circle App Kit (Morpho).

import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Landmark,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import CirBtcIcon from '../../../assets/Token-Icon/cirBTC Token.svg'
import { useBorrowMarkets } from '../../../hooks/useBorrowMarkets'
import { classifyHealthFactor, type BorrowMarket } from '../../../services/borrowService'
import BorrowActionModal, { type BorrowModalTarget } from './BorrowActionModal'

export interface MainnetBorrowViewProps {
  walletAddress: string
  walletConnected: boolean
  provider?: unknown
  authSource?: 'passkey' | 'ucw' | 'evm' | null
}

function formatCompactAmount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  if (value >= 1) return value.toFixed(2)
  return value.toFixed(4)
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
  const { markets, activeLoans, isLoadingMarkets, isFetchingMarkets, error, refresh } = useBorrowMarkets(
    walletAddress,
    true
  )

  const [loanFilter, setLoanFilter] = useState<'ALL' | 'USDC' | 'EURC' | 'OTHER'>('ALL')
  const [sortBy, setSortBy] = useState<'liquidity' | 'apy' | 'lltv'>('liquidity')
  const [searchQuery, setSearchQuery] = useState('')
  const [modalTarget, setModalTarget] = useState<BorrowModalTarget | null>(null)

  const marketById = useMemo(() => {
    const map = new Map<string, BorrowMarket>()
    for (const m of markets) map.set(m.marketId, m)
    return map
  }, [markets])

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
      activeLoansCount: activeLoans.length,
    }
  }, [markets, activeLoans])

  const filteredMarkets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = markets.filter((m) => {
      const loanSym = m.loanAsset.symbol.toUpperCase()
      if (loanFilter === 'USDC' && loanSym !== 'USDC') return false
      if (loanFilter === 'EURC' && loanSym !== 'EURC') return false
      if (loanFilter === 'OTHER' && (loanSym === 'USDC' || loanSym === 'EURC')) return false
      if (q) {
        const hay = `${m.collateralAsset.symbol} ${m.loanAsset.symbol} ${m.protocol} ${m.marketId}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    return [...list].sort((a, b) => {
      if (sortBy === 'apy') return a.borrowApy - b.borrowApy
      if (sortBy === 'lltv') return b.lltv - a.lltv
      return b.liquidityAmount - a.liquidityAmount
    })
  }, [markets, loanFilter, searchQuery, sortBy])

  return (
    <div className="space-y-6">
      {/* Flagship Borrow Overview Hero Card */}
      <div className="ub-hero-card">
        <div className="relative z-10">
          <div className="flex items-center justify-between gap-3 flex-wrap mb-5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="arc-eyebrow" style={{ fontSize: 18, color: 'var(--base-colors--white)', fontWeight: 600 }}>
                ARC MAINNET BORROW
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
                Morpho Blue · Non-Custodial
              </span>
            </div>

            <button
              type="button"
              onClick={() => void refresh()}
              disabled={isFetchingMarkets}
              className="ub-action-btn inline-flex items-center gap-1.5 text-xs cursor-pointer"
              aria-label="Refresh Borrow markets"
            >
              <RefreshCw size={13} className={isFetchingMarkets ? 'arcis-spin' : ''} />
              <span>Sync Markets</span>
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl p-4" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
              <div className="text-[11px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                Stablecoin Liquidity
              </div>
              <div className="text-2xl sm:text-3xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                {isLoadingMarkets ? '…' : `$${formatCompactAmount(summary.usdcEurcLiquidity)}`}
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
                {isLoadingMarkets || summary.lowestApy === null ? '—' : `${(summary.lowestApy * 100).toFixed(2)}%`}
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

      {/* Active Loans Section (shown when user has open loans) */}
      {activeLoans.length > 0 && (
        <div className="space-y-3">
          <span className="arc-eyebrow text-xs" style={{ color: 'var(--secondary-colors--sky-sync)' }}>
            YOUR ACTIVE LOANS ({activeLoans.length})
          </span>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
                <div key={loan.loanId} className="arc-card p-5 space-y-3 border-indigo-400/25">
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

      {/* Filter & Search Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center p-0.5 rounded-full" style={{ background: 'rgba(255, 255, 255, 0.035)', border: '1px solid rgba(255, 255, 255, 0.07)' }}>
          {(['ALL', 'USDC', 'EURC', 'OTHER'] as const).map((tab) => {
            const active = loanFilter === tab
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setLoanFilter(tab)}
                className="px-3 py-1 rounded-full text-xs font-medium transition-all cursor-pointer"
                style={{
                  color: active ? '#ffffff' : 'var(--fp-3)',
                  background: active ? 'rgba(152, 150, 255, 0.22)' : 'transparent',
                  border: active ? '1px solid rgba(152, 150, 255, 0.35)' : '1px solid transparent',
                }}
              >
                {tab === 'ALL' ? 'All Loans' : tab === 'OTHER' ? 'Other' : tab}
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
          <div className="relative flex-1 sm:w-56">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search collateral or loan…"
              className="w-full pl-8 pr-3 py-1.5 rounded-full text-xs text-white placeholder-slate-400 focus:outline-none"
              style={{ background: 'rgba(15, 17, 26, 0.75)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
            />
          </div>

          <select
            aria-label="Sort borrow markets"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'liquidity' | 'apy' | 'lltv')}
            className="px-3 py-1.5 rounded-full text-xs text-white focus:outline-none cursor-pointer"
            style={{ background: 'rgba(15, 17, 26, 0.9)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
          >
            <option value="liquidity">Sort: Highest Liquidity</option>
            <option value="apy">Sort: Lowest APY</option>
            <option value="lltv">Sort: Highest LLTV</option>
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
            <span>Could not load Arc Mainnet Borrow markets: {error}</span>
          </div>
          <button type="button" onClick={() => void refresh()} className="ub-action-btn text-xs cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {/* Borrow Markets Grid */}
      {isLoadingMarkets ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="arc-card p-5 h-44 animate-pulse opacity-60" />
          ))}
        </div>
      ) : filteredMarkets.length === 0 ? (
        <div className="arc-card p-10 text-center text-sm" style={{ color: 'var(--fp-3)' }}>
          No Morpho credit markets match your filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredMarkets.map((market) => {
            const utilPct = Math.min(100, Math.max(0, market.utilization * 100))
            return (
              <div
                key={market.marketId}
                className="arc-card p-5 flex flex-col justify-between gap-4 transition-all duration-200 hover:border-indigo-400/40"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={getTokenIcon(market.loanAsset.symbol)}
                        alt={market.loanAsset.symbol}
                        className="w-10 h-10 rounded-full shrink-0"
                      />
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold text-white truncate" style={{ fontFamily: 'var(--font-display)' }}>
                          {market.collateralAsset.symbol} → {market.loanAsset.symbol}
                        </h3>
                        <p className="text-xs truncate" style={{ color: 'var(--fp-3)' }}>
                          Collateral: {market.collateralAsset.symbol} · Borrow: {market.loanAsset.symbol}
                        </p>
                      </div>
                    </div>

                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase shrink-0"
                      style={{
                        fontFamily: 'var(--fonts--space-mono)',
                        color: 'var(--purple-1)',
                        background: 'rgba(152, 150, 255, 0.14)',
                        border: '1px solid rgba(152, 150, 255, 0.3)',
                      }}
                    >
                      {market.protocol}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-3 mt-4 pt-4 border-t border-white/[0.06]">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                        Borrow APY
                      </div>
                      <div className="text-lg font-semibold text-white tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        {(market.borrowApy * 100).toFixed(2)}%
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                        LLTV
                      </div>
                      <div className="text-lg font-semibold tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--secondary-colors--sky-sync)' }}>
                        {(market.lltv * 100).toFixed(1)}%
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                        Available
                      </div>
                      <div className="text-lg font-semibold text-white tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        {formatCompactAmount(market.liquidityAmount)}
                      </div>
                      <div className="text-[10px]" style={{ color: 'var(--fp-4)' }}>
                        {market.loanAsset.symbol}
                      </div>
                    </div>
                  </div>

                  {/* Utilization Bar */}
                  <div className="mt-3 space-y-1">
                    <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--fp-4)' }}>
                      <span>Utilization</span>
                      <span className="tabular-nums font-mono">{utilPct.toFixed(1)}%</span>
                    </div>
                    <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'rgba(255, 255, 255, 0.06)' }}>
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${utilPct}%`,
                          background: utilPct > 90 ? '#f87171' : utilPct > 75 ? 'var(--secondary-colors--blockstream-gold)' : 'var(--purple-1)',
                        }}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-white/[0.06]">
                  <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: 'var(--fp-4)' }}>
                    <ShieldCheck size={12} style={{ color: 'var(--earned-green)' }} />
                    <span>Isolated Morpho Market</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setModalTarget({ kind: 'market', market })}
                    className="ub-action-btn ub-action-btn-primary inline-flex items-center gap-1.5 text-xs cursor-pointer"
                  >
                    <Landmark size={12} />
                    <span>Borrow</span>
                    <ArrowUpRight size={12} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <BorrowActionModal
        target={modalTarget}
        walletAddress={walletAddress}
        walletConnected={walletConnected}
        provider={provider}
        authSource={authSource}
        onClose={() => setModalTarget(null)}
        onSuccess={() => void refresh()}
      />
    </div>
  )
}

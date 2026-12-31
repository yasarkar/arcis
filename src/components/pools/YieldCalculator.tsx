// Interactive Yield & ROI Simulator for Arcis.
// Allows users to simulate compounding interest across Real-Yield and LP pools.
import {
  Plus,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { TOKEN_ICON_MAP, UsdcIcon } from '../../config/tokenIcons'
import { ARCIS_POOLS, type PoolConfig } from '../../config/poolsConfig'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { useClearOnWalletDisconnect } from '../../hooks/useClearOnWalletDisconnect'
import { DEFAULT_TOKEN_PRICES, normalizeTokenSymbol } from '../../services/tokenPriceService'

interface YieldCalculatorProps {
  isOpen: boolean
  onClose: () => void
  onSelectPoolToDeposit?: (pool: PoolConfig) => void
  walletBalanceUsdc?: string
  pools?: PoolConfig[]
}

function getTokenIcon(symbol: string): string {
  return TOKEN_ICON_MAP[symbol] || TOKEN_ICON_MAP[normalizeTokenSymbol(symbol)] || UsdcIcon
}

function getTokenUsdPrice(symbol: string): number {
  const norm = normalizeTokenSymbol(symbol).toUpperCase()
  return DEFAULT_TOKEN_PRICES[norm] || DEFAULT_TOKEN_PRICES[symbol.toUpperCase()] || 1.0
}

function formatTokenYield(amount: number, symbol: string): string {
  const sym = symbol.toUpperCase()
  if (sym === 'CIRBTC' || sym === 'BTC' || sym === 'WBTC') {
    if (amount < 0.0001) return amount.toFixed(6)
    if (amount < 0.01) return amount.toFixed(5)
    return amount.toFixed(4)
  }
  if (sym === 'WETH' || sym === 'ETH') {
    if (amount < 0.01) return amount.toFixed(4)
    if (amount < 1) return amount.toFixed(3)
    return amount.toFixed(2)
  }
  return amount.toFixed(2)
}

export default function YieldCalculator({
  isOpen,
  onClose,
  onSelectPoolToDeposit,
  walletBalanceUsdc,
  pools,
}: YieldCalculatorProps) {
  const activePools = pools && pools.length > 0 ? pools : ARCIS_POOLS
  const [principal, setPrincipal] = useState<string>('5000')
  const defaultPoolId = activePools.length > 0 ? activePools[0].id : ''
  const [selectedPoolId, setSelectedPoolId] = useState<string>(defaultPoolId)
  const [compoundFreq] = useState<'daily' | 'monthly' | 'yearly'>('daily')

  // Systematic input and state clearing on wallet disconnect
  const resetFormInputs = useCallback(() => {
    setPrincipal('')
  }, [])

  useClearOnWalletDisconnect(resetFormInputs)

  // Standard body scroll lock
  useBodyScrollLock(isOpen)

  // Accessibility: Close on Escape key
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  const principalNum = Math.max(0, parseFloat(principal) || 0)
  const selectedPool = activePools.find((p) => p.id === selectedPoolId) || activePools[0]

  if (!isOpen) return null

  // Compounding math: A = P * (1 + r/n)^(n*t)
  const calculateCompoundReturn = (days: number, apyPercent: number) => {
    const r = apyPercent / 100
    const t = days / 365
    let n = 365
    if (compoundFreq === 'monthly') n = 12
    if (compoundFreq === 'yearly') n = 1

    const finalAmount = principalNum * Math.pow(1 + r / n, n * t)
    const yieldEarned = Math.max(0, finalAmount - principalNum)
    return {
      finalAmount,
      yieldEarned,
    }
  }

  const periods = [
    { label: '30 Days', days: 30 },
    { label: '90 Days', days: 90 },
    { label: '180 Days', days: 180 },
    { label: '1 Year', days: 365 },
  ]

  const quickAmounts = ['500', '1000', '5000']

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[999] flex items-center justify-center p-4 sm:p-6 overflow-y-auto backdrop-blur-md overscroll-contain touch-none animate-in fade-in duration-200"
      style={{ backgroundColor: 'var(--v2-scrim)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Compound Interest Calculator"
        className="modal-unzoom-100 relative w-full max-w-[660px] my-auto rounded-2xl overflow-y-auto bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22)] p-6 sm:p-7 animate-in fade-in zoom-in-95 duration-200"
        style={{
          maxHeight: 'min(90vh, 880px)',
          fontFamily: 'var(--v2-font-sans)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button
          onClick={onClose}
          type="button"
          aria-label="Close calculator"
          className="absolute top-5 right-5 w-8 h-8 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer z-10 v2-focus-ring"
        >
          <X size={16} />
        </button>

        {/* Modal Header */}
        <div className="mb-6 pr-10">
          <div className="flex items-center gap-2 mb-1">
            <TrendingUp size={15} className="text-[var(--v2-accent)]" />
            <span
              className="text-xs font-medium text-[var(--v2-accent-hover)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              Yield simulator &amp; ROI projection
            </span>
          </div>
          <h2 className="m-0 text-xl sm:text-2xl font-semibold text-[var(--v2-ink)] tracking-[-0.02em]">
            Compound Interest Calculator
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-[var(--v2-ink-muted)]">
            Simulate real asset growth, vault revenue shares, and LP trading fee yields on Arc Network.
          </p>
        </div>

        {/* Principal Input */}
        <div className="mb-5">
          <label className="block text-xs font-semibold text-[var(--v2-ink-muted)] mb-2">
            Principal investment
          </label>

          <div className="relative mb-2.5">
            <input
              type="number"
              min="0"
              step="any"
              value={principal}
              onChange={(e) => setPrincipal(e.target.value)}
              placeholder="5000"
              className="w-full bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 rounded-xl py-3.5 pl-4 pr-22 text-base font-semibold text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-tabular outline-none transition-[border-color,box-shadow]"
            />
            <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5 pointer-events-none">
              <img src={UsdcIcon} alt="USDC" className="w-4 h-4 object-contain" />
              <span className="text-xs font-semibold text-[var(--v2-ink)]">USDC</span>
            </div>
          </div>

          {/* Allocation hint for Dual-Asset LP pools */}
          {selectedPool.isLpPool && selectedPool.tokens.length >= 2 && principalNum > 0 && (
            <div className="flex items-center gap-2 flex-wrap mb-2.5 px-3 py-2 rounded-lg bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/15 text-[11px] text-[var(--v2-ink-muted)]">
              <span className="text-[var(--v2-accent-hover)] font-semibold">Simulated LP split:</span>
              <span className="v2-tabular text-[var(--v2-ink)]">
                {((principalNum * (selectedPool.reserves?.ratioA || 50)) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })} USDC in {selectedPool.tokens[0].symbol}
                {' + '}
                {((principalNum * (100 - (selectedPool.reserves?.ratioA || 50))) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })} USDC in {selectedPool.tokens[1].symbol}
              </span>
            </div>
          )}

          {/* Quick Amount Chips */}
          <div className="flex gap-2 flex-wrap items-center">
            {walletBalanceUsdc && parseFloat(walletBalanceUsdc) > 0 && (() => {
              const active = principal === parseFloat(walletBalanceUsdc).toFixed(2)
              return (
                <button
                  type="button"
                  onClick={() => setPrincipal(parseFloat(walletBalanceUsdc).toFixed(2))}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer v2-tabular v2-focus-ring border ${
                    active
                      ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/30 text-[var(--v2-accent-hover)]'
                      : 'bg-[var(--v2-surface-subtle)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
                  }`}
                >
                  <Wallet size={12} className="shrink-0" />
                  <img src={UsdcIcon} alt="USDC" className="w-3.5 h-3.5 object-contain shrink-0" />
                  <span>{parseFloat(walletBalanceUsdc).toFixed(2)} USDC</span>
                </button>
              )
            })()}
            {quickAmounts.map((amt) => {
              const active = principal === amt
              return (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setPrincipal(amt)}
                  className={`inline-flex items-center px-3 py-1.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer v2-tabular v2-focus-ring border ${
                    active
                      ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/30 text-[var(--v2-accent-hover)]'
                      : 'bg-[var(--v2-surface-subtle)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
                  }`}
                >
                  {parseInt(amt).toLocaleString()} USDC
                </button>
              )
            })}
          </div>
        </div>

        {/* Select Target Pool */}
        <div className="mb-5">
          <label className="block text-xs font-semibold text-[var(--v2-ink-muted)] mb-2">
            Target pool strategy
          </label>

          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))' }}>
            {activePools.map((p) => {
              const isSelected = selectedPoolId === p.id
              const isLp = p.isLpPool && p.tokens.length >= 2
              const shortName = isLp
                ? `${p.tokens[0].symbol} / ${p.tokens[1].symbol}`
                : p.name.replace(' Settlement Pool', ' Pool').replace(' Cross-Chain', '')

              const tokenAIcon = getTokenIcon(p.tokens[0]?.symbol || 'USDC')
              const tokenBIcon = isLp ? getTokenIcon(p.tokens[1]?.symbol || '') : null

              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPoolId(p.id)}
                  className={`p-3 rounded-xl text-left cursor-pointer transition-[background-color,border-color,color] duration-150 v2-focus-ring border ${
                    isSelected
                      ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/35'
                      : 'bg-[#F7FAFF] border-[var(--v2-border)] hover:border-[var(--v2-border-strong)]'
                  }`}
                >
                  <div className="flex items-center gap-1 mb-1.5">
                    <img src={tokenAIcon} alt={p.tokens[0]?.symbol || ''} className="w-3.5 h-3.5 object-contain" />
                    {tokenBIcon && (
                      <img src={tokenBIcon} alt={p.tokens[1]?.symbol || ''} className="w-3.5 h-3.5 object-contain" />
                    )}
                  </div>
                  <div className={`text-xs font-semibold truncate mb-0.5 ${isSelected ? 'text-[var(--v2-ink)]' : 'text-[var(--v2-ink-muted)]'}`}>
                    {shortName}
                  </div>
                  <div className={`text-xs font-semibold v2-tabular ${isSelected ? 'text-[var(--v2-mainnet-text)]' : 'text-[var(--v2-ink)]'}`}>
                    {p.apy.toFixed(2)}% {p.apyType}
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* ── Compounding Projections Table ── */}
        <div className="rounded-xl p-4 mb-6 bg-[#F7FAFF] border border-[var(--v2-border)]">
          <div className="flex justify-between items-start mb-3.5">
            <div>
              <span className="text-sm font-semibold text-[var(--v2-ink)] block">
                Projected Returns: {selectedPool.name}
              </span>
              <span className="text-[11px] text-[var(--v2-ink-muted)] mt-0.5 block">
                {selectedPool.isLpPool && selectedPool.tokens.length >= 2
                  ? `Real trading fee yield earned in ${selectedPool.tokens[0].symbol} + ${selectedPool.tokens[1].symbol}`
                  : `Real protocol revenue distributed in ${selectedPool.tokens[0]?.symbol || 'USDC'}`}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            {periods.map((period) => {
              const res = calculateCompoundReturn(period.days, selectedPool.apy)
              const isLp = Boolean(selectedPool.isLpPool && selectedPool.tokens && selectedPool.tokens.length >= 2)

              if (!isLp) {
                const token = selectedPool.tokens[0] || { symbol: 'USDC' }
                const tokenIcon = getTokenIcon(token.symbol)
                const price = getTokenUsdPrice(token.symbol)
                const tokenAmount = res.yieldEarned / price

                return (
                  <div
                    key={period.days}
                    className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--v2-surface-solid)] border border-[var(--v2-border)]"
                  >
                    <span className="text-xs font-medium text-[var(--v2-ink-muted)]">
                      {period.label}
                    </span>
                    <div className="flex flex-col items-end gap-1">
                      <div className="inline-flex items-center gap-1.5 leading-none">
                        <img src={tokenIcon} alt={token.symbol} className="w-3.5 h-3.5 object-contain shrink-0" />
                        <span className="text-sm font-semibold text-[var(--v2-mainnet-text)] v2-tabular">
                          +{formatTokenYield(tokenAmount, token.symbol)} {token.symbol}
                        </span>
                        {principalNum > 0 && (
                          <span className="text-[11px] text-[var(--v2-ink-muted)] font-semibold v2-tabular">
                            (+{((res.yieldEarned / principalNum) * 100).toFixed(2)}%)
                          </span>
                        )}
                      </div>
                      {token.symbol.toUpperCase() !== 'USDC' && (
                        <span className="text-[11px] text-[var(--v2-ink-muted)] v2-tabular leading-none">
                          ≈ {res.yieldEarned.toFixed(2)} USDC
                        </span>
                      )}
                    </div>
                  </div>
                )
              }

              const tokenA = selectedPool.tokens[0]
              const tokenB = selectedPool.tokens[1]
              const iconA = getTokenIcon(tokenA.symbol)
              const iconB = getTokenIcon(tokenB.symbol)
              const ratioA = (selectedPool.reserves?.ratioA || 50) / 100
              const ratioB = 1 - ratioA
              const priceA = getTokenUsdPrice(tokenA.symbol)
              const priceB = getTokenUsdPrice(tokenB.symbol)
              const amountA = (res.yieldEarned * ratioA) / priceA
              const amountB = (res.yieldEarned * ratioB) / priceB

              return (
                <div
                  key={period.days}
                  className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-[var(--v2-surface-solid)] border border-[var(--v2-border)]"
                >
                  <span className="text-xs font-medium text-[var(--v2-ink-muted)]">
                    {period.label}
                  </span>
                  <div className="flex flex-col items-end gap-1">
                    <div className="inline-flex items-center gap-1.5 leading-none">
                      <img src={UsdcIcon} alt="USDC" className="w-3.5 h-3.5 object-contain shrink-0" />
                      <span className="text-sm font-semibold text-[var(--v2-mainnet-text)] v2-tabular">
                        +{res.yieldEarned.toFixed(2)} USDC
                      </span>
                      {principalNum > 0 && (
                        <span className="text-[11px] text-[var(--v2-ink-muted)] font-semibold v2-tabular">
                          (+{((res.yieldEarned / principalNum) * 100).toFixed(2)}%)
                        </span>
                      )}
                    </div>

                    <div className="inline-flex items-center gap-1.5 flex-wrap justify-end leading-none text-[11px] text-[var(--v2-ink-muted)]">
                      <span className="text-[10.5px]">Earned in:</span>
                      <div className="inline-flex items-center gap-1">
                        <img src={iconA} alt={tokenA.symbol} className="w-3 h-3 object-contain shrink-0" />
                        <span className="font-semibold text-[var(--v2-ink)] v2-tabular">
                          {formatTokenYield(amountA, tokenA.symbol)} {tokenA.symbol}
                        </span>
                      </div>
                      <span>+</span>
                      <div className="inline-flex items-center gap-1">
                        <img src={iconB} alt={tokenB.symbol} className="w-3 h-3 object-contain shrink-0" />
                        <span className="font-semibold text-[var(--v2-ink)] v2-tabular">
                          {formatTokenYield(amountB, tokenB.symbol)} {tokenB.symbol}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          <p className="text-[11px] text-[var(--v2-ink-muted)] mt-3.5 text-center leading-relaxed">
            Linear stream and compound projections assume constant base APY compounding {compoundFreq}. For LP pools, your USDC capital is simulated as a balanced 50/50 split across paired assets. Trading fee yield accumulates in {selectedPool.tokens.map((t) => t.symbol).join(' + ')} and is summarized in USDC equivalent.
          </p>
        </div>

        {/* Deposit Shortcut Button */}
        {onSelectPoolToDeposit && (
          <button
            type="button"
            onClick={() => {
              onSelectPoolToDeposit(selectedPool)
              onClose()
            }}
            className="meridian-cta-btn w-full py-3.5 px-6 rounded-full font-semibold text-sm bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_14px_32px_-10px_rgba(11,83,191,0.48)] transition-[transform,background-color,box-shadow] duration-150 flex items-center justify-center gap-2 select-none active:scale-[0.98] cursor-pointer v2-focus-ring"
          >
            <Plus size={16} />
            <span>{selectedPool.isLpPool ? 'Add Liquidity' : 'Deposit'}</span>
          </button>
        )}
      </div>
    </div>,
    document.body
  )
}

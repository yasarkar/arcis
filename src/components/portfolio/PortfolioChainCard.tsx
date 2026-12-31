import React from 'react'
import { ChevronDown, ArrowRightLeft, ArrowUpRight, Globe } from 'lucide-react'
import { ChainIcon } from '../common/ChainIcon'
import { PinnedNetworkIcon, PinnedTokenIcon } from '../common/PinnedIcons'
import { getChainDisplayName, getChainIconId } from '../../config/chainMeta'
import { getTokenAddress } from '../../config/networks/networkRegistry'
import { UsdcIcon, EurcIcon, CirBtcIcon, PhrsIcon } from '../../config/tokenIcons'
import { formatFiatEstimate } from '../../hooks/useLiveTokenPrices'
import { getNativeGasPrice, type ChainBalanceItem } from '../../services/portfolio'

interface PortfolioChainCardProps {
  chainKey: string
  chainData?: ChainBalanceItem
  isExpanded: boolean
  onToggle: () => void
  chainTotalUsd: number
  prices?: Record<string, number> | null
  hideBalances: boolean
  onNavigateToTab?: (tab: string, chainKey?: string) => void
  onClose: () => void
}

export function PortfolioChainCard({
  chainKey,
  chainData,
  isExpanded,
  onToggle,
  chainTotalUsd,
  prices,
  hideBalances,
  onNavigateToTab,
  onClose,
}: PortfolioChainCardProps) {
  const chainName = chainData?.chainName || getChainDisplayName(chainKey)
  const iconId = getChainIconId(chainKey)
  const isArc = chainKey === 'Arc_Testnet' || chainKey === 'Arc'

  const hasEurc = Boolean(getTokenAddress(chainKey, 'EURC'))
  const hasCirbtc = Boolean(getTokenAddress(chainKey, 'cirBTC'))
  const hasWeth = Boolean(getTokenAddress(chainKey, 'WETH'))

  const usdcAmount = chainData?.usdc || '0.00'
  const eurcAmount = chainData?.eurc || (hasEurc ? '0.00' : undefined)
  const cirbtcAmount = chainData?.cirbtc || (hasCirbtc ? '0.00000' : undefined)
  const wethAmount = chainData?.weth || (hasWeth ? '0.0000' : undefined)
  const nativeAmount = chainData?.nativeAmount || '0.0000'
  const nativeSymbol = chainData?.nativeSymbol || (isArc ? 'USDC' : 'ETH')

  const tokenRowClass =
    'p-2 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] flex items-center justify-between'
  const quickActionClass =
    'px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] hover:border-[var(--v2-accent)]/35 transition-[color,background-color,border-color] duration-150 flex items-center gap-1.5 cursor-pointer v2-focus-ring'

  return (
    <div
      onClick={onToggle}
      className={`group relative rounded-2xl transition-[border-color,box-shadow,background-color] duration-200 border cursor-pointer select-none overflow-hidden bg-[var(--v2-surface-solid)] ${
        isExpanded
          ? 'border-[var(--v2-accent)]/40 shadow-[0_12px_28px_-16px_rgba(11,83,191,0.18)]'
          : 'border-[var(--v2-border)] hover:border-[var(--v2-border-strong)]'
      }`}
    >
      {/* Primary Chain Row */}
      <div className="p-3.5 flex items-center justify-between">
        {/* Left: Chain Icon & Name */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full overflow-hidden flex items-center justify-center shrink-0 border border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]">
            <ChainIcon
              chainKeyOrIconId={chainKey}
              name={chainName}
              size={36}
              className="rounded-full overflow-hidden"
            />
          </div>

          <div className="min-w-0">
            <span className="text-sm font-semibold text-[var(--v2-ink)] tracking-tight truncate block">
              {chainName}
            </span>
          </div>
        </div>

        {/* Right: Total Chain USD Value */}
        <div className="flex items-center gap-2.5 shrink-0 text-right">
          <div className="flex items-baseline justify-end gap-1">
            <span
              className="text-base font-semibold text-[var(--v2-ink)] tracking-tight v2-tabular"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              {hideBalances
                ? '$••••••'
                : `$${chainTotalUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            </span>
            <span className="text-[11px] font-semibold text-[var(--v2-ink-muted)]">USD</span>
          </div>

          <ChevronDown
            size={14}
            aria-hidden="true"
            className={`transition-transform duration-200 shrink-0 ${
              isExpanded
                ? 'rotate-180 text-[var(--v2-accent)]'
                : 'text-[var(--v2-ink-subtle)] group-hover:text-[var(--v2-ink)]'
            }`}
            style={{ transitionTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)' }}
          />
        </div>
      </div>

      {/* ── Sub-Tokens Accordion (Revealed on Click) ── */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`transition-[max-height,opacity,padding] duration-300 ease-out border-t border-[var(--v2-border)] bg-[var(--v2-canvas)] px-3.5 overflow-hidden ${
          isExpanded ? 'max-h-[760px] py-3 opacity-100' : 'max-h-0 py-0 opacity-0 pointer-events-none border-t-0'
        }`}
      >
        <div className="space-y-2">
          {/* Native Gas Token Row (for Non-Arc Chains with distinct native token like ETH, POL, AVAX, S, SEI) */}
          {!isArc && (
            <div className={tokenRowClass}>
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 overflow-hidden bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)]">
                  {nativeSymbol.toLowerCase() === 's' || iconId === 'sonic' ? (
                    <PinnedNetworkIcon name="sonic" variant="mono" size={22} className="text-[var(--v2-ink)]" />
                  ) : nativeSymbol.toLowerCase() === 'xpl' || iconId === 'plasma' ? (
                    <PinnedTokenIcon symbol="xpl" variant="mono" size={22} className="text-[var(--v2-ink)]" />
                  ) : nativeSymbol.toLowerCase() === 'phrs' || iconId === 'pharos' ? (
                    <img src={PhrsIcon} alt="PHRS" className="w-full h-full object-contain rounded-full" />
                  ) : nativeSymbol.toLowerCase() === 'okb' || iconId === 'x-layer' || iconId === 'xlayer' ? (
                    <PinnedTokenIcon symbol="okb" variant="mono" size={22} className="text-[var(--v2-ink)]" />
                  ) : (
                    <PinnedTokenIcon
                      symbol={nativeSymbol.toLowerCase() === 'pol' ? 'pol' : nativeSymbol.toLowerCase()}
                      variant="branded"
                      size={22}
                      className="w-full h-full object-contain"
                    />
                  )}
                </div>
                <span className="text-xs font-semibold text-[var(--v2-ink)]">{nativeSymbol}</span>
              </div>

              <div className="text-right">
                <div className="text-xs font-semibold text-[var(--v2-ink)] v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  {hideBalances ? '••••••' : `${nativeAmount} ${nativeSymbol}`}
                </div>
                <div className="text-[11px] text-[var(--v2-ink-muted)] v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  {hideBalances
                    ? '≈ $••••••'
                    : formatFiatEstimate(nativeAmount, nativeSymbol, prices) ||
                      `≈ $${(parseFloat(nativeAmount || '0') * getNativeGasPrice(nativeSymbol, prices)).toFixed(2)} USD`}
                </div>
              </div>
            </div>
          )}

          {/* USDC Token Row */}
          <div className={tokenRowClass}>
            <div className="flex items-center gap-2.5">
              <img src={UsdcIcon} alt="USDC" className="w-8 h-8 object-contain" />
              <span className="text-xs font-semibold text-[var(--v2-ink)]">USDC</span>
            </div>

            <div className="text-right">
              <div className="text-xs font-semibold text-[var(--v2-ink)] v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                {hideBalances ? '••••••' : `${usdcAmount} USDC`}
              </div>
              <div className="text-[11px] text-[var(--v2-ink-muted)] v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                {hideBalances
                  ? '≈ $••••••'
                  : formatFiatEstimate(usdcAmount, 'USDC', prices) ||
                    `≈ $${parseFloat(usdcAmount || '0').toFixed(2)} USD`}
              </div>
            </div>
          </div>

          {/* EURC Token Row */}
          {hasEurc && (
            <div className={tokenRowClass}>
              <div className="flex items-center gap-2.5">
                <img src={EurcIcon} alt="EURC" className="w-8 h-8 object-contain" />
                <span className="text-xs font-semibold text-[var(--v2-ink)]">EURC</span>
              </div>

              <div className="text-right">
                <div className="text-xs font-semibold text-[var(--v2-ink)] v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  {hideBalances ? '••••••' : `${eurcAmount} EURC`}
                </div>
                <div className="text-[11px] text-[var(--v2-ink-muted)] v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  {hideBalances
                    ? '≈ $••••••'
                    : formatFiatEstimate(eurcAmount, 'EURC', prices) ||
                      `≈ ${(parseFloat(eurcAmount || '0') * (prices?.EURC || 1.08)).toFixed(2)} USD`}
                </div>
              </div>
            </div>
          )}

          {/* cirBTC Token Row */}
          {hasCirbtc && (
            <div className={tokenRowClass}>
              <div className="flex items-center gap-2.5">
                <img src={CirBtcIcon} alt="cirBTC" className="w-8 h-8 object-contain" />
                <span className="text-xs font-semibold text-[var(--v2-ink)]">cirBTC</span>
              </div>

              <div className="text-right">
                <div className="text-xs font-semibold text-[var(--v2-ink)] v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  {hideBalances ? '••••••' : `${cirbtcAmount} cirBTC`}
                </div>
                <div className="text-[11px] text-[var(--v2-ink-muted)] v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  {hideBalances
                    ? '≈ $••••••'
                    : formatFiatEstimate(cirbtcAmount, 'cirBTC', prices) ||
                      `≈ ${(parseFloat(cirbtcAmount || '0') * (prices?.cirBTC || prices?.BTC || 85000)).toFixed(2)} USD`}
                </div>
              </div>
            </div>
          )}

          {/* WETH Token Row */}
          {hasWeth && (
            <div className={tokenRowClass}>
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)]">
                  <PinnedTokenIcon symbol="eth" variant="branded" size={20} className="w-6 h-6 object-contain" />
                </div>
                <span className="text-xs font-semibold text-[var(--v2-ink)]">WETH</span>
              </div>

              <div className="text-right">
                <div className="text-xs font-semibold text-[var(--v2-ink)] v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  {hideBalances ? '••••••' : `${wethAmount} WETH`}
                </div>
                <div className="text-[11px] text-[var(--v2-ink-muted)] v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  {hideBalances
                    ? '≈ $••••••'
                    : formatFiatEstimate(wethAmount, 'WETH', prices) ||
                      `≈ ${(parseFloat(wethAmount || '0') * (prices?.WETH || prices?.ETH || 2500)).toFixed(2)} USD`}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Quick Action Shortcuts */}
        {onNavigateToTab && (
          <div className="mt-2.5 pt-2.5 border-t border-[var(--v2-border)] flex items-center justify-start gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onClose()
                onNavigateToTab('swap', chainKey)
              }}
              className={quickActionClass}
            >
              <ArrowRightLeft size={12} aria-hidden="true" />
              <span>Swap</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onClose()
                onNavigateToTab('send', chainKey)
              }}
              className={quickActionClass}
            >
              <ArrowUpRight size={12} aria-hidden="true" />
              <span>Send</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onClose()
                onNavigateToTab('bridge', chainKey)
              }}
              className={quickActionClass}
            >
              <Globe size={12} aria-hidden="true" />
              <span>Bridge</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

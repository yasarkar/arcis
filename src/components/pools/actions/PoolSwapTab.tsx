import React from 'react'
import { AlertCircle, ArrowUpDown } from 'lucide-react'
import { AssetInputPanel } from '../../fintech'
import { InfoTooltip } from '../../common/Tooltip'
import { formatFiatEstimate } from '../../../hooks/useLiveTokenPrices'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import CirBtcIcon from '../../../assets/Token-Icon/cirBTC Token.svg'
import { WethIcon } from '../../../config/tokenIcons'

interface PoolSwapTabProps {
  isPoolEmpty: boolean
  swapTokenIn: string
  swapTokenOut: string
  swapAmountIn: string
  calculatedSwapOut: string
  minSwapOutStr: string
  swapWalletBalTokenInStr: string
  swapWalletBalTokenIn: number
  priceImpactPct: number
  feePercent: number
  slippage: number
  tokenPrices: any
  pool: any
  livePoolRate: number
  isProcessing: boolean
  onSwapAmountChange: (val: string) => void
  onSelectPercentage: (pct: number) => void
  isResolvingMax?: boolean
  gasReserveNotice?: string | null
  onFlipDirection: () => void
}

export const PoolSwapTab: React.FC<PoolSwapTabProps> = ({
  isPoolEmpty,
  swapTokenIn,
  swapTokenOut,
  swapAmountIn,
  calculatedSwapOut,
  minSwapOutStr,
  swapWalletBalTokenInStr,
  swapWalletBalTokenIn,
  priceImpactPct,
  feePercent,
  slippage,
  tokenPrices,
  pool,
  livePoolRate,
  isProcessing,
  onSwapAmountChange,
  onSelectPercentage,
  isResolvingMax = false,
  gasReserveNotice = null,
  onFlipDirection,
}) => {
  const swapAmountInNum = parseFloat(swapAmountIn) || 0

  const getTokenIcon = (symbol: string) => {
    if (symbol === 'EURC') return EurcIcon
    if (symbol === 'WETH' || symbol === 'ETH') return WethIcon
    if (symbol === 'cirBTC' || symbol === 'BTC') return CirBtcIcon
    return UsdcIcon
  }

  return (
    <div className="mb-4 space-y-2">
      {isPoolEmpty && (
        <div className="mb-2 p-3 rounded-xl bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 text-xs text-[var(--v2-testnet)] leading-relaxed flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <strong className="block mb-0.5">Pool Reserves Empty (0 Liquidity)</strong>
            This AMM pool currently has 0 reserves on Arc. Swaps cannot be executed until initial liquidity is provided via <strong>Dual-Asset Deposit</strong>.
          </div>
        </div>
      )}

      {/* Input: YOU PAY */}
      <AssetInputPanel
        surface="light"
        label="You pay"
        amount={swapAmountIn}
        onAmountChange={onSwapAmountChange}
        placeholder={swapTokenIn === 'cirBTC' || swapTokenIn.toLowerCase().includes('btc') ? '0.0000' : swapTokenIn === 'WETH' ? '0.0000' : '0.00'}
        tokenSymbol={swapTokenIn}
        tokenIcon={getTokenIcon(swapTokenIn)}
        tokenListAvailable={false}
        balance={swapWalletBalTokenInStr}
        onMaxClick={() => onSelectPercentage(100)}
        quickPercentages={[25, 50, 75, 100]}
        onSelectPercentage={onSelectPercentage}
        fiatEstimate={formatFiatEstimate(
          swapAmountIn,
          swapTokenIn,
          tokenPrices,
          livePoolRate > 0 ? livePoolRate : pool?.exchangeRate
        )}
        disabled={isProcessing || isResolvingMax}
        gasReserveNotice={gasReserveNotice}
      />

      {/* Flip Button */}
      <div className="flex justify-center -my-2 z-10 relative">
        <button
          type="button"
          onClick={onFlipDirection}
          aria-label="Flip swap direction"
          className="w-8 h-8 rounded-full bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border-strong)] flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent-hover)] transition-[color,background-color,transform] shadow-sm active:scale-95 cursor-pointer v2-focus-ring"
        >
          <ArrowUpDown size={14} />
        </button>
      </div>

      {/* Output: YOU RECEIVE */}
      <AssetInputPanel
        surface="light"
        label="You receive (estimated)"
        amount={calculatedSwapOut}
        readOnly={true}
        placeholder={swapTokenOut === 'cirBTC' || swapTokenOut.toLowerCase().includes('btc') ? '0.0000' : swapTokenOut === 'WETH' ? '0.0000' : '0.00'}
        tokenSymbol={swapTokenOut}
        tokenIcon={getTokenIcon(swapTokenOut)}
        tokenListAvailable={false}
        fiatEstimate={formatFiatEstimate(
          calculatedSwapOut,
          swapTokenOut,
          tokenPrices,
          livePoolRate > 0 ? livePoolRate : pool?.exchangeRate
        )}
        disabled={isProcessing}
      />

      {/* Pre-Execution Summary Breakdown Card */}
      {swapAmountInNum > 0 && (
        <div className="rounded-xl p-3 mt-3.5 bg-[#F7FAFF] border border-[var(--v2-border)] text-[11px] flex flex-col gap-1.5">
          <div className="flex justify-between items-center text-[var(--v2-ink-muted)]">
            <div className="flex items-center gap-1">
              <span>Minimum Received ({slippage}% Slippage):</span>
              <InfoTooltip
                surface="light"
                content="Guaranteed minimum amount received after maximum slippage tolerance."
                position="top"
                align="start"
                size={11}
                iconClassName="w-3 h-3 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] cursor-help transition-colors"
              />
            </div>
            <span className="text-[var(--v2-ink)] font-semibold v2-tabular">{minSwapOutStr} {swapTokenOut}</span>
          </div>
          <div className="flex justify-between items-center text-[var(--v2-ink-muted)]">
            <div className="flex items-center gap-1">
              <span>AMM Swap Fee ({feePercent}%):</span>
              <InfoTooltip
                surface="light"
                content="Fee rewarded directly to liquidity pool providers supporting this trade."
                position="top"
                align="start"
                size={11}
                iconClassName="w-3 h-3 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] cursor-help transition-colors"
              />
            </div>
            <span className="text-[var(--v2-ink)] v2-tabular">{(swapAmountInNum * (feePercent / 100)).toFixed(4)} {swapTokenIn}</span>
          </div>
          <div className="flex justify-between items-center text-[var(--v2-ink-muted)]">
            <div className="flex items-center gap-1">
              <span>Estimated Price Impact:</span>
              <InfoTooltip
                surface="light"
                content="Estimated impact of your swap size on pool exchange rates."
                position="top"
                align="start"
                size={11}
                iconClassName="w-3 h-3 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] cursor-help transition-colors"
              />
            </div>
            <span
              className="font-semibold v2-tabular"
              style={{
                color: priceImpactPct > 3 ? 'var(--v2-danger)' : priceImpactPct > 1 ? 'var(--v2-testnet)' : 'var(--v2-mainnet-text)',
              }}
            >
              {priceImpactPct <= 0 ? '< 0.01%' : `${priceImpactPct.toFixed(2)}%`}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

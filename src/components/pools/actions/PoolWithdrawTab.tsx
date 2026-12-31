import React from 'react'
import { Plus, Layers } from 'lucide-react'
import { AssetInputPanel } from '../../fintech'
import { InfoTooltip } from '../../common/Tooltip'
import { formatFiatEstimate } from '../../../hooks/useLiveTokenPrices'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import CirBtcIcon from '../../../assets/Token-Icon/cirBTC Token.svg'
import { WethIcon } from '../../../config/tokenIcons'

interface PoolWithdrawTabProps {
  isLp: boolean
  isVault: boolean
  lpPayoutMode: 'usdc' | 'dual'
  setLpPayoutMode: (mode: 'usdc' | 'dual') => void
  amount: string
  depositLabel: string
  depositTokenSymbol: string
  numericBalanceStr: string
  userStaked: number
  handleAmountInputChange: (val: string) => void
  handlePercentageChange: (pct: number) => void
  tokenPrices: any
  livePoolRate: number
  pool: any
  isProcessing: boolean
  errorMsg: string | null
  inputAmountNum: number
  withdrawAssetReturns: {
    amountA: string
    amountB: string
  } | null
  tokenASymbol: string
  counterTokenSymbol: string
  exchangeRate: number
  slippage: number
}

export const PoolWithdrawTab: React.FC<PoolWithdrawTabProps> = ({
  isLp,
  isVault,
  lpPayoutMode,
  setLpPayoutMode,
  amount,
  depositLabel,
  depositTokenSymbol,
  numericBalanceStr,
  handleAmountInputChange,
  handlePercentageChange,
  tokenPrices,
  livePoolRate,
  pool,
  isProcessing,
  errorMsg,
  inputAmountNum,
  withdrawAssetReturns,
  tokenASymbol,
  counterTokenSymbol,
  exchangeRate,
  slippage,
}) => {
  const depositTokenIcon = depositTokenSymbol === 'EURC' || depositTokenSymbol.includes('EURC')
    ? EurcIcon
    : (depositTokenSymbol === 'WETH' || depositTokenSymbol === 'ETH' || depositTokenSymbol.includes('WETH') || depositTokenSymbol.includes('ETH'))
      ? WethIcon
      : (depositTokenSymbol === 'cirBTC' || depositTokenSymbol === 'BTC' || depositTokenSymbol.includes('cirBTC') || depositTokenSymbol.includes('BTC'))
        ? CirBtcIcon
        : UsdcIcon

  const hasUsdc = Boolean(pool?.tokens?.some((t: { symbol?: string }) => t.symbol === 'USDC'))

  return (
    <div>
      {/* LP Withdraw Payout Switcher */}
      {isLp && (
        <div className="flex gap-2 mb-4">
          {hasUsdc && (
            <button
              type="button"
              onClick={() => setLpPayoutMode('usdc')}
              className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5 transition-[background-color,border-color,color] duration-150 v2-focus-ring border ${
                lpPayoutMode === 'usdc'
                  ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/30 text-[var(--v2-accent-hover)]'
                  : 'bg-[var(--v2-surface-subtle)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
              }`}
            >
              <Plus size={13} className="text-[var(--v2-accent)]" />
              <span>Single Token</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setLpPayoutMode('dual')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-[background-color,border-color,color] duration-150 v2-focus-ring border ${
              hasUsdc ? 'cursor-pointer' : 'cursor-default'
            } ${
              !hasUsdc || lpPayoutMode === 'dual'
                ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/30 text-[var(--v2-accent-hover)]'
                : 'bg-[var(--v2-surface-subtle)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
            }`}
          >
            <Layers size={13} />
            <span>{hasUsdc ? 'Both Tokens' : `Dual Payout (${tokenASymbol} + ${counterTokenSymbol})`}</span>
          </button>
        </div>
      )}

      {/* Single Token / Zap Withdraw input */}
      <div className="mb-4">
        <AssetInputPanel
          surface="light"
          label={depositLabel}
          amount={amount}
          onAmountChange={handleAmountInputChange}
          placeholder={depositTokenSymbol === 'cirBTC' || depositTokenSymbol.toLowerCase().includes('btc') ? '0.0000' : '0.00'}
          tokenSymbol={depositTokenSymbol}
          tokenIcon={depositTokenIcon}
          tokenListAvailable={false}
          balance={numericBalanceStr}
          onMaxClick={() => handlePercentageChange(100)}
          quickPercentages={[25, 50, 75, 100]}
          onSelectPercentage={handlePercentageChange}
          fiatEstimate={formatFiatEstimate(
            amount,
            depositTokenSymbol,
            tokenPrices,
            livePoolRate > 0 ? livePoolRate : pool?.exchangeRate
          )}
          disabled={isProcessing}
          error={Boolean(errorMsg && (errorMsg.toLowerCase().includes('exceeds') || errorMsg.toLowerCase().includes('insufficient')))}
        />
      </div>

      {/* Proportional Withdrawal Breakdown (LP Pools) */}
      {isLp && inputAmountNum > 0 && withdrawAssetReturns && (
        <div className="rounded-xl p-3 mb-4 bg-[#F7FAFF] border border-[var(--v2-border)] text-[11px] flex flex-col gap-1.5">
          <div className="flex justify-between items-center text-[var(--v2-ink-muted)]">
            <div className="flex items-center gap-1">
              <span>Estimated Return ({lpPayoutMode === 'usdc' ? '100% USDC' : 'Dual Assets'}):</span>
              <InfoTooltip
                surface="light"
                content={
                  lpPayoutMode === 'usdc'
                    ? `Proportional pool assets redeemed and automatically swapped to USDC with ${slippage}% slippage tolerance.`
                    : 'Proportional pool assets redeemed and sent directly to your wallet.'
                }
                position="top"
                align="start"
                size={11}
                iconClassName="w-3 h-3 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] cursor-help transition-colors"
              />
            </div>
            <span className="text-[var(--v2-ink)] font-semibold v2-tabular">
              {lpPayoutMode === 'usdc'
                ? `~${(parseFloat(withdrawAssetReturns.amountA) + (parseFloat(withdrawAssetReturns.amountB) * exchangeRate)).toFixed(2)} ${tokenASymbol}`
                : `~${withdrawAssetReturns.amountA} ${tokenASymbol} + ~${withdrawAssetReturns.amountB} ${counterTokenSymbol}`}
            </span>
          </div>
          <div className="flex justify-between items-center text-[var(--v2-ink-muted)]">
            <div className="flex items-center gap-1">
              <span>Underlying Proportional Assets:</span>
              <InfoTooltip
                surface="light"
                content="Underlying assets corresponding to your LP token share before any conversions."
                position="top"
                align="start"
                size={11}
                iconClassName="w-3 h-3 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] cursor-help transition-colors"
              />
            </div>
            <span className="text-[var(--v2-ink)] v2-tabular">
              {withdrawAssetReturns.amountA} {tokenASymbol} / {withdrawAssetReturns.amountB} {counterTokenSymbol}
            </span>
          </div>
          <div className="flex justify-between items-center text-[var(--v2-ink-muted)]">
            <div className="flex items-center gap-1">
              <span>Slippage Protection:</span>
              <InfoTooltip
                surface="light"
                content="Maximum slippage tolerance applied during the withdrawal and any auto-swap."
                position="top"
                align="start"
                size={11}
                iconClassName="w-3 h-3 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] cursor-help transition-colors"
              />
            </div>
            <span className="text-[var(--v2-ink)] v2-tabular">{slippage}%</span>
          </div>
        </div>
      )}

      {/* Vault Redeem Breakdown */}
      {isVault && inputAmountNum > 0 && (
        <div className="rounded-xl p-3 mb-4 bg-[#F7FAFF] border border-[var(--v2-border)] text-[11px] flex flex-col gap-1.5">
          <div className="flex justify-between text-[var(--v2-ink-muted)]">
            <span>Redeeming Asset:</span>
            <span className="text-[var(--v2-ink)] font-semibold">Pure USDC (Direct to Wallet)</span>
          </div>
          <div className="flex justify-between text-[var(--v2-ink-muted)]">
            <span>Vault Shares Burned:</span>
            <span className="text-[var(--v2-accent-hover)] font-semibold v2-tabular">~{inputAmountNum.toFixed(2)} af-USDC</span>
          </div>
          <div className="flex justify-between text-[var(--v2-ink-muted)]">
            <span>Protocol Lockup / Penalty:</span>
            <span className="text-[var(--v2-mainnet-text)] font-semibold">0% (Flexible / No Penalty)</span>
          </div>
        </div>
      )}
    </div>
  )
}

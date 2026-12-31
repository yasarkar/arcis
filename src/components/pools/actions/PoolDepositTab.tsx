import React from 'react'
import {
  Wallet,
  Globe,
  ChevronDown,
  AlertCircle,
  AlertTriangle,
  Plus,
  Layers,
} from 'lucide-react'
import { AssetInputPanel } from '../../fintech'
import { ChainIcon } from '../../common/ChainIcon'
import { InfoTooltip } from '../../common/Tooltip'
import { CHAIN_META, getChainDisplayName } from '../../../config/bridgeConfig'
import { formatFiatEstimate } from '../../../hooks/useLiveTokenPrices'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import CirBtcIcon from '../../../assets/Token-Icon/cirBTC Token.svg'
import { WethIcon } from '../../../config/tokenIcons'

interface PoolDepositTabProps {
  isLp: boolean
  isVault: boolean
  isPoolEmpty: boolean
  depositSource: 'native' | 'crosschain'
  setDepositSource: (source: 'native' | 'crosschain') => void
  selectedSourceChain: string
  setShowChainDropdown: (show: boolean) => void
  crossChainBalStr: string
  crossChainBalNum: number
  gatewayTotalBalance: string
  lpDepositMethod: 'zap' | 'dual'
  setLpDepositMethod: (method: 'zap' | 'dual') => void
  amount: string
  depositLabel: string
  depositTokenSymbol: string
  numericBalanceStr: string
  handleAmountInputChange: (val: string) => void
  handlePercentageChange: (pct: number) => void
  handleDualTokenAPercentage: (pct: number) => void
  isResolvingMax?: boolean
  gasReserveNotice?: string | null
  // Dual deposit props
  amountA: string
  amountB: string
  handleAmountAChange: (val: string) => void
  handleAmountBChange: (val: string) => void
  tokenASymbol: string
  tokenAIcon: string
  availableWalletTokenA: string
  counterTokenSymbol: string
  counterTokenDecimals: number
  counterWalletBalStr: string
  counterWalletBal: number
  walletBalTokenA: number
  isTokenAEurc: boolean
  // Common calculations
  tokenPrices: any
  livePoolRate: number
  pool: any
  isProcessing: boolean
  errorMsg: string | null
  inputAmountNum: number
  annualYield: number
  dailyYield: number
  estimatedLpMinted: string
  estimatedPoolShare: string
  slippage: number
  // O2 donation warning
  isDualDonationWarn: boolean
  isDualDonationBlock: boolean
  dualDepositBalance: any
  donationPct: number
  setAmountA: (val: string) => void
  setAmountB: (val: string) => void
  setErrorMsg: (msg: string | null) => void
}

export const PoolDepositTab: React.FC<PoolDepositTabProps> = ({
  isLp,
  isVault,
  isPoolEmpty,
  depositSource,
  setDepositSource,
  selectedSourceChain,
  setShowChainDropdown,
  crossChainBalStr,
  crossChainBalNum,
  gatewayTotalBalance,
  lpDepositMethod,
  setLpDepositMethod,
  amount,
  depositLabel,
  depositTokenSymbol,
  numericBalanceStr,
  handleAmountInputChange,
  handlePercentageChange,
  handleDualTokenAPercentage,
  isResolvingMax = false,
  gasReserveNotice = null,
  amountA,
  amountB,
  handleAmountAChange,
  handleAmountBChange,
  tokenASymbol,
  tokenAIcon,
  availableWalletTokenA,
  counterTokenSymbol,
  counterTokenDecimals,
  counterWalletBalStr,
  counterWalletBal,
  walletBalTokenA,
  isTokenAEurc,
  tokenPrices,
  livePoolRate,
  pool,
  isProcessing,
  errorMsg,
  inputAmountNum,
  annualYield,
  dailyYield,
  estimatedLpMinted,
  estimatedPoolShare,
  slippage,
  isDualDonationWarn,
  isDualDonationBlock,
  dualDepositBalance,
  donationPct,
  setAmountA,
  setAmountB,
  setErrorMsg,
}) => {
  const depositTokenIcon = depositTokenSymbol === 'EURC' || depositTokenSymbol.includes('EURC')
    ? EurcIcon
    : (depositTokenSymbol === 'WETH' || depositTokenSymbol === 'ETH' || depositTokenSymbol.includes('WETH') || depositTokenSymbol.includes('ETH'))
      ? WethIcon
      : (depositTokenSymbol === 'cirBTC' || depositTokenSymbol === 'BTC' || depositTokenSymbol.includes('cirBTC') || depositTokenSymbol.includes('BTC'))
        ? CirBtcIcon
        : UsdcIcon

  return (
    <div>
      {/* ── Deposit Source Switcher: Arc Testnet vs Cross-Chain Gateway Zap ── */}
      <div className="grid grid-cols-2 gap-1 bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] rounded-full p-1 mb-4">
        <button
          type="button"
          onClick={() => {
            setDepositSource('native')
            setErrorMsg(null)
          }}
          className={`py-2 px-2.5 rounded-full text-xs flex items-center justify-center gap-1.5 transition-[background-color,border-color,color,box-shadow] duration-150 cursor-pointer v2-focus-ring border ${
            depositSource === 'native'
              ? 'bg-[var(--v2-surface-solid)] border-[var(--v2-accent)]/20 text-[var(--v2-accent-hover)] font-semibold shadow-sm'
              : 'bg-transparent border-transparent text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] font-medium'
          }`}
        >
          <Wallet size={13} className="text-[var(--v2-accent)]" />
          <span>Arc</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (isLp && isPoolEmpty) {
              setErrorMsg(`Cross-Chain liquidity requires existing pool reserves to auto-balance into ${counterTokenSymbol}. Please use Arc Native Dual-Asset Deposit.`)
              return
            }
            setDepositSource('crosschain')
            setErrorMsg(null)
          }}
          disabled={isLp && isPoolEmpty}
          className={`py-2 px-2.5 rounded-full text-xs flex items-center justify-center gap-1.5 transition-[background-color,border-color,color,box-shadow] duration-150 v2-focus-ring border ${
            isLp && isPoolEmpty
              ? 'bg-transparent border-transparent text-[var(--v2-ink-subtle)] opacity-60 cursor-not-allowed'
              : depositSource === 'crosschain'
                ? 'bg-[var(--v2-surface-solid)] border-[var(--v2-accent)]/20 text-[var(--v2-accent-hover)] font-semibold shadow-sm cursor-pointer'
                : 'bg-transparent border-transparent text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] font-medium cursor-pointer'
          }`}
          title={isLp && isPoolEmpty ? 'Cross-Chain liquidity requires existing pool reserves' : undefined}
        >
          <Globe className="w-3.5 h-3.5 text-[var(--v2-accent)]" />
          <span>Cross-Chain</span>
          {isLp && isPoolEmpty && <span className="text-[10px] text-[var(--v2-testnet)] ml-1">(0 Reserves)</span>}
        </button>
      </div>

      {/* ── Cross-Chain Gateway Zap Configuration Area ── */}
      {depositSource === 'crosschain' && (
        <div className="bg-[#F7FAFF] border border-[var(--v2-border)] rounded-xl p-3.5 sm:p-4 mb-4">
          <div className="w-full min-w-0">
            <div className="flex items-center justify-between mb-1.5 ml-1">
              <div className="text-[11px] font-semibold text-[var(--v2-ink-muted)]">
                Source network
              </div>
              <span className="text-[12px] text-[var(--v2-ink-muted)] font-medium v2-tabular">
                Available: <strong className="text-[var(--v2-ink)]">{crossChainBalStr} USDC</strong>
              </span>
            </div>

            <button
              type="button"
              disabled={isProcessing}
              onClick={() => setShowChainDropdown(true)}
              className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-accent-soft)]/50 border border-[var(--v2-control-border)] hover:border-[var(--v2-accent)] transition-colors cursor-pointer select-none text-left v2-focus-ring"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-5 h-5 rounded-full overflow-hidden flex items-center justify-center shrink-0">
                  <ChainIcon
                    chainKeyOrIconId={selectedSourceChain}
                    name={CHAIN_META[selectedSourceChain]?.name || getChainDisplayName(selectedSourceChain)}
                    size={20}
                    className="rounded-full"
                  />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-semibold text-[var(--v2-ink)] truncate">
                    {CHAIN_META[selectedSourceChain]?.name || getChainDisplayName(selectedSourceChain)}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <ChevronDown className="w-3.5 h-3.5 text-[var(--v2-ink-muted)] shrink-0" />
              </div>
            </button>

            {parseFloat(gatewayTotalBalance || '0') <= 0 ? (
              <div className="mt-2.5 p-2.5 rounded-xl bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 text-[11px] text-[var(--v2-testnet)] leading-relaxed flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <div>
                  <strong className="block mb-0.5">No Circle Gateway Balance</strong>
                  Cross-Chain Zap burns deposited USDC from Circle Gateway. Please deposit USDC into Circle Gateway via the <strong>Unified Balance</strong> tab before zapping.
                </div>
              </div>
            ) : crossChainBalNum <= 0 ? (
              <div className="mt-2.5 p-2.5 rounded-xl bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 text-[11px] text-[var(--v2-testnet)] leading-relaxed flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <div>
                  <strong className="block mb-0.5">0 USDC on {CHAIN_META[selectedSourceChain]?.name || selectedSourceChain}</strong>
                  Your Gateway balance on this specific network is 0. Please select another source network with available balance above, or deposit via the <strong>Unified Balance</strong> tab.
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Native LP Deposit Method Switcher (When depositSource === 'native') */}
      {isLp && depositSource === 'native' && (
        <>
          {isPoolEmpty && (
            <div className="mb-3.5 p-3 rounded-xl bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 text-xs text-[var(--v2-testnet)] leading-relaxed flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <strong className="block mb-0.5">Initial Pool Liquidity (0 Reserves)</strong>
                This AMM pool currently has 0 reserves on Arc. Single-token deposit is unavailable because it requires pre-existing pool reserves to swap 50% USDC into {counterTokenSymbol}. To bootstrap this pool, please supply both assets via <strong>Dual-Asset Deposit</strong>, or deposit single-sided USDC into the <strong>USDC Yield Vault</strong>.
              </div>
            </div>
          )}
          <div className="flex gap-2 mb-4">
            <button
              type="button"
              disabled={isPoolEmpty}
              onClick={() => {
                if (isPoolEmpty) return
                setLpDepositMethod('zap')
                setErrorMsg(null)
              }}
              className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-[background-color,border-color,color] duration-150 v2-focus-ring border ${
                isPoolEmpty
                  ? 'bg-[var(--v2-surface-subtle)] border-[var(--v2-border)] text-[var(--v2-ink-subtle)] opacity-60 cursor-not-allowed'
                  : lpDepositMethod === 'zap'
                    ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/30 text-[var(--v2-accent-hover)] cursor-pointer'
                    : 'bg-[var(--v2-surface-subtle)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer'
              }`}
              title={isPoolEmpty ? 'Single-token deposit requires existing pool reserves' : undefined}
            >
              <Plus className="w-3.5 h-3.5 text-[var(--v2-accent)]" />
              <span>Single Asset</span>
              {isPoolEmpty && <span className="text-[10px] text-[var(--v2-testnet)] ml-1">(0 Reserves)</span>}
            </button>

            <button
              type="button"
              onClick={() => {
                setLpDepositMethod('dual')
                setErrorMsg(null)
              }}
              className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-[background-color,border-color,color] duration-150 cursor-pointer v2-focus-ring border ${
                lpDepositMethod === 'dual'
                  ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/30 text-[var(--v2-accent-hover)]'
                  : 'bg-[var(--v2-surface-subtle)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 text-[var(--v2-accent)]" />
              <span>Dual Asset</span>
            </button>
          </div>
        </>
      )}

      {/* Input Panels */}
      {isLp && lpDepositMethod === 'dual' && depositSource === 'native' ? (
        /* Dual Token Deposit (Native Arc Only) */
        <div className="space-y-3 mb-4">
          <AssetInputPanel
            surface="light"
            label="Amount to deposit"
            amount={amountA}
            onAmountChange={handleAmountAChange}
            placeholder={tokenASymbol === 'cirBTC' || tokenASymbol.toLowerCase().includes('btc') ? '0.0000' : tokenASymbol === 'WETH' ? '0.0000' : '0.00'}
            tokenSymbol={tokenASymbol}
            tokenIcon={tokenAIcon}
            tokenListAvailable={false}
            balance={availableWalletTokenA}
            onMaxClick={() => handleDualTokenAPercentage(100)}
            quickPercentages={[25, 50, 75, 100]}
            onSelectPercentage={handleDualTokenAPercentage}
            fiatEstimate={formatFiatEstimate(amountA, tokenASymbol, tokenPrices)}
            disabled={isProcessing || isResolvingMax}
            gasReserveNotice={amountA ? gasReserveNotice : null}
          />
          <AssetInputPanel
            surface="light"
            label="Amount to deposit"
            amount={amountB}
            onAmountChange={handleAmountBChange}
            placeholder={counterTokenSymbol === 'cirBTC' || counterTokenSymbol.toLowerCase().includes('btc') ? '0.0000' : counterTokenSymbol === 'WETH' ? '0.0000' : '0.00'}
            tokenSymbol={counterTokenSymbol}
            tokenIcon={counterTokenSymbol === 'EURC' ? EurcIcon : (counterTokenSymbol === 'WETH' ? WethIcon : CirBtcIcon)}
            tokenListAvailable={false}
            balance={counterWalletBalStr}
            onMaxClick={() => {
              handleAmountBChange(counterWalletBalStr)
            }}
            quickPercentages={[25, 50, 75, 100]}
            onSelectPercentage={(pct) => {
              const balNum = counterWalletBal || 0
              handleAmountBChange(((balNum * pct) / 100).toFixed(counterTokenSymbol === 'EURC' ? 2 : counterTokenSymbol === 'WETH' ? 4 : 6))
            }}
            fiatEstimate={formatFiatEstimate(
              amountB,
              counterTokenSymbol,
              tokenPrices,
              livePoolRate > 0 ? livePoolRate : pool?.exchangeRate
            )}
            disabled={isProcessing}
          />
        </div>
      ) : (
        /* Single Token / Zap Deposit */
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
            disabled={isProcessing || isResolvingMax}
            error={Boolean(errorMsg && (errorMsg.toLowerCase().includes('exceeds') || errorMsg.toLowerCase().includes('insufficient')))}
            gasReserveNotice={amount ? gasReserveNotice : null}
          />
        </div>
      )}

      {/* Pre-Execution Summary Card for LP pools */}
      {isLp && inputAmountNum > 0 && (
        <div className="rounded-xl p-3 mb-4 bg-[#F7FAFF] border border-[var(--v2-border)] text-[11px] flex flex-col gap-1.5">
          <div className="flex justify-between items-center text-[var(--v2-ink-muted)]">
            <div className="flex items-center gap-1">
              <span>Estimated LP Minted:</span>
              <InfoTooltip
                surface="light"
                content="Estimated liquidity provider tokens minted based on pool reserves."
                position="top"
                align="start"
                size={11}
                iconClassName="w-3 h-3 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] cursor-help transition-colors"
              />
            </div>
            <span className="text-[var(--v2-ink)] font-semibold v2-tabular">
              {estimatedLpMinted ? `~${estimatedLpMinted} ${pool.lpTokenSymbol || 'LP'}` : 'Unavailable — live reserves required'}
            </span>
          </div>
          <div className="flex justify-between items-center text-[var(--v2-ink-muted)]">
            <div className="flex items-center gap-1">
              <span>Pool Share:</span>
              <InfoTooltip
                surface="light"
                content="Your proportional ownership percentage of the total liquidity pool."
                position="top"
                align="start"
                size={11}
                iconClassName="w-3 h-3 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] cursor-help transition-colors"
              />
            </div>
            <span className="text-[var(--v2-accent-hover)] font-semibold v2-tabular">{estimatedPoolShare ? `~${estimatedPoolShare}%` : '—'}</span>
          </div>
          <div className="flex justify-between items-center text-[var(--v2-ink-muted)]">
            <div className="flex items-center gap-1">
              <span>Projected Annual Return (Est. {pool.apy.toFixed(2)}% {pool.apyType}):</span>
              <InfoTooltip
                surface="light"
                content="Projected annual earnings based on current pool APY."
                position="top"
                align="start"
                size={11}
                iconClassName="w-3 h-3 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] cursor-help transition-colors"
              />
            </div>
            <span className="text-[var(--v2-mainnet-text)] font-semibold v2-tabular">+{annualYield.toFixed(2)} USD</span>
          </div>
          <div className="flex justify-between items-center text-[var(--v2-ink-muted)]">
            <div className="flex items-center gap-1">
              <span>Slippage:</span>
              <InfoTooltip
                surface="light"
                content="The maximum price difference tolerated before transaction reverts."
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

      {/* ── O2: Unbalanced dual-deposit donation warning ── */}
      {isDualDonationWarn && dualDepositBalance && (
        <div
          className={`rounded-xl p-3 mb-4 text-[11px] flex flex-col gap-2 border ${
            isDualDonationBlock
              ? 'bg-[var(--v2-danger-soft)] border-[var(--v2-danger)]/25'
              : 'bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25'
          }`}
        >
          <div className={`flex items-center gap-1.5 font-semibold ${isDualDonationBlock ? 'text-[var(--v2-danger)]' : 'text-[var(--v2-testnet)]'}`}>
            <AlertTriangle size={14} className="shrink-0" />
            <span>Unbalanced deposit — excess is donated to existing LPs</span>
          </div>
          <div className="text-[var(--v2-ink-muted)] leading-relaxed">
            About <strong className="text-[var(--v2-ink)] v2-tabular">{dualDepositBalance.donationValueA.toFixed(2)} USDC</strong>{' '}
            ({donationPct.toFixed(2)}% of your deposit) is above the current pool ratio and would not
            mint any LP shares — it stays in the pool as a donation to existing LPs.
          </div>
          <button
            type="button"
            onClick={() => {
              const bDecimals = counterTokenDecimals
              setAmountA(dualDepositBalance.optimizedAmountA.toFixed(2))
              setAmountB(dualDepositBalance.optimizedAmountB.toFixed(bDecimals))
              setErrorMsg(null)
            }}
            className="self-start bg-[var(--v2-surface-solid)] border border-[var(--v2-border-strong)] text-[var(--v2-accent-hover)] hover:bg-[var(--v2-accent-soft)] font-semibold text-[11px] px-3 py-1.5 rounded-full transition-colors cursor-pointer v2-focus-ring"
          >
            Balance amounts to pool ratio
          </button>
        </div>
      )}

      {/* Pre-Execution Summary Card for Vault */}
      {!isLp && inputAmountNum > 0 && (
        <div className="rounded-xl p-3 mb-4 bg-[#F7FAFF] border border-[var(--v2-border)] text-[11px] flex flex-col gap-1.5">
          <div className="flex justify-between text-[var(--v2-ink-muted)]">
            <span>Projected Annual Return (Est. {pool.apy.toFixed(2)}% {pool.apyType}):</span>
            <span className="text-[var(--v2-mainnet-text)] font-semibold v2-tabular">+{annualYield.toFixed(2)} USDC</span>
          </div>
          <div className="flex justify-between text-[var(--v2-ink-muted)]">
            <span>Estimated Daily Yield:</span>
            <span className="text-[var(--v2-ink)] v2-tabular">+{dailyYield.toFixed(4)} USDC/day</span>
          </div>
          <div className="flex justify-between text-[var(--v2-ink-muted)]">
            <span>Pool Share:</span>
            <span className="text-[var(--v2-accent-hover)] font-semibold v2-tabular">{estimatedPoolShare ? `~${estimatedPoolShare}%` : '—'}</span>
          </div>
        </div>
      )}
    </div>
  )
}

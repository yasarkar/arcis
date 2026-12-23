import React from 'react'
import { ChevronDown, ChevronRight, Info } from 'lucide-react'
import { PinnedTokenIcon } from '../common/PinnedIcons'
import { ChainIcon } from '../common/ChainIcon'
import { clampDecimalInput } from '../../utils/swapAmountUtils'
import type { TokenAmountDisplay } from '../../utils/tokenAmountDisplay'

interface AssetInputPanelProps {
  label: string
  amount: string
  amountDisplay?: TokenAmountDisplay
  onAmountChange?: (val: string) => void
  /** Maximum fractional digits accepted (token on-chain decimals). Without it, excess
   *  precision reaches `parseUnits` and the raw error surfaces in the UI (audit #13). */
  maxDecimals?: number
  readOnly?: boolean
  placeholder?: string
  tokenSymbol: string
  tokenIcon?: string
  web3TokenSymbol?: string
  /** Optional network key/label rendered as a corner badge + subtitle inside the token pill. */
  chainKey?: string
  chainName?: string
  /** Reserve the width of the widest network label across both swap panels. */
  chainNameOptions?: readonly string[]
  tokenButtonAriaLabel?: string
  onSelectToken?: () => void
  tokenListAvailable?: boolean
  balance?: string
  balanceDisplay?: TokenAmountDisplay
  onMaxClick?: () => void
  quickPercentages?: number[]
  onSelectPercentage?: (pct: number) => void
  fiatEstimate?: string
  priceImpact?: {
    value: string
    isWarning?: boolean
  }
  isLoading?: boolean
  disabled?: boolean
  error?: boolean
  /** Optional info notice shown right below the panel (e.g. automatic native gas reserve). */
  gasReserveNotice?: string | null
}

export const AssetInputPanel: React.FC<AssetInputPanelProps> = ({
  label,
  amount,
  amountDisplay,
  onAmountChange,
  maxDecimals,
  readOnly = false,
  placeholder = '0.00',
  tokenSymbol,
  tokenIcon,
  web3TokenSymbol,
  chainKey,
  chainName,
  chainNameOptions,
  tokenButtonAriaLabel,
  onSelectToken,
  tokenListAvailable = true,
  balance,
  balanceDisplay,
  onMaxClick,
  quickPercentages,
  onSelectPercentage,
  fiatEstimate,
  priceImpact,
  isLoading = false,
  disabled = false,
  error = false,
  gasReserveNotice,
}) => {
  const [amountFocused, setAmountFocused] = React.useState(false)
  const compactAmount = amountFocused && !disabled ? undefined : amountDisplay?.text

  React.useEffect(() => {
    if (isLoading || disabled) setAmountFocused(false)
  }, [isLoading, disabled])

  const hasChainBadge = Boolean(chainKey)
  const iconPx = hasChainBadge ? 32 : 24
  const iconSizeClass = hasChainBadge ? 'w-8 h-8' : 'w-6 h-6'

  const tokenAndNetwork = (
    <span className="flex flex-col items-start text-left min-w-0 leading-tight" style={{ fontFamily: 'var(--font-app)' }}>
      <span className="text-sm sm:text-[15px] font-semibold tracking-wide text-white truncate max-w-[92px]">
        {tokenSymbol}
      </span>
      <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
        <span>{chainName || chainKey}</span>
        {chainNameOptions && (
          // Each line contributes its rendered width without adding height or accessible text.
          <span aria-hidden="true" className="block invisible h-0 overflow-hidden whitespace-pre select-none">
            {chainNameOptions.join('\n')}
          </span>
        )}
      </span>
    </span>
  )

  const renderTokenGraphic = () => {
    const baseIcon = tokenIcon ? (
      <img src={tokenIcon} alt={tokenSymbol} className={`${iconSizeClass} object-contain rounded-full`} />
    ) : web3TokenSymbol ? (
      <div className={`${iconSizeClass} rounded-full overflow-hidden flex items-center justify-center shrink-0`}>
        {web3TokenSymbol === 'okb' || web3TokenSymbol === 'xlayer' || web3TokenSymbol === 'x-layer' || web3TokenSymbol === 'xpl' || web3TokenSymbol === 'plasma' || web3TokenSymbol === 's' || web3TokenSymbol === 'sonic' ? (
          <PinnedTokenIcon
            symbol={web3TokenSymbol === 'plasma' ? 'xpl' : web3TokenSymbol === 'sonic' ? 's' : (web3TokenSymbol === 'xlayer' || web3TokenSymbol === 'x-layer') ? 'okb' : web3TokenSymbol}
            variant="mono"
            size={iconPx}
            className="text-white"
          />
        ) : (
          <PinnedTokenIcon
            symbol={web3TokenSymbol}
            variant="branded"
            size={iconPx}
            className="rounded-full"
          />
        )}
      </div>
    ) : (
      <div className={`${iconSizeClass} rounded-full bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center font-bold text-xs text-indigo-300 shrink-0`}>
        T
      </div>
    )

    if (!chainKey) return baseIcon

    return (
      <span className="relative shrink-0 inline-flex">
        {baseIcon}
        <span
          aria-hidden="true"
          className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#15192c] ring-2 ring-[#1c2138] flex items-center justify-center overflow-hidden"
        >
          <ChainIcon
            chainKeyOrIconId={chainKey}
            name={chainName || chainKey}
            size={14}
            className="rounded-full"
          />
        </span>
      </span>
    )
  }

  return (
    <>
    <div
      className={`rounded-2xl p-5 sm:p-5.5 transition-all duration-200 ${
        error
          ? 'bg-rose-500/[0.06] border border-rose-500/30'
          : 'bg-[#121626]/85 hover:bg-[#15192c]/90 focus-within:bg-[#15192c] border border-white/[0.06] hover:border-white/[0.12] focus-within:border-indigo-500/40'
      }`}
    >
      {/* Top Header: Label & Balance */}
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <span className="text-[12px] font-semibold tracking-wider text-slate-400 uppercase" style={{ fontFamily: 'var(--font-app)' }}>
          {label}
        </span>
        {(balanceDisplay || balance !== undefined) && (
          <div
            className="flex items-center gap-1.5 text-xs sm:text-[13px] text-slate-400"
            title={balanceDisplay ? `${balanceDisplay.exact} ${tokenSymbol}` : undefined}
          >
            <button
              type="button"
              onClick={onMaxClick}
              disabled={disabled || readOnly}
              className="font-medium text-slate-200 hover:text-indigo-300 transition-colors cursor-pointer tabular-nums disabled:cursor-default"
            >
              {balanceDisplay?.text ?? balance} {tokenSymbol}
            </button>
          </div>
        )}
      </div>

      {/* Middle Row: Large Numeric Input & Token Pill */}
      <div className={chainNameOptions ? 'flex flex-wrap items-center justify-end gap-3' : 'flex items-center justify-between gap-3'}>
        <div className={chainNameOptions ? 'grow basis-32 min-w-0' : 'flex-1 min-w-0'}>
          {isLoading ? (
            <div className="h-10 w-44 max-w-full bg-white/[0.06] rounded-xl animate-pulse my-0.5" />
          ) : (
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              autoCorrect="off"
              spellCheck="false"
              // A compact amount can contain a threshold marker such as "<0.00000001".
              pattern={compactAmount === undefined ? '^[0-9]*[.,]?[0-9]*$' : undefined}
              placeholder={placeholder}
              value={compactAmount ?? amount}
              title={amountDisplay?.exact || undefined}
              onFocus={amountDisplay ? () => setAmountFocused(true) : undefined}
              onBlur={amountDisplay ? () => setAmountFocused(false) : undefined}
              readOnly={readOnly}
              disabled={disabled}
              onChange={(e) => {
                // Format, validate and clamp in one step: same rules as before, plus a limit on
                // fractional digits so parseUnits can never throw on the typed value.
                const val = clampDecimalInput(e.target.value, maxDecimals)
                if (val !== null) {
                  onAmountChange?.(val)
                }
              }}
              className={`w-full bg-transparent border-0 p-0 text-3xl sm:text-4xl tracking-tight ${
                readOnly && (!amount || amount === '0' || amount === '0.0' || amount === '0.00' || parseFloat(amount) === 0)
                  ? 'text-slate-500/70 font-normal'
                  : 'text-white font-semibold'
              } placeholder-slate-600 focus:outline-none tabular-nums`}
              style={{
                fontFamily: 'var(--fonts--space-grotesk)',
              }}
            />
          )}
        </div>

        {/* Token Pill Button */}
        {tokenListAvailable && onSelectToken ? (
          <button
            type="button"
            disabled={disabled}
            aria-label={tokenButtonAriaLabel}
            onClick={onSelectToken}
            className={`shrink-0 flex items-center rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] hover:border-white/[0.2] transition-all cursor-pointer shadow-sm active:scale-95 text-white ${
              hasChainBadge ? 'gap-2.5 pl-2.5 pr-3 py-1.5' : 'gap-2.5 px-4 py-2'
            }`}
          >
            {renderTokenGraphic()}
            {hasChainBadge ? (
              tokenAndNetwork
            ) : (
              <span className="text-sm sm:text-base font-semibold tracking-wide" style={{ fontFamily: 'var(--font-app)' }}>
                {tokenSymbol}
              </span>
            )}
            {hasChainBadge ? (
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>
        ) : (
          <div className={`shrink-0 flex items-center rounded-full bg-white/[0.04] border border-white/[0.08] text-white ${
            hasChainBadge ? 'gap-2.5 pl-2.5 pr-3.5 py-1.5' : 'gap-2.5 px-4 py-2'
          }`}>
            {renderTokenGraphic()}
            {hasChainBadge ? (
              tokenAndNetwork
            ) : (
              <span className="text-sm sm:text-base font-semibold tracking-wide" style={{ fontFamily: 'var(--font-app)' }}>
                {tokenSymbol}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Bottom Row: Fiat Estimate / Price Impact & Quick Percentages */}
      <div className="flex items-center justify-between gap-2 mt-2.5 pt-1 text-xs">
        <div className="flex items-center gap-2 text-slate-400">
          {fiatEstimate && (
            <span className="tabular-nums font-mono text-[13px] text-slate-400">
              {fiatEstimate}
            </span>
          )}
          {priceImpact && (
            <span
              className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                priceImpact.isWarning
                  ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                  : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
              }`}
            >
              {priceImpact.value}
            </span>
          )}
        </div>

        {/* Quick Percentage Chips */}
        {quickPercentages && quickPercentages.length > 0 && onSelectPercentage && (
          <div className="flex items-center gap-1">
            {quickPercentages.map((pct) => (
              <button
                key={pct}
                type="button"
                disabled={disabled}
                onClick={() => onSelectPercentage(pct)}
                className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] hover:border-white/[0.2] transition-all cursor-pointer hover:scale-105 active:scale-95 disabled:pointer-events-none"
                style={{ fontFamily: 'var(--font-app)' }}
              >
                {pct === 100 ? 'MAX' : `${pct}%`}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
    {gasReserveNotice && (
      <div
        role="status"
        className="mt-2 flex items-center gap-2 px-3 py-2 rounded-xl text-[11px]"
        style={{
          background: 'rgba(152, 150, 255, 0.08)',
          border: '1px solid rgba(152, 150, 255, 0.22)',
          color: 'var(--fp-2)',
        }}
      >
        <Info size={13} className="shrink-0" style={{ color: 'var(--purple-1)' }} />
        <span>{gasReserveNotice}</span>
      </div>
    )}
    </>
  )
}

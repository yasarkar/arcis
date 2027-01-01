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
  /** Optional control rendered on the right side of the label row (when quickPercentages is omitted). */
  headerRight?: React.ReactNode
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
  surface?: 'light' | 'dark'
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
  headerRight,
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
    <span
      className="flex flex-col items-start text-left min-w-0 leading-tight"
      style={{ fontFamily: 'var(--v2-font-sans)' }}
    >
      <span className="text-sm sm:text-[15px] font-semibold tracking-wide truncate max-w-[92px] text-[var(--v2-ink)]">
        {tokenSymbol}
      </span>
      <span className="text-[11px] font-medium whitespace-nowrap text-[var(--v2-ink-muted)]">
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
            className="text-[var(--v2-ink)]"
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
      <div className={`${iconSizeClass} rounded-full flex items-center justify-center font-bold text-xs shrink-0 bg-[var(--v2-accent-soft)] border border-[var(--v2-border-strong)] text-[var(--v2-accent)]`}>
        T
      </div>
    )

    if (!chainKey) return baseIcon

    return (
      <span className="relative shrink-0 inline-flex">
        {baseIcon}
        <span
          aria-hidden="true"
          className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full ring-2 flex items-center justify-center overflow-hidden bg-[var(--v2-surface-solid)] ring-[var(--v2-surface-solid)]"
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

  const balanceEl = (balanceDisplay || balance !== undefined) && (
    <div
      className="ml-auto flex items-center gap-1.5 text-xs sm:text-[13px] text-[var(--v2-ink-muted)]"
      title={balanceDisplay ? `${balanceDisplay.exact} ${tokenSymbol}` : undefined}
    >
      <button
        type="button"
        onClick={onMaxClick}
        disabled={disabled || readOnly}
        className="font-semibold text-[var(--v2-ink)] hover:text-[var(--v2-accent)] transition-colors cursor-pointer v2-tabular disabled:cursor-default v2-focus-ring rounded-sm"
      >
        {(balanceDisplay?.text ?? balance) === '—'
          ? '—'
          : `${balanceDisplay?.text ?? balance} ${tokenSymbol}`}
      </button>
    </div>
  )

  const quickPercentagesEl = quickPercentages && quickPercentages.length > 0 && onSelectPercentage && (
    <div className="flex items-center gap-1.5 flex-wrap ml-auto">
      {quickPercentages.map((pct, idx) => (
        <button
          key={pct}
          type="button"
          disabled={disabled}
          onClick={() => onSelectPercentage(pct)}
          className={`meridian-pct-chip inline-flex items-center justify-center min-h-[28px] px-3 py-1 rounded-full text-xs font-semibold v2-tabular border cursor-pointer disabled:cursor-not-allowed v2-focus-ring ${
            pct === 100
              ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/20 text-[var(--v2-accent)] hover:bg-[var(--v2-accent)]/15'
              : 'bg-[var(--v2-surface-subtle)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:border-[var(--v2-border-strong)]'
          }`}
          style={{
            fontFamily: 'var(--v2-font-sans)',
            '--pct-delay': `${(quickPercentages.length - 1 - idx) * 55}ms`,
          } as React.CSSProperties}
        >
          {pct === 100 ? 'Max' : `${pct}%`}
        </button>
      ))}
    </div>
  )

  return (
    <>
    <div
      className={`rounded-2xl p-5 sm:p-5.5 meridian-amount-panel transition-[border-color,background-color,box-shadow] duration-150 ${
        error
          ? 'bg-[var(--v2-danger-soft)]/50 border border-[var(--v2-danger)]/60 focus-within:border-[var(--v2-danger)] focus-within:ring-2 focus-within:ring-[var(--v2-danger)]/12'
          : 'bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] focus-within:border-[var(--v2-accent)]/55 focus-within:ring-2 focus-within:ring-[var(--v2-accent)]/12 shadow-[0_1px_2px_rgba(11,26,51,0.025)]'
      }`}
    >
      {/* Top Header: Label & Quick Percentages */}
      <div className="flex items-center justify-between gap-2 flex-wrap mb-2.5">
        <span
          className="text-xs font-semibold text-[var(--v2-ink-muted)]"
          style={{ fontFamily: 'var(--v2-font-sans)' }}
        >
          {label}
        </span>
        {quickPercentagesEl || headerRight}
      </div>

      {/* Middle Row: Large Numeric Input & Token Pill */}
      <div className={chainNameOptions ? 'flex flex-wrap items-center justify-end gap-3' : 'flex items-center justify-between gap-3'}>
        <div className={chainNameOptions ? 'grow basis-32 min-w-0' : 'flex-1 min-w-0'}>
          {isLoading ? (
            <div className="h-10 w-44 max-w-full rounded-xl animate-pulse my-0.5 bg-[var(--v2-accent)]/10" />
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
              className={`w-full bg-transparent border-0 p-0 text-3xl sm:text-4xl tracking-tight focus:outline-none v2-tabular ${
                readOnly && (!amount || amount === '—' || amount === '0' || amount === '0.0' || amount === '0.00' || parseFloat(amount) === 0)
                  ? 'text-[var(--v2-ink-subtle)] font-normal'
                  : 'text-[var(--v2-ink)] font-semibold'
              } placeholder:text-[var(--v2-ink-subtle)] placeholder:font-normal`}
              style={{ fontFamily: 'var(--v2-font-sans)' }}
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
            className={`shrink-0 flex items-center rounded-full cursor-pointer active:scale-95 bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink)] transition-[transform,background-color,border-color] duration-150 v2-focus-ring ${
              hasChainBadge ? 'gap-2.5 pl-2.5 pr-3 py-1.5' : 'gap-2.5 px-4 py-2'
            }`}
          >
            {renderTokenGraphic()}
            {hasChainBadge ? (
              tokenAndNetwork
            ) : (
              <span
                className="text-sm sm:text-base font-semibold tracking-wide"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                {tokenSymbol}
              </span>
            )}
            {hasChainBadge ? (
              <ChevronRight className="w-4 h-4 shrink-0 text-[var(--v2-ink-muted)]" />
            ) : (
              <ChevronDown className="w-4 h-4 shrink-0 text-[var(--v2-ink-muted)]" />
            )}
          </button>
        ) : (
          <div
            className={`shrink-0 flex items-center rounded-full border bg-[var(--v2-surface-subtle)] border-[var(--v2-border)] text-[var(--v2-ink)] ${
              hasChainBadge ? 'gap-2.5 pl-2.5 pr-3.5 py-1.5' : 'gap-2.5 px-4 py-2'
            }`}
          >
            {renderTokenGraphic()}
            {hasChainBadge ? (
              tokenAndNetwork
            ) : (
              <span
                className="text-sm sm:text-base font-semibold tracking-wide"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                {tokenSymbol}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Bottom Row: Fiat Estimate / Price Impact & Balance */}
      <div className="flex items-center justify-between gap-2 flex-wrap mt-2.5 pt-1 text-xs">
        <div className="flex items-center gap-2 text-[var(--v2-ink-muted)]">
          {fiatEstimate && (
            <span className="v2-tabular font-mono text-xs text-[var(--v2-ink-muted)]">
              {fiatEstimate}
            </span>
          )}
          {priceImpact && (
            <span
              className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                priceImpact.isWarning
                  ? 'bg-[var(--v2-danger-soft)] text-[var(--v2-danger)] border-[var(--v2-danger)]/25'
                  : 'bg-[var(--v2-mainnet-soft)] text-[var(--v2-mainnet-text)] border-[var(--v2-mainnet)]/25'
              }`}
            >
              {priceImpact.value}
            </span>
          )}
        </div>

        {balanceEl}
      </div>
    </div>
    {gasReserveNotice && (
      <div
        role="status"
        className="mt-2 flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs bg-[var(--v2-accent-soft)]/80 border border-[var(--v2-border)] text-[var(--v2-ink-muted)]"
      >
        <Info size={14} className="shrink-0 text-[var(--v2-accent)]" />
        <span>{gasReserveNotice}</span>
      </div>
    )}
    </>
  )
}

import {
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowUpRight,
  Bot,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Eye,
  FileText,
  Globe,
  Landmark,
  MinusCircle,
  PlusCircle,
  ShieldPlus,
  XCircle,
} from 'lucide-react'
import { Fragment, type CSSProperties } from 'react'
import type { HistoryItem } from '../../utils/history'
import { historyDisplayChain, historyDisplayTxHash } from '../../utils/history'
import { ChainIcon } from '../common/ChainIcon'
import { Tooltip } from '../common/Tooltip'
import { PRIVACY_LOCK_LABEL } from '../../types/privacy'
import {
  formatAddress,
  formatAmountExact,
  formatChain,
  formatHistoricalUsdDisplay,
  formatSubscriptAmount,
  getAddressExplorerLink,
  getExplorerLink,
  isProviderClaimEntry,
  RECIPIENT_MATCH_HIGHLIGHT_CLASS,
  resolveHistoricalUsdValue,
  resolveHistoryMainnetAction,
} from './historyHelpers'
import { RenderTokenIcon } from './HistoryTokenIcon'

// Shared row content used by both the desktop table (HistoryTableRow) and the
// mobile card list (HistoryCard), so a transaction's amount/type/network/recipient
// can never render differently between the two layouts.

export { isProviderClaimEntry }

const ARCIS_MARK_PATH =
  'M23.8574 0C31.0115 0 37.371 6.19775 41.7656 17.4521C44.0513 23.3056 45.7332 30.2603 46.7295 37.8262C46.8186 38.5019 46.8939 39.1888 46.9717 39.874C46.9969 39.9162 47.0119 39.9553 47.0068 39.9873C47.0068 39.9873 47.5924 43.6447 47.7168 50H47.6514C46.7829 49.2873 36.54 41.2389 19.5615 43.5693C19.8177 40.6962 20.1699 37.9004 20.625 35.2207C20.6482 35.0838 20.6755 34.9514 20.6992 34.8154C27.3585 34.6146 33.1876 35.3879 37.6572 36.4014C37.6406 36.2954 37.6263 36.1865 37.6094 36.0811C36.6906 30.3599 35.3355 25.1217 33.5879 20.6455C30.7304 13.3264 27.001 8.77832 23.8574 8.77832C20.7141 8.77863 16.9853 13.3266 14.1279 20.6455C13.4363 22.4157 12.8068 24.3036 12.2422 26.2949C11.4483 29.0854 10.7807 32.0773 10.248 35.2207C9.45968 39.8629 8.96755 44.8418 8.78613 50H0C0.405408 37.7593 2.48104 26.3352 5.9502 17.4521C10.3437 6.19798 16.7036 0.000184295 23.8574 0Z'

export interface HistoryAmountProps {
  item: HistoryItem
  globalPrivate: boolean
  maskSymbol: string
}

/** Amount/detail content for one history row (tx-time USD lives in `HistoryUsdValue`). */
export function HistoryAmount({
  item,
  globalPrivate,
  maskSymbol,
}: HistoryAmountProps) {
  if (globalPrivate || item.isPrivate) {
    return (
      <Tooltip content={PRIVACY_LOCK_LABEL} position="top" surface="light">
        <span className="font-mono text-[var(--v2-ink)] tracking-wider font-semibold cursor-help">{maskSymbol}</span>
      </Tooltip>
    )
  }

  const amountClass = 'font-semibold text-[var(--v2-ink)] v2-tabular flex items-center gap-1.5'
  const absRaw = (val?: string) => (val ? val.toString().trim().replace(/^[+-]/, '') : val)

  const renderSingleAmount = (raw?: string, symbol?: string, colorClass?: string) => {
    const unsigned = absRaw(raw)
    return (
      <span className={colorClass ? `${amountClass} ${colorClass}` : amountClass}>
        <span title={formatAmountExact(unsigned)}>{formatSubscriptAmount(unsigned)}</span>
        <RenderTokenIcon symbol={symbol} />
      </span>
    )
  }

  if (item.poolAction && item.poolAction.action !== 'claim_rewards') {
    const outgoing = item.poolAction.direction === 'out' || item.poolAction.action === 'close_loan'
    return <span className={amountClass}>{outgoing ? '−' : '+'}{renderSingleAmount(item.amount, item.tokenSymbol)}</span>
  }

  if (item.type === 'swap' && item.amountIn && item.amountOut) {
    const amountIn = absRaw(item.amountIn)
    const amountOut = absRaw(item.amountOut)
    return (
      <span className={amountClass}>
        <span title={formatAmountExact(amountIn)}>{formatSubscriptAmount(amountIn)}</span>
        <RenderTokenIcon symbol={item.tokenIn} />
        <span className="text-[var(--v2-accent)] text-[10px] font-bold">{'→'}</span>
        <span title={formatAmountExact(amountOut)}>{formatSubscriptAmount(amountOut)}</span>
        <RenderTokenIcon symbol={item.tokenOut} />
      </span>
    )
  }

  if (item.type === 'add_liquidity' && item.amountB && item.tokenB) {
    const amountA = absRaw(item.amount)
    const amountB = absRaw(item.amountB)
    return (
      <span className="font-semibold text-[var(--v2-ink)] v2-tabular flex items-center gap-1">
        <span title={formatAmountExact(amountA)}>{formatSubscriptAmount(amountA)}</span>
        <RenderTokenIcon symbol={item.tokenSymbol} />
        <span className="text-[var(--v2-ink-muted)] font-normal text-[11px]">/</span>
        <span title={formatAmountExact(amountB)}>{formatSubscriptAmount(amountB)}</span>
        <RenderTokenIcon symbol={item.tokenB} />
      </span>
    )
  }

  if (item.type === 'ai_service') {
    const isClaim = isProviderClaimEntry(item)
    return renderSingleAmount(item.amount, item.tokenSymbol || 'USDC', isClaim ? 'text-[var(--v2-mainnet-text)]' : undefined)
  }

  if (item.type === 'harvest' || item.poolAction?.action === 'claim_rewards') {
    if (item.claimedRewards?.length) {
      return (
        <span className={`${amountClass} flex-wrap`}>
          {item.claimedRewards.map((r, idx) => {
            const unsigned = absRaw(r.amount)
            return (
              <Fragment key={`${r.symbol}-${idx}`}>
                {idx > 0 && <span className="text-[var(--v2-ink-muted)] font-normal">,</span>}
                <span className="inline-flex items-center gap-1">
                  <span title={formatAmountExact(unsigned)}>{formatSubscriptAmount(unsigned)}</span>
                  <RenderTokenIcon symbol={r.symbol} />
                </span>
              </Fragment>
            )
          })}
        </span>
      )
    }
    return renderSingleAmount(item.amount, item.tokenSymbol || 'USDC')
  }

  return renderSingleAmount(item.amount, item.tokenSymbol)
}

export interface HistoryUsdValueProps {
  item: HistoryItem
  globalPrivate: boolean
  maskSymbol: string
  /** Optional compact inline mode for mobile cards. */
  compact?: boolean
}

/** Transaction-time USD valuation cell (`$1,250.00` or `N/A` for legacy unrecorded non-USDC rows). */
export function HistoryUsdValue({ item, globalPrivate, maskSymbol, compact = false }: HistoryUsdValueProps) {
  if (globalPrivate || item.isPrivate) {
    return <span className="font-mono text-[var(--v2-ink-muted)] tracking-wider text-xs font-semibold">{maskSymbol}</span>
  }

  const { value } = resolveHistoricalUsdValue(item)
  if (value === null) {
    if (compact) return null
    return <span className="text-[var(--v2-ink-muted)] font-mono text-xs">N/A</span>
  }

  const formatted = formatHistoricalUsdDisplay(value)

  return (
    <span
      className={`v2-tabular ${
        compact ? 'text-[11px] text-[var(--v2-ink-muted)] font-medium' : 'text-xs text-[var(--v2-ink)] font-medium'
      }`}
    >
      {formatted}
    </span>
  )
}

export interface HistoryTypeBadgeProps {
  item: HistoryItem
  globalPrivate?: boolean
  showMemoBadge?: boolean
  /** `sm` renders the compact card variant. */
  size?: 'sm' | 'md'
}

const TYPE_BOX_STYLES: Record<string, CSSProperties> = {
  send: {
    background: 'var(--v2-accent-soft)',
    borderColor: 'rgba(11, 83, 191, 0.22)',
    color: 'var(--v2-accent)',
  },
  swap: {
    background: 'var(--v2-accent-soft)',
    borderColor: 'rgba(11, 83, 191, 0.22)',
    color: 'var(--v2-accent)',
  },
  bridge: {
    background: 'var(--v2-accent-soft)',
    borderColor: 'rgba(11, 83, 191, 0.22)',
    color: 'var(--v2-accent)',
  },
  deposit: {
    background: 'var(--v2-accent-soft)',
    borderColor: 'rgba(11, 83, 191, 0.22)',
    color: 'var(--v2-accent)',
  },
  add_liquidity: {
    background: 'var(--v2-mainnet-soft)',
    borderColor: 'rgba(8, 115, 81, 0.22)',
    color: 'var(--v2-mainnet-text)',
  },
  remove_liquidity: {
    background: 'var(--v2-danger-soft)',
    borderColor: 'rgba(200, 30, 30, 0.22)',
    color: 'var(--v2-danger)',
  },
  harvest: {
    background: 'var(--v2-testnet-soft)',
    borderColor: 'rgba(163, 81, 10, 0.22)',
    color: 'var(--v2-testnet)',
  },
  ai_service: {
    background: 'var(--v2-surface-subtle)',
    borderColor: 'rgba(8, 65, 150, 0.26)',
    color: 'var(--v2-accent-hover)',
  },
  provider_claim: {
    background: 'var(--v2-mainnet-soft)',
    borderColor: 'rgba(8, 115, 81, 0.22)',
    color: 'var(--v2-mainnet-text)',
  },
}

/** Type icon + label ("Bridge", "x402 AI", "Provider Claim", …) + optional Memo badge. */
export function HistoryTypeBadge({
  item,
  globalPrivate = false,
  showMemoBadge = true,
  size = 'md',
}: HistoryTypeBadgeProps) {
  const claim = isProviderClaimEntry(item)
  const iconClass = size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5'
  const boxClass = size === 'sm' ? 'w-6 h-6 rounded-lg' : 'w-7 h-7 rounded-xl'
  const hasMemo = Boolean(
    showMemoBadge && item.type !== 'send' && !(globalPrivate || item.isPrivate) && item.memo?.trim()
  )

  const mainnetAction = resolveHistoryMainnetAction(item)
  const label =
    mainnetAction === 'earn_deposit'
      ? 'Earn Deposit'
      : mainnetAction === 'earn_withdraw'
        ? 'Earn Withdraw'
        : mainnetAction === 'claim_rewards'
          ? 'Claim Rewards'
          : mainnetAction === 'borrow'
            ? 'Borrow'
            : mainnetAction === 'add_collateral'
              ? 'Add Collateral'
              : mainnetAction === 'repay'
                ? 'Repay'
                : mainnetAction === 'close_loan'
                  ? 'Close Loan'
                  : item.type === 'ai_service'
                    ? claim
                      ? 'Provider Claim'
                      : 'x402 AI'
                    : item.type === 'add_liquidity'
                      ? 'Add LP'
                      : item.type === 'remove_liquidity'
                        ? 'Remove LP'
                        : item.type === 'harvest'
                          ? 'Harvest'
                          : item.type === 'send'
                            ? 'Send'
                            : item.type === 'swap'
                              ? 'Swap'
                              : item.type === 'bridge'
                                ? 'Bridge'
                                : item.type === 'deposit'
                                  ? 'Deposit'
                                  : item.type

  const styleKey = claim
    ? 'provider_claim'
    : mainnetAction === 'earn_deposit' || mainnetAction === 'repay'
      ? 'add_liquidity'
      : mainnetAction === 'earn_withdraw' || mainnetAction === 'close_loan'
        ? 'remove_liquidity'
        : mainnetAction === 'claim_rewards'
          ? 'harvest'
          : mainnetAction === 'borrow' || mainnetAction === 'add_collateral'
            ? 'deposit'
            : item.type
  const boxStyle = TYPE_BOX_STYLES[styleKey] || TYPE_BOX_STYLES.deposit

  return (
    <div className="inline-flex items-center gap-2 min-w-0">
      <div
        className={`${boxClass} flex items-center justify-center shrink-0 border`}
        style={boxStyle}
        aria-hidden="true"
      >
        {mainnetAction === 'earn_deposit' && <PlusCircle className={iconClass} />}
        {mainnetAction === 'earn_withdraw' && <MinusCircle className={iconClass} />}
        {mainnetAction === 'claim_rewards' && <Coins className={iconClass} />}
        {mainnetAction === 'borrow' && <Landmark className={iconClass} />}
        {mainnetAction === 'add_collateral' && <ShieldPlus className={iconClass} />}
        {mainnetAction === 'repay' && <CheckCircle2 className={iconClass} />}
        {mainnetAction === 'close_loan' && <XCircle className={iconClass} />}
        {!mainnetAction && item.type === 'send' && <ArrowUpRight className={iconClass} />}
        {!mainnetAction && item.type === 'swap' && <ArrowRightLeft className={iconClass} />}
        {!mainnetAction && item.type === 'bridge' && <Globe className={iconClass} />}
        {!mainnetAction && item.type === 'deposit' && <ArrowDownToLine className={iconClass} />}
        {!mainnetAction &&
          item.type === 'ai_service' &&
          (claim ? <Coins className={iconClass} /> : <Bot className={iconClass} />)}
        {!mainnetAction && item.type === 'add_liquidity' && <PlusCircle className={iconClass} />}
        {!mainnetAction && item.type === 'remove_liquidity' && <MinusCircle className={iconClass} />}
        {!mainnetAction && item.type === 'harvest' && <Coins className={iconClass} />}
      </div>
      <span
        className={`font-semibold text-[var(--v2-ink)] truncate ${size === 'sm' ? 'text-[11px]' : 'text-xs'}`}
      >
        {label}
      </span>
      {hasMemo && (
        <Tooltip content={item.memo!.trim()} position="top" align="start" portal surface="light">
          <span
            className="px-1.5 py-0.5 rounded-full text-[9px] font-mono font-semibold uppercase tracking-wider shrink-0 cursor-help border border-[var(--v2-accent)]/25 bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]"
            style={{ fontFamily: 'var(--v2-font-mono)' }}
          >
            Memo
          </span>
        </Tooltip>
      )}
    </div>
  )
}

export interface HistoryChainIconsProps {
  item: HistoryItem
}

/** Source chain, or both ends of a bridge, as an icon pill. */
export function HistoryChainIcons({ item }: HistoryChainIconsProps) {
  const chainKey = historyDisplayChain(item)

  if (item.type === 'bridge' && item.destChain) {
    const bridgeTooltip = `${formatChain(item.sourceChain || 'Arc_Testnet')} → ${formatChain(item.destChain)}`
    return (
      <Tooltip content={bridgeTooltip} position="top" portal surface="light">
        <div className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] group-hover:border-[var(--v2-border-strong)] transition-colors shadow-[0_2px_6px_-2px_rgba(11,26,51,0.08)]">
          <ChainIcon
            chainKeyOrIconId={item.sourceChain || 'arc'}
            size={22}
            className="w-[22px] h-[22px] rounded-full object-contain shrink-0"
          />
          <span className="text-[var(--v2-accent)] font-bold text-xs leading-none" aria-hidden="true">→</span>
          <ChainIcon chainKeyOrIconId={item.destChain} size={22} className="w-[22px] h-[22px] rounded-full object-contain shrink-0" />
        </div>
      </Tooltip>
    )
  }

  return (
    <Tooltip content={formatChain(chainKey)} position="top" portal surface="light">
      <div className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] group-hover:border-[var(--v2-border-strong)] transition-colors shadow-[0_2px_6px_-2px_rgba(11,26,51,0.08)]">
        <ChainIcon
          chainKeyOrIconId={chainKey}
          size={22}
          className="w-[22px] h-[22px] rounded-full object-contain shrink-0"
        />
      </div>
    </Tooltip>
  )
}

function InlineCopyButton({
  value,
  copyKey,
  copiedId,
  handleCopy,
  label,
}: {
  value: string
  copyKey: string
  copiedId?: string | null
  handleCopy?: (value: string, copyKey: string) => void
  label: string
}) {
  if (!handleCopy || !value) return null
  const isCopied = copiedId === copyKey
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        handleCopy(value, copyKey)
      }}
      aria-label={isCopied ? 'Copied' : label}
      title={isCopied ? 'Copied!' : label}
      className={`p-1 rounded-lg transition-[background-color,color,opacity] duration-150 cursor-pointer shrink-0 v2-focus-ring ${
        isCopied
          ? 'text-[var(--v2-mainnet-text)] bg-[var(--v2-mainnet-soft)] opacity-100'
          : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-accent-soft)] sm:opacity-70 sm:group-hover:opacity-100'
      }`}
    >
      {isCopied ? <Check className="w-3 h-3" aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />}
    </button>
  )
}

function ArcisBrandPrefix({ isMatch = false }: { isMatch?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 shrink-0 font-semibold ${
        isMatch ? 'text-[var(--v2-accent-hover)]' : 'text-[var(--v2-ink)]'
      }`}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 48 50"
        fill="currentColor"
        aria-hidden="true"
        className="w-3.5 h-3.5 shrink-0"
      >
        <path d={ARCIS_MARK_PATH} />
      </svg>
      <span>Arcis:</span>
    </span>
  )
}

export interface HistoryRecipientProps {
  item: HistoryItem
  globalPrivate: boolean
  copiedId?: string | null
  handleCopy?: (value: string, copyKey: string) => void
  hoveredRecipient: string | null
  setHoveredRecipient: (recipient: string | null) => void
}

/**
 * Recipient column content: pool name, x402 service, destination chain pill or the
 * recipient address, with the cross-row hover highlight on shared addresses.
 */
export function HistoryRecipient({
  item,
  globalPrivate,
  copiedId,
  handleCopy,
  hoveredRecipient,
  setHoveredRecipient,
}: HistoryRecipientProps) {
  if (globalPrivate || item.isPrivate) {
    return <span className="font-mono text-[var(--v2-ink)] tracking-wider font-semibold truncate">*****</span>
  }

  if (
    item.poolName &&
    (item.type === 'pool_action' || item.type === 'add_liquidity' || item.type === 'remove_liquidity' || item.type === 'harvest')
  ) {
    const targetChain = item.sourceChain || (item.networkMode === 'mainnet' ? 'Arc' : 'Arc_Testnet')
    const explorerUrl = item.recipient ? getAddressExplorerLink(item.recipient, targetChain, item.networkMode) : undefined
    const hoverKey = item.recipient?.toLowerCase() || `pool:${item.poolName.toLowerCase()}`
    const isMatch = Boolean(hoveredRecipient && hoveredRecipient === hoverKey)
    const content = (
      <>
        <ArcisBrandPrefix isMatch={isMatch} />
        <span className={`truncate font-sans font-medium ${isMatch ? 'text-[var(--v2-accent-hover)]' : 'text-[var(--v2-ink-muted)]'}`}>
          {item.poolName}
        </span>
      </>
    )
    const matchClass = isMatch
      ? `px-1.5 -mx-1.5 ${RECIPIENT_MATCH_HIGHLIGHT_CLASS}`
      : explorerUrl
        ? 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:underline decoration-[var(--v2-accent)]/40 underline-offset-4 v2-focus-ring'
        : 'text-[var(--v2-ink-muted)]'
    return (
      <div className="inline-flex items-center gap-1 min-w-0 max-w-full">
        {explorerUrl ? (
          <a
            href={explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
            onMouseEnter={() => setHoveredRecipient(hoverKey)}
            onMouseLeave={() => setHoveredRecipient(null)}
            className={`inline-flex items-center gap-1.5 py-0.5 rounded-md font-mono text-xs transition-[background-color,border-color,color,box-shadow] duration-150 group/recip cursor-pointer min-w-0 max-w-full ${matchClass}`}
          >
            {content}
          </a>
        ) : (
          <span
            onMouseEnter={() => setHoveredRecipient(hoverKey)}
            onMouseLeave={() => setHoveredRecipient(null)}
            className={`inline-flex items-center gap-1.5 py-0.5 rounded-md font-mono text-xs transition-[background-color,border-color,color,box-shadow] duration-150 min-w-0 max-w-full ${matchClass}`}
          >
            {content}
          </span>
        )}
      </div>
    )
  }

  if (item.type === 'ai_service' && item.serviceName) {
    const isClaim = isProviderClaimEntry(item)
    const hoverKey = (item.providerAddress || item.recipient)?.toLowerCase() || `service:${item.serviceName.toLowerCase()}`
    const isMatch = Boolean(hoveredRecipient && hoveredRecipient === hoverKey)
    return (
      <span
        onMouseEnter={() => setHoveredRecipient(hoverKey)}
        onMouseLeave={() => setHoveredRecipient(null)}
        className={`inline-flex items-center gap-1.5 py-0.5 rounded-md min-w-0 max-w-full font-sans font-medium text-xs transition-[background-color,border-color,color,box-shadow] duration-150 ${
          isMatch ? `px-1.5 -mx-1.5 ${RECIPIENT_MATCH_HIGHLIGHT_CLASS}` : ''
        }`}
        style={isMatch ? undefined : { color: isClaim ? 'var(--v2-mainnet-text)' : 'var(--v2-accent-hover)' }}
      >
        <ArcisBrandPrefix isMatch={isMatch} />
        <span className="truncate">{item.serviceName}</span>
      </span>
    )
  }

  if (item.type === 'bridge' && item.destChain && !item.recipient) {
    return (
      <span className="bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-[var(--v2-accent)]/22 text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full">
        {formatChain(item.destChain)}
      </span>
    )
  }

  if (!item.recipient) {
    if (item.destChain) {
      return (
        <span className="bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-[var(--v2-accent)]/22 text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full">
          {formatChain(item.destChain)}
        </span>
      )
    }
    return <span className="text-[var(--v2-ink-muted)] font-mono text-xs">—</span>
  }

  const normRecipient = item.recipient.toLowerCase()
  const isMatch = Boolean(hoveredRecipient && normRecipient && hoveredRecipient === normRecipient)
  const targetChain = item.destChain || item.sourceChain || (item.networkMode === 'mainnet' ? 'Arc' : 'Arc_Testnet')
  const explorerUrl = getAddressExplorerLink(item.recipient, targetChain, item.networkMode)

  return (
    <div className="inline-flex items-center gap-1 min-w-0">
      <a
        href={explorerUrl}
        target="_blank"
        rel="noopener noreferrer"
        onMouseEnter={() => setHoveredRecipient(normRecipient)}
        onMouseLeave={() => setHoveredRecipient(null)}
        className={`inline-flex items-center gap-1.5 py-0.5 rounded-md font-mono v2-tabular text-xs transition-[background-color,border-color,color,box-shadow] duration-150 select-none group/recip cursor-pointer v2-focus-ring ${
          isMatch
            ? `px-1.5 -mx-1.5 ${RECIPIENT_MATCH_HIGHLIGHT_CLASS}`
            : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:underline decoration-[var(--v2-accent)]/40 underline-offset-4'
        }`}
      >
        <span>{formatAddress(item.recipient)}</span>
      </a>
      <InlineCopyButton
        value={item.recipient}
        copyKey={`${item.id}:recipient`}
        copiedId={copiedId}
        handleCopy={handleCopy}
        label="Copy recipient address"
      />
    </div>
  )
}

export interface HistoryPreviewButtonProps {
  item: HistoryItem
  onPreview?: (item: HistoryItem, anchorEl: HTMLElement) => void
  isPreviewOpen?: boolean
}

/** Quick preview eye trigger rendered in the leftmost table column. */
export function HistoryPreviewButton({
  item,
  onPreview,
  isPreviewOpen = false,
}: HistoryPreviewButtonProps) {
  if (!onPreview) return null
  return (
    <button
      type="button"
      data-history-preview-trigger={item.id}
      onClick={(e) => {
        e.stopPropagation()
        onPreview(item, e.currentTarget)
      }}
      aria-label="Quick preview transaction"
      aria-expanded={isPreviewOpen}
      title="Quick Preview"
      className={`p-1.5 rounded-xl transition-[transform,background-color,color,box-shadow] duration-150 cursor-pointer active:scale-95 v2-focus-ring ${
        isPreviewOpen
          ? 'text-[var(--v2-accent-hover)] bg-[var(--v2-accent-soft)] ring-1 ring-[var(--v2-accent)]/35'
          : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-accent-soft)]'
      }`}
    >
      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
    </button>
  )
}

export interface HistoryHashActionsProps {
  item: HistoryItem
  globalPrivate?: boolean
  copiedId?: string | null
  handleCopy?: (txHash: string, itemId: string) => void
  onSelectReceipt: (item: HistoryItem) => void
}

/** Explorer link + inline copy + receipt button for a row's displayed hash. */
export function HistoryHashActions({
  item,
  globalPrivate = false,
  copiedId,
  handleCopy,
  onSelectReceipt,
}: HistoryHashActionsProps) {
  const txHash = historyDisplayTxHash(item)
  const chainKey = historyDisplayChain(item)
  const hideCopy = Boolean(globalPrivate || item.isPrivate)

  return (
    <div className="inline-flex items-center gap-1 font-mono v2-tabular whitespace-nowrap">
      <a
        href={getExplorerLink(txHash, chainKey, item.networkMode)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center text-[var(--v2-ink)] hover:text-[var(--v2-accent)] hover:underline decoration-[var(--v2-accent)]/40 underline-offset-4 font-medium transition-colors rounded-sm select-none cursor-pointer v2-focus-ring"
      >
        <span>{formatAddress(txHash)}</span>
      </a>

      {!hideCopy && (
        <InlineCopyButton
          value={txHash}
          copyKey={`${item.id}:hash`}
          copiedId={copiedId}
          handleCopy={handleCopy}
          label="Copy transaction hash"
        />
      )}

      <button
        type="button"
        onClick={() => onSelectReceipt(item)}
        aria-label="Open transaction receipt"
        title="Full Digital Receipt"
        className="p-1 rounded-lg text-[var(--v2-accent)] hover:bg-[var(--v2-accent-soft)] active:scale-95 transition-[transform,background-color,color] duration-150 cursor-pointer v2-focus-ring"
      >
        <FileText className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  )
}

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
import arcisMark from '../../assets/Arc-Icon.svg'
import type { HistoryItem } from '../../utils/history'
import { historyDisplayChain, historyDisplayTxHash } from '../../utils/history'
import { ChainIcon } from '../common/ChainIcon'
import { Tooltip } from '../common/Tooltip'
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
      <Tooltip content="APS Encrypted Transaction" position="top">
        <span className="font-mono text-white tracking-wider font-semibold cursor-help">{maskSymbol}</span>
      </Tooltip>
    )
  }

  const amountClass = 'font-bold text-white font-[var(--fonts--space-grotesk)] tabular-nums flex items-center gap-1.5'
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

  if (item.type === 'swap' && item.amountIn && item.amountOut) {
    const amountIn = absRaw(item.amountIn)
    const amountOut = absRaw(item.amountOut)
    return (
      <span className={amountClass}>
        <span title={formatAmountExact(amountIn)}>{formatSubscriptAmount(amountIn)}</span>
        <RenderTokenIcon symbol={item.tokenIn} />
        <span className="text-[var(--secondary-colors--sky-sync)] text-[10px]">{'→'}</span>
        <span title={formatAmountExact(amountOut)}>{formatSubscriptAmount(amountOut)}</span>
        <RenderTokenIcon symbol={item.tokenOut} />
      </span>
    )
  }

  if (item.type === 'add_liquidity' && item.amountB && item.tokenB) {
    const amountA = absRaw(item.amount)
    const amountB = absRaw(item.amountB)
    return (
      <span className="font-bold text-white font-[var(--fonts--space-grotesk)] tabular-nums flex items-center gap-1">
        <span title={formatAmountExact(amountA)}>{formatSubscriptAmount(amountA)}</span>
        <RenderTokenIcon symbol={item.tokenSymbol} />
        <span className="text-slate-400 font-normal text-[11px]">/</span>
        <span title={formatAmountExact(amountB)}>{formatSubscriptAmount(amountB)}</span>
        <RenderTokenIcon symbol={item.tokenB} />
      </span>
    )
  }

  if (item.type === 'ai_service') {
    const isClaim = isProviderClaimEntry(item)
    return renderSingleAmount(item.amount, item.tokenSymbol || 'USDC', isClaim ? 'text-emerald-400' : undefined)
  }

  if (item.type === 'harvest') {
    if (item.claimedRewards?.length) {
      return (
        <span className={`${amountClass} flex-wrap`}>
          {item.claimedRewards.map((r, idx) => {
            const unsigned = absRaw(r.amount)
            return (
              <Fragment key={`${r.symbol}-${idx}`}>
                {idx > 0 && <span className="text-slate-400 font-normal">,</span>}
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
    return <span className="font-mono text-slate-400 tracking-wider text-xs font-semibold">{maskSymbol}</span>
  }

  const { value } = resolveHistoricalUsdValue(item)
  if (value === null) {
    if (compact) return null
    return <span className="text-slate-500 font-mono text-xs">N/A</span>
  }

  const formatted = formatHistoricalUsdDisplay(value)

  return (
    <span
      className={`tabular-nums font-[var(--fonts--space-grotesk)] ${compact ? 'text-[11px] text-slate-400 font-medium' : 'text-xs text-slate-200 font-semibold'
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
    background: 'rgba(152, 150, 255, 0.12)',
    borderColor: 'rgba(152, 150, 255, 0.28)',
    color: 'var(--purple-1)',
  },
  swap: {
    background: 'rgba(152, 150, 255, 0.12)',
    borderColor: 'rgba(152, 150, 255, 0.28)',
    color: 'var(--purple-1)',
  },
  bridge: {
    background: 'rgba(152, 150, 255, 0.12)',
    borderColor: 'rgba(152, 150, 255, 0.28)',
    color: 'var(--purple-1)',
  },
  deposit: {
    background: 'rgba(152, 150, 255, 0.12)',
    borderColor: 'rgba(152, 150, 255, 0.28)',
    color: 'var(--purple-1)',
  },
  add_liquidity: {
    background: 'rgba(1, 208, 98, 0.08)',
    borderColor: 'rgba(1, 208, 98, 0.22)',
    color: 'rgba(1, 208, 98, 0.85)',
  },
  remove_liquidity: {
    background: 'rgba(244, 63, 94, 0.08)',
    borderColor: 'rgba(244, 63, 94, 0.22)',
    color: 'rgba(251, 113, 133, 0.85)',
  },
  harvest: {
    background: 'rgba(233, 161, 63, 0.10)',
    borderColor: 'rgba(233, 161, 63, 0.25)',
    color: 'var(--secondary-colors--blockstream-gold)',
  },
  ai_service: {
    background: 'rgba(168, 85, 247, 0.12)',
    borderColor: 'rgba(168, 85, 247, 0.28)',
    color: '#c084fc',
  },
  provider_claim: {
    background: 'rgba(1, 208, 98, 0.10)',
    borderColor: 'rgba(1, 208, 98, 0.25)',
    color: 'var(--earned-green)',
  },
}

/** Type icon + label ("Bridge", "x402 AI", "Provider Claim", …) + optional MEMO badge. */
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
        className={`font-semibold text-white uppercase tracking-wide truncate ${size === 'sm' ? 'text-[11px]' : 'text-xs'}`}
        style={{ fontFamily: 'var(--font-app)' }}
      >
        {label}
      </span>
      {hasMemo && (
        <Tooltip content={item.memo!.trim()} position="top" align="start" portal>
          <span
            className="px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wider shrink-0 cursor-help border"
            style={{
              background: 'rgba(152, 150, 255, 0.12)',
              borderColor: 'rgba(152, 150, 255, 0.28)',
              color: 'var(--purple-1)',
              fontFamily: 'var(--fonts--space-mono)',
            }}
          >
            MEMO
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
      <Tooltip content={bridgeTooltip} position="top" portal>
        <div className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.08] group-hover:border-white/20 group-hover:bg-white/[0.08] transition-all shadow-sm">
          <ChainIcon
            chainKeyOrIconId={item.sourceChain || 'arc'}
            size={22}
            className="w-[22px] h-[22px] rounded-full object-contain shrink-0"
          />
          <span className="text-[var(--secondary-colors--sky-sync)] font-bold text-xs leading-none">→</span>
          <ChainIcon chainKeyOrIconId={item.destChain} size={22} className="w-[22px] h-[22px] rounded-full object-contain shrink-0" />
        </div>
      </Tooltip>
    )
  }

  return (
    <Tooltip content={formatChain(chainKey)} position="top" portal>
      <div className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-white/[0.04] border border-white/[0.08] group-hover:border-white/20 group-hover:bg-white/[0.08] transition-all shadow-sm">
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
      className={`p-1 rounded-lg transition-all cursor-pointer shrink-0 ${isCopied
          ? 'text-[var(--earned-green)] bg-[rgba(1,208,98,0.1)] opacity-100'
          : 'text-slate-500 hover:text-white hover:bg-white/[0.08] sm:opacity-65 sm:group-hover:opacity-100'
        }`}
    >
      {isCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
    </button>
  )
}

function ArcisBrandPrefix({ isMatch = false }: { isMatch?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 shrink-0 font-semibold ${isMatch ? 'text-indigo-950' : 'text-white/90'
        }`}
      style={{ fontFamily: 'var(--font-app)' }}
    >
      <img src={arcisMark} alt="" aria-hidden="true" className="w-3.5 h-3.5 object-contain shrink-0" />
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
    return <span className="font-mono text-white tracking-wider font-semibold truncate">*****</span>
  }

  if (
    item.poolName &&
    (item.type === 'add_liquidity' || item.type === 'remove_liquidity' || item.type === 'harvest')
  ) {
    const targetChain = item.sourceChain || (item.networkMode === 'mainnet' ? 'Arc' : 'Arc_Testnet')
    const explorerUrl = item.recipient ? getAddressExplorerLink(item.recipient, targetChain, item.networkMode) : undefined
    const hoverKey = item.recipient?.toLowerCase() || `pool:${item.poolName.toLowerCase()}`
    const isMatch = Boolean(hoveredRecipient && hoveredRecipient === hoverKey)
    const content = (
      <>
        <ArcisBrandPrefix isMatch={isMatch} />
        <span className={`truncate font-sans font-medium ${isMatch ? 'text-indigo-950' : 'text-slate-200'}`}>
          {item.poolName}
        </span>
      </>
    )
    const matchClass = isMatch
      ? `px-1.5 -mx-1.5 ${RECIPIENT_MATCH_HIGHLIGHT_CLASS}`
      : explorerUrl
        ? 'text-slate-300 hover:text-white hover:underline decoration-white/30 underline-offset-4'
        : 'text-slate-300'
    return (
      <div className="inline-flex items-center gap-1 min-w-0 max-w-full">
        {explorerUrl ? (
          <a
            href={explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
            onMouseEnter={() => setHoveredRecipient(hoverKey)}
            onMouseLeave={() => setHoveredRecipient(null)}
            className={`inline-flex items-center gap-1.5 py-0.5 rounded-md font-mono text-xs transition-all duration-150 group/recip cursor-pointer min-w-0 max-w-full ${matchClass}`}
          >
            {content}
          </a>
        ) : (
          <span
            onMouseEnter={() => setHoveredRecipient(hoverKey)}
            onMouseLeave={() => setHoveredRecipient(null)}
            className={`inline-flex items-center gap-1.5 py-0.5 rounded-md font-mono text-xs transition-all duration-150 min-w-0 max-w-full ${matchClass}`}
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
        className={`inline-flex items-center gap-1.5 py-0.5 rounded-md min-w-0 max-w-full font-sans font-medium text-xs transition-all duration-150 ${isMatch ? `px-1.5 -mx-1.5 ${RECIPIENT_MATCH_HIGHLIGHT_CLASS}` : ''
          }`}
        style={isMatch ? undefined : { color: isClaim ? 'var(--earned-green)' : 'var(--purple-1)' }}
      >
        <ArcisBrandPrefix isMatch={isMatch} />
        <span className="truncate">{item.serviceName}</span>
      </span>
    )
  }

  if (item.type === 'bridge' && item.destChain && !item.recipient) {
    return (
      <span className="bg-[rgba(47,87,140,0.3)] text-[var(--secondary-colors--sky-sync)] border border-[rgba(172,198,233,0.3)] text-[10px] font-bold px-2 py-0.5 rounded font-[var(--fonts--space-mono)]">
        {formatChain(item.destChain)}
      </span>
    )
  }

  if (!item.recipient) {
    if (item.destChain) {
      return (
        <span className="bg-[rgba(47,87,140,0.3)] text-[var(--secondary-colors--sky-sync)] border border-[rgba(172,198,233,0.3)] text-[10px] font-bold px-2 py-0.5 rounded font-[var(--fonts--space-mono)]">
          {formatChain(item.destChain)}
        </span>
      )
    }
    return <span className="text-slate-500 font-mono text-xs">-</span>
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
        className={`inline-flex items-center gap-1.5 py-0.5 rounded-md font-mono text-xs transition-all duration-150 select-none group/recip cursor-pointer ${isMatch
            ? `px-1.5 -mx-1.5 ${RECIPIENT_MATCH_HIGHLIGHT_CLASS}`
            : 'text-slate-300 hover:text-white hover:underline decoration-white/30 underline-offset-4'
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
      className={`p-1 rounded-xl transition-all cursor-pointer active:scale-95 ${isPreviewOpen
          ? 'text-white bg-[rgba(152,150,255,0.25)] ring-1 ring-[rgba(152,150,255,0.45)]'
          : 'text-slate-400 hover:text-white hover:bg-white/[0.08]'
        }`}
    >
      <Eye className="w-3.5 h-3.5" />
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
    <div className="inline-flex items-center gap-1 font-mono whitespace-nowrap">
      <a
        href={getExplorerLink(txHash, chainKey, item.networkMode)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center text-slate-200 hover:text-white hover:underline decoration-white/30 underline-offset-4 font-medium transition-all group/tx select-none cursor-pointer"
      >
        <span className="group-hover/tx:text-white">{formatAddress(txHash)}</span>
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
        className="p-1 rounded-xl text-indigo-300/70 hover:text-white hover:bg-indigo-500/15 active:scale-95 transition-all cursor-pointer"
      >
        <FileText className="w-3.5 h-3.5 text-[var(--purple-1)]" />
      </button>
    </div>
  )
}

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, CheckCircle2, Clock, AlertCircle, X, Zap } from 'lucide-react'
import type { HistoryItem } from '../../utils/history'
import { historyDisplayChain, historyDisplayTxHash } from '../../utils/history'
import { resolveArcActualFeeUsdc } from '../../services/arcGasService'
import { getResilientPublicClient } from '../../services/rpc'
import { getUsdPriceOrNull, normalizeTokenSymbol } from '../../services/tokenPriceService'
import {
  formatAddress,
  formatAmountExact,
  formatFeeUsdDisplay,
  formatHistoricalUsdDisplay,
  formatSubscriptAmount,
  getAddressExplorerLink,
  getExplorerLink,
  isProviderClaimEntry,
  RECIPIENT_MATCH_HIGHLIGHT_CLASS,
  resolveHistoricalUsdValue,
  resolveHistoryMainnetAction,
} from './historyHelpers'
import { HistoryTypeBadge } from './HistoryItemCells'
import { RenderTokenIcon } from './HistoryTokenIcon'

export interface HistoryQuickPreviewPopoverProps {
  item: HistoryItem | null
  anchorEl: HTMLElement | null
  globalPrivate: boolean
  maskSymbol: string
  hoveredRecipient?: string | null
  setHoveredRecipient?: (recipient: string | null) => void
  onClose: () => void
  onOpenFullReceipt: (item: HistoryItem) => void
}

const POPOVER_WIDTH_PX = 504
const VIEWPORT_PAD_PX = 12
const ESTIMATED_HEIGHT_PX = 250

interface ResolvedFeeInfo {
  feeAmount: string
  feeSymbol: string
  feeUsd: number | null
}

const MAX_ARC_FEE_CACHE_ENTRIES = 200
const arcFeeCache = new Map<string, ResolvedFeeInfo | null>()

function setArcFeeCacheEntry(key: string, value: ResolvedFeeInfo | null) {
  if (arcFeeCache.has(key)) arcFeeCache.delete(key)
  arcFeeCache.set(key, value)
  if (arcFeeCache.size > MAX_ARC_FEE_CACHE_ENTRIES) {
    const oldestKey = arcFeeCache.keys().next().value
    if (oldestKey !== undefined) arcFeeCache.delete(oldestKey)
  }
}

interface PopoverCoords {
  top: number
  left: number
}

const STATUS_BADGE_MAP = {
  success: {
    label: 'Success',
    icon: CheckCircle2,
    style: {
      background: 'rgba(1, 208, 98, 0.08)',
      borderColor: 'rgba(1, 208, 98, 0.25)',
      color: 'var(--earned-green)',
    },
  },
  pending: {
    label: 'Pending',
    icon: Clock,
    style: {
      background: 'rgba(233, 161, 63, 0.1)',
      borderColor: 'rgba(233, 161, 63, 0.28)',
      color: 'var(--secondary-colors--blockstream-gold)',
    },
  },
  failed: {
    label: 'Failed',
    icon: AlertCircle,
    style: {
      background: 'rgba(244, 63, 94, 0.08)',
      borderColor: 'rgba(244, 63, 94, 0.25)',
      color: 'rgba(251, 113, 133, 0.92)',
    },
  },
} as const

/**
 * Lightweight, non-blocking portal preview card anchored to a row's Eye button.
 * Keeps `ReceiptModal` as the full QR/invoice dialog and chains into it via
 * "Open Full Receipt ->".
 */
export function HistoryQuickPreviewPopover({
  item,
  anchorEl,
  globalPrivate,
  maskSymbol,
  hoveredRecipient,
  setHoveredRecipient,
  onClose,
  onOpenFullReceipt,
}: HistoryQuickPreviewPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [coords, setCoords] = useState<PopoverCoords | null>(null)

  const updateCoords = useCallback(() => {
    if (!anchorEl || typeof window === 'undefined' || !anchorEl.isConnected) {
      return
    }
    const rect = anchorEl.getBoundingClientRect()
    const rawZoom = typeof document !== 'undefined' ? window.getComputedStyle(document.body).zoom : '1'
    const bodyZoom = rawZoom && rawZoom !== 'normal' ? parseFloat(rawZoom) || 1 : 1

    const viewportW = window.innerWidth / bodyZoom
    const viewportH = window.innerHeight / bodyZoom
    const width = Math.min(POPOVER_WIDTH_PX, Math.max(240, viewportW - VIEWPORT_PAD_PX * 2))

    const triggerLeft = rect.left / bodyZoom
    const triggerBottom = rect.bottom / bodyZoom
    const triggerTop = rect.top / bodyZoom

    const boxHeight = popoverRef.current
      ? popoverRef.current.getBoundingClientRect().height / bodyZoom
      : ESTIMATED_HEIGHT_PX

    const openAbove =
      triggerBottom + 8 + boxHeight > viewportH - VIEWPORT_PAD_PX &&
      triggerTop - 8 - boxHeight >= VIEWPORT_PAD_PX

    const top = openAbove
      ? Math.max(VIEWPORT_PAD_PX, triggerTop - boxHeight - 8)
      : Math.min(viewportH - boxHeight - VIEWPORT_PAD_PX, triggerBottom + 8)

    const left = Math.min(
      viewportW - VIEWPORT_PAD_PX - width,
      Math.max(VIEWPORT_PAD_PX, triggerLeft),
    )

    setCoords({ top, left })
  }, [anchorEl])

  useLayoutEffect(() => {
    if (!item || !anchorEl) {
      setCoords(null)
      return
    }
    updateCoords()
  }, [item, anchorEl, updateCoords])

  useEffect(() => {
    if (!item || typeof window === 'undefined') return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
    }

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (popoverRef.current?.contains(target)) return
      if (anchorEl?.contains(target)) return
      onCloseRef.current()
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('mousedown', handlePointerDown)
    window.addEventListener('resize', updateCoords)
    window.addEventListener('scroll', updateCoords, true)

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('resize', updateCoords)
      window.removeEventListener('scroll', updateCoords, true)
    }
  }, [item, anchorEl, updateCoords])

  // Clear cross-row hover highlight only when the previewed row changes, closes, or unmounts.
  useEffect(() => {
    return () => {
      setHoveredRecipient?.(null)
    }
  }, [item?.id, setHoveredRecipient])

  const [lazyFee, setLazyFee] = useState<{ txHash: string; info: ResolvedFeeInfo | null; loading: boolean } | null>(null)

  useEffect(() => {
    if (!item || globalPrivate || item.isPrivate) {
      setLazyFee(null)
      return
    }
    if (item.feeAmount !== undefined && item.feeAmount !== '') {
      setLazyFee(null)
      return
    }
    const defaultChain = item.networkMode === 'mainnet' ? 'Arc' : 'Arc_Testnet'
    const sourceChain = item.sourceChain || defaultChain
    const txHash = historyDisplayTxHash(item)
    if ((sourceChain !== 'Arc_Testnet' && sourceChain !== 'Arc') || !/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
      setLazyFee(null)
      return
    }
    const cacheKey = `${sourceChain}:${txHash.toLowerCase()}`
    if (arcFeeCache.has(cacheKey)) {
      setLazyFee({ txHash: cacheKey, info: arcFeeCache.get(cacheKey) ?? null, loading: false })
      return
    }

    let cancelled = false
    setLazyFee({ txHash: cacheKey, info: null, loading: true })
    resolveArcActualFeeUsdc(txHash, getResilientPublicClient(sourceChain))
      .then((res) => {
        if (cancelled) return
        const exact = res.feeUsdcExact || (res.feeUsdc !== null ? String(res.feeUsdc) : null)
        const info: ResolvedFeeInfo | null = exact
          ? {
              feeAmount: exact,
              feeSymbol: 'USDC',
              feeUsd: Number.isFinite(parseFloat(exact)) ? parseFloat(exact) : null,
            }
          : null
        setArcFeeCacheEntry(cacheKey, info)
        setLazyFee({ txHash: cacheKey, info, loading: false })
      })
      .catch(() => {
        if (cancelled) return
        setLazyFee({ txHash: cacheKey, info: null, loading: false })
      })

    return () => {
      cancelled = true
    }
  }, [item, globalPrivate])

  if (!item || !anchorEl || typeof document === 'undefined') return null

  const defaultChain = item.networkMode === 'mainnet' ? 'Arc' : 'Arc_Testnet'
  const feeSourceChain = item.sourceChain || defaultChain
  const feeCacheKey = `${feeSourceChain}:${historyDisplayTxHash(item).toLowerCase()}`
  const mainnetAction = resolveHistoryMainnetAction(item)
  const isMasked = Boolean(globalPrivate || item.isPrivate)
  const statusInfo = STATUS_BADGE_MAP[item.status || 'success'] || STATUS_BADGE_MAP.success
  const StatusIcon = statusInfo.icon
  const chainKey = historyDisplayChain(item)
  const historicalUsd = !isMasked ? resolveHistoricalUsdValue(item) : { value: null, source: 'unavailable' as const }
  const usdText = historicalUsd.value !== null ? formatHistoricalUsdDisplay(historicalUsd.value) : null
  const effectiveStatus = item.status || 'success'
  const statusDetailText =
    effectiveStatus === 'success'
      ? item.type === 'bridge' && item.destTxHash
        ? '- Delivered (Dual-hash)'
        : '- Finalized'
      : effectiveStatus === 'pending'
      ? '- Awaiting confirmation'
      : '- Reverted'

  const renderUsdChip = () =>
    usdText ? (
      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] text-[10px] font-medium text-slate-300 tabular-nums font-[var(--fonts--space-grotesk)]">
        {usdText}
      </span>
    ) : null

  const renderContractLink = (
    label: string,
    address?: string,
    targetChain = item.sourceChain || defaultChain,
    className = 'text-indigo-400 font-medium font-sans',
    hoverKeyOverride?: string,
  ) => {
    const hoverKey = address ? address.toLowerCase() : hoverKeyOverride
    const isMatch = Boolean(hoveredRecipient && hoverKey && hoveredRecipient === hoverKey)
    if (!address) {
      if (!hoverKey) {
        return <span className={className}>{label}</span>
      }
      return (
        <span
          onMouseEnter={() => setHoveredRecipient?.(hoverKey)}
          onMouseLeave={() => setHoveredRecipient?.(null)}
          className={`inline-flex items-center px-1.5 py-0.5 rounded-md transition-all duration-150 ${
            isMatch ? RECIPIENT_MATCH_HIGHLIGHT_CLASS : `border border-transparent ${className}`
          }`}
        >
          {label}
        </span>
      )
    }
    return (
      <a
        href={getAddressExplorerLink(address, targetChain, item.networkMode)}
        target="_blank"
        rel="noopener noreferrer"
        title={address}
        onMouseEnter={() => hoverKey && setHoveredRecipient?.(hoverKey)}
        onMouseLeave={() => setHoveredRecipient?.(null)}
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md transition-all duration-150 cursor-pointer ${
          isMatch
            ? RECIPIENT_MATCH_HIGHLIGHT_CLASS
            : `hover:text-indigo-300 border border-transparent ${className}`
        }`}
      >
        <span>{label}</span>
      </a>
    )
  }

  const resolvedFee: ResolvedFeeInfo | null = (() => {
    if (isMasked) return null
    if (item.feeAmount !== undefined && item.feeAmount !== '') {
      const symbol = item.feeSymbol || 'USDC'
      const parsed = parseFloat(item.feeAmount)
      let feeUsd: number | null =
        typeof item.feeUsdAtTx === 'number' && Number.isFinite(item.feeUsdAtTx)
          ? item.feeUsdAtTx
          : null
      if (feeUsd === null && Number.isFinite(parsed) && parsed >= 0) {
        if (normalizeTokenSymbol(symbol) === 'USDC') {
          feeUsd = parsed
        } else {
          const price = getUsdPriceOrNull(symbol)
          if (price !== null) feeUsd = parsed * price
        }
      }
      return {
        feeAmount: item.feeAmount,
        feeSymbol: symbol,
        feeUsd,
      }
    }
    if (lazyFee && lazyFee.txHash === feeCacheKey && !lazyFee.loading) {
      return lazyFee.info
    }
    return null
  })()

  const isFeeLoading = Boolean(
    !isMasked &&
      (item.feeAmount === undefined || item.feeAmount === '') &&
      lazyFee?.loading &&
      lazyFee.txHash === feeCacheKey
  )
  const feeUsdLabel = resolvedFee ? formatFeeUsdDisplay(resolvedFee.feeUsd) : null

  const content = (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Transaction quick preview"
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        top: coords ? `${coords.top}px` : '-9999px',
        left: coords ? `${coords.left}px` : '-9999px',
        width: `${POPOVER_WIDTH_PX}px`,
        maxWidth: 'calc(100vw - 24px)',
        zIndex: 180,
        background: 'rgba(13, 16, 28, 0.96)',
        border: '1px solid rgba(152, 150, 255, 0.26)',
        boxShadow: '0 22px 48px -10px rgba(0, 0, 0, 0.78), 0 0 0 1px rgba(255, 255, 255, 0.04)',
        fontFamily: 'var(--font-app)',
      }}
      className="rounded-2xl px-3.5 py-2.5 backdrop-blur-2xl text-left space-y-1.5 select-text"
    >
      {/* Top Bar: Additional Info + Operation Badge + Open Full Receipt */}
      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-bold text-white shrink-0">Additional Info</span>
          <div className="min-w-0">
            <HistoryTypeBadge item={item} size="sm" globalPrivate={globalPrivate} showMemoBadge={false} />
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose()
              onOpenFullReceipt(item)
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-[var(--purple-1)] hover:text-white bg-[rgba(152,150,255,0.12)] hover:bg-[rgba(152,150,255,0.22)] border border-[rgba(152,150,255,0.28)] transition-all cursor-pointer"
          >
            <span>Open Full Receipt</span>
            <ArrowRight className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick preview"
            className="w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.06] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Status + Finalization */}
      <div
        className="rounded-xl px-3 py-1.5 border border-white/[0.06] space-y-1"
        style={{ background: 'rgba(255, 255, 255, 0.025)' }}
      >
        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
          Status:
        </div>
        <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold shrink-0"
            style={statusInfo.style}
          >
            <StatusIcon className="w-3 h-3" />
            <span>{statusInfo.label}</span>
          </span>
          <span className="text-[11px] text-slate-400 truncate">{statusDetailText}</span>
        </div>
      </div>

      {/* Transaction Actions (Solscan-style structured action summary with token icons & protocol) */}
      <div
        className="rounded-xl px-3 py-1.5 border border-white/[0.06] space-y-1"
        style={{ background: 'rgba(255, 255, 255, 0.025)' }}
      >
        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
          Transaction Actions:
        </div>

        {isMasked ? (
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">APS Encrypted Transaction</span>
            <span className="font-mono font-semibold text-white">{maskSymbol}</span>
          </div>
        ) : item.type === 'swap' && item.amountIn && item.amountOut ? (
          <div className="text-xs text-slate-200 leading-relaxed flex flex-wrap items-center gap-1.5 font-[var(--fonts--space-grotesk)] tabular-nums">
            <span className="text-slate-400 font-sans">Swap</span>
            <strong className="text-white font-bold">{formatSubscriptAmount(item.amountIn)}</strong>
            {renderUsdChip()}
            <RenderTokenIcon symbol={item.tokenIn} />
            <span className="text-slate-400 font-sans">for</span>
            <strong className="text-white font-bold">{formatSubscriptAmount(item.amountOut)}</strong>
            <RenderTokenIcon symbol={item.tokenOut} />
            {item.recipient && (
              <>
                <span className="text-slate-400 font-sans">to</span>
                {renderContractLink(
                  formatAddress(item.recipient),
                  item.recipient,
                  item.sourceChain || defaultChain,
                  'font-mono text-indigo-400',
                )}
              </>
            )}
          </div>
        ) : item.type === 'ai_service' ? (
          <>
            <div className="text-xs text-slate-200 leading-relaxed flex flex-wrap items-center gap-1.5 font-[var(--fonts--space-grotesk)] tabular-nums">
              <span className="text-slate-400 font-sans">
                {isProviderClaimEntry(item) ? 'Claim' : 'Pay'}
              </span>
              <strong className="text-white font-bold">{formatSubscriptAmount(item.amount)}</strong>
              {renderUsdChip()}
              <RenderTokenIcon symbol={item.tokenSymbol || 'USDC'} />
              <span className="text-slate-400 font-sans">for</span>
              {renderContractLink(
                item.serviceName || 'x402 AI Service',
                item.providerAddress || item.recipient,
                item.sourceChain || defaultChain,
                'text-indigo-400 font-medium font-sans',
                item.serviceName ? `service:${item.serviceName.toLowerCase()}` : undefined,
              )}
            </div>
            {typeof item.latencyMs === 'number' && item.latencyMs > 0 && (
              <div className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-400">
                <Zap className="w-3 h-3 text-[var(--purple-1)]" />
                <span>Latency: {item.latencyMs} ms</span>
              </div>
            )}
          </>
        ) : item.type === 'bridge' ? (
          <div className="text-xs text-slate-200 leading-relaxed flex flex-wrap items-center gap-1.5 font-[var(--fonts--space-grotesk)] tabular-nums">
            <span className="text-slate-400 font-sans">Bridge</span>
            <strong className="text-white font-bold">{formatSubscriptAmount(item.amount)}</strong>
            {renderUsdChip()}
            <RenderTokenIcon symbol={item.tokenSymbol} />
            <span className="text-slate-400 font-sans">via</span>
            <span className="text-[var(--secondary-colors--sky-sync)] font-medium font-sans">Circle CCTP</span>
            {item.recipient && (
              <>
                <span className="text-slate-400 font-sans">to</span>
                {renderContractLink(
                  formatAddress(item.recipient),
                  item.recipient,
                  item.destChain || item.sourceChain || defaultChain,
                  'font-mono text-indigo-400',
                )}
              </>
            )}
          </div>
        ) : mainnetAction ? (
          <div className="text-xs text-slate-200 leading-relaxed flex flex-wrap items-center gap-1.5 font-[var(--fonts--space-grotesk)] tabular-nums">
            <span className="text-slate-400 font-sans">
              {mainnetAction === 'earn_deposit'
                ? 'Deposit'
                : mainnetAction === 'earn_withdraw'
                  ? 'Withdraw'
                  : mainnetAction === 'claim_rewards'
                    ? 'Claim'
                    : mainnetAction === 'borrow'
                      ? 'Borrow'
                      : mainnetAction === 'add_collateral'
                        ? 'Add collateral'
                        : mainnetAction === 'repay'
                          ? 'Repay'
                          : 'Close loan'}
            </span>
            <strong className="text-white font-bold" title={formatAmountExact(item.amount)}>
              {formatSubscriptAmount(item.amount)}
            </strong>
            {renderUsdChip()}
            <RenderTokenIcon symbol={item.tokenSymbol || 'USDC'} />
            {item.poolName && (
              <>
                <span className="text-slate-400 font-sans">on</span>
                {renderContractLink(
                  item.poolName,
                  item.recipient,
                  item.sourceChain || defaultChain,
                  'text-indigo-400 font-medium font-sans',
                  `pool:${item.poolName.toLowerCase()}`,
                )}
              </>
            )}
          </div>
        ) : item.type === 'deposit' ? (
          <div className="text-xs text-slate-200 leading-relaxed flex flex-wrap items-center gap-1.5 font-[var(--fonts--space-grotesk)] tabular-nums">
            <span className="text-slate-400 font-sans">Deposit</span>
            <strong className="text-white font-bold">{formatSubscriptAmount(item.amount)}</strong>
            {renderUsdChip()}
            <RenderTokenIcon symbol={item.tokenSymbol} />
            <span className="text-slate-400 font-sans">to</span>
            {renderContractLink('Circle Gateway', item.recipient)}
          </div>
        ) : item.type === 'harvest' && item.claimedRewards?.length ? (
          <div className="text-xs text-slate-200 leading-relaxed flex flex-wrap items-center gap-1.5 font-[var(--fonts--space-grotesk)] tabular-nums">
            <span className="text-slate-400 font-sans">Claimed</span>
            {item.claimedRewards.map((r, idx) => (
              <Fragment key={`${r.symbol}-${idx}`}>
                {idx > 0 && <span className="text-slate-400 font-sans">,</span>}
                <strong className="text-white font-bold" title={formatAmountExact(r.amount)}>
                  {formatSubscriptAmount(r.amount)}
                </strong>
                <RenderTokenIcon symbol={r.symbol} />
              </Fragment>
            ))}
          </div>
        ) : item.type === 'add_liquidity' || item.type === 'remove_liquidity' || item.type === 'harvest' ? (
          <div className="text-xs text-slate-200 leading-relaxed flex flex-wrap items-center gap-1.5 font-[var(--fonts--space-grotesk)] tabular-nums">
            <span className="text-slate-400 font-sans">
              {item.type === 'add_liquidity' ? 'Add' : item.type === 'remove_liquidity' ? 'Remove' : 'Harvest'}
            </span>
            <strong className="text-white font-bold">{formatSubscriptAmount(item.amount)}</strong>
            <RenderTokenIcon symbol={item.tokenSymbol || 'USDC'} />
            {item.type === 'add_liquidity' && item.amountB && item.tokenB && (
              <>
                <span className="text-slate-400 font-sans">+</span>
                <strong className="text-white font-bold">{formatSubscriptAmount(item.amountB)}</strong>
                <RenderTokenIcon symbol={item.tokenB} />
              </>
            )}
            {renderUsdChip()}
            <span className="text-slate-400 font-sans">on</span>
            {renderContractLink(
              item.poolName || 'Arcis Pools',
              item.recipient,
              item.sourceChain || defaultChain,
              'text-indigo-400 font-medium font-sans',
              item.poolName ? `pool:${item.poolName.toLowerCase()}` : undefined,
            )}
          </div>
        ) : (
          <div className="text-xs text-slate-200 leading-relaxed flex flex-wrap items-center gap-1.5 font-[var(--fonts--space-grotesk)] tabular-nums">
            <span className="text-slate-400 font-sans">Transfer</span>
            <strong className="text-white font-bold">{formatSubscriptAmount(item.amount)}</strong>
            {renderUsdChip()}
            <RenderTokenIcon symbol={item.tokenSymbol} />
            {item.recipient && (
              <>
                <span className="text-slate-400 font-sans">to</span>
                {renderContractLink(
                  formatAddress(item.recipient),
                  item.recipient,
                  item.destChain || item.sourceChain || defaultChain,
                  'font-mono text-indigo-400',
                )}
              </>
            )}
          </div>
        )}

        {!isMasked && item.type === 'bridge' && item.destTxHash && (
          <div className="flex items-center justify-between text-[10px] pt-1 border-t border-white/[0.05] text-slate-400">
            <span>Dest Mint Hash:</span>
            <a
              href={getExplorerLink(item.destTxHash, item.destChain || chainKey, item.networkMode)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-indigo-400 hover:text-indigo-300 inline-flex items-center gap-1"
            >
              <span>{formatAddress(item.destTxHash)}</span>
            </a>
          </div>
        )}

      </div>

      {/* Transaction Fee */}
      <div
        className="rounded-xl px-3 py-1.5 border border-white/[0.06] space-y-1"
        style={{ background: 'rgba(255, 255, 255, 0.025)' }}
      >
        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
          Transaction Fee:
        </div>
        {isMasked ? (
          <span className="font-mono text-xs font-semibold text-white">{maskSymbol}</span>
        ) : isFeeLoading ? (
          <span className="text-[11px] text-slate-400 animate-pulse">Loading...</span>
        ) : resolvedFee ? (
          <div className="flex items-baseline gap-1.5 text-xs font-[var(--fonts--space-grotesk)] tabular-nums">
            <span className="text-white font-semibold">
              {formatAmountExact(resolvedFee.feeAmount)} {resolvedFee.feeSymbol}
            </span>
            {feeUsdLabel && (
              <span className="text-[10px] font-normal text-slate-400">
                ({feeUsdLabel})
              </span>
            )}
          </div>
        ) : (
          <span className="text-xs font-mono text-slate-500">N/A</span>
        )}
      </div>
    </div>
  )

  return createPortal(content, document.body)
}

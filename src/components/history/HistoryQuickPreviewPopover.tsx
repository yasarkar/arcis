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
import { PRIVACY_LOCK_LABEL } from '../../types/privacy'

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
      background: 'var(--v2-mainnet-soft)',
      borderColor: 'rgba(8, 115, 81, 0.24)',
      color: 'var(--v2-mainnet-text)',
    },
  },
  pending: {
    label: 'Pending',
    icon: Clock,
    style: {
      background: 'var(--v2-testnet-soft)',
      borderColor: 'rgba(163, 81, 10, 0.26)',
      color: 'var(--v2-testnet)',
    },
  },
  failed: {
    label: 'Failed',
    icon: AlertCircle,
    style: {
      background: 'var(--v2-danger-soft)',
      borderColor: 'rgba(200, 30, 30, 0.24)',
      color: 'var(--v2-danger)',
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
        ? '· Delivered (Dual-hash)'
        : '· Finalized'
      : effectiveStatus === 'pending'
      ? '· Awaiting confirmation'
      : '· Reverted'

  const renderUsdChip = () =>
    usdText ? (
      <span className="px-1.5 py-0.5 rounded-md bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] text-[10px] font-medium text-[var(--v2-ink-muted)] v2-tabular">
        {usdText}
      </span>
    ) : null

  const renderContractLink = (
    label: string,
    address?: string,
    targetChain = item.sourceChain || defaultChain,
    className = 'text-[var(--v2-accent)] font-medium font-sans',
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
          className={`inline-flex items-center px-1.5 py-0.5 rounded-md transition-[background-color,border-color,color,box-shadow] duration-150 ${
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
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md transition-[background-color,border-color,color,box-shadow] duration-150 cursor-pointer v2-focus-ring ${
          isMatch
            ? RECIPIENT_MATCH_HIGHLIGHT_CLASS
            : `hover:text-[var(--v2-accent-hover)] hover:underline underline-offset-2 border border-transparent ${className}`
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
      data-arcis-surface="light"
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
        fontFamily: 'var(--v2-font-sans)',
      }}
      className="rounded-2xl px-4 py-3 bg-[var(--v2-surface-solid)] border border-[var(--v2-border-strong)] shadow-[0_24px_56px_-14px_rgba(11,26,51,0.22)] text-left space-y-2 select-text"
    >
      {/* Top Bar: Additional info + Operation Badge + Open Full Receipt */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--v2-border)]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-[var(--v2-ink)] shrink-0">Additional info</span>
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
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold text-[var(--v2-accent-hover)] hover:text-white bg-[var(--v2-accent-soft)] hover:bg-[var(--v2-accent)] border border-[var(--v2-accent)]/25 transition-[background-color,color,border-color] duration-150 cursor-pointer v2-focus-ring"
          >
            <span>Open Full Receipt</span>
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick preview"
            className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer v2-focus-ring"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Status + Finalization */}
      <div className="rounded-xl px-3 py-2 bg-[var(--v2-surface-subtle)]/65 border border-[var(--v2-border)] space-y-1">
        <div className="text-[11px] font-medium text-[var(--v2-ink-muted)]">
          Status
        </div>
        <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold shrink-0"
            style={statusInfo.style}
          >
            <StatusIcon className="w-3 h-3" aria-hidden="true" />
            <span>{statusInfo.label}</span>
          </span>
          <span className="text-[11px] text-[var(--v2-ink-muted)] truncate">{statusDetailText}</span>
        </div>
      </div>

      {/* Transaction Actions */}
      <div className="rounded-xl px-3 py-2 bg-[var(--v2-surface-subtle)]/65 border border-[var(--v2-border)] space-y-1">
        <div className="text-[11px] font-medium text-[var(--v2-ink-muted)]">
          Transaction actions
        </div>

        {isMasked ? (
          <div className="flex items-center justify-between text-xs">
            <span className="text-[var(--v2-ink-muted)]">{PRIVACY_LOCK_LABEL}</span>
            <span className="font-mono font-semibold text-[var(--v2-ink)]">{maskSymbol}</span>
          </div>
        ) : item.type === 'swap' && item.amountIn && item.amountOut ? (
          <div className="text-xs text-[var(--v2-ink)] leading-relaxed flex flex-wrap items-center gap-1.5 v2-tabular">
            <span className="text-[var(--v2-ink-muted)]">Swap</span>
            <strong className="text-[var(--v2-ink)] font-semibold">{formatSubscriptAmount(item.amountIn)}</strong>
            {renderUsdChip()}
            <RenderTokenIcon symbol={item.tokenIn} />
            <span className="text-[var(--v2-ink-muted)]">for</span>
            <strong className="text-[var(--v2-ink)] font-semibold">{formatSubscriptAmount(item.amountOut)}</strong>
            <RenderTokenIcon symbol={item.tokenOut} />
            {item.recipient && (
              <>
                <span className="text-[var(--v2-ink-muted)]">to</span>
                {renderContractLink(
                  formatAddress(item.recipient),
                  item.recipient,
                  item.sourceChain || defaultChain,
                  'font-mono text-[var(--v2-accent)]',
                )}
              </>
            )}
          </div>
        ) : item.type === 'ai_service' ? (
          <>
            <div className="text-xs text-[var(--v2-ink)] leading-relaxed flex flex-wrap items-center gap-1.5 v2-tabular">
              <span className="text-[var(--v2-ink-muted)]">
                {isProviderClaimEntry(item) ? 'Claim' : 'Pay'}
              </span>
              <strong className="text-[var(--v2-ink)] font-semibold">{formatSubscriptAmount(item.amount)}</strong>
              {renderUsdChip()}
              <RenderTokenIcon symbol={item.tokenSymbol || 'USDC'} />
              <span className="text-[var(--v2-ink-muted)]">for</span>
              {renderContractLink(
                item.serviceName || 'x402 AI Service',
                item.providerAddress || item.recipient,
                item.sourceChain || defaultChain,
                'text-[var(--v2-accent)] font-medium font-sans',
                item.serviceName ? `service:${item.serviceName.toLowerCase()}` : undefined,
              )}
            </div>
            {typeof item.latencyMs === 'number' && item.latencyMs > 0 && (
              <div className="inline-flex items-center gap-1 text-[10px] font-mono v2-tabular text-[var(--v2-ink-muted)]">
                <Zap className="w-3 h-3 text-[var(--v2-accent)]" aria-hidden="true" />
                <span>Latency: {item.latencyMs} ms</span>
              </div>
            )}
          </>
        ) : item.type === 'bridge' ? (
          <div className="text-xs text-[var(--v2-ink)] leading-relaxed flex flex-wrap items-center gap-1.5 v2-tabular">
            <span className="text-[var(--v2-ink-muted)]">Bridge</span>
            <strong className="text-[var(--v2-ink)] font-semibold">{formatSubscriptAmount(item.amount)}</strong>
            {renderUsdChip()}
            <RenderTokenIcon symbol={item.tokenSymbol} />
            <span className="text-[var(--v2-ink-muted)]">via</span>
            <span className="text-[var(--v2-accent-hover)] font-medium">Circle CCTP</span>
            {item.recipient && (
              <>
                <span className="text-[var(--v2-ink-muted)]">to</span>
                {renderContractLink(
                  formatAddress(item.recipient),
                  item.recipient,
                  item.destChain || item.sourceChain || defaultChain,
                  'font-mono text-[var(--v2-accent)]',
                )}
              </>
            )}
          </div>
        ) : mainnetAction ? (
          <div className="text-xs text-[var(--v2-ink)] leading-relaxed flex flex-wrap items-center gap-1.5 v2-tabular">
            <span className="text-[var(--v2-ink-muted)]">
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
            {item.poolAction?.action === 'claim_rewards' ? item.claimedRewards?.map(reward => (
              <span key={reward.symbol} className="font-semibold text-[var(--v2-ink)]">+{reward.amount} {reward.symbol}</span>
            )) : <>
              <strong className="text-[var(--v2-ink)] font-semibold" title={formatAmountExact(item.amount)}>
                {item.poolAction && (item.poolAction.direction === 'out' || mainnetAction === 'close_loan' ? '−' : '+')}
                {formatSubscriptAmount(item.amount)}
              </strong>
              {renderUsdChip()}
              <RenderTokenIcon symbol={item.tokenSymbol || 'USDC'} />
            </>}
            {item.poolAction && <span className="text-[var(--v2-ink-muted)]">{item.poolAction.protocol}</span>}
            {item.poolName && (
              <>
                <span className="text-[var(--v2-ink-muted)]">on</span>
                {renderContractLink(
                  item.poolName,
                  item.recipient,
                  item.sourceChain || defaultChain,
                  'text-[var(--v2-accent)] font-medium font-sans',
                  `pool:${item.poolName.toLowerCase()}`,
                )}
              </>
            )}
          </div>
        ) : item.type === 'deposit' ? (
          <div className="text-xs text-[var(--v2-ink)] leading-relaxed flex flex-wrap items-center gap-1.5 v2-tabular">
            <span className="text-[var(--v2-ink-muted)]">Deposit</span>
            <strong className="text-[var(--v2-ink)] font-semibold">{formatSubscriptAmount(item.amount)}</strong>
            {renderUsdChip()}
            <RenderTokenIcon symbol={item.tokenSymbol} />
            <span className="text-[var(--v2-ink-muted)]">to</span>
            {renderContractLink('Circle Gateway', item.recipient)}
          </div>
        ) : item.type === 'harvest' && item.claimedRewards?.length ? (
          <div className="text-xs text-[var(--v2-ink)] leading-relaxed flex flex-wrap items-center gap-1.5 v2-tabular">
            <span className="text-[var(--v2-ink-muted)]">Claimed</span>
            {item.claimedRewards.map((r, idx) => (
              <Fragment key={`${r.symbol}-${idx}`}>
                {idx > 0 && <span className="text-[var(--v2-ink-muted)]">,</span>}
                <strong className="text-[var(--v2-ink)] font-semibold" title={formatAmountExact(r.amount)}>
                  {formatSubscriptAmount(r.amount)}
                </strong>
                <RenderTokenIcon symbol={r.symbol} />
              </Fragment>
            ))}
          </div>
        ) : item.type === 'add_liquidity' || item.type === 'remove_liquidity' || item.type === 'harvest' ? (
          <div className="text-xs text-[var(--v2-ink)] leading-relaxed flex flex-wrap items-center gap-1.5 v2-tabular">
            <span className="text-[var(--v2-ink-muted)]">
              {item.type === 'add_liquidity' ? 'Add' : item.type === 'remove_liquidity' ? 'Remove' : 'Harvest'}
            </span>
            <strong className="text-[var(--v2-ink)] font-semibold">{formatSubscriptAmount(item.amount)}</strong>
            <RenderTokenIcon symbol={item.tokenSymbol || 'USDC'} />
            {item.type === 'add_liquidity' && item.amountB && item.tokenB && (
              <>
                <span className="text-[var(--v2-ink-muted)]">+</span>
                <strong className="text-[var(--v2-ink)] font-semibold">{formatSubscriptAmount(item.amountB)}</strong>
                <RenderTokenIcon symbol={item.tokenB} />
              </>
            )}
            {renderUsdChip()}
            <span className="text-[var(--v2-ink-muted)]">on</span>
            {renderContractLink(
              item.poolName || 'Arcis Pools',
              item.recipient,
              item.sourceChain || defaultChain,
              'text-[var(--v2-accent)] font-medium font-sans',
              item.poolName ? `pool:${item.poolName.toLowerCase()}` : undefined,
            )}
          </div>
        ) : (
          <div className="text-xs text-[var(--v2-ink)] leading-relaxed flex flex-wrap items-center gap-1.5 v2-tabular">
            <span className="text-[var(--v2-ink-muted)]">Transfer</span>
            <strong className="text-[var(--v2-ink)] font-semibold">{formatSubscriptAmount(item.amount)}</strong>
            {renderUsdChip()}
            <RenderTokenIcon symbol={item.tokenSymbol} />
            {item.recipient && (
              <>
                <span className="text-[var(--v2-ink-muted)]">to</span>
                {renderContractLink(
                  formatAddress(item.recipient),
                  item.recipient,
                  item.destChain || item.sourceChain || defaultChain,
                  'font-mono text-[var(--v2-accent)]',
                )}
              </>
            )}
          </div>
        )}

        {!isMasked && item.type === 'bridge' && item.destTxHash && (
          <div className="flex items-center justify-between text-[10px] pt-1.5 mt-1 border-t border-[var(--v2-border)] text-[var(--v2-ink-muted)]">
            <span>Dest mint hash</span>
            <a
              href={getExplorerLink(item.destTxHash, item.destChain || chainKey, item.networkMode)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono v2-tabular text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] hover:underline inline-flex items-center gap-1 rounded-sm v2-focus-ring"
            >
              <span>{formatAddress(item.destTxHash)}</span>
            </a>
          </div>
        )}
      </div>

      {/* Transaction Fee */}
      <div className="rounded-xl px-3 py-2 bg-[var(--v2-surface-subtle)]/65 border border-[var(--v2-border)] space-y-1">
        <div className="text-[11px] font-medium text-[var(--v2-ink-muted)]">
          Transaction fee
        </div>
        {isMasked ? (
          <span className="font-mono text-xs font-semibold text-[var(--v2-ink)]">{maskSymbol}</span>
        ) : isFeeLoading ? (
          <span className="text-[11px] text-[var(--v2-ink-muted)] animate-pulse">Loading...</span>
        ) : resolvedFee ? (
          <div className="flex items-baseline gap-1.5 text-xs v2-tabular">
            <span className="text-[var(--v2-ink)] font-semibold">
              {formatAmountExact(resolvedFee.feeAmount)} {resolvedFee.feeSymbol}
            </span>
            {feeUsdLabel && (
              <span className="text-[10px] font-normal text-[var(--v2-ink-muted)]">
                ({feeUsdLabel})
              </span>
            )}
          </div>
        ) : (
          <span className="text-xs font-mono text-[var(--v2-ink-muted)]">N/A</span>
        )}
      </div>
    </div>
  )

  return createPortal(content, document.body)
}

// src/components/marketplace/MarketplaceVisualPrimitives.tsx
// Reusable USDC Liquid Meridian visual primitives for AI Services:
// IBM Plex section headers, semantic status pills, coin/pair/route icons, and chain badges.

import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowRight,
  Loader2,
} from 'lucide-react'
import { getChainDisplayName } from '../../config/chainMeta'
import { ChainIcon } from '../common/ChainIcon'
import { PortfolioAssetIcon } from '../portfolio/PortfolioAssetIcon'
import {
  getStatusToneStyle,
  parseRouteTokenSequence,
  type MarketplaceStatusTone,
} from './marketplaceDesign'

export function StatusBadge({
  tone,
  label,
  size = 'sm',
  showIcon = true,
  className = '',
}: {
  tone: MarketplaceStatusTone
  label: string
  size?: 'xs' | 'sm'
  showIcon?: boolean
  className?: string
}) {
  const style = getStatusToneStyle(tone)
  const paddingClass = size === 'xs' ? 'px-2 py-0.5 text-[9px] gap-1.5' : 'px-2.5 py-1 text-[10px] gap-1.5'
  const dotSize = size === 'xs' ? 'w-1.5 h-1.5' : 'w-[7px] h-[7px]'

  return (
    <span
      className={`inline-flex items-center rounded-full border font-semibold uppercase tracking-[0.06em] shrink-0 select-none ${paddingClass} ${className}`}
      style={{
        fontFamily: 'var(--v2-font-mono)',
        color: style.fg,
        backgroundColor: style.pillBg,
        borderColor: style.pillBorder,
      }}
    >
      {showIcon && (
        tone === 'pending' ? (
          <Loader2
            className={`${size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0 animate-spin`}
            style={{ color: style.accent }}
          />
        ) : (
          <span
            className={`${dotSize} rounded-full shrink-0`}
            style={{ backgroundColor: style.dot }}
            aria-hidden="true"
          />
        )
      )}
      <span>{label}</span>
    </span>
  )
}

export function SectionHeader({
  title,
  eyebrow,
  count,
  icon: Icon,
  tone = 'info',
  rightSlot,
  compact = false,
}: {
  title: string
  eyebrow?: string
  count?: number
  icon?: React.ComponentType<{ className?: string; style?: React.CSSProperties }>
  tone?: MarketplaceStatusTone
  rightSlot?: React.ReactNode
  compact?: boolean
}) {
  const style = getStatusToneStyle(tone)
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 border-b ${
        compact ? 'px-4 py-3' : 'px-5 py-3.5'
      }`}
      style={{
        borderColor: 'var(--v2-border)',
        background: 'linear-gradient(90deg, rgba(247, 251, 255, 0.72) 0%, rgba(232, 241, 253, 0.42) 100%)',
      }}
    >
      <div className="flex items-center gap-3 min-w-0">
        {Icon && (
          <div
            className="w-8 h-8 rounded-xl border flex items-center justify-center shrink-0"
            style={{
              backgroundColor: 'var(--v2-accent-soft)',
              borderColor: 'var(--v2-border)',
              color: style.accent,
            }}
          >
            <Icon className="w-4 h-4" />
          </div>
        )}
        <div className="min-w-0">
          {eyebrow && (
            <span
              className="block text-[10px] font-medium uppercase tracking-[0.12em] leading-none mb-1"
              style={{
                fontFamily: 'var(--v2-font-mono)',
                color: 'var(--v2-accent-hover)',
              }}
            >
              {eyebrow}
            </span>
          )}
          <div className="flex items-center gap-2 min-w-0">
            <h4
              className={`${compact ? 'text-sm sm:text-base' : 'text-base sm:text-lg'} font-semibold text-[var(--v2-ink)] tracking-tight truncate`}
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              {title}
            </h4>
            {typeof count === 'number' && (
              <span
                className="px-2 py-0.5 rounded-full text-[10px] font-medium v2-tabular border"
                style={{
                  fontFamily: 'var(--v2-font-mono)',
                  color: 'var(--v2-accent-hover)',
                  backgroundColor: 'var(--v2-accent-soft)',
                  borderColor: 'var(--v2-border)',
                }}
              >
                {count}
              </span>
            )}
          </div>
        </div>
      </div>
      {rightSlot && <div className="flex items-center gap-2 flex-wrap shrink-0">{rightSlot}</div>}
    </div>
  )
}

export function TokenIconBadge({
  symbol,
  size = 18,
  className = '',
}: {
  symbol: string
  size?: number
  className?: string
}) {
  const clean = symbol.trim()
  const boxSize = size + 6
  return (
    <span
      className={`inline-flex items-center justify-center rounded-full shrink-0 border border-[var(--v2-border)] overflow-hidden ${className}`}
      style={{
        width: boxSize,
        height: boxSize,
        backgroundColor: 'var(--v2-surface-solid)',
      }}
      title={clean}
    >
      <PortfolioAssetIcon
        symbol={clean}
        size={size}
        className="w-full h-full object-contain p-[2px]"
      />
    </span>
  )
}

export function TokenPairIcons({
  symbols,
  size = 18,
}: {
  symbols: string[]
  size?: number
}) {
  if (symbols.length === 0) return null
  return (
    <span className="inline-flex items-center -space-x-1.5 shrink-0">
      {symbols.slice(0, 4).map((sym, idx) => (
        <TokenIconBadge
          key={`${sym}-${idx}`}
          symbol={sym}
          size={size}
          className="ring-2 ring-[var(--v2-surface-solid)]"
        />
      ))}
    </span>
  )
}

export function InlineTokenChip({
  symbol,
  label,
  size = 14,
  className = '',
}: {
  symbol: string
  label?: string
  size?: number
  className?: string
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border border-[var(--v2-border)] text-[11px] font-semibold text-[var(--v2-ink)] ${className}`}
      style={{
        backgroundColor: 'var(--v2-surface-solid)',
        fontFamily: 'var(--v2-font-mono)',
      }}
    >
      <PortfolioAssetIcon symbol={symbol} size={size} className="w-3.5 h-3.5 object-contain shrink-0" />
      <span>{label ?? symbol}</span>
    </span>
  )
}

export function RouteTokenFlow({
  path,
  symbols,
  size = 16,
}: {
  path?: string
  symbols?: string[]
  size?: number
}) {
  const list = symbols && symbols.length > 0 ? symbols : parseRouteTokenSequence(path)
  if (list.length === 0) {
    return path ? <span className="text-xs font-semibold text-[var(--v2-ink)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>{path}</span> : null
  }
  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap">
      {list.map((sym, idx) => (
        <span key={`${sym}-${idx}`} className="inline-flex items-center gap-1.5">
          {idx > 0 && (
            <ArrowRight
              className="w-3 h-3 shrink-0"
              style={{ color: 'var(--v2-accent-mid)' }}
            />
          )}
          <span
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border border-[var(--v2-border)]"
            style={{ backgroundColor: 'var(--v2-surface-solid)' }}
          >
            <PortfolioAssetIcon symbol={sym} size={size} className="w-4 h-4 object-contain shrink-0" />
            <span
              className="text-xs font-semibold text-[var(--v2-ink)] tracking-tight"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              {sym}
            </span>
          </span>
        </span>
      ))}
    </span>
  )
}

export function ChainPill({
  chainKey,
  label,
  size = 16,
  className = '',
}: {
  chainKey: string
  label?: string
  size?: number
  className?: string
}) {
  const display = label ?? (getChainDisplayName(chainKey) || chainKey.replace(/_/g, ' '))
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--v2-border)] text-[11px] font-semibold text-[var(--v2-ink)] ${className}`}
      style={{ backgroundColor: 'var(--v2-surface-solid)' }}
      title={display}
    >
      <span className="w-4 h-4 rounded-full overflow-hidden inline-flex items-center justify-center shrink-0">
        <ChainIcon chainKeyOrIconId={chainKey} size={size} />
      </span>
      <span className="truncate">{display}</span>
    </span>
  )
}

const STAR_PATH_D =
  'M12 2.25l2.89 5.86 6.47.94-4.68 4.56 1.1 6.44L12 17.01l-5.78 3.04 1.1-6.44-4.68-4.56 6.47-.94L12 2.25z'

const RATING_TOOLTIP_WIDTH_PX = 280
const RATING_TOOLTIP_VIEWPORT_PAD_PX = 12
const RATING_TOOLTIP_FLIP_THRESHOLD_PX = 136

export interface ParsedRatingTooltip {
  deductions: string[]
  body: string
}

/**
 * Splits rating tooltip strings produced by TradeExecutionTicketReport / SpreadScannerTicketReport
 * (e.g. `"3.5/5 (AMM impact -1.0★, Depth -0.5★): Reason..."` or `"5.0/5 — Reason..."`)
 * into structured deduction chips and clean body copy for the Meridian popover.
 */
export function parseRatingTooltip(raw: string): ParsedRatingTooltip {
  const trimmed = raw.trim()
  if (!trimmed) return { deductions: [], body: '' }

  // Strip optional leading "X.X/5" score prefix (rendered as a dedicated pill in the header)
  const withoutScore = trimmed.replace(/^\d+(?:\.\d+)?\/\d+\s*/, '')

  // Match optional "(deduction1, deduction2)" (allowing nested parens like "Pool depth (-0.5)") followed by ":" or "—"
  const breakdownMatch = /^\((.+)\)\s*(?::|—|-)\s*(.*)$/.exec(withoutScore)
  if (breakdownMatch) {
    const deductions = breakdownMatch[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    return { deductions, body: breakdownMatch[2].trim() || trimmed }
  }

  // Strip leading "—" / ":" / "-" separator after the score prefix
  const body = withoutScore.replace(/^(?:—|:|-)\s*/, '').trim()
  return { deductions: [], body: body || trimmed }
}

interface FloatingTooltipCoords {
  top: number
  left: number
  arrowLeft: number
  placement: 'top' | 'bottom'
}

/**
 * Overlapping 5-star execution quality indicator styled in the Meridian cobalt
 * gradient (`linear-gradient(135deg, #0B53BF 0%, #2775CA 100%)`), inspired by Google Reviews.
 * Supports full and half-star fills with white halo separation for crisp overlap,
 * and renders a Meridian frosted popover via portal (never native OS `title` chrome).
 */
export function ExecutionStarRating({
  rating,
  maxRating = 5,
  size = 18,
  showScore = true,
  scoreTitle = 'Suitability Score',
  tooltip,
  ariaLabel,
  className = '',
}: {
  rating: number
  maxRating?: number
  size?: number
  showScore?: boolean
  scoreTitle?: string
  tooltip?: string
  ariaLabel?: string
  className?: string
}) {
  const uid = useId().replace(/:/g, '')
  const gradId = `arc-star-grad-${uid}`
  const tooltipId = `arc-star-tip-${uid}`
  const triggerRef = useRef<HTMLSpanElement | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [coords, setCoords] = useState<FloatingTooltipCoords | null>(null)

  const clamped = Number.isFinite(rating) ? Math.min(maxRating, Math.max(0, rating)) : 0
  const formattedScore = clamped.toFixed(1)
  const overlapPx = Math.max(2, Math.round(size * 0.22))
  const hasTooltip = Boolean(tooltip && tooltip.trim())
  const parsedTooltip = hasTooltip ? parseRatingTooltip(tooltip!) : null

  const updateCoords = useCallback(() => {
    const el = triggerRef.current
    if (!el || typeof window === 'undefined') return
    const rect = el.getBoundingClientRect()
    // Account for `body { zoom: 0.90 }` in DESIGN.md §1.5 so fixed portal coords align 1:1 visually
    const rawZoom = typeof document !== 'undefined' ? window.getComputedStyle(document.body).zoom : '1'
    const bodyZoom = rawZoom && rawZoom !== 'normal' ? parseFloat(rawZoom) || 1 : 1

    const viewportW = window.innerWidth / bodyZoom
    const triggerCenterX = (rect.left + rect.width / 2) / bodyZoom
    const triggerTop = rect.top / bodyZoom
    const triggerBottom = rect.bottom / bodyZoom

    const width = Math.min(RATING_TOOLTIP_WIDTH_PX, Math.max(180, viewportW - RATING_TOOLTIP_VIEWPORT_PAD_PX * 2))
    const halfW = width / 2
    const clampedCenterX = Math.min(
      viewportW - RATING_TOOLTIP_VIEWPORT_PAD_PX - halfW,
      Math.max(RATING_TOOLTIP_VIEWPORT_PAD_PX + halfW, triggerCenterX)
    )
    const boxLeft = clampedCenterX - halfW
    const arrowLeft = Math.min(width - 16, Math.max(16, triggerCenterX - boxLeft))
    const placement: 'top' | 'bottom' =
      triggerTop < RATING_TOOLTIP_FLIP_THRESHOLD_PX ? 'bottom' : 'top'

    setCoords({
      top: placement === 'top' ? triggerTop - 10 : triggerBottom + 10,
      left: boxLeft,
      arrowLeft,
      placement,
    })
  }, [])

  const openTooltip = useCallback(() => {
    if (!hasTooltip) return
    updateCoords()
    setIsOpen(true)
  }, [hasTooltip, updateCoords])

  const closeTooltip = useCallback(() => {
    setIsOpen(false)
  }, [])

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return
    const handleDismiss = () => setIsOpen(false)
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false)
    }
    window.addEventListener('scroll', handleDismiss, true)
    window.addEventListener('resize', handleDismiss)
    window.addEventListener('keydown', handleKey)
    return () => {
      window.removeEventListener('scroll', handleDismiss, true)
      window.removeEventListener('resize', handleDismiss)
      window.removeEventListener('keydown', handleKey)
    }
  }, [isOpen])

  const scoreAccentColor =
    clamped >= 4
      ? 'var(--v2-accent, #0B53BF)'
      : clamped >= 2.5
        ? 'var(--v2-accent-hover, #084196)'
        : clamped >= 1.5
          ? 'var(--v2-testnet, #A3510A)'
          : 'var(--v2-danger, #C81E1E)'

  return (
    <>
      <span
        ref={triggerRef}
        role="img"
        aria-label={ariaLabel ?? `Execution rating: ${formattedScore} out of ${maxRating} stars`}
        aria-describedby={hasTooltip ? tooltipId : undefined}
        tabIndex={hasTooltip ? 0 : undefined}
        onMouseEnter={openTooltip}
        onMouseLeave={closeTooltip}
        onFocus={openTooltip}
        onBlur={closeTooltip}
        className={`inline-flex items-center gap-2 shrink-0 select-none ${
          hasTooltip
            ? 'cursor-help v2-focus-ring rounded-md px-1 -mx-1 py-0.5 -my-0.5 transition-colors hover:bg-[var(--v2-accent-soft)]'
            : ''
        } ${className}`}
      >
        {hasTooltip && !isOpen && (
          <span id={tooltipId} className="sr-only">
            {tooltip}
          </span>
        )}
      <span className="inline-flex items-center" aria-hidden="true">
        {Array.from({ length: maxRating }, (_, idx) => {
          const fillFraction = Math.max(0, Math.min(1, clamped - idx))
          const starGradId = `${gradId}-${idx}`
          const clipId = `arc-star-clip-${uid}-${idx}`
          const isFilled = fillFraction > 0
          return (
            <svg
              key={idx}
              width={size}
              height={size}
              viewBox="0 0 24 24"
              className="shrink-0 overflow-visible transition-transform duration-200"
              style={{
                marginLeft: idx === 0 ? 0 : `-${overlapPx}px`,
                zIndex: maxRating - idx,
                filter: isFilled ? 'drop-shadow(0 1px 4px rgba(11, 83, 191, 0.24))' : undefined,
              }}
            >
              <defs>
                {isFilled && (
                  <linearGradient id={starGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#0B53BF" />
                    <stop offset="100%" stopColor="#2775CA" />
                  </linearGradient>
                )}
                {fillFraction > 0 && fillFraction < 1 && (
                  <clipPath id={clipId}>
                    <rect x="0" y="0" width={24 * fillFraction} height="24" />
                  </clipPath>
                )}
              </defs>

              <path
                d={STAR_PATH_D}
                fill="rgba(11, 83, 191, 0.10)"
                stroke="#FFFFFF"
                strokeWidth="2.4"
                strokeLinejoin="round"
                strokeLinecap="round"
                paintOrder="stroke fill"
              />
              <path
                d={STAR_PATH_D}
                fill="none"
                stroke="rgba(11, 83, 191, 0.28)"
                strokeWidth="0.9"
                strokeLinejoin="round"
              />

              {isFilled && (
                <path
                  d={STAR_PATH_D}
                  fill={`url(#${starGradId})`}
                  clipPath={fillFraction < 1 ? `url(#${clipId})` : undefined}
                  stroke="#FFFFFF"
                  strokeWidth="1.25"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  paintOrder="stroke fill"
                />
              )}
            </svg>
          )
        })}
      </span>

      {showScore && (
        <span
          className="text-xs font-semibold v2-tabular leading-none tracking-tight text-[var(--v2-ink)]"
          style={{ fontFamily: 'var(--v2-font-sans)' }}
        >
          {formattedScore}
          <span className="text-[10px] font-medium ml-0.5 text-[var(--v2-ink-muted)]">
            /{maxRating}
          </span>
        </span>
      )}
    </span>

      {isOpen && hasTooltip && parsedTooltip && coords && typeof document !== 'undefined'
        ? createPortal(
            <div
              id={tooltipId}
              role="tooltip"
              data-arcis-surface="light"
              className="fixed z-[9999999] pointer-events-none select-none animate-fade-in"
              style={{
                top: `${coords.top}px`,
                left: `${coords.left}px`,
                width: `${RATING_TOOLTIP_WIDTH_PX}px`,
                maxWidth: 'calc(100vw - 24px)',
                transform: coords.placement === 'top' ? 'translateY(-100%)' : 'translateY(0)',
                willChange: 'transform, opacity',
              }}
            >
              <div
                className="relative rounded-xl overflow-hidden text-left bg-[var(--v2-surface-solid)] border border-[var(--v2-border)]"
                style={{
                  boxShadow:
                    '0 18px 42px -12px rgba(11, 26, 51, 0.22), 0 0 0 1px rgba(11, 83, 191, 0.06)',
                }}
              >
                <div
                  className="h-px w-full"
                  style={{
                    background:
                      'linear-gradient(90deg, transparent 0%, rgba(11, 83, 191, 0.42) 50%, transparent 100%)',
                  }}
                />

                <div className="px-3.5 py-2.5 space-y-2">
                  <div
                    className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--v2-border)]"
                  >
                    <span
                      className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--v2-ink-muted)]"
                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                    >
                      {parsedTooltip.deductions.length > 0 ? 'Rating Breakdown' : scoreTitle}
                    </span>

                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--v2-border)] bg-[var(--v2-accent-soft)] text-[11px] font-semibold v2-tabular leading-none"
                      style={{
                        fontFamily: 'var(--v2-font-sans)',
                        color: scoreAccentColor,
                      }}
                    >
                      <span>{formattedScore}</span>
                      <span className="text-[10px] font-medium text-[var(--v2-ink-muted)]">
                        /{maxRating}
                      </span>
                    </span>
                  </div>

                  {parsedTooltip.deductions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {parsedTooltip.deductions.map((item, idx) => (
                        <span
                          key={`${item}-${idx}`}
                          className="inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] v2-tabular"
                          style={{
                            fontFamily: 'var(--v2-font-mono)',
                            backgroundColor: 'var(--v2-testnet-soft)',
                            borderColor: 'rgba(163, 81, 10, 0.24)',
                            color: 'var(--v2-testnet)',
                          }}
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  )}

                  <p
                    className="text-[11.5px] leading-[1.5] whitespace-normal text-[var(--v2-ink)]"
                    style={{ fontFamily: 'var(--v2-font-sans)' }}
                  >
                    {parsedTooltip.body}
                  </p>
                </div>
              </div>

              <span
                aria-hidden="true"
                className="absolute w-2.5 h-2.5 rotate-45 bg-[var(--v2-surface-solid)]"
                style={{
                  left: `${coords.arrowLeft - 5}px`,
                  ...(coords.placement === 'top'
                    ? {
                        bottom: '-5px',
                        borderRight: '1px solid rgba(11, 83, 191, 0.13)',
                        borderBottom: '1px solid rgba(11, 83, 191, 0.13)',
                      }
                    : {
                        top: '-5px',
                        borderLeft: '1px solid rgba(11, 83, 191, 0.13)',
                        borderTop: '1px solid rgba(11, 83, 191, 0.13)',
                      }),
                }}
              />
            </div>,
            document.body
          )
        : null}
    </>
  )
}

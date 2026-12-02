// src/components/marketplace/MarketplaceVisualPrimitives.tsx
// Reusable DESIGN.md visual primitives for AI Services:
// prominent Outfit section headers, semantic status pills, coin/pair/route icons, and chain badges.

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
      className={`inline-flex items-center rounded-full border font-mono font-semibold uppercase tracking-[0.08em] shrink-0 select-none ${paddingClass} ${className}`}
      style={{
        fontFamily: 'var(--fonts--space-mono)',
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
        borderColor: 'rgba(152, 150, 255, 0.12)',
        background: 'linear-gradient(90deg, rgba(22, 25, 38, 0.65) 0%, rgba(15, 17, 26, 0.4) 100%)',
      }}
    >
      <div className="flex items-center gap-3 min-w-0">
        {Icon && (
          <div
            className="w-8 h-8 rounded-xl border flex items-center justify-center shrink-0"
            style={{
              backgroundColor: 'rgba(22, 25, 38, 0.9)',
              borderColor: 'rgba(152, 150, 255, 0.18)',
              color: style.accent,
            }}
          >
            <Icon className="w-4 h-4" />
          </div>
        )}
        <div className="min-w-0">
          {eyebrow && (
            <span
              className="block text-[9.5px] font-mono uppercase tracking-[1.8px] leading-none mb-1"
              style={{
                fontFamily: 'var(--fonts--space-mono)',
                color: 'var(--purple-1, #9896ff)',
              }}
            >
              {eyebrow}
            </span>
          )}
          <div className="flex items-center gap-2 min-w-0">
            <h4
              className={`${compact ? 'text-sm sm:text-base' : 'text-base sm:text-lg'} font-semibold text-white tracking-tight truncate`}
              style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
            >
              {title}
            </h4>
            {typeof count === 'number' && (
              <span
                className="px-2 py-0.5 rounded-full text-[10px] font-mono font-medium tabular-nums border"
                style={{
                  fontFamily: 'var(--fonts--space-mono)',
                  color: 'var(--secondary-colors--sky-sync, #acc6e9)',
                  backgroundColor: 'rgba(22, 25, 38, 0.9)',
                  borderColor: 'rgba(152, 150, 255, 0.18)',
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
      className={`inline-flex items-center justify-center rounded-full shrink-0 border border-white/10 overflow-hidden ${className}`}
      style={{
        width: boxSize,
        height: boxSize,
        backgroundColor: 'rgba(11, 13, 24, 0.92)',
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
          className="ring-2 ring-[#0c0f1c]"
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
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border border-white/10 text-[11px] font-mono font-semibold text-white/90 ${className}`}
      style={{
        backgroundColor: 'rgba(11, 13, 24, 0.85)',
        fontFamily: 'var(--fonts--space-mono)',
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
    return path ? <span className="text-xs font-semibold text-white font-mono">{path}</span> : null
  }
  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap">
      {list.map((sym, idx) => (
        <span key={`${sym}-${idx}`} className="inline-flex items-center gap-1.5">
          {idx > 0 && (
            <ArrowRight
              className="w-3 h-3 shrink-0"
              style={{ color: 'var(--secondary-colors--sky-sync)' }}
            />
          )}
          <span
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border border-white/[0.08]"
            style={{ backgroundColor: 'rgba(11, 13, 24, 0.85)' }}
          >
            <PortfolioAssetIcon symbol={sym} size={size} className="w-4 h-4 object-contain shrink-0" />
            <span
              className="text-xs font-bold text-white tracking-tight"
              style={{ fontFamily: 'var(--fonts--space-mono)' }}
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
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-white/10 text-[11px] font-semibold text-white/90 ${className}`}
      style={{ backgroundColor: 'rgba(11, 13, 24, 0.85)' }}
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
 * into structured deduction chips and clean body copy for the Obsidian glass popover.
 */
export function parseRatingTooltip(raw: string): ParsedRatingTooltip {
  const trimmed = raw.trim()
  if (!trimmed) return { deductions: [], body: '' }

  // Strip optional leading "X.X/5" score prefix (rendered as a dedicated Space Grotesk pill in the header)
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
 * Overlapping 5-star execution quality indicator styled in the signature Arcis violet
 * gradient (`linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)`), inspired by Google Reviews.
 * Supports full and half-star fills with dark obsidian edge separation for crisp overlap,
 * and renders a DESIGN.md Obsidian glass popover via portal (never native OS `title` chrome).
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
      ? 'var(--purple-1, #9896ff)'
      : clamped >= 2.5
        ? 'var(--secondary-colors--sky-sync, #acc6e9)'
        : clamped >= 1.5
          ? '#c9b896'
          : '#e88c8c'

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
            ? 'cursor-help ai-focus-ring rounded-md px-1 -mx-1 py-0.5 -my-0.5 transition-colors hover:bg-white/[0.04]'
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
                filter: isFilled ? 'drop-shadow(0 1px 6px rgba(152, 150, 255, 0.32))' : undefined,
              }}
            >
              <defs>
                {isFilled && (
                  <linearGradient id={starGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#9896ff" />
                    <stop offset="100%" stopColor="#7c3aed" />
                  </linearGradient>
                )}
                {fillFraction > 0 && fillFraction < 1 && (
                  <clipPath id={clipId}>
                    <rect x="0" y="0" width={24 * fillFraction} height="24" />
                  </clipPath>
                )}
              </defs>

              {/* Obsidian halo stroke separates slightly overlapping stars cleanly */}
              <path
                d={STAR_PATH_D}
                fill="rgba(152, 150, 255, 0.14)"
                stroke="#0f111a"
                strokeWidth="2.6"
                strokeLinejoin="round"
                strokeLinecap="round"
                paintOrder="stroke fill"
              />
              {/* Subtle violet inner outline keeps empty star slots crisp against obsidian */}
              <path
                d={STAR_PATH_D}
                fill="none"
                stroke="rgba(152, 150, 255, 0.28)"
                strokeWidth="0.9"
                strokeLinejoin="round"
              />

              {/* Gradient fill (full or clipped half-star) matching linear-gradient(135deg, #9896ff 0%, #7c3aed 100%) */}
              {isFilled && (
                <path
                  d={STAR_PATH_D}
                  fill={`url(#${starGradId})`}
                  clipPath={fillFraction < 1 ? `url(#${clipId})` : undefined}
                  stroke="#0f111a"
                  strokeWidth="1.35"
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
          className="text-xs font-bold tabular-nums leading-none tracking-tight"
          style={{ fontFamily: 'var(--fonts--space-grotesk)', color: '#f4f4fb' }}
        >
          {formattedScore}
          <span
            className="text-[10px] font-medium ml-0.5"
            style={{ color: 'var(--fp-4)' }}
          >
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
                className="relative rounded-[14px] overflow-hidden text-left"
                style={{
                  background:
                    'linear-gradient(155deg, rgba(22, 25, 42, 0.97) 0%, rgba(12, 14, 24, 0.99) 100%)',
                  backdropFilter: 'blur(20px)',
                  WebkitBackdropFilter: 'blur(20px)',
                  border: '1px solid rgba(152, 150, 255, 0.24)',
                  boxShadow:
                    '0 18px 42px -12px rgba(0, 0, 0, 0.88), 0 0 0 1px rgba(255, 255, 255, 0.04), 0 0 24px rgba(152, 150, 255, 0.14)',
                }}
              >
                {/* Signature Arcis top violet hairline */}
                <div
                  className="h-px w-full"
                  style={{
                    background:
                      'linear-gradient(90deg, transparent 0%, rgba(152, 150, 255, 0.55) 50%, transparent 100%)',
                  }}
                />

                <div className="px-3.5 py-2.5 space-y-2">
                  {/* Header: Space Mono Eyebrow + Space Grotesk Score Pill */}
                  <div
                    className="flex items-center justify-between gap-2 pb-1.5 border-b"
                    style={{ borderColor: 'rgba(152, 150, 255, 0.14)' }}
                  >
                    <span
                      className="text-[9px] font-mono font-semibold uppercase tracking-[1.6px]"
                      style={{
                        fontFamily: 'var(--fonts--space-mono)',
                        color: 'var(--secondary-colors--sky-sync, #acc6e9)',
                      }}
                    >
                      {parsedTooltip.deductions.length > 0 ? 'Rating Breakdown' : scoreTitle}
                    </span>

                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-bold tabular-nums leading-none"
                      style={{
                        fontFamily: 'var(--fonts--space-grotesk)',
                        backgroundColor: 'rgba(15, 17, 26, 0.9)',
                        borderColor: 'rgba(152, 150, 255, 0.24)',
                        color: scoreAccentColor,
                      }}
                    >
                      <span>{formattedScore}</span>
                      <span
                        className="text-[9.5px] font-medium"
                        style={{ color: 'var(--fp-4)' }}
                      >
                        /{maxRating}
                      </span>
                    </span>
                  </div>

                  {/* Optional Deduction Chips (Trade Execution Advisor breakdown) */}
                  {parsedTooltip.deductions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {parsedTooltip.deductions.map((item, idx) => (
                        <span
                          key={`${item}-${idx}`}
                          className="inline-flex items-center px-2 py-0.5 rounded-md border text-[9.5px] font-mono tabular-nums"
                          style={{
                            fontFamily: 'var(--fonts--space-mono)',
                            backgroundColor: '#161926',
                            borderColor: 'rgba(201, 184, 150, 0.26)',
                            color: '#c9b896',
                          }}
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Narrative Body (Inter, DESIGN.md §2) */}
                  <p
                    className="text-[11.5px] leading-[1.5] whitespace-normal"
                    style={{
                      fontFamily: 'var(--font-app, Inter, sans-serif)',
                      color: 'rgba(255, 255, 255, 0.86)',
                    }}
                  >
                    {parsedTooltip.body}
                  </p>
                </div>
              </div>

              {/* Obsidian Pointer Arrow */}
              <span
                aria-hidden="true"
                className="absolute w-2.5 h-2.5 rotate-45"
                style={{
                  left: `${coords.arrowLeft - 5}px`,
                  ...(coords.placement === 'top'
                    ? {
                        bottom: '-5px',
                        backgroundColor: '#0e101c',
                        borderRight: '1px solid rgba(152, 150, 255, 0.24)',
                        borderBottom: '1px solid rgba(152, 150, 255, 0.24)',
                      }
                    : {
                        top: '-5px',
                        backgroundColor: '#16192a',
                        borderLeft: '1px solid rgba(152, 150, 255, 0.24)',
                        borderTop: '1px solid rgba(152, 150, 255, 0.24)',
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

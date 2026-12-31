import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Info } from 'lucide-react'

export type TooltipPosition = 'top' | 'bottom' | 'left' | 'right'
export type TooltipAlign = 'start' | 'center' | 'end'

export interface TooltipProps {
  content: React.ReactNode
  children: React.ReactNode
  position?: TooltipPosition
  align?: TooltipAlign
  maxWidth?: number | string
  showArrow?: boolean
  disabled?: boolean
  portal?: boolean
  /** Delay pointer hover in portal mode. Keyboard focus stays immediate. */
  hoverDelayMs?: number
  className?: string
  contentClassName?: string
  surface?: 'light' | 'dark'
}

export const Tooltip: React.FC<TooltipProps> = ({
  content,
  children,
  position = 'top',
  align = 'center',
  maxWidth = 260,
  showArrow = true,
  disabled = false,
  portal = false,
  hoverDelayMs = 0,
  className = '',
  contentClassName = '',
  surface = 'light',
}) => {
  const triggerRef = useRef<HTMLDivElement>(null)
  const portalEnabled = portal && !disabled && Boolean(content)
  const [portalState, setPortalState] = useState<'closed' | 'waiting' | 'open'>('closed')
  const [portalStyle, setPortalStyle] = useState<React.CSSProperties | null>(null)

  const updatePortalPosition = useCallback(() => {
    const el = triggerRef.current
    if (!el || typeof window === 'undefined') return
    const rect = el.getBoundingClientRect()
    const rawZoom = typeof document !== 'undefined' ? window.getComputedStyle(document.body).zoom : '1'
    const bodyZoom = rawZoom && rawZoom !== 'normal' ? parseFloat(rawZoom) || 1 : 1

    const leftEdge = rect.left / bodyZoom
    const rightEdge = rect.right / bodyZoom
    const topEdge = rect.top / bodyZoom
    const bottomEdge = rect.bottom / bodyZoom
    const centerX = (rect.left + rect.width / 2) / bodyZoom
    const centerY = (rect.top + rect.height / 2) / bodyZoom

    let top = topEdge - 8
    let left = centerX
    let transform = 'translate(-50%, -100%)'

    if (position === 'top') {
      top = topEdge - 8
      if (align === 'start') {
        left = leftEdge
        transform = 'translateY(-100%)'
      } else if (align === 'end') {
        left = rightEdge
        transform = 'translate(-100%, -100%)'
      }
    } else if (position === 'bottom') {
      top = bottomEdge + 8
      if (align === 'start') {
        left = leftEdge
        transform = 'translateY(0)'
      } else if (align === 'end') {
        left = rightEdge
        transform = 'translateX(-100%)'
      } else {
        left = centerX
        transform = 'translateX(-50%)'
      }
    } else if (position === 'left') {
      top = centerY
      left = leftEdge - 8
      transform = 'translate(-100%, -50%)'
    } else if (position === 'right') {
      top = centerY
      left = rightEdge + 8
      transform = 'translateY(-50%)'
    }

    setPortalStyle({
      position: 'fixed',
      top: `${top}px`,
      left: `${left}px`,
      transform,
      zIndex: 9999999,
    })
  }, [align, position])

  const openPortal = useCallback(() => {
    updatePortalPosition()
    setPortalState('open')
  }, [updatePortalPosition])

  useEffect(() => {
    if (portalState === 'closed' || typeof window === 'undefined') return
    if (!portalEnabled) {
      setPortalState('closed')
      return
    }
    if (portalState === 'open') updatePortalPosition()
    const timer = portalState === 'waiting' ? window.setTimeout(openPortal, hoverDelayMs) : undefined
    const handleDismiss = () => setPortalState('closed')
    window.addEventListener('scroll', handleDismiss, true)
    window.addEventListener('resize', handleDismiss)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('scroll', handleDismiss, true)
      window.removeEventListener('resize', handleDismiss)
    }
  }, [portalEnabled, portalState, hoverDelayMs, openPortal, updatePortalPosition])

  if (disabled || !content) {
    return <>{children}</>
  }

  // Positioning logic
  let positionClasses = ''
  let arrowClasses = ''

  if (position === 'top') {
    if (align === 'start') {
      positionClasses = 'bottom-full mb-2 left-0'
      arrowClasses = 'top-full left-3 border-t-white'
    } else if (align === 'end') {
      positionClasses = 'bottom-full mb-2 right-0'
      arrowClasses = 'top-full right-3 border-t-white'
    } else {
      positionClasses = 'bottom-full mb-2 left-1/2 -translate-x-1/2'
      arrowClasses = 'top-full left-1/2 -translate-x-1/2 border-t-white'
    }
  } else if (position === 'bottom') {
    if (align === 'start') {
      positionClasses = 'top-full mt-2 left-0'
      arrowClasses = 'bottom-full left-3 border-b-white'
    } else if (align === 'end') {
      positionClasses = 'top-full mt-2 right-0'
      arrowClasses = 'bottom-full right-3 border-b-white'
    } else {
      positionClasses = 'top-full mt-2 left-1/2 -translate-x-1/2'
      arrowClasses = 'bottom-full left-1/2 -translate-x-1/2 border-b-white'
    }
  } else if (position === 'left') {
    positionClasses = 'right-full mr-2 top-1/2 -translate-y-1/2'
    arrowClasses = 'left-full top-1/2 -translate-y-1/2 border-l-white'
  } else if (position === 'right') {
    positionClasses = 'left-full ml-2 top-1/2 -translate-y-1/2'
    arrowClasses = 'right-full top-1/2 -translate-y-1/2 border-r-white'
  }

  const tooltipSurfaceClass =
    'text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_14px_32px_-12px_rgba(11,26,51,0.2)]'

  const maxWidthStyle = typeof maxWidth === 'number' ? `${maxWidth}px` : maxWidth

  if (portal) {
    return (
      <div
        ref={triggerRef}
        onMouseEnter={() => {
          if (portalState === 'open') return
          if (hoverDelayMs > 0) setPortalState('waiting')
          else openPortal()
        }}
        onMouseLeave={() => setPortalState('closed')}
        onFocus={openPortal}
        onBlur={() => setPortalState('closed')}
        className={`relative inline-flex items-center ${className}`}
      >
        {children}
        {portalState === 'open' &&
          portalStyle &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="tooltip"
              data-arcis-surface="light"
              style={{ ...portalStyle, maxWidth: maxWidthStyle }}
              className={`pointer-events-none flex flex-col px-3 py-2 rounded-xl text-[12px] font-normal ${tooltipSurfaceClass} w-max leading-snug select-none animate-fade-in ${contentClassName}`}
            >
              {content}
              {showArrow && (
                <span
                  style={{ zIndex: 10000000 }}
                  className={`absolute border-4 border-transparent pointer-events-none ${arrowClasses}`}
                />
              )}
            </div>,
            document.body,
          )}
      </div>
    )
  }

  return (
    <div
      className={`relative group/tooltip inline-flex items-center hover:z-[9999999] group-hover/tooltip:z-[9999999] ${className}`}
      style={{ isolation: 'auto' }}
    >
      {children}

      {/* Floating Micro Tooltip Popover matching Swap/Bridge Breakdown Design */}
      <div
        role="tooltip"
        style={{ maxWidth: maxWidthStyle, zIndex: 9999999 }}
        className={`absolute z-[9999999] pointer-events-none hidden group-hover/tooltip:flex flex-col px-3 py-2 rounded-xl text-[12px] font-normal ${tooltipSurfaceClass} w-max leading-snug select-none animate-fade-in ${positionClasses} ${contentClassName}`}
      >
        {content}

        {showArrow && (
          <span
            style={{ zIndex: 10000000 }}
            className={`absolute border-4 border-transparent pointer-events-none ${arrowClasses}`}
          />
        )}
      </div>
    </div>
  )
}

export interface InfoTooltipProps {
  content: React.ReactNode
  position?: TooltipPosition
  align?: TooltipAlign
  size?: number
  maxWidth?: number | string
  portal?: boolean
  className?: string
  iconClassName?: string
  surface?: 'light' | 'dark'
}

export const InfoTooltip: React.FC<InfoTooltipProps> = ({
  content,
  position = 'top',
  align = 'start',
  size = 14,
  maxWidth = 260,
  portal = false,
  className = '',
  iconClassName = '',
}) => {
  return (
    <Tooltip
      content={content}
      position={position}
      align={align}
      maxWidth={maxWidth}
      portal={portal}
      surface="light"
      className={`shrink-0 ${className}`}
    >
      <Info
        size={size}
        className={
          iconClassName ||
          'w-3.5 h-3.5 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] cursor-help transition-colors'
        }
      />
    </Tooltip>
  )
}

export default Tooltip

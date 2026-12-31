import { useLayoutEffect, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useBodyScrollLock } from '../../../hooks/useBodyScrollLock'
import { usePoolDialog } from './poolAccessibility'

export function FilterPanel({ anchor, label, width, compact = false, close, children }: {
  anchor: RefObject<HTMLDivElement | null>
  label: string
  width: number
  compact?: boolean
  close: () => void
  children: ReactNode
}) {
  const dialog = usePoolDialog(true, close)
  useBodyScrollLock(true)
  useLayoutEffect(() => {
    const panel = dialog.ref.current
    const trigger = anchor.current?.querySelector('[aria-expanded="true"]')
    if (!panel || !trigger) return
    function place() {
      if (!panel || !trigger) return
      const rect = trigger.getBoundingClientRect()
      const viewport = window.visualViewport
      const w = viewport?.width ?? window.innerWidth
      const h = viewport?.height ?? window.innerHeight
      const mobile = w < 640
      const size = mobile ? w : Math.min(width, w - 24)
      const below = h - rect.bottom - 20
      const above = rect.top - 20
      const showAbove = below < 340 && above > below
      const space = showAbove ? above : below
      const centered = space < 200
      panel.style.width = size + 'px'
      panel.style.maxHeight = (mobile || centered ? h - 16 : space) + 'px'
      panel.style.left = (mobile ? 0 : Math.max(12, Math.min(rect.left, w - size - 12))) + 'px'
      panel.style.top = mobile || showAbove && !centered ? 'auto' : (centered ? 8 : rect.bottom + 8) + 'px'
      panel.style.bottom = mobile ? '0' : showAbove && !centered ? h - rect.top + 8 + 'px' : 'auto'
    }
    place()
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    return () => {
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
    }
  }, [anchor, dialog.ref, width])

  return createPortal(
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[50040]"
      style={{ backgroundColor: 'var(--v2-scrim)' }}
      onClick={event => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div {...dialog} role="dialog" aria-modal="true" aria-label={label}
        className={`pool-filter modal-unzoom-100 fixed flex flex-col overflow-hidden ${compact ? 'rounded-xl' : 'rounded-2xl'}`}>
        <div className={`flex items-center justify-between gap-2 border-b border-[var(--v2-border)] ${compact ? 'px-3 py-2' : 'px-4 py-3'}`}>
          <span className={`font-semibold text-[var(--v2-ink)] ${compact ? 'text-xs' : 'text-sm'}`}>{label}</span>
          <button
            type="button"
            className={`inline-flex items-center rounded-full font-semibold text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer v2-focus-ring ${compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'}`}
            onClick={close}
          >
            Close
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain">{children}</div>
        <div className={`border-t border-[var(--v2-border)] bg-[var(--v2-surface-solid)] ${compact ? 'p-2' : 'p-3'}`}>
          <button
            type="button"
            className={`meridian-cta-btn w-full inline-flex items-center justify-center rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white font-semibold transition-[transform,background-color] duration-150 active:scale-[0.98] cursor-pointer v2-focus-ring ${compact ? 'py-1.5 px-3 text-[11px]' : 'py-2.5 px-4 text-xs'}`}
            onClick={close}
          >
            Apply
          </button>
        </div>
      </div>
    </div>, document.body
  )
}

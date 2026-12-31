import React from 'react'
import { ArrowUpDown, ArrowRightLeft } from 'lucide-react'

export interface DirectionSwitchButtonProps {
  onClick: () => void
  disabled?: boolean
  className?: string
  orientation?: 'vertical' | 'horizontal'
  showDividingLine?: boolean
  surface?: 'light' | 'dark'
}

export const DirectionSwitchButton: React.FC<DirectionSwitchButtonProps> = ({
  onClick,
  disabled = false,
  className = '',
  orientation = 'vertical',
  showDividingLine = orientation === 'vertical',
}) => {
  const Icon = orientation === 'horizontal' ? ArrowRightLeft : ArrowUpDown

  return (
    <div className={`relative flex items-center justify-center my-1 z-10 ${className}`}>
      {/* Subtle dividing line across the gap */}
      {showDividingLine && (
        <div className="absolute inset-0 flex items-center" aria-hidden="true">
          <div className="w-full border-t border-[var(--v2-border)]" />
        </div>
      )}

      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label="Swap direction"
        className="relative z-10 w-10 h-10 rounded-full flex items-center justify-center bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] shadow-[0_6px_16px_-8px_rgba(11,83,191,0.22)] hover:scale-105 active:scale-95 transition-[transform,background-color,border-color,color,box-shadow] duration-150 cursor-pointer group disabled:opacity-50 disabled:cursor-not-allowed v2-focus-ring"
      >
        <Icon className="w-4.5 h-4.5 transition-transform duration-300 group-hover:rotate-180 text-[var(--v2-ink-muted)] group-hover:text-[var(--v2-accent)]" />
      </button>
    </div>
  )
}

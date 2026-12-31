import React from 'react'
import { Tooltip } from '../common/Tooltip'

export interface ModeOption {
  id: string
  label: string
  icon?: React.ReactNode
  tooltip?: string
  badge?: string
}

interface SegmentedModeSwitchProps {
  options: ModeOption[]
  activeId: string
  onChange: (id: any) => void
  disabled?: boolean
  className?: string
  surface?: 'light' | 'dark'
}

export const SegmentedModeSwitch: React.FC<SegmentedModeSwitchProps> = ({
  options,
  activeId,
  onChange,
  disabled = false,
  className = '',
}) => {
  return (
    <div
      className={`grid rounded-full p-1 bg-[var(--v2-surface-subtle)]/90 border border-[var(--v2-border)] ${className}`}
      style={{
        gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
      }}
    >
      {options.map((opt) => {
        const isActive = activeId === opt.id
        const buttonElement = (
          <button
            type="button"
            disabled={disabled}
            aria-pressed={isActive}
            onClick={() => onChange(opt.id)}
            className={`w-full py-2 px-3 sm:px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer select-none disabled:cursor-not-allowed disabled:opacity-60 transition-[background-color,border-color,color,box-shadow] duration-150 v2-focus-ring ${
              isActive
                ? 'bg-[var(--v2-surface-solid)] border border-[var(--v2-border-strong)] text-[var(--v2-accent)] shadow-[0_2px_8px_-2px_rgba(11,26,51,0.12)]'
                : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-white/50 border border-transparent'
            }`}
            style={{ fontFamily: 'var(--v2-font-sans)' }}
          >
            {opt.icon}
            <span className="truncate">{opt.label}</span>
            {opt.badge && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] border border-[var(--v2-accent)]/25">
                {opt.badge}
              </span>
            )}
          </button>
        )

        return opt.tooltip ? (
          <Tooltip
            key={opt.id}
            content={opt.tooltip}
            position="top"
            align="center"
            surface="light"
            className="w-full flex justify-center"
          >
            {buttonElement}
          </Tooltip>
        ) : (
          <React.Fragment key={opt.id}>{buttonElement}</React.Fragment>
        )
      })}
    </div>
  )
}


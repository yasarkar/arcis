// Standardized, transparent Fee & Route Breakdown component for Arc and Circle-powered apps.
// Compliant with Arc L1 native USDC gas (18-decimal) and Circle AppKit (90/10 revenue share).
// Reusable across BridgeModal, SwapModal, and SendModal.
import React, { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { InfoTooltip } from './Tooltip'

export interface FeeBreakdownItem {
  label: string
  value: React.ReactNode
  tooltip?: string
  category?: 'gas' | 'protocol' | 'platform' | 'net' | 'time' | 'rate' | 'route' | 'other'
  badge?: string
}

// Backward-compatible alias for existing fintech BreakdownItem
export type BreakdownItem = FeeBreakdownItem

export interface FeeBreakdownCardProps {
  summaryTitle?: string
  summaryBadge?: React.ReactNode
  items: FeeBreakdownItem[]
  defaultOpen?: boolean
  className?: string
  context?: 'bridge' | 'swap' | 'send'
  isGaslessSponsored?: boolean
  isGatewayMode?: boolean
  showRevenueShare?: boolean
  showItemIcons?: boolean
  surface?: 'light' | 'dark'
}

export const FeeBreakdownCard: React.FC<FeeBreakdownCardProps> = ({
  summaryTitle = 'Fee & Transaction Breakdown',
  summaryBadge,
  items,
  defaultOpen = false,
  className = '',
  isGaslessSponsored = false,
}) => {
  const [isOpen, setIsOpen] = useState(defaultOpen)

  if (!items || items.length === 0) return null

  return (
    <div
      className={`rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/60 transition-[border-color,background-color] duration-150 ${isOpen ? 'overflow-visible' : 'overflow-hidden'} ${className}`}
    >
      {/* Clickable Header / Summary Bar */}
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full px-3.5 py-3 flex items-center justify-between transition-colors cursor-pointer group text-[var(--v2-ink)] hover:text-[var(--v2-accent)] v2-focus-ring rounded-2xl"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="font-semibold truncate text-[13px] text-[var(--v2-ink)] group-hover:text-[var(--v2-accent)]"
            style={{ fontFamily: 'var(--v2-font-sans)' }}
          >
            {summaryTitle}
          </span>
          {summaryBadge}
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[var(--v2-ink-muted)]">
          {isGaslessSponsored && (
            <span className="text-[10px] font-semibold text-[var(--v2-accent)] bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/25 px-2 py-0.5 rounded-full">
              100% Sponsored
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 transition-transform duration-200 ${
              isOpen
                ? 'rotate-180 text-[var(--v2-ink)]'
                : 'text-[var(--v2-ink-muted)] group-hover:text-[var(--v2-accent)]'
            }`}
          />
        </div>
      </button>

      {/* Accordion Drawer Content */}
      {isOpen && (
        <div
          className="px-3.5 border-t animate-fade-in relative z-20 py-1 border-[var(--v2-border)] text-left"
          style={{ fontFamily: 'var(--v2-font-sans)' }}
        >
          {items.map((item, idx) => {
            return (
              <div
                key={idx}
                className="flex items-center justify-between transition-colors relative hover:z-50 gap-3 py-2 text-xs font-medium text-[var(--v2-ink-muted)]"
              >
                {/* Left Label */}
                <div className="flex items-center gap-1.5 min-w-0 relative">
                  <span className="truncate">{item.label}</span>

                  {item.badge && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded border shrink-0 bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] border-[var(--v2-border)]">
                      {item.badge}
                    </span>
                  )}
                </div>

                {/* Right Value */}
                <div className="text-right text-xs font-medium text-[var(--v2-ink)] v2-tabular">
                  {item.value}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default FeeBreakdownCard

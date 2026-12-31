import React, { useRef, useState, useEffect } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { PortfolioAssetIcon } from './PortfolioAssetIcon'
import type { AggregatedAsset } from '../../services/portfolio'

interface PortfolioOverviewCardProps {
  totalUsd: number
  hideBalances: boolean
  onToggleHideBalances: () => void
  displayedAssets: AggregatedAsset[]
  shouldRender?: boolean
}

export function PortfolioOverviewCard({
  totalUsd,
  hideBalances,
  onToggleHideBalances,
  displayedAssets,
  shouldRender = true,
}: PortfolioOverviewCardProps) {
  // Measure unmasked width of Total Estimated Portfolio Value to prevent eye icon jumping/layout shift
  const unmaskedTotalRef = useRef<HTMLSpanElement>(null)
  const [unmaskedTotalWidth, setUnmaskedTotalWidth] = useState<number | undefined>(undefined)

  useEffect(() => {
    if (unmaskedTotalRef.current) {
      const w = unmaskedTotalRef.current.offsetWidth
      if (w > 0) setUnmaskedTotalWidth(w)
    }
  }, [totalUsd, shouldRender])

  return (
    <div
      className="relative p-5 rounded-2xl overflow-hidden border border-[var(--v2-border)] shadow-[0_12px_28px_-18px_rgba(11,26,51,0.16)]"
      style={{
        background: 'linear-gradient(180deg, #FFFFFF 0%, #F2F7FF 100%)',
      }}
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-[var(--v2-ink-muted)] flex items-center gap-2">
          Total Estimated Portfolio Value
        </span>
      </div>

      {/* Hidden off-screen metric ruler to accurately measure the natural unmasked width */}
      <span
        ref={unmaskedTotalRef}
        aria-hidden="true"
        className="invisible fixed -top-[9999px] -left-[9999px] pointer-events-none text-3xl font-semibold tracking-tight v2-tabular select-none"
        style={{ fontFamily: 'var(--v2-font-mono)' }}
      >
        ${totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      </span>

      <div className="mt-2 flex items-center gap-2.5">
        <div className="flex items-baseline gap-2 min-w-0">
          <span
            style={{
              fontFamily: 'var(--v2-font-mono)',
              ...(unmaskedTotalWidth ? { minWidth: `${unmaskedTotalWidth}px`, display: 'inline-block' } : {}),
            }}
            className="text-3xl font-semibold tracking-tight text-[var(--v2-ink)] v2-tabular"
          >
            {hideBalances
              ? '$••••••'
              : `$${totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </span>
          <span className="text-sm font-semibold text-[var(--v2-ink-muted)]">USD</span>
        </div>

        <button
          type="button"
          onClick={onToggleHideBalances}
          title={hideBalances ? 'Bakiyeleri Göster' : 'Bakiyeleri Gizle'}
          aria-label={hideBalances ? 'Bakiyeleri Göster' : 'Bakiyeleri Gizle'}
          className="p-1.5 rounded-lg text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-[color,background-color] duration-150 cursor-pointer flex items-center justify-center shrink-0 v2-focus-ring"
        >
          {hideBalances ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>

      {/* Aggregated Coins List (Sorted by USD value descending) */}
      <div className="space-y-2 max-h-[380px] overflow-y-auto custom-scrollbar pr-1 mt-4">
        {displayedAssets.length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--v2-ink-muted)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] rounded-xl">
            No assets with positive balance found.
          </div>
        ) : (
          displayedAssets.map((asset) => (
            <div
              key={asset.key}
              className="p-2.5 rounded-xl bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)]/75 border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] transition-[background-color,border-color] duration-150 flex items-center justify-between group"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 shrink-0 flex items-center justify-center rounded-xl bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] p-1.5 overflow-hidden">
                  <PortfolioAssetIcon symbol={asset.symbol} />
                </div>
                <div className="min-w-0">
                  <span className="text-sm font-semibold text-[var(--v2-ink)] tracking-tight">{asset.symbol}</span>
                </div>
              </div>

              <div className="text-right shrink-0 pl-3">
                <div
                  className="text-sm font-semibold text-[var(--v2-ink)] tracking-tight v2-tabular"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  {hideBalances ? '••••••' : asset.formattedAmount}
                </div>
                <div
                  className="text-xs text-[var(--v2-ink-muted)] mt-0.5 v2-tabular"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  {hideBalances
                    ? '≈ $••••••'
                    : `≈ $${asset.usdValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

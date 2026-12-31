import React from 'react'
import { SlidersHorizontal, AlertTriangle } from 'lucide-react'
import { POOL_MAX_SLIPPAGE_BPS } from '../../../config/poolsConfig'
import type { SlippagePreset } from '../../../types/walletSettings'

interface PoolSlippagePanelProps {
  showSettings: boolean
  slippage: number
  selectedSlippageType: SlippagePreset
  customSlippage: string
  onSelectSlippageType: (type: SlippagePreset) => void
  onChangeCustomSlippage: (val: string) => void
}

export const PoolSlippagePanel: React.FC<PoolSlippagePanelProps> = ({
  showSettings,
  slippage,
  selectedSlippageType,
  customSlippage,
  onSelectSlippageType,
  onChangeCustomSlippage,
}) => {
  if (!showSettings) return null

  return (
    <div className="animate-in fade-in slide-in-from-top-2 duration-200 rounded-xl p-4 mb-4 bg-[#F7FAFF] border border-[var(--v2-border)]">
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-1.5">
          <SlidersHorizontal className="w-4 h-4 text-[var(--v2-accent)]" />
          <span className="text-xs font-semibold text-[var(--v2-ink)]">
            Slippage tolerance
          </span>
        </div>
        <span
          className="text-xs font-semibold text-[var(--v2-accent-hover)] bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/20 px-2.5 py-0.5 rounded-full v2-tabular"
          style={{ fontFamily: 'var(--v2-font-mono)' }}
        >
          {slippage.toFixed(1)}%
        </span>
      </div>

      <div className="grid grid-cols-4 gap-2">
        {(['0.1', '0.5', '1.0'] as const).map((type) => {
          const active = selectedSlippageType === type
          return (
            <button
              key={type}
              type="button"
              onClick={() => onSelectSlippageType(type)}
              className={`py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,border-color,color] duration-150 v2-focus-ring border ${
                active
                  ? 'bg-[var(--v2-accent)] border-[var(--v2-accent)] text-white shadow-sm'
                  : 'bg-[var(--v2-surface-solid)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:border-[var(--v2-border-strong)]'
              }`}
            >
              {type}%
            </button>
          )
        })}
        <button
          type="button"
          onClick={() => onSelectSlippageType('custom')}
          className={`py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-[background-color,border-color,color] duration-150 v2-focus-ring border ${
            selectedSlippageType === 'custom'
              ? 'bg-[var(--v2-accent)] border-[var(--v2-accent)] text-white shadow-sm'
              : 'bg-[var(--v2-surface-solid)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:border-[var(--v2-border-strong)]'
          }`}
        >
          Custom
        </button>
      </div>

      {selectedSlippageType === 'custom' && (
        <div className="mt-2.5">
          <div className="relative">
            <input
              type="number"
              step="0.1"
              min="0.01"
              max={POOL_MAX_SLIPPAGE_BPS / 100}
              placeholder="e.g. 1.0"
              value={customSlippage}
              onChange={(e) => onChangeCustomSlippage(e.target.value)}
              autoFocus
              className="w-full bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 rounded-lg py-2 pl-3 pr-7 text-xs font-semibold text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] v2-tabular outline-none"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[var(--v2-ink-muted)] font-semibold">
              %
            </span>
          </div>
          {slippage > 1.5 && (
            <div className="flex items-center gap-1.5 mt-2 text-[11px] text-[var(--v2-testnet)]">
              <AlertTriangle size={12} className="shrink-0" />
              <span>High slippage may result in unfavorable execution (strictly capped at 2.0% max).</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

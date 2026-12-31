import React from 'react'
import { createPortal } from 'react-dom'
import { Settings, X, AlertTriangle, Save } from 'lucide-react'
import { SpeedFeeSelector, type MainnetFeePreview, type SpeedFeeMode } from '../common/SpeedFeeSelector'
import type { ArcPriorityTiersPreview, SpeedTier } from '../../config/feeTiers'
import { POOL_MAX_SLIPPAGE_BPS, POOL_MIN_SLIPPAGE_BPS } from '../../config/poolsConfig'
import type { SlippagePreset } from '../../types/walletSettings'

export interface SwapGasNotice {
  badge: string
  title: string
  description: string
}

export interface SwapSettingsModalProps {
  isOpen: boolean
  onClose: () => void
  slippageTolerance: number
  selectedSlippageType: SlippagePreset
  customSlippage: string
  isHighSlippageWarning: boolean
  onSelectPreset: (type: '0.1' | '0.5' | '1.0' | '2.0') => void
  onToggleCustom: () => void
  onChangeCustom: (e: React.ChangeEvent<HTMLInputElement>) => void
  customSlippageBounds?: { min: number; max: number; step: number }
  speedTier?: SpeedTier
  onSelectTier?: (tier: SpeedTier) => void
  feeMode?: SpeedFeeMode
  mainnetPriority?: 'evm' | 'circle'
  sourceNetwork?: React.ComponentProps<typeof SpeedFeeSelector>['sourceNetwork']
  mainnetFeePreview?: MainnetFeePreview
  arcLiveFeePreview?: ArcPriorityTiersPreview
  evmGasLimit?: bigint
  gasNotice?: SwapGasNotice
  onSave: () => void
  disabled?: boolean
  surface?: 'light' | 'dark'
}

export const SwapSettingsModal: React.FC<SwapSettingsModalProps> = ({
  isOpen,
  onClose,
  slippageTolerance,
  selectedSlippageType,
  customSlippage,
  isHighSlippageWarning,
  onSelectPreset,
  onToggleCustom,
  onChangeCustom,
  customSlippageBounds,
  speedTier,
  onSelectTier,
  feeMode,
  mainnetPriority,
  sourceNetwork,
  mainnetFeePreview,
  arcLiveFeePreview,
  evmGasLimit,
  gasNotice,
  onSave,
  disabled = false,
}) => {
  if (!isOpen || typeof document === 'undefined') return null

  const hasSpeedSettings = speedTier !== undefined && onSelectTier !== undefined
  const minSlippagePct = customSlippageBounds?.min ?? POOL_MIN_SLIPPAGE_BPS / 100
  const maxSlippagePct = customSlippageBounds?.max ?? POOL_MAX_SLIPPAGE_BPS / 100
  const rawSlippagePct = Number((slippageTolerance * 100).toFixed(2))
  const formattedSlippagePct = Number.isInteger(rawSlippagePct)
    ? rawSlippagePct.toFixed(1)
    : String(rawSlippagePct)
  const parsedCustomSlippage = Number.parseFloat(customSlippage.replace(',', '.'))
  const isSlippageOutOfBounds =
    selectedSlippageType === 'custom' &&
    customSlippage.trim() !== '' &&
    Number.isFinite(parsedCustomSlippage) &&
    (parsedCustomSlippage < minSlippagePct || parsedCustomSlippage > maxSlippagePct)

  return createPortal(
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[250] flex items-center justify-center p-4 backdrop-blur-md animate-fade-in overscroll-contain"
      style={{ backgroundColor: 'var(--v2-scrim)' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Swap Settings"
        className="w-full max-h-full overflow-y-auto touch-pan-y relative border animate-scale-in max-w-[440px] modal-unzoom-100 rounded-2xl p-5 sm:p-6 space-y-4 bg-[var(--v2-surface-solid)] border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22)]"
        style={{ fontFamily: 'var(--v2-font-sans)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3.5 border-b border-[var(--v2-border)]">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl flex items-center justify-center shrink-0 w-9 h-9 bg-[var(--v2-accent-soft)] text-[var(--v2-accent)]">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[var(--v2-ink)] tracking-[-0.015em]">
                Swap Settings
              </h3>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close Swap Settings"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer v2-focus-ring"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Slippage Tolerance */}
        <div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1 font-semibold text-xs text-[var(--v2-ink-muted)] px-1">
              <span style={{ fontFamily: 'var(--v2-font-sans)' }}>
                Slippage tolerance
              </span>
            </div>
            <span className="text-xs text-[var(--v2-accent)] font-semibold font-mono v2-tabular px-2.5 py-0.5 rounded-full bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/20">
              {formattedSlippagePct}%
            </span>
          </div>

          <div className="pt-2 px-0.5 space-y-2">
            <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
              {(['0.1', '0.5', '1.0', '2.0'] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelectPreset(type)}
                  className={`py-2 px-1.5 sm:px-2.5 rounded-xl text-xs font-semibold text-center cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed v2-tabular transition-[background-color,border-color,color,box-shadow] duration-150 v2-focus-ring ${
                    selectedSlippageType === type
                      ? 'bg-[var(--v2-accent)] text-white border border-[var(--v2-accent)] shadow-[0_6px_16px_-6px_rgba(11,83,191,0.45)]'
                      : 'bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)]'
                  }`}
                >
                  {type}%
                </button>
              ))}
              <button
                type="button"
                disabled={disabled}
                onClick={onToggleCustom}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold text-center cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed transition-[background-color,border-color,color,box-shadow] duration-150 v2-focus-ring ${
                  selectedSlippageType === 'custom'
                    ? 'bg-[var(--v2-accent)] text-white border border-[var(--v2-accent)] shadow-[0_6px_16px_-6px_rgba(11,83,191,0.45)]'
                    : 'bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)]'
                }`}
              >
                Custom
              </button>
            </div>

            {selectedSlippageType === 'custom' && (
              <div className="space-y-1.5 pt-1 animate-fade-in">
                <div className="relative">
                  <input
                    type="number"
                    step={customSlippageBounds?.step ?? 0.05}
                    min={minSlippagePct}
                    max={maxSlippagePct}
                    aria-label="Custom slippage tolerance (%)"
                    disabled={disabled}
                    placeholder="e.g. 1.5"
                    value={customSlippage}
                    onChange={onChangeCustom}
                    autoFocus
                    className="w-full rounded-xl px-3.5 py-2 text-base sm:text-xs v2-tabular text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 focus:outline-none transition-[border-color,box-shadow] duration-150 pr-8"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[var(--v2-ink-muted)]">
                    %
                  </span>
                </div>
                {isSlippageOutOfBounds && (
                  <div
                    role="status"
                    className="flex gap-2 text-xs border p-2.5 rounded-xl text-[var(--v2-testnet)] bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Clamped to allowed range ({minSlippagePct}%–{maxSlippagePct}%). Applied: {formattedSlippagePct}%.
                    </span>
                  </div>
                )}
                {isHighSlippageWarning && (
                  <div
                    role="status"
                    className="flex gap-2 text-xs border p-2.5 rounded-xl text-[var(--v2-testnet)] bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>High slippage may result in frontrunning or poor execution.</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Speed Priority Section */}
        {hasSpeedSettings ? (
          <div className="space-y-2 pt-1">
            <SpeedFeeSelector
              surface="light"
              selectedTier={speedTier}
              onSelectTier={onSelectTier}
              context="swap"
              feeMode={feeMode}
              mainnetPriority={mainnetPriority}
              sourceNetwork={sourceNetwork}
              mainnetFeePreview={mainnetFeePreview}
              arcLiveFeePreview={arcLiveFeePreview}
              evmGasLimit={evmGasLimit}
              disabled={disabled}
            />
          </div>
        ) : gasNotice ? (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between px-1">
              <span
                className="text-xs font-semibold text-[var(--v2-ink-muted)]"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                Network gas &amp; priority
              </span>
              <span className="text-[10px] font-mono font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] border border-[var(--v2-accent)]/25">
                {gasNotice.badge}
              </span>
            </div>
            <div className="p-4 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-accent-soft)]/60 space-y-1">
              <div className="text-xs font-semibold text-[var(--v2-ink)]">
                {gasNotice.title}
              </div>
              <p className="text-xs leading-relaxed text-[var(--v2-ink-muted)]">
                {gasNotice.description}
              </p>
            </div>
          </div>
        ) : null}

        {/* Save button */}
        <button
          type="button"
          onClick={onSave}
          className="meridian-cta-btn w-full flex items-center justify-center gap-2 py-3 px-6 rounded-full text-sm font-semibold text-white bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] shadow-[0_12px_28px_-10px_rgba(11,83,191,0.48)] transition-[transform,background-color,box-shadow] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring"
          style={{ fontFamily: 'var(--v2-font-sans)' }}
        >
          <Save className="w-4 h-4 text-white" />
          <span>Save Settings</span>
        </button>
      </div>
    </div>,
    document.body
  )
}

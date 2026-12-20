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
  gasNotice?: SwapGasNotice
  onSave: () => void
  disabled?: boolean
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
      className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/70 backdrop-blur-md animate-fade-in overscroll-contain"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Swap Settings"
        className="w-full max-w-[480px] max-h-full overflow-y-auto touch-pan-y rounded-3xl p-6 sm:p-7 shadow-2xl relative border space-y-5 animate-scale-in"
        style={{
          background: 'linear-gradient(180deg, rgba(16, 20, 36, 0.98) 0%, rgba(10, 12, 22, 0.99) 100%)',
          borderColor: 'rgba(255, 255, 255, 0.1)',
          boxShadow: '0 24px 64px -12px rgba(0, 0, 0, 0.9), 0 0 32px rgba(99, 102, 241, 0.15)',
          fontFamily: 'var(--font-app)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3.5 border-b border-white/[0.06]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl flex items-center justify-center bg-[var(--purple-1)]/10 border border-[var(--purple-1)]/20 text-[var(--purple-1)]">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[var(--base-colors--white)] tracking-wide">
                Swap Settings
              </h3>
              <p className="text-[11px] text-[var(--fp-3)]">
                {hasSpeedSettings ? 'Slippage and execution preferences' : 'Slippage preferences'}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close Swap Settings"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--fp-3)] hover:text-[var(--base-colors--white)] bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.06] transition-all cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Slippage Tolerance */}
        <div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1 text-[12px] font-semibold tracking-wide text-[var(--secondary-colors--static-ether)] ml-3">
              <span style={{ fontFamily: 'var(--font-app)' }}>SLIPPAGE TOLERANCE</span>
            </div>
            <span className="text-xs text-[var(--purple-1)] font-semibold font-mono px-2 py-0.5 rounded-full bg-[var(--purple-1)]/10 border border-[var(--purple-1)]/20 mr-3">
              {formattedSlippagePct}%
            </span>
          </div>

          <div className="p-2 rounded-2xl mt-2 space-y-2">
            <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
              {(['0.1', '0.5', '1.0', '2.0'] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelectPreset(type)}
                  className={`py-2 px-1.5 sm:px-2.5 rounded-xl text-xs font-semibold transition-all text-center cursor-pointer ${
                    selectedSlippageType === type
                      ? 'text-[var(--base-colors--white)] border border-[rgba(152,150,255,0.6)] shadow-sm'
                      : 'text-[var(--fp-3)] hover:text-[var(--base-colors--white)] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06]'
                  }`}
                  style={
                    selectedSlippageType === type
                      ? {
                          background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
                          boxShadow: '0 4px 14px rgba(124, 58, 237, 0.35)',
                        }
                      : undefined
                  }
                >
                  {type}%
                </button>
              ))}
              <button
                type="button"
                disabled={disabled}
                onClick={onToggleCustom}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold transition-all text-center cursor-pointer ${
                  selectedSlippageType === 'custom'
                    ? 'text-white border border-[rgba(152,150,255,0.6)] shadow-sm'
                    : 'text-slate-400 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06]'
                }`}
                style={
                  selectedSlippageType === 'custom'
                    ? {
                        background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
                        boxShadow: '0 4px 14px rgba(124, 58, 237, 0.35)',
                      }
                    : undefined
                }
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
                    className="w-full rounded-xl px-3.5 py-2 text-xs text-[var(--base-colors--white)] focus:outline-none transition-all pr-8 bg-white/[0.04] border border-[var(--purple-1)]/40 focus:border-[var(--purple-1)]"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[var(--fp-3)]">
                    %
                  </span>
                </div>
                {isSlippageOutOfBounds && (
                  <div className="flex gap-2 text-xs text-[var(--secondary-colors--token-sand)] bg-[var(--secondary-colors--blockstream-gold)]/10 border border-[var(--secondary-colors--blockstream-gold)]/20 p-2 rounded-xl">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Clamped to allowed range ({minSlippagePct}%–{maxSlippagePct}%). Applied: {formattedSlippagePct}%.
                    </span>
                  </div>
                )}
                {isHighSlippageWarning && (
                  <div className="flex gap-2 text-xs text-[var(--secondary-colors--token-sand)] bg-[var(--secondary-colors--blockstream-gold)]/10 border border-[var(--secondary-colors--blockstream-gold)]/20 p-2 rounded-xl">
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
              selectedTier={speedTier}
              onSelectTier={onSelectTier}
              context="swap"
              feeMode={feeMode}
              mainnetPriority={mainnetPriority}
              sourceNetwork={sourceNetwork}
              mainnetFeePreview={mainnetFeePreview}
              arcLiveFeePreview={arcLiveFeePreview}
              disabled={disabled}
            />
          </div>
        ) : gasNotice ? (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between px-3">
              <span
                className="text-[12px] font-semibold tracking-wide text-[var(--secondary-colors--static-ether)]"
                style={{ fontFamily: 'var(--font-app)' }}
              >
                NETWORK GAS &amp; PRIORITY
              </span>
              <span className="text-[10px] font-mono font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[var(--purple-1)]/10 text-[var(--purple-1)] border border-[var(--purple-1)]/25">
                {gasNotice.badge}
              </span>
            </div>
            <div
              className="p-3.5 rounded-2xl border border-[var(--color-brand-border)] space-y-1"
              style={{ background: 'rgba(11, 13, 24, 0.65)' }}
            >
              <div className="text-xs font-semibold text-[var(--base-colors--white)]">
                {gasNotice.title}
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--fp-3)]">
                {gasNotice.description}
              </p>
            </div>
          </div>
        ) : null}

        {/* Save button */}
        <button
          type="button"
          onClick={onSave}
          className="w-full flex items-center justify-center gap-2 py-3.5 px-6 rounded-full text-xs sm:text-sm font-semibold tracking-wide text-white transition-all duration-200 cursor-pointer shadow-lg shadow-purple-500/25 hover:scale-[1.01] hover:brightness-110 active:scale-[0.98]"
          style={{
            fontFamily: 'var(--font-app)',
            background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
            boxShadow: '0 6px 24px rgba(152, 150, 255, 0.3)',
          }}
        >
          <Save className="w-4 h-4 text-white" />
          <span>Save Settings</span>
        </button>
      </div>
    </div>,
    document.body
  )
}

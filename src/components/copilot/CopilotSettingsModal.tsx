// src/components/copilot/CopilotSettingsModal.tsx
// Dedicated Execution Speed (Fee) and Slippage Tolerance Settings Modal for Ask Arco.
// Follows the USDC Liquid Meridian design system (DESIGN.md) and integrates with SpeedFeeSelector.

import { AlertTriangle, Check, Save, SlidersHorizontal, X } from 'lucide-react'
import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import type { SpeedTier } from '../../config/feeTiers'
import { POOL_MAX_SLIPPAGE_BPS, POOL_MIN_SLIPPAGE_BPS } from '../../config/poolsConfig'
import type { SlippagePreset } from '../../types/walletSettings'
import { SpeedFeeSelector } from '../common/SpeedFeeSelector'

export interface CopilotSettingsModalProps {
  isOpen: boolean
  onClose: () => void
  slippage: number
  slippageType: SlippagePreset
  customSlippage: string
  speedTier: SpeedTier
  onSave: (settings: {
    slippage: number
    slippageType: SlippagePreset
    customSlippage: string
    speedTier: SpeedTier
  }) => void
  disabled?: boolean
  surface?: 'light' | 'dark'
}

export const CopilotSettingsModal: React.FC<CopilotSettingsModalProps> = ({
  isOpen,
  onClose,
  slippage: initialSlippage,
  slippageType: initialSlippageType,
  customSlippage: initialCustomSlippage,
  speedTier: initialSpeedTier,
  onSave,
  disabled = false,
}) => {
  const [selectedType, setSelectedType] = useState<SlippagePreset>(initialSlippageType)
  const [customVal, setCustomVal] = useState<string>(initialCustomSlippage)
  const [currentSlippage, setCurrentSlippage] = useState<number>(initialSlippage)
  const [selectedSpeedTier, setSelectedSpeedTier] = useState<SpeedTier>(initialSpeedTier)
  const [savedFeedback, setSavedFeedback] = useState<boolean>(false)

  // Sync state when modal opens or initial props change
  useEffect(() => {
    if (isOpen) {
      setSelectedType(initialSlippageType)
      setCustomVal(initialCustomSlippage)
      setCurrentSlippage(initialSlippage)
      setSelectedSpeedTier(initialSpeedTier)
      setSavedFeedback(false)
    }
  }, [isOpen, initialSlippage, initialSlippageType, initialCustomSlippage, initialSpeedTier])

  // Standard body scroll lock
  useBodyScrollLock(isOpen)

  // Accessibility: Close on Escape key
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen || typeof document === 'undefined') return null

  const handleSelectPreset = (preset: '0.1' | '0.5' | '1.0') => {
    setSelectedType(preset)
    const val = parseFloat(preset)
    setCurrentSlippage(val)
  }

  const handleToggleCustom = () => {
    setSelectedType('custom')
    const parsed = parseFloat(customVal)
    if (Number.isFinite(parsed) && parsed > 0) {
      const minPct = POOL_MIN_SLIPPAGE_BPS / 100
      const maxPct = POOL_MAX_SLIPPAGE_BPS / 100
      setCurrentSlippage(Math.min(maxPct, Math.max(minPct, parsed)))
    }
  }

  const handleChangeCustom = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value
    setCustomVal(raw)
    const parsed = parseFloat(raw)
    if (Number.isFinite(parsed) && parsed > 0) {
      const minPct = POOL_MIN_SLIPPAGE_BPS / 100
      const maxPct = POOL_MAX_SLIPPAGE_BPS / 100
      setCurrentSlippage(Math.min(maxPct, Math.max(minPct, parsed)))
    }
  }

  const isHighSlippageWarning =
    selectedType === 'custom' && parseFloat(customVal) > (POOL_MAX_SLIPPAGE_BPS / 100) * 0.75

  const handleSave = () => {
    const finalSlippage =
      selectedType === 'custom'
        ? Math.min(
          POOL_MAX_SLIPPAGE_BPS / 100,
          Math.max(POOL_MIN_SLIPPAGE_BPS / 100, parseFloat(customVal) || 1.0)
        )
        : parseFloat(selectedType) || 1.0

    onSave({
      slippage: finalSlippage,
      slippageType: selectedType,
      customSlippage: customVal,
      speedTier: selectedSpeedTier,
    })

    setSavedFeedback(true)
    setTimeout(() => {
      onClose()
    }, 450)
  }

  return createPortal(
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[10000] flex items-center justify-center p-4 backdrop-blur-md animate-fade-in overscroll-contain"
      style={{ backgroundColor: 'var(--v2-scrim)' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Ask Arco Execution Settings"
        className="w-full max-h-[90vh] overflow-y-auto relative border animate-scale-in max-w-[440px] modal-unzoom-100 rounded-2xl p-5 sm:p-6 space-y-4 bg-[var(--v2-surface-solid)] border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22)]"
        style={{ fontFamily: 'var(--v2-font-sans)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3.5 border-b border-[var(--v2-border)]">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl flex items-center justify-center shrink-0 w-9 h-9 bg-[var(--v2-accent-soft)] text-[var(--v2-accent)]">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[var(--v2-ink)] tracking-[-0.015em]">
                Ask Arco Settings
              </h3>
              <p className="text-xs text-[var(--v2-ink-muted)]">
                Default slippage and gas execution speed
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer v2-focus-ring"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Slippage Tolerance Section */}
        <div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1 font-semibold text-xs text-[var(--v2-ink-muted)] px-1">
              <span>Slippage tolerance</span>
            </div>
            <span className="text-xs text-[var(--v2-accent)] font-semibold font-mono v2-tabular px-2.5 py-0.5 rounded-full bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/20">
              {currentSlippage.toFixed(1)}%
            </span>
          </div>

          <div className="space-y-2 pt-2 px-0.5">
            <div className="grid grid-cols-4 gap-2">
              {(['0.1', '0.5', '1.0'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  className={`py-2 px-2.5 rounded-xl text-xs font-semibold text-center cursor-pointer v2-tabular transition-[background-color,border-color,color,box-shadow] duration-150 v2-focus-ring ${
                    selectedType === preset
                      ? 'bg-[var(--v2-accent)] text-white border border-[var(--v2-accent)] shadow-[0_6px_16px_-6px_rgba(11,83,191,0.45)]'
                      : 'bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)]'
                  }`}
                >
                  {preset}%
                </button>
              ))}
              <button
                type="button"
                onClick={handleToggleCustom}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold text-center cursor-pointer transition-[background-color,border-color,color,box-shadow] duration-150 v2-focus-ring ${
                  selectedType === 'custom'
                    ? 'bg-[var(--v2-accent)] text-white border border-[var(--v2-accent)] shadow-[0_6px_16px_-6px_rgba(11,83,191,0.45)]'
                    : 'bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)]'
                }`}
              >
                Custom
              </button>
            </div>

            {selectedType === 'custom' && (
              <div className="space-y-1.5 pt-1 animate-fade-in">
                <div className="relative">
                  <input
                    type="number"
                    step="0.1"
                    min={POOL_MIN_SLIPPAGE_BPS / 100}
                    max={POOL_MAX_SLIPPAGE_BPS / 100}
                    placeholder="e.g. 1.5"
                    value={customVal}
                    onChange={handleChangeCustom}
                    autoFocus
                    className="w-full rounded-xl px-3.5 py-2 text-base sm:text-xs v2-tabular text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 focus:outline-none transition-[border-color,box-shadow] duration-150 pr-8"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[var(--v2-ink-muted)]">
                    %
                  </span>
                </div>
                {isHighSlippageWarning && (
                  <div className="flex gap-2 text-xs text-[var(--v2-testnet)] bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 p-2.5 rounded-xl">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>High slippage may result in frontrunning or poor execution. Maximum allowed is {POOL_MAX_SLIPPAGE_BPS / 100}%.</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Speed & Execution Priority Section */}
        <div className="space-y-2 pt-1">
          <SpeedFeeSelector
            surface="light"
            selectedTier={selectedSpeedTier}
            onSelectTier={setSelectedSpeedTier}
            context="swap"
            disabled={disabled}
          />
        </div>

        {/* Save button */}
        <button
          type="button"
          onClick={handleSave}
          disabled={disabled || savedFeedback}
          className="meridian-cta-btn w-full flex items-center justify-center gap-2 py-3 px-6 rounded-full text-sm font-semibold text-white bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] shadow-[0_14px_32px_-10px_rgba(11,83,191,0.48)] transition-[transform,background-color,box-shadow] duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-60 v2-focus-ring"
          style={{ fontFamily: 'var(--v2-font-sans)' }}
        >
          {savedFeedback ? (
            <>
              <Check className="w-4 h-4 animate-scale-in text-white" />
              <span className="text-white">Settings Saved!</span>
            </>
          ) : (
            <>
              <Save className="w-4 h-4" />
              <span>Save Preferences</span>
            </>
          )}
        </button>
      </div>
    </div>,
    document.body
  )
}

export default CopilotSettingsModal


import React from 'react'
import { createPortal } from 'react-dom'
import { Settings, X, Save, Gauge, Zap } from 'lucide-react'
import type { SpeedTier } from '../../config/feeTiers'
import { getBridgeEtaBaseline } from '../../utils/bridgeAmountUtils'
import { getChainDisplayName } from '../../config/bridgeConfig'
import { ChainIcon } from '../common/ChainIcon'

const FAST_HARD_FINALITY_CHAINS = new Set([
  'Arc',
  'Arc_Testnet',
  'Avalanche',
  'Polygon',
  'HyperEVM',
  'Monad',
  'Sei',
  'Sonic',
  'XDC',
  'Injective',
])

interface BridgeSettingsModalProps {
  isOpen: boolean
  onClose: () => void
  speedTier: SpeedTier
  onSelectTier: (tier: SpeedTier) => void
  onSave: () => void
  sourceChain?: string
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  isCctpxRoute?: boolean
  estimatedGasLabel?: string
  disabled?: boolean
  surface?: 'light' | 'dark'
}

export const BridgeSettingsModal: React.FC<BridgeSettingsModalProps> = ({
  isOpen,
  onClose,
  speedTier,
  onSelectTier,
  onSave,
  sourceChain = 'Arc',
  authSource,
  isCctpxRoute = false,
  estimatedGasLabel,
  disabled = false,
}) => {
  if (!isOpen || typeof document === 'undefined') return null

  // Direct CCTP has two real protocol speeds (SLOW vs FAST); legacy 'turbo' maps to 'fast'.
  const activeTier: 'standard' | 'fast' = speedTier === 'standard' ? 'standard' : 'fast'
  const isUcw = authSource === 'ucw'
  const sourceName = getChainDisplayName(sourceChain)
  const isFastFinalitySource = FAST_HARD_FINALITY_CHAINS.has(sourceChain)

  const standardEta = getBridgeEtaBaseline({ mode: 'direct', speed: 'SLOW', sourceChain }).label
  const fastEta = getBridgeEtaBaseline({ mode: 'direct', speed: 'FAST', sourceChain }).label

  const options: Array<{
    id: 'standard' | 'fast'
    label: string
    badge?: string
    eta: string
    protocolTag: string
    gasTag: string
    description: string
    icon: React.ReactNode
  }> = [
    {
      id: 'standard',
      label: 'Standard',
      badge: isFastFinalitySource ? 'Best Value' : isCctpxRoute ? 'Lower Fee' : '0 bps Fee',
      eta: standardEta,
      protocolTag: isCctpxRoute ? 'SLOW · Full finality' : 'SLOW · 0 bps CCTP fee',
      gasTag: estimatedGasLabel ?? (isUcw ? 'Circle MEDIUM gas' : 'Wallet gas at signing'),
      description: isCctpxRoute
        ? isFastFinalitySource
          ? `${sourceName} already reaches hard finality in seconds — pays only the destination forwarding leg in source native gas (1:1 received).`
          : `Waits for hard finality on ${sourceName} with a lower native relayer fee (destination forwarding leg only; recipient receives 1:1).`
        : isFastFinalitySource
          ? `${sourceName} already reaches hard finality in seconds — 0 bps Circle protocol fee (only destination forwarding applies).`
          : `Waits for hard finality on ${sourceName} with 0 bps Circle Fast Transfer fee (only destination forwarding applies).`,
      icon: <Gauge className="w-4 h-4" />,
    },
    {
      id: 'fast',
      label: 'Fast',
      badge: isFastFinalitySource ? undefined : 'Recommended',
      eta: fastEta,
      protocolTag: isCctpxRoute ? 'FAST · Pre-finality' : 'FAST · Soft finality',
      gasTag: estimatedGasLabel ?? (isUcw ? 'Circle HIGH gas' : 'Wallet gas at signing'),
      description: isCctpxRoute
        ? isUcw
          ? `Circle pre-finality CCTP-X transfer with HIGH source gas priority from ${sourceName} (pre-finality + forwarding paid in native gas; 1:1 received).`
          : `Circle pre-finality CCTP-X transfer from ${sourceName} (pre-finality + forwarding relayer fee paid in source native gas; recipient receives 1:1).`
        : isUcw
          ? `Circle Fast Transfer attestation with HIGH source gas priority for the fastest confirmation from ${sourceName}.`
          : `Circle Fast Transfer attestation for soft-finality speed from ${sourceName} (small route-based bps fee may apply).`,
      icon: <Zap className="w-4 h-4" />,
    },
  ]

  const activeOption = options.find((o) => o.id === activeTier) ?? options[1]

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
        aria-label="Bridge Settings"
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
                Bridge Settings
              </h3>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close bridge settings"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer v2-focus-ring"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Direct CCTP Transfer Speed Selector */}
        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className="text-xs font-semibold text-[var(--v2-ink-muted)]">
              CCTP transfer speed
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--v2-border)] bg-[var(--v2-surface-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--v2-ink-muted)]">
              <span aria-hidden="true" className="inline-flex shrink-0">
                <ChainIcon chainKeyOrIconId={sourceChain} name={sourceName} size={14} />
              </span>
              {sourceName}
            </span>
          </div>

          <div className="space-y-2">
            {options.map((opt) => {
              const isSelected = activeTier === opt.id
              const rightLabel = isSelected && estimatedGasLabel
                ? estimatedGasLabel
                : opt.id === 'standard'
                  ? (isUcw ? 'MEDIUM gas' : isCctpxRoute ? 'Lower fee' : '0 bps fee')
                  : (isUcw ? 'HIGH gas' : isCctpxRoute ? 'Pre-finality' : 'At signing')

              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={isSelected}
                  disabled={disabled}
                  onClick={() => onSelectTier(opt.id)}
                  className={`w-full flex items-center justify-between gap-3 px-4 py-3.5 rounded-xl border text-left cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 transition-[background-color,border-color,box-shadow,color] duration-150 v2-focus-ring ${
                    isSelected
                      ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/40 text-[var(--v2-ink)] shadow-[0_6px_18px_-12px_rgba(11,83,191,0.3)]'
                      : 'bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)]/70 border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink-muted)]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'bg-[var(--v2-surface-solid)] text-[var(--v2-accent)] shadow-[0_1px_4px_rgba(11,83,191,0.12)]'
                          : 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)]'
                      }`}
                    >
                      {opt.icon}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold leading-tight text-[var(--v2-ink)]">
                        {opt.label}
                      </div>
                      <div className="text-xs text-[var(--v2-ink-muted)] leading-tight mt-0.5 v2-tabular">
                        {opt.eta} · {opt.protocolTag}
                      </div>
                    </div>
                  </div>

                  <span
                    className={`text-xs font-semibold whitespace-nowrap shrink-0 v2-tabular ${
                      isSelected ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'
                    }`}
                  >
                    {rightLabel}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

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

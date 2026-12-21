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
  disabled?: boolean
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
      gasTag: isUcw ? 'Circle MEDIUM gas' : 'Wallet gas at signing',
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
      gasTag: isUcw ? 'Circle HIGH gas' : 'Wallet gas at signing',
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
      className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/70 backdrop-blur-md animate-fade-in overscroll-contain touch-none"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Bridge Settings"
        className="w-full max-w-[480px] rounded-3xl p-6 sm:p-7 shadow-2xl relative border space-y-5 animate-scale-in"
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
            <div className="w-8 h-8 rounded-xl flex items-center justify-center bg-indigo-500/10 border border-indigo-500/20 text-indigo-400">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white tracking-wide">
                Bridge Settings
              </h3>
              <p className="text-[11px] text-slate-400">
                Circle CCTP finality speed{isUcw ? ' and Circle gas priority' : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close bridge settings"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.06] transition-all cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Direct CCTP Transfer Speed Selector */}
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold tracking-wide text-slate-300">
              <span style={{ fontFamily: 'var(--font-app)' }}>CCTP TRANSFER SPEED</span>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-brand-border)] px-2 py-0.5 text-[11px] font-mono text-[var(--secondary-colors--sky-sync)]">
              <span aria-hidden="true" className="inline-flex shrink-0">
                <ChainIcon chainKeyOrIconId={sourceChain} name={sourceName} size={14} />
              </span>
              {sourceName}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {options.map((opt) => {
              const isSelected = activeTier === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelectTier(opt.id)}
                  className={`text-left rounded-2xl p-3.5 border transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    isSelected
                      ? 'bg-indigo-500/15 border-indigo-400/50 shadow-[0_0_20px_rgba(99,102,241,0.18)]'
                      : 'bg-white/[0.03] border-white/[0.07] hover:bg-white/[0.06] hover:border-white/[0.14]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 mb-2">
                    <div className="flex items-center gap-1.5">
                      <span className={isSelected ? 'text-indigo-300' : 'text-slate-400'}>
                        {opt.icon}
                      </span>
                      <span className="text-sm font-semibold text-white">{opt.label}</span>
                    </div>
                    {opt.badge && (
                      <span className="text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-200 border border-indigo-400/30">
                        {opt.badge}
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-mono text-slate-200 tabular-nums">{opt.eta}</div>
                  <div className="text-[10px] font-mono text-slate-400 mt-1">{opt.protocolTag}</div>
                </button>
              )
            })}
          </div>

          {/* Active option details */}
          <div className="rounded-2xl p-3.5 bg-white/[0.025] border border-white/[0.06] space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
              <span className="text-indigo-300">{activeOption.protocolTag}</span>
              <span className="text-slate-300">{activeOption.gasTag}</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">{activeOption.description}</p>
          </div>
        </div>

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

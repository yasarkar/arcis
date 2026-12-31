import React from 'react'
import { ChevronDown } from 'lucide-react'
import { ChainIcon } from '../common/ChainIcon'
import { DirectionSwitchButton } from '../fintech'
import { getChainDisplayName } from '../../config/bridgeConfig'

interface BridgeRouteSelectorProps {
  sourceChain: string
  destChain: string
  onOpenSourceModal: () => void
  onOpenDestModal: () => void
  onSwapChains: () => void
  disabled?: boolean
  surface?: 'light' | 'dark'
}

export const BridgeRouteSelector: React.FC<BridgeRouteSelectorProps> = ({
  sourceChain,
  destChain,
  onOpenSourceModal,
  onOpenDestModal,
  onSwapChains,
  disabled = false,
}) => {
  const labelClass = 'text-xs font-semibold text-[var(--v2-ink-muted)] mb-1.5 ml-0.5'
  const selectorBtnClass = 'w-full flex items-center justify-between gap-2 px-2.5 sm:px-3 py-2.5 rounded-xl bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] transition-[background-color,border-color,color] duration-150 cursor-pointer select-none text-left disabled:opacity-55 disabled:cursor-not-allowed v2-focus-ring'
  const chainNameClass = 'text-xs sm:text-sm font-semibold text-[var(--v2-ink)] truncate'
  const chevronClass = 'w-3.5 h-3.5 text-[var(--v2-ink-muted)] shrink-0'

  return (
    <div
      className="bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] rounded-2xl p-3.5 sm:p-4 flex items-center justify-between gap-2 sm:gap-3 shadow-[0_1px_2px_rgba(11,26,51,0.025)]"
      style={{ fontFamily: 'var(--v2-font-sans)' }}
    >
      {/* Source Network */}
      <div className="flex-1 min-w-0">
        <div className={labelClass} style={{ fontFamily: 'var(--v2-font-sans)' }}>
          From network
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={onOpenSourceModal}
          className={selectorBtnClass}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-5 h-5 rounded-full overflow-hidden flex items-center justify-center shrink-0">
              <ChainIcon
                chainKeyOrIconId={sourceChain}
                name={getChainDisplayName(sourceChain)}
                size={20}
                className="rounded-full"
              />
            </div>
            <span className={chainNameClass}>
              {getChainDisplayName(sourceChain)}
            </span>
          </div>
          <ChevronDown className={chevronClass} />
        </button>
      </div>

      {/* Invert Route Button */}
      <div className="pt-5 shrink-0">
        <DirectionSwitchButton
          surface="light"
          onClick={onSwapChains}
          disabled={disabled}
          orientation="horizontal"
        />
      </div>

      {/* Destination Network */}
      <div className="flex-1 min-w-0">
        <div className={labelClass} style={{ fontFamily: 'var(--v2-font-sans)' }}>
          To network
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={onOpenDestModal}
          className={selectorBtnClass}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-5 h-5 rounded-full overflow-hidden flex items-center justify-center shrink-0">
              <ChainIcon
                chainKeyOrIconId={destChain}
                name={getChainDisplayName(destChain)}
                size={20}
                className="rounded-full"
              />
            </div>
            <span className={chainNameClass}>
              {getChainDisplayName(destChain)}
            </span>
          </div>
          <ChevronDown className={chevronClass} />
        </button>
      </div>
    </div>
  )
}

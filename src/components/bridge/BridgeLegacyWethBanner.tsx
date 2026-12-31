import React from 'react'
import { AlertTriangle } from 'lucide-react'

interface BridgeLegacyWethBannerProps {
  sourceChain: string
  legacyWethBalance?: string
  isUnwrapping: boolean
  disabled?: boolean
  onUnwrap: () => void
  surface?: 'light' | 'dark'
}

export const BridgeLegacyWethBanner: React.FC<BridgeLegacyWethBannerProps> = ({
  sourceChain,
  legacyWethBalance,
  isUnwrapping,
  disabled = false,
  onUnwrap,
}) => {
  if (
    sourceChain !== 'Ethereum_Sepolia' ||
    !legacyWethBalance ||
    parseFloat(legacyWethBalance) <= 0
  ) {
    return null
  }

  return (
    <div
      role="status"
      className="p-3.5 rounded-xl border bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25 text-[var(--v2-testnet)] text-xs flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 animate-fade-in"
      style={{ fontFamily: 'var(--v2-font-sans)' }}
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle className="w-4 h-4 shrink-0 text-[var(--v2-testnet)]" />
        <div className="min-w-0">
          <p className="font-semibold text-[var(--v2-ink)] v2-tabular">
            Legacy Sepolia WETH ({legacyWethBalance} WETH)
          </p>
          <p className="text-xs text-[var(--v2-testnet)] leading-snug">
            CCTP-X routes via official Sepolia WETH (0xfff9...). Unwrap legacy token back to ETH to bridge.
          </p>
        </div>
      </div>
      <button
        type="button"
        disabled={isUnwrapping || disabled}
        onClick={onUnwrap}
        className="px-3.5 py-1.5 rounded-full font-semibold text-xs bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-testnet)]/10 text-[var(--v2-testnet)] border border-[var(--v2-testnet)]/30 transition-colors shrink-0 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer v2-focus-ring"
      >
        {isUnwrapping ? 'Unwrapping...' : 'Unwrap to ETH'}
      </button>
    </div>
  )
}

import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useClearOnWalletDisconnect } from '../../hooks/useClearOnWalletDisconnect'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { Search, X } from 'lucide-react'
import { ChainIcon } from '../common/ChainIcon'
import type { TokenAmountDisplay } from '../../utils/tokenAmountDisplay'

export interface ChainItem {
  chain: string
  name: string
  shortName?: string
  balance?: string
  balanceDisplay?: TokenAmountDisplay
  balanceSymbol?: string
  disabled?: boolean
  disabledReason?: string
}

interface ChainSelectorModalProps {
  isOpen: boolean
  onClose: () => void
  chains: ChainItem[]
  selectedChain: string
  onSelectChain: (chainKey: string) => void
  getChainIconId: (chainKey: string) => string
  title?: string
  surface?: 'light' | 'dark'
}

export const ChainSelectorModal: React.FC<ChainSelectorModalProps> = ({
  isOpen,
  onClose,
  chains,
  selectedChain,
  onSelectChain,
  getChainIconId,
  title = 'Select Network',
}) => {
  const [search, setSearch] = useState('')
  const searchInputRef = useRef<HTMLInputElement>(null)

  useClearOnWalletDisconnect(() => {
    setSearch('')
  })

  useBodyScrollLock(isOpen)

  useEffect(() => {
    if (isOpen) {
      setSearch('')
      const timer = setTimeout(() => searchInputRef.current?.focus(), 50)
      return () => clearTimeout(timer)
    }
  }, [isOpen])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen || typeof document === 'undefined') return null

  const parseChainBalance = (balance?: string): number => {
    if (balance === undefined) return -1
    const trimmed = balance.trim()
    if (!trimmed) return -1
    if (trimmed.startsWith('<')) {
      const bound = Number.parseFloat(trimmed.slice(1).replace(/,/g, ''))
      return Number.isFinite(bound) && bound > 0 ? bound * 0.5 : 0
    }
    const num = Number.parseFloat(trimmed.replace(/,/g, ''))
    return Number.isFinite(num) ? num : -1
  }

  const filteredChains = chains
    .filter((c) => {
      const query = search.toLowerCase().trim()
      return (
        c.name.toLowerCase().includes(query) ||
        c.chain.toLowerCase().includes(query) ||
        (c.shortName && c.shortName.toLowerCase().includes(query))
      )
    })
    .sort((a, b) => {
      if (Boolean(a.disabled) !== Boolean(b.disabled)) {
        return a.disabled ? 1 : -1
      }
      return parseChainBalance(b.balance) - parseChainBalance(a.balance)
    })

  return createPortal(
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[1100] flex items-center justify-center p-4 animate-fade-in overscroll-contain touch-none backdrop-blur-md"
      style={{ backgroundColor: 'var(--v2-scrim)' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-[400px] p-5 relative flex flex-col space-y-4 animate-scale-in modal-unzoom-100 rounded-2xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22)]"
        style={{ fontFamily: 'var(--v2-font-sans)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between pb-3 border-b border-[var(--v2-border)]">
          <h3 className="text-base font-semibold text-[var(--v2-ink)] tracking-[-0.015em]">
            {title}
          </h3>
          <button
            type="button"
            aria-label="Close network selector"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors v2-focus-ring"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--v2-ink-muted)]" />
          <input
            ref={searchInputRef}
            type="text"
            placeholder="Search network..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl pl-9.5 pr-4 py-2.5 text-base sm:text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] focus:border-[var(--v2-accent)]/55 focus:ring-2 focus:ring-[var(--v2-accent)]/12 focus:outline-none transition-[border-color,box-shadow] duration-150"
          />
        </div>

        {/* Chain List */}
        <div className="max-h-[300px] overflow-y-auto overscroll-contain space-y-1 pr-1">
          {filteredChains.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--v2-ink-muted)]">
              No networks found.
            </div>
          ) : (
            filteredChains.map((c) => {
              const iconId = getChainIconId(c.chain)
              const isSelected = selectedChain === c.chain
              const isDisabled = !!c.disabled

              return (
                <button
                  key={c.chain}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => {
                    if (isDisabled) return
                    onSelectChain(c.chain)
                    onClose()
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between transition-colors v2-focus-ring ${
                    isDisabled
                      ? 'opacity-50 cursor-not-allowed border border-transparent text-[var(--v2-ink-muted)] select-none'
                      : isSelected
                        ? 'bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/25 text-[var(--v2-ink)] cursor-pointer'
                        : 'hover:bg-[var(--v2-surface-subtle)] border border-transparent text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className={`w-6 h-6 rounded-full overflow-hidden flex items-center justify-center shrink-0 ${isDisabled ? 'grayscale opacity-50' : ''}`}>
                      <ChainIcon
                        chainKeyOrIconId={c.chain}
                        name={c.name}
                        size={22}
                        className="rounded-full overflow-hidden"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0 truncate">
                      <span
                        className={`font-semibold text-xs truncate ${
                          isDisabled ? 'text-[var(--v2-ink-muted)]' : 'text-[var(--v2-ink)]'
                        }`}
                      >
                        {c.name}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isDisabled ? (
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] text-[var(--v2-ink-muted)]">
                        {c.disabledReason}
                      </span>
                    ) : (
                      <div className="flex items-center gap-2" title={c.balanceDisplay?.exact}>
                        {(c.balanceDisplay || c.balance !== undefined) && (
                          <span className="text-xs font-mono font-medium v2-tabular text-[var(--v2-ink-muted)]">
                            {c.balanceDisplay?.text ?? c.balance} {c.balanceSymbol || 'USDC'}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}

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
      className="fixed inset-0 z-[1100] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-fade-in overscroll-contain touch-none"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[400px] rounded-3xl p-5 shadow-2xl relative border flex flex-col space-y-4 animate-scale-in"
        style={{
          background: 'linear-gradient(180deg, rgba(16, 20, 36, 0.98) 0%, rgba(10, 12, 22, 0.99) 100%)',
          borderColor: 'rgba(255, 255, 255, 0.1)',
          boxShadow: '0 24px 64px -12px rgba(0, 0, 0, 0.9), 0 0 32px rgba(99, 102, 241, 0.12)',
          fontFamily: 'var(--font-app)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
          <h3 className="text-base font-semibold text-white tracking-wide">
            {title}
          </h3>
          <button
            type="button"
            aria-label="Close network selector"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.06] transition-all cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            ref={searchInputRef}
            type="text"
            placeholder="Search network..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl pl-9.5 pr-4 py-2.5 text-xs text-white bg-white/[0.04] hover:bg-white/[0.06] focus:bg-white/[0.08] border border-white/[0.08] focus:border-indigo-500/50 focus:outline-none transition-all"
          />
        </div>

        {/* Chain List */}
        <div className="max-h-[300px] overflow-y-auto overscroll-contain space-y-1 pr-1">
          {filteredChains.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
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
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl transition-all flex items-center justify-between ${isDisabled
                      ? 'opacity-35 cursor-not-allowed border border-transparent text-slate-500 hover:bg-transparent select-none'
                      : isSelected
                        ? 'bg-indigo-500/15 border border-indigo-500/30 text-white cursor-pointer'
                        : 'hover:bg-white/[0.05] border border-transparent text-slate-300 hover:text-white cursor-pointer'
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
                      <span className={`font-semibold text-xs truncate ${isDisabled ? 'text-slate-400' : 'text-white'}`}>
                        {c.name}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isDisabled ? (
                      <span
                        style={{
                          fontSize: 10,
                          fontFamily: 'var(--font-app)',
                          color: 'rgba(255, 255, 255, 0.75)',
                          background: 'rgba(255, 255, 255, 0.1)',
                          border: '1px solid rgba(255, 255, 255, 0.1)',
                          padding: '2px 8px',
                          borderRadius: 99,
                          fontWeight: 500,
                          letterSpacing: '0.2px',
                        }}>
                          {c.disabledReason}
                      </span>
                    ) : (
                      <div className="flex items-center gap-2" title={c.balanceDisplay?.exact}>
                        {(c.balanceDisplay || c.balance !== undefined) && (
                          <span className="text-xs font-mono font-medium text-slate-300">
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

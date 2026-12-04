// src/components/marketplace/MarketplaceSelect.tsx
// Institutional Obsidian Custom Select Dropdown for Arcis AI Services
import React, { useEffect, useRef, useState } from 'react'
import { ChevronDown, Check } from 'lucide-react'
import { soundService } from '../../services/soundService'
import { STATUS_TONES } from './marketplaceDesign'

export interface SelectOption {
  value: string
  label: string
  badge?: string
  icon?: React.ComponentType<{ className?: string }>
  leadingNode?: React.ReactNode
}

export interface MarketplaceSelectProps {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  placeholder?: string
  disabled?: boolean
  className?: string
  menuTitle?: string
  id?: string
  ariaLabelledBy?: string
}

export default function MarketplaceSelect({
  value,
  onChange,
  options,
  placeholder = 'Select option...',
  disabled = false,
  className = '',
  menuTitle,
  id,
  ariaLabelledBy,
}: MarketplaceSelectProps) {
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const selectedOption = options.find((opt) => opt.value === value)
  const selectedIndex = options.findIndex((opt) => opt.value === value)

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || options.length === 0) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      if (!isOpen) {
        setIsOpen(true)
        return
      }
      let nextIdx = selectedIndex
      if (e.key === 'ArrowDown') nextIdx = selectedIndex < options.length - 1 ? selectedIndex + 1 : 0
      else if (e.key === 'ArrowUp') nextIdx = selectedIndex > 0 ? selectedIndex - 1 : options.length - 1
      else if (e.key === 'Home') nextIdx = 0
      else if (e.key === 'End') nextIdx = options.length - 1
      if (nextIdx >= 0 && nextIdx < options.length && options[nextIdx].value !== value) {
        soundService.play('pop')
        onChange(options[nextIdx].value)
      }
    } else if (e.key === 'Escape' && isOpen) {
      e.preventDefault()
      setIsOpen(false)
    }
  }

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && isOpen) {
        setIsOpen(false)
      }
    }
    if (isOpen) {
      document.addEventListener('keydown', handleKeyDown)
    }
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen])

  return (
    <div className={`relative ${isOpen ? 'z-50' : 'z-10'} ${className}`} ref={containerRef}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => {
          if (disabled) return
          soundService.play('pop')
          setIsOpen((prev) => !prev)
        }}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-labelledby={ariaLabelledBy}
        className={`ai-focus-ring w-full px-3.5 py-2.5 rounded-xl border flex items-center justify-between text-xs transition-all duration-200 cursor-pointer select-none ${
          disabled
            ? 'opacity-50 cursor-not-allowed border-white/5 bg-white/[0.02] text-white/40'
            : isOpen
              ? 'border-[var(--purple-1)]/60 bg-[var(--purple-1)]/10 text-white shadow-[0_0_14px_rgba(152,150,255,0.18)]'
              : 'border-white/10 text-white/90 hover:text-white hover:border-white/20'
        }`}
        style={{
          background: isOpen ? undefined : 'rgba(9, 11, 20, 0.85)',
          fontFamily: 'var(--fonts--space-mono)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {selectedOption?.leadingNode ? (
            <span className="flex-shrink-0 inline-flex items-center">{selectedOption.leadingNode}</span>
          ) : selectedOption?.icon ? (
            <selectedOption.icon className="w-3.5 h-3.5 text-[var(--purple-1)] flex-shrink-0" />
          ) : null}
          <span className="truncate">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-white/40 transition-transform duration-200 flex-shrink-0 ml-2 ${
            isOpen ? 'rotate-180 text-[var(--purple-1)]' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1.5 z-50 w-full min-w-[200px] rounded-2xl p-1.5 shadow-2xl backdrop-blur-2xl animate-fade-in max-h-60 overflow-y-auto"
          style={{
            background: 'rgba(12, 15, 26, 0.98)',
            border: '1px solid rgba(152, 150, 255, 0.25)',
            boxShadow: '0 20px 48px -8px rgba(0, 0, 0, 0.8), 0 0 1px 1px rgba(255, 255, 255, 0.06)',
            fontFamily: 'var(--fonts--space-mono)',
          }}
        >
          {menuTitle && (
            <div className="px-3 py-1.5 text-[10px] text-[var(--secondary-colors--sky-sync)] font-semibold uppercase tracking-wider border-b border-white/[0.06] flex items-center justify-between mb-1">
              <span>{menuTitle}</span>
            </div>
          )}
          <div className="space-y-0.5">
            {options.map((opt) => {
              const isSelected = opt.value === value
              const IconComp = opt.icon
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    soundService.play('pop')
                    onChange(opt.value)
                    setIsOpen(false)
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs transition-all cursor-pointer select-none text-left ${
                    isSelected
                      ? 'bg-[var(--purple-1)]/15 text-white border border-[var(--purple-1)]/30 shadow-[0_0_12px_rgba(152,150,255,0.15)] font-semibold'
                      : 'text-white/70 hover:text-white hover:bg-white/[0.06] border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {opt.leadingNode ? (
                      <span className="flex-shrink-0 inline-flex items-center">{opt.leadingNode}</span>
                    ) : IconComp ? (
                      <IconComp
                        className={`w-3.5 h-3.5 flex-shrink-0 ${
                          isSelected ? 'text-[var(--purple-1)]' : 'text-white/40'
                        }`}
                      />
                    ) : null}
                    <span className="truncate">{opt.label}</span>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                    {opt.badge && (
                      <span
                        className="text-[9px] px-1.5 py-0.5 rounded font-mono border"
                        style={{
                          backgroundColor: STATUS_TONES.info.pillBg,
                          color: STATUS_TONES.info.accent,
                          borderColor: STATUS_TONES.info.pillBorder,
                        }}
                      >
                        {opt.badge}
                      </span>
                    )}
                    {isSelected && <Check className="w-3.5 h-3.5 text-[var(--purple-1)]" />}
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

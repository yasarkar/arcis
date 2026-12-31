// src/components/marketplace/MarketplaceSelect.tsx
// USDC Liquid Meridian custom select dropdown for Arcis AI Services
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
        className={`v2-focus-ring w-full px-3.5 py-2.5 rounded-xl border flex items-center justify-between text-xs font-medium transition-[border-color,background-color,box-shadow,color] duration-150 cursor-pointer select-none ${
          disabled
            ? 'opacity-50 cursor-not-allowed border-[var(--v2-border)] bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)]'
            : isOpen
              ? 'border-[var(--v2-accent)] bg-[var(--v2-surface-solid)] text-[var(--v2-ink)] shadow-[0_0_0_3px_rgba(11,83,191,0.14)]'
              : 'border-[var(--v2-control-border)] bg-[var(--v2-surface-solid)] text-[var(--v2-ink)] hover:border-[var(--v2-ink-muted)]'
        }`}
        style={{ fontFamily: 'var(--v2-font-sans)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {selectedOption?.leadingNode ? (
            <span className="flex-shrink-0 inline-flex items-center">{selectedOption.leadingNode}</span>
          ) : selectedOption?.icon ? (
            <selectedOption.icon className="w-3.5 h-3.5 text-[var(--v2-accent)] flex-shrink-0" />
          ) : null}
          <span className="truncate">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[var(--v2-ink-muted)] transition-transform duration-200 flex-shrink-0 ml-2 ${
            isOpen ? 'rotate-180 text-[var(--v2-accent)]' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1.5 z-50 w-full min-w-[200px] rounded-xl p-1.5 bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-lg animate-fade-in max-h-60 overflow-y-auto"
          style={{ fontFamily: 'var(--v2-font-sans)' }}
        >
          {menuTitle && (
            <div
              className="px-3 py-1.5 text-[11px] text-[var(--v2-ink-muted)] font-semibold border-b border-[var(--v2-border)] flex items-center justify-between mb-1"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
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
                  className={`v2-focus-ring w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-[background-color,color,border-color] duration-150 cursor-pointer select-none text-left ${
                    isSelected
                      ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-[var(--v2-border)] font-semibold'
                      : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {opt.leadingNode ? (
                      <span className="flex-shrink-0 inline-flex items-center">{opt.leadingNode}</span>
                    ) : IconComp ? (
                      <IconComp
                        className={`w-3.5 h-3.5 flex-shrink-0 ${
                          isSelected ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-subtle)]'
                        }`}
                      />
                    ) : null}
                    <span className="truncate">{opt.label}</span>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                    {opt.badge && (
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded font-medium border"
                        style={{
                          fontFamily: 'var(--v2-font-mono)',
                          backgroundColor: STATUS_TONES.info.pillBg,
                          color: STATUS_TONES.info.accent,
                          borderColor: STATUS_TONES.info.pillBorder,
                        }}
                      >
                        {opt.badge}
                      </span>
                    )}
                    {isSelected && <Check className="w-3.5 h-3.5 text-[var(--v2-accent)]" />}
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

import React, { useState, useEffect, useRef, useMemo } from 'react'
import { Clipboard, X, Check, AlertCircle} from 'lucide-react'
import { useRecentRecipients } from '../../hooks/useRecentRecipients'
import type { ChainFamily } from '../../utils/recentRecipients'

export interface RecipientAddressFieldProps {
  value: string
  onChange: (val: string) => void
  label?: string
  placeholder?: string
  error?: string | null
  isValid?: boolean
  disabled?: boolean
  onPaste?: () => void
  onBlur?: () => void
  onClear?: () => void
  rightBadge?: React.ReactNode
  className?: string
  chainFamily?: ChainFamily
  connectedAddress?: string
  autoSaveValidOnBlur?: boolean
  showRecentDropdown?: boolean
  surface?: 'light' | 'dark'
}

export const RecipientAddressField: React.FC<RecipientAddressFieldProps> = ({
  value,
  onChange,
  label = 'RECIPIENT ADDRESS',
  placeholder = '0x... or ENS name',
  error,
  isValid = false,
  disabled = false,
  onPaste,
  onBlur,
  onClear,
  rightBadge,
  className = '',
  chainFamily = 'all',
  connectedAddress,
  autoSaveValidOnBlur = true,
  showRecentDropdown = true,
}) => {
  const [isDropdownOpen, setIsDropdownOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const { recipients, save, remove, clearAll } = useRecentRecipients(
    chainFamily,
    connectedAddress
  )

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [])

  // Filter recipients based on what user typed (if any)
  const filteredRecipients = useMemo(() => {
    if (!value || !value.trim()) return recipients
    const lower = value.trim().toLowerCase()
    return recipients.filter(
      (r) =>
        r.address.toLowerCase().includes(lower) ||
        (r.label && r.label.toLowerCase().includes(lower))
    )
  }, [recipients, value])

  const handlePaste = async () => {
    if (onPaste) {
      onPaste()
      return
    }
    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        onChange(text.trim())
      }
    } catch (err) {
      console.error('Failed to read clipboard:', err)
    }
  }

  const handleClear = () => {
    if (onClear) {
      onClear()
    } else {
      onChange('')
    }
  }

  const handleBlur = () => {
    if (autoSaveValidOnBlur && isValid && value && value.trim()) {
      save({
        address: value.trim(),
        chainFamily: chainFamily === 'all' ? undefined : chainFamily,
      })
    }
    onBlur?.()
  }

  const hasDropdownItems = showRecentDropdown && filteredRecipients.length > 0
  const isDropdownAttached = isDropdownOpen && hasDropdownItems

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      {/* Main Input Box */}
      <div
        className={`p-4 sm:p-5 ${
          isDropdownAttached ? 'rounded-t-2xl rounded-b-none' : 'rounded-2xl'
        } transition-[border-color,background-color,box-shadow] duration-150 ${
          error
            ? 'bg-[var(--v2-danger-soft)]/45 border border-[var(--v2-danger)]/60 focus-within:border-[var(--v2-danger)] focus-within:ring-2 focus-within:ring-[var(--v2-danger)]/12'
            : isValid
              ? 'bg-[var(--v2-surface-solid)] border border-[var(--v2-mainnet)]/40 focus-within:border-[var(--v2-mainnet)]/70 focus-within:ring-2 focus-within:ring-[var(--v2-mainnet)]/12 shadow-[0_1px_2px_rgba(11,26,51,0.025)]'
              : 'bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] focus-within:border-[var(--v2-accent)]/55 focus-within:ring-2 focus-within:ring-[var(--v2-accent)]/12 shadow-[0_1px_2px_rgba(11,26,51,0.025)]'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2">
            <span
              className="text-xs font-semibold text-[var(--v2-ink-muted)]"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              {label}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {rightBadge}
            {isValid && !error && (
              <span
                className="text-[11px] font-medium flex items-center gap-1 animate-fade-in text-[var(--v2-mainnet-text)]"
                title="Verified Address"
              >
                <Check className="w-3.5 h-3.5 text-[var(--v2-mainnet-text)]" />
              </span>
            )}
            {value ? (
              <button
                type="button"
                onClick={handleClear}
                disabled={disabled}
                title="Clear address"
                aria-label="Clear address"
                className="text-xs transition-colors flex items-center gap-1 cursor-pointer active:scale-95 text-[var(--v2-ink-muted)] hover:text-[var(--v2-danger)] p-1 rounded-md v2-focus-ring"
              >
                <X className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePaste}
                disabled={disabled}
                aria-label="Paste recipient address"
                title="Paste address"
                className="text-xs font-medium transition-colors flex items-center gap-1 cursor-pointer active:scale-95 text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] p-1 rounded-md v2-focus-ring"
              >
                <Clipboard className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Input */}
        <div className="relative flex items-center">
          <input
            type="text"
            value={value}
            onChange={(e) => {
              onChange(e.target.value.trim())
              if (!isDropdownOpen && showRecentDropdown && recipients.length > 0) {
                setIsDropdownOpen(true)
              }
            }}
            onFocus={() => {
              if (showRecentDropdown && recipients.length > 0) {
                setIsDropdownOpen(true)
              }
            }}
            placeholder={placeholder}
            disabled={disabled}
            onBlur={handleBlur}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setIsDropdownOpen(false)
              }
            }}
            autoComplete="off"
            autoCorrect="off"
            spellCheck="false"
            className="w-full bg-transparent border-0 p-0 font-mono text-base sm:text-sm text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] focus:outline-none"
          />
        </div>

        {/* Footer Error Status (if any) */}
        {error && (
          <div
            role="alert"
            className="mt-2.5 pt-2 border-t flex items-center gap-1.5 text-xs animate-fade-in border-[var(--v2-danger)]/20 text-[var(--v2-danger)]"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Attached Droplist */}
      {isDropdownAttached && (
        <div
          className="absolute left-0 right-0 top-full rounded-b-2xl overflow-hidden z-50 animate-fade-in bg-[var(--v2-surface-solid)] border border-t-0 shadow-[0_20px_44px_-12px_rgba(11,26,51,0.16),0_4px_12px_-4px_rgba(11,83,191,0.08)]"
          style={{
            marginTop: '-1px',
            borderColor: error
              ? 'rgba(200, 30, 30, 0.6)'
              : isValid
                ? 'rgba(12, 138, 97, 0.4)'
                : 'rgba(11, 83, 191, 0.28)',
          }}
        >
          {/* Items List */}
          <div className="max-h-52 overflow-y-auto custom-scrollbar divide-y divide-[var(--v2-border)]">
            {filteredRecipients.map((item) => {
              const isSelected = value.trim().toLowerCase() === item.address.toLowerCase()
              return (
                <div
                  key={item.address}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    onChange(item.address)
                    setIsDropdownOpen(false)
                  }}
                  className={`w-full flex items-center justify-between px-4 py-2.5 text-xs transition-colors cursor-pointer group ${
                    isSelected
                      ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] font-medium'
                      : 'text-[var(--v2-ink-muted)] hover:bg-[var(--v2-surface-subtle)] hover:text-[var(--v2-ink)]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 pr-2">
                    <div className="flex flex-col min-w-0">
                      <span
                        className={`font-mono text-xs truncate ${
                          isSelected ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink)]'
                        }`}
                        title={item.address}
                      >
                        {item.address}
                      </span>
                      <div className="flex items-center gap-2 text-[10px] text-[var(--v2-ink-muted)]">
                        {item.label && (
                          <span className="text-[var(--v2-accent)] font-medium truncate max-w-[120px]">
                            {item.label}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

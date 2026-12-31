import React, { useState } from 'react'
import {
  Filter,
  ChevronDown,
  X,
  ArrowUpRight,
  ArrowRightLeft,
  Globe,
  ArrowDownToLine,
  PlusCircle,
  MinusCircle,
  Coins,
  Bot,
  Search,
  Calendar,
  RotateCcw,
  ShieldPlus,
  CheckCircle2,
  XCircle,
  Landmark,
  Check,
} from 'lucide-react'
import { CustomCalendarPicker } from './CustomCalendarPicker'
import { ChainIcon } from '../common/ChainIcon'
import { usePopoverA11y } from './usePopoverA11y'
import type { HistoryFilterType } from './HistoryTableHeader'

const POPOVER_PANEL_CLASS =
  'rounded-2xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_24px_56px_-14px_rgba(11,26,51,0.18)] text-left focus:outline-none'

function getFilterPillClass(active: boolean): string {
  return active
    ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-[var(--v2-accent-hover)] bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/35 transition-[background-color,border-color,color] duration-150 cursor-pointer v2-focus-ring'
    : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] transition-[background-color,border-color,color] duration-150 cursor-pointer v2-focus-ring'
}

function getPresetChipClass(active: boolean): string {
  return active
    ? 'px-2.5 py-1 rounded-full text-[11px] font-semibold text-[var(--v2-accent-hover)] bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/35 transition-[background-color,border-color,color] duration-150 whitespace-nowrap cursor-pointer v2-focus-ring'
    : 'px-2.5 py-1 rounded-full text-[11px] font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-[background-color,border-color,color] duration-150 whitespace-nowrap cursor-pointer v2-focus-ring'
}

const APPLY_BUTTON_CLASS =
  'meridian-cta-btn px-3.5 py-1.5 rounded-full text-xs font-semibold text-white bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] transition-[background-color,transform,box-shadow] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring'

const CLEAR_TEXT_BUTTON_CLASS =
  'font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed v2-focus-ring rounded-sm'

const TESTNET_TYPE_OPTIONS: Array<{ id: HistoryFilterType; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'send', label: 'Send', icon: ArrowUpRight },
  { id: 'swap', label: 'Swap', icon: ArrowRightLeft },
  { id: 'bridge', label: 'Bridge', icon: Globe },
  { id: 'deposit', label: 'Gateway Deposit', icon: ArrowDownToLine },
  { id: 'ai_service', label: 'x402 AI Services', icon: Bot },
  { id: 'add_liquidity', label: 'Add LP', icon: PlusCircle },
  { id: 'remove_liquidity', label: 'Remove LP', icon: MinusCircle },
  { id: 'harvest', label: 'Yield Harvest', icon: Coins },
]

const MAINNET_TYPE_OPTIONS: Array<{ id: HistoryFilterType; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'send', label: 'Send', icon: ArrowUpRight },
  { id: 'swap', label: 'Swap', icon: ArrowRightLeft },
  { id: 'bridge', label: 'Bridge', icon: Globe },
  { id: 'deposit', label: 'Gateway Deposit', icon: ArrowDownToLine },
  { id: 'earn_deposit', label: 'Earn Deposit', icon: PlusCircle },
  { id: 'earn_withdraw', label: 'Earn Withdraw', icon: MinusCircle },
  { id: 'claim_rewards', label: 'Claim Rewards', icon: Coins },
  { id: 'borrow', label: 'Borrow', icon: Landmark },
  { id: 'add_collateral', label: 'Add Collateral', icon: ShieldPlus },
  { id: 'repay', label: 'Repay', icon: CheckCircle2 },
  { id: 'close_loan', label: 'Close Loan', icon: XCircle },
]

function CheckboxSquare({ checked }: { checked: boolean }) {
  return (
    <span
      className={`w-4 h-4 shrink-0 rounded-[5px] border flex items-center justify-center transition-colors ${
        checked
          ? 'border-[var(--v2-accent)] bg-[var(--v2-accent)] text-white'
          : 'border-[var(--v2-control-border)] bg-[var(--v2-surface-solid)]'
      }`}
      aria-hidden="true"
    >
      {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
    </span>
  )
}

function RangeInputPair({
  label,
  minValue,
  maxValue,
  onMinChange,
  onMaxChange,
  onEnter,
  suffix,
  minAriaLabel,
  maxAriaLabel,
}: {
  label: string
  minValue: string
  maxValue: string
  onMinChange: (value: string) => void
  onMaxChange: (value: string) => void
  onEnter: () => void
  suffix: string
  minAriaLabel: string
  maxAriaLabel: string
}) {
  const suffixPad = suffix.length > 1 ? 'pr-12' : 'pr-6'
  return (
    <div className="space-y-1.5">
      <span className="text-xs font-semibold text-[var(--v2-ink)] block">{label}</span>
      <div className="grid grid-cols-2 gap-2">
        <div className="relative">
          <input
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            value={minValue}
            onChange={(e) => onMinChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onEnter()
            }}
            placeholder="Min"
            aria-label={minAriaLabel}
            className={`w-full pl-2.5 ${suffixPad} py-1.5 rounded-xl text-base sm:text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 v2-tabular focus:outline-none transition-[border-color,box-shadow] duration-150`}
          />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-medium text-[var(--v2-ink-subtle)] pointer-events-none">
            {suffix}
          </span>
        </div>
        <div className="relative">
          <input
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            value={maxValue}
            onChange={(e) => onMaxChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onEnter()
            }}
            placeholder="Max"
            aria-label={maxAriaLabel}
            className={`w-full pl-2.5 ${suffixPad} py-1.5 rounded-xl text-base sm:text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 v2-tabular focus:outline-none transition-[border-color,box-shadow] duration-150`}
          />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-medium text-[var(--v2-ink-subtle)] pointer-events-none">
            {suffix}
          </span>
        </div>
      </div>
    </div>
  )
}

export interface HistoryFilterToolbarProps {
  isMainnet?: boolean
  searchTerm: string
  setSearchTerm: (value: string) => void

  showNetworkFilter: boolean
  setShowNetworkFilter: React.Dispatch<React.SetStateAction<boolean>>
  activeNetworkFilters: string[]
  onToggleNetworkFilter: (net: string) => void
  onClearNetworkFilters: () => void
  availableNetworks: { id: string; name: string; rawKey: string }[]
  networkCounts?: Record<string, number>
  selectedNetworkCount?: number

  activeActionFilters: HistoryFilterType[]
  onToggleActionFilter: (filter: HistoryFilterType) => void
  onClearActionFilters: () => void
  showTypeFilter: boolean
  setShowTypeFilter: React.Dispatch<React.SetStateAction<boolean>>
  actionCounts?: Record<string, number>
  selectedActionCount?: number

  totalCount?: number

  showAmountFilter: boolean
  setShowAmountFilter: React.Dispatch<React.SetStateAction<boolean>>
  activeAmountFilter: { min?: number; max?: number } | null
  amountLabel: string | null
  amountPreset: string | null
  setAmountPreset: (p: string | null) => void
  minAmount: string
  setMinAmount: (v: string) => void
  maxAmount: string
  setMaxAmount: (v: string) => void
  handleAmountPresetSelect: (presetId: string) => void
  handleApplyAmountFilter: () => void
  handleResetAmountFilter: () => void

  showValueFilter: boolean
  setShowValueFilter: React.Dispatch<React.SetStateAction<boolean>>
  activeValueFilter: { min?: number; max?: number } | null
  valueLabel: string | null
  valuePreset: string | null
  setValuePreset: (p: string | null) => void
  minValue: string
  setMinValue: (v: string) => void
  maxValue: string
  setMaxValue: (v: string) => void
  handleValuePresetSelect: (presetId: string) => void
  handleApplyValueFilter: () => void
  handleResetValueFilter: () => void

  showRecipientFilter: boolean
  setShowRecipientFilter: React.Dispatch<React.SetStateAction<boolean>>
  activeRecipientFilter: string | null
  recipientSearch: string
  setRecipientSearch: (v: string) => void
  handleApplyRecipientFilter: () => void
  handleResetRecipientFilter: () => void

  showTimeFilter: boolean
  setShowTimeFilter: React.Dispatch<React.SetStateAction<boolean>>
  activeTimeFilter: { from?: number; to?: number } | null
  timeLabel: string | null
  timePreset: string | null
  setTimePreset?: (p: string | null) => void
  handleTimePresetSelect: (presetId: string) => void
  fromDate: string
  setFromDate: (v: string) => void
  toDate: string
  setToDate: (v: string) => void
  activePickerTarget: 'from' | 'to' | null
  setActivePickerTarget: React.Dispatch<React.SetStateAction<'from' | 'to' | null>>
  handleApplyTimeFilter: () => void
  handleResetTimeFilter: () => void
  formatDisplayDate: (isoStr: string) => string

  activeFilterCount: number
  onClearAllFilters: () => void
}

function truncateLabel(value: string, maxLen = 14): string {
  return value.length > maxLen ? `${value.slice(0, maxLen)}…` : value
}

export function HistoryFilterToolbar({
  isMainnet = false,
  searchTerm,
  setSearchTerm,
  showNetworkFilter,
  setShowNetworkFilter,
  activeNetworkFilters,
  onToggleNetworkFilter,
  onClearNetworkFilters,
  availableNetworks,
  networkCounts,
  selectedNetworkCount,
  activeActionFilters,
  onToggleActionFilter,
  onClearActionFilters,
  showTypeFilter,
  setShowTypeFilter,
  actionCounts,
  selectedActionCount,
  totalCount = 0,
  showAmountFilter,
  setShowAmountFilter,
  activeAmountFilter,
  amountLabel,
  amountPreset,
  setAmountPreset,
  minAmount,
  setMinAmount,
  maxAmount,
  setMaxAmount,
  handleAmountPresetSelect,
  handleApplyAmountFilter,
  handleResetAmountFilter,
  showValueFilter,
  setShowValueFilter,
  activeValueFilter,
  valueLabel,
  valuePreset,
  setValuePreset,
  minValue,
  setMinValue,
  maxValue,
  setMaxValue,
  handleValuePresetSelect,
  handleApplyValueFilter,
  handleResetValueFilter,
  showRecipientFilter,
  setShowRecipientFilter,
  activeRecipientFilter,
  recipientSearch,
  setRecipientSearch,
  handleApplyRecipientFilter,
  handleResetRecipientFilter,
  showTimeFilter,
  setShowTimeFilter,
  activeTimeFilter,
  timeLabel,
  timePreset,
  setTimePreset,
  handleTimePresetSelect,
  fromDate,
  setFromDate,
  toDate,
  setToDate,
  activePickerTarget,
  setActivePickerTarget,
  handleApplyTimeFilter,
  handleResetTimeFilter,
  formatDisplayDate,
  activeFilterCount,
  onClearAllFilters,
}: HistoryFilterToolbarProps) {
  const [networkSearch, setNetworkSearch] = useState('')
  const [actionSearch, setActionSearch] = useState('')

  // Each popover owns its focus handoff, Escape handling and Tab trap.
  const networkFilterRef = usePopoverA11y(showNetworkFilter, () => setShowNetworkFilter(false))
  const typeFilterRef = usePopoverA11y(showTypeFilter, () => setShowTypeFilter(false))
  const amountFilterRef = usePopoverA11y(showAmountFilter, () => setShowAmountFilter(false))
  const valueFilterRef = usePopoverA11y(showValueFilter, () => setShowValueFilter(false))
  const recipientFilterRef = usePopoverA11y(showRecipientFilter, () => setShowRecipientFilter(false))
  const timeFilterRef = usePopoverA11y(showTimeFilter, () => setShowTimeFilter(false))

  const closeAllExcept = (
    keep: 'network' | 'type' | 'amount' | 'value' | 'recipient' | 'time'
  ) => {
    if (keep !== 'network') setShowNetworkFilter(false)
    if (keep !== 'type') setShowTypeFilter(false)
    if (keep !== 'amount') setShowAmountFilter(false)
    if (keep !== 'value') setShowValueFilter(false)
    if (keep !== 'recipient') setShowRecipientFilter(false)
    if (keep !== 'time') setShowTimeFilter(false)
    setActivePickerTarget(null)
  }

  return (
    <div className="relative z-40 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 px-4 sm:px-5 py-3.5 rounded-t-2xl border-b border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/35 filter-popover-container">
      {/* Left: Filter pills + Clear */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Network Filter Pill */}
        <div className="relative">
          <button
            type="button"
            data-testid="history-filter-trigger-network"
            aria-label="Filter by Network"
            aria-haspopup="dialog"
            aria-expanded={showNetworkFilter}
            aria-controls="history-network-filter"
            onClick={(e) => {
              e.stopPropagation()
              closeAllExcept('network')
              setShowNetworkFilter((prev) => !prev)
            }}
            className={getFilterPillClass(activeNetworkFilters.length > 0)}
          >
            <Filter
              size={12}
              className={activeNetworkFilters.length > 0 ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'}
              aria-hidden="true"
            />
            <span>
              Network{activeNetworkFilters.length > 0 ? ` (${activeNetworkFilters.length})` : ''}
            </span>
            <ChevronDown
              size={12}
              className={`transition-transform duration-150 ${showNetworkFilter ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {showNetworkFilter && (() => {
            const q = networkSearch.trim().toLowerCase()
            const visibleNetworks = (
              q
                ? availableNetworks.filter(
                    (net) => net.name.toLowerCase().includes(q) || net.id.toLowerCase().includes(q)
                  )
                : [...availableNetworks]
            ).sort((a, b) => {
              const diff = (networkCounts?.[b.id] ?? 0) - (networkCounts?.[a.id] ?? 0)
              return diff !== 0 ? diff : a.name.localeCompare(b.name)
            })
            const selectedTxCount =
              activeNetworkFilters.length > 0
                ? (selectedNetworkCount ?? 0)
                : totalCount

            return (
              <div
                ref={networkFilterRef}
                id="history-network-filter"
                role="dialog"
                aria-label="Network filter"
                tabIndex={-1}
                onClick={(e) => e.stopPropagation()}
                className={`absolute left-0 top-full mt-2 w-80 max-w-[calc(100vw-32px)] overflow-hidden z-50 ${POPOVER_PANEL_CLASS}`}
              >
                {/* Search header */}
                <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[var(--v2-border)]">
                  <Search size={14} className="shrink-0 text-[var(--v2-ink-subtle)]" aria-hidden="true" />
                  <input
                    type="text"
                    value={networkSearch}
                    onChange={(e) => setNetworkSearch(e.target.value)}
                    placeholder="Search for network"
                    autoFocus
                    className="w-full bg-transparent text-base sm:text-sm text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] focus:outline-none"
                  />
                  {networkSearch && (
                    <button
                      type="button"
                      aria-label="Clear network search"
                      onClick={() => setNetworkSearch('')}
                      className="text-[var(--v2-ink-subtle)] hover:text-[var(--v2-ink)] cursor-pointer v2-focus-ring rounded-sm"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>

                {/* Network rows */}
                <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                  {visibleNetworks.length === 0 ? (
                    <div className="px-3 py-3 text-xs text-center text-[var(--v2-ink-subtle)]">
                      No networks found
                    </div>
                  ) : (
                    visibleNetworks.map((net) => {
                      const checked =
                        activeNetworkFilters.includes(net.id) || activeNetworkFilters.includes(net.rawKey)
                      const count = networkCounts?.[net.id] ?? 0
                      return (
                        <button
                          key={net.id}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => onToggleNetworkFilter(net.id)}
                          className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl text-sm transition-colors cursor-pointer text-left v2-focus-ring ${
                            checked
                              ? 'bg-[var(--v2-accent-soft)]/70 text-[var(--v2-ink)]'
                              : 'text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <CheckboxSquare checked={checked} />
                            <ChainIcon
                              chainKeyOrIconId={net.id}
                              size={20}
                              className="w-5 h-5 rounded-full object-contain shrink-0"
                            />
                            <span className="truncate font-medium">{net.name}</span>
                          </span>
                          <span className="text-xs font-mono v2-tabular text-[var(--v2-ink-subtle)] shrink-0">
                            {count}
                          </span>
                        </button>
                      )
                    })
                  )}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/40 text-xs">
                  <span className="v2-tabular text-[var(--v2-ink-muted)]">
                    {selectedTxCount} {selectedTxCount === 1 ? 'transaction' : 'transactions'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setNetworkSearch('')
                      onClearNetworkFilters()
                    }}
                    disabled={activeNetworkFilters.length === 0 && !networkSearch}
                    className={CLEAR_TEXT_BUTTON_CLASS}
                  >
                    Clear
                  </button>
                </div>
              </div>
            )
          })()}
        </div>

        {/* Action Filter Pill */}
        <div className="relative">
          <button
            type="button"
            data-testid="history-filter-trigger-action"
            aria-label="Filter by Action"
            aria-haspopup="dialog"
            aria-expanded={showTypeFilter}
            aria-controls="history-type-filter"
            onClick={(e) => {
              e.stopPropagation()
              closeAllExcept('type')
              setShowTypeFilter((prev) => !prev)
            }}
            className={getFilterPillClass(activeActionFilters.length > 0)}
          >
            <Filter
              size={12}
              className={activeActionFilters.length > 0 ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'}
              aria-hidden="true"
            />
            <span>Action{activeActionFilters.length > 0 ? ` (${activeActionFilters.length})` : ''}</span>
            <ChevronDown
              size={12}
              className={`transition-transform duration-150 ${showTypeFilter ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {showTypeFilter && (() => {
            const actionOptions = isMainnet ? MAINNET_TYPE_OPTIONS : TESTNET_TYPE_OPTIONS
            const q = actionSearch.trim().toLowerCase()
            const visibleActions = (
              q
                ? actionOptions.filter(
                    (t) => t.label.toLowerCase().includes(q) || t.id.toLowerCase().includes(q)
                  )
                : [...actionOptions]
            ).sort((a, b) => {
              const diff = (actionCounts?.[b.id] ?? 0) - (actionCounts?.[a.id] ?? 0)
              return diff !== 0 ? diff : a.label.localeCompare(b.label)
            })
            const selectedTxCount =
              activeActionFilters.length > 0
                ? (selectedActionCount ?? 0)
                : totalCount

            return (
              <div
                ref={typeFilterRef}
                id="history-type-filter"
                role="dialog"
                aria-label="Action filter"
                tabIndex={-1}
                onClick={(e) => e.stopPropagation()}
                className={`absolute left-0 top-full mt-2 w-80 max-w-[calc(100vw-32px)] overflow-hidden z-50 ${POPOVER_PANEL_CLASS}`}
              >
                {/* Search header */}
                <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[var(--v2-border)]">
                  <Search size={14} className="shrink-0 text-[var(--v2-ink-subtle)]" aria-hidden="true" />
                  <input
                    type="text"
                    value={actionSearch}
                    onChange={(e) => setActionSearch(e.target.value)}
                    placeholder="Search for action"
                    autoFocus
                    className="w-full bg-transparent text-base sm:text-sm text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] focus:outline-none"
                  />
                  {actionSearch && (
                    <button
                      type="button"
                      aria-label="Clear action search"
                      onClick={() => setActionSearch('')}
                      className="text-[var(--v2-ink-subtle)] hover:text-[var(--v2-ink)] cursor-pointer v2-focus-ring rounded-sm"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>

                {/* Action rows */}
                <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                  {visibleActions.length === 0 ? (
                    <div className="px-3 py-3 text-xs text-center text-[var(--v2-ink-subtle)]">
                      No actions found
                    </div>
                  ) : (
                    visibleActions.map((t) => {
                      const Icon = t.icon
                      const checked = activeActionFilters.includes(t.id)
                      const count = actionCounts?.[t.id] ?? 0
                      return (
                        <button
                          key={t.id}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => onToggleActionFilter(t.id)}
                          className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl text-sm transition-colors cursor-pointer text-left v2-focus-ring ${
                            checked
                              ? 'bg-[var(--v2-accent-soft)]/70 text-[var(--v2-ink)]'
                              : 'text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <CheckboxSquare checked={checked} />
                            <Icon className="w-4 h-4 text-[var(--v2-accent)] shrink-0" />
                            <span className="truncate font-medium">{t.label}</span>
                          </span>
                          <span className="text-xs font-mono v2-tabular text-[var(--v2-ink-subtle)] shrink-0">
                            {count}
                          </span>
                        </button>
                      )
                    })
                  )}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/40 text-xs">
                  <span className="v2-tabular text-[var(--v2-ink-muted)]">
                    {selectedTxCount} {selectedTxCount === 1 ? 'transaction' : 'transactions'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setActionSearch('')
                      onClearActionFilters()
                    }}
                    disabled={activeActionFilters.length === 0 && !actionSearch}
                    className={CLEAR_TEXT_BUTTON_CLASS}
                  >
                    Clear
                  </button>
                </div>
              </div>
            )
          })()}
        </div>

        {/* Amount Filter Pill */}
        <div className="relative">
          <button
            type="button"
            data-testid="history-filter-trigger-amount"
            aria-label="Filter by Amount"
            aria-haspopup="dialog"
            aria-expanded={showAmountFilter}
            aria-controls="history-amount-filter"
            onClick={(e) => {
              e.stopPropagation()
              closeAllExcept('amount')
              setShowAmountFilter((prev) => !prev)
            }}
            className={getFilterPillClass(Boolean(activeAmountFilter))}
          >
            <Filter
              size={12}
              className={activeAmountFilter ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'}
              aria-hidden="true"
            />
            <span>{activeAmountFilter && amountLabel ? `Amount: ${amountLabel}` : 'Amount'}</span>
            <ChevronDown
              size={12}
              className={`transition-transform duration-150 ${showAmountFilter ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {showAmountFilter && (
            <div
              ref={amountFilterRef}
              id="history-amount-filter"
              role="dialog"
              aria-label="Amount filter"
              tabIndex={-1}
              onClick={(e) => e.stopPropagation()}
              className={`absolute left-0 top-full mt-2 z-50 w-[308px] max-w-[calc(100vw-32px)] overflow-hidden ${POPOVER_PANEL_CLASS}`}
            >
              <div className="p-4 space-y-3">
                <RangeInputPair
                  label="Amount Range"
                  minValue={minAmount}
                  maxValue={maxAmount}
                  onMinChange={(val) => {
                    setMinAmount(val)
                    setAmountPreset(null)
                  }}
                  onMaxChange={(val) => {
                    setMaxAmount(val)
                    setAmountPreset(null)
                  }}
                  onEnter={handleApplyAmountFilter}
                  suffix="USDC"
                  minAriaLabel="Minimum USDC value"
                  maxAriaLabel="Maximum USDC value"
                />

                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: '<10', label: '< 10' },
                    { id: '10-100', label: '10–100' },
                    { id: '100-1000', label: '100–1K' },
                    { id: '>1000', label: '> 1K' },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleAmountPresetSelect(p.id)}
                      aria-pressed={amountPreset === p.id}
                      className={getPresetChipClass(amountPreset === p.id)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/40 text-xs">
                <button
                  type="button"
                  onClick={handleResetAmountFilter}
                  disabled={!activeAmountFilter && !minAmount && !maxAmount}
                  className={CLEAR_TEXT_BUTTON_CLASS}
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={handleApplyAmountFilter}
                  className={APPLY_BUTTON_CLASS}
                >
                  Apply
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Value (USD) Filter Pill */}
        <div className="relative">
          <button
            type="button"
            data-testid="history-filter-trigger-value"
            aria-label="Filter by USD Value"
            aria-haspopup="dialog"
            aria-expanded={showValueFilter}
            aria-controls="history-value-filter"
            onClick={(e) => {
              e.stopPropagation()
              closeAllExcept('value')
              setShowValueFilter((prev) => !prev)
            }}
            className={getFilterPillClass(Boolean(activeValueFilter))}
          >
            <Filter
              size={12}
              className={activeValueFilter ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'}
              aria-hidden="true"
            />
            <span>{activeValueFilter && valueLabel ? `Value: ${valueLabel}` : 'Value'}</span>
            <ChevronDown
              size={12}
              className={`transition-transform duration-150 ${showValueFilter ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {showValueFilter && (
            <div
              ref={valueFilterRef}
              id="history-value-filter"
              role="dialog"
              aria-label="USD value filter"
              tabIndex={-1}
              onClick={(e) => e.stopPropagation()}
              className={`absolute left-0 top-full mt-2 z-50 w-[308px] max-w-[calc(100vw-32px)] overflow-hidden ${POPOVER_PANEL_CLASS}`}
            >
              <div className="p-4 space-y-3">
                <RangeInputPair
                  label="Value (USD)"
                  minValue={minValue}
                  maxValue={maxValue}
                  onMinChange={(val) => {
                    setMinValue(val)
                    setValuePreset(null)
                  }}
                  onMaxChange={(val) => {
                    setMaxValue(val)
                    setValuePreset(null)
                  }}
                  onEnter={handleApplyValueFilter}
                  suffix="$"
                  minAriaLabel="Minimum"
                  maxAriaLabel="Maximum"
                />

                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: '1-100', label: '1–100' },
                    { id: '100-500', label: '100–500' },
                    { id: '500-1000', label: '500–1K' },
                    { id: '>1000', label: '> 1K' },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleValuePresetSelect(p.id)}
                      aria-pressed={valuePreset === p.id}
                      className={getPresetChipClass(valuePreset === p.id)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/40 text-xs">
                <button
                  type="button"
                  onClick={handleResetValueFilter}
                  disabled={!activeValueFilter && !minValue && !maxValue}
                  className={CLEAR_TEXT_BUTTON_CLASS}
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={handleApplyValueFilter}
                  className={APPLY_BUTTON_CLASS}
                >
                  Apply
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Recipient Filter Pill */}
        <div className="relative">
          <button
            type="button"
            data-testid="history-filter-trigger-recipient"
            aria-label="Filter by Recipient Address"
            aria-haspopup="dialog"
            aria-expanded={showRecipientFilter}
            aria-controls="history-recipient-filter"
            onClick={(e) => {
              e.stopPropagation()
              closeAllExcept('recipient')
              setShowRecipientFilter((prev) => !prev)
            }}
            className={getFilterPillClass(Boolean(activeRecipientFilter))}
          >
            <Filter
              size={12}
              className={activeRecipientFilter ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'}
              aria-hidden="true"
            />
            <span>
              {activeRecipientFilter
                ? `Recipient: ${truncateLabel(activeRecipientFilter, 10)}`
                : 'Recipient'}
            </span>
            <ChevronDown
              size={12}
              className={`transition-transform duration-150 ${showRecipientFilter ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {showRecipientFilter && (
            <div
              ref={recipientFilterRef}
              id="history-recipient-filter"
              role="dialog"
              aria-label="Recipient filter"
              tabIndex={-1}
              onClick={(e) => e.stopPropagation()}
              className={`absolute left-0 top-full mt-2 z-50 w-80 max-w-[calc(100vw-32px)] overflow-hidden ${POPOVER_PANEL_CLASS}`}
            >
              {/* Search header */}
              <div className="flex items-center gap-2.5 px-3.5 py-2.5">
                <Search size={14} className="shrink-0 text-[var(--v2-ink-subtle)]" aria-hidden="true" />
                <input
                  type="text"
                  value={recipientSearch}
                  onChange={(e) => setRecipientSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplyRecipientFilter()
                  }}
                  placeholder="Enter 0x... address"
                  aria-label="Recipient address"
                  className="w-full bg-transparent text-base sm:text-sm text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] focus:outline-none font-mono"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                  autoFocus
                />
                {recipientSearch && (
                  <button
                    type="button"
                    onClick={() => setRecipientSearch('')}
                    aria-label="Clear recipient search"
                    className="text-[var(--v2-ink-subtle)] hover:text-[var(--v2-ink)] cursor-pointer v2-focus-ring rounded-sm"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </div>

              {/* Footer */}
              <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/40 text-xs">
                <button
                  type="button"
                  onClick={handleResetRecipientFilter}
                  disabled={!activeRecipientFilter && !recipientSearch}
                  className={CLEAR_TEXT_BUTTON_CLASS}
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={handleApplyRecipientFilter}
                  className={APPLY_BUTTON_CLASS}
                >
                  Apply
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Time Filter Pill */}
        <div className="relative">
          <button
            type="button"
            data-testid="history-filter-trigger-time"
            aria-label="Filter by Time"
            aria-haspopup="dialog"
            aria-expanded={showTimeFilter}
            aria-controls="history-time-filter"
            onClick={(e) => {
              e.stopPropagation()
              closeAllExcept('time')
              setShowTimeFilter((prev) => !prev)
            }}
            className={getFilterPillClass(Boolean(activeTimeFilter))}
          >
            <Filter
              size={12}
              className={activeTimeFilter ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'}
              aria-hidden="true"
            />
            <span>{activeTimeFilter && timeLabel ? `Time: ${timeLabel}` : 'Time'}</span>
            <ChevronDown
              size={12}
              className={`transition-transform duration-150 ${showTimeFilter ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {showTimeFilter && (
            <div
              ref={timeFilterRef}
              id="history-time-filter"
              role="dialog"
              aria-label="Time filter"
              tabIndex={-1}
              onClick={(e) => e.stopPropagation()}
              className={`absolute left-0 sm:left-auto sm:right-0 lg:left-0 lg:right-auto top-full mt-2 z-50 w-[308px] max-w-[calc(100vw-32px)] ${POPOVER_PANEL_CLASS}`}
            >
              <div className="p-4 space-y-3">
                <span className="text-xs font-semibold text-[var(--v2-ink)] block">Time Range</span>

                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: '1h', label: 'Last 1H' },
                    { id: '24h', label: 'Last 24H' },
                    { id: '7d', label: 'Last 7D' },
                    { id: 'first1h', label: 'First 1H' },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleTimePresetSelect(p.id)}
                      aria-pressed={timePreset === p.id}
                      className={getPresetChipClass(timePreset === p.id)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="space-y-2 relative">
                  <div className="relative">
                    <div
                      className={`flex items-center rounded-xl bg-[var(--v2-surface-solid)] border transition-[border-color,box-shadow] duration-150 ${
                        activePickerTarget === 'from'
                          ? 'border-[var(--v2-accent)] ring-2 ring-[var(--v2-accent)]/15'
                          : 'border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)]'
                      }`}
                    >
                      <button
                        type="button"
                        aria-label="Choose from date"
                        aria-expanded={activePickerTarget === 'from'}
                        onClick={() => setActivePickerTarget((prev) => (prev === 'from' ? null : 'from'))}
                        className="flex-1 min-w-0 flex items-center px-2.5 py-1.5 text-left cursor-pointer rounded-xl v2-focus-ring"
                      >
                        <Calendar size={13} className="mr-2 shrink-0 pointer-events-none text-[var(--v2-ink-subtle)]" aria-hidden="true" />
                        <span
                          className={`w-full text-xs v2-tabular select-none truncate ${
                            fromDate ? 'text-[var(--v2-ink)] font-medium' : 'text-[var(--v2-ink-subtle)]'
                          }`}
                        >
                          {fromDate ? formatDisplayDate(fromDate) : 'From date'}
                        </span>
                      </button>
                      {fromDate && (
                        <button
                          type="button"
                          onClick={() => {
                            setFromDate('')
                            setTimePreset?.(null)
                          }}
                          aria-label="Clear from date"
                          className="text-[var(--v2-ink-subtle)] hover:text-[var(--v2-ink)] p-1.5 mr-1 cursor-pointer shrink-0 v2-focus-ring rounded-sm"
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {activePickerTarget === 'from' && (
                      <div className="absolute left-0 top-full mt-2 z-[60] calendar-picker-popover">
                        <CustomCalendarPicker
                          initialDateStr={fromDate}
                          onApply={(isoStr) => {
                            setFromDate(isoStr)
                            setTimePreset?.(null)
                            setActivePickerTarget(null)
                          }}
                          onClear={() => {
                            setFromDate('')
                            setTimePreset?.(null)
                          }}
                          onClose={() => setActivePickerTarget(null)}
                        />
                      </div>
                    )}
                  </div>

                  <div className="relative">
                    <div
                      className={`flex items-center rounded-xl bg-[var(--v2-surface-solid)] border transition-[border-color,box-shadow] duration-150 ${
                        activePickerTarget === 'to'
                          ? 'border-[var(--v2-accent)] ring-2 ring-[var(--v2-accent)]/15'
                          : 'border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)]'
                      }`}
                    >
                      <button
                        type="button"
                        aria-label="Choose to date"
                        aria-expanded={activePickerTarget === 'to'}
                        onClick={() => setActivePickerTarget((prev) => (prev === 'to' ? null : 'to'))}
                        className="flex-1 min-w-0 flex items-center px-2.5 py-1.5 text-left cursor-pointer rounded-xl v2-focus-ring"
                      >
                        <Calendar size={13} className="mr-2 shrink-0 pointer-events-none text-[var(--v2-ink-subtle)]" aria-hidden="true" />
                        <span
                          className={`w-full text-xs v2-tabular select-none truncate ${
                            toDate ? 'text-[var(--v2-ink)] font-medium' : 'text-[var(--v2-ink-subtle)]'
                          }`}
                        >
                          {toDate ? formatDisplayDate(toDate) : 'To date'}
                        </span>
                      </button>
                      {toDate && (
                        <button
                          type="button"
                          onClick={() => {
                            setToDate('')
                            setTimePreset?.(null)
                          }}
                          aria-label="Clear to date"
                          className="text-[var(--v2-ink-subtle)] hover:text-[var(--v2-ink)] p-1.5 mr-1 cursor-pointer shrink-0 v2-focus-ring rounded-sm"
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {activePickerTarget === 'to' && (
                      <div className="absolute left-0 top-full mt-2 z-[60] calendar-picker-popover">
                        <CustomCalendarPicker
                          initialDateStr={toDate}
                          onApply={(isoStr) => {
                            setToDate(isoStr)
                            setTimePreset?.(null)
                            setActivePickerTarget(null)
                          }}
                          onClear={() => {
                            setToDate('')
                            setTimePreset?.(null)
                          }}
                          onClose={() => setActivePickerTarget(null)}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/40 text-xs rounded-b-2xl">
                <button
                  type="button"
                  onClick={handleResetTimeFilter}
                  disabled={!activeTimeFilter && !fromDate && !toDate}
                  className={CLEAR_TEXT_BUTTON_CLASS}
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={handleApplyTimeFilter}
                  className={APPLY_BUTTON_CLASS}
                >
                  Apply
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Clear All Button */}
        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={onClearAllFilters}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold text-[var(--v2-accent-hover)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-accent-soft)] transition-colors cursor-pointer v2-focus-ring"
          >
            <RotateCcw size={11} aria-hidden="true" />
            <span>Clear ({activeFilterCount})</span>
          </button>
        )}
      </div>

      {/* Right: Search Input */}
      <div className="flex items-center gap-2 justify-end">
        <div className="relative flex-1 lg:w-64 lg:flex-none min-w-[180px]">
          <Search
            size={13}
            className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--v2-ink-subtle)]"
            aria-hidden="true"
          />
          <input
            type="text"
            placeholder="Filter hash, address, token..."
            aria-label="Search transactions by hash, address, memo, token, network or type"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-8 pr-7 py-1.5 rounded-full text-base sm:text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 focus:outline-none transition-[border-color,box-shadow] duration-150"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--v2-ink-subtle)] hover:text-[var(--v2-ink)] cursor-pointer v2-focus-ring rounded-sm"
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

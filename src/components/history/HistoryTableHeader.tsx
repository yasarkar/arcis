import React from 'react'
import { Clock, HelpCircle } from 'lucide-react'
import { Tooltip } from '../common/Tooltip'
import { getAriaSort, getSortButtonLabel } from './headerA11y'

export type HistorySortField = 'time' | 'amount' | 'value'
export type HistorySortDirection = 'asc' | 'desc'

export type HistoryFilterType =
  | 'all'
  | 'send'
  | 'swap'
  | 'bridge'
  | 'deposit'
  | 'ai_service'
  | 'pool'
  | 'add_liquidity'
  | 'remove_liquidity'
  | 'harvest'
  | 'earn_deposit'
  | 'earn_withdraw'
  | 'claim_rewards'
  | 'borrow'
  | 'add_collateral'
  | 'repay'
  | 'close_loan'
  | 'memo'

export interface HistoryTableHeaderProps {
  sortField: HistorySortField
  sortDirection: HistorySortDirection
  onSort: (field: HistorySortField) => void

  timeFormat: 'relative' | 'utc'
  onToggleTimeFormat: () => void
}

function SortableHeaderTitle({
  field,
  currentField,
  label,
  children,
}: {
  field: HistorySortField
  currentField: HistorySortField
  label: string
  children?: React.ReactNode
}) {
  const isActive = currentField === field
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center text-[11px] tracking-[0.02em] select-none transition-colors ${
        isActive
          ? 'text-[var(--v2-accent-hover)] font-semibold'
          : 'text-[var(--v2-ink-muted)] font-semibold group-hover/col:text-[var(--v2-ink)]'
      }`}
    >
      {children || label}
    </span>
  )
}

export function HistoryTableHeader({
  sortField,
  sortDirection,
  onSort,
  timeFormat,
  onToggleTimeFormat,
}: HistoryTableHeaderProps) {
  return (
    <thead>
      <tr className="border-b border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/50 text-[11px] tracking-[0.02em] font-semibold text-[var(--v2-ink-muted)]">
        <th scope="col" aria-label="Quick preview" className="px-1.5 py-3 text-center">
          <div className="flex items-center justify-center">
            <Tooltip content="Quick Preview" position="top" portal surface="light">
              <span className="inline-flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] transition-colors cursor-help">
                <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </Tooltip>
          </div>
        </th>

        <th scope="col" className="px-2.5 py-3 text-left whitespace-nowrap">
          <div className="flex items-center justify-start">
            <span>Tx hash</span>
          </div>
        </th>

        <th scope="col" className="px-2 py-3 text-center select-none">
          <div className="flex items-center justify-center">
            <span>Network</span>
          </div>
        </th>

        <th scope="col" className="px-2 py-3 text-left select-none">
          <div className="flex items-center justify-start">
            <span>Action</span>
          </div>
        </th>

        <th
          scope="col"
          aria-sort={getAriaSort('amount', sortField, sortDirection)}
          className="px-2.5 py-3 text-left select-none hover:bg-[var(--v2-accent-soft)]/50 transition-colors group/col"
        >
          <div className="flex items-center justify-start">
            <button
              type="button"
              onClick={() => onSort('amount')}
              title="Sort by Amount"
              aria-label={getSortButtonLabel('Amount', 'amount', sortField, sortDirection)}
              className="inline-flex items-center rounded-md px-0.5 cursor-pointer v2-focus-ring"
            >
              <SortableHeaderTitle field="amount" currentField={sortField} label="Amount">
                Amount
              </SortableHeaderTitle>
            </button>
          </div>
        </th>

        <th
          scope="col"
          aria-sort={getAriaSort('value', sortField, sortDirection)}
          className="px-2.5 py-3 text-left select-none hover:bg-[var(--v2-accent-soft)]/50 transition-colors group/col whitespace-nowrap"
        >
          <div className="flex items-center justify-start">
            <button
              type="button"
              onClick={() => onSort('value')}
              title="Sort by Value (USD)"
              aria-label={getSortButtonLabel('Value (USD)', 'value', sortField, sortDirection)}
              className="inline-flex items-center rounded-md px-0.5 cursor-pointer v2-focus-ring"
            >
              <SortableHeaderTitle field="value" currentField={sortField} label="Value (USD)">
                Value (USD)
              </SortableHeaderTitle>
            </button>
          </div>
        </th>

        <th scope="col" className="px-2.5 py-3 text-left select-none">
          <div className="flex items-center justify-start">
            <span>Recipient</span>
          </div>
        </th>

        <th
          scope="col"
          aria-sort={getAriaSort('time', sortField, sortDirection)}
          className="px-2.5 py-3 text-left select-none hover:bg-[var(--v2-accent-soft)]/50 transition-colors group/col"
        >
          <div className="flex items-center justify-start gap-1.5">
            <button
              type="button"
              onClick={() => onSort('time')}
              title="Sort by Time"
              aria-label={getSortButtonLabel('Time', 'time', sortField, sortDirection)}
              className="inline-flex items-center rounded-md px-0.5 cursor-pointer v2-focus-ring"
            >
              <SortableHeaderTitle field="time" currentField={sortField} label="Time">
                Time
              </SortableHeaderTitle>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onToggleTimeFormat()
              }}
              aria-pressed={timeFormat === 'utc'}
              aria-label={
                timeFormat === 'utc'
                  ? 'Time format: UTC. Switch to relative time'
                  : 'Time format: relative. Switch to UTC'
              }
              title={timeFormat === 'utc' ? 'Switch to relative time' : 'Switch to UTC timestamp'}
              className={
                timeFormat === 'utc'
                  ? 'inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-mono font-semibold text-[var(--v2-accent-hover)] bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/25 hover:border-[var(--v2-border-strong)] transition-[background-color,border-color,color] duration-150 cursor-pointer select-none v2-focus-ring'
                  : 'w-6 h-6 rounded-full flex items-center justify-center transition-[background-color,border-color,color] duration-150 cursor-pointer text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] v2-focus-ring'
              }
            >
              {timeFormat === 'utc' ? 'UTC' : <Clock className="w-3 h-3" aria-hidden="true" />}
            </button>
          </div>
        </th>
      </tr>
    </thead>
  )
}

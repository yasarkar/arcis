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
      className={`inline-flex items-center text-[11px] uppercase tracking-[0.08em] select-none transition-colors ${
        isActive ? 'text-white font-bold' : 'text-slate-400 font-semibold group-hover/col:text-white'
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
      <tr
        className="border-b border-white/[0.08] text-[11px] uppercase tracking-[0.08em] font-semibold text-slate-400"
        style={{
          background: 'rgba(255, 255, 255, 0.02)',
          fontFamily: 'var(--font-app)',
        }}
      >
        <th scope="col" aria-label="Quick preview" className="px-1.5 py-3 text-center">
          <div className="flex items-center justify-center">
            <Tooltip content="Quick Preview" position="top" portal>
              <span className="inline-flex items-center justify-center text-slate-400 hover:text-slate-200 transition-colors cursor-help">
                <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </Tooltip>
          </div>
        </th>

        <th scope="col" className="px-2.5 py-3 text-left whitespace-nowrap">
          <div className="flex items-center justify-start">
            <span>TX HASH</span>
          </div>
        </th>

        <th scope="col" className="px-2 py-3 text-center select-none">
          <div className="flex items-center justify-center">
            <span>NETWORK</span>
          </div>
        </th>

        <th scope="col" className="px-2 py-3 text-left select-none">
          <div className="flex items-center justify-start">
            <span>ACTION</span>
          </div>
        </th>

        <th
          scope="col"
          aria-sort={getAriaSort('amount', sortField, sortDirection)}
          className="px-2.5 py-3 text-left select-none hover:bg-white/[0.04] transition-colors group/col"
        >
          <div className="flex items-center justify-start">
            <button
              type="button"
              onClick={() => onSort('amount')}
              title="Sort by Amount"
              aria-label={getSortButtonLabel('Amount', 'amount', sortField, sortDirection)}
              className="inline-flex items-center rounded-md cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--purple-1)]"
            >
              <SortableHeaderTitle field="amount" currentField={sortField} label="Amount">
                AMOUNT
              </SortableHeaderTitle>
            </button>
          </div>
        </th>

        <th
          scope="col"
          aria-sort={getAriaSort('value', sortField, sortDirection)}
          className="px-2.5 py-3 text-left select-none hover:bg-white/[0.04] transition-colors group/col whitespace-nowrap"
        >
          <div className="flex items-center justify-start">
            <button
              type="button"
              onClick={() => onSort('value')}
              title="Sort by Value (USD)"
              aria-label={getSortButtonLabel('Value (USD)', 'value', sortField, sortDirection)}
              className="inline-flex items-center rounded-md cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--purple-1)]"
            >
              <SortableHeaderTitle field="value" currentField={sortField} label="Value (USD)">
                VALUE (USD)
              </SortableHeaderTitle>
            </button>
          </div>
        </th>

        <th scope="col" className="px-2.5 py-3 text-left select-none">
          <div className="flex items-center justify-start">
            <span>RECIPIENT</span>
          </div>
        </th>

        <th
          scope="col"
          aria-sort={getAriaSort('time', sortField, sortDirection)}
          className="px-2.5 py-3 text-left select-none hover:bg-white/[0.04] transition-colors group/col"
        >
          <div className="flex items-center justify-start gap-1.5">
            <button
              type="button"
              onClick={() => onSort('time')}
              title="Sort by Time"
              aria-label={getSortButtonLabel('Time', 'time', sortField, sortDirection)}
              className="inline-flex items-center rounded-md cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--purple-1)]"
            >
              <SortableHeaderTitle field="time" currentField={sortField} label="Time">
                TIME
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
                  ? 'inline-flex items-center rounded-md text-[11px] uppercase tracking-[0.08em] font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer select-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--purple-1)]'
                  : 'w-6 h-6 rounded-full flex items-center justify-center transition-all cursor-pointer text-slate-400 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.06]'
              }
            >
              {timeFormat === 'utc' ? '(UTC)' : <Clock className="w-3 h-3" />}
            </button>
          </div>
        </th>
      </tr>
    </thead>
  )
}

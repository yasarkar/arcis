import React, { useState, useMemo } from 'react'
import { ChevronDown, Layers } from 'lucide-react'
import type { PoolConfig } from '../../config/poolsConfig'
import type { UserPoolPosition } from '../../hooks/usePoolsData'
import PoolTableRow from './PoolTableRow'

export type SortField = 'liquidity' | 'volume' | 'fees' | 'apr'
export type SortDirection = 'asc' | 'desc'

interface PoolsTableProps {
  pools: (PoolConfig & { userPosition?: UserPoolPosition })[]
  onSelectPool: (pool: PoolConfig, mode?: 'deposit' | 'withdraw' | 'swap') => void
  walletConnected: boolean
  searchQuery?: string
}

export const PoolsTable: React.FC<PoolsTableProps> = ({
  pools,
  onSelectPool,
  walletConnected,
  searchQuery = '',
}) => {
  const [sortField, setSortField] = useState<SortField>('liquidity')
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc')

  const handleHeaderSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortField(field)
      setSortDirection('desc')
    }
  }

  // Sort and filter real pools directly
  const sortedPools = useMemo(() => {
    return [...pools].sort((a, b) => {
      let valA = 0
      let valB = 0

      if (sortField === 'liquidity') {
        valA = a.tvlUsd || 0
        valB = b.tvlUsd || 0
      } else if (sortField === 'volume') {
        valA = a.volume24hUsd || 0
        valB = b.volume24hUsd || 0
      } else if (sortField === 'fees') {
        const rateA = typeof a.feeTierPercent === 'number' && a.feeTierPercent > 0 ? a.feeTierPercent / 100 : 0
        const rateB = typeof b.feeTierPercent === 'number' && b.feeTierPercent > 0 ? b.feeTierPercent / 100 : 0
        valA = (a.volume24hUsd || 0) * rateA
        valB = (b.volume24hUsd || 0) * rateB
      } else if (sortField === 'apr') {
        valA = a.apy
        valB = b.apy
      }

      if (sortDirection === 'desc') {
        return valB - valA
      }
      return valA - valB
    })
  }, [pools, sortField, sortDirection])

  return (
    <div
      className="meridian-glass w-full rounded-2xl overflow-hidden"
      style={{ fontFamily: 'var(--v2-font-sans)' }}
    >
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[700px]">
          {/* ── Table Header Row ── */}
          <thead>
            <tr className="border-b border-[var(--v2-border)] bg-[rgba(244,249,255,0.62)]">
              {/* Pool column */}
              <th className="py-4 pl-5 sm:pl-7 pr-4 text-xs font-semibold text-[var(--v2-ink-muted)] tracking-wide">
                Pool
              </th>

              {/* Liquidity sortable */}
              <th className="py-4 px-4 text-xs font-semibold text-[var(--v2-ink-muted)] tracking-wide">
                <button
                  type="button"
                  onClick={() => handleHeaderSort('liquidity')}
                  className="inline-flex items-center gap-1.5 hover:text-[var(--v2-ink)] transition-colors cursor-pointer rounded-sm v2-focus-ring"
                >
                  <span>Liquidity</span>
                  <ChevronDown
                    size={14}
                    className={`transition-transform duration-200 ${
                      sortField === 'liquidity' && sortDirection === 'asc' ? 'rotate-180 text-[var(--v2-accent)]' : ''
                    } ${sortField === 'liquidity' ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'}`}
                  />
                </button>
              </th>

              {/* 24h Volume sortable */}
              <th className="py-4 px-4 text-xs font-semibold text-[var(--v2-ink-muted)] tracking-wide">
                <button
                  type="button"
                  onClick={() => handleHeaderSort('volume')}
                  className="inline-flex items-center gap-1.5 hover:text-[var(--v2-ink)] transition-colors cursor-pointer rounded-sm v2-focus-ring"
                >
                  <span>24h Volume</span>
                  <ChevronDown
                    size={14}
                    className={`transition-transform duration-200 ${
                      sortField === 'volume' && sortDirection === 'asc' ? 'rotate-180 text-[var(--v2-accent)]' : ''
                    } ${sortField === 'volume' ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'}`}
                  />
                </button>
              </th>

              {/* 24h Fees sortable */}
              <th className="py-4 px-4 text-xs font-semibold text-[var(--v2-ink-muted)] tracking-wide">
                <button
                  type="button"
                  onClick={() => handleHeaderSort('fees')}
                  className="inline-flex items-center gap-1.5 hover:text-[var(--v2-ink)] transition-colors cursor-pointer rounded-sm v2-focus-ring"
                >
                  <span>24h Fees</span>
                  <ChevronDown
                    size={14}
                    className={`transition-transform duration-200 ${
                      sortField === 'fees' && sortDirection === 'asc' ? 'rotate-180 text-[var(--v2-accent)]' : ''
                    } ${sortField === 'fees' ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'}`}
                  />
                </button>
              </th>

              {/* APR column */}
              <th className="py-4 px-4 text-xs font-semibold text-[var(--v2-ink-muted)] tracking-wide text-right">
                <button
                  type="button"
                  onClick={() => handleHeaderSort('apr')}
                  className="inline-flex items-center gap-1.5 hover:text-[var(--v2-ink)] transition-colors cursor-pointer ml-auto rounded-sm v2-focus-ring"
                >
                  <span>APR</span>
                  <ChevronDown
                    size={14}
                    className={`transition-transform duration-200 ${
                      sortField === 'apr' && sortDirection === 'asc' ? 'rotate-180 text-[var(--v2-accent)]' : ''
                    } ${sortField === 'apr' ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'}`}
                  />
                </button>
              </th>

              {/* Action column (blank header) */}
              <th className="py-4 pr-5 sm:pr-7 pl-2 w-10" />
            </tr>
          </thead>

          {/* ── Table Body ── */}
          <tbody className="divide-y divide-[var(--v2-border)]">
            {sortedPools.map((pool) => (
              <PoolTableRow
                key={pool.id}
                pool={pool}
                onSelect={onSelectPool}
                walletConnected={walletConnected}
              />
            ))}
          </tbody>
        </table>
      </div>

      {/* Empty State */}
      {sortedPools.length === 0 && (
        <div className="py-16 px-6 text-center text-[var(--v2-ink-muted)]">
          <Layers size={36} className="mx-auto mb-3 opacity-35 text-[var(--v2-accent)]" />
          <h4 className="text-base font-semibold text-[var(--v2-ink)] mb-1">No Pools Found</h4>
          <p className="text-xs text-[var(--v2-ink-muted)] max-w-sm mx-auto">
            {searchQuery
              ? `No pools matched "${searchQuery}". Try a different token or category.`
              : 'No liquidity pools available currently.'}
          </p>
        </div>
      )}
    </div>
  )
}

export default PoolsTable

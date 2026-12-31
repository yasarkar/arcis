import React from 'react'
import { Search, Calculator, RefreshCw } from 'lucide-react'
import type { PoolCategory } from '../../config/poolsConfig'
import { Tooltip } from '../common/Tooltip'

interface PoolsToolbarProps {
  searchQuery: string
  onSearchChange: (q: string) => void
  activeCategory: PoolCategory | 'all'
  onCategoryChange: (cat: PoolCategory | 'all') => void
  onOpenCalculator?: () => void
  onRefresh?: () => void
  isRefreshing?: boolean
}

export const PoolsToolbar: React.FC<PoolsToolbarProps> = ({
  searchQuery,
  onSearchChange,
  activeCategory,
  onCategoryChange,
  onOpenCalculator,
  onRefresh,
  isRefreshing = false,
}) => {
  const categories: { id: PoolCategory | 'all'; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'liquidity', label: 'Liquidity' },
    { id: 'vault', label: 'Vaults' },
  ]

  return (
    <div className="w-full flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 sm:gap-4 my-6">
      {/* ── Left Side: Full-width / Expanded Search Bar ── */}
      <div className="relative flex-1 min-w-0">
        <Search
          size={16}
          className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--v2-ink-muted)] pointer-events-none"
        />
        <input
          type="text"
          placeholder="Search for pools"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          className="w-full pl-11 pr-4 py-3 sm:py-3.5 rounded-2xl text-sm text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus:border-[var(--v2-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--v2-accent)]/15 transition-[border-color,box-shadow] duration-150"
          style={{ fontFamily: 'var(--v2-font-sans)' }}
        />
      </div>

      {/* ── Right Side Controls & Action Buttons ── */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0 flex-wrap justify-between md:justify-end">
        {/* Category Filters (Pills) */}
        <div className="meridian-glass-quiet flex items-center p-1 rounded-full">
          {categories.map((cat) => {
            const isActive = activeCategory === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => onCategoryChange(cat.id)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-full transition-[background-color,border-color,color,box-shadow] duration-150 cursor-pointer v2-focus-ring ${
                  isActive
                    ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-[var(--v2-accent)]/20 shadow-sm'
                    : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] border border-transparent'
                }`}
              >
                {cat.label}
              </button>
            )
          })}
        </div>

        {/* Quick Calculator Button */}
        {onOpenCalculator && (
          <Tooltip surface="light" content="Yield Calculator" position="bottom" align="center">
            <button
              type="button"
              onClick={onOpenCalculator}
              className="meridian-glass-quiet meridian-glass-interactive p-3 rounded-xl text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-[transform,background-color,border-color,color] duration-150 cursor-pointer active:scale-95 v2-focus-ring"
              aria-label="Calculator"
            >
              <Calculator size={15} />
            </button>
          </Tooltip>
        )}

        {/* Refresh Balances Button */}
        {onRefresh && (
          <Tooltip surface="light" content="Refresh Balances & State" position="bottom" align="center">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="meridian-glass-quiet meridian-glass-interactive p-3 rounded-xl text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-[transform,background-color,border-color,color,opacity] duration-150 cursor-pointer active:scale-95 disabled:opacity-45 v2-focus-ring"
              aria-label="Refresh Pools"
            >
              <RefreshCw size={15} className={isRefreshing ? 'arcis-spin' : ''} />
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  )
}

export default PoolsToolbar

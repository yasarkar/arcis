import { useState, useRef, useEffect } from 'react'
import { ChevronLeft, ChevronRight, ChevronFirst, ChevronLast, ChevronDown } from 'lucide-react'

export interface HistoryPaginationProps {
  totalItems: number
  currentPage: number
  totalPages: number
  onPageChange: (page: number) => void
  pageSize: number
  onPageSizeChange: (size: number) => void
  pageSizeOptions?: number[]
}

const DEFAULT_PAGE_SIZE_OPTIONS = [10, 25, 50, 100]

export function HistoryPagination({
  totalItems,
  currentPage,
  totalPages,
  onPageChange,
  pageSize,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
}: HistoryPaginationProps) {
  const [isPageSizeOpen, setIsPageSizeOpen] = useState(false)
  const pageSizeRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (pageSizeRef.current && !pageSizeRef.current.contains(event.target as Node)) {
        setIsPageSizeOpen(false)
      }
    }
    if (isPageSizeOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isPageSizeOpen])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && isPageSizeOpen) {
        setIsPageSizeOpen(false)
      }
    }
    if (isPageSizeOpen) {
      document.addEventListener('keydown', handleKeyDown)
    }
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isPageSizeOpen])

  if (totalItems <= 0) return null

  // Ensure current pageSize is in the options list if custom
  const options = pageSizeOptions.includes(pageSize)
    ? pageSizeOptions
    : [...pageSizeOptions, pageSize].sort((a, b) => a - b)

  const safeTotalPages = Math.max(totalPages, 1)

  return (
    <div
      className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 sm:px-5 py-3.5 rounded-b-2xl border-t border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/40 text-xs"
    >
      {/* Left: Show [ 10 v ] per page */}
      <div className="flex items-center gap-2 text-xs text-[var(--v2-ink-muted)] font-medium">
        <span>Show</span>
        <div className="relative inline-block" ref={pageSizeRef}>
          <button
            type="button"
            onClick={() => setIsPageSizeOpen((prev) => !prev)}
            aria-label="Rows per page"
            aria-haspopup="listbox"
            aria-expanded={isPageSizeOpen}
            className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)] text-xs font-mono font-medium v2-tabular text-[var(--v2-ink)] transition-[background-color,border-color,color] duration-150 cursor-pointer v2-focus-ring"
            style={{ fontFamily: 'var(--v2-font-mono)' }}
          >
            <span>{pageSize}</span>
            <ChevronDown
              className={`w-3 h-3 text-[var(--v2-ink-muted)] transition-transform duration-150 ${
                isPageSizeOpen ? 'rotate-180 text-[var(--v2-accent)]' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {isPageSizeOpen && (
            <div
              role="listbox"
              aria-label="Select rows per page"
              className="absolute left-0 bottom-full mb-1.5 z-50 min-w-[74px] rounded-xl p-1 bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_18px_40px_-12px_rgba(11,26,51,0.2)] animate-fade-in"
            >
              {options.map((size) => (
                <button
                  key={size}
                  type="button"
                  role="option"
                  aria-selected={pageSize === size}
                  onClick={() => {
                    onPageSizeChange(size)
                    setIsPageSizeOpen(false)
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-mono v2-tabular transition-colors cursor-pointer flex items-center justify-between v2-focus-ring ${
                    pageSize === size
                      ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] font-semibold'
                      : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)]'
                  }`}
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  <span>{size}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <span>per page</span>
      </div>

      {/* Right: [|<] [<] Page X of Y [>] [>|] */}
      <div className="flex items-center gap-1.5 text-xs text-[var(--v2-ink-muted)] font-medium">
        <button
          type="button"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(1)}
          aria-label="First page"
          title="First page"
          className="w-8 h-8 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] flex items-center justify-center transition-[background-color,border-color,color] duration-150 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-[var(--v2-surface-solid)] disabled:hover:border-[var(--v2-border)] disabled:hover:text-[var(--v2-ink-muted)] v2-focus-ring"
        >
          <ChevronFirst className="w-4 h-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(Math.max(currentPage - 1, 1))}
          aria-label="Previous page"
          title="Previous page"
          className="w-8 h-8 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] flex items-center justify-center transition-[background-color,border-color,color] duration-150 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-[var(--v2-surface-solid)] disabled:hover:border-[var(--v2-border)] disabled:hover:text-[var(--v2-ink-muted)] v2-focus-ring"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
        </button>

        <span className="text-xs text-[var(--v2-ink-muted)] font-medium px-2 select-none whitespace-nowrap">
          Page <span className="text-[var(--v2-ink)] font-semibold v2-tabular">{currentPage}</span> of{' '}
          <span className="text-[var(--v2-ink)] font-semibold v2-tabular">{safeTotalPages}</span>
        </span>

        <button
          type="button"
          disabled={currentPage >= safeTotalPages}
          onClick={() => onPageChange(Math.min(currentPage + 1, safeTotalPages))}
          aria-label="Next page"
          title="Next page"
          className="w-8 h-8 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] flex items-center justify-center transition-[background-color,border-color,color] duration-150 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-[var(--v2-surface-solid)] disabled:hover:border-[var(--v2-border)] disabled:hover:text-[var(--v2-ink-muted)] v2-focus-ring"
        >
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          disabled={currentPage >= safeTotalPages}
          onClick={() => onPageChange(safeTotalPages)}
          aria-label="Last page"
          title="Last page"
          className="w-8 h-8 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] flex items-center justify-center transition-[background-color,border-color,color] duration-150 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-[var(--v2-surface-solid)] disabled:hover:border-[var(--v2-border)] disabled:hover:text-[var(--v2-ink-muted)] v2-focus-ring"
        >
          <ChevronLast className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}


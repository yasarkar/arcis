import { AlertTriangle } from 'lucide-react'
import type { CatalogSource } from '../../../services/poolCatalog'

export interface CatalogNoticeProps {
  walletStatus?: 'disconnected' | 'loading' | 'error' | 'ready'
  catalogError?: boolean
  onRefresh?: () => void
  onRetryBalances?: () => void
}

function formatProviderName(name: string, noun: 'vaults' | 'markets'): string {
  if (name === 'Aave') return 'Aave V4'
  if (name === 'Circle') return noun === 'vaults' ? 'Morpho & Veda' : 'Morpho'
  return name
}

export function CatalogSourcesNotice({
  noun,
  sources,
  catalogError,
  isLoading,
  onRefresh,
}: {
  noun: 'vaults' | 'markets'
  sources?: readonly CatalogSource[]
  catalogError?: boolean
  isLoading?: boolean
  onRefresh?: () => void
}) {
  if (catalogError || isLoading || !sources?.length) return null

  const unavailable = sources
    .filter((s) => s.missing.includes(s.name))
    .map((s) => `${formatProviderName(s.name, noun)} ${noun}`)
  const degraded = sources
    .filter(
      (s) =>
        !s.missing.includes(s.name) &&
        (s.missing.includes('unavailable') || s.missing.includes('details'))
    )
    .map((s) => formatProviderName(s.name, noun))

  if (!unavailable.length && !degraded.length) return null

  const parts: string[] = []
  if (unavailable.length > 0) {
    parts.push(`${unavailable.join(' and ')} are temporarily unavailable.`)
  }
  if (degraded.length > 0) {
    parts.push(
      `Showing cached or basic metrics for ${degraded.join(' and ')} — some details are temporarily unavailable.`
    )
  }

  return (
    <div
      role="status"
      data-testid="catalog-sources-notice"
      className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl text-xs bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/28 text-[var(--v2-testnet)]"
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
        <span>{parts.join(' ')}</span>
      </div>
      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--v2-surface-solid)] border border-[var(--v2-testnet)]/30 text-[var(--v2-testnet)] hover:opacity-90 text-xs font-semibold transition-opacity cursor-pointer shrink-0 v2-focus-ring"
        >
          Retry
        </button>
      )}
    </div>
  )
}

export function BalanceNotice({ walletStatus, onRetryBalances }: CatalogNoticeProps) {
  if (walletStatus === 'disconnected') {
    return <p role="status" className="px-4 py-2 text-xs text-[var(--v2-ink-muted)] flex items-center gap-2 flex-wrap">
      <span>Connect a wallet to filter by your assets.</span>
      <button
        type="button"
        className="inline-flex items-center px-2.5 py-1 rounded-full bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] hover:bg-[var(--v2-accent)]/15 border border-[var(--v2-accent)]/20 text-xs font-semibold transition-colors cursor-pointer v2-focus-ring"
        onClick={() => document.querySelector<HTMLButtonElement>('button[aria-label="Connect Wallet"]')?.click()}
      >
        Connect wallet
      </button>
    </p>
  }
  if (walletStatus === 'loading') return <p role="status" className="px-4 py-2 text-xs text-[var(--v2-ink-muted)]">Reading Arc balances…</p>
  if (walletStatus === 'error') {
    return <p role="status" className="px-4 py-2 text-xs text-[var(--v2-testnet)] flex items-center gap-2 flex-wrap">
      <span>Some wallet balances are unavailable.</span>
      <button
        type="button"
        className="inline-flex items-center px-2.5 py-1 rounded-full bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 text-[var(--v2-testnet)] hover:opacity-90 text-xs font-semibold transition-opacity cursor-pointer v2-focus-ring"
        onClick={onRetryBalances}
      >
        Retry balances
      </button>
    </p>
  }
  return null
}

export function CatalogNotice({ catalogError, onRefresh, noun, filtered, clear }: CatalogNoticeProps & {
  noun: string
  filtered: boolean
  clear: () => void
}) {
  return <div role="status" className="p-8 text-center flex flex-col items-center gap-3 text-sm text-[var(--v2-ink-muted)]">
    <span>{catalogError ? 'Could not load ' + noun + '.' : filtered ? 'No ' + noun + ' match your filters.' : 'No ' + noun + ' available on Arc.'}</span>
    <button
      type="button"
      className="meridian-glass-quiet meridian-glass-interactive inline-flex items-center px-4 py-2 rounded-full text-xs font-semibold text-[var(--v2-ink)] transition-[background-color,border-color,color] duration-150 cursor-pointer v2-focus-ring"
      onClick={filtered && !catalogError ? clear : onRefresh}
    >
      {filtered && !catalogError ? 'Clear filters' : 'Refresh'}
    </button>
  </div>
}

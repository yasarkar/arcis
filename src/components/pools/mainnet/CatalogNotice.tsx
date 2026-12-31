export interface CatalogNoticeProps {
  walletStatus?: 'disconnected' | 'loading' | 'error' | 'ready'
  catalogError?: boolean
  onRefresh?: () => void
  onRetryBalances?: () => void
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

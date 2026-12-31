import { Clock, RotateCcw, Wallet } from 'lucide-react'

export interface HistoryEmptyStateProps {
  activeWalletAddress: string
  historyLength: number
  hasActiveFilters: boolean
  fetchError: string | null
  onClearFilters: () => void
  onRetry: () => void
  /** Opens the wallet connect flow. Omitted callers simply get no connect action. */
  onConnectWallet?: () => void
}

/**
 * Shared empty/error panel. The four cases are deliberately distinct — no wallet,
 * unreadable server, no records for this wallet, and filters that matched nothing —
 * because "no transactions" is a very different message from "we could not load it".
 * Each case gets its own heading and its own action: Connect wallet / Retry /
 * Clear filters.
 */
export function HistoryEmptyState({
  activeWalletAddress,
  historyLength,
  hasActiveFilters,
  fetchError,
  onClearFilters,
  onRetry,
  onConnectWallet,
}: HistoryEmptyStateProps) {
  const loadFailed = Boolean(fetchError) && historyLength === 0
  const needsWallet = !activeWalletAddress
  const noRecords = Boolean(activeWalletAddress) && historyLength === 0
  const filteredEmpty = Boolean(activeWalletAddress) && historyLength > 0 && hasActiveFilters

  const heading = needsWallet
    ? 'Connect wallet to view history'
    : loadFailed
    ? 'History unavailable'
    : noRecords
    ? 'No transactions'
    : 'No matches'

  return (
    <div className="flex flex-col items-center justify-center text-center p-6 min-h-[240px]">
      <div
        className={`w-12 h-12 rounded-2xl flex items-center justify-center mb-3.5 ${
          loadFailed
            ? 'bg-[var(--v2-danger-soft)] text-[var(--v2-danger)]'
            : 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent)]'
        }`}
      >
        <Clock className="w-5 h-5" aria-hidden="true" />
      </div>
      <h4 className="text-sm font-semibold text-[var(--v2-ink)]">
        {heading}
      </h4>
      <p className="text-xs text-[var(--v2-ink-muted)] max-w-sm mt-1.5 leading-relaxed">
        {!activeWalletAddress
          ? 'Transactions initiated on this client (Send, Swap, or Cross-chain Bridge) will show up here. Connect your wallet to view your history.'
          : loadFailed
          ? 'Your transaction history could not be loaded. Check your connection and try again.'
          : historyLength === 0
          ? `No completed transactions for ${activeWalletAddress.slice(0, 6)}...${activeWalletAddress.slice(-4)} yet. Settled Send, Swap or Bridge activity will appear here.`
          : 'No transactions match the selected filters.'}
      </p>

      {needsWallet && onConnectWallet && (
        <button
          type="button"
          onClick={onConnectWallet}
          className="meridian-cta-btn mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold text-white bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] shadow-[0_12px_28px_-10px_rgba(11,83,191,0.48)] transition-[transform,background-color,box-shadow] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring"
        >
          <Wallet className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Connect Wallet</span>
        </button>
      )}

      {loadFailed && activeWalletAddress && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold text-[var(--v2-danger)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/35 transition-[background-color,border-color,color] duration-150 cursor-pointer v2-focus-ring"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Retry</span>
        </button>
      )}

      {filteredEmpty && (
        <button
          type="button"
          onClick={onClearFilters}
          className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold text-[var(--v2-accent-hover)] bg-[var(--v2-accent-soft)] hover:bg-[var(--v2-accent)] hover:text-white border border-[var(--v2-accent)]/25 transition-[background-color,border-color,color] duration-150 cursor-pointer v2-focus-ring"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Clear Active Filters</span>
        </button>
      )}
    </div>
  )
}

import { useMemo, useState } from 'react'
import { AlertTriangle, ChevronDown, Layers, Wallet } from 'lucide-react'
import { ChainIcon } from '../common/ChainIcon'
import { CHAIN_META, getChainDisplayName } from '../../config/chainMeta'
import { getGatewaySupportedNetworks } from '../../config/gatewayConfig'
import type { NetworkMode } from '../../config/networks/networkRegistry'
import { useNetworkMode } from '../../context/NetworkModeContext'
import type { GatewayBalance } from '../../hooks/useGatewayBalance'
import { isArcChainKey } from '../../utils/depositFlow'
import { formatPercent, formatUsdcAmount } from '../../utils/formatNumber'

const INITIAL_SHOW = 6

interface AssetDistributionListProps {
  balances: GatewayBalance[]
  total: number
  loading: boolean
  hasError: boolean
  walletAddress: string
  /** Pending (not yet indexed) amounts keyed by originating chain. */
  pendingByChain?: Record<string, number>
  /** Total pending (not yet indexed) deposit amount for the summary strip. */
  pendingDelta?: number
  /** Active network mode (defaults to NetworkModeContext). */
  networkMode?: NetworkMode
  onDeposit: () => void
}

/**
 * Stat strip + unified per-chain Gateway balance breakdown.
 * Feeds the 13 official Circle Gateway testnet networks directly from the Master Network Registry.
 * While the first Gateway response is in flight a skeleton list is rendered instead of a
 * misleading "no deposits" state; on error, stale data is shown honestly.
 */
export default function AssetDistributionList({
  balances,
  total,
  loading,
  hasError,
  walletAddress,
  pendingByChain,
  pendingDelta,
  networkMode,
}: AssetDistributionListProps) {
  const { mode: contextMode } = useNetworkMode()
  const effectiveMode = networkMode ?? contextMode
  const [showAll, setShowAll] = useState(false)

  // 1. Master 13 Gateway networks derived from centralized registry for the active mode
  const supportedNetworks = useMemo(() => getGatewaySupportedNetworks(effectiveMode), [effectiveMode])

  // 2. Merge all 13 supported networks with live balance responses from Gateway
  const all13Balances = useMemo<GatewayBalance[]>(() => {
    const balanceMap = new Map<string, GatewayBalance>()
    for (const b of balances) {
      balanceMap.set(b.chainKey, b)
    }

    const merged: GatewayBalance[] = supportedNetworks.map((net) => {
      const existing = balanceMap.get(net.key)
      if (existing) {
        balanceMap.delete(net.key)
        return {
          ...existing,
          name: net.name || existing.name,
        }
      }
      return {
        domain: net.cctpDomain ?? 0,
        chainKey: net.key,
        name: net.name,
        chainName: net.name,
        balance: '0.00',
        status: 'success' as const,
      }
    })

    // Include any remaining custom rows from test fixtures
    for (const remaining of balanceMap.values()) {
      merged.push(remaining)
    }

    return merged
  }, [supportedNetworks, balances])

  // 3. Sort balances: chains with active funds first (descending), then 0-balance chains (Arc prioritized)
  const sortedBalances = useMemo(() => {
    return [...all13Balances].sort((a, b) => {
      const balA = Number.parseFloat(a.balance || '0')
      const balB = Number.parseFloat(b.balance || '0')
      if (balB !== balA) return balB - balA
      if (isArcChainKey(a.chainKey)) return -1
      if (isArcChainKey(b.chainKey)) return 1
      return a.name.localeCompare(b.name)
    })
  }, [all13Balances])

  const activeChains = sortedBalances.filter(
    (b) => Number.parseFloat(b.balance) > 0 && b.status === 'success'
  ).length

  const topChain = sortedBalances.find(
    (b) => Number.parseFloat(b.balance) > 0 && b.status === 'success'
  )
  const pendingTotal = useMemo(() => {
    if (typeof pendingDelta === 'number' && Number.isFinite(pendingDelta)) {
      return Math.max(0, pendingDelta)
    }
    if (!pendingByChain) return 0
    return Object.values(pendingByChain).reduce((sum, val) => sum + (Number.isFinite(val) && val > 0 ? val : 0), 0)
  }, [pendingDelta, pendingByChain])

  const visibleBalances = showAll ? sortedBalances : sortedBalances.slice(0, INITIAL_SHOW)
  const hasMore = sortedBalances.length > INITIAL_SHOW
  const showSkeleton = Boolean(walletAddress) && loading && balances.length === 0

  return (
    <>
      {/* ── Horizon Specification Strip (non-duplicated signal) ── */}
      {walletAddress && (
        <div
          aria-label="Gateway balance summary"
          className="meridian-glass-bar w-full border-y border-[var(--v2-border)] grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--v2-border)]"
        >
          <div className="px-5 py-4 flex flex-col gap-0.5">
            <span className="text-xs font-medium text-[var(--v2-ink-muted)]">Funded chains</span>
            <span className="text-2xl font-semibold tracking-tight text-[var(--v2-ink)] v2-tabular">
              <span className={activeChains > 0 ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink)]'}>
                {activeChains}
              </span>
              <span className="text-base font-normal text-[var(--v2-ink-muted)]"> / </span>
              <span className="text-base font-medium text-[var(--v2-ink-muted)]">{supportedNetworks.length}</span>
            </span>
          </div>
          <div className="px-5 py-4 flex flex-col gap-0.5">
            <span className="text-xs font-medium text-[var(--v2-ink-muted)]">Top chain</span>
            <div className="flex items-center gap-2 text-base font-semibold text-[var(--v2-ink)] min-h-[2rem] min-w-0">
              {topChain ? (
                <>
                  <ChainIcon
                    chainKeyOrIconId={topChain.chainKey}
                    name={topChain.name || getChainDisplayName(topChain.chainKey)}
                    size={20}
                    className="rounded-full shrink-0"
                  />
                  <span className="truncate">{topChain.name || getChainDisplayName(topChain.chainKey)}</span>
                </>
              ) : (
                <span className="text-[var(--v2-ink-muted)]">—</span>
              )}
            </div>
          </div>
          <div className="px-5 py-4 flex flex-col gap-0.5">
            <span className="text-xs font-medium text-[var(--v2-ink-muted)]">Pending indexing</span>
            <div className="flex items-center text-base font-semibold min-h-[2rem] v2-tabular">
              {pendingTotal > 0 ? (
                <span className="text-[var(--v2-testnet)]">
                  +{formatUsdcAmount(pendingTotal)} USDC
                </span>
              ) : (
                <span className="text-sm font-medium text-[var(--v2-ink-muted)]">All settled</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Asset Distribution (Meridian primary frosted glass card) ── */}
      <div className="meridian-glass rounded-2xl p-6 sm:p-7">
        <div className="flex items-center justify-between gap-3 flex-wrap pb-5 border-b border-[var(--v2-border)]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] flex items-center justify-center shrink-0">
              <Layers size={17} aria-hidden="true" />
            </div>
            <h2 className="text-base sm:text-lg font-semibold tracking-[-0.02em] text-[var(--v2-ink)] m-0">
              Asset distribution
            </h2>
          </div>
        </div>

        <div className="pt-2">
          {showSkeleton && (
            <>
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={`ub-skeleton-${index}`} className="ub-asset-row" aria-hidden="true">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5">
                      <div className="ub-skeleton" style={{ width: 36, height: 36, borderRadius: '50%' }} />
                      <div className="ub-skeleton" style={{ width: 112, height: 15, borderRadius: 6 }} />
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="ub-skeleton" style={{ width: 72, height: 18, borderRadius: 6 }} />
                      <div className="ub-skeleton" style={{ width: 48, height: 22, borderRadius: 99 }} />
                    </div>
                  </div>
                  <div className="ub-progress-track">
                    <div className="ub-skeleton" style={{ width: '60%', height: '100%', borderRadius: 99 }} />
                  </div>
                </div>
              ))}
              <span className="sr-only" role="status">Loading Gateway balances</span>
            </>
          )}

          {!showSkeleton && walletAddress && hasError && activeChains === 0 && (
            <div className="py-10 px-4 text-center flex flex-col items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[var(--v2-danger-soft)] text-[var(--v2-danger)] flex items-center justify-center">
                <AlertTriangle size={20} aria-hidden="true" />
              </div>
              <p className="text-sm text-[var(--v2-ink-muted)] max-w-[44ch] m-0 leading-relaxed">
                Gateway balance breakdown is temporarily unavailable. Your funds are safe; retry the live sync above.
              </p>
            </div>
          )}

          {!showSkeleton && walletAddress && visibleBalances.map((item, idx) => {
            const meta = CHAIN_META[item.chainKey] || { iconId: 'ethereum', color: '#2775CA', gradient: 'linear-gradient(135deg, #2775CA, #0B53BF)' }
            const balance = Number.parseFloat(item.balance || '0')
            const pct = total > 0 ? (balance / total) * 100 : 0
            const pending = pendingByChain?.[item.chainKey]
            const isZero = balance <= 0

            return (
              <div key={item.chainKey} className="ub-asset-row">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className={`ub-chain-icon ${isZero ? 'opacity-80' : 'opacity-100'}`}>
                      <ChainIcon
                        chainKeyOrIconId={item.chainKey}
                        name={item.name || getChainDisplayName(item.chainKey)}
                        size={36}
                        className="rounded-full overflow-hidden"
                      />
                    </div>
                    <div className="min-w-0 flex flex-col items-start gap-1">
                      <span
                        className={`text-sm font-medium leading-tight whitespace-nowrap overflow-hidden text-ellipsis max-w-full ${
                          isZero ? 'text-[var(--v2-ink-muted)]' : 'text-[var(--v2-ink)]'
                        }`}
                      >
                        {item.name || getChainDisplayName(item.chainKey)}
                      </span>
                      {pending ? (
                        <span
                          className="ub-pending-badge"
                          title={`Circle Gateway is still indexing this ${formatUsdcAmount(pending)} USDC deposit.`}
                        >
                          +{formatUsdcAmount(pending)} USDC pending
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
                    {item.status === 'success' && (
                      <>
                        <div className="flex items-baseline gap-1">
                          <span
                            className={`text-sm sm:text-base font-semibold v2-tabular ${
                              isZero ? 'text-[var(--v2-ink-muted)]' : 'text-[var(--v2-ink)]'
                            }`}
                          >
                            {formatUsdcAmount(balance)}
                          </span>
                          <span className="text-xs font-medium text-[var(--v2-ink-muted)]">
                            USDC
                          </span>
                        </div>
                        <span
                          className={`ub-pct-badge ${
                            isZero
                              ? '!bg-[var(--v2-surface-subtle)] !border-[var(--v2-border)] !text-[var(--v2-ink-muted)]'
                              : ''
                          }`}
                        >
                          {formatPercent(pct)}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {item.status === 'success' && !isZero && (
                  <div className="ub-progress-track" role="presentation">
                    <div
                      className="ub-progress-fill ub-progress-fill-live"
                      style={{
                        width: `${pct}%`,
                        backgroundImage: meta.gradient,
                        ['--ub-bar-color' as string]: meta.color,
                        ['--ub-bar-delay' as string]: `${(idx % 6) * 0.45}s`,
                      }}
                    />
                  </div>
                )}
              </div>
            )
          })}

          {!walletAddress && (
            <div className="py-12 px-4 text-center flex flex-col items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] flex items-center justify-center">
                <Wallet size={22} aria-hidden="true" />
              </div>
              <p className="text-sm font-medium text-[var(--v2-ink-muted)] m-0">
                Connect wallet to view balances
              </p>
            </div>
          )}

          {hasMore && !showSkeleton && walletAddress && (
            <div className="pt-4 mt-2 border-t border-[var(--v2-border)]">
              <button
                type="button"
                onClick={() => setShowAll(prev => !prev)}
                aria-expanded={showAll}
                className="meridian-glass-quiet meridian-glass-btn w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-full text-xs font-semibold text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.99] cursor-pointer v2-focus-ring"
              >
                <span>{showAll ? 'Show less' : `Show all (${sortedBalances.length})`}</span>
                <ChevronDown
                  size={14}
                  aria-hidden="true"
                  className={`transition-transform duration-200 ${showAll ? 'rotate-180' : 'rotate-0'}`}
                />
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  )
}

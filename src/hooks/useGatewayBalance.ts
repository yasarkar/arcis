// src/hooks/useGatewayBalance.ts
//
// React hook for querying the Circle Gateway unified balance.

import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getGatewayBalances,
  type GatewayBalanceItem,
  type GatewayBalanceResponse,
} from '../services/gatewayService'
import {
  getDomainToChainForMode,
  getGatewayChainNamesForMode,
} from '../config/gatewayConfig'
import type { NetworkMode } from '../config/networks/networkRegistry'
import { useNetworkMode } from '../context/NetworkModeContext'
import { getActiveOptimisticDeltas } from '../services/optimisticGatewayTracker'
import { normalizeWalletAddress } from '../utils/address'
import { floorToPlaces } from '../utils/swapAmountUtils'

const EMPTY_PENDING_BY_CHAIN: Record<string, number> = {}
/** Live poll cadence for the unified balance. */
export const GATEWAY_POLL_INTERVAL_MS = 10_000

/** Scopes optimistic pending deltas by environment so testnet and mainnet never bleed into each other. */
export function gatewayPoolIdForMode(mode: NetworkMode): string {
  return mode === 'mainnet' ? 'gateway-settlement-pool:mainnet' : 'gateway-settlement-pool'
}

/**
 * Cache key for the Gateway balance query.
 * Addresses are normalized (trimmed + lowercased) so the connect-time prefetch and every
 * consumer resolve to the same cache entry instead of fetching the same balances twice.
 * Testnet keeps the legacy 2-segment key for backward compatibility; mainnet uses a 3-segment key.
 */
export function gatewayBalancesQueryKey(
  walletAddress: string,
  mode: NetworkMode = 'testnet',
  solanaAddress?: string
): readonly string[] {
  const normalized = normalizeWalletAddress(walletAddress)
  const cleanSol = (solanaAddress || '').trim()
  const base: string[] =
    mode === 'mainnet'
      ? ['gatewayBalances', 'mainnet', normalized]
      : ['gatewayBalances', normalized]
  if (cleanSol) base.push(`sol:${cleanSol}`)
  return base
}

export interface GatewayBalance {
  domain: number
  chainKey: string
  name: string
  chainName?: string
  balance: string
  status: 'success' | 'error' | 'loading'
  error?: string
}

export interface GatewayBalancesData {
  balances: GatewayBalance[]
  totalBalance: string
  /** Net amount pending Circle's indexer (positive for deposits on their way in). */
  pendingDelta: number
  /** Pending amounts keyed by originating chain so rows can label them honestly. */
  pendingByChain: Record<string, number>
}

export async function fetchGatewayBalancesData(
  walletAddress: string,
  mode: NetworkMode = 'testnet',
  solanaAddress?: string
): Promise<GatewayBalancesData> {
  const cleanEvm = walletAddress.trim()
  const cleanSol = (solanaAddress || '').trim()
  if (!cleanEvm && !cleanSol) {
    return {
      balances: [] as GatewayBalance[],
      totalBalance: '0.00',
      pendingDelta: 0,
      pendingByChain: EMPTY_PENDING_BY_CHAIN,
    }
  }
  console.log(
    `[useGatewayBalance] Live fetching ${mode} balance for wallet: ${cleanEvm || cleanSol}${cleanEvm && cleanSol ? ` + sol:${cleanSol}` : ''}`
  )

  const requests: Array<Promise<GatewayBalanceResponse>> = []
  if (cleanEvm) requests.push(getGatewayBalances(cleanEvm, mode))
  if (cleanSol) requests.push(getGatewayBalances(cleanSol, mode))

  const settled = await Promise.allSettled(requests)
  const fulfilled = settled.filter(
    (r): r is PromiseFulfilledResult<GatewayBalanceResponse> => r.status === 'fulfilled'
  )
  if (fulfilled.length === 0) {
    const firstRejected = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    throw firstRejected?.reason || new Error('Gateway balance request failed')
  }

  // Merge balances by domain so EVM (domains != 5) and Solana (domain 5) combine cleanly.
  const byDomain = new Map<number, GatewayBalanceItem>()
  for (const res of fulfilled) {
    for (const item of res.value.balances || []) {
      byDomain.set(item.domain, item)
    }
  }
  const mergedRawBalances = Array.from(byDomain.values())

  const domainToChain = getDomainToChainForMode(mode)
  const chainNames = getGatewayChainNamesForMode(mode)

  const mapped: GatewayBalance[] = mergedRawBalances.map((item: GatewayBalanceItem) => {
    const chainKey = domainToChain[item.domain] || `domain_${item.domain}`
    const displayName = chainNames[chainKey] || `Domain ${item.domain}`
    return {
      domain: item.domain,
      chainKey,
      name: displayName,
      chainName: displayName,
      balance: floorToPlaces(parseFloat(item.balance || '0'), 2).toFixed(2),
      status: 'success' as const,
    }
  })

  const sum = mergedRawBalances.reduce(
    (acc, item) => acc + (parseFloat(item.balance) || 0),
    0
  )

  // Pending deposits/withdrawals that Circle's off-chain indexer has not surfaced yet.
  const poolId = gatewayPoolIdForMode(mode)
  const activeDeltas = [
    ...(cleanEvm ? getActiveOptimisticDeltas(cleanEvm, sum, poolId) : []),
    ...(cleanSol && cleanSol.toLowerCase() !== cleanEvm.toLowerCase()
      ? getActiveOptimisticDeltas(cleanSol, sum, poolId)
      : []),
  ]
  const pendingDelta = activeDeltas.reduce((acc, item) => acc + item.delta, 0)
  const effectiveTotal = Math.max(0, floorToPlaces(sum + pendingDelta, 4))

  // Attribute each pending delta to the chain it happened on so the breakdown stays honest.
  const pendingByChain: Record<string, number> = {}
  for (const item of activeDeltas) {
    if (!item.chainKey || item.delta === 0) continue
    pendingByChain[item.chainKey] = (pendingByChain[item.chainKey] ?? 0) + item.delta
  }
  for (const row of mapped) {
    const pending = pendingByChain[row.chainKey]
    if (!pending) continue
    row.balance = floorToPlaces(Math.max(0, parseFloat(row.balance) + pending), 2).toFixed(2)
  }

  return {
    balances: mapped,
    totalBalance: floorToPlaces(effectiveTotal, 2).toFixed(2),
    pendingDelta,
    pendingByChain,
  }
}

/** One shared list: a new one per render would reset every effect that depends on the balances. */
const NO_BALANCES: GatewayBalance[] = []

export function useGatewayBalance(
  walletAddress: string,
  modeOverride?: NetworkMode,
  solanaAddress?: string
) {
  const queryClient = useQueryClient()
  const { mode: contextMode } = useNetworkMode()
  const mode = modeOverride ?? contextMode
  const normalizedAddress = normalizeWalletAddress(walletAddress)
  const cleanSolanaAddress = (solanaAddress || '').trim()
  const queryKey = useMemo(
    () => gatewayBalancesQueryKey(normalizedAddress, mode, cleanSolanaAddress || undefined),
    [normalizedAddress, mode, cleanSolanaAddress]
  )

  const {
    data,
    isLoading,
    isFetching,
    error: queryError,
    refetch,
    dataUpdatedAt,
  } = useQuery({
    queryKey,
    queryFn: () =>
      fetchGatewayBalancesData(normalizedAddress, mode, cleanSolanaAddress || undefined),
    enabled: Boolean(normalizedAddress || cleanSolanaAddress),
    staleTime: 5_000, // 5 seconds fresh cache for live updates
    refetchInterval: GATEWAY_POLL_INTERVAL_MS, // Live poll every 10 seconds
    // Hidden tabs must not poll: React Query skips interval ticks while the document is
    // hidden and resumes automatically once it is visible again (focusManager reads
    // document.visibilityState). Keep this explicit — switching to a
    // `document.hidden ? false : interval` callback would clear the timer for good, because
    // the app disables refetchOnWindowFocus globally.
    refetchIntervalInBackground: false,
    gcTime: 1000 * 60 * 5, // 5 minutes garbage collection
  })

  return {
    balances: data?.balances ?? NO_BALANCES,
    totalBalance: data?.totalBalance || '0.00',
    loading: isLoading,
    isFetching,
    /** True once a successful Gateway response has been received (stale data is kept on refresh errors). */
    hasData: data !== undefined,
    error: queryError ? (queryError as Error).message : null,
    /** Epoch ms of the last successful Gateway fetch; lets callers couple their own refreshes to the poll. */
    dataUpdatedAt,
    /** Net optimistic amount still waiting for Circle's indexer (positive for pending deposits). */
    pendingDelta: data?.pendingDelta ?? 0,
    /** Per-chain pending amounts so rows can be labeled honestly instead of crediting another chain. */
    pendingByChain: data?.pendingByChain ?? EMPTY_PENDING_BY_CHAIN,
    refresh: () => {
      queryClient.invalidateQueries({ queryKey })
      return refetch()
    },
  }
}
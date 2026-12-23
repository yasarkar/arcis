// src/hooks/useBorrowMarkets.ts
// React Query hooks for Circle App Kit Borrow markets and user loans on Arc Mainnet.

import { useCallback, useMemo, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  fetchBorrowLoans,
  fetchBorrowMarkets,
  type BorrowLoan,
  type BorrowMarket,
} from '../services/borrowService'
import { normalizeWalletAddress } from '../utils/address'

const EMPTY_MARKETS: BorrowMarket[] = []
const EMPTY_LOANS: BorrowLoan[] = []
const AUTO_REFRESH_INTERVAL_MS = 60_000
const MANUAL_BYPASS_COOLDOWN_MS = 15_000

export function borrowMarketsQueryKey(chain: 'Arc' = 'Arc') {
  return ['borrowMarkets', 'mainnet', chain] as const
}

export function borrowLoansQueryKey(walletAddress: string, chain: 'Arc' = 'Arc') {
  return ['borrowLoans', 'mainnet', chain, normalizeWalletAddress(walletAddress)] as const
}

export function useBorrowMarkets(walletAddress: string, enabled = true) {
  const normalizedWallet = normalizeWalletAddress(walletAddress)
  const marketsKey = useMemo(() => borrowMarketsQueryKey('Arc'), [])
  const loansKey = useMemo(() => borrowLoansQueryKey(normalizedWallet, 'Arc'), [normalizedWallet])
  const forceRefreshRef = useRef(false)
  const lastForceRefreshAtRef = useRef(0)

  const marketsQuery = useQuery({
    queryKey: marketsKey,
    queryFn: () => {
      const shouldForce = forceRefreshRef.current
      forceRefreshRef.current = false
      return fetchBorrowMarkets('Arc', shouldForce)
    },
    enabled,
    staleTime: 30_000,
    gcTime: 1000 * 60 * 5,
    refetchInterval: AUTO_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: false,
  })

  const loansQuery = useQuery({
    queryKey: loansKey,
    queryFn: () => fetchBorrowLoans(normalizedWallet, 'Arc'),
    enabled: enabled && Boolean(normalizedWallet),
    staleTime: 15_000,
    gcTime: 1000 * 60 * 5,
    refetchInterval: AUTO_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: false,
  })

  const markets = marketsQuery.data ?? EMPTY_MARKETS
  const loans = loansQuery.data ?? EMPTY_LOANS
  const activeLoans = useMemo(() => loans.filter((l) => l.status === 'active'), [loans])

  const refresh = useCallback(async () => {
    const now = Date.now()
    if (now - lastForceRefreshAtRef.current >= MANUAL_BYPASS_COOLDOWN_MS) {
      forceRefreshRef.current = true
      lastForceRefreshAtRef.current = now
    }
    try {
      await Promise.allSettled([
        marketsQuery.refetch(),
        normalizedWallet ? loansQuery.refetch() : Promise.resolve(),
      ])
    } finally {
      forceRefreshRef.current = false
    }
  }, [normalizedWallet, marketsQuery, loansQuery])

  return {
    markets,
    loans,
    activeLoans,
    isLoadingMarkets: marketsQuery.isLoading,
    isFetchingMarkets: marketsQuery.isFetching,
    isLoadingLoans: loansQuery.isLoading,
    lastUpdatedAt: marketsQuery.dataUpdatedAt || null,
    error: marketsQuery.error ? (marketsQuery.error as Error).message : null,
    refresh,
  }
}

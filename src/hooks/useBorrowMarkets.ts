// src/hooks/useBorrowMarkets.ts
// React Query hooks for Circle App Kit Borrow markets and user loans on Arc Mainnet.

import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  fetchBorrowLoans,
  fetchBorrowMarkets,
  type BorrowLoan,
  type BorrowMarket,
} from '../services/borrowService'
import { normalizeWalletAddress } from '../utils/address'

const EMPTY_MARKETS: BorrowMarket[] = []
const EMPTY_LOANS: BorrowLoan[] = []

export function borrowMarketsQueryKey(chain: 'Arc' = 'Arc') {
  return ['borrowMarkets', 'mainnet', chain] as const
}

export function borrowLoansQueryKey(walletAddress: string, chain: 'Arc' = 'Arc') {
  return ['borrowLoans', 'mainnet', chain, normalizeWalletAddress(walletAddress)] as const
}

export function useBorrowMarkets(walletAddress: string, enabled = true) {
  const queryClient = useQueryClient()
  const normalizedWallet = normalizeWalletAddress(walletAddress)
  const marketsKey = useMemo(() => borrowMarketsQueryKey('Arc'), [])
  const loansKey = useMemo(() => borrowLoansQueryKey(normalizedWallet, 'Arc'), [normalizedWallet])

  const marketsQuery = useQuery({
    queryKey: marketsKey,
    queryFn: () => fetchBorrowMarkets('Arc'),
    enabled,
    staleTime: 30_000,
    gcTime: 1000 * 60 * 5,
  })

  const loansQuery = useQuery({
    queryKey: loansKey,
    queryFn: () => fetchBorrowLoans(normalizedWallet, 'Arc'),
    enabled: enabled && Boolean(normalizedWallet),
    staleTime: 15_000,
    gcTime: 1000 * 60 * 5,
  })

  const markets = marketsQuery.data ?? EMPTY_MARKETS
  const loans = loansQuery.data ?? EMPTY_LOANS
  const activeLoans = useMemo(() => loans.filter((l) => l.status === 'active'), [loans])

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: marketsKey })
    if (normalizedWallet) {
      await queryClient.invalidateQueries({ queryKey: loansKey })
    }
    await Promise.allSettled([
      marketsQuery.refetch(),
      normalizedWallet ? loansQuery.refetch() : Promise.resolve(),
    ])
  }, [queryClient, marketsKey, loansKey, normalizedWallet, marketsQuery, loansQuery])

  return {
    markets,
    loans,
    activeLoans,
    isLoadingMarkets: marketsQuery.isLoading,
    isFetchingMarkets: marketsQuery.isFetching,
    isLoadingLoans: loansQuery.isLoading,
    error: marketsQuery.error ? (marketsQuery.error as Error).message : null,
    refresh,
  }
}

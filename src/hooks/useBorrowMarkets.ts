import { usePoolCatalog } from './usePoolCatalog'
// src/hooks/useBorrowMarkets.ts
// React Query hooks for Circle App Kit Borrow markets and user loans on Arc Mainnet.

import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  fetchBorrowLoans,
  fetchBorrowMarkets,
  type BorrowLoan,
  type BorrowMarket,
  type PendingLoanNotice,
} from '../services/borrowService'
import { normalizeWalletAddress } from '../utils/address'

const EMPTY_MARKETS: BorrowMarket[] = []
const EMPTY_LOANS: BorrowLoan[] = []
const EMPTY_PENDING_VERIFICATION: PendingLoanNotice[] = []
const AUTO_REFRESH_INTERVAL_MS = 60_000

export function borrowMarketsQueryKey(chain: 'Arc' = 'Arc') {
  return ['borrowMarkets', 'mainnet', chain] as const
}

export function borrowLoansQueryKey(walletAddress: string, chain: 'Arc' = 'Arc') {
  return ['borrowLoans', 'mainnet', chain, normalizeWalletAddress(walletAddress)] as const
}

export function useBorrowMarkets(walletAddress: string, enabled = true, indexing = false) {
  const client = useQueryClient()
  const normalizedWallet = normalizeWalletAddress(walletAddress)
  const marketsKey = useMemo(() => borrowMarketsQueryKey('Arc'), [])
  const loansKey = useMemo(() => borrowLoansQueryKey(normalizedWallet, 'Arc'), [normalizedWallet])
  const marketsQuery = usePoolCatalog(marketsKey, fetchBorrowMarkets, enabled)

  const loansQuery = useQuery({
    queryKey: loansKey,
    queryFn: async ({ queryKey }) => {
      const data = await fetchBorrowLoans(normalizedWallet, 'Arc')
      if (data.partial && client.getQueryData(queryKey)) throw new Error('Incomplete loan data.')
      return data
    },
    enabled: enabled && Boolean(normalizedWallet),
    staleTime: 15_000,
    gcTime: 1000 * 60 * 5,
    refetchInterval: indexing ? 15000 : AUTO_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: false,
  })

  const markets = marketsQuery.data ?? EMPTY_MARKETS
  const loans = loansQuery.data ?? EMPTY_LOANS
  const activeLoans = useMemo(() => loans.filter((l) => l.status === 'active'), [loans])

  const refresh = async () => {
    const updated = await marketsQuery.refresh()
    if (!normalizedWallet) return
    await client.invalidateQueries({ queryKey: loansKey })
  }

  return {
    markets,
    loans,
    activeLoans,
    pendingVerification: loansQuery.data?.pendingVerification ?? EMPTY_PENDING_VERIFICATION,
    isLoadingMarkets: marketsQuery.isLoading,
    isFetchingMarkets: marketsQuery.isFetching,
    isLoadingLoans: loansQuery.isLoading,
    personal: { ...loansQuery, partial: Boolean(loansQuery.data?.partial) },
    lastUpdatedAt: marketsQuery.lastUpdatedAt,
    sources: marketsQuery.sources,
    pending: marketsQuery.pending,
    error: marketsQuery.error ? (marketsQuery.error as Error).message : null,
    refresh,
  }
}

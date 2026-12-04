// src/hooks/usePlatformStats.ts
// Reads the protocol-wide paid-call counter that the AI Services hero card shows via TanStack Query.
//
// The shared server value is authoritative: `sessionStorage` (max 60s) only provides initialData
// when fresh, and an `unavailable` server response immediately replaces it so the card shows `—`.

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { PlatformStatsSnapshot } from '../types/x402'
import { X402_PLATFORM_STATS_QUERY_KEY } from '../config/queryKeys'
import {
  fetchPlatformStats,
  platformStatsPollIntervalMs,
  readCachedPlatformStatsEntry,
  subscribeToPlatformCalls,
  type PlatformCallRecordedDetail,
} from '../services/platformStatsClient'

export function usePlatformStats() {
  const queryClient = useQueryClient()
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const initialEntry = useMemo(() => readCachedPlatformStatsEntry(), [])

  const { data, isLoading, refetch } = useQuery<PlatformStatsSnapshot | null>({
    queryKey: X402_PLATFORM_STATS_QUERY_KEY,
    queryFn: async ({ signal }) => {
      const next = await fetchPlatformStats(signal)
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError')
      }
      return next
    },
    ...(initialEntry
      ? {
          initialData: initialEntry.snapshot,
          initialDataUpdatedAt: initialEntry.cachedAt,
        }
      : {}),
    staleTime: 15_000,
    refetchInterval: platformStatsPollIntervalMs(),
    refetchIntervalInBackground: false,
    gcTime: 1000 * 60 * 5,
    retry: 1,
  })

  useEffect(() => {
    const unsubscribe = subscribeToPlatformCalls((detail?: PlatformCallRecordedDetail) => {
      const outcome = detail?.outcome === 'failed' ? 'failed' : 'accepted'
      const serviceId = detail?.serviceId
      queryClient.setQueryData<PlatformStatsSnapshot | null>(
        X402_PLATFORM_STATS_QUERY_KEY,
        (current) => {
          if (!current || current.source === 'unavailable') return current ?? null

          const nextByService = [...current.byService]
          if (serviceId) {
            const idx = nextByService.findIndex((row) => row.serviceId === serviceId)
            const existing = idx >= 0
              ? nextByService[idx]
              : { serviceId, acceptedCalls: 0, settledCalls: 0, failedCalls: 0 }
            const updatedRow = {
              ...existing,
              acceptedCalls: outcome === 'accepted' ? existing.acceptedCalls + 1 : existing.acceptedCalls,
              failedCalls: outcome === 'failed' ? existing.failedCalls + 1 : existing.failedCalls,
            }
            if (idx >= 0) nextByService[idx] = updatedRow
            else nextByService.push(updatedRow)
          }

          const nextByProvider = [...(current.byProvider || [])]
          const lowerProvider = detail?.providerAddress?.toLowerCase()
          if (lowerProvider && /^0x[0-9a-f]{40}$/.test(lowerProvider)) {
            const pIdx = nextByProvider.findIndex((row) => row.providerAddress === lowerProvider)
            const existingProv = pIdx >= 0
              ? nextByProvider[pIdx]
              : { providerAddress: lowerProvider, acceptedCalls: 0, settledCalls: 0, failedCalls: 0, reputationScore: null }
            const nextAccepted = outcome === 'accepted' ? existingProv.acceptedCalls + 1 : existingProv.acceptedCalls
            const nextFailed = outcome === 'failed' ? existingProv.failedCalls + 1 : existingProv.failedCalls
            const total = nextAccepted + nextFailed
            const updatedProv = {
              ...existingProv,
              acceptedCalls: nextAccepted,
              failedCalls: nextFailed,
              reputationScore: total > 0 ? Math.round((nextAccepted / total) * 100) : null,
            }
            if (pIdx >= 0) nextByProvider[pIdx] = updatedProv
            else nextByProvider.push(updatedProv)
          }

          return {
            ...current,
            acceptedCalls: outcome === 'accepted' ? current.acceptedCalls + 1 : current.acceptedCalls,
            byService: nextByService,
            byProvider: nextByProvider,
          }
        }
      )
      // The server writes its own increment inside the same request; a short delayed read replaces
      // the optimistic value with the ledger value instead of stacking on top of it.
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current)
      settleTimerRef.current = setTimeout(() => {
        settleTimerRef.current = null
        void queryClient.invalidateQueries({ queryKey: X402_PLATFORM_STATS_QUERY_KEY })
      }, 1500)
    })

    return () => {
      if (settleTimerRef.current) {
        clearTimeout(settleTimerRef.current)
        settleTimerRef.current = null
      }
      unsubscribe()
    }
  }, [queryClient])

  const refresh = useCallback(async () => {
    await refetch()
  }, [refetch])

  return {
    snapshot: data ?? null,
    isLoading,
    refresh,
  }
}

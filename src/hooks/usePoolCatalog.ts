import { useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { CatalogRows } from '../services/poolCatalog'

export function usePoolCatalog<T>(
  key: readonly string[],
  load: (chain: 'Arc', force: boolean, stage: 'base' | 'details', signal: AbortSignal) => Promise<CatalogRows<T>>,
  enabled: boolean
) {
  const force = useRef(false)
  const lastRefresh = useRef(0)
  const options = {
    staleTime: 30_000,
    gcTime: 300_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    retry: false,
  }
  const base = useQuery({
    ...options, enabled, queryKey: [...key, 'base'],
    queryFn: ({ signal }) => load('Arc', force.current, 'base', signal),
  })
  const detailed = useQuery({
    ...options, enabled: enabled && Boolean(base.data), queryKey: key,
    queryFn: ({ signal }) => load('Arc', force.current, 'details', signal),
  })
  const data = detailed.data ?? base.data
  const sources = data?.sources ?? []
  const times = sources.map(source => source.fetchedAt)
  const lastUpdatedAt = times.length && times.every(time => time != null) ? Math.min(...times) : null
  const refresh = async () => {
    force.current = Date.now() - lastRefresh.current >= 15000
    if (force.current) lastRefresh.current = Date.now()
    try {
      const first = await base.refetch()
      const result = await detailed.refetch()
      return result.data ?? first.data
    } finally {
      force.current = false
    }
  }
  return {
    data, sources, lastUpdatedAt, refresh,
    isLoading: base.isLoading && !data,
    isFetching: base.isFetching || detailed.isFetching,
    error: detailed.error ?? base.error,
    pending: Boolean(base.data && !detailed.data && detailed.isFetching),
  }
}

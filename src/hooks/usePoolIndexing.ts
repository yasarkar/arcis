import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getResilientPublicClient } from '../services/rpc'

type Pending = Record<string, `0x${string}`>
const EMPTY_PENDING: Pending = {}

export function usePoolIndexing(wallet: string, product: 'earn' | 'borrow') {
  const client = useQueryClient()
  const account = wallet.toLowerCase()
  const key = ['poolIndexing', product, account]
  const { data: pending = EMPTY_PENDING } = useQuery<Pending>({
    queryKey: key,
    queryFn: () => client.getQueryData<Pending>(key) ?? EMPTY_PENDING,
    enabled: false,
    staleTime: Infinity,
    gcTime: 300_000,
  })
  const confirmed = (id: string | undefined, hash: string | undefined) => {
    if (!account || !hash) return
    if (id && /^0x[a-f0-9]{64}$/i.test(hash)) {
      client.setQueryData<Pending>(key, old => ({ ...old, [id.toLowerCase()]: hash as `0x${string}` }))
    }
    for (const query of ['earnVaults', 'borrowMarkets', 'earnPositions', 'borrowLoans', 'aaveUserPositions', 'morphoPositionPerformance']) {
      const prefix = [query, 'mainnet', 'Arc']
      if (query !== 'earnVaults' && query !== 'borrowMarkets') prefix.push(account)
      void client.invalidateQueries({ queryKey: prefix, refetchType: 'none' })
    }
  }
  const indexed = (id: string, hash: string) => {
    client.setQueryData<Pending>(key, old => {
      if (!old || old[id] !== hash) return old
      const next = { ...old }
      delete next[id]
      return next
    })
  }
  return { pending, confirmed, indexed }
}

export function useTransactionBlock(hash: `0x${string}`) {
  return useQuery({
    queryKey: ['poolTransactionBlock', hash],
    queryFn: async () => {
      const receipt = await getResilientPublicClient('Arc').getTransactionReceipt({ hash })
      return receipt.blockNumber.toString()
    },
    staleTime: Infinity,
    refetchInterval: query => query.state.data ? false : 15000,
    refetchIntervalInBackground: false,
  })
}

import { useQuery } from '@tanstack/react-query'
import { erc20Abi, formatUnits, type Address } from 'viem'
import { getActiveArcChain } from '../config/networks/networkRegistry'
import { getResilientPublicClient, resilientMulticall } from '../services/rpc'

type Asset = { address: string; decimals: number }
export function useCatalogBalances(wallet: string, connected: boolean, assets: readonly Asset[]) {
  const account = wallet.toLowerCase()
  const tokens = new Map<string, number>()
  let incomplete = false
  for (const asset of assets) {
    const address = asset.address.toLowerCase()
    if (!/^0x[a-f0-9]{40}$/.test(address) || !Number.isInteger(asset.decimals) ||
        asset.decimals < 0 || asset.decimals > 255) {
      incomplete = true
      continue
    }
    tokens.set(address, asset.decimals)
  }
  const entries = [...tokens].sort(([a], [b]) => a.localeCompare(b))
  const chain = getActiveArcChain('mainnet')
  const query = useQuery({
    queryKey: ['poolBalances', chain.id, account, entries],
    enabled: connected && /^0x[a-f0-9]{40}$/.test(account) && entries.length > 0,
    queryFn: async () => {
      const client = getResilientPublicClient(chain.id)
      if (client.chain?.id !== chain.id) throw new Error('Arc Mainnet required.')
      const results = await resilientMulticall<bigint>(client, entries.map(([address]) => ({
        address: address as Address, abi: erc20Abi, functionName: 'balanceOf', args: [account as Address],
      })), { allowFailure: true })
      const balances: Record<string, number> = {}
      entries.forEach(([address, decimals], i) => {
        const result = results[i]
        if (result?.status === 'success' && typeof result.result === 'bigint') {
          balances[address] = Number(formatUnits(result.result, decimals))
        }
      })
      return balances
    },
    staleTime: 15000, refetchInterval: 60000, retry: false,
  })
  const data = query.isError ? {} : query.data ?? {}
  const status = !connected ? 'disconnected' : query.isLoading ? 'loading' :
    query.isError || incomplete || Object.keys(data).length < entries.length ? 'error' : 'ready'
  return { data, status, refetch: query.refetch } as const
}

import { usePoolCatalog } from './usePoolCatalog'
// src/hooks/useEarnVaults.ts
// React Query hooks for Circle App Kit Earn vaults and user positions on Arc Mainnet.

import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  fetchEarnPositionsOnchain,
  fetchEarnVaults,
  type EarnVault,
  type EarnVaultPosition,
} from '../services/earnService'
import { normalizeWalletAddress } from '../utils/address'

const EMPTY_VAULTS: EarnVault[] = []
const EMPTY_POSITIONS: Record<string, EarnVaultPosition> = {}
const AUTO_REFRESH_INTERVAL_MS = 60_000

export function earnVaultsQueryKey(chain: 'Arc' = 'Arc') {
  return ['earnVaults', 'mainnet', chain] as const
}

export function earnPositionsQueryKey(walletAddress: string, chain: 'Arc' = 'Arc') {
  return ['earnPositions', 'mainnet', chain, normalizeWalletAddress(walletAddress)] as const
}

export function useEarnVaults(walletAddress: string, enabled = true, provider?: unknown) {
  const client = useQueryClient()
  const normalizedWallet = normalizeWalletAddress(walletAddress)
  const vaultsKey = useMemo(() => earnVaultsQueryKey('Arc'), [])
  const positionsKey = useMemo(() => earnPositionsQueryKey(normalizedWallet, 'Arc'), [normalizedWallet])
  const vaultsQuery = usePoolCatalog(vaultsKey, fetchEarnVaults, enabled)

  const vaults = vaultsQuery.data ?? EMPTY_VAULTS

  const positionsQuery = useQuery({
    queryKey: [...positionsKey, Boolean(provider), vaults.map(v => v.id ?? v.vaultAddress).sort()],
    queryFn: async ({ queryKey }) => {
      const data = await fetchEarnPositionsOnchain(normalizedWallet, vaults, provider)
      if (data.failedVaults?.length && client.getQueryData(queryKey)) throw new Error('Incomplete vault balances.')
      return data
    },
    enabled: enabled && Boolean(normalizedWallet) && vaults.length > 0,
    staleTime: 15_000,
    gcTime: 1000 * 60 * 5,
    refetchInterval: AUTO_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: false,
  })

  const positions = positionsQuery.data ?? EMPTY_POSITIONS

  const refresh = async () => {
    const updated = await vaultsQuery.refresh()
    if (!normalizedWallet) return
    const ids = (updated ?? vaults).map(v => v.id ?? v.vaultAddress).sort()
    await client.invalidateQueries({ queryKey: [...positionsKey, Boolean(provider), ids], exact: true })
  }

  return {
    vaults,
    positions,
    isLoadingVaults: vaultsQuery.isLoading,
    isFetchingVaults: vaultsQuery.isFetching,
    isLoadingPositions: positionsQuery.isLoading,
    personal: { ...positionsQuery, partial: Boolean(positionsQuery.data?.failedVaults?.length) },
    lastUpdatedAt: vaultsQuery.lastUpdatedAt,
    sources: vaultsQuery.sources,
    pending: vaultsQuery.pending,
    error: vaultsQuery.error ? (vaultsQuery.error as Error).message : null,
    refresh,
  }
}

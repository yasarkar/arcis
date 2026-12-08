// src/hooks/useEarnVaults.ts
// React Query hooks for Circle App Kit Earn vaults and user positions on Arc Mainnet.

import { useCallback, useMemo } from 'react'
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

export function earnVaultsQueryKey(chain: 'Arc' = 'Arc') {
  return ['earnVaults', 'mainnet', chain] as const
}

export function earnPositionsQueryKey(walletAddress: string, chain: 'Arc' = 'Arc') {
  return ['earnPositions', 'mainnet', chain, normalizeWalletAddress(walletAddress)] as const
}

export function useEarnVaults(walletAddress: string, enabled = true) {
  const queryClient = useQueryClient()
  const normalizedWallet = normalizeWalletAddress(walletAddress)
  const vaultsKey = useMemo(() => earnVaultsQueryKey('Arc'), [])
  const positionsKey = useMemo(() => earnPositionsQueryKey(normalizedWallet, 'Arc'), [normalizedWallet])

  const vaultsQuery = useQuery({
    queryKey: vaultsKey,
    queryFn: () => fetchEarnVaults('Arc'),
    enabled,
    staleTime: 30_000,
    gcTime: 1000 * 60 * 5,
  })

  const vaults = vaultsQuery.data ?? EMPTY_VAULTS

  const positionsQuery = useQuery({
    queryKey: [...positionsKey, vaults.length],
    queryFn: () => fetchEarnPositionsOnchain(normalizedWallet, vaults),
    enabled: enabled && Boolean(normalizedWallet) && vaults.length > 0,
    staleTime: 15_000,
    gcTime: 1000 * 60 * 5,
  })

  const positions = positionsQuery.data ?? EMPTY_POSITIONS

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: vaultsKey })
    if (normalizedWallet) {
      await queryClient.invalidateQueries({ queryKey: positionsKey })
    }
    await Promise.allSettled([
      vaultsQuery.refetch(),
      normalizedWallet ? positionsQuery.refetch() : Promise.resolve(),
    ])
  }, [queryClient, vaultsKey, positionsKey, normalizedWallet, vaultsQuery, positionsQuery])

  return {
    vaults,
    positions,
    isLoadingVaults: vaultsQuery.isLoading,
    isFetchingVaults: vaultsQuery.isFetching,
    isLoadingPositions: positionsQuery.isLoading,
    error: vaultsQuery.error ? (vaultsQuery.error as Error).message : null,
    refresh,
  }
}

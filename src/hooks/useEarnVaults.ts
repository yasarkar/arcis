// src/hooks/useEarnVaults.ts
// React Query hooks for Circle App Kit Earn vaults and user positions on Arc Mainnet.

import { useCallback, useMemo, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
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
const MANUAL_BYPASS_COOLDOWN_MS = 15_000

export function earnVaultsQueryKey(chain: 'Arc' = 'Arc') {
  return ['earnVaults', 'mainnet', chain] as const
}

export function earnPositionsQueryKey(walletAddress: string, chain: 'Arc' = 'Arc') {
  return ['earnPositions', 'mainnet', chain, normalizeWalletAddress(walletAddress)] as const
}

export function useEarnVaults(walletAddress: string, enabled = true) {
  const normalizedWallet = normalizeWalletAddress(walletAddress)
  const vaultsKey = useMemo(() => earnVaultsQueryKey('Arc'), [])
  const positionsKey = useMemo(() => earnPositionsQueryKey(normalizedWallet, 'Arc'), [normalizedWallet])
  const forceRefreshRef = useRef(false)
  const lastForceRefreshAtRef = useRef(0)

  const vaultsQuery = useQuery({
    queryKey: vaultsKey,
    queryFn: () => {
      const shouldForce = forceRefreshRef.current
      forceRefreshRef.current = false
      return fetchEarnVaults('Arc', shouldForce)
    },
    enabled,
    staleTime: 30_000,
    gcTime: 1000 * 60 * 5,
    refetchInterval: AUTO_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: false,
  })

  const vaults = vaultsQuery.data ?? EMPTY_VAULTS

  const positionsQuery = useQuery({
    queryKey: [...positionsKey, vaults.length],
    queryFn: () => fetchEarnPositionsOnchain(normalizedWallet, vaults),
    enabled: enabled && Boolean(normalizedWallet) && vaults.length > 0,
    staleTime: 15_000,
    gcTime: 1000 * 60 * 5,
    refetchInterval: AUTO_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: false,
  })

  const positions = positionsQuery.data ?? EMPTY_POSITIONS

  const refresh = useCallback(async () => {
    const now = Date.now()
    if (now - lastForceRefreshAtRef.current >= MANUAL_BYPASS_COOLDOWN_MS) {
      forceRefreshRef.current = true
      lastForceRefreshAtRef.current = now
    }
    try {
      await Promise.allSettled([
        vaultsQuery.refetch(),
        normalizedWallet && vaults.length > 0 ? positionsQuery.refetch() : Promise.resolve(),
      ])
    } finally {
      forceRefreshRef.current = false
    }
  }, [normalizedWallet, vaults.length, vaultsQuery, positionsQuery])

  return {
    vaults,
    positions,
    isLoadingVaults: vaultsQuery.isLoading,
    isFetchingVaults: vaultsQuery.isFetching,
    isLoadingPositions: positionsQuery.isLoading,
    lastUpdatedAt: vaultsQuery.dataUpdatedAt || null,
    error: vaultsQuery.error ? (vaultsQuery.error as Error).message : null,
    refresh,
  }
}

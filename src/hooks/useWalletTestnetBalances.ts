// src/hooks/useWalletTestnetBalances.ts
//
// React hook for querying connected wallet's USDC (and EURC) balances
// across supported EVM testnet RPCs for Gateway deposit.

import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { erc20Abi, formatUnits, type Chain } from 'viem'
import { USDC_ADDRESSES, EURC_ADDRESSES, CIRBTC_ADDRESSES, WETH_ADDRESSES, GATEWAY_CHAIN_NAMES } from '../config/gatewayConfig.js'
import { LEGACY_TOKEN_ADDRESSES, TESTNET_NETWORKS, getNetworksForMode, type NetworkMode } from '../config/networks/networkRegistry.js'
import {
  getResilientPublicClient,
  resilientGetBalance,
  resilientMulticall,
} from '../services/rpc/index.js'
import { normalizeWalletAddress } from '../utils/address.js'
import { floorToPlaces } from '../utils/swapAmountUtils.js'

export function getEvmChainsForMode(networkMode: NetworkMode = 'testnet'): Record<string, Chain> {
  return Object.fromEntries(
    Object.entries(getNetworksForMode(networkMode))
      .filter(([_, net]) => !net.ui?.isSolana)
      .map(([key, net]) => [key, net.viemChain])
  )
}

export const TESTNET_CHAINS: Record<string, Chain> = getEvmChainsForMode('testnet')

export interface WalletNativeBalance {
  symbol: string
  name: string
  amount: string
  decimals: number
  isArcGas: boolean
}

export interface WalletChainBalance {
  chainKey: string
  chainName: string
  usdc: string
  eurc?: string
  cirbtc?: string
  weth?: string
  legacyWeth?: string
  exactTokenBalances?: Partial<Record<string, string>>
  nativeAmount: string
  nativeSymbol: string
  nativeName: string
  nativeToken?: WalletNativeBalance
  loading: boolean
  error?: string
}

export type WalletBalancesRecord = Record<string, WalletChainBalance>

/** Token balances available from the hook. USDC is always fetched; the others can be skipped. */
export type WalletBalanceToken = 'USDC' | 'EURC' | 'cirBTC' | 'WETH'

/**
 * Decimals and display precision for each fetchable token. Balances are floored through
 * `floorToPlaces` (swapAmountUtils) so a displayed value never exceeds the real on-chain amount.
 */
const TOKEN_FORMAT: Record<WalletBalanceToken, { decimals: number; places: number }> = {
  USDC: { decimals: 6, places: 2 },
  EURC: { decimals: 6, places: 2 },
  cirBTC: { decimals: 8, places: 5 },
  WETH: { decimals: 18, places: 4 },
}

/**
 * Cache key for the multi-chain wallet balance query.
 * Addresses are normalized and token subsets are sorted so a connect-time prefetch and every
 * consumer resolve to the same cache entry instead of re-reading the same chains.
 */
export function walletTestnetBalancesQueryKey(
  walletAddress: string,
  tokens?: readonly string[],
  networkMode: NetworkMode = 'testnet',
  chainKeys?: readonly string[]
): readonly unknown[] {
  const normalizedAddress = normalizeWalletAddress(walletAddress)
  const tokenKey = tokens && tokens.length > 0 ? [...tokens].sort().join(',') : null
  const chainKeyPart =
    chainKeys && chainKeys.length > 0
      ? `chains:${Array.from(new Set(chainKeys)).sort().join(',')}`
      : null
  const base: string[] =
    networkMode === 'mainnet'
      ? ['walletTestnetBalances', 'mainnet', normalizedAddress]
      : ['walletTestnetBalances', normalizedAddress]
  if (tokenKey) base.push(tokenKey)
  if (chainKeyPart) base.push(chainKeyPart)
  return base
}

export interface WalletTestnetBalancesOptions {
  /**
   * Optional token subset. USDC is always fetched (it drives deposit validation);
   * passing `['USDC']` (or an empty array) skips the extra EURC/cirBTC/WETH reads.
   */
  tokens?: WalletBalanceToken[]
  /** Optional chain subset (e.g. Gateway EVM chains only); defaults to all EVM chains for the mode. */
  chainKeys?: readonly string[]
  /** Allows callers to lazily fetch only while a flow (e.g. the deposit panel) is active. */
  enabled?: boolean
  /** Runtime network mode (defaults to 'testnet' for backward compatibility). */
  networkMode?: NetworkMode
}

function createInitialBalancesRecord(
  networkMode: NetworkMode = 'testnet',
  chainKeys?: readonly string[]
): WalletBalancesRecord {
  const initialMap: WalletBalancesRecord = {}
  const networks = getNetworksForMode(networkMode)
  const chains = getEvmChainsForMode(networkMode)
  const allowedChains = chainKeys && chainKeys.length > 0 ? new Set(chainKeys) : null
  Object.keys(chains)
    .filter((chainKey) => !allowedChains || allowedChains.has(chainKey))
    .forEach(chainKey => {
    const net = networks[chainKey]
    const isArc = chainKey === 'Arc_Testnet' || chainKey === 'Arc'
    const symbol = isArc ? 'USDC' : (net?.nativeCurrency?.symbol || 'ETH')
    const name = isArc ? 'USDC (Native Gas)' : (net?.nativeCurrency?.name || 'Native Currency')
    initialMap[chainKey] = {
      chainKey,
      chainName: net?.name || chainKey,
      usdc: '0.00',
      eurc: net?.tokens?.EURC ? '0.00' : undefined,
      cirbtc: net?.tokens?.cirBTC ? '0.00000' : undefined,
      weth: net?.tokens?.WETH ? '0.0000' : undefined,
      nativeAmount: '0.0000',
      nativeSymbol: symbol,
      nativeName: name,
      nativeToken: {
        symbol,
        name,
        amount: '0.0000',
        decimals: net?.nativeCurrency?.decimals ?? 18,
        isArcGas: isArc,
      },
      loading: false,
    }
  })
  return initialMap
}

export async function fetchWalletTestnetBalancesData(
  walletAddress: string,
  tokens?: WalletBalanceToken[],
  networkMode: NetworkMode = 'testnet',
  chainKeyFilter?: readonly string[]
): Promise<WalletBalancesRecord> {
  const normalizedAddress = normalizeWalletAddress(walletAddress)
  const readAddress = normalizedAddress as `0x${string}`
  const isAddressValid = Boolean(normalizedAddress && normalizedAddress.startsWith('0x'))
  const wantsToken = (token: WalletBalanceToken) =>
    !tokens || tokens.length === 0 || tokens.includes(token)
  if (!isAddressValid) {
    return createInitialBalancesRecord(networkMode, chainKeyFilter)
  }

  const networks = getNetworksForMode(networkMode)
  const evmChains = getEvmChainsForMode(networkMode)
  const allowedChains =
    chainKeyFilter && chainKeyFilter.length > 0 ? new Set(chainKeyFilter) : null
  const chainKeys = Object.keys(evmChains).filter(
    (key) => !allowedChains || allowedChains.has(key)
  )

  const results = await Promise.allSettled(
    chainKeys.map(async (chainKey) => {
      const netConfig = networks[chainKey]
      const usdcAddress = netConfig?.tokens?.USDC
      const eurcAddress = netConfig?.tokens?.EURC
      const cirbtcAddress = netConfig?.tokens?.cirBTC
      const wethAddress = netConfig?.tokens?.WETH

      if (!usdcAddress) {
        throw new Error(`USDC address missing for ${chainKey}`)
      }

      // Use pooled singleton resilient client with automatic multi-RPC failover
      const client = getResilientPublicClient(chainKey)

      // Batch every requested token read for this chain into a single Multicall3 request.
      const requestedTokens: WalletBalanceToken[] = ['USDC']
      if (eurcAddress && wantsToken('EURC')) requestedTokens.push('EURC')
      if (cirbtcAddress && wantsToken('cirBTC')) requestedTokens.push('cirBTC')
      if (wethAddress && wantsToken('WETH')) requestedTokens.push('WETH')

      const tokenAddresses: Record<WalletBalanceToken, string | undefined> = {
        USDC: usdcAddress,
        EURC: eurcAddress,
        cirBTC: cirbtcAddress,
        WETH: wethAddress,
      }

      // P14: the Sepolia legacy-WETH check rides in the same Multicall3 batch
      // (allowFailure) instead of a standalone readContract — one less RPC per
      // sweep. It keeps try/catch-ignore semantics via the failure-tolerant slot.
      const LEGACY_WETH_ADDRESS = LEGACY_TOKEN_ADDRESSES.sepoliaWeth
      const includeLegacyWeth = chainKey === 'Ethereum_Sepolia'
      const batchedContracts = requestedTokens.map((token) => ({
        address: tokenAddresses[token] as `0x${string}`,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [readAddress],
      }))
      if (includeLegacyWeth) {
        batchedContracts.push({
          address: LEGACY_WETH_ADDRESS as `0x${string}`,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [readAddress],
        })
      }

      // Fetch Native Gas Currency balance independently in parallel
      const isArc = chainKey === 'Arc_Testnet' || chainKey === 'Arc'
      const nativeSymbol = isArc ? 'USDC' : (netConfig?.nativeCurrency?.symbol || 'ETH')
      const nativeName = isArc ? 'USDC (Native Gas)' : (netConfig?.nativeCurrency?.name || 'Native Gas')
      const nativeDecimals = netConfig?.nativeCurrency?.decimals ?? 18
      let nativeFormatted = '0.0000'

      const nativePromise = isArc
        ? Promise.resolve(null)
        : resilientGetBalance(client, { address: readAddress })
            .then((nativeBal) => {
              const rawUnits = parseFloat(formatUnits(nativeBal, nativeDecimals))
              return rawUnits < 0.0001 && rawUnits > 0 ? rawUnits.toFixed(5) : rawUnits.toFixed(4)
            })
            .catch((err) => {
              console.warn(`[useWalletTestnetBalances] Failed to fetch native balance on ${chainKey}:`, err)
              return '0.0000'
            })

      const formatted: Partial<Record<WalletBalanceToken, string>> = {}
      const exactTokenBalances: Partial<Record<WalletBalanceToken, string>> = {}
      let legacyWethFormatted: string | undefined = undefined
      let chainError: string | undefined = undefined

      try {
        const multicallResults = await resilientMulticall<bigint>(
          client,
          batchedContracts,
          { allowFailure: true }
        )

        requestedTokens.forEach((token, index) => {
          const result = multicallResults[index]
          const { decimals, places } = TOKEN_FORMAT[token]
          if (result && result.status === 'success') {
            const exact = formatUnits(result.result, decimals)
            exactTokenBalances[token] = exact
            formatted[token] = floorToPlaces(parseFloat(exact), places).toFixed(places)
            return
          }
          // USDC drives deposit validation: a failed read flags a chain error
          if (token === 'USDC') {
            chainError = result?.error ? String(result.error) : `USDC read failed for ${chainKey}`
            formatted[token] = (0).toFixed(places)
            return
          }
          console.warn(`[useWalletTestnetBalances] Failed to fetch ${token} balance on ${chainKey}:`, result?.error)
          formatted[token] = (0).toFixed(places)
        })

        if (includeLegacyWeth) {
          const legacyResult = multicallResults[multicallResults.length - 1]
          if (legacyResult && legacyResult.status === 'success' && legacyResult.result > 0n) {
            legacyWethFormatted = floorToPlaces(parseFloat(formatUnits(legacyResult.result, 18)), 4).toFixed(4)
          }
        }
      } catch (err: any) {
        console.warn(`[useWalletTestnetBalances] Multicall failed on ${chainKey}:`, err)
        chainError = err?.message || `Token query failed for ${chainKey}`
        requestedTokens.forEach((token) => {
          if (!formatted[token]) {
            formatted[token] = (0).toFixed(TOKEN_FORMAT[token].places)
          }
        })
      }

      const usdcFormatted = (formatted.USDC ?? '0.00') as string
      const eurcFormatted = formatted.EURC
      const cirbtcFormatted = formatted.cirBTC
      const wethFormatted = formatted.WETH

      const nativeRes = await nativePromise
      if (isArc) {
        // On Arc, the native gas IS USDC (unified 1-to-1 balance pool).
        nativeFormatted = usdcFormatted
      } else if (nativeRes !== null) {
        nativeFormatted = nativeRes
      }

      return {
        chainKey,
        usdc: usdcFormatted,
        eurc: eurcFormatted,
        cirbtc: cirbtcFormatted,
        weth: wethFormatted,
        legacyWeth: legacyWethFormatted,
        exactTokenBalances,
        nativeAmount: nativeFormatted,
        nativeSymbol,
        nativeName,
        nativeToken: {
          symbol: nativeSymbol,
          name: nativeName,
          amount: nativeFormatted,
          decimals: nativeDecimals,
          isArcGas: isArc,
        },
        error: chainError,
      }
    })
  )

  const record: WalletBalancesRecord = {}
  results.forEach((res, index) => {
    const chainKey = chainKeys[index]
    const netConfig = networks[chainKey]
    const isArc = chainKey === 'Arc_Testnet' || chainKey === 'Arc'
    const defaultSymbol = isArc ? 'USDC' : (netConfig?.nativeCurrency?.symbol || 'ETH')
    const defaultName = isArc ? 'USDC (Native Gas)' : (netConfig?.nativeCurrency?.name || 'Native Currency')

    if (res.status === 'fulfilled') {
      record[chainKey] = {
        chainKey,
        chainName: netConfig?.name || chainKey,
        usdc: res.value.usdc,
        eurc: res.value.eurc,
        cirbtc: res.value.cirbtc,
        weth: res.value.weth,
        legacyWeth: res.value.legacyWeth,
        exactTokenBalances: res.value.exactTokenBalances,
        nativeAmount: res.value.nativeAmount,
        nativeSymbol: res.value.nativeSymbol,
        nativeName: res.value.nativeName,
        nativeToken: res.value.nativeToken,
        loading: false,
      }
    } else {
      record[chainKey] = {
        chainKey,
        chainName: netConfig?.name || chainKey,
        usdc: '0.00',
        eurc: netConfig?.tokens?.EURC && wantsToken('EURC') ? '0.00' : undefined,
        cirbtc: netConfig?.tokens?.cirBTC && wantsToken('cirBTC') ? '0.00000' : undefined,
        weth: netConfig?.tokens?.WETH && wantsToken('WETH') ? '0.0000' : undefined,
        nativeAmount: '0.0000',
        nativeSymbol: defaultSymbol,
        nativeName: defaultName,
        nativeToken: {
          symbol: defaultSymbol,
          name: defaultName,
          amount: '0.0000',
          decimals: netConfig?.nativeCurrency?.decimals ?? 18,
          isArcGas: isArc,
        },
        loading: false,
        error: res.reason?.message || 'RPC Query Failed',
      }
    }
  })

  return record
}

export function useWalletTestnetBalances(
  walletAddress: string,
  options: WalletTestnetBalancesOptions = {}
) {
  const queryClient = useQueryClient()
  const { tokens, chainKeys, enabled = true, networkMode = 'testnet' } = options
  const normalizedAddress = normalizeWalletAddress(walletAddress)
  const isAddressValid = Boolean(normalizedAddress && normalizedAddress.startsWith('0x'))
  // The default (no token/chain subset) keeps the original two-segment query key so existing
  // prefetches and consumers share the same cache entry.
  const tokenKey = tokens && tokens.length > 0 ? [...tokens].sort().join(',') : null
  const chainKeySignature =
    chainKeys && chainKeys.length > 0 ? Array.from(new Set(chainKeys)).sort().join(',') : null
  const normalizedChainKeys = useMemo(
    () => (chainKeySignature ? chainKeySignature.split(',') : undefined),
    [chainKeySignature]
  )
  const queryKey = useMemo(
    () =>
      walletTestnetBalancesQueryKey(
        normalizedAddress,
        tokenKey ? tokenKey.split(',') : undefined,
        networkMode,
        normalizedChainKeys
      ),
    [normalizedAddress, tokenKey, networkMode, normalizedChainKeys]
  )
  const baseQueryKey = useMemo(
    () => walletTestnetBalancesQueryKey(normalizedAddress, undefined, networkMode),
    [normalizedAddress, networkMode]
  )
  const isSubsetQuery = queryKey.length > baseQueryKey.length
  // A warm full-record fetch (e.g. the connect-time prefetch) already holds every value a
  // token/chain subset needs, so reuse it instead of re-reading the same chains.
  const sharedData = isSubsetQuery
    ? queryClient.getQueryData<WalletBalancesRecord>(baseQueryKey)
    : undefined
  const sharedUpdatedAt = isSubsetQuery
    ? queryClient.getQueryState(baseQueryKey)?.dataUpdatedAt
    : undefined

  const {
    data,
    isLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey,
    queryFn: () =>
      fetchWalletTestnetBalancesData(normalizedAddress, tokens, networkMode, normalizedChainKeys),
    enabled: isAddressValid && enabled,
    staleTime: 15_000, // 15 seconds cache freshness
    gcTime: 1000 * 60 * 5, // 5 minutes retention
    ...(sharedData && sharedUpdatedAt
      ? { initialData: sharedData, initialDataUpdatedAt: sharedUpdatedAt }
      : {}),
  })

  // Stable identities so callers can safely depend on these in effects. Prefix invalidation
  // refreshes every token/chain subset entry for this wallet.
  const refetchWalletBalances = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: baseQueryKey })
    return refetch()
  }, [queryClient, baseQueryKey, refetch])

  /** Marks cached wallet balances stale without triggering a fetch (query may be disabled). */
  const invalidateWalletBalances = useCallback(
    () => queryClient.invalidateQueries({ queryKey: baseQueryKey }),
    [queryClient, baseQueryKey]
  )

  const initialRecord = useMemo(
    () => createInitialBalancesRecord(networkMode, normalizedChainKeys),
    [networkMode, normalizedChainKeys]
  )

  return {
    walletBalances: data || initialRecord,
    loading: isLoading,
    isFetching,
    hasData: data !== undefined,
    refetch: refetchWalletBalances,
    invalidate: invalidateWalletBalances,
  }
}

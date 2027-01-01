import { useQuery } from '@tanstack/react-query'
import { getVerifiedLiveTokenPrices, type TokenPriceMap } from '../services/tokenPriceService'

/**
 * Prices from a live source only, for checks that must not use a built-in fallback. Undefined while
 * they load; a token without a live price is missing from the map.
 */
export function useVerifiedTokenPrices(enabled: boolean): TokenPriceMap | undefined {
  const { data } = useQuery({
    queryKey: ['verifiedTokenPrices'],
    queryFn: () => getVerifiedLiveTokenPrices(),
    enabled,
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  })
  return data
}

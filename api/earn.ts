// api/earn.ts
// Server-side read proxy for Circle App Kit Earn vault discovery (Arc Mainnet).
// Keeps both Circle API keys strictly server-side (App Kit rejects API keys passed from browsers)
// and caches vault listings briefly to stay within Circle rate limits.

import { getCircleApiKey } from './_utils/circleCredentials.js'
import { AppKit } from '@circle-fin/app-kit'
import { apiError, apiSuccess } from './_utils/apiResponse.js'

const CACHE_TTL_MS = 30_000
const ALLOWED_CHAINS = new Set(['Arc', 'Arc_Testnet'])
const ALLOWED_SORT_BY = new Set(['apy', 'tvl', 'name'])

interface CachedVaultsEntry {
  vaults: unknown[]
  totalCount: number
  fetchedAt: number
}

const vaultCache = new Map<string, CachedVaultsEntry>()
let sharedKit: AppKit | null = null

function getKit(): AppKit {
  if (!sharedKit) {
    sharedKit = new AppKit()
  }
  return sharedKit
}

export async function GET(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url)
    const chain = (url.searchParams.get('chain') || 'Arc').trim()
    const asset = (url.searchParams.get('asset') || '').trim().toUpperCase()
    const protocol = (url.searchParams.get('protocol') || '').trim().toUpperCase()
    const sortByRaw = (url.searchParams.get('sortBy') || 'tvl').trim().toLowerCase()
    const forceRefresh = url.searchParams.get('refresh') === 'true'

    if (!ALLOWED_CHAINS.has(chain)) {
      return apiError(`Unsupported Earn chain: ${chain}`, 'UNSUPPORTED_CHAIN', 400)
    }

    const sortBy = (ALLOWED_SORT_BY.has(sortByRaw) ? sortByRaw : 'tvl') as 'apy' | 'tvl' | 'name'
    const cacheKey = `${chain}|${asset}|${protocol}|${sortBy}`
    const now = Date.now()
    const cached = !forceRefresh ? vaultCache.get(cacheKey) : undefined

    if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
      return apiSuccess(
        {
          chain,
          vaults: cached.vaults,
          totalCount: cached.totalCount,
          cached: true,
        },
        200,
        { 'Cache-Control': 'public, max-age=15, stale-while-revalidate=30' }
      )
    }

    const apiKey = getCircleApiKey(chain === 'Arc' ? 'mainnet' : 'testnet')
    const kit = getKit()
    const result = await kit.earn.exploreVaults({
      chain: chain as any,
      ...(asset ? { asset } : {}),
      ...(protocol ? { protocol } : {}),
      sortBy,
      ...(apiKey ? { config: { apiKey } } : {}),
    })

    const vaults = Array.isArray(result?.vaults) ? result.vaults : []
    const totalCount = vaults.length

    vaultCache.set(cacheKey, { vaults, totalCount, fetchedAt: now })

    return apiSuccess(
      {
        chain,
        vaults,
        totalCount,
        cached: false,
      },
      200,
      { 'Cache-Control': 'public, max-age=15, stale-while-revalidate=30' }
    )
  } catch (err: any) {
    return apiError(
      err?.message || 'Failed to fetch Circle Earn vaults.',
      'EARN_VAULTS_FETCH_FAILED',
      502
    )
  }
}

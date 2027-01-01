import { apiError, apiSuccess } from './apiResponse.js'
import { sharedRead, withinBudget, type Snapshot } from './defiRead.js'
import { checkRateLimit } from './rateLimiter.js'
import { extractTrustedClientIp } from './trustedIp.js'

type Provider = (baseOnly: boolean) => Promise<unknown[]>

/** Requests per minute and client. One open Earn or Borrow tab makes about 10. */
const CATALOG_PER_MINUTE = 180
const READS_PER_MINUTE = 120
/** These ask the provider several times per position or vault and are not shared between users. */
const COSTLY_ACTIONS: Record<string, number> = { loans: 30, 'morpho-performance': 30 }

/** The 429 answer when this client asks too often, otherwise null. Runs before any provider call. */
export async function limitPoolRequest(req: Request, product: 'earn' | 'borrow', action: string) {
  const isCatalog = action === 'vaults' || action === 'markets'
  // Unknown actions share one counter, so a made-up name opens no new one.
  const bucket = isCatalog ? 'catalog' : Object.hasOwn(COSTLY_ACTIONS, action) ? action : 'read'
  const max = isCatalog ? CATALOG_PER_MINUTE : COSTLY_ACTIONS[bucket] ?? READS_PER_MINUTE
  const rate = await checkRateLimit(`${product}:${bucket}:${extractTrustedClientIp(req)}`, max, 60_000)
  if (rate.allowed) return null
  const response = apiError('Too many pool requests. Try again shortly.', 'RATE_LIMITED', 429)
  response.headers.set('Retry-After', String(rate.retryAfterSeconds))
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

/**
 * Reads each provider's whole list once for everyone. `keep` narrows one response in memory: a filter
 * in the cache key would let any caller start a new provider read with every new value.
 */
export async function catalog(req: Request, chain: string, field: 'markets' | 'vaults',
  providers: Record<string, Provider>, keep: (row: Record<string, any>) => boolean = () => true) {
  const params = new URL(req.url).searchParams
  const baseOnly = params.get('stage') === 'base'
  const force = params.get('refresh') === 'true'
  const chainId = chain === 'Arc' ? 5042 : 5042002
  const product = field === 'markets' ? 'borrow' : 'earn'
  const prefix = `arcis:defi:v1:${chainId}:${product}:${field}`
  const started = Date.now()
  const entries = Object.entries(providers)
  const work = entries.map(async ([name, provider]) => {
    const load = (base: boolean) => sharedRead(`${prefix}:${name}:${base ? 'base' : 'details'}`, force, async () => {
      const rows = await provider(base)
      if (!rows.length) throw new Error('Empty catalog.')
      return rows
    }, { budget: base ? 2500 : 6500 })
    let snapshot: Snapshot<unknown[]>
    try {
      snapshot = await load(baseOnly)
    } catch {
      if (baseOnly) throw new Error('Catalog unavailable.')
      const base = await load(true)
      snapshot = { ...base, missing: ['details'], attemptedAt: started }
    }
    return snapshot
  })
  const results = await withinBudget(() => Promise.allSettled(work), 12000, false, req.signal)
  const rows: unknown[] = []
  const sources = results.data.map((result, index) => {
    const name = entries[index][0]
    if (result.status === 'rejected') return { name, attemptedAt: started, fetchedAt: null, missing: [name] }
    const { data, attemptedAt, fetchedAt, missing } = result.value
    for (const item of data) {
      const row = item as Record<string, any>
      if (!keep(row)) continue
      const fallbackExpiresAt = fetchedAt && !missing.length ? fetchedAt + 300000 : 0
      const hasRowExpiry = typeof row.priceExpiresAt === 'number'
      if (field === 'vaults') {
        const priceExpiresAt = hasRowExpiry ? row.priceExpiresAt : (name === 'Aave' ? fallbackExpiresAt : 0)
        rows.push({
          ...row,
          priceExpiresAt,
          assetPriceUsd: priceExpiresAt > 0 ? (row.assetPriceUsd ?? null) : null,
        })
      } else {
        const priceExpiresAt = hasRowExpiry ? row.priceExpiresAt : fallbackExpiresAt
        const asset = (token: Record<string, any>) => ({
          ...token,
          priceExpiresAt: typeof token?.priceExpiresAt === 'number'
            ? token.priceExpiresAt
            : (name === 'Aave' ? priceExpiresAt : 0),
        })
        const collateralAsset = asset(row.collateralAsset)
        rows.push({
          ...row,
          priceExpiresAt,
          loanAsset: asset(row.loanAsset),
          collateralAsset,
          collateralAssets: Array.isArray(row.collateralAssets) ? row.collateralAssets.map(asset) : undefined,
          totalCollateralUsd: name === 'Aave'
            ? null
            : (collateralAsset.priceExpiresAt > 0 ? (row.totalCollateralUsd ?? null) : null),
        })
      }
    }
    return { name, attemptedAt, fetchedAt, missing }
  })
  if (!rows.length && sources.some(source => source.missing.length)) {
    return apiError('Catalog unavailable.', 'CATALOG_UNAVAILABLE', 502)
  }
  return apiSuccess({
    chain, [field]: rows, totalCount: rows.length, sources,
    cached: sources.every(source => source.attemptedAt < started),
  }, 200, { 'Cache-Control': 'no-cache' })
}

export async function privateResponse(req: Request, handler: (request: Request) => Promise<Response>) {
  const result = await withinBudget(() => handler(req), 12000, false, req.signal)
    .then(({ data }) => data)
    .catch(() => apiError('Pool request timed out.', 'POOL_TIMEOUT', 504))
  result.headers.set('Cache-Control', 'private, no-store')
  return result
}

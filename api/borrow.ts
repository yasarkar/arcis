// api/borrow.ts
// Server-side read/preview proxy for Circle App Kit Borrow (Arc Mainnet Morpho markets).
// Keeps CIRCLE_API_KEY strictly server-side and caches market listings briefly.

import { AppKit } from '@circle-fin/app-kit'
import { apiError, apiSuccess } from './_utils/apiResponse.js'

const CACHE_TTL_MS = 30_000
const ALLOWED_CHAINS = new Set(['Arc', 'Arc_Testnet'])

interface CachedMarketsEntry {
  markets: unknown[]
  fetchedAt: number
}

const marketCache = new Map<string, CachedMarketsEntry>()
let sharedKit: AppKit | null = null

function getKit(): AppKit {
  if (!sharedKit) {
    sharedKit = new AppKit()
  }
  return sharedKit
}

function getServerCircleApiKey(): string | undefined {
  const key = (process.env.CIRCLE_API_KEY || '').trim()
  return key.length > 0 ? key : undefined
}

export async function GET(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url)
    const action = (url.searchParams.get('action') || 'markets').trim().toLowerCase()
    const chain = (url.searchParams.get('chain') || 'Arc').trim()

    if (!ALLOWED_CHAINS.has(chain)) {
      return apiError(`Unsupported Borrow chain: ${chain}`, 'UNSUPPORTED_CHAIN', 400)
    }

    const apiKey = getServerCircleApiKey()
    const config = apiKey ? { apiKey } : undefined
    const kit = getKit()

    if (action === 'markets') {
      const forceRefresh = url.searchParams.get('refresh') === 'true'
      const now = Date.now()
      const cached = !forceRefresh ? marketCache.get(chain) : undefined
      if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
        return apiSuccess(
          { chain, markets: cached.markets, totalCount: cached.markets.length, cached: true },
          200,
          { 'Cache-Control': 'public, max-age=15, stale-while-revalidate=30' }
        )
      }

      const result = await kit.borrow.exploreMarkets({
        chain: chain as any,
        ...(config ? { config } : {}),
      })
      const markets = Array.isArray(result?.markets) ? result.markets : []
      marketCache.set(chain, { markets, fetchedAt: now })
      return apiSuccess(
        { chain, markets, totalCount: markets.length, cached: false },
        200,
        { 'Cache-Control': 'public, max-age=15, stale-while-revalidate=30' }
      )
    }

    if (action === 'loans') {
      const wallet = (url.searchParams.get('wallet') || '').trim()
      if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) {
        return apiError('Valid EVM wallet address is required.', 'INVALID_WALLET', 400)
      }
      const result = await kit.borrow.getLoans({
        walletAddress: wallet,
        chain: chain as any,
        ...(config ? { config } : {}),
      })
      const loans = Array.isArray((result as any)?.loans) ? (result as any).loans : []
      return apiSuccess({ chain, wallet, loans })
    }

    if (action === 'required-collateral') {
      const marketId = (url.searchParams.get('marketId') || '').trim()
      const borrowAmount = (url.searchParams.get('borrowAmount') || '').trim()
      const targetHf = Number.parseFloat(url.searchParams.get('targetHealthFactor') || '1.5')
      if (!marketId || !borrowAmount || !Number.isFinite(targetHf) || targetHf <= 1) {
        return apiError('Invalid required-collateral parameters.', 'INVALID_PARAMS', 400)
      }
      const quote = await kit.borrow.getRequiredCollateral({
        chain: chain as any,
        marketId,
        borrowAmount,
        targetHealthFactor: targetHf,
        ...(config ? { config } : {}),
      })
      return apiSuccess({ chain, marketId, quote })
    }

    if (action === 'max-borrow') {
      const marketId = (url.searchParams.get('marketId') || '').trim()
      const collateralAmount = (url.searchParams.get('collateralAmount') || '').trim()
      if (!marketId || !collateralAmount) {
        return apiError('Invalid max-borrow parameters.', 'INVALID_PARAMS', 400)
      }
      const quote = await kit.borrow.getMaxBorrow({
        chain: chain as any,
        marketId,
        collateralAmount,
        ...(config ? { config } : {}),
      })
      return apiSuccess({ chain, marketId, quote })
    }

    return apiError(`Unknown Borrow action: ${action}`, 'UNKNOWN_ACTION', 400)
  } catch (err: any) {
    return apiError(
      err?.message || 'Borrow service request failed.',
      'BORROW_SERVICE_FAILED',
      502
    )
  }
}

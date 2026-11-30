// src/services/__tests__/tokenPriceService.test.ts
// Proves fail-closed live oracle verification (#10): paid analytics must never fall back to
// static DEFAULT_TOKEN_PRICES (e.g. EURC = 1.08, WETH = 2500) during upstream outages or throttling.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../redisCacheService.js', () => ({
  redisCache: {
    get: vi.fn(async () => null),
    set: vi.fn(async () => undefined),
  },
}))

import {
  getLiveTokenPrices,
  getVerifiedLiveTokenPrices,
  resetTokenPriceCacheForTests,
} from '../tokenPriceService'

describe('tokenPriceService — fail-closed verified live prices (#10)', () => {
  beforeEach(() => {
    resetTokenPriceCacheForTests()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns an empty map (never static defaults) when both CoinGecko and Binance fail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('upstream timeout')
      })
    )

    const verified = await getVerifiedLiveTokenPrices()
    expect(verified).toEqual({})
    expect(verified.EURC).toBeUndefined()
    expect(verified.USDC).toBeUndefined()
    expect(verified.WETH).toBeUndefined()
    expect(verified.CIRBTC).toBeUndefined()

    // General UI fallback helper remains backward-compatible with static defaults
    const uiFallback = await getLiveTokenPrices()
    expect(uiFallback.USDC).toBe(1)
    expect(uiFallback.EURC).toBe(1.08)
  })

  it('omits unverified EURC/USDC when CoinGecko returns 429 and Binance fallback succeeds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('coingecko.com')) {
          return new Response('rate limited', { status: 429 })
        }
        if (url.includes('symbol=BTCUSDT')) {
          return new Response(JSON.stringify({ symbol: 'BTCUSDT', price: '91234.50' }), { status: 200 })
        }
        if (url.includes('symbol=ETHUSDT')) {
          return new Response(JSON.stringify({ symbol: 'ETHUSDT', price: '3120.25' }), { status: 200 })
        }
        return new Response(null, { status: 404 })
      })
    )

    const verified = await getVerifiedLiveTokenPrices()
    expect(verified.CIRBTC).toBe(91234.5)
    expect(verified.WETH).toBe(3120.25)
    // Binance fallback does not quote EURC or USDC -> must never silently fill static 1.08 / 1.0
    expect(verified.EURC).toBeUndefined()
    expect(verified.USDC).toBeUndefined()
  })

  it('returns only positive symbols explicitly present in a live CoinGecko response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            'usd-coin': { usd: 0.9998 },
            'euro-coin': { usd: 1.1234 },
            ethereum: { usd: 3200 },
          }),
          { status: 200 }
        )
      )
    )

    const verified = await getVerifiedLiveTokenPrices()
    expect(verified.USDC).toBe(0.9998)
    expect(verified.EURC).toBe(1.1234)
    expect(verified.WETH).toBe(3200)
    // Bitcoin was absent from the response -> must not be filled from DEFAULT_TOKEN_PRICES (78500)
    expect(verified.CIRBTC).toBeUndefined()
  })
})

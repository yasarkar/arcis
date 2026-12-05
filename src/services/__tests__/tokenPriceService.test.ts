// src/services/__tests__/tokenPriceService.test.ts
// Proves fail-closed live oracle verification (#10): paid analytics must never fall back to
// static DEFAULT_TOKEN_PRICES (e.g. EURC = 1.08, WETH = 2500) during upstream outages or throttling.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { redisGetMock, redisSetMock } = vi.hoisted(() => ({
  redisGetMock: vi.fn(async (_key: string) => null as unknown),
  redisSetMock: vi.fn(async () => undefined),
}))

vi.mock('../redisCacheService.js', () => ({
  redisCache: {
    get: redisGetMock,
    set: redisSetMock,
  },
}))

import {
  getLiveTokenPrices,
  getPriceFeedStatus,
  getVerifiedLiveTokenPrices,
  isLivePriceAvailable,
  resetTokenPriceCacheForTests,
} from '../tokenPriceService'

describe('tokenPriceService — fail-closed verified live prices (#10)', () => {
  beforeEach(() => {
    resetTokenPriceCacheForTests()
    redisGetMock.mockReset().mockResolvedValue(null)
    redisSetMock.mockReset().mockResolvedValue(undefined)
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

  it('uses DeFiLlama Coins API for EURC/USDC/WETH/CIRBTC when CoinGecko fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('coingecko.com')) {
          return new Response('rate limited', { status: 429 })
        }
        if (url.includes('coins.llama.fi')) {
          return new Response(
            JSON.stringify({
              coins: {
                'coingecko:usd-coin': { price: 1.0001 },
                'coingecko:euro-coin': { price: 1.0912 },
                'coingecko:ethereum': { price: 2950 },
                'coingecko:bitcoin': { price: 88000 },
              },
            }),
            { status: 200 }
          )
        }
        return new Response(null, { status: 404 })
      })
    )

    const prices = await getLiveTokenPrices()
    expect(prices.EURC).toBe(1.0912)
    expect(prices.WETH).toBe(2950)
    expect(prices.CIRBTC).toBe(88000)
    expect(isLivePriceAvailable()).toBe(true)
    expect(getPriceFeedStatus().source).toBe('live_oracle')
    expect(getPriceFeedStatus().provider).toContain('DeFiLlama')
  })

  it('uses timestamped Redis snapshot for UI display during outage while keeping verified lookup fail-closed', async () => {
    const tenMinutesAgo = Date.now() - 10 * 60_000
    redisGetMock.mockImplementation(async (key: string) => {
      if (key === 'arcis:token_prices:last_known:v1') {
        return {
          prices: { EURC: 1.11, WETH: 3100, CIRBTC: 90500, USDC: 1 },
          updatedAt: tenMinutesAgo,
          provider: 'CoinGecko',
        }
      }
      return null
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down')
      })
    )

    // Verified analytics must stay fail-closed
    const verified = await getVerifiedLiveTokenPrices()
    expect(verified).toEqual({})

    // UI price lookup uses the timestamped Redis snapshot rather than static DEFAULT_TOKEN_PRICES
    const uiPrices = await getLiveTokenPrices()
    expect(uiPrices.EURC).toBe(1.11)
    expect(uiPrices.WETH).toBe(3100)
    expect(uiPrices.CIRBTC).toBe(90500)
    expect(isLivePriceAvailable()).toBe(false)
    expect(getPriceFeedStatus()).toEqual({
      source: 'redis_snapshot',
      provider: 'CoinGecko',
      snapshotUpdatedAt: tenMinutesAgo,
    })
  })

  it('ignores expired (>24h) Redis snapshots and reports static_fallback', async () => {
    const twoDaysAgo = Date.now() - 48 * 60 * 60_000
    redisGetMock.mockImplementation(async (key: string) => {
      if (key === 'arcis:token_prices:last_known:v1') {
        return {
          prices: { EURC: 1.19, WETH: 4000, CIRBTC: 99000 },
          updatedAt: twoDaysAgo,
        }
      }
      return null
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down')
      })
    )

    const uiPrices = await getLiveTokenPrices()
    expect(uiPrices.EURC).toBe(1.08)
    expect(getPriceFeedStatus().source).toBe('static_fallback')
  })
})

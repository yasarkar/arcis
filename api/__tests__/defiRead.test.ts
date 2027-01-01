import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { freshArcPrices } from '../../src/services/tokenPriceService'

const storage = vi.hoisted(() => new Map<string, string>())
vi.mock('../_utils/redisStorage.js', () => ({
  kvGet: async (key: string) => storage.get(key) ?? null,
  kvSet: async (key: string, value: string) => storage.set(key, value),
  kvSetIfAbsent: async () => 'acquired',
  kvEval: async () => null,
  getStorageDriver: () => 'redis',
}))

describe('Public pool data', () => {
  beforeEach(() => {
    storage.clear()
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('shares verified prices between independent server instances and excludes old or mismatched prices', async () => {
    const fetch = vi.fn(async (url: string) => Response.json({ data: {
      chain_id: 5042, address: url.split(':').pop()?.split('/')[0], price: 1.01,
      timestamp: String(Math.floor(Date.now() / 1000)), provider: 'test oracle',
    } }))
    vi.stubGlobal('fetch', fetch)
    const request = () => new Request('https://local/api/cache?key=arcis:token_prices:v1&chain=Arc')
    const first = await import('../_routes/cache')
    const one = await (await first.GET(request())).json()
    expect(one.data.USDC).toBe(1.01)
    expect(one.prices[0]).toMatchObject({ source: 'Morpho / test oracle', chainId: 5042, fresh: true })
    vi.resetModules()
    const second = await import('../_routes/cache')
    const two = await (await second.GET(request())).json()
    expect(fetch).toHaveBeenCalledTimes(one.prices.length)
    expect(freshArcPrices(two.prices)).toEqual(one.data)
    const readBrowser = async () => {
      vi.resetModules()
      const { getLiveTokenPrices } = await import('../../src/services/tokenPriceService')
      vi.stubGlobal('fetch', (path: string) => second.GET(new Request(new URL(path, 'https://local'))))
      return getLiveTokenPrices('Arc')
    }
    expect(await readBrowser()).toEqual(one.data)
    expect(await readBrowser()).toEqual(one.data)
    vi.stubGlobal('fetch', fetch)
    vi.setSystemTime(Date.now() + 301000)
    expect(freshArcPrices(one.prices)).toEqual({})
    fetch.mockImplementation(async () => Response.json({ data: { chain_id: 1, price: 100 } }))
    const failed = await (await second.GET(request())).json()
    expect(failed.data).toEqual({})
    expect(failed.prices[0]).toMatchObject({ price: 1.01, fresh: false, fetchedAt: one.prices[0].fetchedAt })
    expect((await first.POST(request())).status).toBe(403)
    expect((await first.DELETE(request())).status).toBe(403)
  })

  it('coalesces concurrent reads, rate limits refresh and retains the last successful provider on failure', async () => {
    const { catalog } = await import('../_utils/defiCatalog')
    const request = () => new Request('https://local/api/borrow?refresh=true&stage=base')
    const Circle = vi.fn(async () => [{ marketId: 'a', total: 123n }])
    const Aave = vi.fn(async () => [{ marketId: 'b' }])
    const read = () => catalog(request(), 'Arc', 'markets', { Circle, Aave })
    const [first, second] = await Promise.all([read(), read()])
    const original = await first.json()
    expect(await second.json()).toMatchObject({ markets: original.markets })
    expect(original.markets[0].total).toBe('123')
    await read()
    expect(Circle).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 16000)
    Circle.mockRejectedValue(new Error('offline'))
    Aave.mockResolvedValue([{ marketId: 'c' }])
    const next = await (await read()).json()
    expect(next.markets).toMatchObject([{ marketId: 'a', total: '123' }, { marketId: 'c' }])
    expect(next.sources[0].fetchedAt).toBe(original.sources[0].fetchedAt)
    expect(next.sources[0].attemptedAt).toBeGreaterThan(next.sources[0].fetchedAt)
    expect(next.sources[0].missing).toHaveLength(1)
  })

  it('keeps personal data and plans private even on failures', async () => {
    const { privateResponse } = await import('../_utils/defiCatalog')
    const req = new Request('https://local/api/borrow?action=loans')
    const response = await privateResponse(req, async () => new Response(null, { status: 502 }))
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('follows cursors and marks repeated or capped pages as incomplete', async () => {
    const { collectPages } = await import('../_utils/defiPages')
    const { withinBudget } = await import('../_utils/defiRead')
    const load = async (cursor?: string) => ({ rows: [cursor ?? 'first'], next: cursor ? null : 'second' })
    expect(await collectPages('Circle', load)).toEqual({ rows: ['first', 'second'], complete: true })
    const repeated = await withinBudget(() => collectPages('Morpho', async () => ({ rows: [1], next: 'same' })), 1000)
    expect(repeated.data.complete).toBe(false)
    expect(repeated.missing).toEqual(['Morpho pagination'])
    expect((await collectPages('Circle', load, 1)).complete).toBe(false)
  })

  it('bounds retries and preserves the caller abort signal', async () => {
    const { defiFetch, withinBudget } = await import('../_utils/defiRead')
    const fetch = vi.fn(async () => new Response(null, { status: 429, headers: { 'Retry-After': '0' } }))
    vi.stubGlobal('fetch', fetch)
    await withinBudget(() => defiFetch('https://local/'), 1000)
    expect(fetch).toHaveBeenCalledTimes(2)
    const abort = new AbortController()
    abort.abort()
    await expect(withinBudget(() => defiFetch('https://local/'), 1000, false, abort.signal)).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('preserves Morpho totalCollateralUsd, per-token priceExpiresAt, verified vault prices, and Aave prices on history failures', async () => {
    const { catalog } = await import('../_utils/defiCatalog')
    const { incomplete } = await import('../_utils/defiRead')
    const { normalizeBorrowMarkets } = await import('../../src/services/borrowService')
    const { normalizeEarnVaults } = await import('../../src/services/earnService')
    const freshUntil = Date.now() + 300_000

    const marketRes = await catalog(
      new Request('https://local/api/borrow?stage=details'),
      'Arc',
      'markets',
      {
        Circle: async () => {
          incomplete('Morpho price')
          return [
            {
              marketId: '0x' + '1'.repeat(64),
              protocol: 'MORPHO',
              loanAsset: { symbol: 'USDC', address: '0x' + '2'.repeat(40), decimals: 6, priceUsd: 1, priceExpiresAt: freshUntil },
              collateralAsset: { symbol: 'cirBTC', address: '0x' + '3'.repeat(40), decimals: 8, priceUsd: 80_000, priceExpiresAt: freshUntil },
              totalCollateralAmount: 2,
              totalCollateralUsd: 160_000,
              borrowApy: 0.02,
              utilization: 0.5,
              liquidity: { amount: '1000', token: 'USDC' },
            },
            {
              marketId: '0x' + '4'.repeat(64),
              protocol: 'MORPHO',
              loanAsset: { symbol: 'USDC', address: '0x' + '2'.repeat(40), decimals: 6, priceUsd: 1, priceExpiresAt: freshUntil },
              collateralAsset: { symbol: 'UNKNOWN', address: '0x' + '5'.repeat(40), decimals: 18, priceUsd: null, priceExpiresAt: 0 },
              totalCollateralAmount: 10,
              totalCollateralUsd: null,
              borrowApy: 0.03,
              utilization: 0.4,
              liquidity: { amount: '500', token: 'USDC' },
            },
          ]
        },
        Aave: async () => {
          incomplete('Aave history')
          return [{
            marketId: 'aave:5042:res1',
            protocol: 'AAVE',
            priceExpiresAt: freshUntil,
            reserveSupplyUsd: 50_000,
            loanAsset: { symbol: 'USDC', address: '0x' + '2'.repeat(40), decimals: 6, priceUsd: 1, priceExpiresAt: freshUntil },
            collateralAsset: { symbol: 'cirBTC', address: '0x' + '3'.repeat(40), decimals: 8, priceUsd: 80_000, priceExpiresAt: freshUntil },
            collateralAssets: [{ symbol: 'cirBTC', address: '0x' + '3'.repeat(40), decimals: 8, priceUsd: 80_000, priceExpiresAt: freshUntil }],
            borrowApy: 0.025,
            utilization: 0.3,
            liquidity: { amount: '100', token: 'USDC' },
          }]
        },
      }
    )
    const marketJson = await marketRes.json()
    const normalizedMarkets = normalizeBorrowMarkets(marketJson.markets)
    expect(normalizedMarkets[0].loanAsset.priceUsd).toBe(1)
    expect(normalizedMarkets[0].collateralAsset.priceUsd).toBe(80_000)
    expect(normalizedMarkets[0].totalCollateralUsd).toBe(160_000)
    expect(normalizedMarkets[1].loanAsset.priceUsd).toBe(1)
    expect(normalizedMarkets[1].collateralAsset.priceUsd).toBeNull()
    expect(normalizedMarkets[1].totalCollateralUsd).toBeNull()
    expect(normalizedMarkets[2].loanAsset.priceUsd).toBe(1)
    expect(normalizedMarkets[2].collateralAssets?.[0].priceUsd).toBe(80_000)
    expect(normalizedMarkets[2].reserveSupplyUsd).toBe(50_000)

    const vaultRes = await catalog(
      new Request('https://local/api/earn?stage=details'),
      'Arc',
      'vaults',
      {
        Circle: async () => [
          { vaultAddress: '0x' + 'a'.repeat(40), protocol: 'MORPHO', asset: 'WETH', assetPriceUsd: 3200, priceExpiresAt: freshUntil },
          { vaultAddress: '0x' + 'b'.repeat(40), protocol: 'VEDA', asset: 'WETH', assetPriceUsd: 9999 },
        ],
        Aave: async () => {
          incomplete('Aave history')
          return [{ vaultAddress: '0x' + 'c'.repeat(40), protocol: 'AAVE', asset: 'cirBTC', assetPriceUsd: 80_000, priceExpiresAt: freshUntil }]
        },
      }
    )
    const vaultJson = await vaultRes.json()
    const normalizedVaults = normalizeEarnVaults(vaultJson.vaults)
    expect(normalizedVaults[0].assetPriceUsd).toBe(3200)
    expect(normalizedVaults[1].assetPriceUsd).toBeNull()
    expect(normalizedVaults[2].assetPriceUsd).toBe(80_000)
  })

  it('deduplicates Morpho vault collateral by address, resolves non-USDC decimals/prices, and floors borrow total liquidity', async () => {
    const nowSec = Math.floor(Date.now() / 1000)
    const vaultAddr = '0x' + 'a'.repeat(40)
    const wethAddr = '0x' + 'b'.repeat(40)
    const btcAddr = '0x' + 'c'.repeat(40)
    const marketId = '0x' + 'd'.repeat(64)

    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/allocations')) {
        return Response.json({
          data: {
            unscoped_caps: [
              { cap_type: 'collateral', collateral_address: btcAddr, allocated_assets: '1500000000000000000' },
            ],
            allocations: [],
          },
        })
      }
      if (url.includes('/state')) {
        return Response.json({
          data: { total_assets: '2000000000000000000', idle_assets: '500000000000000000' },
        })
      }
      if (url.includes(`/v0/tokens/5042:${wethAddr}/price`)) {
        return Response.json({ data: { chain_id: 5042, address: wethAddr, price: 3200, timestamp: nowSec, provider: 'test' } })
      }
      if (url.includes(`/v0/tokens/5042:${btcAddr}/price`)) {
        return Response.json({ data: { chain_id: 5042, address: btcAddr, price: 80000, timestamp: nowSec, provider: 'test' } })
      }
      if (url.includes(`/v0/tokens/5042:${wethAddr}`)) {
        return Response.json({ data: { symbol: 'WETH', decimals: 18, logo_uri: 'https://cdn.example/weth.png' } })
      }
      if (url.includes(`/v0/tokens/5042:${btcAddr}`)) {
        return Response.json({ data: { symbol: 'cirBTC', decimals: 8, logo_uri: 'https://cdn.example/btc.png' } })
      }
      if (url.includes('/v0/blue/markets') && url.includes('/liquidity')) {
        return Response.json({ data: { market_liquidity: '70000000', reallocatable_liquidity: '0' } })
      }
      if (url.includes('/apy-averages')) {
        return Response.json({ data: { borrow_apy_averages: { '6h': 0.02 }, supply_apy_averages: { '6h': 0.01 } } })
      }
      if (url.includes('/borrow-positions')) {
        return Response.json({ data: [{ collateral_assets: '100000000' }], cursor: null })
      }
      return Response.json({ data: [] })
    }))

    const { enrichVaultsWithMorpho } = await import('../_routes/earn')
    const [enrichedVault] = (await enrichVaultsWithMorpho(
      'Arc',
      [{
        vaultAddress: vaultAddr,
        protocol: 'MORPHO',
        asset: 'WETH',
        assetAddress: wethAddr,
        collateral: [
          { asset: 'cirBTC', assetAddress: btcAddr, lltv: 0.77, supplyUsd: 50_000, allocationPct: 0.25 },
          { asset: 'cirBTC', assetAddress: btcAddr, lltv: 0.86, supplyUsd: 80_000, allocationPct: 0.50 },
        ],
      }],
      new Map(),
      { byAddress: new Map(), byName: new Map(), fetchedAt: 0 }
    )) as Array<Record<string, any>>

    expect(enrichedVault.assetDecimals).toBe(18)
    expect(enrichedVault.assetPriceUsd).toBe(3200)
    expect(enrichedVault.idleAssets).toBeCloseTo(0.5, 6)
    expect(enrichedVault.collateral).toHaveLength(1)
    expect(enrichedVault.collateral[0]).toMatchObject({
      asset: 'cirBTC',
      lltv: 0.86,
      supplyUsd: 130_000,
      allocatedAmount: 1.5,
      allocationPct: 0.75,
    })

    const { enrichMarketsWithMorpho } = await import('../_routes/borrow')
    const [enrichedMarket] = (await enrichMarketsWithMorpho('Arc', [{
      marketId,
      protocol: 'MORPHO',
      loanAsset: { symbol: 'USDC', address: wethAddr, decimals: 6 },
      collateralAsset: { symbol: 'cirBTC', address: btcAddr, decimals: 8 },
      liquidity: { amount: '80', token: 'USDC', tokenAddress: wethAddr },
    }])) as Array<Record<string, any>>

    expect(enrichedMarket.totalLiquidityAmount).toBe(80)
    expect(enrichedMarket.totalCollateralAmount).toBe(1)
    expect(enrichedMarket.totalCollateralUsd).toBe(80_000)
    // The list answered empty, which proves nothing about this market.
    expect(enrichedMarket.listed).toBeNull()
  })

  it.each([
    ['complete', null, [true, false]],
    ['cut off', 'same-cursor', [true, null]],
  ])('calls a market unlisted only when the Morpho list is %s', async (_, cursor, expected) => {
    const listedId = '0x' + '1'.repeat(64)
    const otherId = '0x' + '2'.repeat(64)
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('/v0/blue/markets?')
        ? Response.json({ data: [{ market_id: listedId }], cursor })
        : Response.json({ data: [] })
    ))
    const { enrichMarketsWithMorpho } = await import('../_routes/borrow')
    const rows = (await enrichMarketsWithMorpho('Arc', [{ marketId: listedId }, { marketId: otherId }])) as Array<{ listed: unknown }>
    expect(rows.map((row) => row.listed)).toEqual(expected)
  })

  it('keeps vault collateral it cannot name, and a real collateral that calls itself idle', async () => {
    const unknown = '0x' + 'e'.repeat(40)
    const idleNamed = '0x' + 'f'.repeat(40)
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/allocations')) return Response.json({ data: {
        unscoped_caps: [unknown, idleNamed].map((collateral_address) => ({ cap_type: 'collateral', collateral_address, allocated_assets: '500000' })),
        allocations: [],
      } })
      if (url.includes('/state')) return Response.json({ data: { total_assets: '2000000', idle_assets: '1000000' } })
      if (url.includes('/v0/tokens/')) return new Response('', { status: 404 })
      return Response.json({ data: [] })
    }))
    const { enrichVaultsWithMorpho } = await import('../_routes/earn')
    const { withinBudget } = await import('../_utils/defiRead')
    const { data, missing } = await withinBudget(() => enrichVaultsWithMorpho('Arc', [{
      vaultAddress: '0x' + 'a'.repeat(40), protocol: 'MORPHO', asset: 'USDC', assetDecimals: 6, assetAddress: '0x3600000000000000000000000000000000000000',
      collateral: [
        { asset: 'idle', assetAddress: '', allocationPct: 0.5 },
        { asset: 'idle', assetAddress: idleNamed, lltv: 0.86, allocationPct: 0.25 },
      ],
    }], new Map(), { byAddress: new Map(), byName: new Map(), fetchedAt: 0 }), 10_000)
    const collateral = (data as Array<{ collateral: Array<Record<string, unknown>> }>)[0].collateral
    expect(collateral).toHaveLength(3)
    expect(collateral.find((c) => c.assetAddress === unknown)).toMatchObject({ asset: 'Unknown', allocationPct: 0.25, allocatedAmount: 0.5 })
    expect(missing).toContain('Morpho token')
  })
})

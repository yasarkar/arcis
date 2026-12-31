import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { freshArcPrices } from '../../src/services/tokenPriceService'

const storage = vi.hoisted(() => new Map<string, string>())
vi.mock('../_utils/redisStorage.js', () => ({
  kvGet: async (key: string) => storage.get(key) ?? null,
  kvSet: async (key: string, value: string) => storage.set(key, value),
  kvSetIfAbsent: async () => 'acquired',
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
    const read = () => catalog(request(), 'Arc', 'markets', '', { Circle, Aave })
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
})

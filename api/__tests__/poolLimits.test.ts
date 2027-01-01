// Earn, Borrow and faucet requests: what one client may cause, and what it may not take from others.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { signInternalClientIpHeaders } from '../_utils/trustedIp'
import { poolImageUrl } from '../../src/utils/poolImageUrl'

const kit = vi.hoisted(() => ({ explore: vi.fn() }))
vi.mock('@circle-fin/app-kit', () => ({ AppKit: class { earn = { exploreVaults: kit.explore }; borrow = {} } }))
vi.mock('../_utils/aaveV4.js', () => ({ fetchAaveEarnVaults: async () => [vault('AAVE', 'WETH', 'c')] }))
vi.mock('../_utils/redisStorage.js', () => ({
  kvGet: async () => null, kvSet: async () => undefined, kvSetIfAbsent: async () => 'acquired', kvEval: async () => null,
}))

function vault(protocol: string, asset: string, digit: string) {
  return { vaultAddress: '0x' + digit.repeat(40), name: 'Vault', protocol, asset, totalDeposits: '5000000', assetPriceUsd: 1 }
}
function request(path: string, ip = '203.0.113.9', init: RequestInit = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  signInternalClientIpHeaders(headers, ip)
  return new Request('https://local/api/' + path, { ...init, headers })
}
const json = async (response: Response) => response.json()

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['Date'] })
  kit.explore.mockReset().mockResolvedValue({
    vaults: [vault('MORPHO', 'USDC', 'a'), vault('VEDA', 'EURC', 'b')], pagination: { page: 1, totalPages: 1 },
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('Earn catalog', () => {
  it('answers any number of filters from one provider read', async () => {
    const { GET } = await import('../_routes/earn')
    const replies = await Promise.all(Array.from({ length: 100 }, (_, i) => GET(request(`earn?stage=base&asset=X${i}&sortBy=s${i}`))))
    expect(replies.every((reply) => reply.status === 200)).toBe(true)
    expect(kit.explore).toHaveBeenCalledTimes(1)
    const names = async (query: string) => (await json(await GET(request('earn?stage=base' + query)))).vaults.map((v: { asset: string }) => v.asset)
    expect(await names('')).toEqual(['USDC', 'EURC', 'WETH'])
    expect(await names('&asset=eurc')).toEqual(['EURC'])
    expect(await names('&protocol=aave')).toEqual(['WETH'])
    expect(await names('&protocol=MORPHO&asset=EURC')).toEqual([])
    expect(kit.explore).toHaveBeenCalledTimes(1)
  })

  it('refuses a client over its limit before any provider call, and only that client', async () => {
    const { GET, POST } = await import('../_routes/earn')
    for (let i = 0; i < 180; i++) await GET(request('earn?stage=base'))
    kit.explore.mockClear()
    vi.setSystemTime(Date.now() + 50_000)
    const refused = await GET(request('earn?stage=base&refresh=true'))
    expect(refused.status).toBe(429)
    expect(refused.headers.get('Retry-After')).toBe('10')
    expect(refused.headers.get('Cache-Control')).toBe('private, no-store')
    expect(kit.explore).not.toHaveBeenCalled()
    expect((await GET(request('earn?stage=base', '203.0.113.10'))).status).toBe(200)

    const statuses = []
    for (let i = 0; i < 121; i++) statuses.push((await POST(request('earn', undefined, { method: 'POST', body: '{"action":"x"}' }))).status)
    expect(statuses.filter((status) => status === 429)).toHaveLength(1)
    // A made-up action opens no counter of its own.
    let last = 0
    for (let i = 0; i < 121; i++) last = (await GET(request('earn?action=morpho-performance' + i))).status
    expect(last).toBe(429)
  })
})

describe('sharedRead', () => {
  it('replaces partial data with a newer partial read, but keeps complete data for its retention', async () => {
    const { sharedRead, incomplete } = await import('../_utils/defiRead')
    let value = 0
    const partial = async () => { incomplete('price'); return ++value }
    const read = (work: () => Promise<number>) => { vi.setSystemTime(Date.now() + 60_000); return sharedRead('k', false, work) }
    expect(await read(partial)).toMatchObject({ data: 1, fetchedAt: null, missing: ['price'] })
    expect(await read(partial)).toMatchObject({ data: 2, fetchedAt: null })
    const complete = await read(async () => 50)
    expect(complete).toMatchObject({ data: 50, missing: [] })
    expect(await read(partial)).toMatchObject({ data: 50, fetchedAt: complete.fetchedAt, missing: ['price'] })
    let latest = complete
    for (let i = 0; i < 6; i++) latest = await read(partial)
    expect(latest.data).toBe(value)
    expect(latest.fetchedAt).toBeNull()
  })

  it('does not extend the life of partial data while the provider fails', async () => {
    const { sharedRead, incomplete } = await import('../_utils/defiRead')
    await sharedRead('f', false, async () => { incomplete('price'); return 1 })
    const fail = async (): Promise<number> => { throw new Error('offline') }
    for (let i = 0; i < 5; i++) { vi.setSystemTime(Date.now() + 59_000); expect((await sharedRead('f', false, fail)).data).toBe(1) }
    vi.setSystemTime(Date.now() + 59_000)
    await expect(sharedRead('f', false, fail)).rejects.toThrow('offline')
  })

  it('serves held data while all provider slots are busy', async () => {
    const { sharedRead } = await import('../_utils/defiRead')
    await sharedRead('held', false, async () => 'cached')
    let release = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const busy = Array.from({ length: 64 }, (_, i) => sharedRead('slot' + i, false, () => gate))
    const more = vi.fn(async () => 'new')
    expect((await sharedRead('held', false, more)).data).toBe('cached')
    vi.setSystemTime(Date.now() + 120_000)
    expect((await sharedRead('held', false, more)).data).toBe('cached')
    await expect(sharedRead('unknown', false, more)).rejects.toThrow('Too many')
    expect(more).not.toHaveBeenCalled()
    release()
    await Promise.all(busy)
  })
})

describe('Borrow loans', () => {
  it('reads at most 50 positions, debts first, and says that the list is not complete', async () => {
    const id = (n: number) => '0x' + n.toString(16).padStart(64, '0')
    const debt = id(70)
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url)
      if (/users\/0x[^/]+\/positions/.test(url)) return Response.json({ data: Array.from({ length: 70 }, (_, i) => ({
        market_id: id(i + 1), borrow_shares: id(i + 1) === debt ? '5' : '0', collateral_assets: '1',
      })), cursor: null })
      if (url.includes('borrowKit/loans')) return Response.json({ data: { loans: [], pagination: {} } })
      return new Response(null, { status: 404 })
    }))
    const { GET } = await import('../_routes/borrow')
    const body = await json(await GET(request('borrow?action=loans&wallet=0x' + '1'.repeat(40))))
    expect(body.loans).toHaveLength(50)
    expect(body.loans[0].marketId).toBe(debt)
    expect(body.partial).toBe(true)
    expect(urls.filter((url) => url.endsWith('/position'))).toHaveLength(50)
  })

  it('has a lower limit for loans than for other reads', async () => {
    const { GET } = await import('../_routes/borrow')
    const statuses = []
    for (let i = 0; i < 31; i++) statuses.push((await GET(request('borrow?action=loans'))).status)
    expect(statuses.slice(0, 30).every((status) => status === 400)).toBe(true)
    expect(statuses[30]).toBe(429)
    expect((await GET(request('borrow?action=aave-loans'))).status).toBe(400)
  })
})

describe('Borrow market details', () => {
  it('keeps updating liquidity and rates while the collateral sum cannot be read', async () => {
    let round = 0
    let collateral = true
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/liquidity')) return Response.json({ data: { market_liquidity: String(round * 1_000_000), reallocatable_liquidity: '0' } })
      if (url.includes('/apy-averages')) return Response.json({ data: { borrow_apy_averages: { '6h': round }, supply_apy_averages: { '6h': round } } })
      if (url.includes('/borrow-positions')) return collateral ? Response.json({ data: [{ collateral_assets: '700' }], cursor: null }) : new Response(null, { status: 500 })
      return Response.json({ data: [] })
    }))
    const { enrichMarketsWithMorpho } = await import('../_routes/borrow')
    const read = async () => {
      round += 1
      vi.setSystemTime(Date.now() + 6 * 60_000)
      const [row] = await enrichMarketsWithMorpho('Arc', [{
        marketId: '0x' + 'd'.repeat(64), liquidity: { amount: '0', token: 'USDC' },
        loanAsset: { symbol: 'USDC', address: '', decimals: 6 }, collateralAsset: { symbol: 'X', address: '', decimals: 0 },
      }]) as Array<Record<string, unknown>>
      return [row.totalLiquidityAmount, row.borrowRate6h, row.totalCollateralAmount]
    }
    expect(await read()).toEqual([1, 1, 700])
    collateral = false
    expect(await read()).toEqual([2, 2, 700])
    expect(await read()).toEqual([3, 3, 700])
    // Older than 15 minutes: unknown, not the old number.
    expect(await read()).toEqual([4, 4, null])
  })
})

describe('Faucet', () => {
  it('bounds a day per client and per address, and a refused client leaves the shared total alone', async () => {
    vi.stubEnv('CIRCLE_TESTNET_API_KEY', 'test-key')
    const drips = vi.fn(async () => Response.json({}))
    vi.stubGlobal('fetch', drips)
    const { POST, FAUCET_LIMITS } = await import('../_routes/faucet')
    const ask = (n: number, ip?: string) => {
      vi.setSystemTime(Date.now() + 61_000)
      const address = '0x' + n.toString(16).padStart(40, '0')
      return POST(request('faucet', ip, { method: 'POST', body: JSON.stringify({ address }) }))
    }
    for (let i = 0; i < 70; i++) await ask(i + 1)
    expect(drips).toHaveBeenCalledTimes(FAUCET_LIMITS.ipPerDay)
    const refused = await ask(99)
    expect(refused.status).toBe(429)
    expect((await json(refused)).error).toMatch(/^Daily limit exceeded for your IP address\. Please retry after \d+ hours\.$/)
    expect((await ask(100, '203.0.113.20')).status).toBe(200)

    drips.mockClear()
    for (let i = 0; i < 40; i++) await ask(500, '198.51.100.' + i)
    expect(drips).toHaveBeenCalledTimes(FAUCET_LIMITS.addressPerDay)
  })
})

describe('Provider images', () => {
  it.each([
    ['https://cdn.morpho.org/assets/logos/usdc.svg', true],
    ['https://images.aave.com/usdc.png', true],
    ['https://morpho.org.evil.test/a.png', false],
    ['https://evilmorpho.org/a.png', false],
    ['https://cdn.morpho.org@evil.test/a.png', false],
    ['https://user@cdn.morpho.org/a.png', false],
    ['http://cdn.morpho.org/a.png', false],
    ['https://cdn.morpho.org:8443/a.png', false],
    ['data:image/svg+xml,x', false],
    [null, false],
  ])('%s → %s', (url, allowed) => {
    expect(poolImageUrl(url)).toBe(allowed ? url : null)
  })

  it('drops a foreign image in the browser too', async () => {
    const { normalizeEarnVaults } = await import('../../src/services/earnService')
    const [row] = normalizeEarnVaults([{ ...vault('MORPHO', 'USDC', 'a'), curatorImage: 'https://tracker.test/a.png', assetLogoUri: 'https://cdn.morpho.org/a.svg' }])
    expect(row).toMatchObject({ curatorImage: null, assetLogoUri: 'https://cdn.morpho.org/a.svg' })
  })
})

// The limits must hold across server instances, and losing the shared store must not last forever.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({
  counts: new Map<string, number>(),
  evaluate: undefined as undefined | (() => Promise<unknown>),
  connects: 0,
  online: true,
  clients: [] as Array<{ status: string; drop: () => void }>,
}))

vi.mock('ioredis', () => ({
  Redis: class {
    status = 'wait'
    handlers: Record<string, (() => void)[]> = {}
    constructor() { store.clients.push(this) }
    on(event: string, handler: () => void) { (this.handlers[event] ??= []).push(handler) }
    async connect() {
      store.connects += 1
      if (!store.online) throw new Error('offline')
      this.status = 'ready'
    }
    drop() { this.status = 'end'; this.handlers.end.forEach((handler) => handler()) }
    async eval(_script: string, _keys: number, key: string, windowSec: number) {
      if (store.evaluate) return store.evaluate()
      if (this.status !== 'ready') throw new Error('Connection is closed.')
      const count = (store.counts.get(key) ?? 0) + 1
      store.counts.set(key, count)
      return [count, windowSec]
    }
  },
}))

async function instance() {
  vi.resetModules()
  return (await import('../_utils/rateLimiter')).checkRateLimit
}

describe('checkRateLimit', () => {
  beforeEach(() => {
    Object.assign(store, { connects: 0, online: true, evaluate: undefined, clients: [] })
    store.counts.clear()
    vi.stubEnv('KV_REST_API_URL', '')
    vi.stubEnv('KV_REST_API_TOKEN', '')
    vi.stubEnv('REDIS_URL', 'redis://store.test:6379')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('shares one count between instances over the REST driver alone', async () => {
    vi.stubEnv('REDIS_URL', '')
    vi.stubEnv('KV_REST_API_URL', 'https://kv.test')
    vi.stubEnv('KV_REST_API_TOKEN', 'token')
    let count = 0
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body)).slice(2)).toEqual([1, 'ratelimit:otp:1', 60])
      return Response.json({ result: [++count, 41] })
    })
    vi.stubGlobal('fetch', fetch)
    const [first, second] = [await instance(), await instance()]
    expect(await first('otp:1', 2, 60_000)).toEqual({ allowed: true, remaining: 1, retryAfterSeconds: 0 })
    expect(await second('otp:1', 2, 60_000)).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 0 })
    expect(await first('otp:1', 2, 60_000)).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 41 })
    expect(store.connects).toBe(0)
  })

  it('counts in memory after the connection is lost and returns to the shared count later', async () => {
    const check = await instance()
    await check('a', 5, 600_000)
    store.clients[0].drop()
    store.online = false
    expect((await check('a', 5, 600_000)).remaining).toBe(4)
    expect(store.connects).toBe(1)
    vi.setSystemTime(Date.now() + 31_000)
    await check('a', 5, 600_000)
    await check('a', 5, 600_000)
    expect(store.connects).toBe(2)
    store.online = true
    vi.setSystemTime(Date.now() + 31_000)
    expect((await check('a', 5, 600_000)).remaining).toBe(3)
    expect(store.counts.get('ratelimit:a')).toBe(2)
  })

  it('does not wait for a store that hangs', async () => {
    const check = await instance()
    await check('b', 1, 60_000)
    store.evaluate = () => new Promise(() => undefined)
    const pending = check('b', 1, 60_000)
    await vi.advanceTimersByTimeAsync(2_001)
    expect((await pending).allowed).toBe(true)
  })

  it('keeps each window in memory and opens a new one after it ends', async () => {
    vi.stubEnv('REDIS_URL', '')
    store.online = false
    const check = await instance()
    expect((await check('day', 1, 86_400_000)).allowed).toBe(true)
    expect((await check('minute', 1, 60_000)).allowed).toBe(true)
    vi.setSystemTime(Date.now() + 61_000)
    expect((await check('minute', 1, 60_000)).allowed).toBe(true)
    expect(await check('day', 1, 86_400_000)).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 86_339 })
  })
})

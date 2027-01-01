// api/_utils/rateLimiter.ts
// Fixed-window request limits. The count lives in the shared store (Upstash REST or Redis, see
// redisStorage.ts), so all server instances enforce one limit; without a store it is per process.
import { kvEval } from './redisStorage.js'

interface MemoryWindow {
  count: number
  startedAt: number
  windowMs: number
}

/** A slow store must not hold up the request it is counting. */
const STORE_BUDGET_MS = 2_000
const MAX_MEMORY_WINDOWS = 10_000
const memoryWindows = new Map<string, MemoryWindow>()

// One atomic step: a counter can never be left behind without an expiry.
const COUNT_SCRIPT = `
  local count = redis.call('INCR', KEYS[1])
  local ttl = redis.call('TTL', KEYS[1])
  if ttl < 0 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
    ttl = tonumber(ARGV[1])
  end
  return {count, ttl}
`

async function countInStore(key: string, windowSec: number): Promise<{ count: number; ttl: number } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), STORE_BUDGET_MS) })
  try {
    const result = await Promise.race([kvEval(COUNT_SCRIPT, [`ratelimit:${key}`], [windowSec]), late])
    if (!Array.isArray(result)) return null
    const [count, ttl] = result.map(Number)
    return Number.isSafeInteger(count) && count > 0 ? { count, ttl: ttl > 0 ? ttl : windowSec } : null
  } catch (err) {
    console.warn('[RateLimiter] Shared store failed, counting in this process:', err instanceof Error ? err.message : err)
    return null
  } finally {
    clearTimeout(timer)
  }
}

function countInMemory(key: string, windowMs: number): { count: number; ttl: number } {
  const now = Date.now()
  let entry = memoryWindows.get(key)
  if (!entry || now - entry.startedAt > windowMs) {
    if (!entry && memoryWindows.size >= MAX_MEMORY_WINDOWS) {
      // Each entry has its own window: a check per minute must not erase a counter per day.
      for (const [k, v] of memoryWindows) if (now - v.startedAt > v.windowMs) memoryWindows.delete(k)
      if (memoryWindows.size >= MAX_MEMORY_WINDOWS) memoryWindows.delete(memoryWindows.keys().next().value!)
    }
    entry = { count: 0, startedAt: now, windowMs }
    memoryWindows.set(key, entry)
  }
  entry.count += 1
  return { count: entry.count, ttl: Math.max(1, Math.ceil((entry.startedAt + windowMs - now) / 1000)) }
}

/** Counts one request against `key` and says whether it is within `maxRequests` per window. */
export async function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  const { count, ttl } = (await countInStore(key, Math.ceil(windowMs / 1000))) ?? countInMemory(key, windowMs)
  const allowed = count <= maxRequests
  return { allowed, remaining: Math.max(0, maxRequests - count), retryAfterSeconds: allowed ? 0 : ttl }
}

// api/utils/redisStorage.ts
//
// Unified, serverless-optimized KV & Redis storage abstraction for Arcis Protocol.
// Supports:
// 1. Upstash REST API (Vercel KV native, HTTP-based, 0-latency connection reuse, no TCP socket limits)
// 2. ioredis TCP/TLS (via REDIS_URL or KV_URL rediss://)
// 3. Graceful in-memory fallback for offline/isolated execution

function getEnv(key: string): string {
  const localEnv = (typeof process !== 'undefined' && process.env) || {}
  const globalEnv = (typeof globalThis !== 'undefined' && (globalThis as any).process?.env) || {}
  const val = localEnv[key] || globalEnv[key] || ''
  // Strip enclosing quotes if present in .env
  return val.replace(/^["']|["']$/g, '').trim()
}

// In-memory fallback maps for offline resilience (P09: bounded so a long-lived
// process without Redis cannot grow with traffic; Redis/KV stays authoritative).
const memoryStore = new Map<string, { value: string; expiresAt?: number }>()
const memoryCounters = new Map<string, { count: number; expiresAt: number }>()

const MAX_MEMORY_STORE_ENTRIES = 1_000
const MAX_MEMORY_COUNTER_ENTRIES = 5_000

/** Oldest-first eviction: Map preserves insertion order, so the first key is oldest. */
function boundedMemorySet<K, V>(store: Map<K, V>, maxEntries: number, key: K, value: V): void {
  // Re-inserting moves the key to the newest position.
  if (store.has(key)) store.delete(key)
  else {
    while (store.size >= maxEntries) {
      const oldest = store.keys().next()
      if (oldest.done) break
      store.delete(oldest.value)
    }
  }
  store.set(key, value)
}

function memoryStoreSet(key: string, entry: { value: string; expiresAt?: number }): void {
  boundedMemorySet(memoryStore, MAX_MEMORY_STORE_ENTRIES, key, entry)
}

let ioredisClient: any = null
let ioredisAvailable = false
let ioredisConnecting: Promise<any> | null = null
let ioredisRetryAt = 0

/** After a failed or lost connection the next attempt waits this long; until then memory answers. */
const IOREDIS_RETRY_MS = 30_000

// ARC-016: a remote driver being unreachable is expected on a memory-only deployment, so failing
// silently would hide a real outage — but warning on every probe would flood the log. Report the
// first failure per driver, then stay quiet and let the in-memory fallback continue.
const driverFailuresReported = new Set<string>()

function noteDriverFailure(operation: string, err: unknown): void {
  if (driverFailuresReported.has(operation)) return
  driverFailuresReported.add(operation)
  console.warn(
    `[redisStorage] ${operation} failed; continuing with the in-memory fallback:`,
    err instanceof Error ? err.message : err
  )
}

function getRestConfig() {
  const url = getEnv('KV_REST_API_URL')
  const token = getEnv('KV_REST_API_TOKEN')
  if (url && token) {
    return { url, token }
  }
  return null
}

async function execRest(command: any[]): Promise<any> {
  const conf = getRestConfig()
  if (!conf) return null

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 8000)

  try {
    const res = await fetch(conf.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${conf.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(command),
      signal: controller.signal,
    })
    clearTimeout(timeoutId)

    if (!res.ok) {
      throw new Error(`Upstash REST returned ${res.status}`)
    }
    const data = await res.json()
    return data.result
  } catch (err) {
    clearTimeout(timeoutId)
    throw err
  }
}

/** Connects on first use and again after a lost connection, so one error never ends shared storage. */
async function getIoredisClient(): Promise<any> {
  if (ioredisAvailable) return ioredisClient
  if (ioredisConnecting) return ioredisConnecting
  if (Date.now() < ioredisRetryAt) return null
  ioredisConnecting = connectIoredis().finally(() => {
    ioredisConnecting = null
    if (!ioredisAvailable) ioredisRetryAt = Date.now() + IOREDIS_RETRY_MS
  })
  return ioredisConnecting
}

async function connectIoredis(): Promise<any> {
  const configuredUrl = getEnv('REDIS_URL') || getEnv('KV_URL')
  const redisUrl = configuredUrl || 'redis://127.0.0.1:6379'
  try {
    const { Redis } = await import('ioredis')
    const client: any = new Redis(redisUrl, {
      maxRetriesPerRequest: 1,
      connectTimeout: 4000,
      lazyConnect: true,
      retryStrategy: () => null,
      tls: redisUrl.startsWith('rediss://') ? { rejectUnauthorized: true } : undefined,
    })
    const lost = (err?: unknown) => {
      if (configuredUrl) noteDriverFailure('connection (ioredis)', err ?? 'connection closed')
      if (ioredisClient !== client) return
      ioredisAvailable = false
      ioredisRetryAt = Date.now() + IOREDIS_RETRY_MS
    }
    ioredisClient?.disconnect?.()
    client.on('error', lost)
    client.on('end', () => lost())
    ioredisClient = client
    await client.connect()
    ioredisAvailable = client.status === 'ready' || client.status === 'connect'
    return ioredisAvailable ? client : null
  } catch (err) {
    if (configuredUrl) noteDriverFailure('connection (ioredis)', err)
    ioredisAvailable = false
    return null
  }
}

/**
 * Get a string value from storage.
 */
export async function kvGet(key: string): Promise<string | null> {
  // 1. Try Upstash REST (best for Vercel Serverless)
  if (getRestConfig()) {
    try {
      const res = await execRest(['GET', key])
      if (res !== null && res !== undefined) {
        return typeof res === 'string' ? res : JSON.stringify(res)
      }
      return null
    } catch (err) {
      console.warn(`[redisStorage] Upstash REST GET failed for "${key}", falling back:`, err)
    }
  }

  // 2. Try ioredis TCP/TLS
  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      const val = await client.get(key)
      return val ?? null
    }
  } catch (err) {
    console.warn(`[redisStorage] ioredis GET failed for "${key}":`, err)
  }

  // 3. In-memory fallback
  const item = memoryStore.get(key)
  if (!item) return null
  if (item.expiresAt && item.expiresAt <= Date.now()) {
    memoryStore.delete(key)
    return null
  }
  return item.value
}

/**
 * Parallel multi-read (P09): fetches several keys in one round trip where the
 * driver supports MGET (ioredis), otherwise fans the GETs out concurrently
 * instead of awaiting them one by one. Order of results matches `keys`.
 */
export async function kvMget(keys: string[]): Promise<(string | null)[]> {
  if (keys.length === 0) return []
  if (keys.length === 1) return [await kvGet(keys[0])]

  // True server-side MGET when a TCP client is available.
  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable && typeof client.mget === 'function') {
      const values = await client.mget(...keys)
      if (Array.isArray(values) && values.length === keys.length) {
        return values.map((v: unknown) => (v === null || v === undefined ? null : String(v)))
      }
    }
  } catch (err) {
    console.warn('[redisStorage] ioredis MGET failed, falling back to parallel GETs:', err)
  }

  // Upstash REST + memory fallback: concurrent single-key reads (no sequential chain).
  return Promise.all(keys.map((key) => kvGet(key)))
}

/**
 * Like `kvGet`, but a failed read throws instead of looking like a missing key. A caller that
 * writes back what it read must use this one, or an outage would overwrite the stored value.
 */
export async function kvGetStrict(key: string): Promise<string | null> {
  if (getRestConfig()) {
    const value = await execRest(['GET', key])
    return value === null || value === undefined ? null : typeof value === 'string' ? value : JSON.stringify(value)
  }
  const client = await getIoredisClient()
  if (client && ioredisAvailable) return (await client.get(key)) ?? null
  if (getEnv('NODE_ENV') === 'production') throw new Error('Shared storage is unavailable')
  const item = memoryStore.get(key)
  return item && (!item.expiresAt || item.expiresAt > Date.now()) ? item.value : null
}

/**
 * Every settlement that still needs an answer from Circle, scored by the time it was last checked.
 * A sweep reads the lowest scores first, so no record can be hidden behind other keys.
 */
const OPEN_SETTLEMENTS_KEY = 'arcis:x402:open-settlements'
const OPEN_SETTLEMENTS_BACKFILL_KEY = 'arcis:x402:open-settlements:backfill'
const BACKFILL_PAGES_PER_SWEEP = 20
const memoryOpenSettlements = new Map<string, number>()

/** The open settlements that were checked longest ago. Throws when shared storage cannot answer. */
export async function kvListOpenSettlements(limit: number): Promise<string[]> {
  const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit) || 50))
  const result = await kvEval("return redis.call('ZRANGE', KEYS[1], 0, ARGV[1])", [OPEN_SETTLEMENTS_KEY], [safeLimit - 1])
  if (Array.isArray(result)) return result.filter((key): key is string => typeof key === 'string')
  if (getStorageDriver() !== 'memory') throw new Error('Open settlements could not be read from shared storage')
  return [...memoryOpenSettlements.entries()]
    .sort((a, b) => a[1] - b[1])
    .slice(0, safeLimit)
    .map(([key]) => key)
}

/** Moves a settlement that is still open behind the others, so each one gets its turn. */
export async function kvPostponeOpenSettlement(pendingKey: string, checkedAt = Date.now()): Promise<void> {
  await kvEval("return redis.call('ZADD', KEYS[1], 'XX', ARGV[1], ARGV[2])", [OPEN_SETTLEMENTS_KEY], [checkedAt, pendingKey])
  if (memoryOpenSettlements.has(pendingKey)) memoryOpenSettlements.set(pendingKey, checkedAt)
}

/** Removes a settlement that has its final answer, or whose record no longer exists. */
export async function kvCloseOpenSettlement(pendingKey: string): Promise<void> {
  await kvEval("return redis.call('ZREM', KEYS[1], ARGV[1])", [OPEN_SETTLEMENTS_KEY], [pendingKey])
  memoryOpenSettlements.delete(pendingKey)
}

/**
 * Adds records that were written without the index (by an older release). Each call walks a bounded
 * part of the key space and remembers where it stopped; a finished walk is repeated once a day.
 */
export async function kvBackfillOpenSettlements(): Promise<void> {
  const script = `
    local cursor = redis.call('GET', KEYS[2]) or '0'
    if cursor == 'done' then return 'done' end
    local page = redis.call('SCAN', cursor, 'MATCH', 'arcis:x402:pending:*', 'COUNT', 500)
    for _, key in ipairs(page[2]) do redis.call('ZADD', KEYS[1], 'NX', 0, key) end
    if page[1] == '0' then
      redis.call('SET', KEYS[2], 'done', 'EX', 86400)
      return 'done'
    end
    redis.call('SET', KEYS[2], page[1], 'EX', 86400)
    return 'more'
  `
  for (let page = 0; page < BACKFILL_PAGES_PER_SWEEP; page += 1) {
    if ((await kvEval(script, [OPEN_SETTLEMENTS_KEY, OPEN_SETTLEMENTS_BACKFILL_KEY], [])) !== 'more') return
  }
}

/**
 * Set a string value in storage with optional TTL in seconds.
 */
export async function kvSetIfAbsent(
  key: string,
  value: string,
  exSeconds = 3600
): Promise<'acquired' | 'exists' | 'unavailable'> {
  if (getRestConfig()) {
    try {
      const result = await execRest(['SET', key, value, 'EX', exSeconds, 'NX'])
      if (result === 'OK') return 'acquired'
      if (result === null || result === undefined) return 'exists'
    } catch (err) {
      console.warn(`[redisStorage] Upstash REST SET NX failed for "${key}":`, err)
    }
  }

  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      const result = await client.set(key, value, 'EX', exSeconds, 'NX')
      return result === 'OK' ? 'acquired' : 'exists'
    }
  } catch (err) {
    console.warn(`[redisStorage] ioredis SET NX failed for "${key}":`, err)
  }

  // A process-local lock is safe only in development/test, never across production instances.
  if (getEnv('NODE_ENV') === 'production') return 'unavailable'
  const existing = memoryStore.get(key)
  if (existing && (!existing.expiresAt || existing.expiresAt > Date.now())) return 'exists'
  memoryStoreSet(key, { value, expiresAt: Date.now() + exSeconds * 1000 })
  return 'acquired'
}

export type QuotaClaim =
  | { status: 'exists' | 'claimed' | 'full'; count: number }
  | { status: 'unavailable' }

/**
 * Counts a member once against a capped counter, in one atomic step: membership, the cap and the
 * increment cannot interleave with another request. A `reservedKey` that was counted earlier for the
 * same member is renamed instead of counted again. Without durable storage in production the answer is
 * `unavailable`, never a process-local count.
 */
export async function kvClaimQuotaMember(
  claim: { memberKey: string; countKey: string; reservedKey?: string; cap: number; ttlSeconds: number }
): Promise<QuotaClaim> {
  const { memberKey, countKey, cap, ttlSeconds } = claim
  const reservedKey = claim.reservedKey || memberKey
  const script = `
    local count = tonumber(redis.call('GET', KEYS[2]) or '0') or 0
    if redis.call('EXISTS', KEYS[1]) == 1 then return {'exists', count} end
    if KEYS[3] ~= KEYS[1] and redis.call('DEL', KEYS[3]) == 1 then
      redis.call('SET', KEYS[1], '1', 'EX', ARGV[2])
      return {'claimed', count}
    end
    if count >= tonumber(ARGV[1]) then return {'full', count} end
    redis.call('SET', KEYS[1], '1', 'EX', ARGV[2])
    count = redis.call('INCR', KEYS[2])
    if count == 1 then redis.call('EXPIRE', KEYS[2], ARGV[2]) end
    return {'claimed', count}
  `
  const parse = (result: unknown): QuotaClaim | null => {
    if (!Array.isArray(result)) return null
    const [status, count] = result
    return status === 'exists' || status === 'claimed' || status === 'full' ? { status, count: Number(count) || 0 } : null
  }
  if (getRestConfig()) {
    try {
      const parsed = parse(await execRest(['EVAL', script, 3, memberKey, countKey, reservedKey, cap, ttlSeconds]))
      if (parsed) return parsed
    } catch (err) { console.warn('[redisStorage] Upstash quota claim failed:', err) }
  }
  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      const parsed = parse(await client.eval(script, 3, memberKey, countKey, reservedKey, cap, ttlSeconds))
      if (parsed) return parsed
    }
  } catch (err) { console.warn('[redisStorage] ioredis quota claim failed:', err) }

  if (getEnv('NODE_ENV') === 'production') return { status: 'unavailable' }
  const live = (key: string) => {
    const item = memoryStore.get(key)
    return item && (!item.expiresAt || item.expiresAt > Date.now()) ? item.value : null
  }
  const expiresAt = Date.now() + ttlSeconds * 1000
  const count = Number.parseInt(live(countKey) || '0', 10) || 0
  if (live(memberKey)) return { status: 'exists', count }
  if (reservedKey !== memberKey && live(reservedKey)) {
    memoryStore.delete(reservedKey)
    memoryStoreSet(memberKey, { value: '1', expiresAt })
    return { status: 'claimed', count }
  }
  if (count >= cap) return { status: 'full', count }
  memoryStoreSet(memberKey, { value: '1', expiresAt })
  memoryStoreSet(countKey, { value: String(count + 1), expiresAt })
  return { status: 'claimed', count: count + 1 }
}

/** Takes back a claim whose operation did not happen. */
export async function kvReleaseQuotaMember(memberKey: string, countKey: string): Promise<void> {
  const script = `
    if redis.call('DEL', KEYS[1]) == 1 and (tonumber(redis.call('GET', KEYS[2]) or '0') or 0) > 0 then
      redis.call('DECR', KEYS[2])
    end
    return 'ok'
  `
  if (getRestConfig()) {
    try {
      if (await execRest(['EVAL', script, 2, memberKey, countKey]) === 'ok') return
    } catch (err) { console.warn('[redisStorage] Upstash quota release failed:', err) }
  }
  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      await client.eval(script, 2, memberKey, countKey)
      return
    }
  } catch (err) { console.warn('[redisStorage] ioredis quota release failed:', err) }
  const counter = memoryStore.get(countKey)
  if (memoryStore.delete(memberKey) && counter) {
    memoryStoreSet(countKey, { ...counter, value: String(Math.max(0, (Number.parseInt(counter.value, 10) || 0) - 1)) })
  }
}

export type ProviderServiceLedger = {
  callsServed: number
  /** Exact base-unit (6 decimals) amounts, so per-service money never drifts through floats. */
  pendingMicros: number
  grossMicros: number
}

export type ProviderLedger = {
  totalCallsServed: number
  totalUsdcEarned: number
  unclaimedEarningsUsdc: number
  pendingUsdc: number
  withdrawnUsdc: number
  /** Per-service dimension, written atomically with the wallet-wide totals. */
  services?: Record<string, ProviderServiceLedger>
}

export type ProviderLedgerDeltaResult =
  | { status: 'updated'; ledger: ProviderLedger }
  | { status: 'insufficient'; ledger: ProviderLedger }
  | { status: 'duplicate'; ledger?: ProviderLedger }
  | { status: 'unavailable' }

export type PendingProviderSettlement = {
  providerAddress: string
  payerAddress: string
  serviceId: string
  /** Gross amount Circle transfers to the settlement recipient (the treasury for fee-bearing calls). */
  amountMicros: number
  amountUsdc: number
  /** Protocol fee taken from the gross amount; the provider is credited `amountMicros - feeMicros`. */
  feeMicros?: number
  /**
   * The payee Circle actually transfers to: the protocol treasury for a fee-bearing call, the
   * provider itself otherwise. Absent on records created before escrow, where it is the provider.
   */
  recipientAddress?: string
  /**
   * True when the settlement recipient holds the provider's share (the escrow model). A direct
   * payout to the provider is not withdrawable a second time, so it only grows `totalUsdcEarned`.
   * Absent on records created before escrow, which are treated as escrowed.
   */
  escrowed?: boolean
  nonce: string
  settlementRef?: string
  status: 'settling' | 'pending' | 'confirmed' | 'failed'
  createdAt: number
  transferId?: string
  chainTxHash?: string
  failureReason?: string
}

function isCircleTransferId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function isValidSettlementKeys(providerKey: string, pendingKey: string, nonceKey: string, settlement: PendingProviderSettlement): boolean {
  if (typeof settlement.providerAddress !== 'string' || typeof settlement.payerAddress !== 'string' || typeof settlement.nonce !== 'string') return false
  const provider = settlement.providerAddress.toLowerCase()
  const nonce = settlement.nonce.toLowerCase()
  return /^0x[0-9a-f]{40}$/.test(provider) &&
    providerKey === `arcis:x402:provider:{${provider}}` &&
    pendingKey === `arcis:x402:pending:{${provider}}:${nonce}` &&
    nonceKey === `arcis:x402:nonce:{${provider}}:${nonce}` &&
    /^0x[0-9a-f]{40}$/.test(settlement.payerAddress) &&
    /^0x[0-9a-f]{64}$/.test(nonce) &&
    typeof settlement.serviceId === 'string' && /^[a-z0-9-]{1,100}$/.test(settlement.serviceId) &&
    Number.isSafeInteger(settlement.amountMicros) && settlement.amountMicros > 0 && settlement.amountMicros <= 1_000_000 &&
    (settlement.feeMicros === undefined || (Number.isSafeInteger(settlement.feeMicros) && settlement.feeMicros >= 0 && settlement.feeMicros <= settlement.amountMicros)) &&
    (settlement.recipientAddress === undefined || /^0x[0-9a-f]{40}$/.test(settlement.recipientAddress)) &&
    (settlement.escrowed === undefined || typeof settlement.escrowed === 'boolean') &&
    settlement.amountUsdc === settlement.amountMicros / 1_000_000 &&
    Number.isSafeInteger(settlement.createdAt) && settlement.createdAt > 0 &&
    settlement.status === 'settling' &&
    settlement.settlementRef === undefined && settlement.transferId === undefined && settlement.chainTxHash === undefined && settlement.failureReason === undefined
}

/** Stores the payment intent before calling Circle so an ambiguous facilitator result can be reconciled by nonce. */
export async function kvCreateProviderSettlementIntent(
  providerKey: string,
  pendingKey: string,
  nonceKey: string,
  settlement: PendingProviderSettlement,
): Promise<'created' | 'duplicate' | 'unavailable'> {
  if (settlement.status !== 'settling' || !isValidSettlementKeys(providerKey, pendingKey, nonceKey, settlement)) return 'unavailable'
  const script = `
    if redis.call('EXISTS', KEYS[2]) == 1 or redis.call('EXISTS', KEYS[3]) == 1 then return 'duplicate' end
    redis.call('SET', KEYS[2], ARGV[1], 'EX', 2592000)
    redis.call('SET', KEYS[3], '1', 'EX', 2592000)
    redis.call('ZADD', KEYS[4], ARGV[2], KEYS[2])
    return 'created'
  `
  if (getRestConfig()) {
    try {
      const result = await execRest(['EVAL', script, 4, providerKey, pendingKey, nonceKey, OPEN_SETTLEMENTS_KEY, JSON.stringify(settlement), settlement.createdAt])
      if (result === 'created' || result === 'duplicate') return result
    } catch (err) { console.warn('[redisStorage] Upstash settlement intent creation failed:', err) }
  }
  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      const result = await client.eval(script, 4, providerKey, pendingKey, nonceKey, OPEN_SETTLEMENTS_KEY, JSON.stringify(settlement), settlement.createdAt)
      if (result === 'created' || result === 'duplicate') return result
    }
  } catch (err) { console.warn('[redisStorage] ioredis settlement intent creation failed:', err) }
  if (getEnv('NODE_ENV') === 'production') return 'unavailable'
  for (const key of [pendingKey, nonceKey]) {
    const item = memoryStore.get(key)
    if (item && (!item.expiresAt || item.expiresAt > Date.now())) return 'duplicate'
  }
  const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000
  memoryStoreSet(pendingKey, { value: JSON.stringify(settlement), expiresAt })
  memoryStoreSet(nonceKey, { value: '1', expiresAt })
  memoryOpenSettlements.set(pendingKey, settlement.createdAt)
  return 'created'
}

/** Atomically marks a facilitator-accepted intent as pending provider revenue. */
export async function kvRejectProviderSettlementIntent(
  pendingKey: string,
): Promise<'failed' | 'unavailable'> {
  if (!/^arcis:x402:pending:[{]0x[0-9a-f]{40}[}]:0x[0-9a-f]{64}$/.test(pendingKey)) return 'unavailable'
  const script = `
    local raw = redis.call('GET', KEYS[1])
    if not raw then return 'unavailable' end
    local settlement = cjson.decode(raw)
    if settlement.status == 'failed' then return 'failed' end
    if settlement.status ~= 'settling' then return 'unavailable' end
    settlement.status = 'failed'
    settlement.failureReason = 'Circle facilitator rejected the payment; no provider earnings credited.'
    redis.call('SET', KEYS[1], cjson.encode(settlement), 'EX', 2592000)
    redis.call('ZREM', KEYS[2], KEYS[1])
    return 'failed'
  `
  if (getRestConfig()) {
    try {
      const result = await execRest(['EVAL', script, 2, pendingKey, OPEN_SETTLEMENTS_KEY])
      if (result === 'failed' || result === 'unavailable') return result
    } catch (err) { console.warn('[redisStorage] Upstash rejected settlement update failed:', err) }
  }
  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      const result = await client.eval(script, 2, pendingKey, OPEN_SETTLEMENTS_KEY)
      if (result === 'failed' || result === 'unavailable') return result
    }
  } catch (err) { console.warn('[redisStorage] ioredis rejected settlement update failed:', err) }
  if (getEnv('NODE_ENV') === 'production') return 'unavailable'
  const pendingItem = memoryStore.get(pendingKey)
  if (!pendingItem || (pendingItem.expiresAt && pendingItem.expiresAt <= Date.now())) return 'unavailable'
  try {
    const settlement = JSON.parse(pendingItem.value) as PendingProviderSettlement
    if (settlement.status === 'failed') return 'failed'
    if (settlement.status !== 'settling') return 'unavailable'
    settlement.status = 'failed'
    settlement.failureReason = 'Circle facilitator rejected the payment; no provider earnings credited.'
    memoryStoreSet(pendingKey, { value: JSON.stringify(settlement), expiresAt: pendingItem.expiresAt })
    memoryOpenSettlements.delete(pendingKey)
    return 'failed'
  } catch { return 'unavailable' }
}

/**
 * Returns a normalised per-service ledger row, creating it on demand.
 * Memory-fallback only: the durable path performs the same work inside the atomic Lua scripts.
 */
function ensureProviderServiceRow(ledger: ProviderLedger, serviceId: string): ProviderServiceLedger {
  if (!ledger.services || typeof ledger.services !== 'object') ledger.services = {}
  const current = ledger.services[serviceId]
  const row: ProviderServiceLedger = {
    callsServed: Math.max(0, Math.trunc(Number(current?.callsServed) || 0)),
    pendingMicros: Math.max(0, Math.trunc(Number(current?.pendingMicros) || 0)),
    grossMicros: Math.max(0, Math.trunc(Number(current?.grossMicros) || 0)),
  }
  ledger.services[serviceId] = row
  return row
}

export async function kvMarkProviderSettlementAccepted(
  providerKey: string,
  pendingKey: string,
  settlementRef: string,
): Promise<'pending' | 'already_pending' | 'unavailable'> {
  const providerMatch = providerKey.match(/^arcis:x402:provider:[{](0x[0-9a-f]{40})[}]$/)
  const pendingMatch = pendingKey.match(/^arcis:x402:pending:[{](0x[0-9a-f]{40})[}]:0x[0-9a-f]{64}$/)
  if (!providerMatch || !pendingMatch || providerMatch[1] !== pendingMatch[1] ||
      typeof settlementRef !== 'string' || settlementRef.length < 1 || settlementRef.length > 256) return 'unavailable'
  const script = `
    local raw = redis.call('GET', KEYS[2])
    if not raw then return 'unavailable' end
    local settlement = cjson.decode(raw)
    if settlement.status == 'pending' and settlement.settlementRef == ARGV[1] then return 'already_pending' end
    if settlement.status ~= 'settling' then return 'unavailable' end
    local ledgerRaw = redis.call('GET', KEYS[1])
    local data = ledgerRaw and cjson.decode(ledgerRaw) or {}
    local netMicros = (tonumber(settlement.amountMicros) or 0) - (tonumber(settlement.feeMicros) or 0)
    data.totalCallsServed = (tonumber(data.totalCallsServed) or 0) + 1
    data.totalUsdcEarned = tonumber(data.totalUsdcEarned) or 0
    data.unclaimedEarningsUsdc = tonumber(data.unclaimedEarningsUsdc) or 0
    data.pendingUsdc = (tonumber(data.pendingUsdc) or 0) + netMicros / 1000000
    data.withdrawnUsdc = tonumber(data.withdrawnUsdc) or 0
    local serviceId = settlement.serviceId
    if type(serviceId) == 'string' and serviceId ~= '' then
      local services = data.services
      if type(services) ~= 'table' then services = {} end
      local row = services[serviceId]
      if type(row) ~= 'table' then row = { callsServed = 0, pendingMicros = 0, grossMicros = 0 } end
      row.callsServed = (tonumber(row.callsServed) or 0) + 1
      row.pendingMicros = (tonumber(row.pendingMicros) or 0) + netMicros
      row.grossMicros = tonumber(row.grossMicros) or 0
      services[serviceId] = row
      data.services = services
    end
    settlement.status = 'pending'
    settlement.settlementRef = ARGV[1]
    redis.call('SET', KEYS[1], cjson.encode(data))
    redis.call('SET', KEYS[2], cjson.encode(settlement), 'EX', 2592000)
    return 'pending'
  `
  if (getRestConfig()) {
    try {
      const result = await execRest(['EVAL', script, 2, providerKey, pendingKey, settlementRef])
      if (result === 'pending' || result === 'already_pending') return result
    } catch (err) { console.warn('[redisStorage] Upstash accepted settlement update failed:', err) }
  }
  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      const result = await client.eval(script, 2, providerKey, pendingKey, settlementRef)
      if (result === 'pending' || result === 'already_pending') return result
    }
  } catch (err) { console.warn('[redisStorage] ioredis accepted settlement update failed:', err) }
  if (getEnv('NODE_ENV') === 'production') return 'unavailable'
  const pendingItem = memoryStore.get(pendingKey)
  if (!pendingItem || (pendingItem.expiresAt && pendingItem.expiresAt <= Date.now())) return 'unavailable'
  let settlement: PendingProviderSettlement
  let ledger: ProviderLedger
  try {
    settlement = JSON.parse(pendingItem.value)
    if (settlement.status === 'pending' && settlement.settlementRef === settlementRef) return 'already_pending'
    if (settlement.status !== 'settling') return 'unavailable'
    const ledgerItem = memoryStore.get(providerKey)
    ledger = { totalCallsServed: 0, totalUsdcEarned: 0, unclaimedEarningsUsdc: 0, pendingUsdc: 0, withdrawnUsdc: 0, ...(ledgerItem ? JSON.parse(ledgerItem.value) : {}) }
  } catch { return 'unavailable' }
  const netMicros = settlement.amountMicros - (settlement.feeMicros ?? 0)
  ledger.totalCallsServed += 1
  ledger.pendingUsdc = Number((ledger.pendingUsdc + netMicros / 1e6).toFixed(6))
  const serviceRow = ensureProviderServiceRow(ledger, settlement.serviceId)
  serviceRow.callsServed += 1
  serviceRow.pendingMicros += netMicros
  settlement.status = 'pending'
  settlement.settlementRef = settlementRef
  memoryStoreSet(providerKey, { value: JSON.stringify(ledger) })
  memoryStoreSet(pendingKey, { value: JSON.stringify(settlement), expiresAt: pendingItem.expiresAt })
  return 'pending'
}

/** Reads a pending Gateway transfer record by provider and EIP-3009 nonce. */
export async function kvGetPendingProviderSettlement(key: string): Promise<PendingProviderSettlement | null> {
  let raw: string | null = null
  let remoteConfigured = false
  let remoteReadFailed = false
  if (getRestConfig()) {
    remoteConfigured = true
    try {
      const value = await execRest(['GET', key])
      raw = value === null || value === undefined ? null : typeof value === 'string' ? value : JSON.stringify(value)
    } catch (err) {
      remoteReadFailed = true
      console.warn(`[redisStorage] Upstash pending settlement GET failed for "${key}":`, err)
    }
  }
  if (!remoteConfigured || remoteReadFailed) {
    try {
      const client = await getIoredisClient()
      if (client && ioredisAvailable) {
        remoteConfigured = true
        raw = (await client.get(key)) ?? null
        remoteReadFailed = false
      }
    } catch (err) {
      remoteReadFailed = true
      console.warn(`[redisStorage] ioredis pending settlement GET failed for "${key}":`, err)
    }
  }
  if (getEnv('NODE_ENV') === 'production' && (!remoteConfigured || remoteReadFailed)) throw new Error('Durable settlement storage is unavailable')
  if (!remoteConfigured || (remoteReadFailed && getEnv('NODE_ENV') !== 'production')) {
    const item = memoryStore.get(key)
    if (item && (!item.expiresAt || item.expiresAt > Date.now())) raw = item.value
    else if (item) memoryStore.delete(key)
  }
  if (!raw) return null
  try {
    const record = JSON.parse(raw) as PendingProviderSettlement
    const provider = record?.providerAddress?.toLowerCase()
    const nonce = record?.nonce?.toLowerCase()
    const expectedKey = `arcis:x402:pending:{${provider}}:${nonce}`
    if (key !== expectedKey || !/^0x[0-9a-f]{40}$/.test(provider || '') || !/^0x[0-9a-f]{40}$/.test(record.payerAddress) || !/^0x[0-9a-f]{64}$/.test(nonce || '') || !Number.isSafeInteger(record.amountMicros) || record.amountMicros <= 0 || record.amountUsdc !== record.amountMicros / 1_000_000 || (record.feeMicros !== undefined && (!Number.isSafeInteger(record.feeMicros) || record.feeMicros < 0 || record.feeMicros > record.amountMicros)) || (record.recipientAddress !== undefined && !/^0x[0-9a-f]{40}$/.test(record.recipientAddress)) || (record.escrowed !== undefined && typeof record.escrowed !== 'boolean') || typeof record.serviceId !== 'string' || !/^[a-z0-9-]{1,100}$/.test(record.serviceId) || !Number.isFinite(record.createdAt) || !['settling', 'pending', 'confirmed', 'failed'].includes(record.status) || (['pending', 'confirmed'].includes(record.status) && (typeof record.settlementRef !== 'string' || record.settlementRef.length < 1 || record.settlementRef.length > 256)) || (record.settlementRef !== undefined && (typeof record.settlementRef !== 'string' || record.settlementRef.length < 1 || record.settlementRef.length > 256)) || (record.transferId !== undefined && (typeof record.transferId !== 'string' || !isCircleTransferId(record.transferId))) || (record.chainTxHash !== undefined && (typeof record.chainTxHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(record.chainTxHash))) || (record.failureReason !== undefined && (typeof record.failureReason !== 'string' || record.failureReason.length > 500))) return null
    return record
  } catch { return null }
}

/** One Circle transfer credits one settlement. Kept longer than the 30-day settlement records. */
const TRANSFER_CLAIM_SECONDS = 60 * 24 * 60 * 60

/** Atomically moves a Gateway payment from pending to available after Circle reports confirmed/completed. */
export async function kvConfirmPendingProviderSettlement(
  providerKey: string,
  pendingKey: string,
  transferId: string,
  chainTxHash: string | undefined,
): Promise<'confirmed' | 'already_confirmed' | 'transfer_used' | 'unavailable'> {
  const providerMatch = providerKey.match(/^arcis:x402:provider:[{](0x[0-9a-f]{40})[}]$/)
  const pendingMatch = pendingKey.match(/^arcis:x402:pending:[{](0x[0-9a-f]{40})[}]:0x[0-9a-f]{64}$/)
  if (!providerMatch || !pendingMatch || providerMatch[1] !== pendingMatch[1] || !isCircleTransferId(transferId) || (chainTxHash !== undefined && !/^0x[0-9a-fA-F]{64}$/.test(chainTxHash))) return 'unavailable'
  const script = `
    local raw = redis.call('GET', KEYS[2])
    if not raw then return 'unavailable' end
    local settlement = cjson.decode(raw)
    if settlement.status == 'confirmed' then
      if settlement.transferId == ARGV[1] then return 'already_confirmed' end
      return 'unavailable'
    end
    if settlement.status ~= 'pending' then return 'unavailable' end
    local usedBy = redis.call('GET', KEYS[3])
    if usedBy and usedBy ~= KEYS[2] then return 'transfer_used' end
    local ledgerRaw = redis.call('GET', KEYS[1])
    if not ledgerRaw then return 'unavailable' end
    local data = cjson.decode(ledgerRaw)
    local netMicros = (tonumber(settlement.amountMicros) or 0) - (tonumber(settlement.feeMicros) or 0)
    local amount = netMicros / 1000000
    if (tonumber(data.pendingUsdc) or 0) + 0.0000001 < amount then return 'unavailable' end
    data.pendingUsdc = math.floor(((tonumber(data.pendingUsdc) or 0) - amount) * 1000000 + 0.5) / 1000000
    data.totalUsdcEarned = math.floor(((tonumber(data.totalUsdcEarned) or 0) + amount) * 1000000 + 0.5) / 1000000
    local withdrawable = amount
    if settlement.escrowed == false then withdrawable = 0 end
    data.unclaimedEarningsUsdc = math.floor(((tonumber(data.unclaimedEarningsUsdc) or 0) + withdrawable) * 1000000 + 0.5) / 1000000
    if type(data.services) == 'table' and type(settlement.serviceId) == 'string' then
      local row = data.services[settlement.serviceId]
      if type(row) == 'table' then
        row.pendingMicros = math.max(0, (tonumber(row.pendingMicros) or 0) - netMicros)
        row.grossMicros = (tonumber(row.grossMicros) or 0) + netMicros
      end
    end
    settlement.status = 'confirmed'
    settlement.transferId = ARGV[1]
    settlement.chainTxHash = ARGV[2] ~= '' and ARGV[2] or nil
    redis.call('SET', KEYS[1], cjson.encode(data))
    redis.call('SET', KEYS[2], cjson.encode(settlement), 'EX', 2592000)
    redis.call('SET', KEYS[3], KEYS[2], 'EX', ${TRANSFER_CLAIM_SECONDS})
    redis.call('ZREM', KEYS[4], KEYS[2])
    return 'confirmed'
  `
  const transferKey = `arcis:x402:transfer:${transferId.toLowerCase()}`
  if (getRestConfig()) {
    try {
      const result = await execRest(['EVAL', script, 4, providerKey, pendingKey, transferKey, OPEN_SETTLEMENTS_KEY, transferId, chainTxHash || ''])
      if (result === 'confirmed' || result === 'already_confirmed' || result === 'transfer_used') return result
    } catch (err) { console.warn('[redisStorage] Upstash pending settlement confirmation failed:', err) }
  }
  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      const result = await client.eval(script, 4, providerKey, pendingKey, transferKey, OPEN_SETTLEMENTS_KEY, transferId, chainTxHash || '')
      if (result === 'confirmed' || result === 'already_confirmed' || result === 'transfer_used') return result
    }
  } catch (err) { console.warn('[redisStorage] ioredis pending settlement confirmation failed:', err) }

  if (getEnv('NODE_ENV') === 'production') return 'unavailable'
  const pendingItem = memoryStore.get(pendingKey)
  const ledgerItem = memoryStore.get(providerKey)
  if (!pendingItem || !ledgerItem) return 'unavailable'
  let settlement: PendingProviderSettlement
  let ledger: ProviderLedger
  try {
    settlement = JSON.parse(pendingItem.value)
    ledger = { totalCallsServed: 0, totalUsdcEarned: 0, unclaimedEarningsUsdc: 0, pendingUsdc: 0, withdrawnUsdc: 0, ...JSON.parse(ledgerItem.value) }
  } catch { return 'unavailable' }
  if (settlement.status === 'confirmed') return settlement.transferId === transferId ? 'already_confirmed' : 'unavailable'
  if (settlement.status !== 'pending') return 'unavailable'
  const transferClaim = memoryStore.get(transferKey)
  if (transferClaim && transferClaim.value !== pendingKey) return 'transfer_used'
  const netMicros = settlement.amountMicros - (settlement.feeMicros ?? 0)
  const amount = netMicros / 1e6
  if (ledger.pendingUsdc + 1e-7 < amount) return 'unavailable'
  ledger.pendingUsdc = Number((ledger.pendingUsdc - amount).toFixed(6))
  ledger.totalUsdcEarned = Number((ledger.totalUsdcEarned + amount).toFixed(6))
  // Only escrowed earnings sit in the treasury and can be withdrawn from it.
  if (settlement.escrowed !== false) {
    ledger.unclaimedEarningsUsdc = Number((ledger.unclaimedEarningsUsdc + amount).toFixed(6))
  }
  const serviceRow = ensureProviderServiceRow(ledger, settlement.serviceId)
  serviceRow.pendingMicros = Math.max(0, serviceRow.pendingMicros - netMicros)
  serviceRow.grossMicros += netMicros
  settlement.status = 'confirmed'
  settlement.transferId = transferId
  settlement.chainTxHash = chainTxHash
  memoryStoreSet(providerKey, { value: JSON.stringify(ledger) })
  memoryStoreSet(pendingKey, { value: JSON.stringify(settlement), expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000 })
  memoryStoreSet(transferKey, { value: pendingKey, expiresAt: Date.now() + TRANSFER_CLAIM_SECONDS * 1000 })
  memoryOpenSettlements.delete(pendingKey)
  return 'confirmed'
}

/** Removes a failed/never-charged Gateway transfer from pending without crediting provider income. */
export async function kvFailPendingProviderSettlement(
  providerKey: string,
  pendingKey: string,
  transferId: string,
): Promise<'failed' | 'already_failed' | 'already_confirmed' | 'unavailable'> {
  const providerMatch = providerKey.match(/^arcis:x402:provider:[{](0x[0-9a-f]{40})[}]$/)
  const pendingMatch = pendingKey.match(/^arcis:x402:pending:[{](0x[0-9a-f]{40})[}]:0x[0-9a-f]{64}$/)
  if (!providerMatch || !pendingMatch || providerMatch[1] !== pendingMatch[1] || !isCircleTransferId(transferId)) return 'unavailable'
  const script = `
    local raw = redis.call('GET', KEYS[2])
    if not raw then return 'unavailable' end
    local settlement = cjson.decode(raw)
    if settlement.status == 'failed' then
      if settlement.transferId == ARGV[1] then return 'already_failed' end
      return 'unavailable'
    end
    if settlement.status == 'confirmed' then
      if settlement.transferId == ARGV[1] then return 'already_confirmed' end
      return 'unavailable'
    end
    if settlement.status ~= 'pending' then return 'unavailable' end
    local ledgerRaw = redis.call('GET', KEYS[1])
    if not ledgerRaw then return 'unavailable' end
    local data = cjson.decode(ledgerRaw)
    local netMicros = (tonumber(settlement.amountMicros) or 0) - (tonumber(settlement.feeMicros) or 0)
    local amount = netMicros / 1000000
    if (tonumber(data.pendingUsdc) or 0) + 0.0000001 < amount then return 'unavailable' end
    data.pendingUsdc = (tonumber(data.pendingUsdc) or 0) - amount
    if type(data.services) == 'table' and type(settlement.serviceId) == 'string' then
      local row = data.services[settlement.serviceId]
      if type(row) == 'table' then
        row.pendingMicros = math.max(0, (tonumber(row.pendingMicros) or 0) - netMicros)
      end
    end
    settlement.status = 'failed'
    settlement.transferId = ARGV[1]
    settlement.failureReason = 'Circle Gateway reported failed; no provider earnings credited.'
    redis.call('SET', KEYS[1], cjson.encode(data))
    redis.call('SET', KEYS[2], cjson.encode(settlement), 'EX', 2592000)
    redis.call('ZREM', KEYS[3], KEYS[2])
    return 'failed'
  `
  if (getRestConfig()) {
    try {
      const result = await execRest(['EVAL', script, 3, providerKey, pendingKey, OPEN_SETTLEMENTS_KEY, transferId])
      if (result === 'failed' || result === 'already_failed' || result === 'already_confirmed') return result
    } catch (err) { console.warn('[redisStorage] Upstash failed settlement update failed:', err) }
  }
  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      const result = await client.eval(script, 3, providerKey, pendingKey, OPEN_SETTLEMENTS_KEY, transferId)
      if (result === 'failed' || result === 'already_failed' || result === 'already_confirmed') return result
    }
  } catch (err) { console.warn('[redisStorage] ioredis failed settlement update failed:', err) }
  if (getEnv('NODE_ENV') === 'production') return 'unavailable'

  const pendingItem = memoryStore.get(pendingKey)
  const ledgerItem = memoryStore.get(providerKey)
  if (!pendingItem || !ledgerItem) return 'unavailable'
  let settlement: PendingProviderSettlement
  let ledger: ProviderLedger
  try {
    settlement = JSON.parse(pendingItem.value)
    ledger = { totalCallsServed: 0, totalUsdcEarned: 0, unclaimedEarningsUsdc: 0, pendingUsdc: 0, withdrawnUsdc: 0, ...JSON.parse(ledgerItem.value) }
  } catch { return 'unavailable' }
  if (settlement.status === 'failed') return settlement.transferId === transferId ? 'already_failed' : 'unavailable'
  if (settlement.status === 'confirmed') return settlement.transferId === transferId ? 'already_confirmed' : 'unavailable'
  if (settlement.status !== 'pending') return 'unavailable'
  const netMicros = settlement.amountMicros - (settlement.feeMicros ?? 0)
  const amount = netMicros / 1e6
  if (ledger.pendingUsdc + 1e-7 < amount) return 'unavailable'
  ledger.pendingUsdc = Number((ledger.pendingUsdc - amount).toFixed(6))
  const serviceRow = ensureProviderServiceRow(ledger, settlement.serviceId)
  serviceRow.pendingMicros = Math.max(0, serviceRow.pendingMicros - netMicros)
  settlement.status = 'failed'
  settlement.transferId = transferId
  settlement.failureReason = 'Circle Gateway reported failed; no provider earnings credited.'
  memoryStoreSet(providerKey, { value: JSON.stringify(ledger) })
  memoryStoreSet(pendingKey, { value: JSON.stringify(settlement), expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000 })
  memoryOpenSettlements.delete(pendingKey)
  return 'failed'
}

const LEDGER_OPERATION_KEY =
  /^arcis:x402:(?:settlement:\{(0x[0-9a-f]{40})\}:0x[0-9a-f]{64}|ledger-op:\{(0x[0-9a-f]{40})\}:(?:withdraw|refund):[0-9a-f-]{36})$/

/**
 * Atomically applies provider earnings/withdrawal deltas to the shared JSON ledger record.
 *
 * A lost answer does not say whether the change was applied. With an `idempotencyKey` the same
 * operation is sent once more, and a `duplicate` then proves that the first one arrived. Without a
 * key, or when both answers are lost, the result is `unavailable`: never a second driver.
 */
export async function kvUpdateProviderLedger(
  key: string,
  delta: {
    calls?: number
    earnedMicros?: number
    withdrawMicros?: number
    /** Reverses a withdrawal whose payout failed: the provider keeps the balance. */
    refundWithdrawMicros?: number
    idempotencyKey?: string
  }
): Promise<ProviderLedgerDeltaResult> {
  const calls = Math.max(0, Math.trunc(delta.calls || 0))
  const earnedMicros = Math.max(0, Math.trunc(delta.earnedMicros || 0))
  const withdrawMicros = Math.max(0, Math.trunc(delta.withdrawMicros || 0))
  const refundMicros = Math.max(0, Math.trunc(delta.refundWithdrawMicros || 0))
  const idempotencyKey = delta.idempotencyKey || ''
  if (!calls && !earnedMicros && !withdrawMicros && !refundMicros) return { status: 'unavailable' }
  if (idempotencyKey) {
    const match = idempotencyKey.match(LEDGER_OPERATION_KEY)
    if (!match || key !== `arcis:x402:provider:{${match[1] || match[2]}}`) return { status: 'unavailable' }
  }
  const script = `
    local raw = redis.call('GET', KEYS[1])
    if KEYS[2] and KEYS[2] ~= '' and KEYS[2] ~= KEYS[1] and redis.call('EXISTS', KEYS[2]) == 1 then
      return cjson.encode({status='duplicate', ledger=raw and cjson.decode(raw) or nil})
    end
    local data = raw and cjson.decode(raw) or {}
    local calls = tonumber(data.totalCallsServed) or 0
    local pending = math.floor((tonumber(data.pendingUsdc) or 0) * 1000000 + 0.5)
    local earned = math.floor((tonumber(data.totalUsdcEarned) or 0) * 1000000 + 0.5)
    local unclaimed = math.floor((tonumber(data.unclaimedEarningsUsdc) or 0) * 1000000 + 0.5)
    local withdrawn = math.floor((tonumber(data.withdrawnUsdc) or 0) * 1000000 + 0.5)
    if unclaimed < tonumber(ARGV[3]) then
      data.totalCallsServed = calls
      data.totalUsdcEarned = earned / 1000000
      data.pendingUsdc = pending / 1000000
      data.unclaimedEarningsUsdc = unclaimed / 1000000
      data.withdrawnUsdc = withdrawn / 1000000
      return cjson.encode({status='insufficient', ledger=data})
    end
    calls = calls + tonumber(ARGV[1])
    earned = earned + tonumber(ARGV[2])
    unclaimed = unclaimed + tonumber(ARGV[2]) - tonumber(ARGV[3]) + tonumber(ARGV[4])
    withdrawn = math.max(0, withdrawn + tonumber(ARGV[3]) - tonumber(ARGV[4]))
    data.totalCallsServed = calls
    data.totalUsdcEarned = earned / 1000000
    data.pendingUsdc = pending / 1000000
    data.unclaimedEarningsUsdc = unclaimed / 1000000
    data.withdrawnUsdc = withdrawn / 1000000
    redis.call('SET', KEYS[1], cjson.encode(data))
    if KEYS[2] and KEYS[2] ~= '' and KEYS[2] ~= KEYS[1] then redis.call('SET', KEYS[2], '1', 'EX', 604800) end
    return cjson.encode({status='updated', ledger=data})
  `
  const parseResult = (raw: unknown): ProviderLedgerDeltaResult | null => {
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
      if (parsed?.status === 'duplicate') return { status: 'duplicate', ledger: parsed.ledger }
      if (parsed?.status === 'updated' || parsed?.status === 'insufficient') {
        return { status: parsed.status, ledger: parsed.ledger }
      }
    } catch (err) {
      // A stored ledger payload that no longer parses is data loss the caller must be able to see:
      // this returns null ("no ledger"), so the failure is logged rather than swallowed.
      console.warn('[redisStorage] Provider-ledger payload could not be parsed; treating it as absent:', err)
    }
    return null
  }

  const scriptKeys = idempotencyKey ? [key, idempotencyKey] : [key]
  const scriptArgs = [calls, earnedMicros, withdrawMicros, refundMicros]
  const client = getRestConfig() ? null : await getIoredisClient().catch((err) => {
    console.warn('[redisStorage] ioredis connection for the provider ledger failed:', err)
    return null
  })
  if (getRestConfig() || (client && ioredisAvailable)) {
    for (let attempt = 0; attempt < (idempotencyKey ? 2 : 1); attempt += 1) {
      try {
        const result = parseResult(
          client
            ? await client.eval(script, scriptKeys.length, ...scriptKeys, ...scriptArgs)
            : await execRest(['EVAL', script, scriptKeys.length, ...scriptKeys, ...scriptArgs])
        )
        if (result?.status === 'duplicate' && attempt > 0 && result.ledger) return { status: 'updated', ledger: result.ledger }
        if (result) return result
      } catch (err) {
        console.warn(`[redisStorage] Atomic provider update got no answer for "${key}":`, err)
      }
    }
    return { status: 'unavailable' }
  }

  if (getEnv('NODE_ENV') === 'production') return { status: 'unavailable' }
  const item = memoryStore.get(key)
  if (idempotencyKey) {
    const idempotencyItem = memoryStore.get(idempotencyKey)
    if (idempotencyItem && (!idempotencyItem.expiresAt || idempotencyItem.expiresAt > Date.now())) return { status: 'duplicate' }
  }
  let ledger: ProviderLedger = { totalCallsServed: 0, totalUsdcEarned: 0, unclaimedEarningsUsdc: 0, pendingUsdc: 0, withdrawnUsdc: 0 }
  if (item && (!item.expiresAt || item.expiresAt > Date.now())) {
    try {
      ledger = { ...ledger, ...JSON.parse(item.value) }
    } catch (err) {
      // Same as above: an unreadable ledger entry would otherwise reset the counters silently.
      console.warn('[redisStorage] In-memory provider-ledger entry could not be parsed; starting from zeroes:', err)
    }
  }
  const unclaimedMicros = Math.round(ledger.unclaimedEarningsUsdc * 1e6)
  if (unclaimedMicros < withdrawMicros) return { status: 'insufficient', ledger }
  ledger = {
    totalCallsServed: ledger.totalCallsServed + calls,
    totalUsdcEarned: Number((ledger.totalUsdcEarned + earnedMicros / 1e6).toFixed(6)),
    pendingUsdc: Number((ledger.pendingUsdc || 0).toFixed(6)),
    unclaimedEarningsUsdc: Number(((unclaimedMicros + earnedMicros - withdrawMicros + refundMicros) / 1e6).toFixed(6)),
    withdrawnUsdc: Number(
      (Math.max(0, Math.round(ledger.withdrawnUsdc * 1e6) + withdrawMicros - refundMicros) / 1e6).toFixed(6)
    ),
    // Withdrawals are wallet-wide; the per-service breakdown must survive the rewrite.
    services: ledger.services,
  }
  memoryStoreSet(key, { value: JSON.stringify(ledger) })
  if (idempotencyKey) memoryStoreSet(idempotencyKey, { value: '1', expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000 })
  return { status: 'updated', ledger }
}

export async function kvSet(key: string, value: string, exSeconds?: number): Promise<boolean> {
  let saved = false

  // 1. Try Upstash REST
  if (getRestConfig()) {
    try {
      const cmd = exSeconds && exSeconds > 0
        ? ['SET', key, value, 'EX', exSeconds]
        : ['SET', key, value]
      const res = await execRest(cmd)
      if (res === 'OK') {
        saved = true
      }
    } catch (err) {
      console.warn(`[redisStorage] Upstash REST SET failed for "${key}":`, err)
    }
  }

  // 2. Try ioredis TCP/TLS if not saved
  if (!saved) {
    try {
      const client = await getIoredisClient()
      if (client && ioredisAvailable) {
        if (exSeconds && exSeconds > 0) {
          await client.setex(key, exSeconds, value)
        } else {
          await client.set(key, value)
        }
        saved = true
      }
    } catch (err) {
      console.warn(`[redisStorage] ioredis SET failed for "${key}":`, err)
    }
  }

  // 3. Always mirror to in-memory store for resilience
  const expiresAt = exSeconds && exSeconds > 0 ? Date.now() + exSeconds * 1000 : undefined
  memoryStoreSet(key, { value, expiresAt })

  return saved
}

/**
 * Delete a key from storage.
 */
/** Deletes a lock key only if its value still matches the caller's token. */
export async function kvDelIfValue(key: string, expectedValue: string): Promise<boolean> {
  const script = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end"
  if (getRestConfig()) {
    try {
      const result = await execRest(['EVAL', script, 1, key, expectedValue])
      if (typeof result === 'number') return result === 1
    } catch (err) {
      console.warn(`[redisStorage] Upstash compare-and-delete failed for \"${key}\":`, err)
    }
  }
  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) return (await client.eval(script, 1, key, expectedValue)) === 1
  } catch (err) {
    console.warn(`[redisStorage] ioredis compare-and-delete failed for \"${key}\":`, err)
  }
  if (getEnv('NODE_ENV') === 'production') return false
  const item = memoryStore.get(key)
  if (item?.value === expectedValue) {
    memoryStore.delete(key)
    return true
  }
  return false
}

export async function kvDel(key: string): Promise<boolean> {
  let deleted = false

  if (getRestConfig()) {
    try {
      await execRest(['DEL', key])
      deleted = true
    } catch (err) {
      noteDriverFailure('kvDel (Upstash REST)', err)
    }
  }

  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      await client.del(key)
      deleted = true
    }
  } catch (err) {
    noteDriverFailure('kvDel (ioredis)', err)
  }

  memoryStore.delete(key)
  return deleted
}

/**
 * Get remaining TTL for a key in seconds (-1 if no expiry, -2 if not found).
 */
export async function kvTtl(key: string): Promise<number> {
  if (getRestConfig()) {
    try {
      const res = await execRest(['TTL', key])
      return typeof res === 'number' ? res : -1
    } catch (err) {
      noteDriverFailure('kvTtl (Upstash REST)', err)
    }
  }

  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      const ttl = await client.ttl(key)
      return ttl
    }
  } catch (err) {
    noteDriverFailure('kvTtl (ioredis)', err)
  }

  const item = memoryStore.get(key)
  if (!item) return -2
  if (!item.expiresAt) return -1
  const remaining = Math.max(0, Math.round((item.expiresAt - Date.now()) / 1000))
  return remaining
}

/**
 * Atomic increment for rate-limiting.
 */
export async function kvIncr(
  key: string,
  expireSeconds = 60
): Promise<{ current: number; ttl: number }> {
  if (getRestConfig()) {
    try {
      const current = await execRest(['INCR', key])
      if (current === 1 && expireSeconds > 0) {
        await execRest(['EXPIRE', key, expireSeconds])
      }
      const ttl = await execRest(['TTL', key])
      return {
        current: Number(current) || 1,
        ttl: typeof ttl === 'number' && ttl > 0 ? ttl : expireSeconds,
      }
    } catch (err) {
      console.warn(`[redisStorage] Upstash REST INCR failed for "${key}":`, err)
    }
  }

  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      const current = await client.incr(key)
      if (current === 1 && expireSeconds > 0) {
        await client.expire(key, expireSeconds)
      }
      const ttl = await client.ttl(key)
      return {
        current: Number(current) || 1,
        ttl: ttl > 0 ? ttl : expireSeconds,
      }
    }
  } catch (err) {
    noteDriverFailure('incrementCounter (ioredis)', err)
  }

  // In-memory fallback
  const now = Date.now()
  let entry = memoryCounters.get(key)
  if (!entry || entry.expiresAt <= now) {
    entry = { count: 1, expiresAt: now + expireSeconds * 1000 }
    boundedMemorySet(memoryCounters, MAX_MEMORY_COUNTER_ENTRIES, key, entry)
    return { current: 1, ttl: expireSeconds }
  }

  entry.count += 1
  const ttl = Math.max(1, Math.round((entry.expiresAt - now) / 1000))
  return { current: entry.count, ttl }
}

/**
 * Runs a Lua script atomically against the shared store.
 *
 * Returns `null` when no durable driver answered, so callers can decide whether a process-local
 * fallback is acceptable instead of treating a memory read as shared state.
 */
export async function kvEval(
  script: string,
  keys: string[],
  args: Array<string | number>
): Promise<unknown | null> {
  if (getRestConfig()) {
    try {
      const result = await execRest(['EVAL', script, keys.length, ...keys, ...args])
      if (result !== null && result !== undefined) return result
    } catch (err) {
      console.warn('[redisStorage] Upstash REST EVAL failed, falling back:', err)
    }
  }

  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      return await client.eval(script, keys.length, ...keys, ...args)
    }
  } catch (err) {
    console.warn('[redisStorage] ioredis EVAL failed:', err)
  }

  return null
}

/**
 * Reads a whole hash. `null` means no durable driver answered, which is distinct from `{}` for a
 * hash that simply has no fields yet.
 */
export async function kvHgetall(key: string): Promise<Record<string, string> | null> {
  if (getRestConfig()) {
    try {
      const result = await execRest(['HGETALL', key])
      if (Array.isArray(result)) {
        const flat: Record<string, string> = {}
        for (let index = 0; index + 1 < result.length; index += 2) {
          flat[String(result[index])] = String(result[index + 1])
        }
        return flat
      }
      if (result && typeof result === 'object') {
        const mapped: Record<string, string> = {}
        for (const [field, value] of Object.entries(result as Record<string, unknown>)) {
          mapped[field] = String(value)
        }
        return mapped
      }
      return {}
    } catch (err) {
      console.warn(`[redisStorage] Upstash REST HGETALL failed for "${key}", falling back:`, err)
    }
  }

  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      const result = await client.hgetall(key)
      if (result && typeof result === 'object') return result as Record<string, string>
    }
  } catch (err) {
    console.warn(`[redisStorage] ioredis HGETALL failed for "${key}":`, err)
  }

  return null
}

/**
 * Check whether a live remote storage (Upstash REST or ioredis) is available.
 */
export async function isStorageAvailable(): Promise<boolean> {
  if (getRestConfig()) {
    try {
      const pong = await execRest(['PING'])
      if (pong === 'PONG') return true
    } catch (err) {
      noteDriverFailure('isStorageAvailable (Upstash REST)', err)
    }
  }

  try {
    const client = await getIoredisClient()
    if (client && ioredisAvailable) {
      return true
    }
  } catch (err) {
    noteDriverFailure('isStorageAvailable (ioredis)', err)
  }

  return false
}

export function getStorageDriver(): 'upstash-rest' | 'ioredis' | 'memory' {
  if (getRestConfig()) return 'upstash-rest'
  if (ioredisAvailable) return 'ioredis'
  return 'memory'
}

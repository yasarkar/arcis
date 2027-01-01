// api/_utils/x402Stats.ts
// Protocol-wide paid-call counters, rolling p95 execution latency, throttled health uptime, and
// empirical provider reputation for the AI Services surface.
//
// Vercel runs every invocation in a fresh, isolated process, so a module-level counter is not a
// metric — it is a per-instance coincidence. These counters therefore live in the shared store and
// move only through atomic scripts with idempotency/throttle keys. Keys are namespaced by
// `VERCEL_ENV` so preview traffic can never inflate the number the public page shows.
//
// Nothing here fabricates a value: with no durable driver the snapshot reports
// `source: 'unavailable'` and surfaces render `null` / `—` instead of a zero or static target.

import { computeProviderReputationScore } from '../../src/services/serviceStats.js'
import type {
  PlatformStatsProviderRow,
  PlatformStatsServiceRow,
  PlatformStatsSnapshot,
} from '../../src/types/x402.js'
import { kvEval, kvHgetall } from './redisStorage.js'

function getEnv(key: string): string {
  const localEnv = (typeof process !== 'undefined' && process.env) || {}
  const globalEnv = (typeof globalThis !== 'undefined' && (globalThis as any).process?.env) || {}
  const val = localEnv[key] || globalEnv[key] || ''
  return String(val).replace(/^["']|["']$/g, '').trim()
}

/** Storage-schema version. Bump only when the field layout below changes incompatibly. */
export const PLATFORM_STATS_VERSION = 'v1'

/** Claim keys outlive the 30-day settlement records they deduplicate. */
const CLAIM_TTL_SECONDS = 30 * 24 * 60 * 60

/**
 * At most one sample per service, outcome and minute. Each outcome has its own slot, so a good probe
 * cannot keep a failed call out of the uptime figure.
 */
export const HEALTH_PROBE_THROTTLE_SECONDS = 60

/** Rolling execution-duration window kept per service for live p95 computation. */
export const MAX_LATENCY_SAMPLES = 50
const MAX_VALID_LATENCY_MS = 300_000

const ACCEPTED_FIELD = 'accepted'
const SETTLED_FIELD = 'settled'
const FAILED_FIELD = 'failed'
const VOLUME_FIELD = 'volumeMicros'
const UPDATED_AT_FIELD = 'updatedAt'

const SERVICE_ACCEPTED_PREFIX = 'svc:'
const SERVICE_SETTLED_PREFIX = 'svcSettled:'
const SERVICE_FAILED_PREFIX = 'svcFailed:'
const SERVICE_LATENCY_PREFIX = 'svcLat:'
const SERVICE_UP_OK_PREFIX = 'svcUpOk:'
const SERVICE_UP_FAIL_PREFIX = 'svcUpFail:'

const PROVIDER_ACCEPTED_PREFIX = 'prov:'
const PROVIDER_SETTLED_PREFIX = 'provSettled:'
const PROVIDER_FAILED_PREFIX = 'provFailed:'

const ADDRESS_SHAPE = /^0x[0-9a-f]{40}$/
const NONCE_SHAPE = /^0x[0-9a-f]{64}$/
const SERVICE_ID_SHAPE = /^[a-z0-9-]{1,100}$/

/**
 * One script, one round trip: claim the authorization, increment global/service/provider counters,
 * and append bounded execution latency when present.
 */
const RECORD_SCRIPT = `
local claimed = redis.call('SET', KEYS[2], '1', 'EX', ${CLAIM_TTL_SECONDS}, 'NX')
if not claimed then return 'duplicate' end
redis.call('HINCRBY', KEYS[1], ARGV[1], 1)
local volume = tonumber(ARGV[2])
if volume and volume > 0 then redis.call('HINCRBY', KEYS[1], ARGV[3], volume) end
if ARGV[4] ~= '' then redis.call('HINCRBY', KEYS[1], ARGV[4], 1) end
if ARGV[5] ~= '' then redis.call('HINCRBY', KEYS[1], ARGV[5], 1) end
local lat = tonumber(ARGV[8])
if lat and lat >= 0 and ARGV[9] ~= '' then
  local cur = redis.call('HGET', KEYS[1], ARGV[9])
  local sample = tostring(math.floor(lat))
  local nextLat = (cur and cur ~= '') and (cur .. ',' .. sample) or sample
  local n = 0
  for _ in string.gmatch(nextLat, '[^,]+') do n = n + 1 end
  while n > ${MAX_LATENCY_SAMPLES} do
    nextLat = string.gsub(nextLat, '^[^,]+,', '', 1)
    n = n - 1
  end
  redis.call('HSET', KEYS[1], ARGV[9], nextLat)
end
redis.call('HSET', KEYS[1], ARGV[6], ARGV[7])
return 'recorded'
`

/**
 * Throttled per-service readiness counter: records at most one sample per HEALTH_PROBE_THROTTLE_SECONDS.
 */
const HEALTH_SCRIPT = `
local claimed = redis.call('SET', KEYS[2], '1', 'EX', ${HEALTH_PROBE_THROTTLE_SECONDS}, 'NX')
if not claimed then return 'duplicate' end
redis.call('HINCRBY', KEYS[1], ARGV[1], 1)
redis.call('HSET', KEYS[1], ARGV[2], ARGV[3])
return 'recorded'
`

export type PlatformCallKind = 'accepted' | 'settled' | 'failed'

export type PlatformCallInput = {
  providerAddress: string
  nonce: string
  serviceId: string
  /** Exact USDC amount in 6-decimal base units. Ignored for `settled` (already counted once). */
  amountMicros?: number
  /** Measured server execution duration in ms (`accepted` / `failed` calls only). */
  latencyMs?: number
}

export type PlatformRecordResult = 'recorded' | 'duplicate' | 'unavailable'

/** Preview and production share one Redis database, so the environment must be part of the key. */
export function getPlatformStatsNamespace(): string {
  const raw = getEnv('VERCEL_ENV') || getEnv('NODE_ENV') || 'development'
  const slug = raw.toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 32)
  return slug || 'development'
}

export function platformStatsKey(namespace: string = getPlatformStatsNamespace()): string {
  return `arcis:x402:stats:${PLATFORM_STATS_VERSION}:${namespace}`
}

function claimKey(kind: PlatformCallKind, providerAddress: string, nonce: string): string {
  return `${platformStatsKey()}:claim:${kind}:${providerAddress.toLowerCase()}:${nonce.toLowerCase()}`
}

function healthThrottleKey(serviceId: string, healthy: boolean): string {
  return `${platformStatsKey()}:health:${serviceId}:${healthy ? 'ok' : 'fail'}`
}

function isProduction(): boolean {
  return getEnv('NODE_ENV') === 'production'
}

// Process-local mirror for local development and tests only. Never read in production.
const memoryHash = new Map<string, string>()
const memoryClaims = new Set<string>()
const memoryHealthThrottle = new Map<string, number>()

const SERVICE_COUNTER_FIELDS: Record<
  PlatformCallKind,
  { globalField: string; servicePrefix: string; providerPrefix: string }
> = {
  accepted: {
    globalField: ACCEPTED_FIELD,
    servicePrefix: SERVICE_ACCEPTED_PREFIX,
    providerPrefix: PROVIDER_ACCEPTED_PREFIX,
  },
  settled: {
    globalField: SETTLED_FIELD,
    servicePrefix: SERVICE_SETTLED_PREFIX,
    providerPrefix: PROVIDER_SETTLED_PREFIX,
  },
  failed: {
    globalField: FAILED_FIELD,
    servicePrefix: SERVICE_FAILED_PREFIX,
    providerPrefix: PROVIDER_FAILED_PREFIX,
  },
}

function normalizeLatencySample(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return -1
  return Math.min(MAX_VALID_LATENCY_MS, Math.round(value))
}

function memoryBump(field: string, by: number): void {
  const cur = Number(memoryHash.get(field) || 0)
  memoryHash.set(field, String((Number.isFinite(cur) ? cur : 0) + by))
}

function memoryRecord(kind: PlatformCallKind, input: PlatformCallInput): PlatformRecordResult {
  if (isProduction()) return 'unavailable'
  const lowerProvider = input.providerAddress.toLowerCase()
  const claim = claimKey(kind, lowerProvider, input.nonce)
  if (memoryClaims.has(claim)) return 'duplicate'
  memoryClaims.add(claim)

  const { globalField, servicePrefix, providerPrefix } = SERVICE_COUNTER_FIELDS[kind]
  memoryBump(globalField, 1)
  if (kind === 'accepted') {
    const micros = Math.max(0, Math.trunc(input.amountMicros || 0))
    if (micros > 0) memoryBump(VOLUME_FIELD, micros)
  }
  memoryBump(`${servicePrefix}${input.serviceId}`, 1)
  memoryBump(`${providerPrefix}${lowerProvider}`, 1)

  const latency = kind === 'settled' ? -1 : normalizeLatencySample(input.latencyMs)
  if (latency >= 0) {
    const latField = `${SERVICE_LATENCY_PREFIX}${input.serviceId}`
    const existing = memoryHash.get(latField)
    const parts = existing ? existing.split(',').filter(Boolean) : []
    parts.push(String(latency))
    while (parts.length > MAX_LATENCY_SAMPLES) parts.shift()
    memoryHash.set(latField, parts.join(','))
  }

  memoryHash.set(UPDATED_AT_FIELD, String(Date.now()))
  return 'recorded'
}

function isValidCallInput(input: PlatformCallInput): boolean {
  if (!ADDRESS_SHAPE.test(String(input.providerAddress || '').toLowerCase())) return false
  if (!NONCE_SHAPE.test(String(input.nonce || '').toLowerCase())) return false
  if (!SERVICE_ID_SHAPE.test(String(input.serviceId || ''))) return false
  if (
    input.amountMicros !== undefined &&
    (!Number.isSafeInteger(input.amountMicros) || input.amountMicros < 0)
  ) {
    return false
  }
  if (
    input.latencyMs !== undefined &&
    (typeof input.latencyMs !== 'number' || !Number.isFinite(input.latencyMs) || input.latencyMs < 0)
  ) {
    return false
  }
  return true
}

/**
 * Counts one facilitator-accepted, Circle-settled, or voided/failed call, plus provider attribution
 * and bounded execution latency. Never throws: accounting must not fail a payment.
 */
export async function recordPlatformCall(
  kind: PlatformCallKind,
  input: PlatformCallInput
): Promise<PlatformRecordResult> {
  try {
    if (!isValidCallInput(input)) return 'unavailable'
    const lowerProvider = input.providerAddress.toLowerCase()
    const key = platformStatsKey()
    const claim = claimKey(kind, lowerProvider, input.nonce)
    const { globalField, servicePrefix, providerPrefix } = SERVICE_COUNTER_FIELDS[kind]
    const volumeMicros = kind === 'accepted' ? Math.max(0, Math.trunc(input.amountMicros || 0)) : 0
    const serviceField = `${servicePrefix}${input.serviceId}`
    const providerField = `${providerPrefix}${lowerProvider}`
    const latency = kind === 'settled' ? -1 : normalizeLatencySample(input.latencyMs)
    const latencyField = latency >= 0 ? `${SERVICE_LATENCY_PREFIX}${input.serviceId}` : ''

    const result = await kvEval(
      RECORD_SCRIPT,
      [key, claim],
      [
        globalField,
        volumeMicros,
        VOLUME_FIELD,
        serviceField,
        providerField,
        UPDATED_AT_FIELD,
        Date.now(),
        latency,
        latencyField,
      ]
    )
    if (result === 'recorded' || result === 'duplicate') return result
    return memoryRecord(kind, input)
  } catch (err) {
    console.warn('[x402-stats] Platform call counter update failed:', err)
    return 'unavailable'
  }
}

/**
 * Records a throttled server readiness sample (max 1 per minute per service and outcome) so `uptimePct`
 * reflects real server availability over time rather than a hardcoded SLA claim.
 */
export async function recordServiceHealthSample(
  serviceId: string,
  healthy: boolean,
  now: number = Date.now()
): Promise<PlatformRecordResult> {
  try {
    if (!SERVICE_ID_SHAPE.test(String(serviceId || ''))) return 'unavailable'
    const key = platformStatsKey()
    const throttle = healthThrottleKey(serviceId, healthy)
    const field = `${healthy ? SERVICE_UP_OK_PREFIX : SERVICE_UP_FAIL_PREFIX}${serviceId}`

    const result = await kvEval(HEALTH_SCRIPT, [key, throttle], [field, UPDATED_AT_FIELD, now])
    if (result === 'recorded' || result === 'duplicate') return result

    if (isProduction()) return 'unavailable'
    const expiresAt = memoryHealthThrottle.get(throttle) || 0
    if (expiresAt > now) return 'duplicate'
    memoryHealthThrottle.set(throttle, now + HEALTH_PROBE_THROTTLE_SECONDS * 1000)
    memoryBump(field, 1)
    memoryHash.set(UPDATED_AT_FIELD, String(now))
    return 'recorded'
  } catch (err) {
    console.warn('[x402-stats] Service health sample update failed:', err)
    return 'unavailable'
  }
}

function toCount(value: string | undefined): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0
}

function round6(value: number): number {
  return Number(value.toFixed(6))
}

/** Nearest-rank p95 over non-negative latency samples, or `null` when empty. */
export function computeP95LatencyMs(samples: number[]): number | null {
  const valid = samples
    .filter((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0)
    .map((value) => Math.round(value))
  if (valid.length === 0) return null
  valid.sort((a, b) => a - b)
  const index = Math.min(valid.length - 1, Math.max(0, Math.ceil(valid.length * 0.95) - 1))
  return valid[index]
}

function parseLatencyList(raw: string | undefined): number[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((value) => Number.isFinite(value) && value >= 0)
}

function emptySnapshot(source: PlatformStatsSnapshot['source']): PlatformStatsSnapshot {
  return {
    source,
    acceptedCalls: 0,
    settledCalls: 0,
    volumeUsdc: 0,
    byService: [],
    byProvider: [],
    updatedAt: null,
  }
}

interface MutableServiceStats {
  serviceId: string
  acceptedCalls: number
  settledCalls: number
  failedCalls: number
  latencies: number[]
  upOk: number
  upFail: number
}

interface MutableProviderStats {
  providerAddress: string
  acceptedCalls: number
  settledCalls: number
  failedCalls: number
}

/** Builds the public snapshot from a flat hash of counter & telemetry fields. */
export function parsePlatformStats(
  hash: Record<string, string>,
  source: PlatformStatsSnapshot['source']
): PlatformStatsSnapshot {
  const services = new Map<string, MutableServiceStats>()
  const providers = new Map<string, MutableProviderStats>()

  const getService = (serviceId: string): MutableServiceStats => {
    let row = services.get(serviceId)
    if (!row) {
      row = {
        serviceId,
        acceptedCalls: 0,
        settledCalls: 0,
        failedCalls: 0,
        latencies: [],
        upOk: 0,
        upFail: 0,
      }
      services.set(serviceId, row)
    }
    return row
  }

  const getProvider = (providerAddress: string): MutableProviderStats => {
    const lower = providerAddress.toLowerCase()
    let row = providers.get(lower)
    if (!row) {
      row = { providerAddress: lower, acceptedCalls: 0, settledCalls: 0, failedCalls: 0 }
      providers.set(lower, row)
    }
    return row
  }

  for (const [field, value] of Object.entries(hash)) {
    if (field.startsWith(SERVICE_ACCEPTED_PREFIX)) {
      const id = field.slice(SERVICE_ACCEPTED_PREFIX.length)
      if (id) getService(id).acceptedCalls = toCount(value)
    } else if (field.startsWith(SERVICE_SETTLED_PREFIX)) {
      const id = field.slice(SERVICE_SETTLED_PREFIX.length)
      if (id) getService(id).settledCalls = toCount(value)
    } else if (field.startsWith(SERVICE_FAILED_PREFIX)) {
      const id = field.slice(SERVICE_FAILED_PREFIX.length)
      if (id) getService(id).failedCalls = toCount(value)
    } else if (field.startsWith(SERVICE_LATENCY_PREFIX)) {
      const id = field.slice(SERVICE_LATENCY_PREFIX.length)
      if (id) getService(id).latencies = parseLatencyList(value)
    } else if (field.startsWith(SERVICE_UP_OK_PREFIX)) {
      const id = field.slice(SERVICE_UP_OK_PREFIX.length)
      if (id) getService(id).upOk = toCount(value)
    } else if (field.startsWith(SERVICE_UP_FAIL_PREFIX)) {
      const id = field.slice(SERVICE_UP_FAIL_PREFIX.length)
      if (id) getService(id).upFail = toCount(value)
    } else if (field.startsWith(PROVIDER_ACCEPTED_PREFIX)) {
      const addr = field.slice(PROVIDER_ACCEPTED_PREFIX.length)
      if (ADDRESS_SHAPE.test(addr)) getProvider(addr).acceptedCalls = toCount(value)
    } else if (field.startsWith(PROVIDER_SETTLED_PREFIX)) {
      const addr = field.slice(PROVIDER_SETTLED_PREFIX.length)
      if (ADDRESS_SHAPE.test(addr)) getProvider(addr).settledCalls = toCount(value)
    } else if (field.startsWith(PROVIDER_FAILED_PREFIX)) {
      const addr = field.slice(PROVIDER_FAILED_PREFIX.length)
      if (ADDRESS_SHAPE.test(addr)) getProvider(addr).failedCalls = toCount(value)
    }
  }

  const byService: PlatformStatsServiceRow[] = [...services.values()]
    .map((entry) => {
      const uptimeChecks = entry.upOk + entry.upFail
      return {
        serviceId: entry.serviceId,
        acceptedCalls: entry.acceptedCalls,
        settledCalls: entry.settledCalls,
        failedCalls: entry.failedCalls,
        p95LatencyMs: computeP95LatencyMs(entry.latencies),
        uptimePct:
          uptimeChecks > 0
            ? Number(((entry.upOk / uptimeChecks) * 100).toFixed(2))
            : null,
        uptimeChecks,
      }
    })
    .sort(
      (a, b) =>
        b.acceptedCalls - a.acceptedCalls ||
        b.failedCalls - a.failedCalls ||
        a.serviceId.localeCompare(b.serviceId)
    )

  const byProvider: PlatformStatsProviderRow[] = [...providers.values()]
    .map((entry) => ({
      providerAddress: entry.providerAddress,
      acceptedCalls: entry.acceptedCalls,
      settledCalls: entry.settledCalls,
      failedCalls: entry.failedCalls,
      reputationScore: computeProviderReputationScore(entry.acceptedCalls, entry.failedCalls),
    }))
    .sort(
      (a, b) =>
        b.acceptedCalls - a.acceptedCalls ||
        b.failedCalls - a.failedCalls ||
        a.providerAddress.localeCompare(b.providerAddress)
    )

  const updatedAt = toCount(hash[UPDATED_AT_FIELD])
  return {
    source,
    acceptedCalls: toCount(hash[ACCEPTED_FIELD]),
    settledCalls: toCount(hash[SETTLED_FIELD]),
    volumeUsdc: round6(toCount(hash[VOLUME_FIELD]) / 1_000_000),
    byService,
    byProvider,
    updatedAt: updatedAt > 0 ? updatedAt : null,
  }
}

/**
 * Reads the shared snapshot. Order: durable store -> process-local (development only) -> unavailable.
 */
export async function readPlatformStats(): Promise<PlatformStatsSnapshot> {
  let hash: Record<string, string> | null = null
  try {
    hash = await kvHgetall(platformStatsKey())
  } catch (err) {
    console.warn('[x402-stats] Platform stats read failed:', err)
    hash = null
  }

  if (hash && Object.keys(hash).length > 0) return parsePlatformStats(hash, 'ledger')

  if (!isProduction() && memoryHash.size > 0) {
    const local: Record<string, string> = {}
    for (const [field, value] of memoryHash.entries()) local[field] = value
    return parsePlatformStats(local, 'memory')
  }

  // A durable driver that answered with an empty hash is a real zero; no driver at all is not.
  if (hash) return parsePlatformStats(hash, 'ledger')
  return emptySnapshot('unavailable')
}

/** Test helper: clears the process-local mirror. */
export function __resetPlatformStatsForTests(): void {
  memoryHash.clear()
  memoryClaims.clear()
  memoryHealthThrottle.clear()
}

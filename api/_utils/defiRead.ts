import { AsyncLocalStorage } from 'node:async_hooks'
import { kvGet, kvSet, kvSetIfAbsent } from './redisStorage.js'

export class BoundedMap<K, V> extends Map<K, V> {
  constructor(private readonly limit = 256) { super() }
  override set(key: K, value: V) {
    this.delete(key)
    if (this.size >= this.limit) this.delete(this.keys().next().value as K)
    return super.set(key, value)
  }
}

interface ReadContext {
  signal: AbortSignal
  force: boolean
  missing: Set<string>
}
const reads = new AsyncLocalStorage<ReadContext>()
export const forced = () => reads.getStore()?.force === true
export function incomplete(source: string) { reads.getStore()?.missing.add(source) }
export const isIncomplete = () => Boolean(reads.getStore()?.missing.size)

export function withinBudget<T>(work: () => Promise<T>, ms: number, force = false, parent?: AbortSignal) {
  const timeout = AbortSignal.timeout(ms)
  const signal = parent ? AbortSignal.any([parent, timeout]) : timeout
  const context = { signal, force, missing: new Set<string>() }
  return reads.run(context, async () => {
    signal.throwIfAborted()
    let stop: () => void
    const expired = new Promise<never>((_, reject) => {
      stop = () => reject(signal.reason)
      signal.addEventListener('abort', stop, { once: true })
    })
    try {
      const data = await Promise.race([work(), expired])
      return { data, missing: Array.from(context.missing) }
    } finally {
      signal.removeEventListener('abort', stop!)
    }
  })
}

export async function defiFetch(url: string, options: RequestInit = {}) {
  const context = reads.getStore()
  const signals = [context?.signal, options.signal].filter((s): s is AbortSignal => Boolean(s))
  const signal = signals.length ? AbortSignal.any(signals) : AbortSignal.timeout(5000)
  const run = () => fetch(url, { ...options, signal })
  signal.throwIfAborted()
  let response = await run()
  if ([429, 503].includes(response.status)) {
    const header = response.headers.get('Retry-After')
    const delay = header == null ? 200 + Math.random() * 150 :
      /^\d+$/.test(header) ? Number(header) * 1000 : Math.max(0, Date.parse(header) - Date.now())
    if (delay <= 1200) {
      await response.body?.cancel()
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, delay)
        const stop = () => { clearTimeout(timer); reject(signal.reason) }
        signal.addEventListener('abort', stop, { once: true })
        if (signal.aborted) stop()
      })
      response = await run()
    }
  }
  if (!response.ok) incomplete(new URL(url).hostname)
  return response
}

export interface Snapshot<T> {
  data: T
  attemptedAt: number
  /** The last complete read; null while every read so far missed a source. */
  fetchedAt: number | null
  /** When `data` was read, complete or not. Absent on records stored before 2027-01. */
  readAt?: number
  expiresAt: number
  missing: string[]
}
const dataAge = (snapshot: Snapshot<unknown>, now: number) =>
  now - (snapshot.fetchedAt ?? snapshot.readAt ?? snapshot.attemptedAt)
const memory = new BoundedMap<string, Snapshot<unknown>>(128)
const flights = new Map<string, Promise<Snapshot<unknown>>>()
const failures = new BoundedMap<string, number>(128)

// Only public catalogs and token prices use this store. Wallet reads stay request-local.
async function storage<T>(work: () => Promise<T>) {
  try {
    return (await withinBudget(work, 400)).data
  } catch {
    return undefined
  }
}

export async function sharedRead<T>(key: string, force: boolean, read: () => Promise<T>, options: {
  ttl?: number; retain?: number; budget?: number
} = {}): Promise<Snapshot<T>> {
  const existing = flights.get(key)
  if (existing) return existing as Promise<Snapshot<T>>
  const ttl = options.ttl ?? 30000
  const retention = options.retain ?? 300000
  const start = Date.now()
  const held = memory.get(key) as Snapshot<T> | undefined
  if (held && !force && held.expiresAt > start) return held
  if (flights.size >= 64) {
    // No room for a new provider read: data that is still within its retention beats an error.
    if (held && dataAge(held, start) <= retention) return held
    throw new Error('Too many catalog requests.')
  }
  const load = async () => {
    if (start - (failures.get(key) ?? 0) < 15000) throw new Error('Provider unavailable.')
    let prior = memory.get(key) as Snapshot<T> | undefined
    if (!prior || prior.expiresAt <= start || force) {
      const raw = await storage(() => kvGet(key))
      if (raw) {
        try {
          const stored = JSON.parse(raw) as Snapshot<T>
          if (stored?.attemptedAt && Array.isArray(stored.missing) && (!prior || stored.attemptedAt > prior.attemptedAt)) prior = stored
        } catch {
          // A corrupt cache entry can be replaced by a new provider read.
        }
      }
    }
    if (prior && dataAge(prior, start) > retention) prior = undefined
    if (prior && ((!force && prior.expiresAt > start) || start - prior.attemptedAt < 15000)) {
      memory.set(key, prior)
      return prior
    }
    if (force && prior && await storage(() => kvSetIfAbsent(key + ':refresh', '1', 15)) === 'exists') return prior
    let latest: Snapshot<T>
    try {
      const result = await withinBudget(read, options.budget ?? 6500, force)
      const success = !result.missing.length
      // Only complete data outranks a newer partial read, and only within its retention.
      const kept = !success && prior?.fetchedAt ? prior : undefined
      latest = {
        data: kept ? kept.data : result.data,
        attemptedAt: start, fetchedAt: success ? Date.now() : kept?.fetchedAt ?? null,
        readAt: kept ? kept.readAt : Date.now(),
        expiresAt: Date.now() + (success ? ttl * (0.9 + Math.random() * 0.2) : 5000),
        missing: result.missing,
      }
    } catch (err) {
      if (!prior) {
        failures.set(key, start)
        throw err
      }
      latest = { ...prior, readAt: prior.readAt ?? prior.attemptedAt, attemptedAt: start, expiresAt: Date.now() + 5000, missing: ['unavailable'] }
    }
    failures.delete(key)
    const json = JSON.stringify(latest, (_, value) => typeof value === 'bigint' ? value.toString() : value)
    const normalized = JSON.parse(json) as Snapshot<T>
    memory.set(key, normalized)
    await storage(() => kvSet(key, json, Math.ceil(retention / 1000)))
    return normalized
  }
  const promise = load().finally(() => flights.delete(key))
  flights.set(key, promise)
  return promise
}

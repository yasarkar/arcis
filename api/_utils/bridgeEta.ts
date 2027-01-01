// api/_utils/bridgeEta.ts
//
// Layer 2 live bridge ETA store backed by Redis / KV.
// Records real confirmed delivery durations (measured server-side from on-chain
// block timestamps in `workflows/bridgeDeliverySteps.ts`) into a bounded ring
// buffer per route and per source chain, and serves p50-p85 estimates with
// automatic fallback to Layer 1 Circle finality baselines.

import { kvGet, kvMget, kvSet } from './redisStorage.js'
import {
  formatEtaRangeSeconds,
  getBridgeEtaBaseline,
} from '../../src/utils/bridgeAmountUtils.js'
import type { NetworkMode } from '../../src/config/networks/networkRegistry.js'
import type { BridgeDeliveryMode } from './bridgeTracking.js'

export type BridgeTransferSpeed = 'FAST' | 'SLOW'
export type BridgeEtaSource = 'live_route' | 'live_source' | 'baseline'

export interface BridgeEtaSample {
  /** Measured end-to-end delivery duration in whole seconds. */
  s: number
  /** Epoch milliseconds when the delivery was recorded. */
  at: number
}

interface BridgeEtaBucket {
  samples: BridgeEtaSample[]
}

export interface BridgeEtaEstimate {
  source: BridgeEtaSource
  label: string
  p50Sec: number
  p85Sec: number
  sampleCount: number
  updatedAt: number | null
}

export const ETA_WINDOW_SIZE = 20
export const ETA_MIN_SAMPLES = 3
export const ETA_TTL_SECONDS = 7 * 24 * 60 * 60 // 7 days
export const ETA_FRESHNESS_MS = 72 * 60 * 60 * 1000 // 72 hours

const ETA_KEY_PREFIX = 'arcis:bridge:eta:v1:'

export function buildBridgeEtaKeys(params: {
  networkMode: NetworkMode
  mode: BridgeDeliveryMode
  speed: BridgeTransferSpeed
  sourceChain: string
  destChain: string
}): { routeKey: string; sourceKey: string } {
  const effectiveSpeed: BridgeTransferSpeed = params.mode === 'gateway' ? 'FAST' : params.speed
  const base = `${ETA_KEY_PREFIX}${params.networkMode}:${params.mode}:${effectiveSpeed}:${params.sourceChain}`
  return {
    routeKey: `${base}:${params.destChain}`,
    sourceKey: `${base}:*`,
  }
}

export function isPlausibleBridgeDurationSec(params: {
  mode: BridgeDeliveryMode
  speed: BridgeTransferSpeed
  sourceChain: string
  durationSec: number
}): boolean {
  const { mode, speed, sourceChain, durationSec } = params
  if (!Number.isFinite(durationSec) || durationSec < 1) return false
  if (mode === 'gateway') return durationSec <= 120
  // No delivery is much faster than the finality that Circle waits for.
  const fastest = Math.max(5, getBridgeEtaBaseline({ mode, speed, sourceChain }).minSec / 4)
  if (durationSec < fastest) return false
  if (speed === 'FAST') return durationSec <= 600
  if (sourceChain === 'Linea') return durationSec <= 144_000
  return durationSec <= 3_600
}

function parseBucket(raw: string | null | undefined, now: number): BridgeEtaSample[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as Partial<BridgeEtaBucket>
    if (!Array.isArray(parsed?.samples)) return []
    return parsed.samples.filter(
      (item): item is BridgeEtaSample =>
        Boolean(item) &&
        typeof item.s === 'number' &&
        Number.isFinite(item.s) &&
        item.s >= 1 &&
        typeof item.at === 'number' &&
        Number.isFinite(item.at) &&
        now - item.at <= ETA_FRESHNESS_MS
    )
  } catch {
    return []
  }
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  if (sorted.length === 1) return sorted[0]
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

function summarizeBucket(
  samples: readonly BridgeEtaSample[],
  source: 'live_route' | 'live_source',
  mode: BridgeDeliveryMode
): BridgeEtaEstimate {
  const sorted = samples.map((x) => x.s).sort((a, b) => a - b)
  const p50Sec = percentile(sorted, 50)
  const p85Sec = percentile(sorted, 85)
  const rawLabel = formatEtaRangeSeconds(p50Sec, p85Sec)
  const label = mode === 'gateway' ? `${rawLabel} (Instant)` : rawLabel
  const updatedAt = samples.reduce((max, item) => (item.at > max ? item.at : max), 0) || null
  return {
    source,
    label,
    p50Sec,
    p85Sec,
    sampleCount: samples.length,
    updatedAt,
  }
}

async function appendSampleToKey(key: string, sample: BridgeEtaSample, now: number): Promise<boolean> {
  const existing = parseBucket(await kvGet(key), now)
  const next = [...existing, sample].slice(-ETA_WINDOW_SIZE)
  return kvSet(key, JSON.stringify({ samples: next }), ETA_TTL_SECONDS)
}

/**
 * Persists a single verified delivery duration into both the route-specific
 * bucket and the source-chain wildcard bucket.
 */
export async function recordBridgeDeliveryDuration(params: {
  networkMode: NetworkMode
  mode: BridgeDeliveryMode
  transferSpeed?: BridgeTransferSpeed
  sourceChain: string
  destChain: string
  durationSec: number
  now?: number
}): Promise<boolean> {
  const speed: BridgeTransferSpeed = params.mode === 'gateway' ? 'FAST' : (params.transferSpeed ?? 'FAST')
  const rounded = Math.round(params.durationSec)
  if (
    !isPlausibleBridgeDurationSec({
      mode: params.mode,
      speed,
      sourceChain: params.sourceChain,
      durationSec: rounded,
    })
  ) {
    return false
  }

  const now = params.now ?? Date.now()
  const sample: BridgeEtaSample = { s: rounded, at: now }
  const { routeKey, sourceKey } = buildBridgeEtaKeys({
    networkMode: params.networkMode,
    mode: params.mode,
    speed,
    sourceChain: params.sourceChain,
    destChain: params.destChain,
  })

  const [routeOk, sourceOk] = await Promise.all([
    appendSampleToKey(routeKey, sample, now),
    appendSampleToKey(sourceKey, sample, now),
  ])
  return routeOk || sourceOk
}

/**
 * Resolves the best available ETA for a bridge route:
 *   1. Route-specific live p50-p85 (when >= ETA_MIN_SAMPLES fresh deliveries exist)
 *   2. Source-chain live p50-p85 (since CCTP arrival is dominated by source finality)
 *   3. Layer 1 Circle finality baseline
 */
export async function getBridgeEtaEstimate(params: {
  networkMode: NetworkMode
  mode: BridgeDeliveryMode
  transferSpeed: BridgeTransferSpeed
  sourceChain: string
  destChain: string
  now?: number
}): Promise<BridgeEtaEstimate> {
  const now = params.now ?? Date.now()
  const speed: BridgeTransferSpeed = params.mode === 'gateway' ? 'FAST' : params.transferSpeed
  const { routeKey, sourceKey } = buildBridgeEtaKeys({
    networkMode: params.networkMode,
    mode: params.mode,
    speed,
    sourceChain: params.sourceChain,
    destChain: params.destChain,
  })

  try {
    const [routeRaw, sourceRaw] = await kvMget([routeKey, sourceKey])
    const routeSamples = parseBucket(routeRaw, now)
    if (routeSamples.length >= ETA_MIN_SAMPLES) {
      return summarizeBucket(routeSamples, 'live_route', params.mode)
    }

    const sourceSamples = parseBucket(sourceRaw, now)
    if (sourceSamples.length >= ETA_MIN_SAMPLES) {
      return summarizeBucket(sourceSamples, 'live_source', params.mode)
    }
  } catch {
    // Shared store unavailable — fall through to Layer 1 baseline.
  }

  const baseline = getBridgeEtaBaseline({
    mode: params.mode,
    speed,
    sourceChain: params.sourceChain,
  })
  return {
    source: 'baseline',
    label: baseline.label,
    p50Sec: baseline.minSec,
    p85Sec: baseline.maxSec,
    sampleCount: 0,
    updatedAt: null,
  }
}

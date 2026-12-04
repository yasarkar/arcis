// src/services/serviceStats.ts
// Per-service & per-provider reliability metrics derived from the shared server snapshot (`GET /api/x402/stats`).
//
// Every visitor and API consumer reads the exact same figures from the protocol ledger/store. When
// the shared counter is unavailable or a service/provider has no recorded samples yet, metrics stay
// `null` so surfaces render `—` rather than fabricating static SLA numbers.

import type { PlatformStatsSnapshot, ServiceManifest } from '../types/x402.js'

export interface ServiceReliabilityStats {
  /** Server-accepted paid executions for this service, or null when stats are unavailable. */
  acceptedCalls: number | null
  /** Server-voided/failed executions for this service, or null when stats are unavailable. */
  failedCalls: number | null
  /** Total valid server executions (`accepted + failed`), or null when stats are unavailable. */
  totalCalls: number | null
  /** Percentage in [0, 100] with 1 decimal place, or null when unavailable or 0 total calls. */
  successRatePct: number | null
  /** Server-measured p95 execution time in ms across recent calls, or null when unmeasured. */
  p95LatencyMs: number | null
  /** Server-measured availability percentage across throttled health probes, or null when unmeasured. */
  uptimePct: number | null
  /** Empirical provider reliability score (0–100) across the provider's services, or null when unmeasured. */
  reputationScore: number | null
}

function nonNegativeInt(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return Math.trunc(value)
}

function nullableMetric(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return value
}

/**
 * Computes empirical provider reputation (0–100) from accepted vs failed server executions.
 * Returns `null` when no calls have been recorded yet so new providers never get an invented score.
 */
export function computeProviderReputationScore(
  acceptedCalls: number,
  failedCalls: number
): number | null {
  const accepted = nonNegativeInt(acceptedCalls)
  const failed = nonNegativeInt(failedCalls)
  const total = accepted + failed
  if (total === 0) return null
  return Math.round((accepted / total) * 100)
}

/**
 * Computes one service's server-verified call counts, success rate, p95 latency, uptime, and
 * optional provider reputation score from `snapshot`.
 */
export function deriveServiceReliability(
  snapshot: PlatformStatsSnapshot | null,
  serviceId: string,
  providerAddress?: string
): ServiceReliabilityStats {
  if (!snapshot || snapshot.source === 'unavailable') {
    return {
      acceptedCalls: null,
      failedCalls: null,
      totalCalls: null,
      successRatePct: null,
      p95LatencyMs: null,
      uptimePct: null,
      reputationScore: null,
    }
  }

  const row = snapshot.byService.find((entry) => entry.serviceId === serviceId)
  const acceptedCalls = nonNegativeInt(row?.acceptedCalls)
  const failedCalls = nonNegativeInt(row?.failedCalls)
  const totalCalls = acceptedCalls + failedCalls

  const normalizedProvider = providerAddress ? providerAddress.toLowerCase() : ''
  const providerRow = normalizedProvider
    ? snapshot.byProvider?.find((entry) => entry.providerAddress.toLowerCase() === normalizedProvider)
    : undefined
  const reputationScore = providerRow
    ? nullableMetric(providerRow.reputationScore)
    : totalCalls > 0 && !snapshot.byProvider
      ? computeProviderReputationScore(acceptedCalls, failedCalls)
      : null

  return {
    acceptedCalls,
    failedCalls,
    totalCalls,
    successRatePct:
      totalCalls > 0 ? Number(((acceptedCalls / totalCalls) * 100).toFixed(1)) : null,
    p95LatencyMs: nullableMetric(row?.p95LatencyMs),
    uptimePct: nullableMetric(row?.uptimePct),
    reputationScore,
  }
}

/**
 * Attaches live server-derived `provider.reputationScore` and `sla` metrics to a manifest,
 * stripping any legacy static fields. Unmeasured fields are `null`.
 */
export function enrichManifestWithLiveStats(
  manifest: ServiceManifest,
  snapshot: PlatformStatsSnapshot | null
): ServiceManifest {
  const reliability = deriveServiceReliability(snapshot, manifest.id, manifest.provider.address)
  const { sla: _legacySla, provider: rawProvider, ...rest } = manifest as ServiceManifest & {
    provider: Record<string, unknown>
  }
  return {
    ...rest,
    provider: {
      name: String(rawProvider.name || ''),
      address: String(rawProvider.address || ''),
      reputationScore: reliability.reputationScore,
    },
    sla: {
      p95LatencyMs: reliability.p95LatencyMs,
      uptimePct: reliability.uptimePct,
      successRate: reliability.successRatePct,
    },
  }
}

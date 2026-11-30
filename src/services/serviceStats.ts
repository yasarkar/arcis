// src/services/serviceStats.ts
// Per-service reliability metrics derived from the shared server snapshot (`GET /api/x402/stats`).
//
// Every visitor reads the exact same counts from the protocol ledger/store. When the shared
// counter is unavailable or a service has no completed/voided server executions yet, `successRatePct`
// stays `null` so the UI renders `—` rather than fabricating a 100% score from local ping probes.

import type { PlatformStatsSnapshot } from '../types/x402'

export interface ServiceReliabilityStats {
  /** Server-accepted paid executions for this service, or null when stats are unavailable. */
  acceptedCalls: number | null
  /** Server-voided/failed executions for this service, or null when stats are unavailable. */
  failedCalls: number | null
  /** Total valid server executions (`accepted + failed`), or null when stats are unavailable. */
  totalCalls: number | null
  /** Percentage in [0, 100] with 1 decimal place, or null when unavailable or 0 total calls. */
  successRatePct: number | null
}

function nonNegativeInt(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return Math.trunc(value)
}

/**
 * Computes one service's server-verified call counts and execution success rate from `snapshot`.
 */
export function deriveServiceReliability(
  snapshot: PlatformStatsSnapshot | null,
  serviceId: string
): ServiceReliabilityStats {
  if (!snapshot || snapshot.source === 'unavailable') {
    return {
      acceptedCalls: null,
      failedCalls: null,
      totalCalls: null,
      successRatePct: null,
    }
  }

  const row = snapshot.byService.find((entry) => entry.serviceId === serviceId)
  const acceptedCalls = nonNegativeInt(row?.acceptedCalls)
  const failedCalls = nonNegativeInt(row?.failedCalls)
  const totalCalls = acceptedCalls + failedCalls

  return {
    acceptedCalls,
    failedCalls,
    totalCalls,
    successRatePct:
      totalCalls > 0 ? Number(((acceptedCalls / totalCalls) * 100).toFixed(1)) : null,
  }
}

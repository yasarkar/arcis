import { describe, expect, it } from 'vitest'
import { OFFICIAL_MANIFESTS } from '../../config/x402/manifests'
import {
  computeProviderReputationScore,
  deriveServiceReliability,
  enrichManifestWithLiveStats,
} from '../serviceStats'
import type { PlatformStatsSnapshot } from '../../types/x402'

const PROVIDER = '0x360049f5e86e2070f80b0f3ac9443bf38e78fc3a'

function makeSnapshot(overrides: Partial<PlatformStatsSnapshot> = {}): PlatformStatsSnapshot {
  return {
    source: 'ledger',
    acceptedCalls: 10,
    settledCalls: 9,
    volumeUsdc: 0.05,
    byService: [],
    byProvider: [],
    updatedAt: 1760900000000,
    ...overrides,
  }
}

describe('deriveServiceReliability & enrichManifestWithLiveStats', () => {
  it('returns nulls when the server snapshot is missing or unavailable', () => {
    const empty = {
      acceptedCalls: null,
      failedCalls: null,
      totalCalls: null,
      successRatePct: null,
      p95LatencyMs: null,
      uptimePct: null,
      reputationScore: null,
    }
    expect(deriveServiceReliability(null, 'svc-a', PROVIDER)).toEqual(empty)
    expect(
      deriveServiceReliability(makeSnapshot({ source: 'unavailable' }), 'svc-a', PROVIDER)
    ).toEqual(empty)
  })

  it('keeps successRatePct, p95LatencyMs, uptimePct, and reputationScore null when uncalled', () => {
    expect(deriveServiceReliability(makeSnapshot(), 'svc-uncalled', PROVIDER)).toEqual({
      acceptedCalls: 0,
      failedCalls: 0,
      totalCalls: 0,
      successRatePct: null,
      p95LatencyMs: null,
      uptimePct: null,
      reputationScore: null,
    })
    expect(computeProviderReputationScore(0, 0)).toBeNull()
  })

  it('computes live reliability, p95 latency, uptime, and provider reputation from snapshot', () => {
    const snapshot = makeSnapshot({
      byService: [
        {
          serviceId: 'svc-a',
          acceptedCalls: 49,
          settledCalls: 45,
          failedCalls: 1,
          p95LatencyMs: 320,
          uptimePct: 99.5,
          uptimeChecks: 200,
        },
        { serviceId: 'svc-down', acceptedCalls: 0, settledCalls: 0, failedCalls: 3 },
      ],
      byProvider: [
        {
          providerAddress: PROVIDER,
          acceptedCalls: 49,
          settledCalls: 45,
          failedCalls: 1,
          reputationScore: 98,
        },
      ],
    })

    expect(deriveServiceReliability(snapshot, 'svc-a', PROVIDER)).toEqual({
      acceptedCalls: 49,
      failedCalls: 1,
      totalCalls: 50,
      successRatePct: 98,
      p95LatencyMs: 320,
      uptimePct: 99.5,
      reputationScore: 98,
    })

    expect(deriveServiceReliability(snapshot, 'svc-down')).toEqual({
      acceptedCalls: 0,
      failedCalls: 3,
      totalCalls: 3,
      successRatePct: 0,
      p95LatencyMs: null,
      uptimePct: null,
      reputationScore: null,
    })
  })

  it('enriches manifests dynamically without exposing isVerified or static SLA values', () => {
    const sample = OFFICIAL_MANIFESTS[0]
    const uncalled = enrichManifestWithLiveStats(sample, makeSnapshot())
    expect('isVerified' in uncalled.provider).toBe(false)
    expect(uncalled.provider.reputationScore).toBeNull()
    expect(uncalled.sla).toEqual({
      p95LatencyMs: null,
      uptimePct: null,
      successRate: null,
    })

    const measured = enrichManifestWithLiveStats(
      sample,
      makeSnapshot({
        byService: [
          {
            serviceId: sample.id,
            acceptedCalls: 19,
            settledCalls: 18,
            failedCalls: 1,
            p95LatencyMs: 410,
            uptimePct: 97.5,
          },
        ],
        byProvider: [
          {
            providerAddress: sample.provider.address.toLowerCase(),
            acceptedCalls: 19,
            settledCalls: 18,
            failedCalls: 1,
            reputationScore: 95,
          },
        ],
      })
    )
    expect('isVerified' in measured.provider).toBe(false)
    expect(measured.provider.reputationScore).toBe(95)
    expect(measured.sla).toEqual({
      p95LatencyMs: 410,
      uptimePct: 97.5,
      successRate: 95,
    })
  })
})

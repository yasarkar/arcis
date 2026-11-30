import { describe, expect, it } from 'vitest'
import { deriveServiceReliability } from '../serviceStats'
import type { PlatformStatsSnapshot } from '../../types/x402'

function makeSnapshot(overrides: Partial<PlatformStatsSnapshot> = {}): PlatformStatsSnapshot {
  return {
    source: 'ledger',
    acceptedCalls: 10,
    settledCalls: 9,
    volumeUsdc: 0.05,
    byService: [],
    updatedAt: 1760900000000,
    ...overrides,
  }
}

describe('deriveServiceReliability', () => {
  it('returns nulls when the server snapshot is missing or unavailable', () => {
    expect(deriveServiceReliability(null, 'svc-a')).toEqual({
      acceptedCalls: null,
      failedCalls: null,
      totalCalls: null,
      successRatePct: null,
    })

    expect(deriveServiceReliability(makeSnapshot({ source: 'unavailable' }), 'svc-a')).toEqual({
      acceptedCalls: null,
      failedCalls: null,
      totalCalls: null,
      successRatePct: null,
    })
  })

  it('keeps successRatePct null when a service has zero server calls so UI does not fake 100%', () => {
    expect(deriveServiceReliability(makeSnapshot(), 'svc-uncalled')).toEqual({
      acceptedCalls: 0,
      failedCalls: 0,
      totalCalls: 0,
      successRatePct: null,
    })
  })

  it('computes successRatePct from server accepted and failed execution counts', () => {
    const snapshot = makeSnapshot({
      byService: [
        { serviceId: 'svc-a', acceptedCalls: 49, settledCalls: 45, failedCalls: 1 },
        { serviceId: 'svc-down', acceptedCalls: 0, settledCalls: 0, failedCalls: 3 },
      ],
    })

    expect(deriveServiceReliability(snapshot, 'svc-a')).toEqual({
      acceptedCalls: 49,
      failedCalls: 1,
      totalCalls: 50,
      successRatePct: 98,
    })

    expect(deriveServiceReliability(snapshot, 'svc-down')).toEqual({
      acceptedCalls: 0,
      failedCalls: 3,
      totalCalls: 3,
      successRatePct: 0,
    })
  })
})

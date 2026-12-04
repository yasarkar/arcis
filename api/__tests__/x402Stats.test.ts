import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetPlatformStatsForTests,
  computeP95LatencyMs,
  getPlatformStatsNamespace,
  HEALTH_PROBE_THROTTLE_SECONDS,
  parsePlatformStats,
  platformStatsKey,
  readPlatformStats,
  recordPlatformCall,
  recordServiceHealthSample,
} from '../_utils/x402Stats'

const PROVIDER = `0x${'1'.repeat(40)}`
const OTHER_PROVIDER = `0x${'2'.repeat(40)}`
const NONCE = `0x${'a'.repeat(64)}`
const OTHER_NONCE = `0x${'b'.repeat(64)}`

describe('x402 platform stats counters & dynamic telemetry', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    vi.stubEnv('KV_REST_API_URL', '')
    vi.stubEnv('KV_REST_API_TOKEN', '')
    vi.stubEnv('REDIS_URL', '')
    vi.stubEnv('KV_URL', '')
    vi.stubEnv('VERCEL_ENV', '')
    __resetPlatformStatsForTests()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    __resetPlatformStatsForTests()
  })

  it('namespaces the counter by VERCEL_ENV so preview traffic cannot inflate production', () => {
    expect(getPlatformStatsNamespace()).toBe('test')
    vi.stubEnv('VERCEL_ENV', 'preview')
    expect(getPlatformStatsNamespace()).toBe('preview')
    expect(platformStatsKey()).toContain(':preview')
    vi.stubEnv('VERCEL_ENV', 'production')
    expect(platformStatsKey()).not.toBe('arcis:x402:stats:v1:preview')
    expect(platformStatsKey()).toContain(':production')
  })

  it('counts one facilitated call once, with exact volume, latency, and provider reputation', async () => {
    const result = await recordPlatformCall('accepted', {
      providerAddress: PROVIDER,
      nonce: NONCE,
      serviceId: 'arc-cross-dex-arbitrage-sentinel',
      amountMicros: 5000,
      latencyMs: 312,
    })
    expect(result).toBe('recorded')

    const snapshot = await readPlatformStats()
    expect(snapshot.source).toBe('memory')
    expect(snapshot.acceptedCalls).toBe(1)
    expect(snapshot.settledCalls).toBe(0)
    expect(snapshot.volumeUsdc).toBe(0.005)
    expect(snapshot.byService).toEqual([
      {
        serviceId: 'arc-cross-dex-arbitrage-sentinel',
        acceptedCalls: 1,
        settledCalls: 0,
        failedCalls: 0,
        p95LatencyMs: 312,
        uptimePct: null,
        uptimeChecks: 0,
      },
    ])
    expect(snapshot.byProvider).toEqual([
      {
        providerAddress: PROVIDER,
        acceptedCalls: 1,
        settledCalls: 0,
        failedCalls: 0,
        reputationScore: 100,
      },
    ])
    expect(snapshot.updatedAt).toBeGreaterThan(0)
  })

  it('is exactly-once per authorization, even when the call is recorded twice', async () => {
    const call = {
      providerAddress: PROVIDER,
      nonce: NONCE,
      serviceId: 'arc-cross-dex-arbitrage-sentinel',
      amountMicros: 5000,
    }
    expect(await recordPlatformCall('accepted', call)).toBe('recorded')
    expect(await recordPlatformCall('accepted', call)).toBe('duplicate')

    const snapshot = await readPlatformStats()
    expect(snapshot.acceptedCalls).toBe(1)
    expect(snapshot.volumeUsdc).toBe(0.005)
  })

  it('tracks settlement separately without adding volume or latency samples a second time', async () => {
    const call = {
      providerAddress: OTHER_PROVIDER,
      nonce: OTHER_NONCE,
      serviceId: 'arc-mev-shield',
      amountMicros: 2500,
      latencyMs: 180,
    }
    await recordPlatformCall('accepted', call)
    expect(await recordPlatformCall('settled', { ...call, amountMicros: undefined, latencyMs: 9999 })).toBe('recorded')
    expect(await recordPlatformCall('settled', { ...call, amountMicros: undefined })).toBe('duplicate')

    const snapshot = await readPlatformStats()
    expect(snapshot.acceptedCalls).toBe(1)
    expect(snapshot.settledCalls).toBe(1)
    expect(snapshot.volumeUsdc).toBe(0.0025)
    expect(snapshot.byService[0]).toMatchObject({
      serviceId: 'arc-mev-shield',
      settledCalls: 1,
      p95LatencyMs: 180,
    })
  })

  it('computes real rolling p95 execution latency from recorded calls', async () => {
    expect(computeP95LatencyMs([])).toBeNull()

    for (let i = 1; i <= 20; i += 1) {
      const hex = i.toString(16).padStart(64, '0')
      await recordPlatformCall('accepted', {
        providerAddress: PROVIDER,
        nonce: `0x${hex}`,
        serviceId: 'svc-lat',
        amountMicros: 1000,
        latencyMs: i * 100, // 100ms .. 2000ms -> p95 is 1900ms
      })
    }

    const snapshot = await readPlatformStats()
    expect(snapshot.byService[0]?.p95LatencyMs).toBe(1900)
  })

  it('records throttled service health samples and computes live uptimePct', async () => {
    const t0 = 1_760_000_000_000
    expect(await recordServiceHealthSample('svc-up', true, t0)).toBe('recorded')
    // Duplicate within the 60s throttle window is ignored so probes cannot flood uptime
    expect(await recordServiceHealthSample('svc-up', true, t0 + 15_000)).toBe('duplicate')
    expect(
      await recordServiceHealthSample('svc-up', false, t0 + HEALTH_PROBE_THROTTLE_SECONDS * 1000 + 1)
    ).toBe('recorded')
    expect(
      await recordServiceHealthSample('svc-up', true, t0 + HEALTH_PROBE_THROTTLE_SECONDS * 2000 + 2)
    ).toBe('recorded')
    expect(
      await recordServiceHealthSample('svc-up', true, t0 + HEALTH_PROBE_THROTTLE_SECONDS * 3000 + 3)
    ).toBe('recorded')

    const snapshot = await readPlatformStats()
    expect(snapshot.byService[0]).toMatchObject({
      serviceId: 'svc-up',
      uptimeChecks: 4,
      uptimePct: 75,
    })
  })

  it('sorts service rows by accepted calls and rejects malformed inputs', async () => {
    await recordPlatformCall('accepted', {
      providerAddress: PROVIDER,
      nonce: NONCE,
      serviceId: 'svc-b',
      amountMicros: 1000,
    })
    await recordPlatformCall('accepted', {
      providerAddress: PROVIDER,
      nonce: OTHER_NONCE,
      serviceId: 'svc-a',
      amountMicros: 1000,
    })
    const snapshot = await readPlatformStats()
    expect(snapshot.byService.map((row) => row.serviceId)).toEqual(['svc-a', 'svc-b'])

    expect(
      await recordPlatformCall('accepted', {
        providerAddress: 'not-an-address',
        nonce: NONCE,
        serviceId: 'svc-a',
      })
    ).toBe('unavailable')
    expect(
      await recordPlatformCall('accepted', {
        providerAddress: PROVIDER,
        nonce: NONCE,
        serviceId: 'svc-a',
        amountMicros: -1,
      })
    ).toBe('unavailable')
    expect(
      await recordPlatformCall('accepted', {
        providerAddress: PROVIDER,
        nonce: NONCE,
        serviceId: 'svc-a',
        latencyMs: -5,
      })
    ).toBe('unavailable')
    expect((await readPlatformStats()).acceptedCalls).toBe(2)
  })

  it('refuses a process-local count as a protocol metric in production', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    __resetPlatformStatsForTests()

    const result = await recordPlatformCall('accepted', {
      providerAddress: PROVIDER,
      nonce: NONCE,
      serviceId: 'svc-a',
      amountMicros: 1000,
    })
    expect(result).toBe('unavailable')
    expect(await recordServiceHealthSample('svc-a', true)).toBe('unavailable')

    const snapshot = await readPlatformStats()
    expect(snapshot.source).toBe('unavailable')
    expect(snapshot.acceptedCalls).toBe(0)
    expect(snapshot.updatedAt).toBeNull()
  })

  it('parses a stored hash into a snapshot with p95, uptime, and provider reputation', () => {
    const snapshot = parsePlatformStats(
      {
        accepted: '7',
        settled: '5',
        volumeMicros: '12500',
        updatedAt: '1700000000000',
        'svc:svc-a': '4',
        'svcSettled:svc-a': '3',
        'svcFailed:svc-a': '1',
        'svcLat:svc-a': '120,250,410',
        'svcUpOk:svc-a': '19',
        'svcUpFail:svc-a': '1',
        'svc:svc-b': '3',
        [`prov:${PROVIDER}`]: '4',
        [`provFailed:${PROVIDER}`]: '1',
      },
      'ledger'
    )
    expect(snapshot).toMatchObject({
      source: 'ledger',
      acceptedCalls: 7,
      settledCalls: 5,
      volumeUsdc: 0.0125,
      updatedAt: 1700000000000,
    })
    expect(snapshot.byService).toEqual([
      {
        serviceId: 'svc-a',
        acceptedCalls: 4,
        settledCalls: 3,
        failedCalls: 1,
        p95LatencyMs: 410,
        uptimePct: 95,
        uptimeChecks: 20,
      },
      {
        serviceId: 'svc-b',
        acceptedCalls: 3,
        settledCalls: 0,
        failedCalls: 0,
        p95LatencyMs: null,
        uptimePct: null,
        uptimeChecks: 0,
      },
    ])
    expect(snapshot.byProvider).toEqual([
      {
        providerAddress: PROVIDER,
        acceptedCalls: 4,
        settledCalls: 0,
        failedCalls: 1,
        reputationScore: 80,
      },
    ])
  })

  it('tracks failed service executions separately and reflects them in provider reputation', async () => {
    const failedCall = {
      providerAddress: PROVIDER,
      nonce: NONCE,
      serviceId: 'arc-portfolio-risk-exposure',
      latencyMs: 540,
    }
    expect(await recordPlatformCall('failed', failedCall)).toBe('recorded')
    expect(await recordPlatformCall('failed', failedCall)).toBe('duplicate')
    // A subsequent successful retry with the same nonce can still record 'accepted'.
    expect(
      await recordPlatformCall('accepted', { ...failedCall, amountMicros: 5000, latencyMs: 260 })
    ).toBe('recorded')

    const snapshot = await readPlatformStats()
    expect(snapshot.acceptedCalls).toBe(1)
    expect(snapshot.volumeUsdc).toBe(0.005)
    expect(snapshot.byService).toEqual([
      {
        serviceId: 'arc-portfolio-risk-exposure',
        acceptedCalls: 1,
        settledCalls: 0,
        failedCalls: 1,
        p95LatencyMs: 540,
        uptimePct: null,
        uptimeChecks: 0,
      },
    ])
    expect(snapshot.byProvider?.[0]?.reputationScore).toBe(50)
  })
})

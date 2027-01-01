import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  ETA_FRESHNESS_MS,
  getBridgeEtaEstimate,
  isPlausibleBridgeDurationSec,
  recordBridgeDeliveryDuration,
} from '../_utils/bridgeEta.js'
import { GET } from '../_routes/bridge.js'

vi.mock('workflow/api', () => ({
  start: vi.fn(async () => ({ runId: 'wrun_eta_test' })),
  getRun: vi.fn(() => ({ status: Promise.resolve('running') })),
}))

describe('Layer 2 live bridge ETA store & /api/bridge?eta=1', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects implausible outlier durations by mode, speed, and chain', () => {
    expect(isPlausibleBridgeDurationSec({ mode: 'gateway', speed: 'FAST', sourceChain: 'Base', durationSec: 0 })).toBe(false)
    expect(isPlausibleBridgeDurationSec({ mode: 'gateway', speed: 'FAST', sourceChain: 'Base', durationSec: 121 })).toBe(false)
    expect(isPlausibleBridgeDurationSec({ mode: 'direct', speed: 'FAST', sourceChain: 'Base', durationSec: 601 })).toBe(false)
    expect(isPlausibleBridgeDurationSec({ mode: 'direct', speed: 'SLOW', sourceChain: 'Base', durationSec: 3601 })).toBe(false)
    expect(isPlausibleBridgeDurationSec({ mode: 'direct', speed: 'SLOW', sourceChain: 'Linea', durationSec: 36000 })).toBe(true)
    expect(isPlausibleBridgeDurationSec({ mode: 'direct', speed: 'FAST', sourceChain: 'Base', durationSec: 22 })).toBe(true)
    // Faster than the finality Circle waits for.
    expect(isPlausibleBridgeDurationSec({ mode: 'direct', speed: 'SLOW', sourceChain: 'Base', durationSec: 60 })).toBe(false)
    expect(isPlausibleBridgeDurationSec({ mode: 'direct', speed: 'FAST', sourceChain: 'Ethereum', durationSec: 2 })).toBe(false)
  })

  it('falls back to Layer 1 baseline until 3 fresh samples accumulate, then promotes to live_route and live_source', async () => {
    const baseNow = 1_766_184_000_000

    // Cold start (< 3 samples) -> Layer 1 baseline
    const cold = await getBridgeEtaEstimate({
      networkMode: 'mainnet',
      mode: 'direct',
      transferSpeed: 'FAST',
      sourceChain: 'Optimism',
      destChain: 'Arc',
      now: baseNow,
    })
    expect(cold.source).toBe('baseline')
    expect(cold.label).toBe('~15-25 sec')
    expect(cold.sampleCount).toBe(0)

    // Record 2 samples (still below MIN_SAMPLES = 3)
    await recordBridgeDeliveryDuration({
      networkMode: 'mainnet',
      mode: 'direct',
      transferSpeed: 'FAST',
      sourceChain: 'Optimism',
      destChain: 'Arc',
      durationSec: 14,
      now: baseNow,
    })
    await recordBridgeDeliveryDuration({
      networkMode: 'mainnet',
      mode: 'direct',
      transferSpeed: 'FAST',
      sourceChain: 'Optimism',
      destChain: 'Arc',
      durationSec: 18,
      now: baseNow + 1000,
    })
    const stillCold = await getBridgeEtaEstimate({
      networkMode: 'mainnet',
      mode: 'direct',
      transferSpeed: 'FAST',
      sourceChain: 'Optimism',
      destChain: 'Arc',
      now: baseNow + 2000,
    })
    expect(stillCold.source).toBe('baseline')

    // 3rd sample unlocks live_route for Optimism -> Arc AND live_source for Optimism -> Arbitrum
    await recordBridgeDeliveryDuration({
      networkMode: 'mainnet',
      mode: 'direct',
      transferSpeed: 'FAST',
      sourceChain: 'Optimism',
      destChain: 'Arc',
      durationSec: 24,
      now: baseNow + 3000,
    })

    const liveRoute = await getBridgeEtaEstimate({
      networkMode: 'mainnet',
      mode: 'direct',
      transferSpeed: 'FAST',
      sourceChain: 'Optimism',
      destChain: 'Arc',
      now: baseNow + 4000,
    })
    expect(liveRoute.source).toBe('live_route')
    expect(liveRoute.sampleCount).toBe(3)
    expect(liveRoute.p50Sec).toBe(18)
    expect(liveRoute.p85Sec).toBe(24)
    expect(liveRoute.label).toBe('~18-24 sec')

    // Unseen destination from the same source reuses live_source
    const liveSource = await getBridgeEtaEstimate({
      networkMode: 'mainnet',
      mode: 'direct',
      transferSpeed: 'FAST',
      sourceChain: 'Optimism',
      destChain: 'Arbitrum',
      now: baseNow + 4000,
    })
    expect(liveSource.source).toBe('live_source')
    expect(liveSource.sampleCount).toBe(3)
    expect(liveSource.label).toBe('~18-24 sec')

    // Expired samples (> 72h) automatically fall back to Layer 1 baseline
    const stale = await getBridgeEtaEstimate({
      networkMode: 'mainnet',
      mode: 'direct',
      transferSpeed: 'FAST',
      sourceChain: 'Optimism',
      destChain: 'Arc',
      now: baseNow + ETA_FRESHNESS_MS + 10_000,
    })
    expect(stale.source).toBe('baseline')
  })

  it('GET /api/bridge?eta=1 returns structured ETA with cache header and rejects mismatched chains', async () => {
    const res = await GET(
      new Request('http://localhost/api/bridge?eta=1&mode=direct&speed=SLOW&sourceChain=Linea&destChain=Arc')
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toContain('max-age=30')
    const json = await res.json()
    expect(json.success).toBe(true)
    expect(json.eta.source).toBe('baseline')
    expect(json.eta.label).toBe('~6-32 hours')

    const badRes = await GET(
      new Request('http://localhost/api/bridge?eta=1&mode=direct&speed=FAST&sourceChain=Base&destChain=Arc_Testnet')
    )
    expect(badRes.status).toBe(400)
  })
})

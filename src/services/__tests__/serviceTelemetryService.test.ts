import { afterEach, describe, expect, it, vi } from 'vitest'
import { serviceTelemetryService } from '../serviceTelemetryService'
import { OFFICIAL_MANIFESTS } from '../../config/x402/manifests'

const SERVICE_ID = 'arc-portfolio-risk-exposure-test'

afterEach(() => {
  // A success clears the stored reason, so tests start from the same state.
  serviceTelemetryService.recordExecution(SERVICE_ID, 10, true)
})

describe('serviceTelemetryService.lastFailure', () => {
  it('stores the reason a paid call was voided, so the catalog card can show it', () => {
    serviceTelemetryService.recordExecution(SERVICE_ID, 4200, false, {
      kind: 'model_budget',
      label: 'The model produced no narrative',
      detail: 'The model used its whole 1600-token completion budget.',
    })

    const entry = serviceTelemetryService.getOrCreateServiceTelemetry(SERVICE_ID)
    expect(entry.lastFailure).toMatchObject({
      kind: 'model_budget',
      label: 'The model produced no narrative',
      detail: 'The model used its whole 1600-token completion budget.',
    })
    expect(entry.lastFailure?.at).toBeGreaterThan(0)
    expect(entry.status).not.toBe('online')
  })

  it('clears the reason once a later call succeeds', () => {
    serviceTelemetryService.recordExecution(SERVICE_ID, 800, false, {
      kind: 'measurement_missing',
      label: 'A required on-chain measurement failed',
      detail: 'USDC balance',
    })
    expect(serviceTelemetryService.getOrCreateServiceTelemetry(SERVICE_ID).lastFailure).not.toBeNull()

    serviceTelemetryService.recordExecution(SERVICE_ID, 900, true)
    expect(serviceTelemetryService.getOrCreateServiceTelemetry(SERVICE_ID).lastFailure).toBeNull()
  })

  it('does not invent a reason when a failure has none', () => {
    serviceTelemetryService.recordExecution(SERVICE_ID, 500, false)
    expect(serviceTelemetryService.getOrCreateServiceTelemetry(SERVICE_ID).lastFailure).toBeFalsy()
  })
})

describe('serviceTelemetryService.probeService', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('marks an internal endpoint probe as degraded/failed instead of masking it via RPC fallback', async () => {
    const manifest = OFFICIAL_MANIFESTS[0]
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'down' }), { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await serviceTelemetryService.probeService(manifest as any)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.probeTarget).toBe('endpoint')
    expect(result.hasMeasuredLatency).toBe(true)
    expect(result.status).not.toBe('online')
  })

  it('treats an HTTP 200 health probe reporting status=degraded as a failed probe', async () => {
    const manifest = OFFICIAL_MANIFESTS[1]
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: 'degraded' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await serviceTelemetryService.probeService(manifest as any)

    expect(fetchMock).toHaveBeenCalledWith(manifest.healthcheckUrl, expect.any(Object))
    expect(result.hasMeasuredLatency).toBe(true)
    expect(result.status).not.toBe('online')
  })
})

describe('service ids chosen by a provider', () => {
  it.each(['constructor', 'toString', '__proto__'])('records a call of "%s" like any other', (id) => {
    expect(() => serviceTelemetryService.recordExecution(id, 120, true)).not.toThrow()
    expect(serviceTelemetryService.getOrCreateServiceTelemetry(id)).toMatchObject({ serviceId: id, history: [] })
  })
})

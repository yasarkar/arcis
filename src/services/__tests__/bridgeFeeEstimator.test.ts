import { afterEach, describe, expect, it, vi } from 'vitest'
import { quoteDirectCctpFee, quoteUcwDirectBridgeFee } from '../bridge/bridgeFeeEstimator'

describe('bridgeFeeEstimator (P1-2 Standard & Fast forwarder quotes)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('includes the live Circle Forwarding Service fee on Standard (SLOW) Mainnet routes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ([
        { finalityThreshold: 1000, minimumFee: 1.3, forwardFee: { low: 2_000_000, med: 2_500_000, high: 2_800_000 } },
        { finalityThreshold: 2000, minimumFee: 0, forwardFee: { low: 2_000_000, med: 2_500_000, high: 2_800_000 } },
      ]),
    })))

    // Standard: 0 bps protocol fee + 2.50 USDC forwarding fee (never 0.00).
    expect(await quoteDirectCctpFee('standard', 'Arc', 'Ethereum', '100')).toBe('2.50')
    expect(await quoteUcwDirectBridgeFee('standard', 'Arc', 'Ethereum', '100')).toBe('2.50')
  })

  it('adds Fast protocol fee and live forwarding fee on Fast routes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ([
        { finalityThreshold: 1000, minimumFee: 10, forwardFee: { low: 500_000, med: 500_000, high: 600_000 } },
      ]),
    })))

    // Fast: 100 * 10 / 10000 = 0.10 USDC protocol fee + 0.50 USDC forwarding fee = 0.60 USDC.
    expect(await quoteDirectCctpFee('fast', 'Arc', 'Base', '100')).toBe('0.60')
  })

  it('returns null on Standard instead of a fabricated 0.00 when the forwarding quote endpoint is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })))
    expect(await quoteDirectCctpFee('standard', 'Arc', 'Arbitrum', '50')).toBeNull()
  })
})

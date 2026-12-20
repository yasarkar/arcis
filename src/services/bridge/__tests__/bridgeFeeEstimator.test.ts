import { describe, it, expect, vi, beforeEach } from 'vitest'
import { resetSingleFlightState } from '../../../utils/singleFlight'
import { fetchCctpForwardQuote } from '../../bridgeUcwService'
import {
  createReadOnlyEstimateAdapter,
  quoteDirectCctpFee,
} from '../bridgeFeeEstimator'

describe('bridgeFeeEstimator — zero-fee preservation, honest null fallback & read-only adapter', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    resetSingleFlightState()
  })

  it('allows zero forwardFee on preview quotes while keeping burn-path fail-closed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => [
          {
            finalityThreshold: 2000,
            minimumFee: 0,
            forwardFee: { low: 0, med: 0, high: 0 },
          },
        ],
      }))
    )

    // Preview quote accepts a legitimate 0 forward fee
    const previewFee = await quoteDirectCctpFee('standard', 'Base', 'Arc', '100', 'USDC')
    expect(previewFee).toBe('0.00')

    // Burn-path default (allowZeroForwardFee: false) still fails closed on 0
    const burnQuote = await fetchCctpForwardQuote('Base', 'Arc', 2000, { fresh: true })
    expect(burnQuote).toBeNull()
  })

  it('returns null instead of fabricating 0.20 when IRIS fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 503,
        json: async () => ({}),
      }))
    )

    const fee = await quoteDirectCctpFee('fast', 'Base', 'Arc', '100', 'USDC')
    expect(fee).toBeNull()
  })

  it('builds a read-only estimate adapter for Mainnet chains without requiring a wallet signer', async () => {
    const adapter = await createReadOnlyEstimateAdapter('Base')
    expect(adapter).toBeTruthy()
  })
})

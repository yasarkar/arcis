import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ActionableSignalPayload } from '../../types/marketplace'
vi.mock('../../services/soundService', () => ({ soundService: { play: vi.fn() } }))
vi.mock('../../services/copilotExecutionService', () => ({ executeDirectCopilotAction: vi.fn() }))

import ServiceActionCard, {
  resolveSignedMinimum,
  formatConfirmedOutput,
  formatVerifiedGasFee,
  getExplicitTradeAmount,
  buildServiceActionPayload,
  extractActionableNextStep,
  buildNextStepSignalPayload,
} from './ServiceActionCard'

function render(payload: ActionableSignalPayload): string {
  return renderToStaticMarkup(React.createElement(ServiceActionCard, { payload }))
}

const basePayload: ActionableSignalPayload = {
  type: 'arbitrage',
  title: 'Arbitrage opportunity',
  badgeText: 'Opportunity',
  details: { fromToken: 'USDC', toToken: 'WETH', estimatedOut: 2.5 },
}

describe('ServiceActionCard transaction truthfulness', () => {
  it('does not invent a default execution amount when the signal omits one', () => {
    const html = render(basePayload)
    expect(html).toContain('Not provided USDC')
    expect(html).toContain('analysis, not an executable arbitrage route')
    expect(html).not.toContain('10 USDC')
    expect(html).not.toContain('Safe testnet allocation')
    expect(html).toContain('Review Quote in Swap')
    expect(html).not.toContain('Execute Opportunity on Arc')
  })

  it('preserves the exact explicit amount rather than silently capping it', () => {
    const payload = { ...basePayload, details: { ...basePayload.details, tradeSizeUsdc: 250 } }
    expect(getExplicitTradeAmount(payload.details)).toBe(250)
    expect(render(payload)).toContain('250 USDC')
    expect(render(payload)).not.toContain('100 USDC')
  })

  it('rejects missing, zero, non-finite, and invalid string amounts', () => {
    expect(getExplicitTradeAmount({})).toBeUndefined()
    expect(getExplicitTradeAmount({ amountIn: 0 })).toBeUndefined()
    expect(getExplicitTradeAmount({ tradeSizeUsdc: Number.POSITIVE_INFINITY })).toBeUndefined()
    expect(getExplicitTradeAmount({ amountIn: 'not-a-number' as any })).toBeUndefined()
    expect(buildServiceActionPayload(basePayload)).toBeUndefined()
  })

  it('creates executable payloads only from the exact explicit amount', () => {
    const payload = { ...basePayload, type: 'swap' as const, details: { ...basePayload.details, tradeSizeUsdc: 250 } }
    expect(buildServiceActionPayload(payload)?.data?.amount).toBe(250)
    expect(buildServiceActionPayload({ ...payload, details: { ...payload.details, amountIn: 0, tradeSizeUsdc: undefined } })).toBeUndefined()
  })

  it('signs the higher of the reported and the quoted minimum', () => {
    expect(resolveSignedMinimum('3.267', '3.1', 'USDC')).toBe('3.267')
    expect(resolveSignedMinimum('0.000001', '3.1', 'USDC')).toBe('3.1')
    expect(resolveSignedMinimum(undefined, '0.03629', 'WETH')).toBe('0.03629')
    expect(resolveSignedMinimum('0.0000001', '0.00001', 'cirBTC')).toBe('0.00001')
    expect(() => resolveSignedMinimum('1', '1', 'MYSTERY')).toThrow()
  })

  it('never creates an executable arbitrage card payload', () => {
    const payload = { ...basePayload, details: { ...basePayload.details, tradeSizeUsdc: 250 } }
    expect(buildServiceActionPayload(payload)).toBeUndefined()
    expect(render(payload)).toContain('Review Quote in Swap')
    expect(render(payload)).not.toContain('Execute Opportunity on Arc')
  })

  it('never substitutes an estimate for a confirmed output or zero gas for sponsorship', () => {
    expect(formatConfirmedOutput(undefined)).toBe('Unavailable')
    expect(formatConfirmedOutput(0)).toBe('0')
    expect(formatVerifiedGasFee(null)).toBe('Unavailable')
    expect(formatVerifiedGasFee(0)).toBe('$0 USDC')
  })

  it('clamps swap slippage to Arc DEX bounds (0.1%–2%) instead of multiplying priceImpactPct', () => {
    const highImpactPayload: ActionableSignalPayload = {
      type: 'swap',
      title: 'Step 1 of 2: Swap 3.333 USDC → EURC',
      badgeText: '2-Hop Step 1 · USDC → EURC → WETH',
      details: {
        fromToken: 'USDC',
        toToken: 'EURC',
        amountIn: 3.333333,
        estimatedOut: 3.3,
        priceImpactPct: 28.538,
        slippageTolerancePct: 1,
      },
    }
    const built = buildServiceActionPayload(highImpactPayload)
    expect(built?.data?.slippage).toBe(1)
    expect(built?.data?.minReceived).toBe('3.267')

    const overMaxPayload: ActionableSignalPayload = {
      ...highImpactPayload,
      details: { ...highImpactPayload.details, slippageTolerancePct: 5 },
    }
    expect(buildServiceActionPayload(overMaxPayload)?.data?.slippage).toBe(2)

    const fallbackPayload: ActionableSignalPayload = {
      ...highImpactPayload,
      details: { fromToken: 'USDC', toToken: 'EURC', amountIn: 10, priceImpactPct: 50 },
    }
    expect(buildServiceActionPayload(fallbackPayload)?.data?.slippage).toBe(0.5)
  })

  it('extracts and builds a live-quoted Step 2 payload from confirmed Step 1 output', () => {
    const step1Payload: ActionableSignalPayload = {
      type: 'swap',
      title: 'Step 1 of 2: Swap 100 EURC → USDC',
      badgeText: '2-Hop Step 1 · EURC → USDC → WETH',
      details: {
        fromToken: 'EURC',
        toToken: 'USDC',
        amountIn: 100,
        estimatedOut: 109.5,
        slippageTolerancePct: 0.5,
        nextStep: {
          step: 2,
          totalSteps: 2,
          fromToken: 'USDC',
          toToken: 'WETH',
          poolAddress: '0x4fB42dBbA5AD26723106bd56cA647dEb4a75Cd90',
          optimalPool: 'Arcis WETH Pool',
          slippageTolerancePct: 0.5,
          fullPath: 'EURC → USDC → WETH',
        },
      },
    }

    const nextStep = extractActionableNextStep(step1Payload.details)
    expect(nextStep).not.toBeNull()
    expect(nextStep?.fromToken).toBe('USDC')
    expect(nextStep?.toToken).toBe('WETH')

    const step2 = buildNextStepSignalPayload({
      nextStep: nextStep!,
      confirmedAmountIn: 109.42,
      freshEstimatedOut: 0.036473,
      freshMinReceived: '0.03629',
    })
    expect(step2).not.toBeNull()
    expect(step2?.details.amountIn).toBe(109.42)
    expect(step2?.details.estimatedOut).toBe(0.036473)
    expect(step2?.details.minReceived).toBe('0.03629')
    expect(step2?.details.buttonLabel).toContain('Step 2/2')

    const builtStep2 = buildServiceActionPayload(step2!)
    expect(builtStep2?.data?.fromToken).toBe('USDC')
    expect(builtStep2?.data?.toToken).toBe('WETH')
    expect(builtStep2?.data?.amount).toBe(109.42)
    expect(builtStep2?.data?.minReceived).toBe('0.03629')

    expect(
      buildNextStepSignalPayload({ nextStep: nextStep!, confirmedAmountIn: 0, freshEstimatedOut: 0.01 })
    ).toBeNull()

    const html = render(step1Payload)
    expect(html).toContain('Min (0.5%)')

    const inlineErrorHtml = renderToStaticMarkup(
      React.createElement(ServiceActionCard, {
        variant: 'inline',
        payload: {
          type: 'swap',
          title: 'Swap 10,000 USDC → WETH',
          badgeText: '25% Impact · USDC → WETH',
          details: {
            fromToken: 'USDC',
            toToken: 'WETH',
            amountIn: 10000,
            estimatedOut: 1.8,
            buttonTone: 'error',
            buttonLabel: 'Proceed Anyway: Swap 1/10 (1,000 USDC → WETH)',
          },
        },
      })
    )
    expect(inlineErrorHtml).toContain('Proceed Anyway: Swap 1/10 (1,000 USDC → WETH)')
    expect(inlineErrorHtml).toContain('bg-[var(--v2-danger-soft)]')

    // #20: card variant (Raw JSON / standalone card) applies the exact same error CTA tone, never cobalt or purple
    const cardErrorHtml = render({
      type: 'swap',
      title: 'Swap 10,000 USDC → WETH',
      badgeText: '7.4% Impact · USDC → WETH',
      details: {
        fromToken: 'USDC',
        toToken: 'WETH',
        amountIn: 1000,
        estimatedOut: 0.28,
        buttonTone: 'error',
        buttonLabel: 'Proceed Anyway: Swap 1/10 (1,000 USDC → WETH)',
      },
    })
    expect(cardErrorHtml).toContain('Proceed Anyway: Swap 1/10 (1,000 USDC → WETH)')
    expect(cardErrorHtml).toContain('bg-[var(--v2-danger-soft)]')
    expect(cardErrorHtml).not.toContain('bg-[var(--v2-accent)]')
    expect(cardErrorHtml).not.toContain('#7c3aed')

    // #7: card variant shows negative quotedNetEdgeUsdc in error/warning tone rather than green +grossSpreadPct%
    const negativeEdgeCardHtml = render({
      type: 'swap',
      title: 'Swap 100 USDC → WETH',
      badgeText: '-7% Net · Arcis WETH Pool',
      details: {
        fromToken: 'USDC',
        toToken: 'WETH',
        amountIn: 100,
        estimatedOut: 0.031,
        spreadPct: 2.5,
        quotedNetEdgeUsdc: -7,
        quotedNetEdgePct: -7,
        estimatedProfitUsdc: -7,
      },
    })
    expect(negativeEdgeCardHtml).toContain('-7.00 USDC (-7%)')
    expect(negativeEdgeCardHtml).toContain('color:var(--v2-danger, #C81E1E)')
    expect(negativeEdgeCardHtml).not.toContain('+2.50%')
    expect(negativeEdgeCardHtml).not.toContain('+$-')

    // #14: Guaranteed minReceived must be floored (never rounded up above the signed minimum),
    // and mixed-case `cirBTC` must use 8-decimal precision when deriving fallback minReceived.
    const flooredHtml = render({
      type: 'swap',
      title: 'Swap 100 USDC → WETH',
      badgeText: 'Arcis WETH Pool',
      details: {
        fromToken: 'USDC',
        toToken: 'WETH',
        amountIn: 100,
        estimatedOut: 0.0348,
        minReceived: '0.0346269',
        slippageTolerancePct: 0.5,
      },
    })
    expect(flooredHtml).toContain('0.034626 WETH')
    expect(flooredHtml).not.toContain('0.034627 WETH')

    const tinyCirBtcHtml = render({
      type: 'swap',
      title: 'Swap 1 USDC → cirBTC',
      badgeText: 'Arcis cirBTC Pool',
      details: {
        fromToken: 'USDC',
        toToken: 'cirBTC',
        amountIn: 1,
        estimatedOut: 0.00001234,
        slippageTolerancePct: 0.5,
      },
    })
    // 8 decimals: 1234 sat * 9950 / 10000 = 1227 sat -> 0.00001227 cirBTC (6 decimals would have yielded 0.000011!)
    expect(tinyCirBtcHtml).toContain('0.00001227 cirBTC')
  })
})

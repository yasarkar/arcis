import { describe, expect, it } from 'vitest'
import { OFFICIAL_MANIFESTS } from '../../../config/x402/manifests'
import {
  extractTokenSymbols,
  getServiceTokenSymbols,
  inferMetricAccentTone,
  inferMetricTokenSymbol,
  isUserCanceledMessage,
  parseRouteTokenSequence,
  pickHighestSeverityEntry,
  resolveFailurePresentation,
  resolveGatewayFlowRating,
  resolvePortfolioHealthRating,
  resolveRiskSeverityTone,
  resolveServiceStatusMeta,
} from '../marketplaceDesign'

describe('marketplaceDesign semantic status & token helpers', () => {
  it('classifies service statuses into success, info, cancelled, and removes report headers for UNAVAILABLE/INVALID_ADDRESS', () => {
    expect(resolveServiceStatusMeta('PORTFOLIO_ANALYZED')).toEqual({
      tone: 'success',
      heading: 'PORTFOLIO ANALYSIS REPORT',
      badgeLabel: 'Verified Read',
    })
    expect(resolveServiceStatusMeta('REPORT_READY')?.heading).toBe('ANALYSIS REPORT')
    expect(resolveServiceStatusMeta('ROUTE_OPTIMIZED')?.tone).toBe('success')
    expect(resolveServiceStatusMeta('OPPORTUNITY_DETECTED')?.tone).toBe('success')
    expect(resolveServiceStatusMeta('QUOTE_READY')?.tone).toBe('success')

    expect(resolveServiceStatusMeta('VAULT_READ')?.tone).toBe('info')
    expect(resolveServiceStatusMeta('NO_POSITION')?.tone).toBe('info')
    expect(resolveServiceStatusMeta('SPREAD_BELOW_THRESHOLD')?.tone).toBe('info')

    expect(resolveServiceStatusMeta('PARTIAL')?.tone).toBe('cancelled')
    expect(resolveServiceStatusMeta('STALE')?.tone).toBe('cancelled')

    expect(resolveServiceStatusMeta('UNAVAILABLE')).toBeNull()
    expect(resolveServiceStatusMeta('INVALID_ADDRESS')).toBeNull()
  })

  it('maps risk register severities consistently', () => {
    expect(resolveRiskSeverityTone('CRITICAL')).toBe('error')
    expect(resolveRiskSeverityTone('HIGH')).toBe('error')
    expect(resolveRiskSeverityTone('MEDIUM')).toBe('cancelled')
    expect(resolveRiskSeverityTone('LOW')).toBe('info')
    expect(resolveRiskSeverityTone('INFO')).toBe('info')
  })

  it('separates user cancellations and uncharged voids from hard errors and wallet scope info', () => {
    expect(isUserCanceledMessage('Transaction canceled by user')).toBe(true)
    expect(isUserCanceledMessage('User rejected the request')).toBe(true)

    const userCancelled = resolveFailurePresentation(null, {
      error: 'User rejected the request in MetaMask',
      costUsdc: 0,
    })
    expect(userCancelled.tone).toBe('cancelled')
    expect(userCancelled.badgeLabel).toContain('Cancelled')

    const voided = resolveFailurePresentation(
      {
        kind: 'payment_voided',
        title: 'The service returned no result',
        detail: 'Voided',
        action: 'Retry',
        charged: false,
        reasons: [],
      },
      { error: 'No result', costUsdc: 0 }
    )
    expect(voided.tone).toBe('cancelled')
    expect(voided.badgeLabel).toContain('No charge')

    const walletScope = resolveFailurePresentation(
      {
        kind: 'payer_unsupported',
        title: 'No wallet can sign this call',
        detail: 'Passkey unsupported',
        action: 'Connect EOA',
        charged: false,
        reasons: [],
      },
      { error: 'Passkey unsupported', costUsdc: 0 }
    )
    expect(walletScope.tone).toBe('info')

    const hardError = resolveFailurePresentation(
      {
        kind: 'payment_rejected',
        title: 'Payment was not accepted',
        detail: 'Gateway rejected signature',
        action: 'Retry',
        charged: false,
        reasons: [],
      },
      { error: 'Gateway rejected signature', costUsdc: 0 }
    )
    expect(hardError.tone).toBe('error')
  })

  it('extracts canonical token symbols and route sequences accurately', () => {
    expect(extractTokenSymbols('cirBTC / WETH (Bluechip Pair)')).toEqual(['cirBTC', 'WETH'])
    expect(extractTokenSymbols('USDC/EURC')).toEqual(['USDC', 'EURC'])
    expect(parseRouteTokenSequence('USDC → EURC → WETH')).toEqual(['USDC', 'EURC', 'WETH'])
    expect(inferMetricTokenSymbol('netProfitUsdc')).toBe('USDC')
    expect(inferMetricTokenSymbol('concentrationPct')).toBeNull()
    expect(inferMetricAccentTone('netProfitUsdc', 12.5)).toBe('success')
    expect(inferMetricAccentTone('overallPriceImpactPct', 5.2)).toBe('error')
    expect(inferMetricAccentTone('overallPriceImpactPct', 2.4)).toBe('cancelled')
    expect(inferMetricAccentTone('overallPriceImpactPct', 1.2)).toBe('cancelled')
    expect(inferMetricAccentTone('overallPriceImpactPct', 0.3)).toBe('success')
    expect(inferMetricAccentTone('concentrationPct', 50)).toBe('success')
    expect(inferMetricAccentTone('concentrationPct', 50.01)).toBe('cancelled')
    expect(inferMetricAccentTone('concentrationPct', 74.99)).toBe('cancelled')
    expect(inferMetricAccentTone('concentrationPct', 75)).toBe('error')
    expect(inferMetricAccentTone('concentrationPct', 75.01)).toBe('error')
    expect(inferMetricAccentTone('stablecoinSharePct', 0)).toBe('cancelled')
    expect(inferMetricAccentTone('stablecoinSharePct', 24.99)).toBe('cancelled')
    expect(inferMetricAccentTone('stablecoinSharePct', 25)).toBe('info')
    expect(inferMetricAccentTone('stablecoinSharePct', 49.99)).toBe('info')
    expect(inferMetricAccentTone('stablecoinSharePct', 50)).toBe('success')
    expect(inferMetricAccentTone('tradeReserveExposurePct', 2.0)).toBe('success')
    expect(inferMetricAccentTone('tradeReserveExposurePct', 2.01)).toBe('cancelled')
    expect(inferMetricAccentTone('tradeReserveExposurePct', 5.0)).toBe('cancelled')
    expect(inferMetricAccentTone('tradeReserveExposurePct', 5.01)).toBe('error')
    expect(
      pickHighestSeverityEntry([
        { id: 'a', severity: 'MEDIUM' },
        { id: 'b', severity: 'HIGH' },
        { id: 'c', severity: 'LOW' },
      ])?.id
    ).toBe('b')
    expect(pickHighestSeverityEntry([])).toBeNull()
  })

  it('resolves non-empty coin symbols for every official AI service manifest', () => {
    for (const manifest of OFFICIAL_MANIFESTS) {
      const symbols = getServiceTokenSymbols(manifest)
      expect(symbols.length).toBeGreaterThan(0)
      expect(symbols).toContain('USDC')
    }
  })

  it('computes monotonic 1.0–5.0 star portfolio health ratings from measured report parameters', () => {
    // 1. Balanced diversified portfolio with >=50% stablecoins & COMPLETE reads => 5.0/5
    const balanced = resolvePortfolioHealthRating({
      status: 'PORTFOLIO_ANALYZED',
      totalUsd: 1000,
      concentrationPct: 40,
      stablecoinSharePct: 60,
      report: { coverage: { state: 'COMPLETE', coveragePct: 100 } },
    })
    expect(balanced?.rating).toBe(5.0)
    expect(balanced?.deductions).toEqual([])

    // 2. Moderate concentration (60%) + volatile LP (>=30% MEDIUM) => 4.0/5
    const moderate = resolvePortfolioHealthRating(
      {
        status: 'PORTFOLIO_ANALYZED',
        totalUsd: 2000,
        concentrationPct: 60,
        stablecoinSharePct: 60,
        report: { coverage: { state: 'COMPLETE', coveragePct: 100 } },
      },
      [{ id: 'LP_IMPERMANENT_LOSS_EXPOSURE', severity: 'MEDIUM' }]
    )
    expect(moderate?.rating).toBe(4.0)
    expect(moderate?.deductions).toEqual(['Concentration (-0.5)', 'Volatile LP IL (-0.5)'])

    // 3. Severe concentration (>=75%) + low stablecoin cushion (<25%) => 2.5/5
    const concentrated = resolvePortfolioHealthRating({
      status: 'PORTFOLIO_ANALYZED',
      totalUsd: 1000,
      concentrationPct: 75,
      stablecoinSharePct: 19.64,
      report: { coverage: { state: 'COMPLETE', coveragePct: 100 } },
    })
    expect(concentrated?.rating).toBe(2.5)
    expect(concentrated?.deductions).toEqual(['Concentration (-1.5)', 'Low stablecoins (-1.0)'])

    // 4. Empty wallet => 3.0/5 neutral (never 5.0/5)
    const empty = resolvePortfolioHealthRating(
      { status: 'PORTFOLIO_ANALYZED', totalUsd: 0 },
      [{ id: 'NO_BALANCES', severity: 'INFO' }]
    )
    expect(empty?.rating).toBe(3.0)

    // 5. Partial / RPC & Price failure => penalized, clamped in [1, 5]
    const degraded = resolvePortfolioHealthRating(
      {
        status: 'PARTIAL',
        totalUsd: null,
        report: { coverage: { state: 'INSUFFICIENT', coveragePct: 20 } },
      },
      [
        { id: 'BALANCE_READ_FAILED', severity: 'HIGH' },
        { id: 'PRICE_UNAVAILABLE', severity: 'HIGH' },
        { id: 'PRINCIPAL_IMPAIRMENT', severity: 'HIGH' },
      ]
    )
    expect(degraded?.rating).toBe(1.5)
    expect(degraded?.deductions).toEqual([
      'Vault impairment (-1.0)',
      'RPC read gap (-1.5)',
      'Unpriced assets (-1.0)',
    ])
  })

  it('computes monotonic 1.0–5.0 star Gateway Flow quality ratings and flow KPI tones', () => {
    expect(inferMetricAccentTone('grossInflowUsdc', 100)).toBe('success')
    expect(inferMetricAccentTone('grossInflowUsdc', 0)).toBe('info')
    expect(inferMetricAccentTone('grossOutflowUsdc', 50)).toBe('cancelled')
    expect(inferMetricAccentTone('grossOutflowUsdc', 0)).toBe('info')

    const clean = resolveGatewayFlowRating({
      status: 'LIVE',
      grossInflowUsdc: 1000,
      grossOutflowUsdc: 200,
      window: { partialWindow: false, coveredSeconds: 3600, requestedSeconds: 3600 },
    })
    expect(clean?.rating).toBe(5.0)
    expect(clean?.deductions).toEqual([])

    const staleAndPartial = resolveGatewayFlowRating(
      {
        status: 'STALE',
        grossInflowUsdc: 1000,
        grossOutflowUsdc: null,
        window: { partialWindow: true, coveredSeconds: 20_000, requestedSeconds: 86_400 },
      },
      [{ id: 'OUTFLOW_SCAN_FAILED', severity: 'HIGH' }]
    )
    expect(staleAndPartial?.rating).toBe(1.0)
    expect(staleAndPartial?.deductions).toEqual([
      'Outflow scan missing (-1.5)',
      'Stale replay (-1.0)',
      'Partial coverage (-1.5)',
    ])

    expect(resolveGatewayFlowRating({ status: 'UNAVAILABLE' })).toBeNull()
    expect(resolveGatewayFlowRating({ status: 'EXAMPLE' })).toBeNull()
  })
})

it('finds no preset tokens for an id that is an object property name', () => {
  expect(Array.isArray(getServiceTokenSymbols({ ...OFFICIAL_MANIFESTS[0], id: 'constructor' } as any))).toBe(true)
})

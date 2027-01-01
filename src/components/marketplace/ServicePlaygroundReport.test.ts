// src/components/marketplace/ServicePlaygroundReport.test.tsx
// The visual report surface must actually render the institutional envelope: identity, quality
// grade, read coverage, the graded register (severity, evidence, threshold, action) and the
// disclosure footer. These assertions are on rendered markup, not on the raw payload.

import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('../../services/soundService', () => ({ soundService: { play: vi.fn() } }))

import {
  sanitizePlaygroundPayload,
  validatePlaygroundForm,
  VisualDataDashboard,
} from './ServicePlaygroundModal'
import { extractAuditMetric } from './TradeExecutionTicketReport'
import { parseRatingTooltip } from './MarketplaceVisualPrimitives'
import { buildReportCsv } from '../../utils/reportExport'
import { arbitrageSentinelManifest } from '../../config/x402/manifests/arbitrageSentinel'
import { slippageOptimizerManifest } from '../../config/x402/manifests/slippageOptimizer'
import { portfolioRiskManifest } from '../../config/x402/manifests/portfolioRisk'
import { DEFAULT_MIN_NET_PROFIT_PCT } from '../../services/x402/poolSpreadScanner'

/** Renders a report as the official service that produces it; pass `null` for a community service. */
function render(
  payload: Record<string, unknown>,
  onNavigateTab: (tab: string) => void = () => {},
  officialServiceId: string | null = payload.status === 'ROUTE_OPTIMIZED'
    ? slippageOptimizerManifest.id
    : arbitrageSentinelManifest.id
): string {
  return renderToStaticMarkup(
    React.createElement(VisualDataDashboard, {
      data: payload,
      officialServiceId: officialServiceId ?? undefined,
      outputViewMode: 'visual',
      onNavigateTab,
    }) as any
  )
}

const report = {
  schema: 'arcis.institutional-report/v1',
  reportId: 'ARX-PRX-20261022-0A1B2C3D',
  kind: 'PORTFOLIO_EXPOSURE',
  serviceId: 'arc-portfolio-risk-exposure',
  title: 'Portfolio Risk & Exposure Report',
  subject: { type: 'WALLET', identifier: '0x0000000000000000000000000000000000000001' },
  issuedAt: '2026-10-22T10:00:00.000Z',
  asOf: '2026-10-22T10:00:00.000Z',
  freshness: { state: 'CURRENT', ageSeconds: 0 },
  coverage: { measuredReads: 9, expectedReads: 9, coveragePct: 100, state: 'COMPLETE' },
  dataQuality: { grade: 'A', rationale: '9 of 9 planned reads returned — every planned read returned.' },
  riskRegister: [
    {
      id: 'HIGH_CONCENTRATION',
      category: 'CONCENTRATION',
      severity: 'HIGH',
      title: 'Single-asset concentration above the review threshold',
      finding: 'USDC accounts for 87.209302% of the measured 860 USD total.',
      evidence: { dominantAsset: 'USDC', concentrationPct: 87.209302 },
      threshold: 'Largest single-asset share > 50% of the measured total.',
      remediation: 'The report states the measured share; it does not instruct a trade.',
      advisoryOnly: true,
    },
    {
      id: 'PRICE_UNAVAILABLE',
      category: 'DATA_QUALITY',
      severity: 'MEDIUM',
      title: 'A nonzero holding could not be priced',
      finding: '1 position(s) with a nonzero balance have no USD price.',
      evidence: { unpricedPositions: 1, totalWithheld: null },
      threshold: null,
      remediation: 'Re-run once the price service answers.',
      advisoryOnly: true,
    },
  ],
  riskSummary: { highestSeverity: 'HIGH', counts: { CRITICAL: 0, HIGH: 1, MEDIUM: 1, LOW: 0, INFO: 0 } },
  methodology: ['Wallet token balances are read with eth_call balanceOf() against the Arc contracts.'],
  limitations: ['No historical series is read.'],
  disclosure: {
    readOnly: true,
    advisoryOnly: true,
    notInvestmentAdvice: true,
    disclaimer: 'Read-only measurement. No transaction was signed.',
  },
}

const payload = {
  status: 'PORTFOLIO_ANALYZED',
  totalUsd: 860,
  concentrationPct: 87.209302,
  riskFlags: ['HIGH_CONCENTRATION', 'PRICE_UNAVAILABLE'],
  report,
  limitations: report.limitations,
}

describe('VisualDataDashboard institutional report', () => {
  it('prioritizes core financial KPIs and does not render the bulky institutional report masthead', () => {
    const html = render(payload)

    expect(html).not.toContain('Institutional report')
    expect(html).not.toContain('QUALITY A')
    expect(html).not.toContain('Report kind')
    expect(html).toContain('860')
    expect(html).toContain('87.21%')
  })

  it('renders human-friendly technical explanations and omits raw technical metadata clutter', () => {
    const html = render(payload)

    expect(html).toContain('Risk Register')
    expect(html).toContain('HIGH 1')
    expect(html).toContain('MEDIUM 1')
    expect(html).toContain('High Asset Concentration')
    expect(html).toContain('This automated risk audit continuously tracks portfolio allocation across all connected token contracts on Arc')
    expect(html).toContain('Rule:')
    expect(html).toContain('Largest single-asset share &gt; 50% of the measured total.')
    expect(html).not.toContain('Threshold: Largest single-asset share')
    expect(html).not.toContain('Action: The report states the measured share')
  })

  it('does not render unnecessary methodology or disclosure clutter in the visual report', () => {
    const html = render(payload)

    expect(html).not.toContain('METHODOLOGY &amp; DISCLOSURE')
    expect(html).not.toContain('LIMITATIONS')
  })

  it('keeps the legacy flag callout for services that carry no envelope', () => {
    const html = render({ status: 'ANALYSIS_COMPLETE', riskFlags: ['HIGH_CONCENTRATION'] })

    expect(html).toContain('Protocol Risk Flags')
    expect(html).not.toContain('Institutional report')
    expect(html).not.toContain('Risk Register')
  })

  it('does not print an empty severity pill when the register is absent', () => {
    const html = render({ status: 'VAULT_READ', tvlUsdc: 1234.56789 })
    expect(html).not.toContain('QUALITY')
  })

  it('renders ANALYSIS REPORT for REPORT_READY status', () => {
    const html = render({ status: 'REPORT_READY', currentValueUsdc: 100 })
    expect(html).toContain('ANALYSIS REPORT')
    expect(html).not.toContain('REPORT READY')
  })

  it('does not render technical shareDecimals as a metric card', () => {
    const html = render({
      status: 'REPORT_READY',
      currentValueUsdc: 1050,
      shareDecimals: 9,
    })
    expect(html).toContain('Redeemable Value')
    expect(html).not.toContain('Share Decimals')
    expect(html).not.toContain('SHARE DECIMALS')
  })

  it('renders prominent section headings, semantic status badges, and coin icons for routes and pools', () => {
    const html = render({
      status: 'ROUTE_OPTIMIZED',
      netProfitUsdc: 12.5,
      routeComparison: [
        {
          path: 'USDC → EURC → WETH',
          hops: 2,
          recommended: true,
          expectedOutput: 0.0042,
          priceImpactPct: 0.35,
          estimatedGasUsdc: 0.008,
        },
      ],
      scannedPools: [
        {
          pair: 'USDC/cirBTC',
          poolRate: 90000,
          oracleRate: 91000,
          quoteUnit: 'USDC',
          grossSpreadPct: 1.1,
          netProfitUsdc: 25.4,
          netProfitPct: 0.9,
          meetsThreshold: true,
        },
      ],
    })

    expect(html).toContain('ROUTE OPTIMIZED')
    expect(html).toContain('Optimal Route')
    expect(html).toContain('Route Comparison &amp; Execution Sizing')
    expect(html).toContain('Scanned Arc Pools')
    expect(html).toContain('Best Output')
    expect(html).toContain('Target Met')
    expect(html).toContain('alt="USDC"')
    expect(html).toContain('alt="EURC"')
    expect(html).toContain('alt="cirBTC"')
  })

  it('expands a 3-metric KPI row equally across the full width instead of leaving a 4th empty column', () => {
    const html = render({
      status: 'OPPORTUNITY_DETECTED',
      poolsScannedCount: 6,
      poolsMeasuredCount: 6,
      opportunitiesCount: 1,
      scannedPools: [
        {
          pair: 'USDC/EURC',
          poolRate: 1.08,
          oracleRate: 1.09,
          quoteUnit: 'USDC per EURC',
          grossSpreadPct: 0.9,
          netProfitUsdc: 224.9,
          netProfitPct: 0.9,
          meetsThreshold: true,
        },
      ],
    })

    expect(html).toContain('sm:grid-cols-3')
    expect(html).not.toContain('md:grid-cols-4')
  })

  it('renders the redesigned 4-block Trade Execution Ticket (State B / Zero-Fluff) with guided 2-hop strip and collapsed audit bar', () => {
    const html = render({
      status: 'ROUTE_OPTIMIZED',
      generatedAt: '2026-11-25T19:30:09.000Z',
      fromToken: 'USDC',
      toToken: 'WETH',
      inputAmount: '10 USDC',
      expectedOutput: '0.0035 WETH',
      minGuaranteedOutput: '0.003482 WETH',
      recommendedPath: 'USDC → EURC → WETH',
      recommendedHops: 2,
      effectiveExecutionPrice: 0.000352,
      ammPriceImpactPct: 0.34,
      poolFeePct: 0.42,
      overallPriceImpactPct: 0.42,
      signedPriceImpactPct: -0.25,
      twoHopOutputGainPct: 1.85,
      twoHopSteps: {
        step1From: 'USDC',
        step1To: 'EURC',
        step1AmountIn: 10,
        step1EstimatedOut: 9.21,
        step2From: 'EURC',
        step2To: 'WETH',
        step2AmountIn: 9.21,
        step2EstimatedOut: 0.0035,
      },
      tradeReserveExposurePct: 3.41,
      sandwichRiskLevel: 'MODERATE',
      poolReserveUsdc: 293,
      flashReserveDepthUsdc: 293,
      estimatedGasCostUsdc: 0.0048,
      routeComparison: [
        {
          path: 'USDC → EURC → WETH',
          hops: 2,
          recommended: true,
          expectedOutput: 0.0035,
          ammPriceImpactPct: 0.34,
          poolFeePct: 0.42,
          priceImpactPct: 0,
          signedPriceImpactPct: -0.25,
          estimatedGasUsdc: 0.0048,
        },
        {
          path: 'USDC → WETH',
          hops: 1,
          recommended: false,
          expectedOutput: 0.003436,
          ammPriceImpactPct: 0.72,
          poolFeePct: 0.3,
          priceImpactPct: 0.5,
          signedPriceImpactPct: 0.5,
          estimatedGasUsdc: 0.0024,
        },
      ],
      executionSizing: {
        recommendedBatchCount: 1,
        perBatchInputAmount: 10,
        perBatchExpectedOutput: 0.0035,
        perBatchAmmPriceImpactPct: 0.34,
        singleSwapAmmPriceImpactPct: 0.34,
        estimatedTotalGasUsdc: 0.0048,
        suggestedMaxSlippagePct: 0.5,
        advisoryOnly: true,
        note: 'Single-transaction execution fits within standard pool reserve depth.',
      },
      riskRegister: [
        {
          id: 'TWO_HOP_ROUTE_ADVANTAGE',
          category: 'OPPORTUNITY',
          severity: 'INFO',
          title: '2-Hop Route Beats Direct Pool by +1.85%',
          finding: 'Routing via USDC → EURC → WETH yields more net output.',
          evidence: { recommendedPath: 'USDC → EURC → WETH', twoHopOutputGainPct: 1.85 },
        },
        {
          id: 'HIGH_RESERVE_SANDWICH_EXPOSURE',
          category: 'EXECUTION_RISK',
          severity: 'HIGH',
          title: 'High Pool Reserve Pressure',
          finding: 'Trade size drains pool reserve.',
          evidence: { tradeReserveExposurePct: 12.5 },
        },
      ],
    })

    // Block 1: Hero Trade Ticket (Action Headline + Direct 1-2 Sentence Guidance + Sell → Expected + Min Guaranteed + Effective Rate + Gas)
    expect(html).toContain('Use 2-Step Route (+1.85%)')
    expect(html).toContain('First swap 10 USDC into ~9.21 EURC, then swap that EURC into ~0.0035 WETH.')
    expect(html).toContain('Pool depth (-0.5)')
    expect(html).not.toContain('Score factors:')
    expect(html).not.toContain('Strategist Recommendation')
    expect(html).toContain('Sell Amount')
    expect(html).toContain('10 USDC')
    expect(html).toContain('0.0035 WETH')
    expect(html).toContain('Min. Guaranteed (1% · 2-step)')
    expect(html).toContain('0.003482 WETH')
    expect(html).toContain('Effective Rate')
    expect(html).toContain('1 USDC')
    expect(html).toContain('0.000352 WETH')
    expect(html).toContain('0.0048 USDC')
    expect(html).toContain('2026-11-25 19:30:09 UTC')
    expect(html).toContain('Execution rating: 4.5 out of 5 stars')
    expect(html).toContain('#0B53BF')
    expect(html).toContain('#2775CA')
    expect(html).not.toContain('Optimal Path Ready')
    expect(html).not.toContain('Do Not Execute')
    expect(html).not.toContain('$0.0048')
    expect(html).not.toContain('Depth: $293')
    expect(html).toContain('Depth: 293 USDC')
    expect(html).not.toContain('2-Hop Optimal')
    expect(html).not.toContain('2-HOP ·')
    expect(html).not.toContain('Step 1')

    // Block 2: 3-Column Signals
    expect(html).toContain('Combined AMM Impact')
    expect(html).toContain('0.34%')
    expect(html).toContain('LP Fee: 0.42%')
    expect(html).toContain('vs. Oracle Spot')
    expect(html).toContain('+0.25%')
    expect(html).toContain('Bottleneck Pressure')
    expect(html).toContain('3.41%')

    // Block 3: Route Comparison Table (with coin icons and USDC gas — never $ mixed with USDC)
    expect(html).toContain('Route Comparison')
    expect(html).toContain('Impact / Fee')
    expect(html).not.toContain('AMM / Fee')
    expect(html).not.toContain('Full-order baseline (1× route gas)')
    expect(html).not.toContain('rgba(172, 198, 233, 0.35)')
    expect(html).toContain('USDC → WETH')
    expect(html).toContain('Best')
    expect(html).toContain('alt="USDC"')
    expect(html).toContain('title="WETH"')
    expect(html).not.toMatch(/\$[\d.,]+\s*USDC/i)

    // Block 4: Collapsed Audit Bar (zero bloated paragraphs by default)
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('1 advisory')
    expect(html).not.toContain('Flash Reserve Depth Usdc')
    expect(html).not.toContain('Recommended Hops')
    expect(html).not.toContain('The router simulates every direct and 2-hop pool combination')
    expect(html).not.toContain('This surveillance monitor compares trade size against live sold-side pool reserve depth')
  })

  it('renders plain-English Split Plan summary and clear 4-box labels when batching is recommended', () => {
    const html = render({
      status: 'ROUTE_OPTIMIZED',
      fromToken: 'USDC',
      toToken: 'WETH',
      inputAmount: '1,000 USDC',
      expectedOutput: '0.312 WETH',
      minGuaranteedOutput: '0.3104 WETH',
      recommendedPath: 'USDC → WETH',
      recommendedHops: 1,
      effectiveExecutionPrice: 0.000312,
      ammPriceImpactPct: 12.4,
      poolFeePct: 0.3,
      overallPriceImpactPct: 12.1,
      signedPriceImpactPct: 12.1,
      tradeReserveExposurePct: 14.2,
      estimatedGasCostUsdc: 0.0024,
      routeComparison: [
        {
          path: 'USDC → WETH',
          hops: 1,
          recommended: true,
          expectedOutput: 0.312,
          netOutputUsdc: 936.0,
          ammPriceImpactPct: 12.4,
          poolFeePct: 0.3,
          estimatedGasUsdc: 0.0024,
        },
        {
          path: 'USDC → EURC → WETH',
          hops: 2,
          recommended: false,
          expectedOutput: 0.312,
          netOutputUsdc: 917.28,
          ammPriceImpactPct: 14.1,
          poolFeePct: 0.34,
          estimatedGasUsdc: 0.0048,
        },
      ],
      executionSizing: {
        recommendedBatchCount: 6,
        perBatchInputAmount: 166.67,
        perBatchExpectedOutput: 0.0542,
        perBatchAmmPriceImpactPct: 2.31,
        singleSwapAmmPriceImpactPct: 12.4,
        estimatedTotalGasUsdc: 0.0024,
        suggestedMaxSlippagePct: 0.5,
      },
      riskRegister: [
        {
          id: 'HIGH_RESERVE_SANDWICH_EXPOSURE',
          category: 'EXECUTION_RISK',
          severity: 'HIGH',
          title: 'High Pool Reserve Pressure',
        },
      ],
    })

    expect(html).toContain('Split into 6 Batches')
    expect(html).toContain('Split Plan: 6 spaced swaps lower price impact from 12.4% to 2.3% (14.2% of pool liquidity).')
    expect(html).toContain('Batches')
    expect(html).toContain('Per Swap')
    expect(html).toContain('First Swap Out')
    expect(html).toContain('Impact / Swap')
    expect(html).toContain('Split into 6 swaps to stay within 5% pool depth')
    expect(html).toContain('Full-order baseline (1× route gas)')
    expect(html).toContain('-2.00%')
    expect(html).toContain('#A3510A')
    expect(html).toContain('color:var(--v2-testnet, #A3510A)')
    expect(html).toContain('2.31%')

    const severeHtml = render({
      status: 'ROUTE_OPTIMIZED',
      fromToken: 'USDC',
      toToken: 'WETH',
      inputAmount: '10,000 USDC',
      expectedOutput: '1.8 WETH',
      recommendedPath: 'USDC → WETH',
      recommendedHops: 1,
      ammPriceImpactPct: 25.0,
      signedPriceImpactPct: 26.0,
      tradeReserveExposurePct: 80.0,
      executionSizing: {
        recommendedBatchCount: 10,
        perBatchInputAmount: 1000,
        perBatchExpectedOutput: 0.28,
        perBatchAmmPriceImpactPct: 7.4,
        singleSwapAmmPriceImpactPct: 25.0,
        exceedsCappedBatchDepth: true,
      },
      riskRegister: [
        {
          id: 'HIGH_RESERVE_SANDWICH_EXPOSURE',
          category: 'EXECUTION_RISK',
          severity: 'HIGH',
          title: 'High Pool Reserve Pressure (80% of USDC reserve)',
          evidence: { tradeReserveExposurePct: 80.0 },
        },
      ],
    })
    expect(severeHtml).toContain('Reduce Order Size')
    expect(severeHtml).toContain('Split Cap Exceeded')
    expect(severeHtml).toContain('Order exceeds 10-batch pool depth cap · Reduce trade size')
    expect(severeHtml).not.toContain('stay within 5% pool depth')
    expect(severeHtml).toContain('#C81E1E')
    expect(severeHtml).toContain('color:var(--v2-danger, #C81E1E)')
    expect(severeHtml).toContain('7.40%')

    const lowImpactSplitHtml = render({
      status: 'ROUTE_OPTIMIZED',
      fromToken: 'USDC',
      toToken: 'WETH',
      inputAmount: '600 USDC',
      expectedOutput: '0.20 WETH',
      recommendedPath: 'USDC → WETH',
      recommendedHops: 1,
      ammPriceImpactPct: 2.5,
      signedPriceImpactPct: 2.5,
      tradeReserveExposurePct: 6.0,
      executionSizing: {
        recommendedBatchCount: 3,
        perBatchInputAmount: 200,
        perBatchExpectedOutput: 0.067,
        perBatchAmmPriceImpactPct: 0.75,
        singleSwapAmmPriceImpactPct: 2.5,
      },
    })
    expect(lowImpactSplitHtml).toContain('color:var(--v2-mainnet-text, #087351)')
    expect(lowImpactSplitHtml).toContain('0.75%')
  })

  it('keeps Section 2 ticket metrics, oracle subtitles, 2-hop split labels, and highest-severity audit bar consistent', () => {
    // #7: 0.00% oracle -> Matches oracle spot; #10: 2-hop with 0% gain -> 2-Step route optimal (not Single swap optimal)
    const zeroOracleTwoHop = render({
      status: 'ROUTE_OPTIMIZED',
      fromToken: 'EURC',
      toToken: 'WETH',
      inputAmount: '100 EURC',
      expectedOutput: '0.038 WETH',
      recommendedPath: 'EURC → USDC → WETH',
      recommendedHops: 2,
      twoHopOutputGainPct: 0,
      ammPriceImpactPct: 0.2,
      poolFeePct: 0.6,
      signedPriceImpactPct: 0,
      tradeReserveExposurePct: 1.0,
      riskRegister: [
        {
          id: 'OPTIMAL_SLIPPAGE_ROUTE',
          severity: 'INFO',
          title: 'Optimized Swap Route (0.2% impact)',
        },
      ],
    })
    expect(zeroOracleTwoHop).toContain('Matches oracle spot')
    expect(zeroOracleTwoHop).not.toContain('Below oracle spot')
    expect(zeroOracleTwoHop).toContain('2-Step route optimal')
    expect(zeroOracleTwoHop).not.toContain('Single swap optimal')

    // #7: 2-hop with adverse oracle (-8%) & low AMM (0.2%) -> Pool spot lags oracle (not Outperforms direct / Elevated curve spread)
    const lagOracleTwoHop = render({
      status: 'ROUTE_OPTIMIZED',
      fromToken: 'EURC',
      toToken: 'WETH',
      inputAmount: '100 EURC',
      expectedOutput: '0.035 WETH',
      recommendedPath: 'EURC → USDC → WETH',
      recommendedHops: 2,
      twoHopOutputGainPct: 1.5,
      ammPriceImpactPct: 0.2,
      signedPriceImpactPct: 8.0,
      tradeReserveExposurePct: 1.0,
    })
    expect(lagOracleTwoHop).toContain('Pool spot lags oracle')
    expect(lagOracleTwoHop).not.toContain('Outperforms direct')
    expect(lagOracleTwoHop).not.toContain('Elevated curve spread')

    // #8: 2-hop + split -> Total Gas (8 txs), Expected Output (Single-Tx), Batch 1 (2-Step) Out, LP Fee preserved
    const twoHopSplit = render({
      status: 'ROUTE_OPTIMIZED',
      fromToken: 'EURC',
      toToken: 'WETH',
      inputAmount: '2,000 EURC',
      expectedOutput: '0.70 WETH',
      recommendedPath: 'EURC → USDC → WETH',
      recommendedHops: 2,
      ammPriceImpactPct: 9.0,
      poolFeePct: 0.6,
      signedPriceImpactPct: 8.5,
      tradeReserveExposurePct: 10.0,
      estimatedGasCostUsdc: 0.0032,
      executionSizing: {
        recommendedBatchCount: 4,
        perBatchInputAmount: 500,
        perBatchExpectedOutput: 0.18,
        perBatchAmmPriceImpactPct: 2.1,
        singleSwapAmmPriceImpactPct: 9.0,
      },
    })
    expect(twoHopSplit).toContain('Total Gas (8 txs)')
    expect(twoHopSplit).toContain('Expected Output (Single-Tx)')
    expect(twoHopSplit).toContain('Batch 1 (2-Step) Out')
    expect(twoHopSplit).toContain('LP Fee: 0.60% · Batch 1: 2.10%')

    // #9: extractAuditMetric takes Math.max(amm, priceImpactPct) to match HIGH_SLIPPAGE_RISK title
    expect(
      extractAuditMetric({
        id: 'HIGH_SLIPPAGE_RISK',
        evidence: { ammPriceImpactPct: 0.5, priceImpactPct: 3.2 },
      })
    ).toBe('3.20%')

    // #11: Audit bar picks highest severity (HIGH over earlier MEDIUM) for both dot and summary title
    const severityOrder = render({
      status: 'ROUTE_OPTIMIZED',
      fromToken: 'USDC',
      toToken: 'WETH',
      inputAmount: '100 USDC',
      expectedOutput: '0.035 WETH',
      recommendedPath: 'USDC → WETH',
      recommendedHops: 1,
      ammPriceImpactPct: 1.5,
      signedPriceImpactPct: 1.5,
      tradeReserveExposurePct: 3.0,
      riskRegister: [
        {
          id: 'HIGH_SLIPPAGE_RISK',
          severity: 'MEDIUM',
          title: 'Elevated Price Impact (1.5%)',
          evidence: { ammPriceImpactPct: 1.5, priceImpactPct: 1.5 },
        },
        {
          id: 'HIGH_RESERVE_SANDWICH_EXPOSURE',
          severity: 'HIGH',
          title: 'Severe Bottleneck Alert',
          evidence: { tradeReserveExposurePct: 6.2 },
        },
      ],
    })
    expect(severityOrder).toContain('2 advisories · Severe Bottleneck Alert')
    expect(severityOrder).toContain('background-color:#C81E1E')

    // #19 & #21: Unified Block 2 typography (text-[17px]), center-zero oracle micro-gauge, clean gas alignment, and slippageClampedFromPct
    const clampedTicket = render({
      status: 'ROUTE_OPTIMIZED',
      fromToken: 'USDC',
      toToken: 'WETH',
      inputAmount: '100 USDC',
      expectedOutput: '0.035 WETH',
      minGuaranteedOutput: '0.0343 WETH',
      recommendedPath: 'USDC → WETH',
      recommendedHops: 1,
      ammPriceImpactPct: 0.9,
      signedPriceImpactPct: -0.4,
      tradeReserveExposurePct: 1.0,
      estimatedGasCostUsdc: 0.001,
      executionSizing: {
        recommendedBatchCount: 1,
        perBatchInputAmount: 100,
        suggestedMaxSlippagePct: 2,
        slippageClampedFromPct: 5,
      },
    })
    expect(clampedTicket).toContain('Clamped from 5% (DEX limit)')
    expect(clampedTicket).toContain('Centered at 0% oracle spot parity')
    expect(clampedTicket).not.toContain('text-xl font-bold tabular-nums leading-none')
    expect(clampedTicket).not.toContain('sm:justify-end" style="font-family:var(--fonts--space-grotesk)')

    // #23: UNAVAILABLE state renders updated SLIPPAGE_QUOTE_UNAVAILABLE copy without claiming oracle is required
    const quoteUnavailableHtml = render({
      status: 'UNAVAILABLE',
      inputAmount: '10 USDC',
      reason: 'Live Arc pool quotes are temporarily unavailable.',
      riskRegister: [
        {
          id: 'SLIPPAGE_QUOTE_UNAVAILABLE',
          category: 'DATA_QUALITY',
          severity: 'HIGH',
          title: 'Swap Execution Quote Unavailable',
        },
      ],
    })
    expect(quoteUnavailableHtml).toContain('Swap Quote Unavailable')
    expect(quoteUnavailableHtml).toContain('External oracle pricing is optional')
    expect(quoteUnavailableHtml).not.toContain('valid oracle spot pricing to measure relative price impact')
  })

  it('never mixes $ with USDC across KPI metrics, pools, bridge quotes, or vault summaries and renders USDC icons', () => {
    const html = render({
      status: 'QUOTE_READY',
      tvlUsdc: 12500,
      netProfitUsdc: 18.25,
      savingsUsdc: 0.0045,
      totalUsd: 50000,
      gateway: { available: true, totalCostUsdc: 0.005, feeBps: 5 },
      cctp: { available: true, totalCostUsdc: 0.12, feeUsdc: 0.1, sourceGasUsdc: 0.02, mechanism: 'cctp-v2' },
      recommendedRail: 'gateway',
      token: 'USDC',
      destinationChain: 'Base_Sepolia',
      defiPositions: {
        vault: { hasPosition: true, shares: '1000', currentValueUsdc: 1234.56, pendingYieldUsdc: 0.25 },
      },
    })

    expect(html).not.toMatch(/\$[\d.,]+\s*USDC/i)
    expect(html).toContain('12,500.00 USDC')
    expect(html).toContain('18.25 USDC')
    expect(html).toContain('0.0045 USDC')
    expect(html).toContain('$50,000.00')
    expect(html).toContain('alt="USDC"')
  })

  it('renders the 1-click SpreadScannerTicketReport with inline swap execution, ranked pools table, and collapsed audit bar', () => {
    const html = render({
      status: 'OPPORTUNITY_DETECTED',
      pair: 'ALL_POOLS',
      bestPair: 'USDC/WETH',
      poolsScannedCount: 6,
      poolsMeasuredCount: 6,
      opportunitiesCount: 1,
      liveOraclePrices: { USDC: 1, EURC: 1.08, WETH: 3000, cirBTC: 90000 },
      bestRoute: {
        pair: 'USDC/WETH',
        quoteUnit: 'USDC per WETH',
        buyDex: 'Arcis WETH V4 Pool',
        buyPriceUsdc: 2865,
        sellDex: 'External Market Oracle (Reference)',
        sellPriceUsdc: 3000,
        grossSpreadPct: 4.712,
        recommendedTradeSize: 100,
        estimatedGasCostUsdc: 0.0042,
        netProfitUsdc: 4.71,
        netProfitPct: 4.71,
      },
      scannedPools: [
        {
          pair: 'USDC/WETH',
          dexName: 'Arcis WETH V4 Pool',
          poolAddress: '0x4fB42dBbA5AD26723106bd56cA647dEb4a75Cd90',
          quoteUnit: 'USDC per WETH',
          poolRate: 2865,
          oracleRate: 3000,
          grossSpreadPct: 4.712,
          grossProfitUsdc: 4.71,
          estimatedGasCostUsdc: 0.0042,
          netProfitUsdc: 4.71,
          netProfitPct: 4.71,
          meetsThreshold: true,
          directionHint: 'WETH trades below external oracle on Arcis WETH V4 Pool',
          reserves: { USDC: 286500, WETH: 100 },
          executableSwap: {
            fromToken: 'USDC',
            toToken: 'WETH',
            amountIn: 100,
            expectedOutput: 0.0348,
            minReceived: '0.034626',
            slippageTolerancePct: 0.5,
            effectiveRate: 0.000348,
            quotedNetEdgeUsdc: 4.4,
            quotedNetEdgePct: 4.4,
            actionSummary: 'Buy WETH at 4.712% discount vs oracle',
            quoteAvailable: true,
          },
        },
        {
          pair: 'EURC/WETH',
          dexName: 'Arcis EURC/WETH Pool',
          poolAddress: '0x00000000000000000000000000000000000000d2',
          quoteUnit: 'EURC per WETH',
          poolRate: 2770,
          oracleRate: 2777.78,
          grossSpreadPct: 0.28,
          grossProfitUsdc: 0.28,
          estimatedGasCostUsdc: 0.0042,
          netProfitUsdc: 0.28,
          netProfitPct: 0.28,
          meetsThreshold: false,
          directionHint: 'WETH trades below external oracle on Arcis EURC/WETH Pool',
          reserves: { EURC: 277000, WETH: 100 },
          executableSwap: {
            fromToken: 'EURC',
            toToken: 'WETH',
            amountIn: 92.59,
            expectedOutput: 0.0333,
            minReceived: '0.033133',
            slippageTolerancePct: 0.5,
            effectiveRate: 0.00036,
            quotedNetEdgeUsdc: -0.1,
            quotedNetEdgePct: -0.1,
            actionSummary: 'Buy WETH at 0.28% discount vs oracle',
            quoteAvailable: true,
          },
        },
      ],
      riskRegister: [
        {
          id: 'ARBITRAGE_OPPORTUNITY',
          severity: 'INFO',
          title: '1/6 Pools Above Hurdle (Top: USDC/WETH · 4.712%)',
          finding: 'Largest spread is on USDC/WETH.',
        },
      ],
    })

    expect(html).toContain('Buy WETH at 4.712% discount vs oracle')
    expect(html).toContain('100 USDC')
    expect(html).toContain('0.0348 WETH')
    expect(html).toContain('+4.40 USDC')
    expect(html).toContain('Min. guaranteed: 0.034626 WETH (0.5%)')
    expect(html).toContain('Swap 100 USDC → WETH')
    expect(html).toContain('Customize in Swap')
    expect(html).toContain('Select a pool to load 1-click swap')
    expect(html).toContain('USDC → WETH')
    expect(html).toContain('EURC → WETH')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('Opportunity rating: 5.0 out of 5 stars')
    expect(html).toContain('EURC/WETH rating: 2.0 out of 5 stars')
    expect(html).toContain('Suitability')
    expect(html).not.toContain('OPPORTUNITY DETECTED')
    expect(html).not.toContain('Target Met')
    expect(html).not.toContain('Below Target')
    expect(html).not.toContain('Execute Arbitrage Swap')
    expect(html).not.toMatch(/\$[\d.,]+\s*USDC/i)
  })

  it('drops the 5-star suitability rating and explains slippage when AMM slippage absorbs the spot spread', () => {
    const html = render({
      status: 'OPPORTUNITY_DETECTED',
      poolsScannedCount: 1,
      poolsMeasuredCount: 1,
      opportunitiesCount: 1,
      bestRoute: { pair: 'USDC/WETH', buyDex: 'Arcis WETH V4 Pool', grossSpreadPct: 2.5 },
      scannedPools: [
        {
          pair: 'USDC/WETH',
          dexName: 'Arcis WETH V4 Pool',
          poolAddress: '0x4fB42dBbA5AD26723106bd56cA647dEb4a75Cd90',
          quoteUnit: 'USDC per WETH',
          poolRate: 2925,
          oracleRate: 3000,
          grossSpreadPct: 2.5,
          grossProfitUsdc: 2.5,
          estimatedGasCostUsdc: 0.0042,
          netProfitUsdc: 2.5,
          netProfitPct: 2.5,
          meetsThreshold: true,
          directionHint: 'WETH trades below external oracle on Arcis WETH V4 Pool',
          reserves: { USDC: 1000, WETH: 0.34 },
          executableSwap: {
            fromToken: 'USDC',
            toToken: 'WETH',
            amountIn: 100,
            expectedOutput: 0.031,
            minReceived: '0.030845',
            slippageTolerancePct: 0.5,
            effectiveRate: 0.00031,
            quotedNetEdgeUsdc: -7.0,
            quotedNetEdgePct: -7.0,
            actionSummary: 'Buy WETH at 2.5% discount vs oracle',
            quoteAvailable: true,
          },
        },
      ],
    })

    expect(html).toContain('Opportunity rating: 1.0 out of 5 stars')
    expect(html).not.toContain('Slippage Warning')
    expect(html).not.toContain('Target Met')
    expect(html).toContain('-7.00 USDC')
    expect(html).toContain('AMM curve impact and LP fees exceed the spread')
    // #3: Audit bar reflects severe top-pool / HIGH slippage with Meridian danger dot (#C81E1E), never green
    expect(html).toContain('background-color:#C81E1E')
  })

  it('uses global riskRegister severity and partial coverage for SpreadScanner Audit Bar tone (#3)', () => {
    const partialHtml = render({
      status: 'OPPORTUNITY_DETECTED',
      poolsScannedCount: 6,
      poolsMeasuredCount: 1,
      opportunitiesCount: 1,
      bestRoute: { pair: 'USDC/WETH', buyDex: 'Arcis WETH V4 Pool', grossSpreadPct: 2.0 },
      scannedPools: [
        {
          pair: 'USDC/WETH',
          dexName: 'Arcis WETH V4 Pool',
          poolAddress: '0x4fB42dBbA5AD26723106bd56cA647dEb4a75Cd90',
          quoteUnit: 'USDC per WETH',
          poolRate: 2940,
          oracleRate: 3000,
          grossSpreadPct: 2.0,
          grossProfitUsdc: 2.0,
          estimatedGasCostUsdc: 0.0042,
          netProfitUsdc: 2.0,
          netProfitPct: 2.0,
          meetsThreshold: true,
          directionHint: 'WETH trades below external oracle on Arcis WETH V4 Pool',
          reserves: { USDC: 294000, WETH: 100 },
          executableSwap: {
            fromToken: 'USDC',
            toToken: 'WETH',
            amountIn: 100,
            expectedOutput: 0.034,
            minReceived: '0.03383',
            slippageTolerancePct: 0.5,
            effectiveRate: 0.00034,
            quotedNetEdgeUsdc: 1.99,
            quotedNetEdgePct: 1.99,
            actionSummary: 'Buy WETH at 2% discount vs oracle',
            quoteAvailable: true,
          },
        },
      ],
      riskRegister: [
        {
          id: 'PARTIAL_POOL_COVERAGE',
          category: 'DATA_QUALITY',
          severity: 'MEDIUM',
          title: '5 Pool(s) Could Not Be Measured',
          finding: 'Skipped 5 pools.',
        },
        {
          id: 'ARBITRAGE_OPPORTUNITY',
          category: 'OPPORTUNITY',
          severity: 'INFO',
          title: '1/1 Pools Above Hurdle',
          finding: 'Best live-quoted net edge is on USDC/WETH.',
        },
      ],
    })

    // Partial coverage (1/6 measured, MEDIUM finding) renders Meridian testnet/amber audit dot (#A3510A), not green
    expect(partialHtml).toContain('1/6 Arc pools measured')
    expect(partialHtml).toContain('background-color:#A3510A')
  })

  it('labels unquoted spot estimates clearly, floors 18-decimal minReceived, and renders parity copy cleanly (#6, #8)', () => {
    const html = render({
      status: 'OPPORTUNITY_DETECTED',
      poolsScannedCount: 2,
      poolsMeasuredCount: 2,
      opportunitiesCount: 1,
      bestRoute: { pair: 'USDC/WETH', buyDex: 'Arcis WETH Pool', grossSpreadPct: 1.2 },
      scannedPools: [
        {
          pair: 'USDC/WETH',
          dexName: 'Arcis WETH Pool',
          poolAddress: '0x4fB42dBbA5AD26723106bd56cA647dEb4a75Cd90',
          quoteUnit: 'USDC per WETH',
          poolRate: 2964,
          oracleRate: 3000,
          grossSpreadPct: 1.2,
          grossProfitUsdc: 2500,
          estimatedGasCostUsdc: 0.0042,
          netProfitUsdc: 2500,
          netProfitPct: 1.2,
          meetsThreshold: true,
          directionHint: 'WETH trades below external oracle on Arcis WETH Pool',
          reserves: { USDC: 296400, WETH: 100 },
          executableSwap: {
            fromToken: 'USDC',
            toToken: 'WETH',
            amountIn: 25000,
            expectedOutput: null,
            minReceived: null,
            slippageTolerancePct: 0.5,
            effectiveRate: null,
            quotedNetEdgeUsdc: null,
            quotedNetEdgePct: null,
            actionSummary: 'Buy WETH at 1.2% discount vs oracle',
            quoteAvailable: false,
          },
        },
        {
          pair: 'USDC/EURC',
          dexName: 'Arcis StableSwap V4 Pool',
          poolAddress: '0xC3EdDA15AdfaC31ADfC23aC86dC96d791f72bE8a',
          quoteUnit: 'USDC per EURC',
          poolRate: 1,
          oracleRate: 1,
          grossSpreadPct: 0,
          grossProfitUsdc: 0,
          estimatedGasCostUsdc: 0.0042,
          netProfitUsdc: 0,
          netProfitPct: 0,
          meetsThreshold: false,
          directionHint: 'EURC trades at parity with external oracle',
          reserves: { USDC: 100000, EURC: 100000 },
        },
      ],
    })

    // #6: Unquoted spot estimate is formatted with commas/decimals, shows % in Block 1, and carries explicit `spot` tag in Block 2
    expect(html).toContain('2,500.00 USDC')
    expect(html).toContain('(1.2%)')
    expect(html).toContain('~2,500.00 USDC')
    expect(html).toContain('>spot<')

    // #8: 18-decimal minReceived floors (never rounds up) so WETH (0.5%) is never truncated away
    const flooredHtml = render({
      status: 'OPPORTUNITY_DETECTED',
      poolsScannedCount: 1,
      poolsMeasuredCount: 1,
      opportunitiesCount: 1,
      bestRoute: { pair: 'USDC/WETH', buyDex: 'Arcis WETH Pool', grossSpreadPct: 2.0 },
      scannedPools: [
        {
          pair: 'USDC/WETH',
          dexName: 'Arcis WETH Pool',
          poolAddress: '0x4fB42dBbA5AD26723106bd56cA647dEb4a75Cd90',
          quoteUnit: 'USDC per WETH',
          poolRate: 2940,
          oracleRate: 3000,
          grossSpreadPct: 2.0,
          grossProfitUsdc: 2.0,
          estimatedGasCostUsdc: 0.0042,
          netProfitUsdc: 2.0,
          netProfitPct: 2.0,
          meetsThreshold: true,
          directionHint: 'WETH trades below external oracle on Arcis WETH Pool',
          reserves: { USDC: 294000, WETH: 100 },
          executableSwap: {
            fromToken: 'USDC',
            toToken: 'WETH',
            amountIn: 100,
            expectedOutput: 0.0348,
            minReceived: '0.034626984920384712',
            slippageTolerancePct: 0.5,
            effectiveRate: 0.000348,
            quotedNetEdgeUsdc: 1.9,
            quotedNetEdgePct: 1.9,
            actionSummary: 'Buy WETH at 2% discount vs oracle',
            quoteAvailable: true,
          },
        },
      ],
    })
    expect(flooredHtml).toContain('Min. guaranteed: 0.034626 WETH (0.5%)')
    expect(flooredHtml).not.toContain('0.034627')
    // #17: Unquoted Open in Swap button includes active press feedback & Scanned Arc Pools uses Meridian accent-hover ink
    expect(html).toContain('active:scale-[0.98]')
    expect(html).toContain('text-[var(--v2-accent-hover)]')
  })

  it('validates Spread Scanner form bounds client-side and aligns default hurdle to 0.35% (#15)', () => {
    const manifestDefault = arbitrageSentinelManifest.ui.form.find((f) => f.name === 'minNetProfitPct')?.defaultValue
    expect(DEFAULT_MIN_NET_PROFIT_PCT).toBe(0.35)
    expect(manifestDefault).toBe(DEFAULT_MIN_NET_PROFIT_PCT)

    expect(
      validatePlaygroundForm(arbitrageSentinelManifest, {
        pair: 'ALL_POOLS',
        tradeSizeUsdc: 100,
        minNetProfitPct: 0.35,
      })
    ).toBeNull()
    expect(
      validatePlaygroundForm(arbitrageSentinelManifest, {
        pair: 'ALL_POOLS',
        tradeSizeUsdc: 100,
        minNetProfitPct: '',
      })
    ).toBeNull()
    expect(
      validatePlaygroundForm(arbitrageSentinelManifest, {
        pair: 'ALL_POOLS',
        tradeSizeUsdc: '',
        minNetProfitPct: 0.35,
      })
    ).toContain('required')
    expect(
      validatePlaygroundForm(arbitrageSentinelManifest, {
        pair: 'ALL_POOLS',
        tradeSizeUsdc: 0.5,
        minNetProfitPct: 0.35,
      })
    ).toContain('at least 1')
    expect(
      validatePlaygroundForm(arbitrageSentinelManifest, {
        pair: 'ALL_POOLS',
        tradeSizeUsdc: 100,
        minNetProfitPct: -1,
      })
    ).toContain('at least 0')
    expect(
      validatePlaygroundForm(arbitrageSentinelManifest, {
        pair: 'INVALID/PAIR',
        tradeSizeUsdc: 100,
      })
    ).toContain('supported options')
  })

  it('renders warning CTA, non-promotional headline, keyboard-accessible rows, and distinct loss colors (#16, #17)', () => {
    const html = render({
      status: 'SPREAD_BELOW_THRESHOLD',
      poolsScannedCount: 2,
      poolsMeasuredCount: 2,
      opportunitiesCount: 0,
      bestRoute: { pair: 'USDC/WETH', buyDex: 'Arcis WETH V4 Pool', grossSpreadPct: 2.5 },
      scannedPools: [
        {
          pair: 'USDC/WETH',
          dexName: 'Arcis WETH V4 Pool',
          poolAddress: '0x4fB42dBbA5AD26723106bd56cA647dEb4a75Cd90',
          quoteUnit: 'USDC per WETH',
          poolRate: 2925,
          oracleRate: 3000,
          grossSpreadPct: 2.5,
          grossProfitUsdc: 2.5,
          estimatedGasCostUsdc: 0.0042,
          netProfitUsdc: 2.5,
          netProfitPct: 2.5,
          meetsThreshold: false,
          directionHint: 'WETH trades below external oracle on Arcis WETH V4 Pool',
          reserves: { USDC: 1000, WETH: 0.34 },
          executableSwap: {
            fromToken: 'USDC',
            toToken: 'WETH',
            amountIn: 100,
            expectedOutput: 0.031,
            minReceived: '0.030845',
            slippageTolerancePct: 0.5,
            effectiveRate: 0.00031,
            quotedNetEdgeUsdc: -7.0,
            quotedNetEdgePct: -7.0,
            actionSummary: 'Buy WETH at 2.5% discount vs oracle',
            quoteAvailable: true,
          },
        },
        {
          pair: 'EURC/WETH',
          dexName: 'Arcis EURC/WETH Pool',
          poolAddress: '0x00000000000000000000000000000000000000d2',
          quoteUnit: 'EURC per WETH',
          poolRate: 2770,
          oracleRate: 2777.78,
          grossSpreadPct: 0.28,
          grossProfitUsdc: 0.28,
          estimatedGasCostUsdc: 0.0042,
          netProfitUsdc: 0.28,
          netProfitPct: 0.28,
          meetsThreshold: false,
          directionHint: 'WETH trades below external oracle on Arcis EURC/WETH Pool',
          reserves: { EURC: 277000, WETH: 100 },
          executableSwap: {
            fromToken: 'EURC',
            toToken: 'WETH',
            amountIn: 92.59,
            expectedOutput: 0.0333,
            minReceived: '0.033133',
            slippageTolerancePct: 0.5,
            effectiveRate: 0.00036,
            quotedNetEdgeUsdc: -0.1,
            quotedNetEdgePct: -0.1,
            actionSummary: 'Buy WETH at 0.28% discount vs oracle',
            quoteAvailable: true,
          },
        },
      ],
    })

    // #16: Honest non-promotional headline + warning CTA (no cobalt primary or legacy purple on a net-loss swap)
    expect(html).toContain('Net Loss After AMM Impact (-7% vs. Oracle)')
    expect(html).not.toContain('Buy WETH at 2.5% discount vs oracle')
    expect(html).toContain('Proceed Anyway: Swap 100 USDC → WETH')
    expect(html).toContain('bg-[var(--v2-danger-soft)]')
    expect(html).not.toContain('bg-[var(--v2-accent)]')
    expect(html).not.toContain('linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)')

    // #17: Keyboard accessibility on selectable pool rows + danger/testnet AA contrast for severe/mild losses
    expect(html).toContain('tabindex="0"')
    expect(html).toContain('aria-selected="true"')
    expect(html).toContain('aria-selected="false"')
    expect(html).toContain('color:var(--v2-danger, #C81E1E)')
    expect(html).toContain('color:var(--v2-testnet, #A3510A)')
    expect(html).not.toContain('color:#dcd9f8')
  })

  it('keeps arbitrageSentinelManifest examples mathematically consistent and renderable by SpreadScannerTicketReport (#18, #19, #20)', () => {
    const req = arbitrageSentinelManifest.examples.request as Record<string, any>
    const res = arbitrageSentinelManifest.examples.response as Record<string, any>

    // Request defaults align with UI form defaults
    expect(req.tradeSizeUsdc).toBe(100)
    expect(req.minNetProfitPct).toBe(0.35)

    // Oracle prices cover all 4 Arc pool tokens and match bestRoute oracle rate
    expect(res.liveOraclePrices).toMatchObject({ USDC: 1, EURC: 1.091, WETH: 3000, cirBTC: 90000 })
    expect(res.bestRoute.buyDex).toBe('Arcis StableSwap V4 Pool')
    expect(res.bestRoute.buyPrice).toBe(1.082)
    expect(res.bestRoute.sellDex).toBe('External Market Oracle (Reference)')
    expect(res.bestRoute.sellPrice).toBe(1.091)

    // Exact unrounded spot spread math: (1.091 - 1.082) / 1.082 * 100 = 0.832%
    const expectedSpreadPct = Number((((1.091 - 1.082) / 1.082) * 100).toFixed(3))
    expect(res.bestRoute.grossSpreadPct).toBe(expectedSpreadPct)
    const expectedNetPct = Number((((100 * ((1.091 - 1.082) / 1.082) - 0.0024) / 100) * 100).toFixed(3))
    expect(res.bestRoute.netProfitPct).toBe(expectedNetPct)

    // Live-quoted edge math: 92.3095 * 1.091 - 100 - 0.0024 = 0.7072645 -> 0.71 USDC / 0.707%
    expect(res.bestRoute.quotedNetEdgeUsdc).toBe(0.71)
    expect(res.bestRoute.quotedNetEdgePct).toBe(0.707)

    // Example response renders directly in SpreadScannerTicketReport via VisualDataDashboard
    const exampleHtml = render(res)
    expect(exampleHtml).toContain('Buy EURC at 0.832% discount vs oracle')
    expect(exampleHtml).toContain('+0.71 USDC')
    expect(exampleHtml).toContain('Swap 100 USDC → EURC')
    expect(exampleHtml).toContain('Opportunity rating: 4.0 out of 5 stars')

    // #19 & #20: Legacy UNAVAILABLE / PARTIAL_POOL_COVERAGE diagnosis uses updated terminology
    const unavailableHtml = render({
      status: 'UNAVAILABLE',
      spreadPct: 0,
      riskRegister: [
        {
          id: 'ARBITRAGE_READ_UNAVAILABLE',
          severity: 'HIGH',
          title: 'Pool Spread Read Unavailable',
          finding: 'Could not read reserves.',
          evidence: { pair: 'USDC/EURC' },
        },
        {
          id: 'PARTIAL_POOL_COVERAGE',
          severity: 'MEDIUM',
          title: '2 Pool(s) Could Not Be Measured',
          finding: 'Skipped 2 pools.',
          evidence: { skippedPools: 2 },
        },
      ],
    })
    expect(unavailableHtml).toContain('Pool Spread Scanner Unavailable')
    expect(unavailableHtml).not.toContain('Arbitrage Scanner Interrupted')
    expect(unavailableHtml).toContain('Partial Pool Coverage (2 skipped)')
    expect(unavailableHtml).toContain('Spot Spread')
    expect(unavailableHtml).not.toContain('Arb Spread')
  })

  it('opens no trade ticket for a report that did not come from the matching official service', () => {
    const spread = arbitrageSentinelManifest.examples.response as Record<string, unknown>
    const trade = slippageOptimizerManifest.examples.response as Record<string, unknown>
    for (const [report, owner] of [[spread, arbitrageSentinelManifest.id], [trade, slippageOptimizerManifest.id]] as const) {
      expect(render(report, undefined, owner)).toMatch(/out of 5 stars/)
      for (const other of [null, portfolioRiskManifest.id]) {
        const html = render(report, undefined, other)
        expect(html).not.toMatch(/out of 5 stars/)
        expect(html).not.toContain('Swap 100 USDC → EURC')
      }
    }
  })

  it('ignores a verdict that the response brings itself', () => {
    const report = structuredClone(arbitrageSentinelManifest.examples.response) as Record<string, any>
    for (const pool of report.scannedPools) pool.opportunityVerdict = { rating: 5, tone: 'success', title: 'FORGED VERDICT', label: 'FORGED VERDICT' }
    const html = render(report)
    expect(html).not.toContain('FORGED VERDICT')
    expect(html).toContain('Opportunity rating: 4.0 out of 5 stars')
  })

  it('replaces native star title tooltip with accessible Meridian popover and parses score breakdowns', () => {
    expect(parseRatingTooltip('5.0/5 — WETH trades below external oracle')).toEqual({
      deductions: [],
      body: 'WETH trades below external oracle',
    })
    expect(
      parseRatingTooltip('4.5/5 (Pool depth (-0.5), AMM impact (-1.0)): Moderate price impact.')
    ).toEqual({
      deductions: ['Pool depth (-0.5)', 'AMM impact (-1.0)'],
      body: 'Moderate price impact.',
    })

    const html = render(arbitrageSentinelManifest.examples.response as Record<string, unknown>)
    // Star rating trigger uses keyboard-focusable Meridian popover instead of native OS `title` chrome
    expect(html).toContain('Opportunity rating: 4.0 out of 5 stars')
    expect(html).toContain('cursor-help v2-focus-ring')
    expect(html).not.toContain('title="4.0/5')
  })

  it('aligns Portfolio Auditor concentration/stablecoin diagnosis copy and PARTIAL HIGH data-quality tone (#1, #2, #3, #5)', () => {
    const html = render({
      status: 'PORTFOLIO_ANALYZED',
      totalUsd: 1000,
      concentrationPct: 75,
      stablecoinSharePct: 19.64,
      report: {
        ...report,
        riskRegister: [
          {
            id: 'HIGH_CONCENTRATION',
            category: 'CONCENTRATION',
            severity: 'HIGH',
            title: 'Single-asset concentration above the review threshold',
            finding: 'USDC accounts for 75% of the measured 1000 USD total.',
            evidence: { dominantAsset: 'USDC', concentrationPct: 75, totalUsd: 1000 },
            threshold: 'Largest single-asset share > 50% of the measured total (>= 75% is graded HIGH).',
            remediation: 'The report states the measured share; it does not instruct a trade.',
            advisoryOnly: true,
          },
          {
            id: 'LOW_STABLECOIN_SHARE',
            category: 'COMPOSITION',
            severity: 'MEDIUM',
            title: 'Stablecoin share below the review threshold',
            finding: '19.64% of the measured total is held in stablecoins.',
            evidence: { stablecoinSharePct: 19.64, totalUsd: 1000 },
            threshold: 'Stablecoin share < 50% of the measured total (< 25% is graded MEDIUM).',
            remediation: 'The report states the measured composition.',
            advisoryOnly: true,
          },
        ],
        riskSummary: { highestSeverity: 'HIGH', counts: { CRITICAL: 0, HIGH: 1, MEDIUM: 1, LOW: 0, INFO: 0 } },
      },
    })

    // #1: concentrationPct === 75 uses danger dot (#C81E1E), stablecoinSharePct < 25 uses testnet amber dot (#A3510A)
    expect(html).toContain('background-color:#C81E1E')
    expect(html).toContain('background-color:#A3510A')

    // #2: USDC dominance cites single-stablecoin peg/issuer risk, never USDC volatility or Circle Gateway/USDC vault diversification
    expect(html).toContain('peg slip or issuer issue')
    expect(html).not.toContain('Price volatility in USDC')
    expect(html).not.toContain('Rebalance via Circle Gateway')
    expect(html).not.toContain('deploy liquidity into Arc USDC yield pools')
    expect(html).toContain('Inspect Swap Pairs')

    // #3: LOW_STABLECOIN_SHARE never hardcodes USDC as the sole stablecoin and cites 50% review threshold
    expect(html).toContain('Low Stablecoin Share (19.6% stablecoins)')
    expect(html).not.toContain('Low Stablecoin Reserve (19.6% USDC)')
    expect(html).toContain('50% or more of your portfolio')
    expect(html).not.toContain('toward 25%–50%')
    expect(html).toContain('alt="EURC"')

    // #5: PARTIAL with HIGH DATA_QUALITY finding elevates Unavailable Measurements banner to crimson (#e88c8c),
    // while PARTIAL with MEDIUM-only Gateway outage stays amber (#c9b896).
    const partialHighHtml = render({
      status: 'PARTIAL',
      unavailable: ['USDC wallet balance'],
      reason: 'Portfolio total withheld: USDC wallet balance could not be read.',
      report: {
        ...report,
        riskRegister: [
          {
            id: 'BALANCE_READ_FAILED',
            category: 'DATA_QUALITY',
            severity: 'HIGH',
            title: 'One or more balance reads returned nothing',
            finding: '15 of 16 planned reads returned.',
            evidence: { measuredReads: 15, expectedReads: 16 },
          },
        ],
        riskSummary: { highestSeverity: 'HIGH', counts: { CRITICAL: 0, HIGH: 1, MEDIUM: 0, LOW: 0, INFO: 0 } },
      },
    })
    expect(partialHighHtml).toContain('border-color:rgba(200, 30, 30, 0.22)')

    const partialMediumHtml = render({
      status: 'PARTIAL',
      unavailable: ['Circle Gateway unified balance'],
      reason: 'Portfolio total withheld: Circle Gateway unified balance could not be read.',
      report: {
        ...report,
        riskRegister: [
          {
            id: 'GATEWAY_BALANCE_UNAVAILABLE',
            category: 'DATA_QUALITY',
            severity: 'MEDIUM',
            title: 'Circle Gateway balance was requested but not read',
            finding: 'Gateway balance could not be read.',
            evidence: { gatewayRequested: true },
          },
        ],
        riskSummary: { highestSeverity: 'MEDIUM', counts: { CRITICAL: 0, HIGH: 0, MEDIUM: 1, LOW: 0, INFO: 0 } },
      },
    })
    expect(partialMediumHtml).toContain('border-color:rgba(163, 81, 10, 0.24)')
    expect(partialMediumHtml).not.toContain('border-color:rgba(200, 30, 30, 0.22)')
  })

  it('renders allocation breakdown, unified holdings eyebrow, 4 DeFi risk diagnoses, and safe null/small-balance/en-US formatting (#6, #7, #8)', () => {
    const html = render({
      status: 'PORTFOLIO_ANALYZED',
      totalUsd: 1234.56,
      concentrationPct: 60,
      stablecoinSharePct: 70,
      gatewayBalanceUsdc: 250,
      allocationBreakdown: {
        walletTokensUsd: 184.56,
        vaultUsd: 200,
        lpPoolsUsd: 600,
        gatewayUsdc: 250,
      },
      defiPositions: {
        vault: {
          hasPosition: true,
          shares: '200.123456789',
          currentValueUsdc: 1234.56,
          pendingYieldUsdc: 0.00004,
        },
        lpPools: [
          {
            poolId: 'usdc-weth-pool',
            poolName: 'USDC / WETH',
            tokenA: 'USDC',
            tokenB: 'WETH',
            amountA: 300,
            amountB: 0.00004,
            poolSharePct: 0.004,
            valueUsd: 600,
            pendingFeesUsd: 2.5,
            impermanentLossRisk: 'Medium',
          },
        ],
        totalVaultUsd: 200,
        totalLpUsd: 600,
        totalPendingFeesUsd: 2.5,
        totalDefiUsd: 800,
      },
      holdings: [
        { symbol: 'USDC', balance: null, valueUsd: null, stablecoin: true },
        { symbol: 'cirBTC', balance: 0.00004, valueUsd: 3.14, stablecoin: false },
        { symbol: 'WETH', balance: 1.5, valueUsd: null, stablecoin: false },
      ],
      chainExposure: [{ chain: 'Arc_Testnet', valueUsd: 1234.56 }],
      report: {
        ...report,
        riskRegister: [
          {
            id: 'UNCLAIMED_DEFI_REWARDS',
            category: 'COMPOSITION',
            severity: 'INFO',
            title: 'Unclaimed yield and LP swap fees available to harvest',
            finding: '$0.0025 in accrued vault yield and AMM LP fees is ready to harvest on Arc Testnet.',
            evidence: { vaultPendingYieldUsdc: 0.001, lpPendingFeesUsd: 0.0015, totalPendingRewardsUsd: 0.0025 },
            remediation: 'Open the Pools tab to harvest your accrued USDC yield and LP swap fees.',
          },
          {
            id: 'LP_IMPERMANENT_LOSS_EXPOSURE',
            category: 'MARKET_STRUCTURE',
            severity: 'MEDIUM',
            title: 'Capital exposed to volatile AMM LP impermanent loss',
            finding: '$0.0040 (48.6% of total portfolio) sits in volatile constant-product LP pools.',
            evidence: { volatileLpUsd: 0.004, volatileLpSharePct: 48.6, totalUsd: 1234.56 },
            remediation: 'Monitor pair divergence and harvest fees.',
          },
          {
            id: 'GATEWAY_BALANCE_UNAVAILABLE',
            category: 'DATA_QUALITY',
            severity: 'MEDIUM',
            title: 'Circle Gateway balance was requested but not read',
            finding: 'Gateway read failed.',
            evidence: { gatewayRequested: true, gatewayBalanceUsdc: null },
          },
          {
            id: 'NO_BALANCES',
            category: 'COMPOSITION',
            severity: 'INFO',
            title: 'No measured balance is held',
            finding: 'All zero.',
            evidence: { totalUsd: 0 },
          },
          {
            id: 'CUSTOM_TINY_FINDING',
            category: 'COMPOSITION',
            severity: 'INFO',
            title: 'Tiny Finding',
            finding: 'Accrued $0.0025 fee detected.',
            remediation: 'Custom remediation preserved.',
          },
        ],
        riskSummary: { highestSeverity: 'MEDIUM', counts: { CRITICAL: 0, HIGH: 0, MEDIUM: 2, LOW: 0, INFO: 3 } },
      },
    })

    // #6: Allocation breakdown + DeFi totals + Unified Exposure eyebrow
    expect(html).toContain('Wallet Tokens')
    expect(html).toContain('$184.56')
    expect(html).toContain('Yield Vault')
    expect(html).toContain('AMM LP Pools')
    expect(html).toContain('Circle Gateway')
    expect(html).toContain('250.00 USDC')
    expect(html).toContain('Arc DeFi Positions')
    expect(html).not.toContain('LP Fees +$')
    expect(html).not.toContain('Pending Fees:')
    expect(html).toContain('Portfolio Assets')
    expect(html).not.toContain('Unified Exposure (Wallet + DeFi + Gateway)')

    // #7: 4 dedicated portfolio risk diagnoses + $0.0025 / $0.0040 preserved (never $0.00) + fallback remediation
    expect(html).toContain('Unclaimed DeFi Rewards ($0.0025)')
    expect(html).toContain('Open Pools &amp; Harvest')
    expect(html).toContain('Volatile LP Impermanent Loss Exposure (48.6%)')
    expect(html).toContain('$0.0040 (48.6% of measured portfolio)')
    expect(html).toContain('Inspect LP Pools')
    expect(html).toContain('Circle Gateway Balance Unavailable')
    expect(html).toContain('No Measured Portfolio Balances')
    expect(html).toContain('Open Unified Balance')
    expect(html).toContain('Accrued $0.0025 fee detected.')
    expect(html).toContain('Custom remediation preserved.')

    // #8: null balance renders em-dash, 0.00004 cirBTC keeps 6-decimal precision, unpriced WETH sorts ahead of null USDC,
    // tiny pool share/pending yield avoid 0.00% / +0.0000, and en-US formatting is consistent across all cards.
    expect(html).toContain('— <span class="text-[11px] font-medium text-[var(--v2-ink-muted)]" style="font-family:var(--v2-font-mono)">USDC</span>')
    expect(html).toContain('0.00004 <span class="text-[11px] font-medium text-[var(--v2-ink-muted)]" style="font-family:var(--v2-font-mono)">cirBTC</span>')
    expect(html.indexOf('>WETH<')).toBeLessThan(html.indexOf('>USDC<'))
    expect(html).toContain('Pending Yield: +&lt;0.0001 USDC')
    expect(html).toContain('1,234.56 USDC')
    expect(html).toContain('$1,234.56')
  })

  it('trims padded wallet addresses before execution, renders Risk Register severity pills, and enforces DESIGN.md accessibility/tokens (#15, #16, #17)', () => {
    // #15: Padded wallet address passes validatePlaygroundForm AND gets trimmed by sanitizePlaygroundPayload
    const padded = '  0x0000000000000000000000000000000000000001  '
    expect(
      validatePlaygroundForm(portfolioRiskManifest, {
        address: padded,
        includeGatewayBalance: false,
      })
    ).toBeNull()
    const sanitized = sanitizePlaygroundPayload(portfolioRiskManifest, {
      address: padded,
      includeGatewayBalance: false,
    })
    expect(sanitized.address).toBe('0x0000000000000000000000000000000000000001')
    expect(new RegExp(String((portfolioRiskManifest.requestSchema?.properties as any).address.pattern)).test(sanitized.address)).toBe(true)

    // #16 & #17: Risk Register severity badge, keyboard-accessible note button/tooltip (non-portfolio), DESIGN.md tokens
    const portfolioHtml = render({
      status: 'PORTFOLIO_ANALYZED',
      address: '0x0000000000000000000000000000000000000001',
      totalUsd: 500,
      note: 'Balances are read live at call time.',
      report,
    })
    expect(portfolioHtml).toContain('Risk Register')
    expect(portfolioHtml).not.toContain('Graded Findings')
    expect(portfolioHtml).toContain('aria-expanded="false"')
    expect(portfolioHtml).toContain('HIGH 1')
    expect(portfolioHtml).toContain('MEDIUM 1')
    expect(portfolioHtml).toContain('hover:border-[var(--v2-border-strong)]')
    expect(portfolioHtml).not.toContain('text-emerald-400')
    expect(portfolioHtml).not.toContain('text-amber-400')

    const noteHtml = render({
      status: 'REPORT_READY',
      currentValueUsdc: 500,
      note: 'Balances are read live at call time.',
    })
    expect(noteHtml).toContain('aria-label="Protocol verification note"')
    expect(noteHtml).toContain('role="tooltip"')
    expect(noteHtml).toContain('group-focus-within/note:flex')
  })

  it('aligns PRICE_UNAVAILABLE, BALANCE_READ_FAILED, HIGH_CONCENTRATION copy and small-portfolio formatting with backend semantics (#18)', () => {
    const html = render({
      status: 'PARTIAL',
      address: '0x0000000000000000000000000000000000000001',
      totalUsd: null,
      report: {
        ...report,
        coverage: { measuredReads: 19, expectedReads: 21, coveragePct: 90.5, state: 'PARTIAL' },
        dataQuality: { grade: 'B', rationale: '19 of 21 reads succeeded.' },
        riskRegister: [
          {
            id: 'PRICE_UNAVAILABLE',
            category: 'DATA_QUALITY',
            severity: 'MEDIUM',
            title: 'Price unavailable for nonzero holding',
            finding: '1 nonzero holding could not be priced; total USD valuation is withheld.',
            evidence: { unpricedPositions: 1, totalWithheld: true },
            threshold: 'All nonzero holdings require a live price.',
            remediation: 'Retry when oracle feeds recover.',
            advisoryOnly: true,
          },
          {
            id: 'BALANCE_READ_FAILED',
            category: 'DATA_QUALITY',
            severity: 'HIGH',
            title: 'One or more balance reads failed',
            finding: '2 on-chain balance reads failed; totalUsd is withheld.',
            evidence: { failedReads: 2, totalWithheld: true },
            threshold: 'All planned RPC reads must succeed.',
            remediation: 'Retry once RPC endpoints stabilize.',
            advisoryOnly: true,
          },
          {
            id: 'HIGH_CONCENTRATION',
            category: 'CONCENTRATION',
            severity: 'HIGH',
            title: 'Single-asset concentration above 75%',
            finding: 'USDC represents 100.0% of the measured $0.40 portfolio.',
            evidence: { dominantAsset: 'USDC', concentrationPct: 100, totalUsd: 0.4 },
            threshold: 'MEDIUM >= 50%, HIGH >= 75%',
            remediation: 'Review concentration against mandate.',
            advisoryOnly: true,
          },
        ],
      },
    })

    // #18.1: PRICE_UNAVAILABLE states total is withheld (null), never understated or safely adjusted
    expect(html).toContain('withheld (null)')
    expect(html).not.toContain('temporarily understated')
    expect(html).not.toContain('safely adjusted')

    // #18.2: BALANCE_READ_FAILED & HIGH_CONCENTRATION cover Vault, 6 LP pools, multi-chain native gas, and Gateway
    expect(html).toContain('ERC-4626 Yield Vault')
    expect(html).toContain('6 Arc V4 LP pools')
    expect(html).toContain('multi-chain native gas')

    // #18.3: $0.40 total keeps 2 decimals instead of rounding to "$0"
    expect(html).toContain('$0.40')
    expect(html).not.toContain('measured $0 portfolio')
  })

  it('keeps portfolioRiskManifest v1.1 example mathematically consistent, aligned with form defaults, and renderable (#19)', () => {
    const exReq = portfolioRiskManifest.examples.request as Record<string, any>
    const exRes = portfolioRiskManifest.examples.response as Record<string, any>
    const addressField = portfolioRiskManifest.ui?.form?.find((f) => f.name === 'address')
    const gwField = portfolioRiskManifest.ui?.form?.find((f) => f.name === 'includeGatewayBalance')

    // Form default & description alignment + Risk-Register tag (no contradictory Risk-Score)
    expect(exReq.includeGatewayBalance).toBe(gwField?.defaultValue)
    expect(addressField?.description).toContain('inspected address')
    expect(addressField?.description).not.toContain('No signature is requested.')
    expect(portfolioRiskManifest.tags).toContain('Risk-Register')
    expect(portfolioRiskManifest.tags).not.toContain('Risk-Score')
    expect(portfolioRiskManifest.id).toBe('arc-portfolio-risk-exposure')
    expect(portfolioRiskManifest.serve.path).toBe('/api/x402/arc-portfolio-risk-exposure')

    // Full v1.1 schema & algebraic invariants
    expect(exRes.status).toBe('PORTFOLIO_ANALYZED')
    expect(exRes.report?.schema).toBe('arcis.institutional-report/v1')
    expect(exRes.report?.coverage).toMatchObject({ measuredReads: 21, expectedReads: 21, state: 'COMPLETE' })
    expect(exRes.report?.dataQuality?.grade).toBe('A')

    const holdingsSum = (exRes.holdings as Array<{ valueUsd: number }>).reduce((s, h) => s + h.valueUsd, 0)
    const breakdown = exRes.allocationBreakdown
    const breakdownSum =
      breakdown.walletTokensUsd + (breakdown.gatewayUsdc ?? 0) + breakdown.vaultUsd + breakdown.lpPoolsUsd
    const chainSum = (exRes.chainExposure as Array<{ valueUsd: number }>).reduce((s, c) => s + c.valueUsd, 0)
    const maxHolding = Math.max(...(exRes.holdings as Array<{ valueUsd: number }>).map((h) => h.valueUsd))
    const stableSum = (exRes.holdings as Array<{ stablecoin: boolean; valueUsd: number }>)
      .filter((h) => h.stablecoin)
      .reduce((s, h) => s + h.valueUsd, 0)

    expect(holdingsSum).toBe(exRes.totalUsd)
    expect(breakdownSum).toBe(exRes.totalUsd)
    expect(chainSum).toBe(exRes.totalUsd)
    expect(exRes.defiPositions.totalDefiUsd).toBe(exRes.defiPositions.totalVaultUsd + exRes.defiPositions.totalLpUsd)
    expect(exRes.concentrationPct).toBeCloseTo((maxHolding / exRes.totalUsd) * 100, 6)
    expect(exRes.stablecoinSharePct).toBeCloseTo((stableSum / exRes.totalUsd) * 100, 6)
    expect(exRes.riskFlags).toEqual((exRes.report.riskRegister as Array<{ id: string }>).map((r) => r.id))

    // Renders cleanly in VisualDataDashboard (hides Circle Gateway bucket when includeGatewayBalance is false)
    const html = render(exRes)
    expect(html).toContain('Wallet Tokens')
    expect(html).toContain('$700.00')
    expect(html).toContain('Arc DeFi Positions')
    expect(html).not.toContain('LP Fees +$')
    expect(html).not.toContain('Pending Fees:')
    expect(html).toContain('Risk Register')
    expect(html).toContain('USDC / WETH')
    expect(html).toContain('Volatile LP Impermanent Loss Exposure (50.0%)')
    expect(html).toContain('Unclaimed DeFi Rewards ($7.50)')
    expect(html).not.toContain('>Circle Gateway<')
    expect(html).toContain('sm:grid-cols-3')
  })

  it('always renders fixed PORTFOLIO ANALYSIS REPORT heading without masthead badges on normal reads, shows warning strip only for PARTIAL/STALE, and validates invalid addresses in Configure', () => {
    const analyzedHtml = render({
      status: 'PORTFOLIO_ANALYZED',
      totalUsd: 500,
      concentrationPct: 100,
      stablecoinSharePct: 100,
      note: 'Balances are read from Arc Testnet token contracts.',
      holdings: [{ symbol: 'USDC', balance: 500, valueUsd: 500, stablecoin: true }],
      chainExposure: [{ chain: 'Arc_Testnet', valueUsd: 500 }],
      report: { ...report, riskRegister: [] },
    })
    expect(analyzedHtml).toContain('PORTFOLIO ANALYSIS REPORT')
    expect(analyzedHtml).toContain('Portfolio health rating: 3.5 out of 5 stars')
    expect(analyzedHtml).toContain('3.5')
    expect(analyzedHtml).toContain('All Checks Passed')
    expect(analyzedHtml).toContain('Healthy')
    expect(analyzedHtml).not.toContain('Risk Register')
    expect(analyzedHtml).not.toContain('Verified Read')
    expect(analyzedHtml).not.toContain('Protocol verification note')
    expect(analyzedHtml).not.toContain('role="status"')

    const partialHtml = render({
      status: 'PARTIAL',
      totalUsd: null,
      holdings: [{ symbol: 'USDC', balance: 500, valueUsd: 500, stablecoin: true }],
      chainExposure: [{ chain: 'Arc_Testnet', valueUsd: 500 }],
      report: {
        ...report,
        riskRegister: [
          {
            id: 'GATEWAY_BALANCE_UNAVAILABLE',
            category: 'DATA_QUALITY',
            severity: 'MEDIUM',
            title: 'Gateway read unavailable',
            finding: 'Gateway API timed out.',
          },
        ],
      },
    })
    expect(partialHtml).toContain('PORTFOLIO ANALYSIS REPORT')
    expect(partialHtml).toContain('Portfolio health rating: 4.5 out of 5 stars')
    expect(partialHtml).toContain('Partial Data')
    expect(partialHtml).toContain('role="status"')
    expect(partialHtml).not.toContain('>PARTIAL<')
    expect(partialHtml).not.toContain('All Checks Passed')

    const staleHtml = render({
      status: 'STALE',
      totalUsd: 500,
      holdings: [{ symbol: 'USDC', balance: 500, valueUsd: 500, stablecoin: true }],
      chainExposure: [{ chain: 'Arc_Testnet', valueUsd: 500 }],
      report: { ...report, riskRegister: [] },
    })
    expect(staleHtml).toContain('Stale Read')
    expect(staleHtml).toContain('role="status"')
    expect(staleHtml).not.toContain('All Checks Passed')

    const unavailHtml = render({ status: 'UNAVAILABLE', reason: 'Upstream RPC down' })
    expect(unavailHtml).not.toContain('>Unavailable<')
    expect(unavailHtml).not.toContain('>UNAVAILABLE<')

    expect(
      validatePlaygroundForm(portfolioRiskManifest, {
        address: 'not-an-evm-address',
        includeGatewayBalance: false,
      })
    ).toContain('20-byte EVM address')

    // Never renders duplicate Gateway Balance KPI card; Circle Gateway bucket only shows when enabled
    const withGatewayHtml = renderToStaticMarkup(
      React.createElement(VisualDataDashboard, {
        serviceId: 'arc-portfolio-risk-exposure',
        includeGatewayBalance: true,
        data: {
          status: 'PORTFOLIO_ANALYZED',
          totalUsd: 750,
          gatewayBalanceUsdc: 250,
          allocationBreakdown: { walletTokensUsd: 500, vaultUsd: 0, lpPoolsUsd: 0, gatewayUsdc: 250 },
          holdings: [{ symbol: 'USDC', balance: 750, valueUsd: 750, stablecoin: true }],
          chainExposure: [{ chain: 'Arc_Testnet', valueUsd: 750 }],
          report: { ...report, riskRegister: [] },
        },
      }) as any
    )
    expect(withGatewayHtml).not.toContain('Gateway Balance')
    expect(withGatewayHtml).toContain('Circle Gateway')
    expect(withGatewayHtml).toContain('250.00 USDC')

    const disabledGatewayHtml = renderToStaticMarkup(
      React.createElement(VisualDataDashboard, {
        serviceId: 'arc-portfolio-risk-exposure',
        includeGatewayBalance: false,
        data: {
          status: 'PORTFOLIO_ANALYZED',
          totalUsd: 750,
          gatewayBalanceUsdc: 250,
          allocationBreakdown: { walletTokensUsd: 500, vaultUsd: 0, lpPoolsUsd: 0, gatewayUsdc: 250 },
          holdings: [{ symbol: 'USDC', balance: 750, valueUsd: 750, stablecoin: true }],
          chainExposure: [{ chain: 'Arc_Testnet', valueUsd: 750 }],
          report: { ...report, riskRegister: [] },
        },
      }) as any
    )
    expect(disabledGatewayHtml).not.toContain('Gateway Balance')
    expect(disabledGatewayHtml).not.toContain('>Circle Gateway<')
  })

  it('renders Gateway Flow source-chain breakdown, window coverage, and exports CSV rows cleanly', () => {
    const gatewayPayload = {
      status: 'LIVE',
      timeWindow: '24h',
      requestedWindowSeconds: 86_400,
      ageSeconds: 0,
      grossInflowUsdc: 3_450,
      grossOutflowUsdc: 450,
      netUsdcInflowUsdc: 3_000,
      transferCount: 2,
      whaleTransferCount: 0,
      flowDirection: 'INFLOW',
      note: 'Read directly from the Circle Gateway contracts on Arc L1.',
      topSourceChains: [
        { chain: 'Ethereum Sepolia', domain: 0, inflowUsdc: 2_450, sharePct: 71.01 },
        { chain: 'Base Sepolia', domain: 6, inflowUsdc: 1_000, sharePct: 28.99 },
      ],
      window: {
        fromBlock: 1_950_000,
        toBlock: 2_000_000,
        scannedBlocks: 50_000,
        requestedSeconds: 86_400,
        secondsPerBlock: 0.5,
        coveredSeconds: 25_000,
        partialWindow: true,
      },
      report: { ...report, kind: 'GATEWAY_FLOW', serviceId: 'arc-cross-chain-gateway-flow-indexer', riskRegister: [] },
    }

    const html = renderToStaticMarkup(
      React.createElement(VisualDataDashboard, {
        serviceId: 'arc-cross-chain-gateway-flow-indexer',
        data: gatewayPayload,
        outputViewMode: 'visual',
      }) as any
    )

    expect(html).toContain('GATEWAY FLOW REPORT')
    expect(html).not.toContain('Live Read')
    expect(html).not.toContain('Protocol Verification Note')
    expect(html).toContain('Source Chain Breakdown')
    expect(html).toContain('Ethereum Sepolia')
    expect(html).toContain('Base Sepolia')
    expect(html).toContain('71.01%')
    expect(html).toContain('Net Inflow')
    expect(html).toContain('Partial Window')
    expect(html).toContain('1,950,000')
    expect(html).not.toContain('Age Seconds')
    expect(html).not.toContain('Requested Window Seconds')

    const emptyHtml = renderToStaticMarkup(
      React.createElement(VisualDataDashboard, {
        serviceId: 'arc-cross-chain-gateway-flow-indexer',
        data: { ...gatewayPayload, topSourceChains: [], flowDirection: 'BALANCED', window: { ...gatewayPayload.window, partialWindow: false } },
        outputViewMode: 'visual',
      }) as any
    )
    expect(emptyHtml).toContain('No Gateway attestation was observed on Arc L1 in this window.')
    expect(emptyHtml).not.toContain('Partial Window')

    const csv = buildReportCsv('arc-cross-chain-gateway-flow-indexer', gatewayPayload)
    expect(csv).toContain('Gateway Source Chain,Ethereum Sepolia,Inflow USDC / Share %,2450 USDC (71.01%),Domain 0')
    expect(csv).toContain('Gateway Source Chain,Base Sepolia,Inflow USDC / Share %,1000 USDC (28.99%),Domain 6')
    expect(csv).toContain('Summary,Time Window,timeWindow,24h,')
    expect(csv).toContain('Summary,Flow Direction,flowDirection,INFLOW,')
    expect(csv).toContain('Window Coverage,Block Range,fromBlock -> toBlock,1950000 -> 2000000,50000 scanned blocks')
    expect(csv).not.toContain('Metric,ageSeconds')
    expect(csv).not.toContain('Metric,requestedWindowSeconds')

    // Signed Gross Outflow & Net USDC Flow, Flow Data Quality star rating, role="progressbar", human duration
    expect(html).toContain('-450.00 USDC')
    expect(html).toContain('+3,000.00 USDC')
    expect(html).toContain('Net USDC Flow')
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('~6.9h')
    expect(html).toContain('28.9%')
    expect(html).toContain('Gateway flow quality rating:')
    expect(html).toContain('role="status"')

    // STALE report stamps real readAt/asOf (never issuedAt!), renders Stale Read warning strip,
    // keeps withheld null KPIs as "—", preserves < 0.01 USDC precision, avoids Ethereum icon for Unknown domain,
    // and aligns all Gateway risk diagnoses (no "CCTP" in NET_LIQUIDITY_OUTFLOW).
    const staleOutflowMissingPayload = {
      status: 'STALE',
      timeWindow: '1h',
      readAt: '2026-10-22T09:35:00.000Z',
      ageSeconds: 1500,
      grossInflowUsdc: 0.003,
      grossOutflowUsdc: null,
      netUsdcInflowUsdc: null,
      transferCount: 1,
      inflowTransferCount: 1,
      outflowTransferCount: null,
      whaleTransferCount: 0,
      flowDirection: null,
      topSourceChains: [{ chain: 'Unknown domain 15', domain: 15, inflowUsdc: 0.003, sharePct: 100 }],
      window: {
        fromBlock: 1_996_400,
        toBlock: 2_000_000,
        scannedBlocks: 3_600,
        requestedSeconds: 3_600,
        secondsPerBlock: 1,
        coveredSeconds: 3_600,
        partialWindow: false,
      },
      report: {
        ...report,
        kind: 'GATEWAY_FLOW',
        serviceId: 'arc-cross-chain-gateway-flow-indexer',
        issuedAt: '2026-10-22T10:00:00.000Z',
        asOf: '2026-10-22T09:35:00.000Z',
        riskRegister: [
          {
            id: 'OUTFLOW_SCAN_FAILED',
            category: 'DATA_QUALITY',
            severity: 'HIGH',
            title: 'Outbound burn scan failed',
            finding: 'Burn scan failed.',
            evidence: { grossOutflowUsdc: null, netUsdcInflowUsdc: null },
          },
          {
            id: 'GATEWAY_FLOW_STALE',
            category: 'DATA_QUALITY',
            severity: 'MEDIUM',
            title: 'Stale replay',
            finding: 'Stale replay.',
            evidence: { ageSeconds: 1500, readAt: '2026-10-22T09:35:00.000Z' },
          },
          {
            id: 'NET_LIQUIDITY_OUTFLOW',
            category: 'MARKET_STRUCTURE',
            severity: 'LOW',
            title: 'Net USDC left Arc',
            finding: 'Burns exceeded mints.',
            evidence: { netUsdcInflowUsdc: -0.003 },
          },
          {
            id: 'SINGLE_SOURCE_CONCENTRATION',
            category: 'CONCENTRATION',
            severity: 'LOW',
            title: 'Concentration',
            finding: '80% share.',
            evidence: { sourceChain: 'Arc Testnet', sharePct: 80, sameDomain: true },
          },
        ],
      },
    }

    const staleHtml = renderToStaticMarkup(
      React.createElement(VisualDataDashboard, {
        serviceId: 'arc-cross-chain-gateway-flow-indexer',
        data: staleOutflowMissingPayload,
        outputViewMode: 'visual',
      }) as any
    )

    expect(staleHtml).toContain('2026-10-22 09:35:00 UTC')
    expect(staleHtml).not.toContain('2026-10-22 10:00:00 UTC')
    expect(staleHtml).toContain('Stale Read')
    expect(staleHtml).toContain('0.0030 USDC')
    expect(staleHtml).toContain('Gross Outflow')
    expect(staleHtml).toContain('Net USDC Flow')
    expect(staleHtml).toContain('>—<')
    expect(staleHtml).toContain('Outbound Burn Scan Unavailable')
    expect(staleHtml).toContain('Stale Replay Snapshot (1,500s old)')
    expect(staleHtml).toContain('Net Liquidity Outflow (-0.0030 USDC)')
    expect(staleHtml).toContain('Same-Domain Arc Concentration (80.0%)')
    expect(staleHtml).not.toContain('Circle CCTP bridge transfers')
    expect(staleHtml).toContain('aria-label="Unknown domain 15"')

    const staleCsv = buildReportCsv('arc-cross-chain-gateway-flow-indexer', staleOutflowMissingPayload)
    expect(staleCsv).toContain('Metric,grossOutflowUsdc,grossOutflowUsdc,unavailable,')
    expect(staleCsv).toContain('Metric,netUsdcInflowUsdc,netUsdcInflowUsdc,unavailable,')
  })
})

// src/services/x402/__tests__/tradeExecutionAdvisor.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockGetSwapEstimate,
  mockResolveArcNativeRoute,
  mockGetLiveTokenPrices,
  mockEstimateArcGasCostUsdc,
  mockResilientReadContract,
} = vi.hoisted(() => ({
  mockGetSwapEstimate: vi.fn(),
  mockResolveArcNativeRoute: vi.fn(),
  mockGetLiveTokenPrices: vi.fn(),
  mockEstimateArcGasCostUsdc: vi.fn(),
  mockResilientReadContract: vi.fn(),
}))

vi.mock('../../swapService.js', () => ({
  getSwapEstimate: mockGetSwapEstimate,
  resolveArcNativeRoute: mockResolveArcNativeRoute,
}))

vi.mock('../../tokenPriceService.js', () => ({
  getLiveTokenPrices: mockGetLiveTokenPrices,
  normalizeTokenSymbol: (s: string) => s.trim().toUpperCase(),
}))

vi.mock('../../arcGasService.js', () => ({
  estimateArcGasCostUsdc: mockEstimateArcGasCostUsdc,
}))

vi.mock('../../rpc/index.js', () => ({
  getArcPublicClient: () => ({}),
  resilientReadContract: mockResilientReadContract,
}))

import {
  analyzeTradeExecution,
  classifyPriceImpact,
  classifyReserveExposure,
  computeBaselineOracleGapPct,
  computePoolAmmPriceImpactPct,
  formatRatingDeductions,
  resolveTradeExecutionVerdict,
  resolveTradePoolMeta,
} from '../tradeExecutionAdvisor'
import { slippageOptimizerManifest } from '../../../config/x402/manifests/slippageOptimizer'

describe('tradeExecutionAdvisor', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockEstimateArcGasCostUsdc.mockResolvedValue(0.0004)
    mockGetLiveTokenPrices.mockResolvedValue({
      USDC: 1,
      EURC: 1.08,
      WETH: 2800,
      CIRBTC: 90000,
    })
  })

  it('computes pure constant-product AMM price impact accurately', () => {
    const meta = resolveTradePoolMeta('USDC', 'WETH')
    expect(meta).not.toBeNull()
    const impact = computePoolAmmPriceImpactPct({
      meta: meta!,
      fromToken: 'USDC',
      amountIn: 100,
      reserveA: 10_000_000_000n, // 10,000 USDC (6 dec)
      reserveB: 3_570_000_000_000_000_000n, // 3.57 WETH (18 dec)
    })
    // dx_net = 99.7, x = 10000 -> 99.7 / 10099.7 = 0.987%
    expect(impact).not.toBeNull()
    expect(impact!).toBeGreaterThan(0.95)
    expect(impact!).toBeLessThan(1.02)
  })

  it('computes low StableSwap curve impact for balanced EURC/USDC reserves', () => {
    const meta = resolveTradePoolMeta('USDC', 'EURC')
    expect(meta).not.toBeNull()
    const impact = computePoolAmmPriceImpactPct({
      meta: meta!,
      fromToken: 'USDC',
      amountIn: 500,
      reserveA: 50_000_000_000n, // 50,000 USDC
      reserveB: 50_000_000_000n, // 50,000 EURC
    })
    expect(impact).not.toBeNull()
    expect(impact!).toBeLessThan(0.1)
  })

  it('rejects identical tokens cleanly without charging', async () => {
    const res = await analyzeTradeExecution({
      fromToken: 'USDC',
      toToken: 'USDC',
      amount: 10,
    })
    expect(res.data.status).toBe('UNAVAILABLE')
    expect(res.actionablePayload).toBeUndefined()
  })

  it('selects 2-hop route when gas-adjusted output beats direct and exposes twoHopSteps + bottleneck depth', async () => {
    const EURC_WETH = '0x1111111111111111111111111111111111111111'
    const EURC_USDC = '0x2222222222222222222222222222222222222222'
    const USDC_WETH = '0x3333333333333333333333333333333333333333'

    mockResolveArcNativeRoute.mockImplementation((a: string, b: string) => {
      const k = [a.toUpperCase(), b.toUpperCase()].sort().join('/')
      if (k === 'EURC/WETH') return { poolAddress: EURC_WETH }
      if (k === 'EURC/USDC') return { poolAddress: EURC_USDC }
      if (k === 'USDC/WETH') return { poolAddress: USDC_WETH }
      return null
    })

    // Direct EURC -> WETH gives 0.1930 WETH; 2-hop EURC -> USDC -> WETH gives 0.1948 WETH
    mockGetSwapEstimate.mockImplementation(async ({ tokenIn, tokenOut }: any) => {
      if (tokenIn === 'EURC' && tokenOut === 'WETH') {
        return { estimatedOutput: '0.1930', rate: String(0.193 / 500) }
      }
      if (tokenIn === 'EURC' && tokenOut === 'USDC') {
        return { estimatedOutput: '542.10', rate: String(542.1 / 500) }
      }
      if (tokenIn === 'USDC' && tokenOut === 'WETH') {
        return { estimatedOutput: '0.1948', rate: String(0.1948 / 542.1) }
      }
      throw new Error('no route')
    })

    // Reserves: direct EURC/WETH shallow (5,000 EURC); EURC/USDC deep (50,000); USDC/WETH bottleneck (20,000 USDC)
    mockResilientReadContract.mockImplementation(async (_client: any, args: any) => {
      if (args.address === EURC_WETH) {
        return args.functionName === 'reserveA' ? 5_000_000_000n : 2_000_000_000_000_000_000n
      }
      if (args.address === EURC_USDC) {
        return 50_000_000_000n
      }
      if (args.address === USDC_WETH) {
        return args.functionName === 'reserveA' ? 20_000_000_000n : 7_000_000_000_000_000_000n
      }
      return 0n
    })

    const res = await analyzeTradeExecution({
      fromToken: 'EURC',
      toToken: 'WETH',
      amount: 500,
      slippageTolerancePct: 0.5,
    })

    expect(res.data.status).toBe('ROUTE_OPTIMIZED')
    expect(res.data.recommendedHops).toBe(2)
    expect(res.data.recommendedPath).toBe('EURC → USDC → WETH')
    expect(res.data.twoHopOutputGainPct).toBeGreaterThan(0.5)
    expect(res.data.twoHopSteps).toEqual({
      step1From: 'EURC',
      step1To: 'USDC',
      step1AmountIn: 500,
      step1EstimatedOut: 542.1,
      step2From: 'USDC',
      step2To: 'WETH',
      step2AmountIn: 542.1,
      step2EstimatedOut: 0.1948,
    })
    // Bottleneck pool is USDC/WETH ($20,000), NOT direct EURC/WETH ($5,400)
    expect(res.data.poolReserveUsdc).toBe(20000)
    expect(res.data.bottleneckPool).toBe(USDC_WETH)
    expect(res.actionablePayload?.details.step).toBe(1)
    expect(res.actionablePayload?.details.nextStep?.toToken).toBe('WETH')
    expect(res.actionablePayload?.details.buttonLabel).toContain('Step 1/2: Swap 500 EURC → USDC')
    expect(res.actionablePayload?.details.buttonTone).toBe(res.data.executionVerdict.tone)
    const reserveEntry = res.data.riskRegister.find((r: any) => r.id === 'MODERATE_RESERVE_EXPOSURE')
    expect(reserveEntry?.severity).toBe('MEDIUM')
    expect(reserveEntry?.title).toContain('Moderate Pool Reserve Pressure')
    const twoHopEntry = res.data.riskRegister.find((r: any) => r.id === 'TWO_HOP_ROUTE_ADVANTAGE')
    expect(twoHopEntry?.remediation).toContain('using the action button above.')
  })

  it('continues returning on-chain ROUTE_OPTIMIZED even when external oracle prices are unavailable', async () => {
    const USDC_WETH = '0x3333333333333333333333333333333333333333'
    mockGetLiveTokenPrices.mockRejectedValue(new Error('oracle down'))
    mockResolveArcNativeRoute.mockImplementation((a: string, b: string) => {
      const k = [a.toUpperCase(), b.toUpperCase()].sort().join('/')
      return k === 'USDC/WETH' ? { poolAddress: USDC_WETH } : null
    })
    mockGetSwapEstimate.mockResolvedValue({
      estimatedOutput: '0.0035',
      rate: '0.00035',
    })
    mockResilientReadContract.mockImplementation(async (_client: any, args: any) =>
      args.functionName === 'reserveA' ? 10_000_000_000n : 3_500_000_000_000_000_000n
    )

    const res = await analyzeTradeExecution({
      fromToken: 'USDC',
      toToken: 'WETH',
      amount: 10,
    })

    expect(res.data.status).toBe('ROUTE_OPTIMIZED')
    expect(res.data.signedPriceImpactPct).toBeNull()
    expect(res.data.ammPriceImpactPct).not.toBeNull()
    expect(res.data.riskRegister.some((r: any) => r.id === 'ORACLE_BENCHMARK_UNAVAILABLE')).toBe(true)
    expect(res.actionablePayload?.type).toBe('swap')
    expect(res.actionablePayload?.details.buttonLabel).toBe('Swap 10 USDC → WETH')
    expect(res.actionablePayload?.details.buttonTone).toBe('success')
  })

  it('classifies trades with calibrated 1.0–5.0 star ratings, action headlines, and em-dash-free reasons', () => {
    // Clean, low-depth, favorable-oracle swap -> 5.0 stars + concrete 1-swap action
    const pristine = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 0.15,
      signedPriceImpactPct: -0.1,
      tradeReserveExposurePct: 0.8,
      recommendedBatchCount: 1,
      fromToken: 'USDC',
      toToken: 'WETH',
      amount: 10,
      expectedOutputText: '0.0035 WETH',
      slippageTolerancePct: 0.5,
    })
    expect(pristine).toMatchObject({
      code: 'EXECUTE',
      label: 'Execute in 1 Swap',
      tone: 'success',
      rating: 5,
      maxRating: 5,
    })
    expect(pristine.reason).toContain('Swap 10 USDC for ~0.0035 WETH in one transaction with 0.5% max slippage.')
    expect(pristine.reason).not.toContain('—')

    // Healthy swap with moderate 2%–5% reserve depth -> 4.5 stars
    const optimal = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 0.34,
      signedPriceImpactPct: -0.12,
      tradeReserveExposurePct: 3.41,
      recommendedBatchCount: 1,
    })
    expect(optimal).toMatchObject({
      code: 'EXECUTE',
      label: 'Execute in 1 Swap',
      tone: 'success',
      rating: 4.5,
      maxRating: 5,
    })

    // Unverified oracle (feed down) caps rating at 4.5 stars and explains it plainly
    const noOracle = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 0.2,
      signedPriceImpactPct: null,
      tradeReserveExposurePct: 0.9,
      recommendedBatchCount: 1,
    })
    expect(noOracle).toMatchObject({
      code: 'EXECUTE',
      label: 'Execute in 1 Swap',
      rating: 4.5,
      ratingBreakdown: { oracleVerificationPenalty: 0.5 },
    })
    expect(noOracle.reason.toLowerCase()).toContain('unverified')
    expect(noOracle.reason).not.toContain('—')

    // 2-step route beating direct pool -> concrete Step 1 -> Step 2 instruction
    const twoHop = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 0.34,
      signedPriceImpactPct: -0.25,
      tradeReserveExposurePct: 3.41,
      recommendedBatchCount: 1,
      recommendedHops: 2,
      twoHopOutputGainPct: 1.85,
      intermediateToken: 'EURC',
      estimatedTotalGasUsdc: 0.0048,
      tradeValueUsdc: 10,
      fromToken: 'USDC',
      toToken: 'WETH',
      amount: 10,
      expectedOutputText: '0.0035 WETH',
      step1EstimatedOut: 9.21,
    })
    expect(twoHop).toMatchObject({
      code: 'EXECUTE',
      label: 'Use 2-Step Route (+1.85%)',
      tone: 'success',
      rating: 4.5,
      maxRating: 5,
    })
    expect(twoHop.reason).toContain('First swap 10 USDC into ~9.21 EURC, then swap that EURC into ~0.0035 WETH.')
    expect(twoHop.reason).toContain('1.85% more after gas')
    expect(twoHop.reason.toLowerCase()).not.toContain('single')
    expect(twoHop.reason).not.toContain('—')

    // Micro order with >= 5% gas-to-value ratio -> Small Order vs. Gas Cost + star deduction
    const highGas = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 0.1,
      signedPriceImpactPct: 0,
      tradeReserveExposurePct: 0.05,
      recommendedBatchCount: 1,
      estimatedTotalGasUsdc: 0.01,
      tradeValueUsdc: 0.1,
    })
    expect(highGas).toMatchObject({
      code: 'CAUTION_SPLIT',
      label: 'Small Order vs. Gas Cost',
      tone: 'cancelled',
      rating: 3.5,
      ratingBreakdown: { gasCostPenalty: 1.5 },
    })
    expect(highGas.reason).toContain('10.0%')
    expect(highGas.reason).not.toContain('—')
    expect(formatRatingDeductions(highGas.ratingBreakdown)).toEqual(['High gas ratio (-1.5)'])

    // Moderate 1%–5% slippage -> Check Minimum Output
    const moderate = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 1.6,
      signedPriceImpactPct: 1.8,
      tradeReserveExposurePct: 2.2,
      recommendedBatchCount: 1,
    })
    expect(moderate).toMatchObject({
      code: 'CAUTION_SPLIT',
      label: 'Check Minimum Output',
      tone: 'cancelled',
    })
    expect(moderate.reason).not.toContain('—')

    // Split path (14.2% reserve, 6 batches, 2.31% Batch-1 AMM) -> 3.0 stars
    const split = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 12.4,
      signedPriceImpactPct: 12.1,
      tradeReserveExposurePct: 14.2,
      recommendedBatchCount: 6,
      perBatchAmmPriceImpactPct: 2.31,
      exceedsCappedBatchDepth: false,
    })
    expect(split).toMatchObject({
      code: 'CAUTION_SPLIT',
      label: 'Split into 6 Batches',
      tone: 'cancelled',
      rating: 3,
      maxRating: 5,
    })
    expect(split.reason.toLowerCase()).not.toContain('do not')
    expect(split.reason).not.toContain('—')

    // Split 2-hop path labels 2-Step explicitly
    const splitTwoHop = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 9.0,
      signedPriceImpactPct: 8.5,
      tradeReserveExposurePct: 10.0,
      recommendedBatchCount: 4,
      perBatchAmmPriceImpactPct: 2.1,
      recommendedHops: 2,
    })
    expect(splitTwoHop).toMatchObject({
      code: 'CAUTION_SPLIT',
      label: 'Split into 4 Batches (2-Step)',
      tone: 'cancelled',
    })

    // Batch 1 still >= 5% AMM impact -> Use Smaller Tranches
    const severeBatch = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 18.0,
      signedPriceImpactPct: 18.5,
      tradeReserveExposurePct: 18.0,
      recommendedBatchCount: 4,
      perBatchAmmPriceImpactPct: 5.5,
      exceedsCappedBatchDepth: false,
    })
    expect(severeBatch).toMatchObject({
      code: 'DO_NOT_EXECUTE',
      label: 'Use Smaller Tranches',
      tone: 'error',
    })
    expect(severeBatch.reason).not.toContain('—')

    // Exceeds 10-batch pool depth cap -> 1.0 star + concrete safe size target
    const capped = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 25.0,
      signedPriceImpactPct: 26.0,
      tradeReserveExposurePct: 80.0,
      recommendedBatchCount: 10,
      perBatchAmmPriceImpactPct: 7.4,
      exceedsCappedBatchDepth: true,
      fromToken: 'USDC',
      amount: 1000,
    })
    expect(capped).toMatchObject({
      code: 'DO_NOT_EXECUTE',
      label: 'Reduce Order Size',
      tone: 'error',
      rating: 1,
      maxRating: 5,
    })
    expect(capped.reason).toContain('62.5 USDC per swap')
    expect(capped.reason).toContain('625 USDC split across 10 batches')
    expect(capped.label.toLowerCase()).not.toContain('do not execute')
    expect(capped.reason).not.toContain('—')

    // Pool spot mispriced 5%–10% vs oracle on a tiny swap -> Wait for Better Pool Rate (3.0 stars)
    const spread = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 0.2,
      signedPriceImpactPct: 6.4,
      tradeReserveExposurePct: 0.5,
      recommendedBatchCount: 1,
    })
    expect(spread).toMatchObject({
      code: 'DO_NOT_EXECUTE',
      label: 'Wait for Better Pool Rate',
      tone: 'error',
      rating: 3,
      maxRating: 5,
    })
    expect(spread.reason).not.toContain('—')

    // Severe >=10% oracle spread drops further to 2.0 stars
    const severeSpread = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 0.2,
      signedPriceImpactPct: 11.5,
      tradeReserveExposurePct: 0.5,
      recommendedBatchCount: 1,
    })
    expect(severeSpread).toMatchObject({
      code: 'DO_NOT_EXECUTE',
      label: 'Wait for Better Pool Rate',
      rating: 2,
      maxRating: 5,
    })

    // #6: Split path with combined pool spot gap + per-batch AMM >= 5% stays DO_NOT_EXECUTE
    const splitOracleSevere = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 4.5,
      signedPriceImpactPct: 8.0, // baselineGap = 3.5% (< 5%)
      tradeReserveExposurePct: 6.0,
      recommendedBatchCount: 3,
      perBatchAmmPriceImpactPct: 1.6, // 3.5% + 1.6% = 5.1% >= 5%
    })
    expect(splitOracleSevere).toMatchObject({
      code: 'DO_NOT_EXECUTE',
      label: 'Wait for Better Pool Rate',
      tone: 'error',
    })
    expect(splitOracleSevere.reason).toContain('pool spot gap')
    expect(splitOracleSevere.reason).not.toContain('—')

    // #6: Single-swap combined spot + AMM >= 5% distinguishes spot spread from pure curve impact
    const singleCombinedSpot = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 2.0,
      signedPriceImpactPct: 5.5, // baselineGap = 3.5% (< 5%), total = 5.5% (>= 5%)
      tradeReserveExposurePct: 3.0,
      recommendedBatchCount: 1,
    })
    expect(singleCombinedSpot).toMatchObject({
      code: 'DO_NOT_EXECUTE',
      label: 'Wait or Reduce Order Size',
      tone: 'error',
    })
    expect(singleCombinedSpot.reason).toContain('pool spot gap')
    expect(singleCombinedSpot.reason).not.toContain('—')
  })

  it('keeps Section 1 thresholds, HIGH_GAS_RATIO, moderate reserve, and capped-batch remediations consistent', async () => {
    // #1 & #2 canonical boundary checks
    expect(classifyReserveExposure(2.0)).toBe('LOW')
    expect(classifyReserveExposure(2.01)).toBe('MODERATE')
    expect(classifyReserveExposure(5.0)).toBe('MODERATE')
    expect(classifyReserveExposure(5.01)).toBe('HIGH')
    expect(classifyPriceImpact(0.99)).toBe('LOW')
    expect(classifyPriceImpact(1.0)).toBe('ELEVATED')
    expect(classifyPriceImpact(4.99)).toBe('ELEVATED')
    expect(classifyPriceImpact(5.0)).toBe('SEVERE')

    const USDC_WETH = '0x3333333333333333333333333333333333333333'
    mockResolveArcNativeRoute.mockImplementation((a: string, b: string) =>
      [a.toUpperCase(), b.toUpperCase()].sort().join('/') === 'USDC/WETH' ? { poolAddress: USDC_WETH } : null
    )

    // #3 & #26: Single swap (reserve 3% -> MODERATE, AMM ~2.9% -> ELEVATED) with max slippage 2%
    mockResilientReadContract.mockImplementation(async (_client: any, args: any) =>
      args.functionName === 'reserveA' ? 10_000_000_000n : 3_571_428_571_428_571_428n
    )
    mockGetSwapEstimate.mockResolvedValue({
      estimatedOutput: '0.1038',
      rate: String(0.1038 / 300),
    })
    const singleModerate = await analyzeTradeExecution({
      fromToken: 'USDC',
      toToken: 'WETH',
      amount: 300,
      slippageTolerancePct: 2.0,
    })
    const slippageEntry = singleModerate.data.riskRegister.find((r: any) => r.id === 'HIGH_SLIPPAGE_RISK')
    expect(slippageEntry?.severity).toBe('MEDIUM')
    expect(slippageEntry?.remediation).toContain('Confirm your minimum guaranteed output')
    expect(slippageEntry?.remediation).not.toContain('Split into 2')
    expect(slippageEntry?.remediation).not.toContain('to 2%')
    const modReserveEntry = singleModerate.data.riskRegister.find((r: any) => r.id === 'MODERATE_RESERVE_EXPOSURE')
    expect(modReserveEntry?.threshold).toContain('2.0%')
    expect(modReserveEntry?.remediation).not.toContain('within healthy pool depth limits')

    // #4: Small order where gas >= 5% emits HIGH_GAS_RATIO in riskRegister
    mockEstimateArcGasCostUsdc.mockResolvedValueOnce(0.01)
    mockGetSwapEstimate.mockResolvedValueOnce({
      estimatedOutput: '0.0000357',
      rate: String(0.0000357 / 0.1),
    })
    const tinyGasOrder = await analyzeTradeExecution({
      fromToken: 'USDC',
      toToken: 'WETH',
      amount: 0.1,
    })
    expect(tinyGasOrder.data.executionVerdict.label).toBe('Small Order vs. Gas Cost')
    const gasEntry = tinyGasOrder.data.riskRegister.find((r: any) => r.id === 'HIGH_GAS_RATIO')
    expect(gasEntry).toMatchObject({ severity: 'MEDIUM', category: 'EXECUTION_RISK' })
    expect(gasEntry?.evidence?.gasCostPct).toBeGreaterThanOrEqual(5)

    // #27 & #5: Capped batch depth (> 50% reserve) tells user to reduce trade size in BOTH rows & executionSizing
    mockGetSwapEstimate.mockImplementation(async ({ amountIn }: any) => {
      const amt = Number(amountIn)
      const out = (3.57 * amt * 0.997) / (10_000 + amt * 0.997)
      return { estimatedOutput: out.toFixed(6), rate: String(out / amt) }
    })
    const cappedRes = await analyzeTradeExecution({
      fromToken: 'USDC',
      toToken: 'WETH',
      amount: 8000, // 80% of 10,000 USDC reserve -> 10 batches still 8% > 5%
    })
    expect(cappedRes.data.executionSizing.exceedsCappedBatchDepth).toBe(true)
    const highResEntry = cappedRes.data.riskRegister.find((r: any) => r.id === 'HIGH_RESERVE_SANDWICH_EXPOSURE')
    expect(highResEntry?.remediation).toContain('Reduce total trade size')
    expect(highResEntry?.remediation).not.toContain('Split into 10 swaps')
    // #21 & #28: Batch-1 actionablePayload uses perBatchAmmPriceImpactPct (not full-order impact)
    expect(cappedRes.actionablePayload?.details.priceImpactPct).toBe(
      cappedRes.data.executionSizing.perBatchAmmPriceImpactPct
    )
    expect(cappedRes.actionablePayload?.badgeText).toContain(
      `${cappedRes.data.executionSizing.perBatchAmmPriceImpactPct}% Impact`
    )
  })

  it('handles Section 3 math and data integrity edge cases cleanly', async () => {
    // #12: amount: 0 and NaN are rejected cleanly instead of silently becoming 10
    const zeroRes = await analyzeTradeExecution({ fromToken: 'USDC', toToken: 'WETH', amount: 0 })
    expect(zeroRes.data.status).toBe('UNAVAILABLE')
    expect(zeroRes.data.riskRegister[0]?.id).toBe('INVALID_TRADE_PARAMS')
    const nanRes = await analyzeTradeExecution({ fromToken: 'USDC', toToken: 'WETH', amount: Number.NaN })
    expect(nanRes.data.status).toBe('UNAVAILABLE')
    expect(nanRes.data.riskRegister[0]?.id).toBe('INVALID_TRADE_PARAMS')

    // #13: 2-hop LP fees (0.60%) do not leak into baselineOracleGapPct / oracleSpreadPenalty
    const balancedTwoHop = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 0.2,
      poolFeePct: 0.6,
      signedPriceImpactPct: 0.8, // 0.2% AMM + 0.6% LP fee + 0% spot mispricing
      tradeReserveExposurePct: 1.0,
      recommendedBatchCount: 1,
      recommendedHops: 2,
    })
    expect(balancedTwoHop.ratingBreakdown.oracleSpreadPenalty).toBe(0)
    expect(balancedTwoHop.rating).toBe(5)

    // #17: 50.04% reserve / 10 batches -> rounded 5.00% matches analyzeTradeExecution (not exceedsCap)
    const borderCap = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 12.0,
      signedPriceImpactPct: 12.0,
      tradeReserveExposurePct: 50.04,
      recommendedBatchCount: 10,
      perBatchAmmPriceImpactPct: 2.5,
      exceedsCappedBatchDepth: false,
    })
    expect(borderCap.code).toBe('CAUTION_SPLIT')

    // #14 & #16: 2-hop riskRegister reserve evidence uses bottleneck pool, and minGuaranteedOutput compounds slippage twice
    const EURC_WETH = '0x1111111111111111111111111111111111111111'
    const EURC_USDC = '0x2222222222222222222222222222222222222222'
    const USDC_WETH = '0x3333333333333333333333333333333333333333'
    mockResolveArcNativeRoute.mockImplementation((a: string, b: string) => {
      const k = [a.toUpperCase(), b.toUpperCase()].sort().join('/')
      if (k === 'EURC/WETH') return { poolAddress: EURC_WETH }
      if (k === 'EURC/USDC') return { poolAddress: EURC_USDC }
      if (k === 'USDC/WETH') return { poolAddress: USDC_WETH }
      return null
    })
    mockGetSwapEstimate.mockImplementation(async ({ tokenIn, tokenOut }: any) => {
      if (tokenIn === 'EURC' && tokenOut === 'WETH') return { estimatedOutput: '0.1930', rate: String(0.193 / 500) }
      if (tokenIn === 'EURC' && tokenOut === 'USDC') return { estimatedOutput: '542.10', rate: String(542.1 / 500) }
      if (tokenIn === 'USDC' && tokenOut === 'WETH') return { estimatedOutput: '0.2000', rate: String(0.2 / 542.1) }
      throw new Error('no route')
    })
    mockResilientReadContract.mockImplementation(async (_client: any, args: any) => {
      if (args.address === EURC_WETH) return args.functionName === 'reserveA' ? 5_000_000_000n : 2_000_000_000_000_000_000n
      if (args.address === EURC_USDC) return 50_000_000_000n
      if (args.address === USDC_WETH) return args.functionName === 'reserveA' ? 20_000_000_000n : 7_000_000_000_000_000_000n
      return 0n
    })

    const twoHopRes = await analyzeTradeExecution({
      fromToken: 'EURC',
      toToken: 'WETH',
      amount: 500,
      slippageTolerancePct: 2.0, // 2% per hop -> compounded (1 - 0.02)^2 = 0.9604 -> 0.2 * 0.9604 = 0.19208 WETH
    })
    // #14: riskRegister reserve evidence matches bottleneck USDC/WETH (20,000 USDC), not direct EURC/WETH (5,000 EURC)
    const reserveEntry = twoHopRes.data.riskRegister.find((r: any) => r.id === 'MODERATE_RESERVE_EXPOSURE')
    expect(reserveEntry?.evidence?.soldSideReserveTokens).toBe(20000)
    expect(reserveEntry?.evidence?.poolReserveUsdc).toBe(20000)
    // #16: 0.2000 * 0.98 * 0.98 = 0.19208 WETH (not single-leg 0.1960 WETH)
    expect(twoHopRes.data.minGuaranteedOutput).toBe('0.19208 WETH')

    // Sağlama 1 (#13): Exact multiplicative inversion recovers true 6.0% spot gap at 25% AMM + 0.6% fee
    // (linear subtraction 29.923 - 25 - 0.6 = 4.323% would have missed the 5% DO_NOT_EXECUTE gate!)
    expect(computeBaselineOracleGapPct(29.923, 25, 0.6)).toBe(6)
    const highImpactSpotGap = resolveTradeExecutionVerdict({
      ammPriceImpactPct: 25,
      poolFeePct: 0.6,
      signedPriceImpactPct: 29.923,
      tradeReserveExposurePct: 30,
      recommendedBatchCount: 10,
      perBatchAmmPriceImpactPct: 2.5,
      exceedsCappedBatchDepth: false,
    })
    expect(highImpactSpotGap).toMatchObject({
      code: 'DO_NOT_EXECUTE',
      label: 'Wait for Better Pool Rate',
      tone: 'error',
    })

    // Sağlama 2 (#16): minGuaranteedOutput floors (never rounds up): 0.0035 * 0.995 = 0.0034825 -> 0.003482 WETH
    mockResolveArcNativeRoute.mockImplementation((a: string, b: string) =>
      [a.toUpperCase(), b.toUpperCase()].sort().join('/') === 'USDC/WETH' ? { poolAddress: USDC_WETH } : null
    )
    mockGetSwapEstimate.mockResolvedValueOnce({ estimatedOutput: '0.0035', rate: '0.00035' })
    const floorCheck = await analyzeTradeExecution({
      fromToken: 'USDC',
      toToken: 'WETH',
      amount: 10,
      slippageTolerancePct: 0.5,
    })
    expect(floorCheck.data.minGuaranteedOutput).toBe('0.003482 WETH')

    // Sağlama 3 & 4 (#14 & #15): 2-hop when bottleneck oracle is missing and direct quote fails ->
    // USD depth stays null (never leaks direct pool depth) and batch-gas note does not claim direct comparison
    mockGetLiveTokenPrices.mockResolvedValueOnce({ USDC: 1, WETH: 2800 }) // EURC price missing
    mockResolveArcNativeRoute.mockImplementation((a: string, b: string) => {
      const k = [a.toUpperCase(), b.toUpperCase()].sort().join('/')
      if (k === 'USDC/WETH') return { poolAddress: USDC_WETH }
      if (k === 'EURC/USDC') return { poolAddress: EURC_USDC }
      if (k === 'EURC/WETH') return { poolAddress: EURC_WETH }
      return null
    })
    mockGetSwapEstimate.mockImplementation(async ({ tokenIn, tokenOut, amountIn }: any) => {
      const amt = Number(amountIn)
      if (tokenIn === 'USDC' && tokenOut === 'WETH') throw new Error('direct paused')
      if (tokenIn === 'USDC' && tokenOut === 'EURC') return { estimatedOutput: (amt * 0.92).toFixed(6), rate: '0.92' }
      if (tokenIn === 'EURC' && tokenOut === 'WETH') return { estimatedOutput: (amt / 2600).toFixed(6), rate: String(1 / 2600) }
      throw new Error('no route')
    })
    mockResilientReadContract.mockImplementation(async (_client: any, args: any) => {
      if (args.address === USDC_WETH) return args.functionName === 'reserveA' ? 50_000_000_000n : 18_000_000_000_000_000_000n
      if (args.address === EURC_USDC) return 50_000_000_000n
      if (args.address === EURC_WETH) return args.functionName === 'reserveA' ? 5_000_000_000n : 2_000_000_000_000_000_000n
      return 0n
    })
    const missingOracleTwoHop = await analyzeTradeExecution({
      fromToken: 'USDC',
      toToken: 'WETH',
      amount: 1000, // 920 EURC / 5000 EURC = 18.4% bottleneck on EURC/WETH -> split batches
    })
    expect(missingOracleTwoHop.data.poolReserveUsdc).toBeNull()
    expect(missingOracleTwoHop.data.flashReserveDepthUsdc).toBeNull()
    const bottleneckEntry = missingOracleTwoHop.data.riskRegister.find(
      (r: any) => r.id === 'HIGH_RESERVE_SANDWICH_EXPOSURE'
    )
    expect(bottleneckEntry?.evidence?.poolReserveUsdc).toBeNull()
    expect(missingOracleTwoHop.data.executionSizing.note).not.toContain('offset the 1× route advantage')

    // #24: Manifest examples.response matches current schema and mathematical invariants
    const ex = slippageOptimizerManifest.examples.response as Record<string, any>
    expect(ex.executionVerdict?.rating).toBe(5)
    expect(ex.routeComparison?.length).toBeGreaterThan(0)
    expect(ex.executionSizing?.recommendedBatchCount).toBe(1)
    expect(ex.riskRegister?.length).toBeGreaterThan(0)
    expect(computeBaselineOracleGapPct(ex.signedPriceImpactPct, ex.ammPriceImpactPct, ex.poolFeePct)).toBe(0)
    const exVerdict = resolveTradeExecutionVerdict({
      ammPriceImpactPct: ex.ammPriceImpactPct,
      poolFeePct: ex.poolFeePct,
      signedPriceImpactPct: ex.signedPriceImpactPct,
      tradeReserveExposurePct: ex.tradeReserveExposurePct,
      recommendedBatchCount: ex.executionSizing.recommendedBatchCount,
      estimatedTotalGasUsdc: ex.estimatedGasCostUsdc,
      tradeValueUsdc: ex.tradeValueUsdc,
    })
    expect(exVerdict.code).toBe(ex.executionVerdict.code)
    expect(exVerdict.rating).toBe(ex.executionVerdict.rating)
  })
})

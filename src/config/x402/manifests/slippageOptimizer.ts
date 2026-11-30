// src/config/x402/manifests/slippageOptimizer.ts
import type { ServiceManifest } from '../../../types/x402.js'
import { ARC_TESTNET_TOKENS } from '../../arcChain.js'
import {
  POOL_DEFAULT_SLIPPAGE_BPS,
  POOL_MAX_SLIPPAGE_BPS,
  POOL_MIN_SLIPPAGE_BPS,
} from '../../poolsConfig.js'
import {
  DEFAULT_X402_DOMAIN,
  GATEWAY_CONTRACTS,
  CIRCLE_BATCHING_METADATA,
  X402_NETWORKS,
  X402_SCHEMES,
} from '../schemes.js'

const MIN_SLIPPAGE_PCT = POOL_MIN_SLIPPAGE_BPS / 100
const MAX_SLIPPAGE_PCT = POOL_MAX_SLIPPAGE_BPS / 100
const DEFAULT_SLIPPAGE_PCT = POOL_DEFAULT_SLIPPAGE_BPS / 100

export const slippageOptimizerManifest: ServiceManifest = {
  id: 'arc-deep-liquidity-slippage-optimizer',
  version: '1.2.0',
  name: 'Smart Trade & Execution Advisor',
  tagline: 'Compare Direct vs 2-Hop Routes, Reserve Exposure & Batch Sizing Before You Swap',
  category: 'Liquidity & Routing',
  engine: 'native',
  description: 'Compares direct and 2-hop routes across all 6 Arc L1 V4 pools, measures pool reserve pressure & execution risk, and recommends optimal batch sizing before you submit a swap.',
  listing: {
    kind: 'official',
    ownerAddress: '0x522fAf9A91c41c443c66765030741e4AaCe147D0',
    createdAt: 1760000000000,
  },
  provider: {
    name: 'Arcis Core Routing Engine',
    address: '0x522fAf9A91c41c443c66765030741e4AaCe147D0',
    isVerified: true,
    reputationScore: 100,
  },
  pricing: {
    model: 'per_call',
    priceUsdc: 0.003,
    maxAmountUsdc: 0.003,
    protocolFeeBps: 50,
  },
  accepts: [
    {
      scheme: X402_SCHEMES.EXACT,
      network: X402_NETWORKS.CAIP2_ARC_TESTNET,
      asset: ARC_TESTNET_TOKENS.USDC,
      payTo: '0x522fAf9A91c41c443c66765030741e4AaCe147D0',
      amount: '3000',
      maxTimeoutSeconds: CIRCLE_BATCHING_METADATA.MAX_TIMEOUT_SECONDS,
      extra: {
        name: CIRCLE_BATCHING_METADATA.NAME,
        version: CIRCLE_BATCHING_METADATA.VERSION,
        verifyingContract: GATEWAY_CONTRACTS.testnet.gatewayWallet,
      },
      domain: DEFAULT_X402_DOMAIN,
    },
  ],
  serve: {
    method: 'POST',
    path: '/api/x402/arc-deep-liquidity-slippage-optimizer',
  },
  requestSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['fromToken', 'toToken', 'amount'],
    properties: {
      fromToken: { type: 'string', enum: ['USDC', 'EURC', 'WETH', 'cirBTC'] },
      toToken: { type: 'string', enum: ['USDC', 'EURC', 'WETH', 'cirBTC'] },
      amount: { type: 'number', minimum: 0.0001 },
      slippageTolerancePct: {
        type: 'number',
        minimum: MIN_SLIPPAGE_PCT,
        maximum: MAX_SLIPPAGE_PCT,
      },
    },
  },
  ui: {
    form: [
      {
        name: 'fromToken',
        label: 'Sell Token',
        type: 'select',
        defaultValue: 'USDC',
        options: [
          { label: 'USDC', value: 'USDC' },
          { label: 'EURC', value: 'EURC' },
          { label: 'WETH', value: 'WETH' },
          { label: 'cirBTC', value: 'cirBTC' },
        ],
        description: 'Source asset to swap. Only assets with a live Arc pool are offered.',
        required: true,
      },
      {
        name: 'toToken',
        label: 'Buy Token',
        type: 'select',
        defaultValue: 'WETH',
        options: [
          { label: 'WETH', value: 'WETH' },
          { label: 'USDC', value: 'USDC' },
          { label: 'EURC', value: 'EURC' },
          { label: 'cirBTC', value: 'cirBTC' },
        ],
        description: 'Target destination asset. Arc has no WBTC; its Bitcoin asset is cirBTC.',
        required: true,
      },
      {
        name: 'amount',
        label: 'Amount',
        type: 'number',
        defaultValue: 10,
        description: 'Token amount to evaluate across direct and 2-hop pools.',
        required: true,
      },
      {
        name: 'slippageTolerancePct',
        label: 'Max Slippage Tolerance (%)',
        type: 'number',
        defaultValue: DEFAULT_SLIPPAGE_PCT,
        description: `Maximum slippage tolerance enforced by Arc DEX pools (${MIN_SLIPPAGE_PCT}% – ${MAX_SLIPPAGE_PCT}%).`,
        required: false,
      },
    ],
  },
  examples: {
    request: {
      fromToken: 'USDC',
      toToken: 'WETH',
      amount: 10,
      slippageTolerancePct: DEFAULT_SLIPPAGE_PCT,
    },
    response: {
      status: 'ROUTE_OPTIMIZED',
      executionVerdict: {
        code: 'EXECUTE',
        label: 'Execute in 1 Swap',
        tone: 'success',
        reason: 'Swap 10 USDC for ~0.003984 WETH in one transaction with 0.5% max slippage.',
        rating: 5,
        maxRating: 5,
        ratingBreakdown: {
          ammCurvePenalty: 0,
          oracleSpreadPenalty: 0,
          reserveDepthPenalty: 0,
          oracleVerificationPenalty: 0,
          gasCostPenalty: 0,
        },
      },
      fromToken: 'USDC',
      toToken: 'WETH',
      inputAmount: '10 USDC',
      expectedOutput: '0.003984 WETH',
      minGuaranteedOutput: '0.003964 WETH',
      recommendedPath: 'USDC → WETH',
      recommendedHops: 1,
      effectiveExecutionPrice: 0.000398,
      ammPriceImpactPct: 0.1,
      poolFeePct: 0.3,
      overallPriceImpactPct: 0.399,
      signedPriceImpactPct: 0.399,
      twoHopOutputGainPct: 0,
      tradeReserveExposurePct: 0.1,
      sandwichRiskLevel: 'LOW',
      poolReserveUsdc: 10000,
      flashReserveDepthUsdc: 10000,
      estimatedGasCostUsdc: 0.0004,
      tradeValueUsdc: 10,
      routeComparison: [
        {
          path: 'USDC → WETH',
          hops: 1,
          intermediateToken: null,
          expectedOutput: 0.003984,
          minGuaranteedOutput: '0.003964 WETH',
          effectiveExecutionPrice: 0.000398,
          ammPriceImpactPct: 0.1,
          poolFeePct: 0.3,
          priceImpactPct: 0.399,
          signedPriceImpactPct: 0.399,
          estimatedGasUsdc: 0.0004,
          netOutputUsdc: 9.9596,
          recommended: true,
        },
      ],
      executionSizing: {
        recommendedBatchCount: 1,
        perBatchInputAmount: 10,
        perBatchExpectedOutput: 0.003984,
        perBatchAmmPriceImpactPct: 0.1,
        singleSwapAmmPriceImpactPct: 0.1,
        estimatedTotalGasUsdc: 0.0004,
        suggestedMaxSlippagePct: DEFAULT_SLIPPAGE_PCT,
        advisoryOnly: true,
        note: 'Single-transaction execution fits within standard pool reserve depth on Arc L1 FIFO ordering. Advisory only: no bundle or private relay is submitted.',
      },
      riskRegister: [
        {
          id: 'OPTIMAL_SLIPPAGE_ROUTE',
          category: 'OPPORTUNITY',
          severity: 'INFO',
          title: 'Optimized Swap Route (0.1% impact)',
        },
        {
          id: 'LOW_RESERVE_EXPOSURE',
          category: 'EXECUTION_RISK',
          severity: 'LOW',
          title: 'Low Pool Reserve Pressure (0.1% of USDC reserve)',
        },
      ],
    },
  },
  sla: {
    p95LatencyMs: 250,
    uptimePct: 99.95,
    successRate: 99.95,
  },
  healthcheckUrl: '/api/x402/health/arc-deep-liquidity-slippage-optimizer',
  agentPrompts: [
    'Compare direct vs 2-hop swap route and reserve pressure for 10 USDC to WETH',
    'Check slippage and batch sizing before executing an Arc swap',
  ],
  tags: ['Multi-Hop', 'Slippage', 'Batch-Sizing', 'Reserve-Risk'],
}

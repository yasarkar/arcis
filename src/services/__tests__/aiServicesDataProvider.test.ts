// src/services/__tests__/aiServicesDataProvider.test.ts
// Proof for the paid native AI services: answers are built from real reads, an unreadable
// input is answered with an explicit UNAVAILABLE, and no invented figure, score, calldata,
// liquidation or settlement value can reach a caller.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { ACTIVE_GATEWAY_CONTRACTS } from '../../config/gatewayConfig'
import { gatewayIndexerManifest } from '../../config/x402/manifests/gatewayIndexer'
import { arbitrageSentinelManifest } from '../../config/x402/manifests/arbitrageSentinel'
import { resolveSpreadOpportunityVerdict, type ScannedPoolSpread } from '../x402/poolSpreadScanner'
import { slippageOptimizerManifest } from '../../config/x402/manifests/slippageOptimizer'
import { gatewayRouteScoutManifest } from '../../config/x402/manifests/gatewayRouteScout'
import { vaultAnalyticsManifest } from '../../config/x402/manifests/vaultAnalytics'
import { portfolioRiskManifest } from '../../config/x402/manifests/portfolioRisk'
import { vaultYieldReportManifest } from '../../config/x402/manifests/vaultYieldReport'
import { ARC_TESTNET_TOKENS } from '../../config/arcChain'
import { POOL_CONTRACTS } from '../../config/poolsConfig'
import { generateLiveServiceData } from '../aiServicesDataProvider'
import { buildReportCsv } from '../../utils/reportExport'
import { getSwapEstimate } from '../swapService'
import { hasAcceptedX402Payment, hasVerifiedX402Settlement, isServiceDataAvailable, isSuccessfulX402ServiceResult } from '../x402Client'
import { isX402ServiceResultAvailable } from '../../../api/x402'
import type { X402ExecutionReceipt } from '../../types/x402'
import { invalidateGatewayFlowCache } from '../gatewayFlowIndexer'

const state = vi.hoisted(() => ({
  client: null as any,
  prices: {} as Record<string, number>,
  reserves: { reserveA: 0n, reserveB: 0n } as { reserveA: bigint; reserveB: bigint } | null,
  vaultAssets: 0n as bigint | null,
  vaultSupply: 0n as bigint | null,
  vaultShares: 0n as bigint | null,
  vaultPrincipal: 0n as bigint | null,
  vaultPending: 0n as bigint | null,
  vaultRedeem: 0n as bigint | null,
  balances: {} as Record<string, bigint>,
  nativeBalances: {} as Record<string, bigint>,
  totalLp: 0n as bigint,
  pendingFees: {} as Record<string, [bigint, bigint]>,
  failingPendingFeePools: new Set<string>(),
  balanceFails: false,
  arcBalanceFails: false,
  failingNativeChains: new Set<string>(),
  gatewayRawOverride: undefined as any,
  cctpQuote: null as {
    finalityThreshold: number
    minimumFeeBps: number
    forwardFeeSubunits: bigint
  } | null,
  cctpxQuote: null as {
    feeAmount: string
    nativeSymbol: string
    speed: 'FAST' | 'SLOW'
  } | null,
  gatewayBalances: null as { token: string; balances: Array<{ domain: number; depositor: string; balance: string }> } | null,
}))

beforeEach(() => {
  state.nativeBalances = {}
  state.balanceFails = false
  state.arcBalanceFails = false
  state.failingNativeChains = new Set<string>()
  state.failingPendingFeePools = new Set<string>()
  state.gatewayRawOverride = undefined
  state.totalLp = 0n
  state.pendingFees = {}
})

vi.mock('../rpc', () => ({
  getArcPublicClient: () => state.client,
  getResilientPublicClient: (chainKey?: string) => ({ ...state.client, chainKey }),
  resilientGetBalance: vi.fn(async (client: any) => {
    if (state.balanceFails) throw new Error('arc rpc unavailable')
    const key = client?.chainKey || ''
    if (state.failingNativeChains.has(key)) throw new Error(`${key} rpc unavailable`)
    return state.nativeBalances[key] ?? state.nativeBalances['default'] ?? 0n
  }),
  resilientReadContract: vi.fn(async (_client: unknown, params: any) => {
    if (params.functionName === 'reserveA' || params.functionName === 'reserveB') {
      if (state.reserves === null) throw new Error('arc rpc unavailable')
      return params.functionName === 'reserveA' ? state.reserves.reserveA : state.reserves.reserveB
    }
    if (params.functionName === 'totalAssets') return state.vaultAssets
    if (params.functionName === 'totalSupply') return state.vaultSupply
    if (params.functionName === 'totalLp') return state.totalLp
    if (params.functionName === 'pendingFees') {
      const addrLower = String(params.address).toLowerCase()
      if (state.failingPendingFeePools.has(addrLower)) throw new Error('pendingFees rpc unavailable')
      return state.pendingFees[addrLower] ?? [0n, 0n]
    }
    if (params.functionName === 'balanceOf') {
      if (state.balanceFails || state.arcBalanceFails) throw new Error('arc rpc unavailable')
      if (params.address === POOL_CONTRACTS.YIELD_VAULT) return state.vaultShares
      return state.balances[String(params.address).toLowerCase()] ?? 0n
    }
    if (params.functionName === 'principalAssets') return state.vaultPrincipal
    if (params.functionName === 'pendingYield') return state.vaultPending
    if (params.functionName === 'previewRedeem') return state.vaultRedeem
    return 0n
  }),
}))

vi.mock('../bridgeUcwService', () => ({
  fetchCctpForwardQuote: vi.fn(async () => state.cctpQuote),
}))

vi.mock('../x402/cctpxQuoteClient', () => ({
  quoteCctpxRelayerFee: vi.fn(async () => {
    if (!state.cctpxQuote) throw new Error('cctpx quote unavailable')
    return state.cctpxQuote
  }),
}))

vi.mock('../gatewayService', () => ({
  getGatewayBalances: vi.fn(async () => {
    if (state.gatewayRawOverride !== undefined) return state.gatewayRawOverride
    if (!state.gatewayBalances) throw new Error('gateway api unavailable')
    return state.gatewayBalances
  }),
}))

vi.mock('../tokenPriceService', () => ({
  getLiveTokenPrices: vi.fn(async () => state.prices),
  getVerifiedLiveTokenPrices: vi.fn(async () => state.prices),
  normalizeTokenSymbol: (symbol: string) => symbol.toUpperCase(),
}))

vi.mock('../swapService', () => ({
  getSwapEstimate: vi.fn(),
  // The depth read must resolve the pool the quote came from, so only pairs with a
  // StableSwap pool resolve here; anything else returns null and no depth figure.
  resolveArcNativeRoute: vi.fn((tokenIn: string, tokenOut: string) => {
    const pair = [String(tokenIn).toUpperCase(), String(tokenOut).toUpperCase()].sort().join('/')
    if (pair === 'EURC/USDC') {
      return { poolAddress: '0x00000000000000000000000000000000000000d1', isStable: true }
    }
    return null
  }),
}))

const MINTER = String(ACTIVE_GATEWAY_CONTRACTS.gatewayMinter).toLowerCase()
const WALLET = String(ACTIVE_GATEWAY_CONTRACTS.gatewayWallet).toLowerCase()

const usdc = (amount: number) => BigInt(Math.round(amount * 1e6))

// Every payload carries `timestamp: Date.now()`, and a 13-digit epoch can contain a forbidden
// figure by accident (a "2500" inside 17...2500...). Structural checks must not depend on the
// clock, so the timestamp is dropped before the payload is scanned for invented numbers.
function withoutTimestamp(data: Record<string, any>): Record<string, any> {
  const { timestamp: _timestamp, ...rest } = data
  return rest
}

interface FakeFlow {
  inflow?: Array<{ sourceDomain: number; value: bigint }>
  outflow?: Array<{ value: bigint }>
  inflowFails?: boolean
}

function makeClient(flow: FakeFlow = {}) {
  const headBlock = 2_000_000
  const headTimestamp = 1_800_000_000

  return {
    getBlockNumber: vi.fn(async () => BigInt(headBlock)),
    getBlock: vi.fn(async ({ blockNumber }: any) => ({
      timestamp: BigInt(headTimestamp - (headBlock - Number(blockNumber))),
    })),
    getGasPrice: vi.fn(async () => 20_000_000_000n), // 20 Gwei, the Arc protocol floor
    getLogs: vi.fn(async (params: any) => {
      const address = String(params.address).toLowerCase()
      if (address === MINTER) {
        if (flow.inflowFails) throw new Error('arc rpc unavailable')
        return (flow.inflow ?? []).map((log) => ({
          args: {
            token: params.args.token,
            recipient: '0x00000000000000000000000000000000000000aa',
            transferSpecHash: '0x' + '11'.repeat(32),
            sourceDomain: log.sourceDomain,
            sourceDepositor: '0x' + '22'.repeat(32),
            sourceSigner: '0x' + '33'.repeat(32),
            value: log.value,
          },
        }))
      }
      if (address === WALLET) {
        return (flow.outflow ?? []).map((log) => ({
          args: {
            token: params.args.token,
            depositor: '0x00000000000000000000000000000000000000bb',
            transferSpecHash: '0x' + '44'.repeat(32),
            destinationDomain: 0,
            destinationRecipient: '0x' + '55'.repeat(32),
            signer: '0x00000000000000000000000000000000000000cc',
            value: log.value,
            fee: 0n,
            fromAvailable: log.value,
            fromWithdrawing: 0n,
          },
        }))
      }
      return []
    }),
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function stubLlmNarrative(narrative = {
  headline: 'Stablecoin-heavy portfolio with one dominant holding',
  observations: ['Most measured value sits in stablecoins.', 'One holding dominates the total.'],
  risks: ['A single asset drives most of the exposure.'],
}) {
  vi.stubEnv('OPENROUTER_API_KEY', 'sk-testserverkey0123456789')
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify(narrative) } }],
    usage: { prompt_tokens: 140, completion_tokens: 55 },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  invalidateGatewayFlowCache()
  state.client = makeClient()
  state.prices = {}
  state.reserves = { reserveA: 0n, reserveB: 0n }
  state.vaultAssets = 0n
  state.vaultSupply = 0n
  state.vaultShares = 0n
  state.vaultPrincipal = 0n
  state.vaultPending = 0n
  state.vaultRedeem = 0n
  state.balances = {}
  state.balanceFails = false
  state.cctpQuote = null
  state.gatewayBalances = null
  vi.mocked(getSwapEstimate).mockReset()
})

describe('Ask Arco x402 success gates', () => {
  const result = (overrides: Partial<X402ExecutionReceipt> = {}): X402ExecutionReceipt => ({
    statusCode: 503,
    success: false,
    executionTimeMs: 0,
    costUsdc: 0,
    ...overrides,
  })

  it('distinguishes Gateway acceptance from final settlement', () => {
    expect(hasVerifiedX402Settlement(result())).toBe(false)
    expect(hasVerifiedX402Settlement(result({ success: true, costUsdc: 0.005 }))).toBe(false)
    expect(hasVerifiedX402Settlement(result({
      success: true,
      costUsdc: 0.005,
      payment: { status: 'authorized' } as any,
    }))).toBe(false)
    expect(hasVerifiedX402Settlement(result({
      success: true,
      costUsdc: 0.005,
      payment: {
        status: 'settled',
        settlementRef: '0x' + 'a'.repeat(64),
        amountUsdc: 0.005,
      } as any,
    }))).toBe(true)
    const pending = result({
      success: true,
      costUsdc: 0.005,
      payment: { status: 'settlement_pending', settlementRef: 'gateway-ref-123', amountUsdc: 0.005 } as any,
    })
    expect(hasAcceptedX402Payment(pending)).toBe(true)
    expect(hasVerifiedX402Settlement(pending)).toBe(false)
  })

  it('rejects missing service data and explicit UNAVAILABLE results', () => {
    expect(isServiceDataAvailable(result())).toBe(false)
    expect(isServiceDataAvailable(result({ data: { status: 'UNAVAILABLE' } }))).toBe(false)
    expect(isServiceDataAvailable(result({ data: { status: 'OPPORTUNITY_DETECTED' } }))).toBe(true)
    expect(isServiceDataAvailable(result({ data: {} }))).toBe(false)
    expect(isX402ServiceResultAvailable({ status: 'UNAVAILABLE' })).toBe(false)
    expect(isX402ServiceResultAvailable({ status: 'LIVE' })).toBe(true)
  })

  it('only considers an x402 response successful when both settlement and data are valid', () => {
    const paid = result({
      success: true,
      costUsdc: 0.005,
      payment: { status: 'settled', settlementRef: '0x' + 'a'.repeat(64), amountUsdc: 0.005 } as any,
      data: { status: 'OPPORTUNITY_DETECTED' },
    })
    expect(isSuccessfulX402ServiceResult(paid)).toBe(true)
    expect(isSuccessfulX402ServiceResult({ ...paid, data: { status: 'UNAVAILABLE' } })).toBe(false)
    expect(isSuccessfulX402ServiceResult({ ...paid, payment: { status: 'authorized' } as any })).toBe(false)
    const acceptedPending = {
      ...paid,
      payment: { status: 'settlement_pending', settlementRef: 'circle-reference', amountUsdc: 0.005 } as any,
    }
    expect(isSuccessfulX402ServiceResult(acceptedPending)).toBe(true)
    expect(hasAcceptedX402Payment(acceptedPending)).toBe(true)
    expect(hasVerifiedX402Settlement(acceptedPending)).toBe(false)
  })
})

describe('generateLiveServiceData — Cross-Chain Gateway Flow Indexer', () => {
  it('answers from the real GatewayMinter logs read on Arc L1', async () => {
    state.client = makeClient({
      inflow: [
        { sourceDomain: 0, value: usdc(2_450) },
        { sourceDomain: 6, value: usdc(1_000) },
      ],
      outflow: [{ value: usdc(450) }],
    })

    const { data, actionablePayload } = await generateLiveServiceData(gatewayIndexerManifest, {
      timeWindow: '1h',
    })

    const minterCall = state.client.getLogs.mock.calls.find(
      (call: any[]) => String(call[0].address).toLowerCase() === MINTER
    )
    expect(minterCall).toBeTruthy()
    expect(minterCall![0].fromBlock).toBeLessThan(minterCall![0].toBlock)

    expect(data.status).toBe('LIVE')
    expect(data.grossInflowUsdc).toBe(3_450)
    expect(data.netUsdcInflowUsdc).toBe(3_000)
    expect(data.source).toContain('AttestationUsed')
    expect(data.topSourceChains).toEqual([
      { chain: 'Ethereum Sepolia', domain: 0, inflowUsdc: 2_450, sharePct: 71.01 },
      { chain: 'Base Sepolia', domain: 6, inflowUsdc: 1_000, sharePct: 28.99 },
    ])
    expect(actionablePayload).toBeUndefined()
    expect(data.report.riskRegister.map((e: any) => e.id)).toContain('GATEWAY_NET_INFLOW')

    const serialized = JSON.stringify(withoutTimestamp(data))
    expect(serialized).not.toMatch(/142500|4820500|STRONG_BULLISH|FEED_ACTIVE/)
  })

  it('reports UNAVAILABLE with no numbers when the on-chain read fails', async () => {
    state.client = makeClient({ inflowFails: true })

    const { data, actionablePayload } = await generateLiveServiceData(gatewayIndexerManifest, {
      timeWindow: '1h',
    })

    expect(data.status).toBe('UNAVAILABLE')
    expect(data.grossInflowUsdc).toBeNull()
    expect(data.grossOutflowUsdc).toBeNull()
    expect(data.netUsdcInflowUsdc).toBeNull()
    expect(data.transferCount).toBeNull()
    expect(data.whaleTransferCount).toBeNull()
    expect(data.topSourceChains).toBeNull()
    expect(data.flowDirection).toBeNull()
    expect(data.window).toBeNull()
    expect(data.error).toContain('arc rpc unavailable')
    expect(actionablePayload).toBeUndefined()
    expect(data.report.riskRegister.map((e: any) => e.id)).toContain('GATEWAY_FLOW_READ_FAILED')
    expect(JSON.stringify(withoutTimestamp(data))).not.toMatch(/142500|4820500|STRONG_BULLISH|FEED_ACTIVE/)
  })

  it('reads the window the caller paid for and falls back to 1h for an unknown window', async () => {
    const windows: Array<[any, string, number]> = [
      [{ timeWindow: '24h' }, '24h', 86_400],
      [{ timeWindow: '7d' }, '7d', 604_800],
      [{ timeWindow: 'nonsense' }, '1h', 3_600],
      [{}, '1h', 3_600],
    ]

    for (const [payload, expectedWindow, expectedSeconds] of windows) {
      invalidateGatewayFlowCache()
      state.client = makeClient({ inflow: [], outflow: [] })
      const { data } = await generateLiveServiceData(gatewayIndexerManifest, payload)
      expect(data.timeWindow).toBe(expectedWindow)
      expect(data.requestedWindowSeconds).toBe(expectedSeconds)
    }
  })
})

describe('generateLiveServiceData — arbitrage sentinel', () => {
  it('derives the spread from the real Curve A=100 StableSwap reserves and oracle prices only (#9)', async () => {
    state.prices = { USDC: 1, EURC: 1.1 }
    state.reserves = { reserveA: usdc(1_000_000), reserveB: usdc(900_000) }

    const { data, actionablePayload } = await generateLiveServiceData(arbitrageSentinelManifest, {
      pair: 'USDC/EURC',
      tradeSizeUsdc: 25_000,
    })

    // True Curve StableSwap (A=100) marginal rate at 1M USDC / 900k EURC is 1.000527 USDC/EURC (< 1.10 oracle)
    // Buying EURC in pool yields (1.10 - 1.000527) / 1.000527 = 9.942% spot spread
    expect(data.status).toBe('OPPORTUNITY_DETECTED')
    expect(data.scannedPools[0].poolRate).toBeCloseTo(1.000527, 6)
    expect(data.bestRoute.grossSpreadPct).toBeCloseTo(9.942, 2)
    expect(data.bestRoute.buyDex).toBe('Arcis StableSwap V4 Pool')
    expect(data.bestRoute.sellDex).toBe('External Market Oracle (Reference)')
    expect(data.bestRoute.buyPriceUsdc).toBe(1.0005)
    expect(data.bestRoute.sellPriceUsdc).toBe(1.1)
    expect(data.onChainReserves).toEqual({ pool: expect.any(String), reserveUSDC: 1_000_000, reserveEURC: 900_000 })
    expect(actionablePayload).toBeUndefined()
    expect(data.riskRegister.map((e: any) => e.id)).toContain('ARBITRAGE_OPPORTUNITY')

    expect(data.bestRoute).not.toHaveProperty('confidenceScore')
    expect(data.bestRoute).not.toHaveProperty('executionCalldataHex')
    expect(data).not.toHaveProperty('mempoolRisk')
    expect(data).not.toHaveProperty('secondaryOpportunities')
    expect(JSON.stringify(withoutTimestamp(data))).not.toMatch(/0\.994|LOW_MEV_THREAT|0x522faf9a/)
  })

  it('builds a live-quoted 1-click swap actionablePayload in the favorable direction and reports true post-slippage edge (#9, #13)', async () => {
    // True Curve A=100 marginal rate at 1M USDC / 900k EURC is 1.000527 USDC/EURC (< 1.10 oracle)
    // EURC trades at a discount on Arc StableSwap -> favorable leg is Buy EURC (USDC -> EURC).
    state.prices = { USDC: 1, EURC: 1.1 }
    state.reserves = { reserveA: usdc(1_000_000), reserveB: usdc(900_000) }
    vi.mocked(getSwapEstimate).mockResolvedValueOnce({
      estimatedOutput: '99.827365',
      stopLimit: '99.328228',
      rate: '0.998274',
      fees: [],
    } as any)

    const { data, actionablePayload } = await generateLiveServiceData(arbitrageSentinelManifest, {
      pair: 'USDC/EURC',
      tradeSizeUsdc: 100,
      minNetProfitPct: 0.35,
    })

    expect(data.status).toBe('OPPORTUNITY_DETECTED')
    const topPool = data.scannedPools[0]
    expect(topPool.executableSwap).toMatchObject({
      fromToken: 'USDC',
      toToken: 'EURC',
      amountIn: 100,
      expectedOutput: 99.827365,
      minReceived: '99.328228',
      quoteAvailable: true,
    })
    // 99.827365 EURC * $1.10 - $100 - $0.0024 gas = +9.81 USDC
    expect(topPool.executableSwap.quotedNetEdgeUsdc).toBeCloseTo(9.81, 2)
    expect(topPool.opportunityVerdict?.rating).toBe(5)
    expect(topPool.opportunityVerdict?.maxRating).toBe(5)
    expect(data.opportunityVerdict?.rating).toBe(topPool.opportunityVerdict?.rating)
    expect(actionablePayload?.type).toBe('swap')
    expect(actionablePayload?.details.fromToken).toBe('USDC')
    expect(actionablePayload?.details.toToken).toBe('EURC')
    expect(actionablePayload?.details.estimatedOut).toBe(99.827365)
    expect(actionablePayload?.details.minReceived).toBe('99.328228')
    // Single-snapshot quoting passes prefetched reserves into getSwapEstimate (#13)
    expect(vi.mocked(getSwapEstimate)).toHaveBeenCalledWith(
      expect.objectContaining({
        prefetchedReserves: { reserveA: usdc(1_000_000), reserveB: usdc(900_000) },
      })
    )
  })

  it('truthfully reports negative quoted edge when AMM slippage absorbs the spot spread', async () => {
    // WETH cheaper in pool (2,850 USDC/WETH vs 3,000 oracle) -> Buy WETH (USDC -> WETH),
    // but live AMM quote returns only 0.032 WETH ($96 at oracle) for 100 USDC -> negative edge.
    state.prices = { USDC: 1, WETH: 3000 }
    state.reserves = { reserveA: usdc(285_000), reserveB: 100n * 10n ** 18n }
    vi.mocked(getSwapEstimate).mockResolvedValueOnce({
      estimatedOutput: '0.032',
      stopLimit: '0.03184',
      rate: '0.00032',
      fees: [],
    } as any)

    const { data, actionablePayload } = await generateLiveServiceData(arbitrageSentinelManifest, {
      pair: 'USDC/WETH',
      tradeSizeUsdc: 100,
      minNetProfitPct: 0.35,
    })

    const topPool = data.scannedPools[0]
    expect(topPool.executableSwap.fromToken).toBe('USDC')
    expect(topPool.executableSwap.toToken).toBe('WETH')
    expect(topPool.executableSwap.amountIn).toBe(100)
    expect(topPool.executableSwap.quotedNetEdgeUsdc).toBeLessThan(0)
    expect(topPool.meetsThreshold).toBe(false)
    expect(data.status).toBe('SPREAD_BELOW_THRESHOLD')
    expect(data.opportunitiesCount).toBe(0)
    expect(data.riskRegister[0].id).toBe('SLIPPAGE_ABSORBS_SPREAD')
    expect(data.riskRegister[0].severity).toBe('MEDIUM')
    expect(topPool.opportunityVerdict?.rating).toBeLessThanOrEqual(2)
    expect(topPool.opportunityVerdict?.maxRating).toBe(5)
    expect(actionablePayload?.type).toBe('swap')
    expect(actionablePayload?.details.fromToken).toBe('USDC')
    expect(actionablePayload?.details.toToken).toBe('WETH')
  })

  it('ranks live-quoted pools by realized quotedNetEdgePct ahead of slippage-negative spot spreads (#1)', async () => {
    state.prices = { USDC: 1, EURC: 1.1, WETH: 3000, cirBTC: 90000 }
    // Give every pool the same reserves; USDC/WETH & others have huge spot divergence,
    // while USDC/EURC has 1% spot divergence. Mock live quotes so USDC/EURC yields +1.5%
    // realized edge and every other pool suffers negative AMM slippage.
    state.reserves = { reserveA: usdc(1_000_000), reserveB: usdc(900_000) }
    vi.mocked(getSwapEstimate).mockImplementation(async (params: any) => {
      if (
        (params.tokenIn === 'EURC' && params.tokenOut === 'USDC') ||
        (params.tokenIn === 'USDC' && params.tokenOut === 'EURC')
      ) {
        return { estimatedOutput: '101.5', stopLimit: '100.9925', rate: '1.1165', fees: [] } as any
      }
      return { estimatedOutput: '0.00001', stopLimit: '0.000009', rate: '0.0000001', fees: [] } as any
    })

    const { data } = await generateLiveServiceData(arbitrageSentinelManifest, {
      pair: 'ALL_POOLS',
      tradeSizeUsdc: 100,
      minNetProfitPct: 0.35,
    })

    expect(data.status).toBe('OPPORTUNITY_DETECTED')
    expect(data.opportunitiesCount).toBe(1)
    expect(data.bestPair).toBe('USDC/EURC')
    expect(data.scannedPools[0].pair).toBe('USDC/EURC')
    expect(data.scannedPools[0].meetsThreshold).toBe(true)
    expect(data.scannedPools[0].executableSwap.quotedNetEdgePct).toBeGreaterThan(0)
    expect(data.scannedPools[1].meetsThreshold).toBe(false)
  })

  it('keeps resolveSpreadOpportunityVerdict monotonic across negative, zero, below-hurdle, and unquoted edges (#2, #4)', () => {
    const basePool: ScannedPoolSpread = {
      pair: 'USDC/WETH',
      dexName: 'Arcis WETH Pool',
      poolAddress: '0x00000000000000000000000000000000000000d3',
      quoteUnit: 'USDC per WETH',
      poolRate: 2950,
      oracleRate: 3000,
      grossSpreadPct: 1.695,
      grossProfitUsdc: 1.7,
      estimatedGasCostUsdc: 0.0024,
      netProfitUsdc: 1.7,
      netProfitPct: 1.7,
      meetsThreshold: false,
      directionHint: 'WETH trades below external oracle on Arcis WETH Pool',
      reserves: { USDC: 29500, WETH: 10 },
      executableSwap: {
        fromToken: 'USDC',
        toToken: 'WETH',
        amountIn: 100,
        expectedOutput: 0.03,
        minReceived: '0.02985',
        slippageTolerancePct: 0.5,
        effectiveRate: 0.0003,
        quotedNetEdgeUsdc: -15,
        quotedNetEdgePct: -15,
        actionSummary: 'Buy WETH at 1.695% discount vs oracle',
        quoteAvailable: true,
      },
    }

    // Severe loss must report error tone & slippage reason even when spot meetsThreshold is false
    const severeUnmet = resolveSpreadOpportunityVerdict(basePool, 0.35)
    expect(severeUnmet.rating).toBe(1)
    expect(severeUnmet.tone).toBe('error')
    expect(severeUnmet.reason).toContain('AMM curve impact and LP fees exceed the spread')

    // Identical -0.1% loss gets identical rating & tone regardless of meetsThreshold
    const tinyLossA = resolveSpreadOpportunityVerdict(
      { ...basePool, meetsThreshold: true, executableSwap: { ...basePool.executableSwap!, quotedNetEdgeUsdc: -0.1, quotedNetEdgePct: -0.1 } },
      0.35
    )
    const tinyLossB = resolveSpreadOpportunityVerdict(
      { ...basePool, meetsThreshold: false, executableSwap: { ...basePool.executableSwap!, quotedNetEdgeUsdc: -0.1, quotedNetEdgePct: -0.1 } },
      0.35
    )
    expect(tinyLossA.rating).toBe(2)
    expect(tinyLossB.rating).toBe(2)
    expect(tinyLossA.tone).toBe('cancelled')
    expect(tinyLossB.tone).toBe('cancelled')

    // Break-even (0.00 USDC / 0%) is info 2.5★, not a slippage loss
    const breakEven = resolveSpreadOpportunityVerdict(
      { ...basePool, meetsThreshold: false, executableSwap: { ...basePool.executableSwap!, quotedNetEdgeUsdc: 0, quotedNetEdgePct: 0 } },
      0.35
    )
    expect(breakEven.rating).toBe(2.5)
    expect(breakEven.tone).toBe('info')
    expect(breakEven.reason).toContain('break-even')

    // Positive edge below high hurdle (2.0% < 3.0%) cannot receive 5.0★ or success tone
    const belowHighHurdle = resolveSpreadOpportunityVerdict(
      { ...basePool, grossSpreadPct: 2.1, meetsThreshold: false, executableSwap: { ...basePool.executableSwap!, quotedNetEdgeUsdc: 2.0, quotedNetEdgePct: 2.0 } },
      3.0
    )
    expect(belowHighHurdle.rating).toBeLessThanOrEqual(3.5)
    expect(belowHighHurdle.tone).toBe('info')

    // Unquoted spot spread caps at 3.5★ so it never outranks verified hurdle-passing quotes
    const unquoted = resolveSpreadOpportunityVerdict(
      { ...basePool, grossSpreadPct: 2.5, netProfitPct: 2.5, meetsThreshold: true, executableSwap: { ...basePool.executableSwap!, quoteAvailable: false, expectedOutput: null } },
      0.35
    )
    expect(unquoted.rating).toBe(3.5)
    expect(unquoted.tone).toBe('success')
  })

  it('aligns bestRoute venues, sub-1 precision, parity copy, and CSV quoted edge export (#5, #7, #8)', async () => {
    // StableSwap marginal rate (1.000527) > oracle (0.95) -> sell EURC in Arc pool, so buyDex = External Oracle, sellDex = Arcis pool
    state.prices = { USDC: 1, EURC: 0.95 }
    state.reserves = { reserveA: usdc(1_000_000), reserveB: usdc(900_000) }
    vi.mocked(getSwapEstimate).mockResolvedValueOnce({
      estimatedOutput: '105.18',
      stopLimit: '104.6541',
      rate: '0.99924',
      fees: [],
    } as any)

    const { data: sellRes, actionablePayload } = await generateLiveServiceData(arbitrageSentinelManifest, {
      pair: 'USDC/EURC',
      tradeSizeUsdc: 100,
      minNetProfitPct: 0.35,
    })
    expect(sellRes.bestRoute.buyDex).toBe('External Market Oracle (Reference)')
    expect(sellRes.bestRoute.sellDex).toBe('Arcis StableSwap V4 Pool')
    expect(sellRes.bestRoute.buyPrice).toBe(0.95)
    expect(sellRes.bestRoute.sellPrice).toBe(1.000527)
    expect(sellRes.scannedPools[0].executableSwap.fromToken).toBe('EURC')
    expect(sellRes.scannedPools[0].executableSwap.toToken).toBe('USDC')
    expect(actionablePayload?.details.quotedNetEdgeUsdc).toBeGreaterThan(0)

    const csv = buildReportCsv(arbitrageSentinelManifest.id, sellRes)
    expect(csv).toContain('Gross Spread / Quoted Net Edge')
    expect(csv).toContain('Rating:')
    expect(csv).not.toMatch(/\$[\d.,]+\s*USDC/i)

    // Sub-1 cross-pair (cirBTC/WETH): buyPrice and sellPrice preserve 6 decimals instead of collapsing at 4
    state.prices = { cirBTC: 78500, WETH: 2500 } // oracle = 0.031847 cirBTC/WETH
    state.reserves = { reserveA: 3182000n, reserveB: 1n * 10n ** 18n } // pool = 0.031820 cirBTC/WETH
    const { data: btcWeth } = await generateLiveServiceData(arbitrageSentinelManifest, {
      pair: 'cirBTC/WETH',
      tradeSizeUsdc: 100,
    })
    expect(btcWeth.bestRoute.buyPrice).toBe(0.03182)
    expect(btcWeth.bestRoute.sellPrice).toBe(0.031847)
    expect(btcWeth.bestRoute.buyPriceUsdc).toBe(0.03182)
    expect(btcWeth.bestRoute.sellPriceUsdc).toBe(0.031847)
    expect(btcWeth.bestRoute.buyDex).toBe('Arcis cirBTC/WETH Pool')

    // Parity (poolRate === oracleRate): never claims "Sell X at 0% premium"
    state.prices = { USDC: 1, EURC: 1.0 }
    state.reserves = { reserveA: usdc(1_000_000), reserveB: usdc(1_000_000) }
    const { data: parity } = await generateLiveServiceData(arbitrageSentinelManifest, {
      pair: 'USDC/EURC',
      tradeSizeUsdc: 100,
    })
    expect(parity.scannedPools[0].directionHint).toContain('at parity')
    expect(parity.scannedPools[0].executableSwap.actionSummary).toBe('At parity with external oracle (0% spread)')
  })

  it('prices non-USDC cross-pairs (EURC/WETH) using directional oracle denominator on sells (#11)', async () => {
    // EURC = $1.10, WETH = $3,300 -> oracleRate = 3300 / 1.10 = 3000 EURC per WETH
    // Pool has 330,000 EURC and 100 WETH -> poolRate = 3300 EURC per WETH (> oracle -> sell WETH in pool)
    // Sell $25,000 WETH (7.575758 WETH) -> 25,000 EURC = $27,500 -> exact +10.000% (+$2,500 gross)
    state.prices = { EURC: 1.1, WETH: 3300 }
    state.reserves = { reserveA: usdc(330_000), reserveB: 100n * 10n ** 18n }

    const { data } = await generateLiveServiceData(arbitrageSentinelManifest, {
      pair: 'EURC/WETH',
      tradeSizeUsdc: 25_000,
    })

    expect(data.status).toBe('OPPORTUNITY_DETECTED')
    expect(data.pair).toBe('EURC/WETH')
    expect(data.bestRoute.grossSpreadPct).toBeCloseTo(10, 3)
    expect(data.scannedPools[0].grossProfitUsdc).toBe(2500)
    expect(data.scannedPools).toHaveLength(1)
    expect(data.scannedPools[0].quoteUnit).toBe('EURC per WETH')
    expect(data.riskRegister.map((e: any) => e.id)).toContain('ARBITRAGE_OPPORTUNITY')
  })

  it('avoids double-rounding inflation, profit erasure, and zero-clamping on small trade sizes (#12)', async () => {
    // Case 1: tradeSize = $1, 0.600% spread (pool 3018 vs oracle 3000), gas = $0.0049, hurdle = 0.35%
    // Exact: gross = $0.006, net = $0.0011 (+0.110% < 0.35%) -> must NOT inflate to 1.000%
    state.prices = { USDC: 1, WETH: 3000 }
    state.reserves = { reserveA: usdc(301_800), reserveB: 100n * 10n ** 18n }
    state.client.getGasPrice = vi.fn(async () => 40_833_333_334n) // 0.0049 USDC @ 120k gas
    const case1 = (
      await generateLiveServiceData(arbitrageSentinelManifest, {
        pair: 'USDC/WETH',
        tradeSizeUsdc: 1,
        minNetProfitPct: 0.35,
      })
    ).data
    expect(case1.scannedPools[0].grossSpreadPct).toBeCloseTo(0.6, 3)
    expect(case1.scannedPools[0].netProfitPct).toBeCloseTo(0.11, 2)
    expect(case1.scannedPools[0].netProfitPct).toBeLessThan(case1.scannedPools[0].grossSpreadPct)
    expect(case1.scannedPools[0].meetsThreshold).toBe(false)
    expect(case1.status).toBe('SPREAD_BELOW_THRESHOLD')

    // Case 2: tradeSize = $1, 0.400% spread (pool 3012 vs oracle 3000), gas = $0.0024, hurdle = 0.15%
    // Exact: gross = $0.004, net = $0.0016 (+0.160% >= 0.15%) -> must NOT be erased to 0
    state.reserves = { reserveA: usdc(301_200), reserveB: 100n * 10n ** 18n }
    state.client.getGasPrice = vi.fn(async () => 20_000_000_000n) // 0.0024 USDC @ 120k gas
    const case2 = (
      await generateLiveServiceData(arbitrageSentinelManifest, {
        pair: 'USDC/WETH',
        tradeSizeUsdc: 1,
        minNetProfitPct: 0.15,
      })
    ).data
    expect(case2.scannedPools[0].grossProfitUsdc).toBeCloseTo(0.004, 4)
    expect(case2.scannedPools[0].netProfitUsdc).toBeCloseTo(0.0016, 4)
    expect(case2.scannedPools[0].netProfitPct).toBeCloseTo(0.16, 2)
    expect(case2.scannedPools[0].meetsThreshold).toBe(true)
    expect(case2.status).toBe('OPPORTUNITY_DETECTED')

    // Case 3: gas > gross ($0.005 > $0.001) with minNetProfitPct = 0 -> net is negative, never clamped to 0
    state.reserves = { reserveA: usdc(300_300), reserveB: 100n * 10n ** 18n } // 0.100% spread -> $0.001 gross
    state.client.getGasPrice = vi.fn(async () => 41_666_666_667n) // 0.005 USDC @ 120k gas
    const case3 = (
      await generateLiveServiceData(arbitrageSentinelManifest, {
        pair: 'USDC/WETH',
        tradeSizeUsdc: 1,
        minNetProfitPct: 0,
      })
    ).data
    expect(case3.scannedPools[0].netProfitUsdc).toBeLessThan(0)
    expect(case3.scannedPools[0].netProfitPct).toBeLessThan(0)
    expect(case3.scannedPools[0].meetsThreshold).toBe(false)
    expect(case3.status).toBe('SPREAD_BELOW_THRESHOLD')
  })

  it('rejects reserveA = 0, rejects non-positive tradeSizeUsdc, and preserves tiny expectedOutput (#13, #14)', async () => {
    state.prices = { USDC: 1, WETH: 3000, cirBTC: 90000 }

    // reserveA = 0n, reserveB > 0n must fail closed (never Infinity)
    state.reserves = { reserveA: 0n, reserveB: 100n * 10n ** 18n }
    const emptyA = (
      await generateLiveServiceData(arbitrageSentinelManifest, {
        pair: 'USDC/WETH',
        tradeSizeUsdc: 100,
      })
    ).data
    expect(emptyA.status).toBe('UNAVAILABLE')
    expect(emptyA.scannedPools).toHaveLength(0)

    // tradeSizeUsdc = 0 and -500 must fail closed instead of defaulting to 25,000 or accepting negatives
    state.reserves = { reserveA: usdc(300_000), reserveB: 100n * 10n ** 18n }
    const zeroSize = (
      await generateLiveServiceData(arbitrageSentinelManifest, {
        pair: 'USDC/WETH',
        tradeSizeUsdc: 0,
      })
    ).data
    expect(zeroSize.status).toBe('UNAVAILABLE')

    const negSize = (
      await generateLiveServiceData(arbitrageSentinelManifest, {
        pair: 'USDC/WETH',
        tradeSizeUsdc: -500,
      })
    ).data
    expect(negSize.status).toBe('UNAVAILABLE')

    // Tiny valid quote output (< 5e-7) must retain precision instead of rounding to 0 (#14)
    state.reserves = { reserveA: usdc(89_000), reserveB: 100_000_000n } // 89k USDC / 1 cirBTC
    vi.mocked(getSwapEstimate).mockResolvedValueOnce({
      estimatedOutput: '0.00000035',
      stopLimit: '0.00000034',
      rate: '0.0000112',
      fees: [],
    } as any)
    const tinyOut = (
      await generateLiveServiceData(arbitrageSentinelManifest, {
        pair: 'USDC/cirBTC',
        tradeSizeUsdc: 0.03,
      })
    ).data
    expect(tinyOut.scannedPools[0].executableSwap.quoteAvailable).toBe(true)
    expect(tinyOut.scannedPools[0].executableSwap.expectedOutput).toBe(3.5e-7)
  })

  it('scans all 6 Arc pools in parallel when pair is ALL_POOLS and ranks by net spread', async () => {
    state.prices = { USDC: 1, EURC: 1.1, WETH: 3000, cirBTC: 90000 }
    state.reserves = { reserveA: usdc(1_000_000), reserveB: usdc(900_000) }

    const { data } = await generateLiveServiceData(arbitrageSentinelManifest, {
      pair: 'ALL_POOLS',
      tradeSizeUsdc: 25_000,
      minNetProfitPct: 0.35,
    })

    expect(data.pair).toBe('ALL_POOLS')
    expect(data.poolsScannedCount).toBe(6)
    expect(data.poolsMeasuredCount).toBe(6)
    expect(data.scannedPools).toHaveLength(6)
    // Sorted descending by netProfitPct
    for (let i = 1; i < data.scannedPools.length; i++) {
      expect(data.scannedPools[i - 1].netProfitPct).toBeGreaterThanOrEqual(data.scannedPools[i].netProfitPct)
    }
    expect(data.bestRoute.pair).toBe(data.scannedPools[0].pair)
  })

  it('refuses an unknown pair that has no deployed Arc pool', async () => {
    state.prices = { EURC: 1.1, DAI: 1.0 }
    state.reserves = { reserveA: usdc(500_000), reserveB: usdc(500_000) }

    const { data } = await generateLiveServiceData(arbitrageSentinelManifest, {
      pair: 'EURC/DAI',
      tradeSizeUsdc: 25_000,
    })

    expect(data.status).toBe('UNAVAILABLE')
    expect(data.unavailable).toContain('active Arc L1 DEX pool for requested pair')
    expect(data.bestRoute).toBeUndefined()
    expect(data.riskRegister.map((e: any) => e.id)).toContain('ARBITRAGE_READ_UNAVAILABLE')
  })

  it('returns UNAVAILABLE with no spread when the reserves cannot be read', async () => {
    state.prices = { USDC: 1, EURC: 1.1 }
    state.reserves = null

    const { data, actionablePayload } = await generateLiveServiceData(arbitrageSentinelManifest, {
      pair: 'USDC/EURC',
      tradeSizeUsdc: 25_000,
    })

    expect(data.status).toBe('UNAVAILABLE')
    expect(data.unavailable).toContain('on-chain StableSwap pool reserves')
    expect(data.onChainReserves).toBeNull()
    expect(data.bestRoute).toBeUndefined()
    expect(actionablePayload).toBeUndefined()
    expect(data.riskRegister.map((e: any) => e.id)).toContain('ARBITRAGE_READ_UNAVAILABLE')
    expect(JSON.stringify(withoutTimestamp(data))).not.toMatch(/confidenceScore|netProfitUsdc|executionCalldataHex/)
  })

  it('returns UNAVAILABLE when the oracle has no quote for the pair', async () => {
    state.prices = {} // no external quotes at all
    state.reserves = { reserveA: usdc(1_000_000), reserveB: usdc(900_000) }

    const { data } = await generateLiveServiceData(arbitrageSentinelManifest, {
      pair: 'USDC/EURC',
      tradeSizeUsdc: 25_000,
    })

    expect(data.status).toBe('UNAVAILABLE')
    expect(data.unavailable).toContain('external oracle price for the pair')
    expect(data.liveOraclePrices).toEqual({ USDC: null, EURC: null })
    expect(JSON.stringify(withoutTimestamp(data))).not.toMatch(/1\.08|2500|78500/)
    // The clock must not be able to poison that scan: an epoch containing "2500" still passes.
    expect(
      JSON.stringify(withoutTimestamp({ ...data, timestamp: 1792250025000 }))
    ).not.toMatch(/1\.08|2500|78500/)
  })
})

describe('generateLiveServiceData — no invented estimates or risk figures', () => {
  it('refuses to quote a slippage route when the live swap quote fails', async () => {
    vi.mocked(getSwapEstimate).mockRejectedValue(new Error('no route'))

    const { data, actionablePayload } = await generateLiveServiceData(slippageOptimizerManifest, {
      amount: 50_000,
      fromToken: 'USDC',
      toToken: 'EURC',
    })

    expect(data.status).toBe('UNAVAILABLE')
    expect(data.expectedOutput).toBeUndefined()
    expect(data).not.toHaveProperty('savedVsSinglePoolUsdc')
    expect(data).not.toHaveProperty('splitExecutionDistribution')
    expect(data).not.toHaveProperty('settlementTimeEstimateMs')
    expect(actionablePayload).toBeUndefined()
    expect(data.riskRegister?.[0]?.id).toBe('SLIPPAGE_QUOTE_UNAVAILABLE')
    expect(JSON.stringify(withoutTimestamp(data))).not.toMatch(/0\.924|0\.042|243_000|0\.0065/)
  })

  it('reports the depth of the pool it quoted, not the StableSwap pool for every pair', async () => {
    state.prices = { USDC: 1, EURC: 1.1 }
    state.reserves = { reserveA: usdc(1_000_000), reserveB: usdc(900_000) }
    vi.mocked(getSwapEstimate).mockResolvedValue({
      estimatedOutput: '909090.909091',
      rate: '0.909091',
      stopLimit: '900000',
      fees: [],
    } as any)

    const { data } = await generateLiveServiceData(slippageOptimizerManifest, {
      fromToken: 'USDC',
      toToken: 'EURC',
      amount: 50_000,
    })

    expect(data.status).toBe('ROUTE_OPTIMIZED')
    expect(data.flashReserveDepthUsdc).toBe(1_000_000)
    expect(data.depthPool).toBe('0x00000000000000000000000000000000000000d1')
  })

  it('reports no depth when the quoted pair has no resolvable pool', async () => {
    state.prices = { USDC: 1, WETH: 3000 }
    state.reserves = { reserveA: usdc(1_000_000), reserveB: usdc(900_000) }
    vi.mocked(getSwapEstimate).mockResolvedValue({
      estimatedOutput: '16.666667',
      rate: '0.000333',
      stopLimit: '16.5',
      fees: [],
    } as any)

    const { data } = await generateLiveServiceData(slippageOptimizerManifest, {
      fromToken: 'USDC',
      toToken: 'WETH',
      amount: 50_000,
    })

    expect(data.status).toBe('ROUTE_OPTIMIZED')
    expect(data.flashReserveDepthUsdc).toBeNull()
    expect(data.depthPool).toBeNull()
  })

  it('measures reserve/sandwich exposure and recommends batch splitting when trade exceeds 5% of pool reserve', async () => {
    state.prices = { USDC: 1, EURC: 1.1 }
    // Pool holds 1,000,000 USDC; trade is 100,000 USDC = 10% of reserve (> 5% threshold -> 4 batches)
    state.reserves = { reserveA: usdc(1_000_000), reserveB: usdc(900_000) }
    vi.mocked(getSwapEstimate).mockResolvedValue({
      estimatedOutput: '90000',
      rate: '0.9',
      stopLimit: '89500',
      fees: [],
    } as any)

    const { data, actionablePayload } = await generateLiveServiceData(slippageOptimizerManifest, {
      fromToken: 'USDC',
      toToken: 'EURC',
      amount: 100_000,
      slippageTolerancePct: 0.4,
    })

    expect(data.status).toBe('ROUTE_OPTIMIZED')
    expect(data.tradeReserveExposurePct).toBe(10)
    expect(data.sandwichRiskLevel).toBe('HIGH')
    expect(data.executionSizing.recommendedBatchCount).toBe(4)
    expect(data.executionSizing.perBatchInputAmount).toBe(25_000)
    expect(data.executionSizing.suggestedMaxSlippagePct).toBe(0.4)
    expect(data.executionSizing.advisoryOnly).toBe(true)
    expect(data.riskRegister.map((e: any) => e.id)).toContain('HIGH_RESERVE_SANDWICH_EXPOSURE')
    expect(actionablePayload?.type).toBe('swap')
    expect(actionablePayload?.details.amountIn).toBe(25_000)
    expect(actionablePayload?.details.totalAmountIn).toBe(100_000)
  })

  it('compares direct vs 2-hop routes and selects the route with higher real output', async () => {
    const { resolveArcNativeRoute } = await import('../swapService')
    vi.mocked(resolveArcNativeRoute).mockImplementation((a: string, b: string) => {
      const key = [a.toUpperCase(), b.toUpperCase()].sort().join('/')
      const pools: Record<string, string> = {
        'EURC/WETH': '0x00000000000000000000000000000000000000e1',
        'EURC/USDC': '0x00000000000000000000000000000000000000d1',
        'USDC/WETH': '0x00000000000000000000000000000000000000f1',
      }
      return pools[key] ? ({ poolAddress: pools[key] } as any) : null
    })
    state.prices = { USDC: 1, EURC: 1.1, WETH: 3000 }
    state.reserves = { reserveA: usdc(1_000_000), reserveB: 500n * 10n ** 18n }

    vi.mocked(getSwapEstimate).mockImplementation(async (params: any) => {
      const pair = `${params.tokenIn.toUpperCase()}->${params.tokenOut.toUpperCase()}`
      if (pair === 'EURC->WETH') return { estimatedOutput: '10.0', rate: '0.000333', stopLimit: '9.9', fees: [] } as any
      if (pair === 'EURC->USDC') return { estimatedOutput: '33000', rate: '1.1', stopLimit: '32800', fees: [] } as any
      if (pair === 'USDC->WETH') return { estimatedOutput: '11.0', rate: '0.000333', stopLimit: '10.9', fees: [] } as any
      throw new Error('no route')
    })

    const { data } = await generateLiveServiceData(slippageOptimizerManifest, {
      fromToken: 'EURC',
      toToken: 'WETH',
      amount: 30_000,
    })

    expect(data.status).toBe('ROUTE_OPTIMIZED')
    expect(data.recommendedHops).toBe(2)
    expect(data.recommendedPath).toBe('EURC → USDC → WETH')
    expect(data.twoHopOutputGainPct).toBeCloseTo(10, 2)
    expect(data.routeComparison).toHaveLength(2)
    expect(data.routeComparison[0].recommended).toBe(true)
    expect(data.riskRegister.map((e: any) => e.id)).toContain('TWO_HOP_ROUTE_ADVANTAGE')
  })

  it('refuses identical source and destination tokens', async () => {
    const { data, actionablePayload } = await generateLiveServiceData(slippageOptimizerManifest, {
      fromToken: 'USDC',
      toToken: 'USDC',
      amount: 1000,
    })

    expect(data.status).toBe('UNAVAILABLE')
    expect(actionablePayload).toBeUndefined()
    expect(data.riskRegister[0].id).toBe('INVALID_TRADE_PARAMS')
  })

  it('does not flag HIGH_SLIPPAGE_RISK when pool pricing is more favorable than oracle benchmark', async () => {
    state.prices = { USDC: 1, EURC: 1.0 }
    state.reserves = { reserveA: usdc(500_000), reserveB: usdc(500_000) }
    // Effective rate 1.02 EURC/USDC beats 1.00 oracle benchmark by 2% (favorable)
    vi.mocked(getSwapEstimate).mockResolvedValue({
      estimatedOutput: '510',
      rate: '1.02',
      stopLimit: '507',
      fees: [],
    } as any)

    const { data } = await generateLiveServiceData(slippageOptimizerManifest, {
      fromToken: 'USDC',
      toToken: 'EURC',
      amount: 500,
    })

    expect(data.status).toBe('ROUTE_OPTIMIZED')
    expect(data.signedPriceImpactPct).toBeLessThan(0)
    expect(data.overallPriceImpactPct).toBe(0)
    expect(data.riskRegister.map((e: any) => e.id)).toContain('OPTIMAL_SLIPPAGE_ROUTE')
    expect(data.riskRegister.map((e: any) => e.id)).not.toContain('HIGH_SLIPPAGE_RISK')
  })

  it('prefers direct route when 2-hop gross gain does not cover extra Arc gas cost', async () => {
    const { resolveArcNativeRoute } = await import('../swapService')
    vi.mocked(resolveArcNativeRoute).mockImplementation((a: string, b: string) => {
      const key = [a.toUpperCase(), b.toUpperCase()].sort().join('/')
      const pools: Record<string, string> = {
        'EURC/WETH': '0x00000000000000000000000000000000000000e1',
        'EURC/USDC': '0x00000000000000000000000000000000000000d1',
        'USDC/WETH': '0x00000000000000000000000000000000000000f1',
      }
      return pools[key] ? ({ poolAddress: pools[key] } as any) : null
    })
    state.prices = { USDC: 1, EURC: 1.0, WETH: 3000 }
    state.reserves = { reserveA: usdc(100_000), reserveB: 50n * 10n ** 18n }

    // 10 EURC -> WETH: 2-hop yields only $0.0003 more gross than direct, but 2nd hop costs $0.0024 gas
    vi.mocked(getSwapEstimate).mockImplementation(async (params: any) => {
      const pair = `${params.tokenIn.toUpperCase()}->${params.tokenOut.toUpperCase()}`
      if (pair === 'EURC->WETH') return { estimatedOutput: '0.003333', rate: '0.0003333', stopLimit: '0.0033', fees: [] } as any
      if (pair === 'EURC->USDC') return { estimatedOutput: '10.0', rate: '1.0', stopLimit: '9.9', fees: [] } as any
      if (pair === 'USDC->WETH') return { estimatedOutput: '0.0033331', rate: '0.00033331', stopLimit: '0.0033', fees: [] } as any
      throw new Error('no route')
    })

    const { data } = await generateLiveServiceData(slippageOptimizerManifest, {
      fromToken: 'EURC',
      toToken: 'WETH',
      amount: 10,
    })

    expect(data.status).toBe('ROUTE_OPTIMIZED')
    expect(data.recommendedHops).toBe(1)
    expect(data.recommendedPath).toBe('EURC → WETH')
  })

  it('measures 2-hop bottleneck pool reserve exposure and targets Step 1 in actionablePayload', async () => {
    const { resolveArcNativeRoute } = await import('../swapService')
    const { resilientReadContract } = await import('../rpc')
    const POOL_EURC_WETH = '0x00000000000000000000000000000000000000e1'
    const POOL_EURC_USDC = '0x00000000000000000000000000000000000000d1'
    const POOL_USDC_WETH = '0x00000000000000000000000000000000000000f1'

    vi.mocked(resolveArcNativeRoute).mockImplementation((a: string, b: string) => {
      const key = [a.toUpperCase(), b.toUpperCase()].sort().join('/')
      const pools: Record<string, string> = {
        'EURC/WETH': POOL_EURC_WETH,
        'EURC/USDC': POOL_EURC_USDC,
        'USDC/WETH': POOL_USDC_WETH,
      }
      return pools[key] ? ({ poolAddress: pools[key] } as any) : null
    })
    state.prices = { USDC: 1, EURC: 1.0, WETH: 3000 }

    // Direct EURC/WETH & leg 1 EURC/USDC are deep (1,000,000), but leg 2 USDC/WETH has only 50,000 USDC -> 20% exposure!
    const origImpl = vi.mocked(resilientReadContract).getMockImplementation()
    try {
      vi.mocked(resilientReadContract).mockImplementation(async (_client: any, params: any) => {
        const addr = String(params.address).toLowerCase()
        if (addr === POOL_USDC_WETH) {
          if (params.functionName === 'reserveA') return usdc(50_000)
          if (params.functionName === 'reserveB') return 20n * 10n ** 18n
        }
        if (addr === POOL_EURC_USDC || addr === POOL_EURC_WETH) {
          if (params.functionName === 'reserveA') return usdc(1_000_000)
          if (params.functionName === 'reserveB') return usdc(1_000_000)
        }
        return origImpl ? origImpl(_client, params) : 0n
      })

      vi.mocked(getSwapEstimate).mockImplementation(async (params: any) => {
        const pair = `${params.tokenIn.toUpperCase()}->${params.tokenOut.toUpperCase()}`
        if (pair === 'EURC->WETH') return { estimatedOutput: '3.0', rate: '0.0003', stopLimit: '2.9', fees: [] } as any
        if (pair === 'EURC->USDC') return { estimatedOutput: '10000', rate: '1.0', stopLimit: '9900', fees: [] } as any
        if (pair === 'USDC->WETH') return { estimatedOutput: '3.3', rate: '0.00033', stopLimit: '3.2', fees: [] } as any
        throw new Error('no route')
      })

      const { data, actionablePayload } = await generateLiveServiceData(slippageOptimizerManifest, {
        fromToken: 'EURC',
        toToken: 'WETH',
        amount: 10_000,
      })

      expect(data.status).toBe('ROUTE_OPTIMIZED')
      expect(data.recommendedHops).toBe(2)
      expect(data.tradeReserveExposurePct).toBe(20)
      expect(data.sandwichRiskLevel).toBe('HIGH')
      expect(data.bottleneckPool?.toLowerCase()).toBe(POOL_USDC_WETH)
      expect(data.executionSizing.recommendedBatchCount).toBe(8)
      expect(actionablePayload?.details.fromToken).toBe('EURC')
      expect(actionablePayload?.details.toToken).toBe('USDC')
      expect(actionablePayload?.details.step).toBe(1)
      expect(actionablePayload?.details.amountIn).toBe(1250)
    } finally {
      if (origImpl) vi.mocked(resilientReadContract).mockImplementation(origImpl)
    }
  })

  it('escalates severe slippage to HIGH, formats expectedOutput with dot decimals, and warns honestly when batch cap is exceeded', async () => {
    const { resolveArcNativeRoute } = await import('../swapService')
    vi.mocked(resolveArcNativeRoute).mockReturnValue({
      poolAddress: '0x4fB42dBbA5AD26723106bd56cA647dEb4a75Cd90',
    } as any)
    state.prices = { USDC: 1, WETH: 1670 }
    state.reserves = { reserveA: usdc(293.235076), reserveB: 10n ** 17n }
    vi.mocked(getSwapEstimate).mockResolvedValue({
      estimatedOutput: '0.056813',
      rate: '0.000114',
      stopLimit: '0.0565',
      fees: [],
    } as any)

    const { data } = await generateLiveServiceData(slippageOptimizerManifest, {
      fromToken: 'USDC',
      toToken: 'WETH',
      amount: 500,
    })

    expect(data.expectedOutput).toBe('0.0568 WETH')
    expect(data.executionSizing.recommendedBatchCount).toBe(10)
    expect(data.executionSizing.note).toContain('exceeding current pool capacity')
    expect(data.executionSizing.note).not.toContain('~2.5%')
    const slippageFinding = data.riskRegister.find((e: any) => e.id === 'HIGH_SLIPPAGE_RISK')
    expect(slippageFinding?.severity).toBe('HIGH')
  })

  it('separates pure AMM curve impact from oracle pricing and flags large curve slippage even when pool beats oracle', async () => {
    const { resolveArcNativeRoute } = await import('../swapService')
    vi.mocked(resolveArcNativeRoute).mockReturnValue({
      poolAddress: '0x4fB42dBbA5AD26723106bd56cA647dEb4a75Cd90',
    } as any)
    // Pool has 1,000 USDC / 1 WETH (spot $1,000/WETH) while oracle is $2,000/WETH (favorable vs oracle),
    // but a 200 USDC order moves the constant-product curve by ~16.6% AMM price impact!
    state.prices = { USDC: 1, WETH: 2000 }
    state.reserves = { reserveA: usdc(1_000), reserveB: 10n ** 18n }
    vi.mocked(getSwapEstimate).mockImplementation(async (params: any) => {
      const amt = Number(params.amountIn)
      const afterFee = amt * 0.997
      const out = (1 * afterFee) / (1000 + afterFee)
      return {
        estimatedOutput: out.toFixed(6),
        rate: (out / amt).toFixed(6),
        stopLimit: (out * 0.995).toFixed(6),
        fees: [],
      } as any
    })

    const { data, actionablePayload } = await generateLiveServiceData(slippageOptimizerManifest, {
      fromToken: 'USDC',
      toToken: 'WETH',
      amount: 200,
      slippageTolerancePct: 5, // exceeds Arc DEX 2% max — must clamp cleanly
    })

    expect(data.status).toBe('ROUTE_OPTIMIZED')
    expect(data.signedPriceImpactPct).toBeLessThan(0) // favorable vs oracle
    expect(data.ammPriceImpactPct).toBeGreaterThan(15) // true AMM curve impact disclosed!
    expect(data.poolFeePct).toBe(0.3)
    expect(data.riskRegister.map((e: any) => e.id)).toContain('HIGH_SLIPPAGE_RISK')
    // Batch 1 (25 USDC of 8 batches) gets real non-linear AMM curve quote (> 0.166 / 8 = 0.02078)
    expect(data.executionSizing.recommendedBatchCount).toBe(8)
    expect(data.executionSizing.perBatchExpectedOutput).toBeGreaterThan(0.023)
    expect(data.executionSizing.perBatchAmmPriceImpactPct).toBeLessThan(data.ammPriceImpactPct)
    expect(data.executionSizing.suggestedMaxSlippagePct).toBe(2)
    expect(data.executionSizing.slippageClampedFromPct).toBe(5)
    expect(data.executionSizing.note).toContain('spacing batches over time')
    expect(data.executionSizing.note).toContain('same cumulative AMM curve output')
    expect(actionablePayload?.details.estimatedOut).toBe(data.executionSizing.perBatchExpectedOutput)
  })

  it('attaches Step 2 handoff metadata in actionablePayload.details.nextStep for 2-hop routes', async () => {
    const { resolveArcNativeRoute } = await import('../swapService')
    const POOL_EURC_WETH = '0x00000000000000000000000000000000000000e1'
    const POOL_EURC_USDC = '0x00000000000000000000000000000000000000d1'
    const POOL_USDC_WETH = '0x00000000000000000000000000000000000000f1'

    vi.mocked(resolveArcNativeRoute).mockImplementation((a: string, b: string) => {
      const key = [a.toUpperCase(), b.toUpperCase()].sort().join('/')
      const pools: Record<string, string> = {
        'EURC/WETH': POOL_EURC_WETH,
        'EURC/USDC': POOL_EURC_USDC,
        'USDC/WETH': POOL_USDC_WETH,
      }
      return pools[key] ? ({ poolAddress: pools[key] } as any) : null
    })
    state.prices = { USDC: 1, EURC: 1.1, WETH: 3000 }
    state.reserves = { reserveA: usdc(1_000_000), reserveB: 500n * 10n ** 18n }

    vi.mocked(getSwapEstimate).mockImplementation(async (params: any) => {
      const pair = `${params.tokenIn.toUpperCase()}->${params.tokenOut.toUpperCase()}`
      if (pair === 'EURC->WETH') return { estimatedOutput: '10.0', rate: '0.000333', stopLimit: '9.9', fees: [] } as any
      if (pair === 'EURC->USDC') return { estimatedOutput: '33000', rate: '1.1', stopLimit: '32800', fees: [] } as any
      if (pair === 'USDC->WETH') return { estimatedOutput: '11.0', rate: '0.000333', stopLimit: '10.9', fees: [] } as any
      throw new Error('no route')
    })

    const { data, actionablePayload } = await generateLiveServiceData(slippageOptimizerManifest, {
      fromToken: 'EURC',
      toToken: 'WETH',
      amount: 30_000,
    })

    expect(data.recommendedHops).toBe(2)
    expect(actionablePayload?.details.step).toBe(1)
    expect(actionablePayload?.details.nextStep).toMatchObject({
      step: 2,
      totalSteps: 2,
      fromToken: 'USDC',
      toToken: 'WETH',
      poolAddress: POOL_USDC_WETH,
      fullPath: 'EURC → USDC → WETH',
    })
  })
})

describe('generateLiveServiceData — gateway fee & route scout', () => {
  it('prices both rails from their real sources and recommends the cheaper one', async () => {
    state.cctpQuote = { finalityThreshold: 2000, minimumFeeBps: 1, forwardFeeSubunits: 50_000n }

    const { data, actionablePayload } = await generateLiveServiceData(gatewayRouteScoutManifest, {
      amountUsdc: 100,
      destinationChain: 'Base_Sepolia',
      urgency: 'standard',
    })

    expect(data.status).toBe('QUOTE_READY')
    expect(data.destinationDomain).toBe(6)
    expect(data.gateway.feeUsdc).toBe(0.005) // 0.005% of 100 USDC
    expect(data.cctp.feeUsdc).toBe(0.06) // 1 bps protocol + 0.05 forwarding
    expect(data.cctp.sourceGasUsdc).toBe(0.0024) // 120k gas at the 20 Gwei floor
    expect(data.recommendedRail).toBe('gateway')
    expect(data.savingsUsdc).toBe(0.0574)
    expect(data.estimatedArrivalMs).toBeNull()
    expect(actionablePayload).toBeUndefined()
    expect(data.riskRegister.map((e: any) => e.id)).toContain('ROUTE_RECOMMENDATION')
  })

  it('keeps the CCTP side null when Circle does not quote the route', async () => {
    state.cctpQuote = null

    const { data, actionablePayload } = await generateLiveServiceData(gatewayRouteScoutManifest, {
      amountUsdc: 500,
      destinationChain: 'Ethereum_Sepolia',
      urgency: 'fast',
    })

    expect(data.status).toBe('PARTIAL')
    expect(data.cctp.available).toBe(false)
    expect(data.cctp.feeUsdc).toBeNull()
    expect(data.cctp.totalCostUsdc).toBeNull()
    expect(data.gateway.feeUsdc).toBe(0.025)
    expect(data.recommendedRail).toBe('gateway')
    expect(data.savingsUsdc).toBeNull()
    expect(data.unavailable).toContain('CCTP protocol and forwarding fee')
    expect(actionablePayload).toBeUndefined()
    expect(data.riskRegister.map((e: any) => e.id)).toContain('ROUTE_RECOMMENDATION')
  })

  it('refuses to quote an unknown destination chain instead of guessing a route', async () => {
    const { data } = await generateLiveServiceData(gatewayRouteScoutManifest, {
      amountUsdc: 100,
      destinationChain: 'Not_A_Chain',
      urgency: 'standard',
    })

    expect(data.status).toBe('UNAVAILABLE')
    expect(data.destinationDomain).toBeNull()
    expect(data.recommendedRail).toBeNull()
    expect(data.gateway.feeUsdc).toBeNull()
    expect(data.cctp.feeUsdc).toBeNull()
    expect(data.reason).toContain('not a Circle Gateway destination')
  })

  it('quotes EURC over CCTP v2 on supported routes and refuses unsupported EURC destinations', async () => {
    state.cctpQuote = { finalityThreshold: 2000, minimumFeeBps: 1, forwardFeeSubunits: 40_000n }

    const supported = await generateLiveServiceData(gatewayRouteScoutManifest, {
      token: 'EURC',
      amountUsdc: 200,
      destinationChain: 'Base_Sepolia',
      urgency: 'standard',
    })
    expect(supported.data.status).toBe('QUOTE_READY')
    expect(supported.data.token).toBe('EURC')
    expect(supported.data.recommendedRail).toBe('cctp')
    expect(supported.data.gateway.available).toBe(false)
    expect(supported.data.cctp.available).toBe(true)
    expect(supported.data.cctp.mechanism).toBe('cctp-v2')
    expect(supported.data.cctp.feeUsdc).toBe(0.06) // 0.02 protocol + 0.04 forward

    // Polygon Amoy does not support EURC in bridgeRouteMatrix
    const unsupported = await generateLiveServiceData(gatewayRouteScoutManifest, {
      token: 'EURC',
      amountUsdc: 200,
      destinationChain: 'Polygon_Amoy_Testnet',
      urgency: 'standard',
    })
    expect(unsupported.data.status).toBe('UNAVAILABLE')
    expect(unsupported.data.recommendedRail).toBeNull()
    expect(unsupported.data.supportedDestinations).toEqual(
      expect.arrayContaining(['Ethereum_Sepolia', 'Base_Sepolia', 'Avalanche_Fuji'])
    )
    expect(unsupported.data.reason).toContain('EURC cannot be bridged')
  })

  it('quotes wETH and cirBTC via CCTP-X relayer fee with zero token haircut on Ethereum Sepolia', async () => {
    state.cctpxQuote = { feeAmount: '0.18', nativeSymbol: 'USDC', speed: 'FAST' }

    const weth = await generateLiveServiceData(gatewayRouteScoutManifest, {
      token: 'wETH',
      amountUsdc: 0.5,
      destinationChain: 'Ethereum_Sepolia',
      urgency: 'fast',
    })
    expect(weth.data.status).toBe('QUOTE_READY')
    expect(weth.data.token).toBe('wETH')
    expect(weth.data.recommendedRail).toBe('cctpx')
    expect(weth.data.gateway.available).toBe(false)
    expect(weth.data.cctp.available).toBe(true)
    expect(weth.data.cctp.mechanism).toBe('cctpx')
    expect(weth.data.cctp.feeUsdc).toBe(0.18)
    expect(weth.data.cctp.recipientReceivesFullAmount).toBe(true)

    // Base Sepolia is unsupported for cirBTC -> returns UNAVAILABLE with Ethereum_Sepolia hint
    const badBtc = await generateLiveServiceData(gatewayRouteScoutManifest, {
      token: 'cirBTC',
      amountUsdc: 0.05,
      destinationChain: 'Base_Sepolia',
      urgency: 'standard',
    })
    expect(badBtc.data.status).toBe('UNAVAILABLE')
    expect(badBtc.data.supportedDestinations).toEqual(['Ethereum_Sepolia'])
    expect(badBtc.data.reason).toContain('Ethereum Sepolia')
  })
})

describe('generateLiveServiceData — yield & pool opportunity finder', () => {
  it('derives vault TVL/share price and scans all 6 Arc AMM pools live on-chain', async () => {
    state.prices = { USDC: 1, EURC: 1.1, WETH: 3000, cirBTC: 90000 }
    state.reserves = { reserveA: usdc(100_000), reserveB: usdc(90_000) }
    state.vaultAssets = 1_234_567_890n // 1,234.567890 USDC
    state.vaultSupply = 1_000_000_000_000n // 1,000 shares at 9 decimals

    const { data, actionablePayload } = await generateLiveServiceData(vaultAnalyticsManifest, {
      riskPreference: 'all',
    })

    expect(data.status).toBe('VAULT_READ')
    expect(data.riskPreference).toBe('all')
    expect(data.tvlUsdc).toBe(1234.56789)
    expect(data.sharePriceUsdc).toBe(1.234568)
    expect(data.totalSupplyShares).toBe('1000')
    expect(data.shareDecimals).toBe(9)
    expect(data.poolsScannedCount).toBe(6)
    expect(data.poolsMeasuredCount).toBe(6)
    expect(data.opportunities).toHaveLength(7) // 1 Vault + 6 AMM pools
    expect(data.opportunities.some((o: any) => o.kind === 'vault')).toBe(true)
    expect(data.opportunities.filter((o: any) => o.kind === 'lp_pool')).toHaveLength(6)
    expect(actionablePayload).toBeUndefined()

    expect(data.report.kind).toBe('VAULT_ANALYTICS')
    expect(data.report.coverage.state).toBe('COMPLETE')
    expect(data.report.dataQuality.grade).toBe('A')
    const registerIds = data.report.riskRegister.map((entry: any) => entry.id)
    expect(registerIds).toContain('NO_HISTORICAL_SERIES')
    expect(registerIds).toContain('VAULT_ACTIVE_RESERVES')
  })

  it('filters opportunities by riskPreference and tags wallet-matched pools when walletAddress is provided', async () => {
    const wallet = '0x1111111111111111111111111111111111111111'
    state.prices = { USDC: 1, EURC: 1.1, WETH: 3000, cirBTC: 90000 }
    state.reserves = { reserveA: usdc(100_000), reserveB: usdc(90_000) }
    state.vaultAssets = 500_000_000n
    state.vaultSupply = 500_000_000_000n
    state.balances = {
      [ARC_TESTNET_TOKENS.USDC.toLowerCase()]: 250_000_000n, // holds 250 USDC
    }

    const stableOnly = await generateLiveServiceData(vaultAnalyticsManifest, {
      riskPreference: 'stable_only',
      walletAddress: wallet,
    })
    expect(stableOnly.data.opportunities).toHaveLength(2) // USDC Yield Vault + USDC/EURC StableSwap
    expect(stableOnly.data.opportunities.every((o: any) => o.walletEligible === true)).toBe(true)
    expect(stableOnly.data.opportunities.every((o: any) => o.matchedTokens.includes('USDC'))).toBe(true)
    expect(stableOnly.data.report.riskRegister.map((e: any) => e.id)).toContain('WALLET_OPPORTUNITIES_MATCHED')

    const volatileOnly = await generateLiveServiceData(vaultAnalyticsManifest, {
      riskPreference: 'volatile_only',
    })
    expect(volatileOnly.data.opportunities).toHaveLength(5)
    expect(volatileOnly.data.opportunities.every((o: any) => o.kind === 'lp_pool' && o.riskLevel !== 'Safe')).toBe(true)
  })

  it('does not compute a share price when the vault has no shares', async () => {
    state.vaultAssets = 0n
    state.vaultSupply = 0n

    const { data } = await generateLiveServiceData(vaultAnalyticsManifest, { riskPreference: 'all' })

    expect(data.status).toBe('VAULT_EMPTY')
    expect(data.sharePriceUsdc).toBeNull()
    expect(data.tvlUsdc).toBe(0)
  })

  it('reports UNAVAILABLE rather than a zero when totalAssets cannot be read', async () => {
    state.vaultAssets = null
    state.vaultSupply = 1_000_000_000_000n

    const { data } = await generateLiveServiceData(vaultAnalyticsManifest, { riskPreference: 'all' })

    expect(data.status).toBe('UNAVAILABLE')
    expect(data.totalAssetsUsdc).toBeNull()
    expect(data.sharePriceUsdc).toBeNull()
    expect(data.tvlUsdc).toBeNull()
    expect(data.unavailable).toContain('vault totalAssets()')
    expect(data.report.coverage.state).toBe('PARTIAL')
    expect(data.report.riskRegister.map((entry: any) => entry.id)).toContain('VAULT_READ_FAILED')
  })
})

describe('generateLiveServiceData — portfolio risk & exposure', () => {
  const USDC = ARC_TESTNET_TOKENS.USDC.toLowerCase()
  const EURC = ARC_TESTNET_TOKENS.EURC.toLowerCase()

  it('reports measured exposure, concentration and stablecoin share', async () => {
    state.prices = { USDC: 1, EURC: 1.1 }
    state.balances = { [USDC]: 500_000_000n, [EURC]: 100_000_000n }
    state.gatewayBalances = {
      token: 'USDC',
      balances: [{ domain: 6, depositor: '0x0000000000000000000000000000000000000001', balance: '250' }],
    }

    const { data } = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: true,
    })

    expect(data.status).toBe('PORTFOLIO_ANALYZED')
    expect(data.totalUsd).toBe(860) // 500 + 110 + 250 Gateway
    expect(data.gatewayBalanceUsdc).toBe(250)
    expect(data.concentrationPct).toBe(87.209302)
    expect(data.stablecoinSharePct).toBe(100)
    expect(data.chainExposure).toHaveLength(2)
    expect(data.riskFlags).toContain('HIGH_CONCENTRATION')

    // Institutional envelope: the same measurement is graded, not just flagged.
    expect(data.report.kind).toBe('PORTFOLIO_EXPOSURE')
    expect(data.report.coverage.state).toBe('COMPLETE')
    expect(data.report.dataQuality.grade).toBe('A')
    const concentration = data.report.riskRegister.find(
      (entry: any) => entry.id === 'HIGH_CONCENTRATION'
    )
    expect(concentration.severity).toBe('HIGH') // 87.2% is above the 75% HIGH band
    expect(concentration.evidence.concentrationPct).toBe(87.209302)
    expect(concentration.threshold).toContain('50%')
  })

  it('withholds the total when a balance read fails instead of treating it as zero', async () => {
    state.balanceFails = true

    const { data } = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: true,
    })

    expect(data.status).toBe('UNAVAILABLE')
    expect(data.totalUsd).toBeNull()
    expect(data.concentrationPct).toBeNull()
    expect(data.holdings.every((holding: any) => holding.balance === null)).toBe(true)
    expect(data.unavailable).toContain('USDC wallet balance')
    expect(data.reason).toContain('no holding could be read')

    // A total withheld for unread balances is graded as unreadable, not as an empty portfolio.
    expect(data.report.coverage.state).toBe('INSUFFICIENT')
    expect(data.report.dataQuality.grade).toBe('UNRATED')
    expect(data.report.riskRegister.map((entry: any) => entry.id)).toContain('BALANCE_READ_FAILED')
  })

  it('keeps the measured token side when the requested Gateway balance is unavailable', async () => {
    state.prices = { USDC: 1 }
    state.balances = { [USDC]: 500_000_000n }
    state.gatewayBalances = null

    const { data } = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: true,
    })

    expect(data.status).toBe('PARTIAL')
    expect(data.totalUsd).toBeNull()
    expect(data.gatewayBalanceUsdc).toBeNull()
    expect(data.holdings[0].balance).toBe(500)
    expect(data.riskFlags).toContain('GATEWAY_BALANCE_UNAVAILABLE')
  })

  it('measures multi-chain native holdings (ETH, POL, AVAX, SEI, S) and includes them in assets and chain exposure', async () => {
    state.prices = { USDC: 1, ETH: 2500, POL: 0.5 }
    state.balances = { [USDC]: 100_000_000n } // 100 USDC on Arc
    state.nativeBalances = {
      Ethereum_Sepolia: 1_000_000_000_000_000_000n, // 1 ETH = $2500
      Polygon_Amoy_Testnet: 200_000_000_000_000_000_000n, // 200 POL = $100
    }
    state.gatewayBalances = null

    const { data } = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: false,
    })

    expect(data.status).toBe('PORTFOLIO_ANALYZED')
    // Total USD: 100 (USDC) + 2500 (1 ETH) + 100 (200 POL) = 2700 USD
    expect(data.totalUsd).toBe(2700)
    expect(data.holdings.map((h: any) => h.symbol)).toEqual(
      expect.arrayContaining(['USDC', 'EURC', 'ETH', 'cirBTC', 'WETH', 'POL', 'AVAX', 'SEI', 'S'])
    )

    const ethHolding = data.holdings.find((h: any) => h.symbol === 'ETH')
    expect(ethHolding).toBeDefined()
    expect(ethHolding.balance).toBe(1)
    expect(ethHolding.valueUsd).toBe(2500)
    expect(ethHolding.stablecoin).toBe(false)

    const polHolding = data.holdings.find((h: any) => h.symbol === 'POL')
    expect(polHolding).toBeDefined()
    expect(polHolding.balance).toBe(200)
    expect(polHolding.valueUsd).toBe(100)

    const chains = data.chainExposure.map((c: any) => c.chain)
    expect(chains).toContain('Arc_Testnet')
    expect(chains).toContain('Ethereum_Sepolia')
    expect(chains).toContain('Polygon_Amoy_Testnet')
  })

  it('folds ERC-4626 Vault shares and active AMM LP positions + pending fees into total exposure', async () => {
    const wethPool = POOL_CONTRACTS.WETH_POOL.toLowerCase()
    state.prices = { USDC: 1, WETH: 3000 }
    // Wallet holds 100 USDC; Vault holds 200 USDC; WETH LP holds 50% of (600 USDC + 0.2 WETH = $1200) => $600 LP
    state.balances = {
      [USDC]: 100_000_000n,
      [wethPool]: 50n * 10n ** 18n,
    }
    state.totalLp = 100n * 10n ** 18n
    state.reserves = { reserveA: usdc(600), reserveB: 2n * 10n ** 17n } // 600 USDC + 0.2 WETH
    state.pendingFees = { [wethPool]: [2_500_000n, 0n] } // $2.50 USDC pending LP fees
    state.vaultShares = 200_000_000_000n
    state.vaultRedeem = 200_000_000n // $200 USDC in Vault
    state.vaultPending = 1_500_000n // $1.50 pending vault yield
    state.gatewayBalances = null

    const { data } = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: false,
    })

    expect(data.status).toBe('PORTFOLIO_ANALYZED')
    // 100 wallet + 200 vault + 600 LP = $900 total
    expect(data.totalUsd).toBe(900)
    expect(data.defiPositions.totalVaultUsd).toBe(200)
    expect(data.defiPositions.totalLpUsd).toBe(600)
    expect(data.defiPositions.totalPendingFeesUsd).toBe(2.5)
    expect(data.defiPositions.lpPools).toHaveLength(1)
    expect(data.allocationBreakdown).toEqual({
      walletTokensUsd: 100,
      gatewayUsdc: null,
      vaultUsd: 200,
      lpPoolsUsd: 600,
    })
    expect(data.riskFlags).toContain('LP_IMPERMANENT_LOSS_EXPOSURE')
    expect(data.riskFlags).toContain('UNCLAIMED_DEFI_REWARDS')

    // Reset vault state for subsequent tests
    state.vaultShares = 0n
    state.vaultRedeem = 0n
    state.vaultPending = 0n
  })

  it('returns UNAVAILABLE (voidable) when all core Arc token and DeFi reads fail even if external native gas returns 0n (#4)', async () => {
    state.prices = { USDC: 1, ETH: 2500, S: 0.65 }
    state.arcBalanceFails = true
    state.nativeBalances = { Sonic_Testnet: 0n }
    state.gatewayBalances = null

    const { data } = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: false,
    })

    expect(data.status).toBe('UNAVAILABLE')
    expect(isX402ServiceResultAvailable(data)).toBe(false)
    expect(data.totalUsd).toBeNull()
    expect(data.reason).toContain('all Arc Testnet token and DeFi reads failed')
  })

  it('does not emit NO_BALANCES alongside UNCLAIMED_DEFI_REWARDS when LP shares are 0 but swap fees remain harvestable (#4)', async () => {
    const wethPool = POOL_CONTRACTS.WETH_POOL.toLowerCase()
    state.prices = { USDC: 1, WETH: 3000 }
    state.balances = {}
    state.vaultShares = 0n
    state.pendingFees = { [wethPool]: [50_000_000n, 0n] } // $50 USDC unharvested fees, 0 LP shares
    state.gatewayBalances = null

    const { data } = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: false,
    })

    expect(data.status).toBe('PORTFOLIO_ANALYZED')
    expect(data.totalUsd).toBe(0)
    expect(data.riskFlags).toContain('UNCLAIMED_DEFI_REWARDS')
    expect(data.riskFlags).not.toContain('NO_BALANCES')
  })

  it('filters zero-balance Gateway domains and isolates Arc_Testnet chain exposure from external native RPC failures (#9)', async () => {
    state.prices = { USDC: 1, ETH: 2500, POL: 0.5 }
    state.balances = { [USDC]: 500_000_000n } // $500 on Arc
    state.failingNativeChains = new Set(['Polygon_Amoy_Testnet'])
    state.gatewayBalances = {
      token: 'USDC',
      balances: [
        { domain: 6, depositor: '0x0000000000000000000000000000000000000001', balance: '250' }, // Base_Sepolia
        { domain: 0, depositor: '0x0000000000000000000000000000000000000001', balance: '0' },   // Ethereum_Sepolia (0 -> excluded)
        { domain: 3, depositor: '0x0000000000000000000000000000000000000001', balance: '0' },   // Arbitrum_Sepolia (0 -> excluded)
      ],
    }

    const { data } = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: true,
    })

    expect(data.status).toBe('PARTIAL')
    // Zero-balance Gateway domains are filtered out of chainExposure
    const chains = data.chainExposure.map((c: any) => c.chain)
    expect(chains).toEqual(['Arc_Testnet', 'Base_Sepolia'])
    // Arc_Testnet remains measured ($500) despite Polygon_Amoy_Testnet RPC outage
    const arcRow = data.chainExposure.find((c: any) => c.chain === 'Arc_Testnet')
    expect(arcRow?.valueUsd).toBe(500)
  })

  it('exports unified holdings, allocation breakdown, vault position, and chain exposure cleanly in CSV (#6, #7)', async () => {
    const wethPool = POOL_CONTRACTS.WETH_POOL.toLowerCase()
    state.prices = { USDC: 1, WETH: 3000 }
    state.balances = { [USDC]: 100_000_000n, [wethPool]: 50n * 10n ** 18n }
    state.totalLp = 100n * 10n ** 18n
    state.reserves = { reserveA: 4_000n, reserveB: 0n } // $0.002 USDC LP -> tests < $0.01 finding formatting (#7)
    state.vaultShares = 200_000_000_000n
    state.vaultRedeem = 200_000_000n
    state.vaultPending = 1_500_000n
    state.gatewayBalances = null

    const { data } = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: false,
    })

    const ilFinding = data.report.riskRegister.find((r: any) => r.id === 'LP_IMPERMANENT_LOSS_EXPOSURE')
    expect(ilFinding?.finding).toContain('$0.0020')

    const csv = buildReportCsv(portfolioRiskManifest.id, data)
    expect(csv).toContain('Allocation Breakdown,Wallet Tokens,walletTokensUsd,$100')
    expect(csv).toContain('Allocation Breakdown,Yield Vault (ERC-4626),vaultUsd,$200')
    expect(csv).toContain('Unified Asset Holding,USDC')
    expect(csv).not.toContain('Wallet Holding,USDC')
    expect(csv).toContain('Vault Position,USDC Yield Vault (ERC-4626)')
    expect(csv).toContain('Chain Exposure,Arc_Testnet')

    state.vaultShares = 0n
    state.vaultRedeem = 0n
    state.vaultPending = 0n
  })

  it('prices Gateway USDC at live USDC price so concentration and stablecoin share stay exact at 100% for USDC != $1.00 (#10)', async () => {
    // Case A: live USDC tick > $1.00 ($1.0005) — previously produced 100.05% concentration!
    state.prices = { USDC: 1.0005 }
    state.balances = {}
    state.gatewayBalances = {
      token: 'USDC',
      balances: [{ domain: 6, depositor: '0x0000000000000000000000000000000000000001', balance: '1000' }],
    }

    const highTick = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: true,
    })
    expect(highTick.data.status).toBe('PORTFOLIO_ANALYZED')
    expect(highTick.data.totalUsd).toBe(1000.5)
    expect(highTick.data.concentrationPct).toBe(100)
    expect(highTick.data.stablecoinSharePct).toBe(100)
    expect(highTick.data.chainExposure.find((c: any) => c.chain === 'Base_Sepolia')?.valueUsd).toBe(1000.5)

    // Case B: USDC depeg ($0.95) — previously produced 95% stablecoin share for a 100% USDC wallet!
    state.prices = { USDC: 0.95 }
    const depeg = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: true,
    })
    expect(depeg.data.status).toBe('PORTFOLIO_ANALYZED')
    expect(depeg.data.totalUsd).toBe(950)
    expect(depeg.data.concentrationPct).toBe(100)
    expect(depeg.data.stablecoinSharePct).toBe(100)
  })

  it('fails closed on oracle outage for Vault USDC and native gas instead of fabricating static prices or 0% stablecoin share (#10, #11)', async () => {
    // Case A: prices = {} with 100 USDC in Vault — previously returned totalUsd=100, stablecoinSharePct=0, LOW_STABLECOIN_SHARE!
    state.prices = {}
    state.balances = {}
    state.vaultShares = 100_000_000_000n
    state.vaultRedeem = 100_000_000n
    state.vaultPending = 0n
    state.gatewayBalances = null

    const vaultOutage = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: false,
    })
    expect(vaultOutage.data.status).toBe('PARTIAL')
    expect(vaultOutage.data.totalUsd).toBeNull()
    expect(vaultOutage.data.defiPositions.totalVaultUsd).toBeNull()
    expect(vaultOutage.data.concentrationPct).toBeNull()
    expect(vaultOutage.data.stablecoinSharePct).toBeNull()
    expect(vaultOutage.data.riskFlags).toContain('PRICE_UNAVAILABLE')
    expect(vaultOutage.data.riskFlags).not.toContain('LOW_STABLECOIN_SHARE')
    expect(vaultOutage.data.unavailable).toContain('USDC USD price')

    // Case B: prices = {} with 1 WETH (Arc) + 1 ETH (Sepolia) — neither may fall back to static $2500
    state.vaultShares = 0n
    state.vaultRedeem = 0n
    state.balances = { [ARC_TESTNET_TOKENS.WETH.toLowerCase()]: 10n ** 18n }
    state.nativeBalances = { Ethereum_Sepolia: 10n ** 18n }

    const ethOutage = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: false,
    })
    expect(ethOutage.data.status).toBe('PARTIAL')
    expect(ethOutage.data.totalUsd).toBeNull()
    expect(ethOutage.data.holdings.find((h: any) => h.symbol === 'WETH')?.valueUsd).toBeNull()
    expect(ethOutage.data.holdings.find((h: any) => h.symbol === 'ETH')?.valueUsd).toBeNull()
    expect(ethOutage.data.riskFlags).toContain('PRICE_UNAVAILABLE')
    expect(ethOutage.data.unavailable).toEqual(expect.arrayContaining(['WETH USD price', 'ETH USD price']))
  })

  it('withholds ETH and lowers coverage grade when 1 of 6 ETH native chains fails instead of silently zeroing it (#12)', async () => {
    state.prices = { USDC: 1, ETH: 2500 }
    state.balances = { [USDC]: 100_000_000n }
    state.failingNativeChains = new Set(['Ethereum_Sepolia'])
    state.nativeBalances = { Base_Sepolia: 0n }
    state.gatewayBalances = null

    const { data } = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: false,
    })

    expect(data.status).toBe('PARTIAL')
    expect(data.totalUsd).toBeNull()
    expect(data.holdings.find((h: any) => h.symbol === 'ETH')?.balance).toBeNull()
    expect(data.unavailable).toContain('ETH wallet balance (Ethereum_Sepolia)')
    expect(data.riskFlags).toContain('BALANCE_READ_FAILED')
    expect(data.report.dataQuality.grade).not.toBe('A')
    expect(data.report.coverage.measuredReads).toBeLessThan(data.report.coverage.expectedReads)
  })

  it('flags secondary LP reserve / pendingFees RPC failures as BALANCE_READ_FAILED (never 0-position PRICE_UNAVAILABLE) and rejects malformed Gateway payloads (#13)', async () => {
    const wethPool = POOL_CONTRACTS.WETH_POOL.toLowerCase()
    state.prices = { USDC: 1, WETH: 3000 }
    state.balances = { [USDC]: 100_000_000n, [wethPool]: 50n * 10n ** 18n }
    state.reserves = null // LP reserveA/reserveB RPC fails
    state.gatewayRawOverride = { message: 'rate limited' } // missing balances array

    const { data } = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: true,
    })

    expect(data.status).toBe('PARTIAL')
    expect(data.totalUsd).toBeNull()
    expect(data.gatewayBalanceUsdc).toBeNull()
    expect(data.riskFlags).toContain('BALANCE_READ_FAILED')
    expect(data.riskFlags).toContain('GATEWAY_BALANCE_UNAVAILABLE')
    expect(data.riskFlags).not.toContain('PRICE_UNAVAILABLE')
    expect(data.unavailable).toContain('USDC / WETH LP reserves')
    expect(data.reason).not.toContain('withheld:  could not')
    expect(data.report.dataQuality.grade).not.toBe('A')

    // Empty-string Gateway balance must not coerce to 0 via Number("") === 0
    state.reserves = { reserveA: usdc(600), reserveB: 2n * 10n ** 17n }
    state.totalLp = 100n * 10n ** 18n
    state.gatewayRawOverride = {
      token: 'USDC',
      balances: [{ domain: 6, depositor: '0x0000000000000000000000000000000000000001', balance: '' }],
    }
    const emptyStrGw = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: true,
    })
    expect(emptyStrGw.data.gatewayBalanceUsdc).toBeNull()
    expect(emptyStrGw.data.riskFlags).toContain('GATEWAY_BALANCE_UNAVAILABLE')

    // pendingFees RPC error must not silently become 0n
    state.gatewayRawOverride = undefined
    state.gatewayBalances = null
    state.failingPendingFeePools = new Set([wethPool])
    const pendingFail = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: false,
    })
    expect(pendingFail.data.status).toBe('PARTIAL')
    expect(pendingFail.data.unavailable).toContain('USDC / WETH pending fees')
    expect(pendingFail.data.riskFlags).toContain('BALANCE_READ_FAILED')
  })

  it('picks the true highest-USD dominantHolding on sub-millidollar holdings and avoids premature round6 divergence (#14)', async () => {
    // 0.0005 USDC ($0.0005) + 0.0000003 WETH ($0.00075 @ $2500) -> WETH is 60%, not USDC
    state.prices = { USDC: 1, WETH: 2500, ETH: 2500 }
    state.balances = {
      [USDC]: 500n, // 0.0005 USDC
      [ARC_TESTNET_TOKENS.WETH.toLowerCase()]: 300_000_000_000n, // 0.0000003 WETH
    }
    state.gatewayBalances = null

    const dominantCheck = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: false,
    })
    expect(dominantCheck.data.totalUsd).toBe(0.00125)
    expect(dominantCheck.data.concentrationPct).toBe(60)
    const conc = dominantCheck.data.report.riskRegister.find((r: any) => r.id === 'HIGH_CONCENTRATION')
    expect(conc?.evidence.dominantAsset).toBe('WETH')
    expect(conc?.finding).toContain('WETH accounts for 60%')

    // 0.0000004 ETH ($0.001 @ $2500) on Sepolia — must reconcile chainExposure === totalUsd === $0.001 (never 0)
    state.balances = {}
    state.nativeBalances = { Ethereum_Sepolia: 400_000_000_000n } // 0.0000004 ETH
    const dustEth = await generateLiveServiceData(portfolioRiskManifest, {
      address: '0x0000000000000000000000000000000000000001',
      includeGatewayBalance: false,
    })
    expect(dustEth.data.totalUsd).toBe(0.001)
    expect(dustEth.data.holdings.find((h: any) => h.symbol === 'ETH')?.balance).toBe(0.0000004)
    expect(dustEth.data.holdings.find((h: any) => h.symbol === 'ETH')?.valueUsd).toBe(0.001)
    expect(dustEth.data.chainExposure.find((c: any) => c.chain === 'Ethereum_Sepolia')?.valueUsd).toBe(0.001)
    expect(dustEth.data.riskFlags).not.toContain('NO_BALANCES')
  })
})

describe('generateLiveServiceData — LLM vault yield report', () => {
  const address = '0x0000000000000000000000000000000000000001'

  it('measures principal and redeemable value on-chain, then narrates them', async () => {
    state.vaultAssets = 1_234_567_890n
    state.vaultSupply = 1_000_000_000_000n
    state.vaultShares = 1_000_000_000n
    state.vaultPrincipal = 900_000_000n
    state.vaultPending = 5_000_000n
    state.vaultRedeem = 1_000_000_000n
    const fetchMock = stubLlmNarrative()

    const { data } = await generateLiveServiceData(vaultYieldReportManifest, { address })

    expect(data.status).toBe('REPORT_READY')
    expect(data.measured.currentValueUsdc).toBe(1000)
    expect(data.measured.principalUsdc).toBe(900)
    expect(data.measured.pendingYieldUsdc).toBe(5)
    expect(data.measured.unrealizedYieldUsdc).toBe(100)
    expect(data.measured.shares).toBe('1')
    expect(data.narrative.headline).toBeTruthy()
    expect(data.limitations.join(' ')).toMatch(/cost basis|jurisdiction/i)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    expect(data.report.kind).toBe('VAULT_POSITION')
    expect(data.report.coverage.state).toBe('COMPLETE')
    const unrealized = data.report.riskRegister.find(
      (entry: any) => entry.id === 'UNREALIZED_YIELD_UNSETTLED'
    )
    expect(unrealized.severity).toBe('INFO')
    expect(unrealized.evidence.unrealizedYieldUsdc).toBe(100)
    // The disclosure items are always present, whatever the position looks like.
    expect(data.report.riskRegister.map((entry: any) => entry.id)).toEqual(
      expect.arrayContaining(['COST_BASIS_OUTSIDE_VAULT', 'TAX_RULES_NOT_APPLIED'])
    )
    expect(data.limitations).toEqual(data.report.limitations)
  })

  it('skips the model and reports NO_POSITION when the address holds no shares', async () => {
    state.vaultAssets = 1_234_567_890n
    state.vaultSupply = 1_000_000_000_000n
    state.vaultShares = 0n
    state.vaultPrincipal = 0n
    state.vaultPending = 0n
    const fetchMock = stubLlmNarrative()

    const { data } = await generateLiveServiceData(vaultYieldReportManifest, { address })

    expect(data.status).toBe('NO_POSITION')
    expect(data.measured.currentValueUsdc).toBe(0)
    expect(data.narrative).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('includes active AMM LP positions and pending fees in the AI statement and exports valid CSV', async () => {
    const stablePool = POOL_CONTRACTS.STABLE_SWAP_POOL.toLowerCase()
    state.prices = { USDC: 1, EURC: 1.0 }
    state.vaultAssets = 1_000_000_000n
    state.vaultSupply = 1_000_000_000_000n
    state.vaultShares = 0n // zero vault shares, but active LP position!
    state.vaultPrincipal = 0n
    state.vaultPending = 0n
    state.balances = { [stablePool]: 10n * 10n ** 18n }
    state.totalLp = 100n * 10n ** 18n
    state.reserves = { reserveA: usdc(5000), reserveB: usdc(5000) } // 10% share = $1,000 LP
    state.pendingFees = { [stablePool]: [3_000_000n, 2_000_000n] } // $5 pending fees
    const fetchMock = stubLlmNarrative()

    const { data } = await generateLiveServiceData(vaultYieldReportManifest, { address })

    expect(data.status).toBe('REPORT_READY')
    expect(data.lpPositions).toHaveLength(1)
    expect(data.measured.activeLpPositionsCount).toBe(1)
    expect(data.measured.totalLpValueUsd).toBe(1000)
    expect(data.measured.totalPendingLpFeesUsd).toBe(5)
    expect(data.report.riskRegister.map((e: any) => e.id)).toContain('UNCLAIMED_LP_FEES')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const csv = buildReportCsv(vaultYieldReportManifest.id, data)
    expect(csv).toContain('Section,Item,Metric / Detail,Value,Notes')
    expect(csv).toContain('LP Position,USDC / EURC')
    expect(csv).toContain('Harvestable AMM LP swap fees accrued')
  })

  it('returns UNAVAILABLE when the share balance cannot be read', async () => {
    state.vaultAssets = 1_234_567_890n
    state.vaultSupply = 1_000_000_000_000n
    state.vaultShares = null
    const fetchMock = stubLlmNarrative()

    const { data } = await generateLiveServiceData(vaultYieldReportManifest, { address })

    expect(data.status).toBe('UNAVAILABLE')
    expect(data.measured).toEqual({})
    expect(data.narrative).toBeNull()
    expect(data.unavailable).toContain('vault balanceOf(address)')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('no fabricated service figures remain in the source', () => {
  const read = (relativePath: string) =>
    fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8')

  it('keeps the provider free of projected volumes, fixed splits and sentiment verdicts', () => {
    const source = read('src/services/aiServicesDataProvider.ts')

    for (const forbidden of [
      'baseHourlyInflow',
      'windowMultiplier',
      '142_500',
      '142500',
      'STRONG_BULLISH',
      'FEED_ACTIVE',
      'institutionalWhaleTransfersCount',
      'flowSentiment',
      'netUsdcInflowToArc',
    ]) {
      expect(source).not.toContain(forbidden)
    }
  })

  it('keeps every invented arbitrage, liquidity, MEV and liquidation figure deleted', () => {
    const source = read('src/services/aiServicesDataProvider.ts')

    for (const forbidden of [
      'confidenceScore',
      'executionCalldataHex',
      'mempoolRisk',
      'secondaryOpportunities',
      'LOW_MEV_THREAT',
      'detectedActiveMevBotsCount',
      'mevProtectionScore',
      'potentialLossWithoutShieldUsdc',
      'savedVsSinglePoolUsdc',
      'splitExecutionDistribution',
      'settlementTimeEstimateMs',
      'executableTxPayload',
      'healthFactor',
      'borrowerAddress',
      "125000",
      '118000',
      '84250',
      '243_000',
      '0.0036',
      '0.924',
      '0.994',
    ]) {
      expect(source).not.toContain(forbidden)
    }
  })

  it('keeps copilot service catalog copy precise about which wallets can pay', () => {
    const source = read('src/hooks/useArcCopilot.ts')
    // EOA key holders only: an injected wallet or a Circle Wallet created as an EOA.
    expect(source).toContain('external EOA or an active Circle Wallet signing session')
    expect(source).toContain('provider earnings remain pending')
    expect(source).toContain('Passkey/MSCA and autonomous session payments are unsupported')
    expect(source).toContain('These are catalog rates, not successful calls')
    expect(source).toContain('These are catalog entries. Paid testnet calls require an external EOA or Circle Wallet')
    expect(source).not.toContain('Gasless Micro-Settlement (<150ms)')
    expect(source).not.toContain('Instant Verified Payload (HTTP 200 OK)')
    expect(source).not.toContain('Arbitrage Scan Completed!')
    expect(source).not.toContain('private relayer armed')
  })

  it('keeps the copilot report free of hard-coded inflow figures and whale counts', () => {
    const source = read('src/hooks/useArcCopilot.ts')

    for (const forbidden of [
      '$2.45M',
      '50.8%',
      '27.4%',
      '17.6%',
      '14 large transactions',
      'Bullish Institutional Inflow',
      'netUsdcInflowToArc',
    ]) {
      expect(source).not.toContain(forbidden)
    }

    // The report is rendered by the single owner of the Gateway flow formatting.
    expect(source).toContain('formatGatewayFlowReport')
  })

  it('keeps random settlement hashes out of the paid call paths', () => {
    const orchestrator = read('src/services/x402/paymentOrchestrator.ts')
    const tollgate = read('api/x402.ts')
    const relayer = read('api/relayer.ts')

    // A batched Gateway authorization has no on-chain hash: neither path may mint one.
    expect(orchestrator).not.toContain('batchTxHash')
    expect(orchestrator).not.toContain('Math.random().toString(16)')
    expect(tollgate).not.toContain('batchTxHash')
    expect(tollgate).not.toContain('mockTxHash')
    expect(tollgate).not.toContain('gw-batched-')
    expect(relayer).not.toContain('incrementGaslessDailyQuota(from, DAILY_FREE_LIMIT)')
    expect(relayer).not.toContain('const { receipt, txHash } = await relayerMutex.runExclusive')
  })

  it('keeps fabricated deposit, withdraw and authorization signers out of the gateway client', () => {
    const client = read('src/services/x402/gatewayClient.ts')

    expect(client).not.toContain('depositTxHash')
    expect(client).not.toContain('authorizationSignature')
    expect(client).not.toContain('Math.random()')
  })
})

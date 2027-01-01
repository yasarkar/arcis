// src/services/x402/poolSpreadScanner.ts
// Arc Pool Spread Scanner for `arc-cross-dex-arbitrage-sentinel`.
//
// Scans either ALL 6 deployed Arc Testnet V4 pools in parallel (`pair: 'ALL_POOLS'`) or a
// single requested pair, comparing each pool's live on-chain reserve ratio against live
// external market oracle rates and deducting measured Arc USDC gas costs.

import { formatUnits, type Address } from 'viem'
import {
  POOL_CONTRACTS,
  POOL_DEFAULT_SLIPPAGE_BPS,
  STABLE_SWAP_ABI,
} from '../../config/poolsConfig.js'
import type { ActionableSignalPayload } from '../../types/marketplace.js'
import { numberToExactDecimal } from '../../utils/copilotAmount.js'
import { estimateArcGasCostUsdc } from '../arcGasService.js'
import { getArcPublicClient, resilientReadContract } from '../rpc/index.js'
import { getSwapEstimate } from '../swapService.js'
import { getVerifiedLiveTokenPrices, normalizeTokenSymbol } from '../tokenPriceService.js'
import { computeStableSwapMarginalRate, resolveTradePoolMeta, type TradePoolMeta } from './tradeExecutionAdvisor.js'

export const POOL_SPREAD_SCANNER_SERVICE_ID = 'arc-cross-dex-arbitrage-sentinel'
export const DEFAULT_MIN_NET_PROFIT_PCT = 0.35
const DEFAULT_SLIPPAGE_PCT = POOL_DEFAULT_SLIPPAGE_BPS / 100

export const ALL_ARC_POOL_PAIRS = [
  'USDC/EURC',
  'USDC/WETH',
  'USDC/cirBTC',
  'EURC/WETH',
  'EURC/cirBTC',
  'cirBTC/WETH',
] as const

export type ArcPoolPair = (typeof ALL_ARC_POOL_PAIRS)[number]

export interface ExecutablePoolSwap {
  fromToken: string
  toToken: string
  amountIn: number
  expectedOutput: number | null
  minReceived: string | null
  slippageTolerancePct: number
  effectiveRate: number | null
  quotedNetEdgeUsdc: number | null
  quotedNetEdgePct: number | null
  actionSummary: string
  quoteAvailable: boolean
}

export interface SpreadOpportunityVerdict {
  tone: 'success' | 'cancelled' | 'error' | 'info'
  reason: string
  /** 1.0–5.0 opportunity suitability score in 0.5-star increments. */
  rating: number
  /** Maximum star score (always 5). */
  maxRating: 5
}

export interface ScannedPoolSpread {
  pair: string
  dexName: string
  poolAddress: Address
  quoteUnit: string
  poolRate: number
  oracleRate: number
  grossSpreadPct: number
  grossProfitUsdc: number
  estimatedGasCostUsdc: number
  netProfitUsdc: number
  netProfitPct: number
  meetsThreshold: boolean
  directionHint: string
  reserves: Record<string, number>
  executableSwap?: ExecutablePoolSwap
  opportunityVerdict?: SpreadOpportunityVerdict
}

/**
 * Deterministic 1.0–5.0 star suitability rule for Arc Pool Spread Scanner.
 * Scores net post-slippage edge vs oracle, curve-retention efficiency, and live quote verification
 * in 0.5-star increments so every pool displays a consistent 5-star rating.
 */
export function resolveSpreadOpportunityVerdict(
  pool: ScannedPoolSpread,
  minNetProfitPct = DEFAULT_MIN_NET_PROFIT_PCT
): SpreadOpportunityVerdict {
  const swap = pool.executableSwap
  const hasLiveQuote = Boolean(swap?.quoteAvailable && swap.expectedOutput && swap.expectedOutput > 0)
  const quotedEdgeUsdc =
    hasLiveQuote && typeof swap?.quotedNetEdgeUsdc === 'number' && Number.isFinite(swap.quotedNetEdgeUsdc)
      ? swap.quotedNetEdgeUsdc
      : null
  const quotedEdgePct =
    hasLiveQuote && typeof swap?.quotedNetEdgePct === 'number' && Number.isFinite(swap.quotedNetEdgePct)
      ? swap.quotedNetEdgePct
      : null
  const grossSpread =
    typeof pool.grossSpreadPct === 'number' && Number.isFinite(pool.grossSpreadPct)
      ? pool.grossSpreadPct
      : 0
  const netSpotPct =
    typeof pool.netProfitPct === 'number' && Number.isFinite(pool.netProfitPct)
      ? pool.netProfitPct
      : 0
  const hurdle = Number.isFinite(minNetProfitPct) ? Math.max(0, minNetProfitPct) : DEFAULT_MIN_NET_PROFIT_PCT

  let rawRating: number
  let tone: SpreadOpportunityVerdict['tone']
  let reason: string

  if (hasLiveQuote && quotedEdgePct !== null && quotedEdgeUsdc !== null) {
    if (quotedEdgeUsdc > 0 && quotedEdgePct > 0) {
      const meetsQuotedHurdle = quotedEdgePct >= hurdle
      if (meetsQuotedHurdle) {
        if (quotedEdgePct >= 2.0) rawRating = 5.0
        else if (quotedEdgePct >= 1.0) rawRating = 4.5
        else if (quotedEdgePct >= 0.5) rawRating = 4.0
        else rawRating = 3.5
        tone = 'success'
      } else {
        // Positive live edge, but below the user's hurdle: cap below hurdle-passing tiers
        rawRating = quotedEdgePct >= 0.5 ? 3.5 : 3.0
        tone = 'info'
      }

      // Deduct 0.5 star if AMM curve impact and LP fees consume over half of the spot spread
      if (grossSpread > 0 && quotedEdgePct < grossSpread * 0.5) {
        rawRating = Math.max(3.0, rawRating - 0.5)
      }
      reason =
        pool.directionHint ||
        `${pool.pair} shows a ${grossSpread}% spread against the external oracle reference.`
    } else if (quotedEdgeUsdc === 0 && quotedEdgePct === 0) {
      rawRating = 2.5
      tone = 'info'
      reason =
        grossSpread > 0
          ? `Spot spread is ${grossSpread}%, offset to break-even after AMM curve impact, LP fees, and Arc gas at this size.`
          : pool.directionHint ||
            `${pool.pair} trades near parity with the external oracle reference.`
    } else {
      if (quotedEdgePct > -0.5) rawRating = 2.0
      else if (quotedEdgePct > -2.0) rawRating = 1.5
      else rawRating = 1.0

      tone = quotedEdgePct <= -5 ? 'error' : 'cancelled'
      reason =
        grossSpread > 0
          ? `Spot spread is ${grossSpread}%, but AMM curve impact and LP fees exceed the spread at this size. Lower the trade size or inspect a deeper pool below.`
          : `AMM curve impact, LP fees, and Arc gas result in a ${quotedEdgePct}% net edge at this size. Lower the trade size or inspect a deeper pool below.`
    }
  } else {
    // Unquoted spot-only scan: cap at 3.5 so an unverified spot spread never outranks a verified hurdle-passing quote
    if (pool.meetsThreshold) {
      rawRating = netSpotPct >= 2.0 ? 3.5 : 3.0
      tone = 'success'
    } else {
      rawRating = netSpotPct > 0 ? 2.0 : 1.5
      tone = 'info'
    }
    reason =
      pool.directionHint ||
      `${pool.pair} shows a ${grossSpread}% spread against the external oracle reference.`
  }

  const rating = Math.round(Math.min(5, Math.max(1, rawRating)) * 2) / 2

  return {
    tone,
    reason,
    rating,
    maxRating: 5,
  }
}

const GAS_LIMIT = 120_000n

function roundUsdcAmount(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0
  const places = Math.abs(value) < 0.01 ? 4 : 2
  return Number(value.toFixed(places))
}

function roundTokenOutput(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return value >= 1e-4 ? Number(value.toFixed(6)) : Number(value.toPrecision(6))
}

function roundAmountForToken(value: number, symbol: string): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  const upper = symbol.toUpperCase()
  const places = upper === 'USDC' || upper === 'EURC' ? (value >= 10 ? 2 : 4) : 6
  const rounded = Number(value.toFixed(places))
  return rounded > 0 ? rounded : Number(value.toPrecision(4))
}

function formatCompactTradeAmount(value: number): string {
  if (!Number.isFinite(value)) return '0'
  if (value >= 100) return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (value >= 0.1) return value.toLocaleString('en-US', { maximumFractionDigits: 4 })
  return value.toLocaleString('en-US', { maximumFractionDigits: 6 })
}

/**
 * Builds a truthful, 1-click single-leg Arc DEX swap payload for a scanned pool
 * when a live on-chain quote (`getSwapEstimate`) succeeded. Never invents output.
 */
export function buildSpreadPoolSwapPayload(
  pool: ScannedPoolSpread | null | undefined
): ActionableSignalPayload | undefined {
  const swap = pool?.executableSwap
  if (
    !pool ||
    !swap ||
    !swap.quoteAvailable ||
    !Number.isFinite(swap.amountIn) ||
    swap.amountIn <= 0 ||
    swap.expectedOutput === null ||
    !Number.isFinite(swap.expectedOutput) ||
    swap.expectedOutput <= 0
  ) {
    return undefined
  }

  const amountLabel = formatCompactTradeAmount(swap.amountIn)
  const hasQuotedEdge =
    typeof swap.quotedNetEdgeUsdc === 'number' &&
    Number.isFinite(swap.quotedNetEdgeUsdc) &&
    typeof swap.quotedNetEdgePct === 'number' &&
    Number.isFinite(swap.quotedNetEdgePct)
  const isNegativeQuotedEdge = hasQuotedEdge && swap.quotedNetEdgeUsdc! < 0
  return {
    type: 'swap',
    title: `Swap ${amountLabel} ${swap.fromToken} → ${swap.toToken}`,
    badgeText: hasQuotedEdge
      ? `${swap.quotedNetEdgePct! > 0 ? '+' : ''}${swap.quotedNetEdgePct}% Net · ${pool.dexName}`
      : `${pool.grossSpreadPct}% Spread · ${pool.dexName}`,
    details: {
      amountIn: swap.amountIn,
      fromToken: swap.fromToken,
      toToken: swap.toToken,
      estimatedOut: swap.expectedOutput,
      ...(swap.minReceived ? { minReceived: swap.minReceived } : {}),
      slippageTolerancePct: swap.slippageTolerancePct,
      poolAddress: pool.poolAddress,
      optimalPool: pool.dexName,
      spreadPct: pool.grossSpreadPct,
      ...(hasQuotedEdge
        ? {
            quotedNetEdgeUsdc: swap.quotedNetEdgeUsdc,
            quotedNetEdgePct: swap.quotedNetEdgePct,
          }
        : {}),
      estimatedProfitUsdc: swap.quotedNetEdgeUsdc ?? pool.netProfitUsdc,
      ...(isNegativeQuotedEdge ? { buttonTone: 'error' as const } : {}),
      buttonLabel: isNegativeQuotedEdge
        ? `Proceed Anyway: Swap ${amountLabel} ${swap.fromToken} → ${swap.toToken}`
        : `Swap ${amountLabel} ${swap.fromToken} → ${swap.toToken}`,
    },
  }
}

function oraclePriceOf(prices: Record<string, number>, symbol: string): number | null {
  const direct = prices[symbol] ?? prices[symbol.toUpperCase()] ?? prices[normalizeTokenSymbol(symbol)]
  return typeof direct === 'number' && Number.isFinite(direct) && direct > 0 ? direct : null
}

async function readReserves(poolAddress: Address): Promise<{ reserveA: bigint; reserveB: bigint } | null> {
  try {
    const client = getArcPublicClient()
    const [rA, rB] = await Promise.all([
      resilientReadContract(client, {
        address: poolAddress,
        abi: STABLE_SWAP_ABI,
        functionName: 'reserveA',
      }),
      resilientReadContract(client, {
        address: poolAddress,
        abi: STABLE_SWAP_ABI,
        functionName: 'reserveB',
      }),
    ])
    return { reserveA: rA as bigint, reserveB: rB as bigint }
  } catch (err) {
    console.warn(`[poolSpreadScanner] On-chain reserves unavailable for ${poolAddress}:`, err)
    return null
  }
}

function buildReserveSnapshot(meta: TradePoolMeta, reserves: { reserveA: bigint; reserveB: bigint }) {
  const amountA = Number(formatUnits(reserves.reserveA, meta.decA))
  const amountB = Number(formatUnits(reserves.reserveB, meta.decB))
  return {
    amountA,
    amountB,
    record: {
      [meta.symbolA]: Number(amountA.toFixed(6)),
      [meta.symbolB]: Number(amountB.toFixed(6)),
    },
    legacyRecord: {
      pool: meta.address,
      ...(meta.symbolA === 'USDC' ? { reserveUSDC: amountA } : { [`reserve${meta.symbolA}`]: amountA }),
      ...(meta.symbolB === 'EURC'
        ? { reserveEURC: amountB }
        : meta.symbolB === 'cirBTC'
          ? { reserveCirBTC: amountB }
          : meta.symbolB === 'WETH'
            ? { reserveWETH: amountB }
            : { [`reserve${meta.symbolB}`]: amountB }),
    },
  }
}

export async function scanArcPoolSpreads(input: {
  pair?: string
  tradeSizeUsdc?: number
  minNetProfitPct?: number
}): Promise<{ data: Record<string, any>; actionablePayload?: ActionableSignalPayload }> {
  const now = Date.now()
  const rawPair = String(input.pair || 'ALL_POOLS').trim()
  const isAllPools = rawPair.toUpperCase() === 'ALL_POOLS' || rawPair.toUpperCase() === 'ALL'

  let tradeSize: number
  if (input.tradeSizeUsdc === undefined) {
    tradeSize = 25_000
  } else {
    const parsedTradeSize = Number(input.tradeSizeUsdc)
    if (!Number.isFinite(parsedTradeSize) || parsedTradeSize <= 0) {
      return {
        data: {
          status: 'UNAVAILABLE',
          inputRejected: true,
          timestamp: now,
          pair: rawPair,
          unavailable: ['positive tradeSizeUsdc notional'],
          reason: `Spread not computed: tradeSizeUsdc must be a positive finite number (received ${String(input.tradeSizeUsdc)}).`,
          liveOraclePrices: {},
          onChainReserves: null,
          scannedPools: [],
          riskRegister: [
            {
              id: 'ARBITRAGE_READ_UNAVAILABLE',
              category: 'DATA_QUALITY',
              severity: 'HIGH',
              title: 'Invalid Trade Size Parameter',
              finding: `tradeSizeUsdc must be a positive finite number (received ${String(input.tradeSizeUsdc)}).`,
              evidence: { pair: rawPair, tradeSizeUsdc: input.tradeSizeUsdc },
              threshold: 'tradeSizeUsdc must be > 0.',
              remediation: 'Supply a positive USDC notional amount and re-run.',
            },
          ],
        },
      }
    }
    tradeSize = parsedTradeSize
  }

  const minNetProfitPct =
    input.minNetProfitPct !== undefined && Number.isFinite(Number(input.minNetProfitPct))
      ? Number(input.minNetProfitPct)
      : DEFAULT_MIN_NET_PROFIT_PCT

  // Resolve target pools
  let targetMetas: TradePoolMeta[] = []
  if (isAllPools) {
    targetMetas = ALL_ARC_POOL_PAIRS.map((p) => {
      const [a, b] = p.split('/')
      return resolveTradePoolMeta(a, b)
    }).filter((m): m is TradePoolMeta => m !== null)
  } else {
    const [rawA, rawB] = rawPair.split('/')
    const meta = rawA && rawB ? resolveTradePoolMeta(rawA, rawB) : null
    if (!meta) {
      return {
        data: {
          status: 'UNAVAILABLE',
          inputRejected: true,
          timestamp: now,
          pair: rawPair,
          unavailable: ['active Arc L1 DEX pool for requested pair'],
          reason: `Spread not computed: no active DEX liquidity pool exists on Arc Testnet for pair ${rawPair}.`,
          liveOraclePrices: {},
          onChainReserves: null,
          scannedPools: [],
          riskRegister: [
            {
              id: 'ARBITRAGE_READ_UNAVAILABLE',
              category: 'DATA_QUALITY',
              severity: 'HIGH',
              title: 'Pool Unavailable on Arc DEX',
              finding: `No active DEX liquidity pool exists on Arc Testnet for pair ${rawPair}.`,
              evidence: { pair: rawPair },
              threshold: 'A deployed Arc L1 pool contract is required.',
              remediation: 'Select ALL_POOLS or one of the 6 active Arc Testnet pools.',
            },
          ],
        },
      }
    }
    targetMetas = [meta]
  }

  // Fetch strictly verified live oracle prices (never static fallback defaults), Arc gas, and target reserves in parallel
  const [livePrices, gasUsdc, reserveResults] = await Promise.all([
    getVerifiedLiveTokenPrices().catch(() => ({} as Record<string, number>)),
    estimateArcGasCostUsdc(GAS_LIMIT),
    Promise.all(targetMetas.map(async (meta) => ({ meta, reserves: await readReserves(meta.address) }))),
  ])

  const scannedPools: ScannedPoolSpread[] = []
  const poolQuoteContext = new Map<
    string,
    {
      fromUsdPrice: number
      toUsdPrice: number
      reserves: { reserveA: bigint; reserveB: bigint }
      rawQuotedNetEdgeUsdc?: number
      rawQuotedNetEdgePct?: number
    }
  >()
  const unavailablePools: Array<{ pair: string; missing: string[] }> = []
  let firstLegacyReserves: Record<string, any> | null = null

  for (const { meta, reserves } of reserveResults) {
    const pairLabel = `${meta.symbolA}/${meta.symbolB}`
    const priceA = oraclePriceOf(livePrices, meta.symbolA)
    const priceB = oraclePriceOf(livePrices, meta.symbolB)
    const oracleMarketRate = priceA !== null && priceB !== null ? priceB / priceA : null

    const snap = reserves ? buildReserveSnapshot(meta, reserves) : null
    if (!firstLegacyReserves && snap) {
      firstLegacyReserves = snap.legacyRecord
    }

    const hasLiveReserves = Boolean(
      reserves && reserves.reserveA > 0n && reserves.reserveB > 0n && snap && snap.amountA > 0 && snap.amountB > 0
    )
    const poolRate = !hasLiveReserves
      ? null
      : meta.isStable
        ? computeStableSwapMarginalRate(reserves!.reserveA, reserves!.reserveB, meta.decA, meta.decB)
        : snap!.amountA / snap!.amountB

    if (!reserves || poolRate === null || oracleMarketRate === null || gasUsdc === null) {
      const missing: string[] = []
      if (oracleMarketRate === null) missing.push('external oracle price for the pair')
      if (poolRate === null) {
        missing.push(
          meta.address === POOL_CONTRACTS.STABLE_SWAP_POOL
            ? 'on-chain StableSwap pool reserves'
            : 'on-chain DEX pool reserves'
        )
      }
      if (gasUsdc === null) missing.push('Arc L1 gas price')
      unavailablePools.push({ pair: pairLabel, missing })
      continue
    }

    // Directional return on notional:
    // - Buying B in pool (poolRate < oracle): spend T of A -> T / poolRate of B -> worth T * oracle / poolRate -> spread = (oracle - pool) / pool
    // - Selling B in pool (poolRate > oracle): sell T of B -> T * poolRate / oracle of A -> spread = (pool - oracle) / oracle
    const buyBaseInPool = poolRate < oracleMarketRate
    const rawSpread =
      poolRate === oracleMarketRate
        ? 0
        : buyBaseInPool
          ? (oracleMarketRate - poolRate) / poolRate
          : (poolRate - oracleMarketRate) / oracleMarketRate

    // Compute unrounded intermediate profits & threshold test, then round output fields once
    const rawGrossProfit = tradeSize * rawSpread
    const rawNetProfit = rawGrossProfit - gasUsdc
    const rawNetProfitPct = (rawNetProfit / tradeSize) * 100

    const spreadPct = Number((rawSpread * 100).toFixed(3))
    const grossProfit = roundUsdcAmount(rawGrossProfit)
    const netProfit = roundUsdcAmount(rawNetProfit)
    const netProfitPct = Number(rawNetProfitPct.toFixed(3))
    const meetsThreshold = rawNetProfit > 0 && rawNetProfitPct >= minNetProfitPct

    const isAtParity = poolRate === oracleMarketRate || spreadPct === 0
    const fromToken = buyBaseInPool ? meta.symbolA : meta.symbolB
    const toToken = buyBaseInPool ? meta.symbolB : meta.symbolA
    const fromUsdPrice = buyBaseInPool ? priceA! : priceB!
    const toUsdPrice = buyBaseInPool ? priceB! : priceA!
    const amountIn =
      fromToken === 'USDC'
        ? Number(tradeSize.toFixed(6))
        : roundAmountForToken(tradeSize / fromUsdPrice, fromToken)

    const directionHint = isAtParity
      ? `${meta.symbolB} trades at parity with external oracle on ${meta.dexName}`
      : buyBaseInPool
        ? `${meta.symbolB} trades below external oracle on ${meta.dexName}`
        : `${meta.symbolB} trades above external oracle on ${meta.dexName}`

    const actionSummary = isAtParity
      ? `At parity with external oracle (0% spread)`
      : buyBaseInPool
        ? `Buy ${meta.symbolB} at ${spreadPct}% discount vs oracle`
        : `Sell ${meta.symbolB} at ${spreadPct}% premium vs oracle`

    scannedPools.push({
      pair: pairLabel,
      dexName: meta.dexName,
      poolAddress: meta.address,
      quoteUnit: `${meta.symbolA} per ${meta.symbolB}`,
      poolRate: Number(poolRate.toFixed(6)),
      oracleRate: Number(oracleMarketRate.toFixed(6)),
      grossSpreadPct: spreadPct,
      grossProfitUsdc: grossProfit,
      estimatedGasCostUsdc: gasUsdc,
      netProfitUsdc: netProfit,
      netProfitPct,
      meetsThreshold,
      directionHint,
      reserves: snap!.record,
      executableSwap: {
        fromToken,
        toToken,
        amountIn,
        expectedOutput: null,
        minReceived: null,
        slippageTolerancePct: DEFAULT_SLIPPAGE_PCT,
        effectiveRate: null,
        quotedNetEdgeUsdc: null,
        quotedNetEdgePct: null,
        actionSummary,
        quoteAvailable: false,
      },
    })
    // Keep oracle USD prices & the already-fetched reserve snapshot for single-block quoting below
    poolQuoteContext.set(pairLabel, { fromUsdPrice, toUsdPrice, reserves })
  }

  // Enrich each measured pool with a live on-chain Arc swap quote in parallel so any pool
  // can be executed in 1 click using real AMM output & slippage protection (never fabricated).
  if (scannedPools.length > 0 && gasUsdc !== null) {
    await Promise.all(
      scannedPools.map(async (pool) => {
        const swap = pool.executableSwap
        const ctx = poolQuoteContext.get(pool.pair)
        if (!swap || !ctx || swap.amountIn <= 0) return
        const exactAmountIn = numberToExactDecimal(swap.amountIn)
        if (!exactAmountIn) return
        try {
          const quote = await getSwapEstimate({
            fromChain: 'Arc_Testnet',
            toChain: 'Arc_Testnet',
            tokenIn: swap.fromToken.toUpperCase(),
            tokenOut: swap.toToken.toUpperCase(),
            amountIn: exactAmountIn,
            slippageBps: POOL_DEFAULT_SLIPPAGE_BPS,
            sourceAdapter: null,
            prefetchedReserves: ctx.reserves,
          })
          const outNum = quote ? Number(quote.estimatedOutput) : Number.NaN
          if (!Number.isFinite(outNum) || outNum <= 0) return
          const inputValueUsd = swap.amountIn * ctx.fromUsdPrice
          const outputValueUsd = outNum * ctx.toUsdPrice
          const rawQuotedNetEdgeUsdc = outputValueUsd - inputValueUsd - gasUsdc
          const rawQuotedNetEdgePct = inputValueUsd > 0 ? (rawQuotedNetEdgeUsdc / inputValueUsd) * 100 : 0
          ctx.rawQuotedNetEdgeUsdc = rawQuotedNetEdgeUsdc
          ctx.rawQuotedNetEdgePct = rawQuotedNetEdgePct
          const quotedNetEdgeUsdc = roundUsdcAmount(rawQuotedNetEdgeUsdc)
          const quotedNetEdgePct = Number(rawQuotedNetEdgePct.toFixed(3))
          swap.expectedOutput = roundTokenOutput(outNum)
          swap.minReceived =
            typeof quote.stopLimit === 'string' && quote.stopLimit.trim()
              ? quote.stopLimit.trim()
              : null
          swap.effectiveRate = roundTokenOutput(outNum / swap.amountIn)
          swap.quotedNetEdgeUsdc = quotedNetEdgeUsdc
          swap.quotedNetEdgePct = quotedNetEdgePct
          swap.quoteAvailable = true
        } catch {
          // Leave quoteAvailable = false; UI falls back to prefilled Swap handoff without inventing output.
        }
      })
    )
  }

  // If no pool could be measured at all, fail closed with UNAVAILABLE
  if (scannedPools.length === 0) {
    const firstMissing = unavailablePools[0]?.missing ?? ['on-chain pool reserves or oracle rates']
    const requestedTokens = isAllPools
      ? ['USDC', 'EURC', 'WETH', 'cirBTC']
      : [targetMetas[0].symbolA, targetMetas[0].symbolB]
    const oracleSnapshot: Record<string, number | null> = {}
    for (const sym of requestedTokens) {
      oracleSnapshot[sym] = oraclePriceOf(livePrices, sym)
    }

    return {
      data: {
        status: 'UNAVAILABLE',
        timestamp: now,
        pair: isAllPools ? 'ALL_POOLS' : `${targetMetas[0].symbolA}/${targetMetas[0].symbolB}`,
        poolsScannedCount: targetMetas.length,
        poolsMeasuredCount: 0,
        unavailable: firstMissing,
        unavailablePools,
        reason: `Spread not computed: could not read ${firstMissing.join(', ')}.`,
        liveOraclePrices: oracleSnapshot,
        onChainReserves: firstLegacyReserves,
        scannedPools: [],
        riskRegister: [
          {
            id: 'ARBITRAGE_READ_UNAVAILABLE',
            category: 'DATA_QUALITY',
            severity: 'HIGH',
            title: 'Pool Spread Read Unavailable',
            finding: `Could not read ${firstMissing.join(', ')}.`,
            evidence: { pair: rawPair, unavailable: firstMissing },
            threshold: 'Reserves, oracle rates, and gas price must return.',
            remediation: 'Retry the query once Arc RPC nodes and oracle feeds respond.',
          },
        ],
      },
    }
  }

  const hasVerifiedLiveQuote = (pool: ScannedPoolSpread): boolean => {
    const swap = pool.executableSwap
    return Boolean(
      swap?.quoteAvailable &&
        swap.expectedOutput !== null &&
        swap.expectedOutput > 0 &&
        typeof swap.quotedNetEdgeUsdc === 'number' &&
        Number.isFinite(swap.quotedNetEdgeUsdc) &&
        typeof swap.quotedNetEdgePct === 'number' &&
        Number.isFinite(swap.quotedNetEdgePct)
    )
  }

  // Re-evaluate threshold fulfillment against unrounded live AMM quotes when available, then attach verdicts
  for (const pool of scannedPools) {
    if (hasVerifiedLiveQuote(pool)) {
      const swap = pool.executableSwap!
      const ctx = poolQuoteContext.get(pool.pair)
      const rawEdgeUsdc = ctx?.rawQuotedNetEdgeUsdc ?? swap.quotedNetEdgeUsdc!
      const rawEdgePct = ctx?.rawQuotedNetEdgePct ?? swap.quotedNetEdgePct!
      pool.meetsThreshold = rawEdgeUsdc > 0 && rawEdgePct >= minNetProfitPct
    }
    pool.opportunityVerdict = resolveSpreadOpportunityVerdict(pool, minNetProfitPct)
  }

  // Sort by realized quoted net edge % when live quotes exist (falls back to spot net profit % when unquoted)
  const effectiveNetEdgePct = (pool: ScannedPoolSpread): number =>
    hasVerifiedLiveQuote(pool) ? pool.executableSwap!.quotedNetEdgePct! : pool.netProfitPct

  scannedPools.sort((a, b) => {
    const edgeDiff = effectiveNetEdgePct(b) - effectiveNetEdgePct(a)
    if (edgeDiff !== 0) return edgeDiff
    if (b.netProfitPct !== a.netProfitPct) return b.netProfitPct - a.netProfitPct
    return b.grossSpreadPct - a.grossSpreadPct
  })

  const top = scannedPools[0]
  const opportunitiesCount = scannedPools.filter((p) => p.meetsThreshold).length
  const anyProfitable = opportunitiesCount > 0

  const rawMinRate = Math.min(top.poolRate, top.oracleRate)
  const rawMaxRate = Math.max(top.poolRate, top.oracleRate)
  const buyPriceExact = Number(rawMinRate.toFixed(6))
  const sellPriceExact = Number(rawMaxRate.toFixed(6))
  // Preserve 6 decimals on sub-1 cross-pairs (e.g. cirBTC/WETH ~0.0318) so buy/sell never collapse;
  // keep 4 decimals on >= 1 rates for backward compatibility with existing buyPriceUsdc/sellPriceUsdc pins.
  const buyPrice = Number(rawMinRate.toFixed(rawMinRate < 1 ? 6 : 4))
  const sellPrice = Number(rawMaxRate.toFixed(rawMaxRate < 1 ? 6 : 4))
  const topBuyInPool = top.poolRate <= top.oracleRate
  const topBuyDex = topBuyInPool ? top.dexName : 'External Market Oracle (Reference)'
  const topSellDex = topBuyInPool ? 'External Market Oracle (Reference)' : top.dexName

  const topResult = reserveResults.find((r) => r.meta.address === top.poolAddress)
  const topLegacyReserves =
    topResult && topResult.reserves ? buildReserveSnapshot(topResult.meta, topResult.reserves).legacyRecord : null

  const liveOracleSummary: Record<string, number> = {}
  const oracleSymbols = isAllPools
    ? ['USDC', 'EURC', 'WETH', 'cirBTC']
    : [targetMetas[0].symbolA, targetMetas[0].symbolB]
  for (const sym of oracleSymbols) {
    const p = oraclePriceOf(livePrices, sym)
    if (p !== null) liveOracleSummary[sym] = p
  }

  const topHasLiveQuote = hasVerifiedLiveQuote(top)
  const topQuotedEdgeUsdc = topHasLiveQuote ? top.executableSwap!.quotedNetEdgeUsdc! : null
  const topQuotedEdgePct = topHasLiveQuote ? top.executableSwap!.quotedNetEdgePct! : null
  const topSlippageAbsorbsSpread =
    !anyProfitable && topQuotedEdgeUsdc !== null && topQuotedEdgePct !== null && topQuotedEdgeUsdc < 0

  const riskRegister: Array<Record<string, any>> = [
    anyProfitable
      ? {
          id: 'ARBITRAGE_OPPORTUNITY',
          category: 'OPPORTUNITY',
          severity: 'INFO',
          title: isAllPools
            ? `${opportunitiesCount}/${scannedPools.length} Pools Above Hurdle (Top: ${top.pair} · ${topHasLiveQuote ? `${topQuotedEdgePct}% net` : `${top.grossSpreadPct}% spot`})`
            : `Pool Price Divergence (${top.pair} · ${topHasLiveQuote ? `${topQuotedEdgePct}% net` : `${top.grossSpreadPct}% spot`})`,
          finding: topHasLiveQuote
            ? `Best live-quoted net edge is on ${top.pair} (${top.grossSpreadPct}% spot vs external oracle), yielding ${topQuotedEdgeUsdc} USDC (${topQuotedEdgePct}%) after AMM impact, LP fees, and ${top.estimatedGasCostUsdc} USDC Arc gas.`
            : `Largest spread is on ${top.pair} (${top.grossSpreadPct}% vs external oracle), yielding an estimated ${top.netProfitUsdc} USDC net difference (${top.netProfitPct}%) after ${top.estimatedGasCostUsdc} USDC Arc gas.`,
          evidence: {
            pair: top.pair,
            ...(top.executableSwap
              ? { fromToken: top.executableSwap.fromToken, toToken: top.executableSwap.toToken }
              : {}),
            poolsMeasuredCount: scannedPools.length,
            opportunitiesCount,
            spreadPct: top.grossSpreadPct,
            netProfitUsdc: top.netProfitUsdc,
            netProfitPct: top.netProfitPct,
            ...(topHasLiveQuote
              ? { quotedNetEdgeUsdc: topQuotedEdgeUsdc, quotedNetEdgePct: topQuotedEdgePct }
              : {}),
            grossProfitUsdc: top.grossProfitUsdc,
            gasUsdc: top.estimatedGasCostUsdc,
            buyPrice,
            sellPrice,
          },
          threshold: `Net difference >= ${minNetProfitPct}% minimum hurdle rate.`,
          remediation: `Review live quote in Swap for ${top.pair}. External oracle is a price reference, not an automated second execution venue.`,
        }
      : topSlippageAbsorbsSpread
        ? {
            id: 'SLIPPAGE_ABSORBS_SPREAD',
            category: 'EXECUTION_RISK',
            severity: topQuotedEdgePct! <= -5 ? 'HIGH' : 'MEDIUM',
            title: isAllPools
              ? `AMM Slippage Exceeds Spread Across Quoted Pools (Best: ${top.pair} · ${topQuotedEdgePct}%)`
              : `AMM Slippage Exceeds Spot Spread (${top.pair} · ${topQuotedEdgePct}%)`,
            finding: `Spot spread on ${top.pair} is ${top.grossSpreadPct}%, but live AMM curve impact, LP fees, and ${top.estimatedGasCostUsdc} USDC Arc gas produce ${topQuotedEdgeUsdc} USDC (${topQuotedEdgePct}%) net edge at ${tradeSize} USDC notional.`,
            evidence: {
              pair: top.pair,
              ...(top.executableSwap
                ? { fromToken: top.executableSwap.fromToken, toToken: top.executableSwap.toToken }
                : {}),
              poolsMeasuredCount: scannedPools.length,
              spreadPct: top.grossSpreadPct,
              quotedNetEdgeUsdc: topQuotedEdgeUsdc,
              quotedNetEdgePct: topQuotedEdgePct,
              gasUsdc: top.estimatedGasCostUsdc,
              minNetProfitPct,
            },
            threshold: `Live quoted net edge must meet or exceed ${minNetProfitPct}% and remain positive.`,
            remediation: 'Lower the trade size or inspect a deeper Arc pool before executing.',
          }
        : {
            id: 'SPREAD_BELOW_THRESHOLD',
            category: 'MARKET_STRUCTURE',
            severity: 'LOW',
            title: isAllPools
              ? `All ${scannedPools.length} Pools Within ${minNetProfitPct}% Threshold`
              : 'Pool Spread Below Hurdle Rate',
            finding: topHasLiveQuote
              ? `Best live-quoted net edge is ${topQuotedEdgePct}% (${topQuotedEdgeUsdc} USDC) on ${top.pair} from a ${top.grossSpreadPct}% spot spread, below the ${minNetProfitPct}% threshold.`
              : `Largest measured spread is ${top.grossSpreadPct}% on ${top.pair} (${top.netProfitUsdc} USDC / ${top.netProfitPct}%), below the ${minNetProfitPct}% threshold.`,
            evidence: {
              pair: top.pair,
              ...(top.executableSwap
                ? { fromToken: top.executableSwap.fromToken, toToken: top.executableSwap.toToken }
                : {}),
              poolsMeasuredCount: scannedPools.length,
              spreadPct: top.grossSpreadPct,
              netProfitUsdc: top.netProfitUsdc,
              ...(topHasLiveQuote
                ? { quotedNetEdgeUsdc: topQuotedEdgeUsdc, quotedNetEdgePct: topQuotedEdgePct }
                : {}),
              minNetProfitPct,
            },
            threshold: `Net difference must meet or exceed ${minNetProfitPct}%.`,
            remediation: 'Pools are closely aligned with external market prices; monitor until divergence widens.',
          },
  ]

  if (unavailablePools.length > 0) {
    riskRegister.push({
      id: 'PARTIAL_POOL_COVERAGE',
      category: 'DATA_QUALITY',
      severity: 'MEDIUM',
      title: `${unavailablePools.length} Pool(s) Could Not Be Measured`,
      finding: `Skipped ${unavailablePools.map((p) => p.pair).join(', ')} because reserves or oracle prices did not return.`,
      evidence: {
        measuredPools: scannedPools.length,
        skippedPools: unavailablePools.length,
      },
      threshold: 'All requested pools must return reserves and oracle prices for full coverage.',
      remediation: 'Re-run once all Arc RPC pool reads and oracle feeds recover.',
    })
  }

  const SEVERITY_ORDER: Record<string, number> = {
    CRITICAL: 0,
    HIGH: 1,
    MEDIUM: 2,
    LOW: 3,
    INFO: 4,
  }
  riskRegister.sort(
    (a, b) =>
      (SEVERITY_ORDER[String(a.severity ?? 'INFO').toUpperCase()] ?? 4) -
      (SEVERITY_ORDER[String(b.severity ?? 'INFO').toUpperCase()] ?? 4)
  )

  const actionablePayload = buildSpreadPoolSwapPayload(top)

  return {
    data: {
      status: anyProfitable ? 'OPPORTUNITY_DETECTED' : 'SPREAD_BELOW_THRESHOLD',
      timestamp: now,
      pair: isAllPools ? 'ALL_POOLS' : top.pair,
      bestPair: top.pair,
      poolsScannedCount: targetMetas.length,
      poolsMeasuredCount: scannedPools.length,
      opportunitiesCount,
      minNetProfitPct,
      tradeSizeUsdc: tradeSize,
      opportunityVerdict: top.opportunityVerdict,
      liveOraclePrices: liveOracleSummary,
      bestRoute: {
        pair: top.pair,
        quoteUnit: top.quoteUnit,
        buyDex: topBuyDex,
        buyPrice: buyPriceExact,
        buyPriceUsdc: buyPrice,
        sellDex: topSellDex,
        sellPrice: sellPriceExact,
        sellPriceUsdc: sellPrice,
        grossSpreadPct: top.grossSpreadPct,
        recommendedTradeSize: tradeSize,
        estimatedGasCostUsdc: top.estimatedGasCostUsdc,
        netProfitUsdc: top.netProfitUsdc,
        netProfitPct: top.netProfitPct,
        directionHint: top.directionHint,
        ...(top.executableSwap
          ? {
              fromToken: top.executableSwap.fromToken,
              toToken: top.executableSwap.toToken,
              amountIn: top.executableSwap.amountIn,
              expectedOutput: top.executableSwap.expectedOutput,
              quotedNetEdgeUsdc: top.executableSwap.quotedNetEdgeUsdc,
              quotedNetEdgePct: top.executableSwap.quotedNetEdgePct,
            }
          : {}),
      },
      scannedPools,
      ...(unavailablePools.length > 0 ? { unavailablePools } : {}),
      onChainReserves: topLegacyReserves,
      targetContracts: {
        pool: top.poolAddress,
        stableSwapPool: POOL_CONTRACTS.STABLE_SWAP_POOL,
        router: POOL_CONTRACTS.ARCIS_SWAP_ROUTER,
      },
      riskRegister,
    },
    actionablePayload,
  }
}

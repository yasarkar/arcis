// Compares the price an Arcis pool (or a quote from it) gives with the live market price, for every
// screen that swaps in a pool or adds liquidity to it. A pool sets its own price, so whoever traded
// last decides it, and the minimum output of a quote only protects against a later move.
//
// A large difference is a question to the user and no refusal: the Testnet pools traded 10% to 250%
// away from the market on 2027-01-01. Withdrawals are never checked.

import { formatUnits, parseUnits } from 'viem'
import { STABLE_SWAP_AMP } from '../../config/poolsConfig.js'
import { calculateStableSwapExpectedOut } from '../../utils/poolMath.js'
import { normalizeTokenSymbol, type TokenPriceMap } from '../tokenPriceService.js'

/** From this difference on the screen says so. */
export const POOL_PRICE_NOTICE_PCT = 2
/** From this difference on the user has to accept it. */
export const POOL_PRICE_CONSENT_PCT = 10
/** Below this value on one side, a small trade sets the price of the pool. */
export const MIN_POOL_SIDE_USD = 100
/** An acceptance stays valid while both prices stay within this distance. */
const ACCEPTED_DRIFT = 0.01

export type PoolPriceLevel = 'checking' | 'ok' | 'notice' | 'consent'
export type PoolPriceReason = 'deviation' | 'thin-pool' | 'no-market-price'

export interface PoolPriceCheck {
  level: PoolPriceLevel
  reason?: PoolPriceReason
  /** The pool holds too little of one token, whatever the reason above is. */
  isThin?: boolean
  /** Token A for one token B. */
  poolPrice: number
  marketPrice: number | null
  /** Signed: above zero when token B costs more here than on the market. */
  deviationPct: number | null
}

/** What the user saw when they accepted a price. */
export interface AcceptedPoolPrice {
  reason: PoolPriceReason
  poolPrice: number
  marketPrice: number | null
}

const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

/**
 * USD price from a live source only. USDC is the unit of account. The built-in fallback prices of
 * `tokenPriceService` are no reference, so pass the result of `getVerifiedLiveTokenPrices`.
 */
function verifiedUsdPrice(symbol: string, prices: TokenPriceMap): number | null {
  const key = normalizeTokenSymbol(symbol)
  if (key === 'USDC') return positive(prices.USDC) ? prices.USDC : 1
  return positive(prices[key]) ? prices[key] : null
}

/** Price of token B in token A for a very small trade, without the fee. Zero when the pool has none. */
export function poolSpotPrice(poolId: string, reserveA: number, reserveB: number): number {
  if (!positive(reserveA) || !positive(reserveB)) return 0
  const ratio = reserveA / reserveB
  // The stable curve keeps its price close to 1 while the balances drift apart.
  if (poolId !== 'usdc-eurc-stable-pool') return ratio
  const rawA = parseUnits(reserveA.toFixed(6), 6)
  const rawB = parseUnits(reserveB.toFixed(6), 6)
  const sample = (rawA < rawB ? rawA : rawB) / 1_000n
  const out = calculateStableSwapExpectedOut(sample, rawA, rawB, 0n, STABLE_SWAP_AMP)
  return out > 0n ? Number(formatUnits(sample, 6)) / Number(formatUnits(out, 6)) : ratio
}

/**
 * Judges a pool price. Returns null when there is no price to judge.
 * `worse` names the direction that costs the user something: a swap that pays more than the market
 * needs no question, while a liquidity deposit loses in both directions.
 */
export function checkPoolPrice(input: {
  symbolA: string
  symbolB: string
  poolPrice: number
  /** Undefined while the live prices are still loading. */
  prices: TokenPriceMap | undefined
  reserves?: { tokenA: number; tokenB: number }
  worse?: 'higher' | 'lower' | 'both'
}): PoolPriceCheck | null {
  const { poolPrice, prices, reserves, worse = 'both' } = input
  if (!positive(poolPrice)) return null
  if (!prices) return { level: 'checking', poolPrice, marketPrice: null, deviationPct: null }

  const usdA = verifiedUsdPrice(input.symbolA, prices)
  const usdB = verifiedUsdPrice(input.symbolB, prices)
  if (usdA === null || usdB === null) {
    return { level: 'consent', reason: 'no-market-price', poolPrice, marketPrice: null, deviationPct: null }
  }

  const marketPrice = usdB / usdA
  const deviationPct = (poolPrice / marketPrice - 1) * 100
  const isThin = Boolean(reserves && isThinPool(reserves, usdA, usdB))
  const base = { poolPrice, marketPrice, deviationPct, isThin }
  // Measured from the lower price, so half the market price counts as much as twice the price.
  const distancePct = (Math.max(poolPrice / marketPrice, marketPrice / poolPrice) - 1) * 100
  const costsTheUser = worse === 'both' || (worse === 'higher' ? deviationPct > 0 : deviationPct < 0)
  if (costsTheUser && distancePct >= POOL_PRICE_CONSENT_PCT) return { level: 'consent', reason: 'deviation', ...base }
  if (isThin) return { level: 'consent', reason: 'thin-pool', ...base }
  if (costsTheUser && distancePct >= POOL_PRICE_NOTICE_PCT) return { level: 'notice', reason: 'deviation', ...base }
  return { level: 'ok', ...base }
}

function isThinPool(reserves: { tokenA: number; tokenB: number }, usdA: number, usdB: number): boolean {
  return Math.min(reserves.tokenA * usdA, reserves.tokenB * usdB) < MIN_POOL_SIDE_USD
}

/** What to keep when the user accepts the price on the screen. */
export function acceptPoolPrice(check: PoolPriceCheck): AcceptedPoolPrice | null {
  if (check.level !== 'consent' || !check.reason) return null
  return { reason: check.reason, poolPrice: check.poolPrice, marketPrice: check.marketPrice }
}

const near = (a: number, b: number) => Math.abs(a / b - 1) <= ACCEPTED_DRIFT

/** True when the user accepted this price. Another reason or a moved price asks again. */
export function isPoolPriceAccepted(check: PoolPriceCheck, accepted: unknown): boolean {
  if (check.level !== 'consent') return false
  const given = accepted as Partial<AcceptedPoolPrice> | null | undefined
  if (!given || given.reason !== check.reason || !positive(given.poolPrice) || !near(given.poolPrice, check.poolPrice)) return false
  if (check.marketPrice === null) return given.marketPrice === null
  return positive(given.marketPrice) && near(given.marketPrice, check.marketPrice)
}

/** True while the action must wait: the prices still load, or the user has not accepted them. */
export function blocksPoolAction(check: PoolPriceCheck | null, accepted: unknown): boolean {
  if (!check) return false
  return check.level === 'checking' || (check.level === 'consent' && !isPoolPriceAccepted(check, accepted))
}

const formatPrice = (value: number) => value.toLocaleString('en-US', { maximumSignificantDigits: 6 })

/** One plain sentence or two for the screen. Empty when there is nothing to say. */
export function poolPriceMessage(check: PoolPriceCheck, symbolA: string, symbolB: string, subject: 'pool' | 'quote' = 'pool'): string {
  const price = `1 ${symbolB} = ${formatPrice(check.poolPrice)} ${symbolA}`
  if (check.reason === 'no-market-price') {
    return `No live market price is available, so the ${subject} price (${price}) cannot be compared with the market.`
  }
  if (check.reason === 'thin-pool') {
    return `This pool holds less than $${MIN_POOL_SIDE_USD} of one token. A small trade can move its price (${price}).`
  }
  if (check.reason !== 'deviation' || check.marketPrice === null || check.deviationPct === null) return ''
  const size = Math.abs(check.deviationPct)
  const side = check.deviationPct > 0 ? 'above' : 'below'
  const thin = check.isThin ? ` The pool also holds less than $${MIN_POOL_SIDE_USD} of one token.` : ''
  return `The ${subject} price (${price}) is ${size.toFixed(size < 10 ? 1 : 0)}% ${side} the live market price (${formatPrice(check.marketPrice)} ${symbolA}). You can lose this difference.${thin}`
}

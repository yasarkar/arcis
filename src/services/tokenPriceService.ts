// Multi-Tier Dynamic Token Price Oracle & Cache for Arcis and Ask Arcis Copilot
// 1. In-Memory Micro Cache (0ms) -> 2. Redis Cache (30s TTL) -> 3. Live Oracle/DEX API -> 4. Safe Static Fallback
import { redisCache } from './redisCacheService.js'
import { logger } from '../utils/logger.js'

/** Scoped logger: the Redis price cache is optional, but a failed warm-up must stay visible. */
const log = logger.createScope('tokenPriceService')

export interface TokenPriceMap {
  [symbol: string]: number
}

export const DEFAULT_TOKEN_PRICES: TokenPriceMap = {
  USDC: 1.0,
  EURC: 1.08,
  WETH: 2500.0,
  ETH: 2500.0,
  WBTC: 78500.0,
  BTC: 78500.0,
  CIRBTC: 78500.0,
  POL: 0.40,
  MATIC: 0.40,
  AVAX: 26.50,
  SOL: 145.0,
  SEI: 0.35,
  S: 0.65,
  'af-USDC': 1.0842,
  AFUSDC: 1.0842,
}

const CACHE_KEY = 'arcis:token_prices:v1'
const VERIFIED_CACHE_KEY = 'arcis:token_prices:verified:v1'
const CACHE_TTL_SECONDS = 30
const CACHE_TTL_MS = CACHE_TTL_SECONDS * 1000

let memoryCache: { prices: TokenPriceMap; timestamp: number } = {
  prices: { ...DEFAULT_TOKEN_PRICES },
  timestamp: 0,
}

let verifiedMemoryCache: { prices: TokenPriceMap; timestamp: number } = {
  prices: {},
  timestamp: 0,
}

let hasVerifiedLivePrices = false

/**
 * Returns true if prices were successfully verified from live oracles (CoinGecko/Binance/Redis)
 */
export function isLivePriceAvailable(): boolean {
  return hasVerifiedLivePrices
}

/** Test-only helper to clear module-level price caches between deterministic outage tests. */
export function resetTokenPriceCacheForTests(): void {
  memoryCache = { prices: { ...DEFAULT_TOKEN_PRICES }, timestamp: 0 }
  verifiedMemoryCache = { prices: {}, timestamp: 0 }
  hasVerifiedLivePrices = false
}

function parsePositivePrice(raw: unknown): number | null {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : null
}

function sanitizeVerifiedPriceMap(raw: unknown): TokenPriceMap {
  if (!raw || typeof raw !== 'object') return {}
  const clean: TokenPriceMap = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const parsed = parsePositivePrice(v)
    if (parsed !== null) clean[k] = parsed
  }
  return clean
}

/**
 * Fetches ONLY symbol prices explicitly returned by live upstreams (CoinGecko, then Binance fallback).
 * Never merges `DEFAULT_TOKEN_PRICES` into the verified map, so partial/outage responses fail closed.
 */
async function fetchVerifiedLivePricesFromUpstreams(now: number): Promise<TokenPriceMap> {
  const verified: TokenPriceMap = {}
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 2500)

  const coingeckoUrl =
    'https://api.coingecko.com/api/v3/simple/price?ids=ethereum,bitcoin,euro-coin,usd-coin,polygon-ecosystem-token,avalanche-2,solana,sei-network,sonic-3&vs_currencies=usd'

  try {
    try {
      console.log('[LivePriceOracle] 🌐 Outgoing Live Price Request (CoinGecko):', {
        url: coingeckoUrl,
        method: 'GET',
        timestamp: new Date().toISOString(),
      })

      const res = await fetch(coingeckoUrl, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      })

      if (res.ok) {
        const data = await res.json()
        console.log('[LivePriceOracle] 📥 Incoming Live Price Response (CoinGecko):', {
          status: res.status,
          data,
        })
        const eth = parsePositivePrice(data?.ethereum?.usd)
        const btc = parsePositivePrice(data?.bitcoin?.usd)
        const eurc = parsePositivePrice(data?.['euro-coin']?.usd)
        const usdc = parsePositivePrice(data?.['usd-coin']?.usd)
        const pol = parsePositivePrice(data?.['polygon-ecosystem-token']?.usd)
        const avax = parsePositivePrice(data?.['avalanche-2']?.usd)
        const sol = parsePositivePrice(data?.solana?.usd)
        const sei = parsePositivePrice(data?.['sei-network']?.usd)
        const sonic = parsePositivePrice(data?.['sonic-3']?.usd)

        if (usdc !== null) verified.USDC = usdc
        if (eurc !== null) verified.EURC = eurc
        if (eth !== null) {
          verified.WETH = eth
          verified.ETH = eth
        }
        if (btc !== null) {
          verified.WBTC = btc
          verified.BTC = btc
          verified.CIRBTC = btc
        }
        if (pol !== null) {
          verified.POL = pol
          verified.MATIC = pol
        }
        if (avax !== null) verified.AVAX = avax
        if (sol !== null) verified.SOL = sol
        if (sei !== null) verified.SEI = sei
        if (sonic !== null) verified.S = sonic
      } else {
        console.warn('[LivePriceOracle] ⚠️ CoinGecko returned non-OK status:', res.status)
      }
    } catch (cgErr) {
      console.warn('[LivePriceOracle] ⚠️ CoinGecko request failed or timed out:', cgErr)
    }

    // Secondary fallback: Binance Public Ticker if CoinGecko returned no live prices.
    // Only symbols actually returned by Binance are marked verified (EURC/USDC stay unverified).
    if (Object.keys(verified).length === 0) {
      try {
        console.log('[LivePriceOracle] 🌐 Outgoing Fallback Request (Binance Ticker):', {
          symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'AVAXUSDT'],
          timestamp: new Date().toISOString(),
        })
        const [binanceBtc, binanceEth, binanceSol, binanceAvax] = await Promise.all([
          fetch('https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT', { signal: controller.signal }).then((r) => r.json()).catch(() => null),
          fetch('https://api.binance.com/api/v3/ticker/price?symbol=ETHUSDT', { signal: controller.signal }).then((r) => r.json()).catch(() => null),
          fetch('https://api.binance.com/api/v3/ticker/price?symbol=SOLUSDT', { signal: controller.signal }).then((r) => r.json()).catch(() => null),
          fetch('https://api.binance.com/api/v3/ticker/price?symbol=AVAXUSDT', { signal: controller.signal }).then((r) => r.json()).catch(() => null),
        ])
        console.log('[LivePriceOracle] 📥 Incoming Fallback Response (Binance):', {
          BTCUSDT: binanceBtc,
          ETHUSDT: binanceEth,
          SOLUSDT: binanceSol,
          AVAXUSDT: binanceAvax,
        })
        const btc = parsePositivePrice(binanceBtc?.price)
        const eth = parsePositivePrice(binanceEth?.price)
        const sol = parsePositivePrice(binanceSol?.price)
        const avax = parsePositivePrice(binanceAvax?.price)
        if (btc !== null) {
          verified.WBTC = btc
          verified.BTC = btc
          verified.CIRBTC = btc
        }
        if (eth !== null) {
          verified.WETH = eth
          verified.ETH = eth
        }
        if (sol !== null) verified.SOL = sol
        if (avax !== null) verified.AVAX = avax
      } catch (binanceErr) {
        console.warn('[LivePriceOracle] ⚠️ Binance fallback request failed:', binanceErr)
      }
    }
  } finally {
    clearTimeout(timeoutId)
  }

  if (Object.keys(verified).length > 0) {
    hasVerifiedLivePrices = true
    const livePrices: TokenPriceMap = {
      ...DEFAULT_TOKEN_PRICES,
      ...verified,
    }
    verifiedMemoryCache = { prices: verified, timestamp: now }
    memoryCache = { prices: livePrices, timestamp: now }

    console.log('[LivePriceOracle] ✅ Successfully resolved live token prices:', livePrices)

    // Persist both verified-only and merged views to Redis asynchronously.
    redisCache
      .set(VERIFIED_CACHE_KEY, verified, CACHE_TTL_SECONDS)
      .catch((err) => log.debug('Verified live token prices could not be cached in Redis; they remain in-memory.', err))
    redisCache
      .set(CACHE_KEY, livePrices, CACHE_TTL_SECONDS)
      .catch((err) => log.debug('Live token prices could not be cached in Redis; they remain in the in-memory cache.', err))
  }

  return verified
}

/**
 * Fail-closed live oracle lookup for paid financial analytics (e.g. x402 Pool Spread Scanner).
 * Returns ONLY symbols actually verified from live upstreams or the verified Redis cache.
 * Never returns `DEFAULT_TOKEN_PRICES` or expired stale entries when live feeds fail.
 */
export async function getVerifiedLiveTokenPrices(): Promise<TokenPriceMap> {
  const now = Date.now()

  // 1. Fresh verified in-memory cache
  if (now - verifiedMemoryCache.timestamp < CACHE_TTL_MS && Object.keys(verifiedMemoryCache.prices).length > 0) {
    return { ...verifiedMemoryCache.prices }
  }

  // 2. Verified Redis cache (never reads the merged fallback cache key)
  try {
    const cached = await redisCache.get<TokenPriceMap>(VERIFIED_CACHE_KEY)
    const clean = sanitizeVerifiedPriceMap(cached)
    if (Object.keys(clean).length > 0) {
      hasVerifiedLivePrices = true
      verifiedMemoryCache = { prices: clean, timestamp: now }
      memoryCache = { prices: { ...DEFAULT_TOKEN_PRICES, ...clean }, timestamp: now }
      return { ...clean }
    }
  } catch (err) {
    console.warn('[tokenPriceService] Verified Redis cache lookup error:', err)
  }

  // 3. Live upstream fetch (returns {} on outage; never falls back to static defaults)
  try {
    return await fetchVerifiedLivePricesFromUpstreams(now)
  } catch (err) {
    console.warn('[tokenPriceService] Verified live price fetch failed (fail-closed):', err)
    return {}
  }
}

/**
 * Normalizes token symbol strings for consistent lookup (e.g. "ETH" -> "WETH", "BTC" -> "WBTC")
 */
export function normalizeTokenSymbol(symbol: string): string {
  const s = (symbol || '').toUpperCase().trim()
  if (s === 'ETH') return 'WETH'
  if (s === 'MATIC') return 'POL'
  if (s === 'BTC' || s === 'CIRBTC') return 'CIRBTC'
  if (s === 'AFUSDC' || s === 'AF-USDC') return 'af-USDC'
  return s || 'USDC'
}

/**
 * Fetches live token prices using multi-tiered caching:
 * Tier 1: In-memory cache (<1ms)
 * Tier 2: Redis distributed cache (30s TTL)
 * Tier 3: Public CoinGecko Simple Price API (with Binance fallback)
 * Tier 4: Built-in safe fallback prices
 */
export async function getLiveTokenPrices(): Promise<TokenPriceMap> {
  const now = Date.now()

  // 1. In-Memory Cache Check
  if (now - memoryCache.timestamp < CACHE_TTL_MS) {
    return memoryCache.prices
  }

  // 2. Redis Cache Check
  try {
    const cached = await redisCache.get<TokenPriceMap>(CACHE_KEY)
    if (cached && typeof cached === 'object') {
      hasVerifiedLivePrices = true
      memoryCache = {
        prices: { ...DEFAULT_TOKEN_PRICES, ...cached },
        timestamp: now,
      }
      return memoryCache.prices
    }
  } catch (err) {
    console.warn('[tokenPriceService] Redis cache lookup error:', err)
  }

  // 3. Live Price Fetch (CoinGecko Simple Price with Binance fallback)
  try {
    const verified = await fetchVerifiedLivePricesFromUpstreams(now)
    if (Object.keys(verified).length > 0) {
      return memoryCache.prices
    }
  } catch (err) {
    console.warn('[tokenPriceService] Live price fetch failed, falling back to safe cache:', err)
  }

  // 4. Return existing memory cache or default fallback
  return memoryCache.prices || DEFAULT_TOKEN_PRICES
}

/**
 * Synchronous fast getter for cached price
 */
export function getCachedTokenPrice(symbol: string): number {
  const norm = normalizeTokenSymbol(symbol)
  return memoryCache.prices[norm] ?? DEFAULT_TOKEN_PRICES[norm] ?? 1.0
}

/**
 * Strict price getter: returns a verified positive USD price or null when the token has no
 * known price at all (instead of silently pretending every token is worth $1).
 */
export function getUsdPriceOrNull(symbol: string): number | null {
  const norm = normalizeTokenSymbol(symbol)
  const price = memoryCache.prices[norm] ?? DEFAULT_TOKEN_PRICES[norm] ?? null
  return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null
}

/**
 * Conservative USD ceiling applied to tokens with no known price. Session spend ceilings
 * must fail closed: an unpriceable token is valued so high that any spend exceeds the
 * ceiling, instead of being counted 1:1 and bypassing the limit.
 */
export const UNPRICED_TOKEN_USD_CEILING = 1_000_000

/**
 * Converts a token amount into its USD value using the live price cache (with safe static
 * fallbacks). Session budgets/limits are denominated in USD, so a non-stable token such as cirBTC
 * must be valued rather than counted 1:1 — otherwise 1 cirBTC (~$84k) would count as 1 USDC
 * against the spending ceiling.
 */
export function tokenAmountToUsd(tokenSymbol: string, amount: number): number {
  const safeAmount = Number.isFinite(amount) ? amount : 0
  const sym = (tokenSymbol || 'USDC').toUpperCase()
  if (sym === 'USDC') return safeAmount
  const price = getUsdPriceOrNull(tokenSymbol)
  if (price === null) {
    // Fail closed: never value an unknown/zero-price token 1:1 in USD.
    return safeAmount * UNPRICED_TOKEN_USD_CEILING
  }
  return safeAmount * price
}

/**
 * Calculates conversion output and exchange rate for given pair and amount
 */
export function calculateTokenConversion(
  fromToken: string,
  toToken: string,
  amount: number,
  prices: TokenPriceMap = memoryCache.prices
): { estimatedOut: number; rate: number; fromPrice: number; toPrice: number } {
  const fromNorm = normalizeTokenSymbol(fromToken)
  const toNorm = normalizeTokenSymbol(toToken)

  const fromPrice = prices[fromNorm] ?? DEFAULT_TOKEN_PRICES[fromNorm] ?? 1.0
  const toPrice = prices[toNorm] ?? DEFAULT_TOKEN_PRICES[toNorm] ?? 1.0

  const rate = toPrice > 0 ? fromPrice / toPrice : 1.0
  const estimatedOut = Number((amount * rate).toFixed(4))

  return {
    estimatedOut,
    rate: Number(rate.toFixed(6)),
    fromPrice,
    toPrice,
  }
}

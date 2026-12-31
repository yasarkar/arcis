// Multi-Tier Dynamic Token Price Oracle & Cache for Arcis and Ask Arcis Copilot
import { MAINNET_NETWORKS } from '../config/networks/mainnetNetworks.js'
import { redisCache } from './redisCacheService.js'
import { logger } from '../utils/logger.js'

/** Scoped logger: the browser price cache is optional, but a failed warm-up must stay visible. */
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

const CACHE_KEY = 'arcis:token_prices:browser:v1'
const VERIFIED_CACHE_KEY = 'arcis:token_prices:verified:v1'
const LAST_KNOWN_CACHE_KEY = 'arcis:token_prices:last_known:v1'
const CACHE_TTL_SECONDS = 30
const CACHE_TTL_MS = CACHE_TTL_SECONDS * 1000
const LAST_KNOWN_TTL_SECONDS = 24 * 60 * 60
const LAST_KNOWN_TTL_MS = LAST_KNOWN_TTL_SECONDS * 1000

export type PriceSourceKind = 'live_oracle' | 'redis_snapshot' | 'onchain_spot' | 'static_fallback'

export interface PriceFeedStatus {
  source: PriceSourceKind
  provider?: string
  snapshotUpdatedAt?: number
}

interface LastKnownSnapshot {
  prices: TokenPriceMap
  updatedAt: number
  provider?: string
}

let memoryCache: { prices: TokenPriceMap; timestamp: number } = {
  prices: { ...DEFAULT_TOKEN_PRICES },
  timestamp: 0,
}

let verifiedMemoryCache: { prices: TokenPriceMap; timestamp: number } = {
  prices: {},
  timestamp: 0,
}

let lastKnownSnapshot: LastKnownSnapshot | null = null
let hasVerifiedLivePrices = false
let currentPriceFeedStatus: PriceFeedStatus = { source: 'static_fallback' }

/**
 * Returns true if prices were successfully verified from live oracles (CoinGecko/DeFiLlama/Binance)
 */
export function isLivePriceAvailable(): boolean {
  return hasVerifiedLivePrices
}

/**
 * Returns the active price-feed source metadata so UI cards can disclose snapshot/fallback usage.
 */
export function getPriceFeedStatus(): PriceFeedStatus {
  return { ...currentPriceFeedStatus }
}

/** Test-only helper to clear module-level price caches between deterministic outage tests. */
export function resetTokenPriceCacheForTests(): void {
  memoryCache = { prices: { ...DEFAULT_TOKEN_PRICES }, timestamp: 0 }
  verifiedMemoryCache = { prices: {}, timestamp: 0 }
  lastKnownSnapshot = null
  hasVerifiedLivePrices = false
  currentPriceFeedStatus = { source: 'static_fallback' }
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
  const defillamaUrl =
    'https://coins.llama.fi/prices/current/coingecko:usd-coin,coingecko:euro-coin,coingecko:ethereum,coingecko:bitcoin,coingecko:polygon-ecosystem-token,coingecko:avalanche-2,coingecko:solana,coingecko:sei-network,coingecko:sonic-3'

  const providersUsed: string[] = []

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
        if (Object.keys(verified).length > 0) providersUsed.push('CoinGecko')
      } else {
        console.warn('[LivePriceOracle] ⚠️ CoinGecko returned non-OK status:', res.status)
      }
    } catch (cgErr) {
      console.warn('[LivePriceOracle] ⚠️ CoinGecko request failed or timed out:', cgErr)
    }

    // Secondary fallback: DeFiLlama Coins API (covers EURC, USDC, WETH, BTC without API key)
    const missingCoreSymbol =
      verified.USDC === undefined ||
      verified.EURC === undefined ||
      verified.WETH === undefined ||
      verified.CIRBTC === undefined

    if (missingCoreSymbol) {
      try {
        const llamaRes = await fetch(defillamaUrl, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        })
        if (llamaRes.ok) {
          const llamaData = await llamaRes.json()
          const coins = llamaData?.coins || {}
          let llamaAdded = false
          const fill = (key: string, assign: (price: number) => void) => {
            const p = parsePositivePrice(coins[key]?.price)
            if (p !== null) {
              assign(p)
              llamaAdded = true
            }
          }
          if (verified.USDC === undefined) fill('coingecko:usd-coin', (p) => { verified.USDC = p })
          if (verified.EURC === undefined) fill('coingecko:euro-coin', (p) => { verified.EURC = p })
          if (verified.WETH === undefined) fill('coingecko:ethereum', (p) => { verified.WETH = p; verified.ETH = p })
          if (verified.CIRBTC === undefined) fill('coingecko:bitcoin', (p) => { verified.WBTC = p; verified.BTC = p; verified.CIRBTC = p })
          if (verified.POL === undefined) fill('coingecko:polygon-ecosystem-token', (p) => { verified.POL = p; verified.MATIC = p })
          if (verified.AVAX === undefined) fill('coingecko:avalanche-2', (p) => { verified.AVAX = p })
          if (verified.SOL === undefined) fill('coingecko:solana', (p) => { verified.SOL = p })
          if (verified.SEI === undefined) fill('coingecko:sei-network', (p) => { verified.SEI = p })
          if (verified.S === undefined) fill('coingecko:sonic-3', (p) => { verified.S = p })
          if (llamaAdded) providersUsed.push('DeFiLlama')
        }
      } catch (llamaErr) {
        console.warn('[LivePriceOracle] ⚠️ DeFiLlama fallback request failed:', llamaErr)
      }
    }

    // Tertiary fallback: Binance Public Ticker if still missing live prices.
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
        if (Object.keys(verified).length > 0) providersUsed.push('Binance')
      } catch (binanceErr) {
        console.warn('[LivePriceOracle] ⚠️ Binance fallback request failed:', binanceErr)
      }
    }
  } finally {
    clearTimeout(timeoutId)
  }

  if (Object.keys(verified).length > 0) {
    const providerLabel = providersUsed.join(' + ') || 'Live Oracle'
    hasVerifiedLivePrices = true
    currentPriceFeedStatus = { source: 'live_oracle', provider: providerLabel }
    const livePrices: TokenPriceMap = {
      ...DEFAULT_TOKEN_PRICES,
      ...verified,
    }
    verifiedMemoryCache = { prices: verified, timestamp: now }
    memoryCache = { prices: livePrices, timestamp: now }
    lastKnownSnapshot = { prices: verified, updatedAt: now, provider: providerLabel }

    console.log('[LivePriceOracle] ✅ Successfully resolved live token prices:', livePrices)

    // Persist verified, merged, and timestamped 24h last-known-good views to browser memory.
    redisCache
      .set(VERIFIED_CACHE_KEY, verified, CACHE_TTL_SECONDS)
      .catch((err) => log.debug('Verified live token prices could not be cached in browser memory; they remain in-memory.', err))
    redisCache
      .set(CACHE_KEY, livePrices, CACHE_TTL_SECONDS)
      .catch((err) => log.debug('Live token prices could not be cached in browser memory; they remain in the in-memory cache.', err))
    redisCache
      .set(LAST_KNOWN_CACHE_KEY, lastKnownSnapshot, LAST_KNOWN_TTL_SECONDS)
      .catch((err) => log.debug('Timestamped price snapshot could not be persisted to browser memory.', err))
  }

  return verified
}

/**
 * Fail-closed live oracle lookup for paid financial analytics (e.g. x402 Pool Spread Scanner).
 * Returns ONLY symbols actually verified from live upstreams or the verified browser cache.
 * Never returns `DEFAULT_TOKEN_PRICES` or expired stale entries when live feeds fail.
 */
export async function getVerifiedLiveTokenPrices(): Promise<TokenPriceMap> {
  const now = Date.now()

  // 1. Fresh verified in-memory cache
  if (now - verifiedMemoryCache.timestamp < CACHE_TTL_MS && Object.keys(verifiedMemoryCache.prices).length > 0) {
    return { ...verifiedMemoryCache.prices }
  }

  // 2. Verified browser cache (never reads the merged fallback cache key)
  try {
    const cached = await redisCache.get<TokenPriceMap>(VERIFIED_CACHE_KEY)
    const clean = sanitizeVerifiedPriceMap(cached)
    if (Object.keys(clean).length > 0) {
      hasVerifiedLivePrices = true
      currentPriceFeedStatus = { source: 'live_oracle', provider: 'Browser price cache' }
      verifiedMemoryCache = { prices: clean, timestamp: now }
      memoryCache = { prices: { ...DEFAULT_TOKEN_PRICES, ...clean }, timestamp: now }
      return { ...clean }
    }
  } catch (err) {
    console.warn('[tokenPriceService] Verified browser cache lookup error:', err)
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
 * Tier 2: browser cache (30s TTL)
 * Tier 3: Public CoinGecko Simple Price API (with Binance fallback)
 * Tier 4: Built-in safe fallback prices
 */
export interface ArcPrice {
  symbol: string
  address: string
  chainId: number
  price: number | null
  timestamp?: number
  source?: string
  fresh: boolean
}

export async function fetchArcPrices(signal?: AbortSignal, refresh = false): Promise<ArcPrice[]> {
  const params = new URLSearchParams({ key: 'arcis:token_prices:v1', chain: 'Arc' })
  if (refresh) params.set('refresh', 'true')
  const res = await fetch('/api/cache?' + params, { signal: signal ?? AbortSignal.timeout(6000), cache: 'no-store' })
  if (!res.ok) throw new Error('Arc prices unavailable.')
  const json = await res.json()
  if (!json.success || !Array.isArray(json.prices)) throw new Error('Invalid Arc prices.')
  return json.prices.filter((p: ArcPrice) =>
    p.chainId === 5042 && typeof p.address === 'string' &&
    MAINNET_NETWORKS.Arc.tokens[p.symbol]?.toLowerCase() === p.address.toLowerCase())
}

export function freshArcPrices(prices: ArcPrice[], now = Date.now()): TokenPriceMap {
  const live: TokenPriceMap = {}
  for (const p of prices) {
    if (p.fresh && p.source && p.timestamp && now >= p.timestamp && now - p.timestamp <= 300_000 &&
        p.price != null && Number.isFinite(p.price) && p.price > 0) {
      live[p.symbol.toUpperCase()] = p.price
    }
  }
  return live
}

export async function getLiveTokenPrices(chain?: 'Arc'): Promise<TokenPriceMap> {
  if (chain === 'Arc') return freshArcPrices(await fetchArcPrices())
  const now = Date.now()

  // 1. In-Memory Cache Check
  if (now - memoryCache.timestamp < CACHE_TTL_MS) {
    return memoryCache.prices
  }

  // 2. Browser cache Check (fresh 30s cache)
  try {
    const cached = await redisCache.get<TokenPriceMap>(CACHE_KEY)
    if (cached && typeof cached === 'object') {
      hasVerifiedLivePrices = true
      currentPriceFeedStatus = { source: 'live_oracle', provider: 'Browser price cache' }
      memoryCache = {
        prices: { ...DEFAULT_TOKEN_PRICES, ...cached },
        timestamp: now,
      }
      return memoryCache.prices
    }
  } catch (err) {
    console.warn('[tokenPriceService] browser cache lookup error:', err)
  }

  // 3. Live Price Fetch (CoinGecko -> DeFiLlama -> Binance)
  try {
    const verified = await fetchVerifiedLivePricesFromUpstreams(now)
    if (Object.keys(verified).length > 0) {
      return memoryCache.prices
    }
  } catch (err) {
    console.warn('[tokenPriceService] Live price fetch failed, checking timestamped snapshot:', err)
  }

  // 4. Timestamped Last-Known-Good browser snapshot (max 24h old; never treated as fresh verified live)
  hasVerifiedLivePrices = false
  try {
    const storedSnapshot = await redisCache.get<LastKnownSnapshot>(LAST_KNOWN_CACHE_KEY)
    const candidate = storedSnapshot && typeof storedSnapshot === 'object' ? storedSnapshot : lastKnownSnapshot
    if (candidate && typeof candidate.updatedAt === 'number' && now - candidate.updatedAt <= LAST_KNOWN_TTL_MS) {
      const clean = sanitizeVerifiedPriceMap(candidate.prices)
      if (Object.keys(clean).length > 0) {
        lastKnownSnapshot = { prices: clean, updatedAt: candidate.updatedAt, provider: candidate.provider }
        currentPriceFeedStatus = {
          source: 'redis_snapshot',
          provider: candidate.provider,
          snapshotUpdatedAt: candidate.updatedAt,
        }
        memoryCache = { prices: { ...DEFAULT_TOKEN_PRICES, ...clean }, timestamp: now }
        return memoryCache.prices
      }
    }
  } catch (err) {
    console.warn('[tokenPriceService] Timestamped snapshot lookup error:', err)
  }

  // 5. Fallback to last in-memory snapshot or static defaults
  if (lastKnownSnapshot && now - lastKnownSnapshot.updatedAt <= LAST_KNOWN_TTL_MS) {
    currentPriceFeedStatus = {
      source: 'redis_snapshot',
      provider: lastKnownSnapshot.provider,
      snapshotUpdatedAt: lastKnownSnapshot.updatedAt,
    }
    return { ...DEFAULT_TOKEN_PRICES, ...lastKnownSnapshot.prices }
  }

  currentPriceFeedStatus = { source: 'static_fallback' }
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
 * Synchronous snapshot of the latest in-memory token price map (with static
 * fallbacks for symbols not yet fetched). Used when stamping `usdValueAtTx`.
 */
export function getCachedTokenPriceMap(): TokenPriceMap {
  return { ...DEFAULT_TOKEN_PRICES, ...memoryCache.prices }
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

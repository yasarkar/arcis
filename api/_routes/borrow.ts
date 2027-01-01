import { poolImageUrl } from '../../src/utils/poolImageUrl.js'
import { collectPages, morphoPages } from '../_utils/defiPages.js'
import { BoundedMap, defiFetch, incomplete, forced, isIncomplete } from '../_utils/defiRead.js'
import { tokenPrice } from '../_utils/defiPrices.js'
import { catalog, limitPoolRequest, privateResponse } from '../_utils/defiCatalog.js'
// api/borrow.ts
// Server-side read/preview proxy for Circle App Kit Borrow (Arc Mainnet Morpho markets),
// enriched with Morpho Core REST metadata (6h/7d rates, total/reallocatable liquidity,
// total collateral, trusted-by curators, token logos & USD prices).

import { isStalePendingLoan, isUnmatchedPendingCircleLoan, isVerifiedZeroMorphoPosition, mergeLoans } from '../../src/services/loanIdentity.js'
import { AppKit } from '@circle-fin/app-kit'
import { previewBorrowHealth, fetchAaveBorrowMarkets, fetchAaveExecutionPlan, fetchAaveUserPositions } from '../_utils/aaveV4.js'
import { apiError, apiSuccess } from '../_utils/apiResponse.js'

const MORPHO_META_CACHE_TTL_MS = 6 * 60 * 60 * 1000 // Immutable market metadata & curators
const MORPHO_TRUSTED_CACHE_TTL_MS = 10 * 60 * 1000 // Vault-to-market allocations
const MORPHO_DYNAMIC_CACHE_TTL_MS = 30 * 1000 // Market state & liquidity (aligned with sharedRead 30s TTL)
const MORPHO_RATES_CACHE_TTL_MS = 5 * 60 * 1000 // Rolling APY averages, collateral sum & prices
const MORPHO_STALE_LIMIT_MS = 15 * 60 * 1000 // Oldest value kept when a new read fails
const MORPHO_TOKEN_CACHE_TTL_MS = 24 * 60 * 60 * 1000 // Immutable token symbol, decimals & logo
const MORPHO_REST_ORIGIN = 'https://api.morpho.org'
const CIRCLE_BORROW_API_ORIGIN = 'https://api.circle.com'
const CIRCLE_API_CHAIN: Record<string, string> = { Arc: 'ARC', Arc_Testnet: 'ARC-TESTNET' }
const MAX_BORROW_POSITIONS_PAGES = 10
const MAX_WALLET_POSITIONS = 50 // Each one costs several provider reads
const ALLOWED_CHAINS = new Set(['Arc', 'Arc_Testnet'])
const MORPHO_CHAIN_ID: Record<string, number> = { Arc: 5042 }

interface CachedMarketsEntry {
  markets: unknown[]
  fetchedAt: number
}

interface MorphoMarketMeta {
  oracleAddress: string | null
  irmAddress: string | null
  creationTimestamp: number | null
}

interface MorphoCuratorInfo {
  name: string
  imageUrl: string | null
  verified: boolean
}

interface MorphoTokenInfo {
  symbol: string
  decimals: number | null
  logoUri: string | null
}


interface MorphoMarketCuratorTrust {
  name: string
  imageUrl: string | null
  verified: boolean
  vaultCount: number
  allocatedAssetsRaw: bigint
}

interface MorphoDynamicEntry {
  marketLiquidityRaw: bigint | null
  reallocatableLiquidityRaw: bigint | null
  totalCollateralRaw: bigint | null
  borrowRate6h: number | null
  borrowRate24h: number | null
  borrowRate7d: number | null
  borrowRate30d: number | null
  lendRate6h: number | null
  lendRate24h: number | null
  lendRate7d: number | null
  lendRate30d: number | null
  fetchedAt: number
  ratesFetchedAt: number
}

const marketCache = new BoundedMap<string, CachedMarketsEntry>()
const morphoMarketMetaCache = new BoundedMap<string, { byMarketId: Map<string, MorphoMarketMeta>; fetchedAt: number }>()
const morphoCuratorCache = new BoundedMap<string, { byAddress: Map<string, MorphoCuratorInfo>; fetchedAt: number }>()
const morphoTrustedCache = new BoundedMap<string, { byMarketId: Map<string, MorphoMarketCuratorTrust[]>; fetchedAt: number }>()
const morphoTokenCache = new BoundedMap<string, { info: MorphoTokenInfo; fetchedAt: number }>()
const morphoDynamicCache = new BoundedMap<string, MorphoDynamicEntry>()
let sharedKit: AppKit | null = null

function getKit(): AppKit {
  if (!sharedKit) {
    sharedKit = new AppKit()
  }
  return sharedKit
}

function toNullableFinite(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const n = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(n) ? n : null
}

function parseBigIntSafe(raw: unknown, signed = false): bigint | null {
  if (raw === null || raw === undefined || raw === '') return null
  try {
    if (!/^-?\d+$/.test(String(raw)) || (typeof raw === 'number' && !Number.isSafeInteger(raw))) return null
    const value = BigInt(String(raw))
    return signed || value >= 0n ? value : null
  } catch {
    return null
  }
}

function bigIntToDecimalNumber(raw: bigint | null, decimals: number): number | null {
  if (raw === null || !Number.isInteger(decimals) || decimals < 0) return null
  if (decimals === 0) return Number(raw)
  const str = raw.toString()
  if (str.length <= decimals) {
    const padded = str.padStart(decimals, '0')
    const n = Number(`0.${padded}`)
    return Number.isFinite(n) ? n : null
  }
  const intPart = str.slice(0, str.length - decimals)
  const fracPart = str.slice(str.length - decimals, str.length - decimals + 8)
  const n = Number(`${intPart}.${fracPart}`)
  return Number.isFinite(n) ? n : null
}

function formatBigIntUnits(raw: bigint, decimals: number): string {
  const negative = raw < 0n
  const abs = negative ? -raw : raw
  if (decimals <= 0) return `${negative ? '-' : ''}${abs.toString()}`
  const base = 10n ** BigInt(decimals)
  const whole = abs / base
  const frac = (abs % base).toString().padStart(decimals, '0').replace(/0+$/, '')
  return `${negative ? '-' : ''}${whole.toString()}${frac ? `.${frac}` : ''}`
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIdx = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIdx < items.length) {
      const i = nextIdx
      nextIdx += 1
      results[i] = await fn(items[i])
    }
  })
  await Promise.all(workers)
  return results
}

/** `complete`: every listed market was read, so a market missing from the map is not listed. */
async function getMorphoMarketMetaMap(
  chain: string
): Promise<{ byMarketId: Map<string, MorphoMarketMeta>; complete: boolean }> {
  const chainId = MORPHO_CHAIN_ID[chain]
  if (!chainId) return { byMarketId: new Map(), complete: false }

  const now = Date.now()
  const cached = morphoMarketMetaCache.get(chain)
  if (!forced() && cached && now - cached.fetchedAt < MORPHO_META_CACHE_TTL_MS) {
    return { byMarketId: cached.byMarketId, complete: true }
  }

  const byMarketId = new Map<string, MorphoMarketMeta>()
  try {
    const result = await morphoPages<{
      market_id?: string
      oracle_address?: string | null
      irm_address?: string | null
      creation_timestamp?: number | string | null
    }>('/v0/blue/markets', {
      chain_id: String(chainId), listed: 'true', limit: '50',
    })
    if (!result.complete && cached) return { byMarketId: cached.byMarketId, complete: false }
    for (const row of result.rows) {
      const id = String(row?.market_id || '').trim().toLowerCase()
      if (!/^0x[a-f0-9]{64}$/.test(id)) continue
      const oracleRaw = String(row?.oracle_address || '').trim()
      const irmRaw = String(row?.irm_address || '').trim()
      const tsNum = Number(row?.creation_timestamp)
      byMarketId.set(id, {
        oracleAddress: /^0x[a-fA-F0-9]{40}$/.test(oracleRaw) ? oracleRaw : null,
        irmAddress: /^0x[a-fA-F0-9]{40}$/.test(irmRaw) ? irmRaw : null,
        creationTimestamp: Number.isFinite(tsNum) && tsNum > 0 ? Math.floor(tsNum) : null,
      })
    }
    if (!byMarketId.size) throw new Error('Empty Morpho market metadata.')
    if (result.complete) {
      morphoMarketMetaCache.set(chain, { byMarketId, fetchedAt: now })
      return { byMarketId, complete: true }
    }
  } catch {
    incomplete('Morpho')
    if (cached) return { byMarketId: cached.byMarketId, complete: false }
  }
  return { byMarketId, complete: false }
}

async function getMorphoCuratorsByAddress(chain: string): Promise<Map<string, MorphoCuratorInfo>> {
  const chainId = MORPHO_CHAIN_ID[chain]
  if (!chainId) return new Map()

  const now = Date.now()
  const cached = morphoCuratorCache.get(chain)
  if (!forced() && cached && now - cached.fetchedAt < MORPHO_META_CACHE_TTL_MS) {
    return cached.byAddress
  }

  const byAddress = new Map<string, MorphoCuratorInfo>()
  try {
    const result = await morphoPages<{
      name?: string
      image_url?: string | null
      verified?: boolean
      addresses?: Array<{ chain_id?: number; curator_address?: string }>
    }>('/v0/curators', {
      chain_ids: String(chainId), limit: '100',
    })
    if (!result.complete) throw new Error('Incomplete curator list.')
    for (const row of result.rows) {
      const name = String(row?.name || '').trim()
      if (!name) continue
      const info: MorphoCuratorInfo = {
        name,
        imageUrl: poolImageUrl(row?.image_url),
        verified: Boolean(row?.verified),
      }
      for (const a of Array.isArray(row?.addresses) ? row.addresses : []) {
        if (a?.chain_id !== chainId) continue
        const addr = String(a?.curator_address || '').trim().toLowerCase()
        if (/^0x[a-f0-9]{40}$/.test(addr)) byAddress.set(addr, info)
      }
    }
    if (byAddress.size > 0) {
      morphoCuratorCache.set(chain, { byAddress, fetchedAt: now })
    }
  } catch {
    incomplete('Morpho')
    if (cached) return cached.byAddress
  }
  return byAddress
}

async function getMorphoTrustedByMarketMap(
  chain: string,
  curatorsByAddress: Map<string, MorphoCuratorInfo>
): Promise<Map<string, MorphoMarketCuratorTrust[]>> {
  const chainId = MORPHO_CHAIN_ID[chain]
  if (!chainId) return new Map()

  const now = Date.now()
  const cached = morphoTrustedCache.get(chain)
  if (!forced() && cached && now - cached.fetchedAt < MORPHO_TRUSTED_CACHE_TTL_MS) {
    return cached.byMarketId
  }

  const byMarketAndCurator = new Map<string, Map<string, MorphoMarketCuratorTrust>>()
  try {
    const { rows: vaults, complete } = await morphoPages<{
      vault_address?: string
      curator?: string
      owner?: string
    }>('/v0/vaults-v2', { chain_ids: String(chainId), limit: '50' })
    if (!complete) return cached?.byMarketId ?? new Map()
    let partial = false

    await mapWithConcurrency(vaults, 5, async (vault) => {
      const addr = String(vault?.vault_address || '').trim().toLowerCase()
      if (!/^0x[a-f0-9]{40}$/.test(addr)) return
      const curatorAddr = String(vault?.curator || '').trim().toLowerCase()
      const ownerAddr = String(vault?.owner || '').trim().toLowerCase()
      const curatorInfo = curatorsByAddress.get(curatorAddr) ?? curatorsByAddress.get(ownerAddr)
      if (!curatorInfo) return

      try {
        const allocRes = await defiFetch(
          `${MORPHO_REST_ORIGIN}/v0/vaults-v2/${chainId}:${addr}/allocations`,
          { signal: AbortSignal.timeout(4_000) }
        )
        if (!allocRes.ok) { partial = true; return }
        const allocJson = (await allocRes.json()) as {
          data?: {
            allocations?: Array<{
              caps?: Array<{
                cap_type?: string
                market_id?: string | null
                allocated_assets?: string | number | null
              }>
            }>
          }
        }
        const seenMarketsForVault = new Set<string>()
        for (const alloc of Array.isArray(allocJson?.data?.allocations) ? allocJson.data.allocations : []) {
          for (const cap of Array.isArray(alloc?.caps) ? alloc.caps : []) {
            if (cap?.cap_type !== 'market_v1') continue
            const mId = String(cap?.market_id || '').trim().toLowerCase()
            if (!/^0x[a-f0-9]{64}$/.test(mId)) continue
            const allocated = parseBigIntSafe(cap?.allocated_assets) ?? 0n

            let curatorMap = byMarketAndCurator.get(mId)
            if (!curatorMap) {
              curatorMap = new Map()
              byMarketAndCurator.set(mId, curatorMap)
            }
            const existing = curatorMap.get(curatorInfo.name) ?? {
              ...curatorInfo,
              vaultCount: 0,
              allocatedAssetsRaw: 0n,
            }
            existing.allocatedAssetsRaw += allocated
            if (!seenMarketsForVault.has(mId)) {
              existing.vaultCount += 1
              seenMarketsForVault.add(mId)
            }
            curatorMap.set(curatorInfo.name, existing)
          }
        }
      } catch {
        partial = true
      }
    })

    const byMarketId = new Map<string, MorphoMarketCuratorTrust[]>()
    for (const [mId, curatorMap] of byMarketAndCurator.entries()) {
      const sorted = [...curatorMap.values()].sort((a, b) => {
        if (b.allocatedAssetsRaw > a.allocatedAssetsRaw) return 1
        if (b.allocatedAssetsRaw < a.allocatedAssetsRaw) return -1
        return a.name.localeCompare(b.name)
      })
      byMarketId.set(mId, sorted)
    }
    if (partial) {
      incomplete('Morpho allocations')
      return cached?.byMarketId ?? byMarketId
    }
    morphoTrustedCache.set(chain, { byMarketId, fetchedAt: now })
    return byMarketId
  } catch {
    incomplete('Morpho allocations')
    return cached?.byMarketId ?? new Map()
  }
}

async function getMorphoTokenInfo(chainId: number, address: string): Promise<MorphoTokenInfo | null> {
  const key = `${chainId}:${address.toLowerCase()}`
  const now = Date.now()
  const cached = morphoTokenCache.get(key)
  if (!forced() && cached && now - cached.fetchedAt < MORPHO_TOKEN_CACHE_TTL_MS) {
    return cached.info
  }
  try {
    const res = await defiFetch(`${MORPHO_REST_ORIGIN}/v0/tokens/${key}`, {
      signal: AbortSignal.timeout(4_000),
    })
    if (!res.ok) return cached?.info ?? null
    const json = (await res.json()) as {
      data?: { symbol?: string; decimals?: number | null; logo_uri?: string | null }
    }
    const symbol = String(json?.data?.symbol || '').trim()
    if (!symbol) return cached?.info ?? null
    const dec = typeof json?.data?.decimals === 'number' && Number.isInteger(json.data.decimals) ? json.data.decimals : null
    const info: MorphoTokenInfo = { symbol, decimals: dec, logoUri: poolImageUrl(json?.data?.logo_uri) }
    morphoTokenCache.set(key, { info, fetchedAt: now })
    return info
  } catch {
    return cached?.info ?? null
  }
}

async function readOraclePrice(chainId: number, address: string) {
  if (!/^0x[a-f0-9]{40}$/.test(address)) return null
  try {
    const res = await defiFetch(`${MORPHO_REST_ORIGIN}/v0/oracles/${chainId}:${address}/state`, {
      signal: AbortSignal.timeout(4500),
    })
    if (!res.ok) return null
    const { data } = await res.json()
    if (data?.chain_id !== chainId || data.oracle_address?.toLowerCase() !== address) return null
    return parseBigIntSafe(data.price)
  } catch {
    return null
  }
}

function formatPlainDecimal(value: number, sigFigs = 8): string | null {
  if (!Number.isFinite(value) || value <= 0) return null
  const rounded = Number(value.toPrecision(sigFigs))
  if (!Number.isFinite(rounded) || rounded <= 0) return null
  const str = String(rounded)
  if (!/[eE]/.test(str)) return str
  const [mantissa, expStr] = str.toLowerCase().split('e')
  const exp = Number.parseInt(expStr, 10)
  const [intPart, fracPart = ''] = mantissa.split('.')
  const digits = intPart + fracPart
  const decimalPos = intPart.length + exp
  if (decimalPos <= 0) return `0.${'0'.repeat(-decimalPos)}${digits}`.replace(/\.?0+$/, '')
  if (decimalPos >= digits.length) return digits + '0'.repeat(decimalPos - digits.length)
  return `${digits.slice(0, decimalPos)}.${digits.slice(decimalPos)}`.replace(/\.?0+$/, '')
}

export function morphoRisk(debt: bigint | null, collateral: bigint | null, oracle: bigint | null, lltv: bigint | null,
  loanDecimals?: number | null, collateralDecimals?: number | null, loanUsd?: number | null) {
  const unknown = { ltv: null, healthFactor: null, liquidationPrice: null }
  if (debt === null || collateral === null || !oracle || !lltv || lltv > 10n ** 18n) return unknown
  const value = collateral * oracle / 10n ** 36n
  if (debt === 0n) return { ...unknown, ltv: 0 }
  const limit = value * lltv / 10n ** 18n
  const liquidationUsd = collateral && loanDecimals != null && collateralDecimals != null && loanUsd
    ? Number(debt * 10n ** BigInt(collateralDecimals)) / Number(collateral * lltv) * 10 ** (18 - loanDecimals) * loanUsd
    : null
  const liquidationAmount = liquidationUsd !== null ? formatPlainDecimal(liquidationUsd, 8) : null
  return {
    ltv: value ? Number(debt) / Number(value) : null,
    healthFactor: Number(limit) / Number(debt),
    liquidationPrice: liquidationAmount ? { amount: liquidationAmount, token: 'USD (est.)' } : null,
  }
}

async function getMorphoTokenPrice(chainId: number, address: string) {
  if (!/^0x[a-f0-9]{40}$/i.test(address)) return null
  try {
    const record = await tokenPrice(chainId, address)
    return record.fresh ? record : null
  } catch {
    return null
  }
}

async function fetchTotalCollateralRaw(chainId: number, marketId: string): Promise<bigint | null> {
  let cursor: string | null = null
  const seenCursors = new Set<string>()
  let total = 0n
  for (let page = 0; page < MAX_BORROW_POSITIONS_PAGES; page += 1) {
    const params = new URLSearchParams({ limit: '100' })
    if (cursor) params.set('cursor', cursor)
    const res = await defiFetch(
      `${MORPHO_REST_ORIGIN}/v0/blue/markets/${chainId}:${marketId}/borrow-positions?${params.toString()}`,
      { signal: AbortSignal.timeout(4_000) }
    )
    if (!res.ok) return null
    const json = (await res.json()) as {
      data?: Array<{ collateral_assets?: string | number | null }>
      cursor?: string | boolean | null
    }
    if (!Array.isArray(json?.data)) return null
    for (const row of json.data) {
      const col = parseBigIntSafe(row?.collateral_assets)
      if (col === null) return null
      total += col
    }
    const nextCursor = typeof json?.cursor === 'string' && json.cursor.trim() ? json.cursor.trim() : null
    if (!nextCursor) return total
    if (seenCursors.has(nextCursor)) return null
    seenCursors.add(nextCursor)
    cursor = nextCursor
  }
  // Pagination hit safety cap before exhausting all pages; never return a partial sum.
  return null
}

async function getMorphoMarketDynamic(chainId: number, marketId: string): Promise<MorphoDynamicEntry> {
  const key = `${chainId}:${marketId}`
  const now = Date.now()
  const cached = morphoDynamicCache.get(key)
  const needsLiquidity = forced() || !cached || now - cached.fetchedAt >= MORPHO_DYNAMIC_CACHE_TTL_MS
  const needsRatesAndCol = forced() || !cached || now - cached.ratesFetchedAt >= MORPHO_RATES_CACHE_TTL_MS

  if (!needsLiquidity && !needsRatesAndCol && cached) {
    return cached
  }

  const next: MorphoDynamicEntry = {
    marketLiquidityRaw: null,
    reallocatableLiquidityRaw: null,
    totalCollateralRaw: null,
    borrowRate6h: null,
    borrowRate24h: null,
    borrowRate7d: null,
    borrowRate30d: null,
    lendRate6h: null,
    lendRate24h: null,
    lendRate7d: null,
    lendRate30d: null,
    fetchedAt: 0,
    ratesFetchedAt: 0,
  }
  // A value that cannot be read again is kept only for a while; after that it is unknown.
  if (cached && now - cached.fetchedAt < MORPHO_STALE_LIMIT_MS) {
    const { marketLiquidityRaw, reallocatableLiquidityRaw, fetchedAt } = cached
    Object.assign(next, { marketLiquidityRaw, reallocatableLiquidityRaw, fetchedAt })
  }
  if (cached && now - cached.ratesFetchedAt < MORPHO_STALE_LIMIT_MS) {
    const { marketLiquidityRaw, reallocatableLiquidityRaw, fetchedAt, ...rates } = cached
    Object.assign(next, rates)
  }

  const tasks: Promise<void>[] = []

  let ratesOk = false
  let collateralOk = false
  let liquidityOk = false
  if (needsLiquidity) {
    tasks.push(
      defiFetch(`${MORPHO_REST_ORIGIN}/v0/blue/markets/${key}/liquidity`, {
        signal: AbortSignal.timeout(4_000),
      })
        .then(async (res) => {
          if (!res.ok) return
          const json = (await res.json()) as {
            data?: { market_liquidity?: string | number | null; reallocatable_liquidity?: string | number | null }
          }
          const liquidity = parseBigIntSafe(json?.data?.market_liquidity)
          const reallocatable = parseBigIntSafe(json?.data?.reallocatable_liquidity)
          if (liquidity === null || reallocatable === null) return
          next.marketLiquidityRaw = liquidity
          next.reallocatableLiquidityRaw = reallocatable
          next.fetchedAt = Date.now()
          liquidityOk = true
        })
        .catch(() => undefined)
    )
  }

  if (needsRatesAndCol) {
    tasks.push(
      defiFetch(`${MORPHO_REST_ORIGIN}/v0/blue/markets/${key}/apy-averages`, {
        signal: AbortSignal.timeout(4_000),
      })
        .then(async (res) => {
          if (!res.ok) return
          const json = (await res.json()) as {
            data?: {
              borrow_apy_averages?: Record<string, unknown>
              supply_apy_averages?: Record<string, unknown>
            }
          }
          const borrow = json?.data?.borrow_apy_averages
          const supply = json?.data?.supply_apy_averages
          if (!borrow || !supply || !Object.values(borrow).some(v => toNullableFinite(v) !== null) ||
              !Object.values(supply).some(v => toNullableFinite(v) !== null)) return
          ratesOk = true
          next.borrowRate6h = toNullableFinite(borrow?.['6h'])
          next.borrowRate24h = toNullableFinite(borrow?.['24h'])
          next.borrowRate7d = toNullableFinite(borrow?.['7d'])
          next.borrowRate30d = toNullableFinite(borrow?.['30d'])
          next.lendRate6h = toNullableFinite(supply?.['6h'])
          next.lendRate24h = toNullableFinite(supply?.['24h'])
          next.lendRate7d = toNullableFinite(supply?.['7d'])
          next.lendRate30d = toNullableFinite(supply?.['30d'])
        })
        .catch(() => undefined)
    )

    tasks.push(
      fetchTotalCollateralRaw(chainId, marketId)
        .then((totalCol) => {
          if (totalCol !== null) {
            next.totalCollateralRaw = totalCol
            collateralOk = true
          }
        })
        .catch(() => undefined)
    )

  }

  await Promise.allSettled(tasks)
  if (needsLiquidity && !liquidityOk) incomplete('Morpho liquidity')
  if (needsRatesAndCol) {
    if (ratesOk && collateralOk) next.ratesFetchedAt = Date.now()
    else {
      incomplete('Morpho rates / collateral')
    }
  }
  morphoDynamicCache.set(key, next)
  return next
}

export async function enrichMarketsWithMorpho(chain: string, rawMarkets: unknown[]): Promise<unknown[]> {
  const chainId = MORPHO_CHAIN_ID[chain]
  if (!chainId || rawMarkets.length === 0) return rawMarkets

  const [{ byMarketId: metaMap, complete: listComplete }, curatorsByAddr] = await Promise.all([
    getMorphoMarketMetaMap(chain),
    getMorphoCuratorsByAddress(chain),
  ])
  const trustedMap = await getMorphoTrustedByMarketMap(chain, curatorsByAddr)

  const marketIds: string[] = []
  const tokenAddrs = new Set<string>()

  for (const item of rawMarkets) {
    if (!item || typeof item !== 'object') continue
    const m = item as Record<string, any>
    const id = String(m.marketId || '').trim().toLowerCase()
    if (/^0x[a-f0-9]{64}$/.test(id)) marketIds.push(id)

    const loanAddr = String(m.loanAsset?.address || m.liquidity?.tokenAddress || '').trim().toLowerCase()
    const colAddr = String(m.collateralAsset?.address || '').trim().toLowerCase()
    if (/^0x[a-f0-9]{40}$/.test(loanAddr)) tokenAddrs.add(loanAddr)
    if (/^0x[a-f0-9]{40}$/.test(colAddr)) tokenAddrs.add(colAddr)
  }

  const dynamicByMarket = new Map<string, MorphoDynamicEntry>()
  const tokenInfoByAddr = new Map<string, MorphoTokenInfo>()
  const tokenPriceByAddr = new Map<string, NonNullable<Awaited<ReturnType<typeof getMorphoTokenPrice>>>>()

  await Promise.all([
    mapWithConcurrency(marketIds, 4, async (id) => {
      dynamicByMarket.set(id, await getMorphoMarketDynamic(chainId, id))
    }),
    mapWithConcurrency([...tokenAddrs], 6, async (addr) => {
      const [info, price] = await Promise.all([
        getMorphoTokenInfo(chainId, addr),
        getMorphoTokenPrice(chainId, addr),
      ])
      if (info) tokenInfoByAddr.set(addr, info)
      if (price !== null) tokenPriceByAddr.set(addr, price)
      else incomplete('Morpho price')
    }),
  ])

  return rawMarkets.map((item) => {
    if (!item || typeof item !== 'object') return item
    const m = item as Record<string, any>
    const id = String(m.marketId || '').trim().toLowerCase()
    const loanAddr = String(m.loanAsset?.address || m.liquidity?.tokenAddress || '').trim().toLowerCase()
    const colAddr = String(m.collateralAsset?.address || '').trim().toLowerCase()

    const loanInfo = tokenInfoByAddr.get(loanAddr)
    const colInfo = tokenInfoByAddr.get(colAddr)
    const loanPrice = tokenPriceByAddr.get(loanAddr)
    const colPrice = tokenPriceByAddr.get(colAddr)
    const loanPriceUsd = loanPrice?.price ?? null
    const colPriceUsd = colPrice?.price ?? null
    const loanDecimals = Number.isInteger(m.loanAsset?.decimals) ? m.loanAsset.decimals : (loanInfo?.decimals ?? 6)
    const colDecimals = Number.isInteger(m.collateralAsset?.decimals) ? m.collateralAsset.decimals : (colInfo?.decimals ?? 18)

    const meta = metaMap.get(id)
    const dyn = dynamicByMarket.get(id)
    const trustedRaw = trustedMap.get(id) ?? []

    const circleLiq = toNullableFinite(m.liquidity?.amount)
    const marketLiq = dyn ? bigIntToDecimalNumber(dyn.marketLiquidityRaw, loanDecimals) : null
    const reallocLiq = dyn ? bigIntToDecimalNumber(dyn.reallocatableLiquidityRaw, loanDecimals) : null
    const baseTotalLiquidity =
      marketLiq !== null && reallocLiq !== null ? marketLiq + reallocLiq : marketLiq
    const totalLiquidityAmount =
      baseTotalLiquidity !== null && circleLiq !== null
        ? Math.max(baseTotalLiquidity, circleLiq)
        : baseTotalLiquidity
    const totalCollateralAmount = dyn ? bigIntToDecimalNumber(dyn.totalCollateralRaw, colDecimals) : null
    const totalCollateralUsd =
      totalCollateralAmount !== null && colPriceUsd !== null ? totalCollateralAmount * colPriceUsd : null

    const trustedBy = trustedRaw.map((c) => ({
      name: c.name,
      imageUrl: c.imageUrl,
      verified: c.verified,
      vaultCount: c.vaultCount,
      allocatedAmount: bigIntToDecimalNumber(c.allocatedAssetsRaw, loanDecimals),
    }))

    return {
      ...m,
      loanAsset: {
        ...m.loanAsset,
        ...(loanInfo?.logoUri ? { logoUri: loanInfo.logoUri } : {}),
        priceUsd: loanPriceUsd,
        priceExpiresAt: loanPrice ? loanPrice.timestamp + 300000 : 0,
      },
      collateralAsset: {
        ...m.collateralAsset,
        ...(colInfo?.logoUri ? { logoUri: colInfo.logoUri } : {}),
        priceUsd: colPriceUsd,
        priceExpiresAt: colPrice ? colPrice.timestamp + 300000 : 0,
      },
      totalLiquidityAmount,
      reallocatableLiquidityAmount: reallocLiq,
      totalCollateralAmount,
      totalCollateralUsd,
      borrowRate6h: dyn?.borrowRate6h ?? null,
      borrowRate24h: dyn?.borrowRate24h ?? null,
      borrowRate7d: dyn?.borrowRate7d ?? null,
      borrowRate30d: dyn?.borrowRate30d ?? null,
      lendRate6h: dyn?.lendRate6h ?? null,
      lendRate24h: dyn?.lendRate24h ?? null,
      lendRate7d: dyn?.lendRate7d ?? null,
      lendRate30d: dyn?.lendRate30d ?? null,
      trustedBy,
      listed: meta ? true : listComplete ? false : null,
      oracleAddress: meta?.oracleAddress ?? null,
      creationTimestamp: meta?.creationTimestamp ?? null,
    }
  })
}

async function fetchMorphoBlueUserLoans(
  chain: string,
  wallet: string
): Promise<Array<Record<string, unknown>> | null> {
  const chainId = MORPHO_CHAIN_ID[chain]
  if (!chainId) return null

  const normalizedWallet = wallet.trim().toLowerCase()
  const { rows: rawPositions } = await morphoPages<{
    market_id?: string
    borrow_shares?: string | number | null
    collateral_assets?: string | number | null
  }>(`/v0/blue/users/${normalizedWallet}/positions`, {
    chain_ids: String(chainId), active_only: 'true', limit: '50',
  })

  const activePositions = rawPositions.filter((pos) => {
    const marketId = String(pos?.market_id || '').trim().toLowerCase()
    if (!/^0x[a-f0-9]{64}$/.test(marketId)) throw new Error('Invalid Morpho market identity.')
    const borrowShares = parseBigIntSafe(pos?.borrow_shares)
    const collateralAssets = parseBigIntSafe(pos?.collateral_assets)
    if (borrowShares === null || collateralAssets === null) return true
    return borrowShares > 0n || collateralAssets > 0n
  })

  if (activePositions.length === 0) return []
  if (activePositions.length > MAX_WALLET_POSITIONS) {
    // Anyone can add collateral to a wallet, but only the wallet borrows: its debts come first.
    const hasDebt = (pos: (typeof activePositions)[number]) => Number(parseBigIntSafe(pos.borrow_shares) !== 0n)
    activePositions.sort((a, b) => hasDebt(b) - hasDebt(a))
    activePositions.length = MAX_WALLET_POSITIONS
    incomplete('Morpho positions')
  }

  // Reuse cached market metadata when /api/borrow?action=markets ran recently.
  const recent = marketCache.get(chain)
  const cachedMarkets = (recent && Date.now() - recent.fetchedAt < 60000 ? recent.markets : []) as Array<Record<string, unknown>>
  const cachedMarketById = new Map<string, Record<string, unknown>>()
  for (const m of cachedMarkets) {
    const id = String(m?.marketId || '').trim().toLowerCase()
    if (id) cachedMarketById.set(id, m)
  }

  const loans = await mapWithConcurrency(activePositions, 4, async (pos) => {
    const marketId = String(pos.market_id || '').trim().toLowerCase()
    const [detailRes, perfRes, marketRes] = await Promise.allSettled([
      defiFetch(`${MORPHO_REST_ORIGIN}/v0/blue/markets/${chainId}:${marketId}/users/${normalizedWallet}/position`, {
        signal: AbortSignal.timeout(4_500),
      }),
      defiFetch(
        `${MORPHO_REST_ORIGIN}/v0/blue/markets/${chainId}:${marketId}/users/${normalizedWallet}/position/performance`,
        { signal: AbortSignal.timeout(4_500) }
      ),
      defiFetch(`${MORPHO_REST_ORIGIN}/v0/blue/markets/${chainId}:${marketId}`, {
        signal: AbortSignal.timeout(4_500),
      }),
    ])

    const detail =
      detailRes.status === 'fulfilled' && detailRes.value.ok
        ? ((await detailRes.value.json().catch(() => null)) as { data?: Record<string, unknown> })?.data ?? null
        : null
    const perf =
      perfRes.status === 'fulfilled' && perfRes.value.ok
        ? ((await perfRes.value.json().catch(() => null)) as { data?: Record<string, unknown> })?.data ?? null
        : null
    const marketMeta =
      marketRes.status === 'fulfilled' && marketRes.value.ok
        ? ((await marketRes.value.json().catch(() => null)) as { data?: Record<string, unknown> })?.data ?? null
        : null

    const loanAddr = String(marketMeta?.loan_token || '').trim().toLowerCase()
    const colAddr = String(marketMeta?.collateral_token || '').trim().toLowerCase()
    const oracle = String(marketMeta?.oracle_address ?? '').toLowerCase()
    const [loanInfo, colInfo, loanQuote, colQuote, oraclePrice] = await Promise.all([
      loanAddr ? getMorphoTokenInfo(chainId, loanAddr) : Promise.resolve(null),
      colAddr ? getMorphoTokenInfo(chainId, colAddr) : Promise.resolve(null),
      loanAddr ? getMorphoTokenPrice(chainId, loanAddr) : Promise.resolve(null),
      colAddr ? getMorphoTokenPrice(chainId, colAddr) : Promise.resolve(null),
      readOraclePrice(chainId, oracle),
    ])

    const loanPrice = loanQuote?.price ?? null
    const colPrice = colQuote?.price ?? null
    const cachedMarket = cachedMarketById.get(marketId)
    const loanDecimals = loanInfo?.decimals
    const colDecimals = colInfo?.decimals
    const borrowRaw = parseBigIntSafe(detail?.borrow_assets) ?? (parseBigIntSafe(pos.borrow_shares) === 0n ? 0n : null)
    const colRaw = parseBigIntSafe(detail?.collateral_assets ?? pos.collateral_assets)
    const netCostRaw = parseBigIntSafe(perf?.borrow_net_cost_assets, true)
    const lltvRaw = parseBigIntSafe(marketMeta?.lltv_wad)
    const borrowFormatted = borrowRaw !== null && loanDecimals != null ? formatBigIntUnits(borrowRaw, loanDecimals) : null
    const colFormatted = colRaw !== null && colDecimals != null ? formatBigIntUnits(colRaw, colDecimals) : null
    const netCost = netCostRaw !== null && loanDecimals != null ? formatBigIntUnits(netCostRaw, loanDecimals) : null
    const { ltv, healthFactor, liquidationPrice } = morphoRisk(borrowRaw, colRaw, oraclePrice, lltvRaw,
      loanDecimals, colDecimals, loanPrice)
    const complete = detail != null && borrowFormatted !== null && colFormatted !== null && netCost !== null &&
      loanPrice !== null && colPrice !== null && (borrowRaw === 0n || healthFactor !== null)

    const borrowApy = toNullableFinite(cachedMarket?.borrowApy)

    return {
      positionKey: `${chainId}:${marketId}:${normalizedWallet}`,
      chain,
      marketId,
      walletAddress: normalizedWallet,
      dataStatus: complete ? 'LIVE' : 'PARTIAL',
      lastIndexedBlock: detail?.last_indexed_block ?? perf?.last_indexed_block ?? null,
      loanAssetAddress: loanAddr || null,
      collateralAssetAddress: colAddr || null,
      loanPriceUsd: loanPrice,
      loanPriceExpiresAt: loanQuote ? loanQuote.timestamp + 300000 : 0,
      collateralPriceExpiresAt: colQuote ? colQuote.timestamp + 300000 : 0,
      collateralPriceUsd: colPrice,
      lltv: lltvRaw !== null ? Number(lltvRaw) / 1e18 : null,
      collateral: colFormatted !== null ? { token: colInfo?.symbol, amount: colFormatted } : null,
      borrowed: borrowFormatted !== null ? { token: loanInfo?.symbol, amount: borrowFormatted } : null,
      principalBorrowed: null,
      netBorrowCost: netCost !== null ? { token: loanInfo?.symbol, amount: netCost } : null,
      borrowApy,
      ltv,
      healthFactor,
      healthFactorBand:
        healthFactor === null ? null : healthFactor >= 1.5 ? 'SAFE' : healthFactor >= 1.15 ? 'CAUTION' : 'DANGER',
      liquidationPrice,
      status: borrowRaw !== null && borrowRaw === 0n && colRaw !== null && colRaw === 0n ? 'closed' : 'active',
    }
  })

  return loans.filter((l) => l.status === 'active')
}

export async function GET(req: Request): Promise<Response> {
  const params = new URL(req.url).searchParams
  const action = (params.get('action') || 'markets').trim().toLowerCase()
  const limited = await limitPoolRequest(req, 'borrow', action)
  if (limited) return limited
  if (action === 'markets' && !params.has('wallet')) return handleGet(req)
  return privateResponse(req, handleGet)
}

async function handleGet(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url)
    const action = (url.searchParams.get('action') || 'markets').trim().toLowerCase()
    const chain = (url.searchParams.get('chain') || 'Arc').trim()

    if (!ALLOWED_CHAINS.has(chain)) {
      return apiError(`Unsupported Borrow chain: ${chain}`, 'UNSUPPORTED_CHAIN', 400)
    }

    const kit = getKit()

    if (action === 'markets') {
      const providers: Record<string, (base: boolean) => Promise<unknown[]>> = {
        Circle: async base => {
          const result = await collectPages('Circle', async pageAfter => {
            const batch = await kit.borrow.exploreMarkets({ chain: chain as any, pageAfter })
            return { rows: batch.markets, next: batch.pagination.pageAfter }
          })
          if (result.rows.length) marketCache.set(chain, { markets: result.rows, fetchedAt: Date.now() })
          const markets = base ? result.rows : await enrichMarketsWithMorpho(chain, result.rows)
          return markets
        },
      }
      if (chain === 'Arc') providers.Aave = base => fetchAaveBorrowMarkets(chain, forced(), base)
      return await catalog(req, chain, 'markets', providers)
    }

    if (action === 'aave-loans') {
      const wallet = (url.searchParams.get('wallet') || '').trim()
      if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) {
        return apiError('Valid EVM wallet address is required.', 'INVALID_WALLET', 400)
      }
      const { borrows, supplies, userReserveStates, spokePositions } = await fetchAaveUserPositions(wallet, chain)
      return apiSuccess({ chain, wallet, borrows, supplies, userReserveStates, spokePositions })
    }

    if (action === 'morpho-index') {
      const wallet = (url.searchParams.get('wallet') || '').trim().toLowerCase()
      const marketId = (url.searchParams.get('marketId') || '').trim().toLowerCase()
      if (!/^0x[a-f0-9]{40}$/.test(wallet) || !/^0x[a-f0-9]{64}$/.test(marketId)) {
        return apiError('Invalid wallet or market.', 'INVALID_POSITION', 400)
      }
      const chainId = MORPHO_CHAIN_ID[chain]
      const response = await defiFetch(
        `${MORPHO_REST_ORIGIN}/v0/blue/markets/${chainId}:${marketId}/users/${wallet}/position/performance`,
        { signal: AbortSignal.timeout(4000) }
      )
      if (!response.ok) return apiError('Index unavailable.', 'INDEX_UNAVAILABLE', 502)
      const { data } = await response.json()
      const block = String(data?.last_indexed_block ?? '')
      return apiSuccess({ lastIndexedBlock: /^\d+$/.test(block) ? block : null })
    }

    if (action === 'loans') {
      const wallet = (url.searchParams.get('wallet') || '').trim()
      if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) {
        return apiError('Valid EVM wallet address is required.', 'INVALID_WALLET', 400)
      }
      const apiChain = CIRCLE_API_CHAIN[chain]
      // Read the keyless Circle loans route directly so wire-only `registeredAt` survives (SDK schema strips it).
      const [blue, circle] = await Promise.allSettled([
        fetchMorphoBlueUserLoans(chain, wallet),
        collectPages('Circle', async pageAfter => {
          const qs = new URLSearchParams({ walletAddress: wallet, chain: apiChain })
          if (pageAfter) qs.set('pageAfter', pageAfter)
          const res = await defiFetch(`${CIRCLE_BORROW_API_ORIGIN}/v1/borrowKit/loans?${qs}`, {
            signal: AbortSignal.timeout(4_500),
          })
          if (!res.ok) throw new Error('Circle loans unavailable.')
          const payload = (await res.json()) as {
            data?: { loans?: Array<Record<string, unknown>>; pagination?: { pageAfter?: string } }
          }
          const rows = Array.isArray(payload?.data?.loans)
            ? payload.data.loans.map((loan) => ({
                ...loan,
                chain: loan.chain === apiChain ? chain : loan.chain,
              }))
            : null
          if (!rows) throw new Error('Invalid Circle loans payload.')
          return { rows, next: payload.data?.pagination?.pageAfter }
        }),
      ])
      const morphoLoans = blue.status === 'fulfilled' ? blue.value : null
      const circleLoans = circle.status === 'fulfilled' && Array.isArray(circle.value?.rows)
        ? circle.value.rows as unknown as Record<string, unknown>[] : null
      if (!morphoLoans && !circleLoans) return apiError('Loan sources unavailable.', 'LOANS_UNAVAILABLE', 502)
      const mergedLoans = mergeLoans(morphoLoans ?? [], circleLoans ?? [], wallet, chain)
      const pendingVerification: Array<{
        loanId: string
        marketId: string
        lastIndexedBlock: string | null
        registeredAt: string | null
      }> = []
      const loans: Record<string, unknown>[] = []
      const chainId = MORPHO_CHAIN_ID[chain]
      const normalizedWallet = wallet.toLowerCase()
      const candidates = morphoLoans !== null && chainId
        ? mergedLoans.filter(isUnmatchedPendingCircleLoan)
        : []
      const verifiedZero = new Map<string, string | null>()

      if (candidates.length > 0) {
        await mapWithConcurrency(candidates.slice(0, MAX_WALLET_POSITIONS), 4, async (row) => {
          const marketId = String(row.marketId).trim().toLowerCase()
          const loanId = String(row.loanId)
          try {
            // Use raw fetch so an auxiliary verification failure never marks the main response partial.
            const res = await fetch(
              `${MORPHO_REST_ORIGIN}/v0/blue/markets/${chainId}:${marketId}/users/${normalizedWallet}/position`,
              { signal: AbortSignal.timeout(4_500) }
            )
            if (!res.ok) return
            const payload = (await res.json()) as { data?: Record<string, unknown> }
            if (isVerifiedZeroMorphoPosition(payload?.data, marketId, normalizedWallet)) {
              const block = payload.data?.last_indexed_block
              verifiedZero.set(loanId, block != null ? String(block) : null)
            }
          } catch {
            // Keep the pending loan visible in `loans` when verification cannot complete.
          }
        })
      }

      const nowMs = Date.now()
      for (const row of mergedLoans) {
        const loanId = typeof row.loanId === 'string' ? row.loanId : ''
        if (isUnmatchedPendingCircleLoan(row) && verifiedZero.has(loanId)) {
          if (isStalePendingLoan(row.registeredAt, nowMs)) continue
          pendingVerification.push({
            loanId,
            marketId: String(row.marketId).trim().toLowerCase(),
            lastIndexedBlock: verifiedZero.get(loanId) ?? null,
            registeredAt: typeof row.registeredAt === 'string' ? row.registeredAt : null,
          })
        } else {
          loans.push(row)
        }
      }

      return apiSuccess(
        {
          chain,
          wallet,
          loans,
          pendingVerification,
          partial: isIncomplete(),
          sources: { morpho: !!morphoLoans, circle: !!circleLoans },
        },
        200,
        { 'Cache-Control': 'private, no-store' }
      )
    }

    if (action === 'required-collateral') {
      const marketId = (url.searchParams.get('marketId') || '').trim()
      const borrowAmount = (url.searchParams.get('borrowAmount') || '').trim()
      const targetHf = Number.parseFloat(url.searchParams.get('targetHealthFactor') || '1.5')
      if (!marketId || !borrowAmount || !Number.isFinite(targetHf) || targetHf <= 1) {
        return apiError('Invalid required-collateral parameters.', 'INVALID_PARAMS', 400)
      }
      const quote = await kit.borrow.getRequiredCollateral({
        chain: chain as any,
        marketId,
        borrowAmount,
        targetHealthFactor: targetHf,
      })
      return apiSuccess({ chain, marketId, quote })
    }

    if (action === 'max-borrow') {
      const marketId = (url.searchParams.get('marketId') || '').trim()
      const collateralAmount = (url.searchParams.get('collateralAmount') || '').trim()
      if (!marketId || !collateralAmount) {
        return apiError('Invalid max-borrow parameters.', 'INVALID_PARAMS', 400)
      }
      const quote = await kit.borrow.getMaxBorrow({
        chain: chain as any,
        marketId,
        collateralAmount,
      })
      return apiSuccess({ chain, marketId, quote })
    }

    return apiError(`Unknown Borrow action: ${action}`, 'UNKNOWN_ACTION', 400)
  } catch (err: any) {
    return apiError(
      err?.message || 'Borrow service request failed.',
      'BORROW_SERVICE_FAILED',
      502
    )
  }
}

export async function POST(req: Request): Promise<Response> {
  return (await limitPoolRequest(req, 'borrow', 'plan')) ?? privateResponse(req, handlePost)
}

async function handlePost(req: Request): Promise<Response> {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) {
      return apiError('Invalid JSON body.', 'INVALID_BODY', 400)
    }
    const chain = String(body.chain || 'Arc').trim()
    const action = String(body.action || '').trim().toLowerCase()
    if (!ALLOWED_CHAINS.has(chain)) {
      return apiError(`Unsupported Borrow chain: ${chain}`, 'UNSUPPORTED_CHAIN', 400)
    }
    if (action === 'preview' && chain === 'Arc') {
      const after = await previewBorrowHealth(String(body.reserveId || ''), String(body.sender || ''), String(body.amount || ''))
      return apiSuccess({ after }, 200, { 'Cache-Control': 'private, no-store' })
    }
    if (action !== 'borrow' && action !== 'repay') {
      return apiError(`Unsupported Borrow action: ${action}`, 'INVALID_ACTION', 400)
    }
    const plan = await fetchAaveExecutionPlan({
      chain,
      action,
      reserveId: String(body.reserveId || ''),
      sender: String(body.sender || ''),
      amount: body.amount !== undefined ? String(body.amount) : undefined,
      max: body.max === true,
    })
    return apiSuccess({ chain, action, plan })
  } catch (err: any) {
    return apiError(
      err?.message || 'Failed to build Aave V4 Borrow execution plan.',
      'AAVE_EXECUTION_PLAN_FAILED',
      400
    )
  }
}

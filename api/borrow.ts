// api/borrow.ts
// Server-side read/preview proxy for Circle App Kit Borrow (Arc Mainnet Morpho markets),
// enriched with Morpho Core REST metadata (6h/7d rates, total/reallocatable liquidity,
// total collateral, trusted-by curators, token logos & USD prices).

import { AppKit } from '@circle-fin/app-kit'
import { fetchAaveBorrowMarkets, fetchAaveExecutionPlan, fetchAaveUserPositions } from './_utils/aaveV4.js'
import { apiError, apiSuccess } from './_utils/apiResponse.js'

const CACHE_TTL_MS = 30_000
const MORPHO_META_CACHE_TTL_MS = 6 * 60 * 60 * 1000 // Immutable market metadata & curators
const MORPHO_TRUSTED_CACHE_TTL_MS = 10 * 60 * 1000 // Vault-to-market allocations
const MORPHO_DYNAMIC_CACHE_TTL_MS = 60 * 1000 // Market state & liquidity
const MORPHO_RATES_CACHE_TTL_MS = 5 * 60 * 1000 // Rolling APY averages, collateral sum & prices
const MORPHO_TOKEN_CACHE_TTL_MS = 24 * 60 * 60 * 1000 // Immutable token symbol, decimals & logo
const MORPHO_REST_ORIGIN = 'https://api.morpho.org'
const MAX_BORROW_POSITIONS_PAGES = 10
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

interface MorphoPriceEntry {
  priceUsd: number | null
  fetchedAt: number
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

const marketCache = new Map<string, CachedMarketsEntry>()
const morphoMarketMetaCache = new Map<string, { byMarketId: Map<string, MorphoMarketMeta>; fetchedAt: number }>()
const morphoCuratorCache = new Map<string, { byAddress: Map<string, MorphoCuratorInfo>; fetchedAt: number }>()
const morphoTrustedCache = new Map<string, { byMarketId: Map<string, MorphoMarketCuratorTrust[]>; fetchedAt: number }>()
const morphoTokenCache = new Map<string, { info: MorphoTokenInfo; fetchedAt: number }>()
const morphoPriceCache = new Map<string, MorphoPriceEntry>()
const morphoDynamicCache = new Map<string, MorphoDynamicEntry>()
let sharedKit: AppKit | null = null

function getKit(): AppKit {
  if (!sharedKit) {
    sharedKit = new AppKit()
  }
  return sharedKit
}

function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed.startsWith('https://')) return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' ? parsed.toString() : null
  } catch {
    return null
  }
}

function toNullableFinite(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const n = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(n) ? n : null
}

function parseBigIntSafe(raw: unknown): bigint | null {
  if (raw === null || raw === undefined || raw === '') return null
  try {
    const value = BigInt(String(raw))
    return value >= 0n ? value : null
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

async function getMorphoMarketMetaMap(chain: string): Promise<Map<string, MorphoMarketMeta>> {
  const chainId = MORPHO_CHAIN_ID[chain]
  if (!chainId) return new Map()

  const now = Date.now()
  const cached = morphoMarketMetaCache.get(chain)
  if (cached && now - cached.fetchedAt < MORPHO_META_CACHE_TTL_MS) {
    return cached.byMarketId
  }

  const byMarketId = new Map<string, MorphoMarketMeta>()
  try {
    let cursor: string | null = null
    const seenCursors = new Set<string>()
    for (let page = 0; page < 5; page += 1) {
      const params = new URLSearchParams({ chain_id: String(chainId), listed: 'true', limit: '50' })
      if (cursor) params.set('cursor', cursor)
      const res = await fetch(`${MORPHO_REST_ORIGIN}/v0/blue/markets?${params.toString()}`, {
        signal: AbortSignal.timeout(4_000),
      })
      if (!res.ok) break
      const json = (await res.json()) as {
        data?: Array<{
          market_id?: string
          oracle_address?: string | null
          irm_address?: string | null
          creation_timestamp?: number | string | null
        }>
        cursor?: string | null
      }
      for (const row of Array.isArray(json?.data) ? json.data : []) {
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
      const nextCursor = typeof json?.cursor === 'string' && json.cursor.trim() ? json.cursor.trim() : null
      if (!nextCursor || seenCursors.has(nextCursor)) break
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }
    if (byMarketId.size > 0) {
      morphoMarketMetaCache.set(chain, { byMarketId, fetchedAt: now })
    }
  } catch {
    if (cached) return cached.byMarketId
  }
  return byMarketId
}

async function getMorphoCuratorsByAddress(chain: string): Promise<Map<string, MorphoCuratorInfo>> {
  const chainId = MORPHO_CHAIN_ID[chain]
  if (!chainId) return new Map()

  const now = Date.now()
  const cached = morphoCuratorCache.get(chain)
  if (cached && now - cached.fetchedAt < MORPHO_META_CACHE_TTL_MS) {
    return cached.byAddress
  }

  const byAddress = new Map<string, MorphoCuratorInfo>()
  try {
    const res = await fetch(`${MORPHO_REST_ORIGIN}/v0/curators?chain_ids=${chainId}&limit=100`, {
      signal: AbortSignal.timeout(4_000),
    })
    if (res.ok) {
      const json = (await res.json()) as {
        data?: Array<{
          name?: string
          image_url?: string | null
          verified?: boolean
          addresses?: Array<{ chain_id?: number; curator_address?: string }>
        }>
      }
      for (const row of Array.isArray(json?.data) ? json.data : []) {
        const name = String(row?.name || '').trim()
        if (!name) continue
        const info: MorphoCuratorInfo = {
          name,
          imageUrl: safeHttpsUrl(row?.image_url),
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
    }
  } catch {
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
  if (cached && now - cached.fetchedAt < MORPHO_TRUSTED_CACHE_TTL_MS) {
    return cached.byMarketId
  }

  const byMarketAndCurator = new Map<string, Map<string, MorphoMarketCuratorTrust>>()
  try {
    const vaultsRes = await fetch(`${MORPHO_REST_ORIGIN}/v0/vaults-v2?chain_ids=${chainId}&limit=50`, {
      signal: AbortSignal.timeout(4_000),
    })
    if (!vaultsRes.ok) return cached?.byMarketId ?? new Map()

    const vaultsJson = (await vaultsRes.json()) as {
      data?: Array<{
        vault_address?: string
        curator?: string | null
        owner?: string | null
      }>
    }
    const vaults = Array.isArray(vaultsJson?.data) ? vaultsJson.data : []

    await mapWithConcurrency(vaults, 5, async (vault) => {
      const addr = String(vault?.vault_address || '').trim().toLowerCase()
      if (!/^0x[a-f0-9]{40}$/.test(addr)) return
      const curatorAddr = String(vault?.curator || '').trim().toLowerCase()
      const ownerAddr = String(vault?.owner || '').trim().toLowerCase()
      const curatorInfo = curatorsByAddress.get(curatorAddr) ?? curatorsByAddress.get(ownerAddr)
      if (!curatorInfo) return

      try {
        const allocRes = await fetch(
          `${MORPHO_REST_ORIGIN}/v0/vaults-v2/${chainId}:${addr}/allocations`,
          { signal: AbortSignal.timeout(4_000) }
        )
        if (!allocRes.ok) return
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
        // Ignore single vault allocation timeout; other vaults still resolve.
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
    morphoTrustedCache.set(chain, { byMarketId, fetchedAt: now })
    return byMarketId
  } catch {
    return cached?.byMarketId ?? new Map()
  }
}

async function getMorphoTokenInfo(chainId: number, address: string): Promise<MorphoTokenInfo | null> {
  const key = `${chainId}:${address.toLowerCase()}`
  const now = Date.now()
  const cached = morphoTokenCache.get(key)
  if (cached && now - cached.fetchedAt < MORPHO_TOKEN_CACHE_TTL_MS) {
    return cached.info
  }
  try {
    const res = await fetch(`${MORPHO_REST_ORIGIN}/v0/tokens/${key}`, {
      signal: AbortSignal.timeout(4_000),
    })
    if (!res.ok) return cached?.info ?? null
    const json = (await res.json()) as {
      data?: { symbol?: string; decimals?: number | null; logo_uri?: string | null }
    }
    const symbol = String(json?.data?.symbol || '').trim()
    if (!symbol) return cached?.info ?? null
    const dec = typeof json?.data?.decimals === 'number' && Number.isInteger(json.data.decimals) ? json.data.decimals : null
    const info: MorphoTokenInfo = { symbol, decimals: dec, logoUri: safeHttpsUrl(json?.data?.logo_uri) }
    morphoTokenCache.set(key, { info, fetchedAt: now })
    return info
  } catch {
    return cached?.info ?? null
  }
}

async function getMorphoTokenPrice(chainId: number, address: string): Promise<number | null> {
  const key = `${chainId}:${address.toLowerCase()}`
  const now = Date.now()
  const cached = morphoPriceCache.get(key)
  if (cached && now - cached.fetchedAt < MORPHO_RATES_CACHE_TTL_MS) {
    return cached.priceUsd
  }
  try {
    const res = await fetch(`${MORPHO_REST_ORIGIN}/v0/tokens/${key}/price`, {
      signal: AbortSignal.timeout(4_000),
    })
    if (!res.ok) return cached?.priceUsd ?? null
    const json = (await res.json()) as { data?: { price?: number | string | null } }
    const priceUsd = toNullableFinite(json?.data?.price)
    const validPrice = priceUsd !== null && priceUsd > 0 ? priceUsd : null
    morphoPriceCache.set(key, { priceUsd: validPrice, fetchedAt: now })
    return validPrice
  } catch {
    return cached?.priceUsd ?? null
  }
}

async function fetchTotalCollateralRaw(chainId: number, marketId: string): Promise<bigint | null> {
  let cursor: string | null = null
  const seenCursors = new Set<string>()
  let total = 0n
  for (let page = 0; page < MAX_BORROW_POSITIONS_PAGES; page += 1) {
    const params = new URLSearchParams({ limit: '100' })
    if (cursor) params.set('cursor', cursor)
    const res = await fetch(
      `${MORPHO_REST_ORIGIN}/v0/blue/markets/${chainId}:${marketId}/borrow-positions?${params.toString()}`,
      { signal: AbortSignal.timeout(4_000) }
    )
    if (!res.ok) return null
    const json = (await res.json()) as {
      data?: Array<{ collateral_assets?: string | number | null }>
      cursor?: string | boolean | null
    }
    const rows = Array.isArray(json?.data) ? json.data : []
    for (const row of rows) {
      const col = parseBigIntSafe(row?.collateral_assets)
      if (col !== null) total += col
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
  const needsLiquidity = !cached || now - cached.fetchedAt >= MORPHO_DYNAMIC_CACHE_TTL_MS
  const needsRatesAndCol = !cached || now - cached.ratesFetchedAt >= MORPHO_RATES_CACHE_TTL_MS

  if (!needsLiquidity && !needsRatesAndCol && cached) {
    return cached
  }

  let next: MorphoDynamicEntry = cached
    ? { ...cached }
    : {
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
        fetchedAt: now,
        ratesFetchedAt: 0,
      }

  const tasks: Promise<void>[] = []

  if (needsLiquidity) {
    tasks.push(
      fetch(`${MORPHO_REST_ORIGIN}/v0/blue/markets/${key}/liquidity`, {
        signal: AbortSignal.timeout(4_000),
      })
        .then(async (res) => {
          if (!res.ok) return
          const json = (await res.json()) as {
            data?: { market_liquidity?: string | number | null; reallocatable_liquidity?: string | number | null }
          }
          next.marketLiquidityRaw = parseBigIntSafe(json?.data?.market_liquidity)
          next.reallocatableLiquidityRaw = parseBigIntSafe(json?.data?.reallocatable_liquidity)
          next.fetchedAt = now
        })
        .catch(() => undefined)
    )
  }

  if (needsRatesAndCol) {
    tasks.push(
      fetch(`${MORPHO_REST_ORIGIN}/v0/blue/markets/${key}/apy-averages`, {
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
          if (totalCol !== null) next.totalCollateralRaw = totalCol
        })
        .catch(() => undefined)
    )

    next.ratesFetchedAt = now
  }

  await Promise.allSettled(tasks)
  morphoDynamicCache.set(key, next)
  return next
}

async function enrichMarketsWithMorpho(chain: string, rawMarkets: unknown[]): Promise<unknown[]> {
  const chainId = MORPHO_CHAIN_ID[chain]
  if (!chainId || rawMarkets.length === 0) return rawMarkets

  const [metaMap, curatorsByAddr] = await Promise.all([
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
  const tokenPriceByAddr = new Map<string, number>()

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
    const loanPriceUsd = tokenPriceByAddr.get(loanAddr) ?? null
    const colPriceUsd = tokenPriceByAddr.get(colAddr) ?? null
    const loanDecimals = Number.isInteger(m.loanAsset?.decimals) ? m.loanAsset.decimals : (loanInfo?.decimals ?? 6)
    const colDecimals = Number.isInteger(m.collateralAsset?.decimals) ? m.collateralAsset.decimals : (colInfo?.decimals ?? 18)

    const meta = metaMap.get(id)
    const dyn = dynamicByMarket.get(id)
    const trustedRaw = trustedMap.get(id) ?? []

    const marketLiq = dyn ? bigIntToDecimalNumber(dyn.marketLiquidityRaw, loanDecimals) : null
    const reallocLiq = dyn ? bigIntToDecimalNumber(dyn.reallocatableLiquidityRaw, loanDecimals) : null
    const totalLiquidityAmount =
      marketLiq !== null && reallocLiq !== null ? marketLiq + reallocLiq : marketLiq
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
        ...(loanPriceUsd !== null ? { priceUsd: loanPriceUsd } : {}),
      },
      collateralAsset: {
        ...m.collateralAsset,
        ...(colInfo?.logoUri ? { logoUri: colInfo.logoUri } : {}),
        ...(colPriceUsd !== null ? { priceUsd: colPriceUsd } : {}),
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
  const rawPositions: Array<{
    market_id?: string
    borrow_shares?: string | number | null
    collateral_assets?: string | number | null
  }> = []

  try {
    let cursor: string | null = null
    const seenCursors = new Set<string>()
    for (let page = 0; page < MAX_BORROW_POSITIONS_PAGES; page += 1) {
      const params = new URLSearchParams({
        chain_ids: String(chainId),
        active_only: 'true',
        limit: '50',
      })
      if (cursor) params.set('cursor', cursor)
      const res = await fetch(
        `${MORPHO_REST_ORIGIN}/v0/blue/users/${normalizedWallet}/positions?${params.toString()}`,
        { signal: AbortSignal.timeout(5_000) }
      )
      if (!res.ok) return null
      const json = (await res.json()) as {
        data?: Array<{
          market_id?: string
          borrow_shares?: string | number | null
          collateral_assets?: string | number | null
        }>
        cursor?: string | null
      }
      if (Array.isArray(json?.data)) {
        rawPositions.push(...json.data)
      }
      const nextCursor = typeof json?.cursor === 'string' && json.cursor.trim() ? json.cursor.trim() : null
      if (!nextCursor || seenCursors.has(nextCursor)) break
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }
  } catch {
    return null
  }

  const activePositions = rawPositions.filter((pos) => {
    const marketId = String(pos?.market_id || '').trim().toLowerCase()
    if (!/^0x[a-f0-9]{64}$/.test(marketId)) return false
    const borrowShares = parseBigIntSafe(pos?.borrow_shares) ?? 0n
    const collateralAssets = parseBigIntSafe(pos?.collateral_assets) ?? 0n
    return borrowShares > 0n || collateralAssets > 0n
  })

  if (activePositions.length === 0) return []

  // Reuse cached market metadata when /api/borrow?action=markets ran recently.
  const cachedMarkets = (marketCache.get(chain)?.markets ?? []) as Array<Record<string, unknown>>
  const cachedMarketById = new Map<string, Record<string, unknown>>()
  for (const m of cachedMarkets) {
    const id = String(m?.marketId || '').trim().toLowerCase()
    if (id) cachedMarketById.set(id, m)
  }

  const loans = await mapWithConcurrency(activePositions, 4, async (pos) => {
    const marketId = String(pos.market_id || '').trim().toLowerCase()
    const [detailRes, perfRes, marketRes] = await Promise.allSettled([
      fetch(`${MORPHO_REST_ORIGIN}/v0/blue/markets/${chainId}:${marketId}/users/${normalizedWallet}/position`, {
        signal: AbortSignal.timeout(4_500),
      }),
      fetch(
        `${MORPHO_REST_ORIGIN}/v0/blue/markets/${chainId}:${marketId}/users/${normalizedWallet}/position/performance`,
        { signal: AbortSignal.timeout(4_500) }
      ),
      fetch(`${MORPHO_REST_ORIGIN}/v0/blue/markets/${chainId}:${marketId}`, {
        signal: AbortSignal.timeout(4_500),
      }),
    ])

    const detail =
      detailRes.status === 'fulfilled' && detailRes.value.ok
        ? ((await detailRes.value.json()) as { data?: Record<string, unknown> })?.data ?? null
        : null
    const perf =
      perfRes.status === 'fulfilled' && perfRes.value.ok
        ? ((await perfRes.value.json()) as { data?: Record<string, unknown> })?.data ?? null
        : null
    const marketMeta =
      marketRes.status === 'fulfilled' && marketRes.value.ok
        ? ((await marketRes.value.json()) as { data?: Record<string, unknown> })?.data ?? null
        : null

    const loanAddr = String(marketMeta?.loan_token || '').trim().toLowerCase()
    const colAddr = String(marketMeta?.collateral_token || '').trim().toLowerCase()
    const [loanInfo, colInfo, loanPrice, colPrice] = await Promise.all([
      loanAddr ? getMorphoTokenInfo(chainId, loanAddr) : Promise.resolve(null),
      colAddr ? getMorphoTokenInfo(chainId, colAddr) : Promise.resolve(null),
      loanAddr ? getMorphoTokenPrice(chainId, loanAddr) : Promise.resolve(null),
      colAddr ? getMorphoTokenPrice(chainId, colAddr) : Promise.resolve(null),
    ])

    const cachedMarket = cachedMarketById.get(marketId)
    const cachedLoan =
      cachedMarket?.loanAsset && typeof cachedMarket.loanAsset === 'object'
        ? (cachedMarket.loanAsset as Record<string, unknown>)
        : null
    const cachedCol =
      cachedMarket?.collateralAsset && typeof cachedMarket.collateralAsset === 'object'
        ? (cachedMarket.collateralAsset as Record<string, unknown>)
        : null

    const loanSymbol = loanInfo?.symbol ?? String(cachedLoan?.symbol || 'USDC')
    const loanDecimals = loanInfo?.decimals ?? (typeof cachedLoan?.decimals === 'number' ? cachedLoan.decimals : 6)
    const colSymbol = colInfo?.symbol ?? String(cachedCol?.symbol || 'COLLATERAL')
    const colDecimals = colInfo?.decimals ?? (typeof cachedCol?.decimals === 'number' ? cachedCol.decimals : 18)

    const borrowRaw = parseBigIntSafe(detail?.borrow_assets)
    const colRaw = parseBigIntSafe(detail?.collateral_assets ?? pos.collateral_assets)
    const netCostRaw = parseBigIntSafe(perf?.borrow_net_cost_assets)
    const lltvRaw = parseBigIntSafe(marketMeta?.lltv_wad)
    const lltv = lltvRaw !== null ? Number(lltvRaw) / 1e18 : toNullableFinite(cachedMarket?.lltv)

    const borrowFormatted = borrowRaw !== null ? formatBigIntUnits(borrowRaw, loanDecimals) : null
    const colFormatted = colRaw !== null ? formatBigIntUnits(colRaw, colDecimals) : null
    const accruedFormatted = netCostRaw !== null ? formatBigIntUnits(netCostRaw, loanDecimals) : null

    const borrowNum = borrowRaw !== null ? bigIntToDecimalNumber(borrowRaw, loanDecimals) : null
    const colNum = colRaw !== null ? bigIntToDecimalNumber(colRaw, colDecimals) : null

    const effectiveLoanPrice =
      loanPrice ?? (loanSymbol.toUpperCase() === 'USDC' ? 1 : toNullableFinite(cachedLoan?.priceUsd))
    const effectiveColPrice = colPrice ?? toNullableFinite(cachedCol?.priceUsd)

    const loanUsd = borrowNum !== null && effectiveLoanPrice !== null ? borrowNum * effectiveLoanPrice : null
    const colUsd = colNum !== null && effectiveColPrice !== null ? colNum * effectiveColPrice : null

    const ltv = loanUsd !== null && colUsd !== null && colUsd > 0 ? loanUsd / colUsd : null
    const healthFactor =
      loanUsd !== null && loanUsd > 0 && colUsd !== null && lltv !== null
        ? (colUsd * lltv) / loanUsd
        : null
    const liquidationPrice =
      borrowNum !== null &&
      colNum !== null &&
      colNum > 0 &&
      lltv !== null &&
      lltv > 0 &&
      effectiveLoanPrice !== null &&
      effectiveLoanPrice > 0
        ? {
            amount: ((borrowNum * effectiveLoanPrice) / (colNum * lltv)).toFixed(2),
            token: 'USD',
          }
        : null

    const borrowApy = toNullableFinite(cachedMarket?.borrowApy)

    return {
      loanId: `${chainId}:${marketId}:${normalizedWallet}`,
      chain,
      marketId,
      walletAddress: normalizedWallet,
      dataStatus: 'LIVE',
      collateral: colFormatted !== null ? { token: colSymbol, amount: colFormatted } : null,
      borrowed: borrowFormatted !== null ? { token: loanSymbol, amount: borrowFormatted } : null,
      principalBorrowed: null,
      accruedInterest: accruedFormatted !== null ? { token: loanSymbol, amount: accruedFormatted } : null,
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
  try {
    const url = new URL(req.url)
    const action = (url.searchParams.get('action') || 'markets').trim().toLowerCase()
    const chain = (url.searchParams.get('chain') || 'Arc').trim()

    if (!ALLOWED_CHAINS.has(chain)) {
      return apiError(`Unsupported Borrow chain: ${chain}`, 'UNSUPPORTED_CHAIN', 400)
    }

    const kit = getKit()

    if (action === 'markets') {
      const forceRefresh = url.searchParams.get('refresh') === 'true'
      const now = Date.now()
      const cached = !forceRefresh ? marketCache.get(chain) : undefined
      if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
        return apiSuccess(
          { chain, markets: cached.markets, totalCount: cached.markets.length, cached: true },
          200,
          { 'Cache-Control': 'public, max-age=15, stale-while-revalidate=30' }
        )
      }

      // Borrow Service read/quote routes forbid config.apiKey and reject it with a validation error.
      const [result, aaveMarkets] = await Promise.all([
        kit.borrow.exploreMarkets({
          chain: chain as any,
        }),
        chain === 'Arc' ? fetchAaveBorrowMarkets(chain, forceRefresh) : Promise.resolve([]),
      ])
      const rawMarkets = Array.isArray(result?.markets) ? result.markets : []
      const morphoMarkets = await enrichMarketsWithMorpho(chain, rawMarkets)
      const markets = [...morphoMarkets, ...aaveMarkets]
      marketCache.set(chain, { markets, fetchedAt: now })
      return apiSuccess(
        { chain, markets, totalCount: markets.length, cached: false },
        200,
        { 'Cache-Control': 'public, max-age=15, stale-while-revalidate=30' }
      )
    }

    if (action === 'aave-loans') {
      const wallet = (url.searchParams.get('wallet') || '').trim()
      if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) {
        return apiError('Valid EVM wallet address is required.', 'INVALID_WALLET', 400)
      }
      const { borrows, supplies, userReserveStates, spokePositions } = await fetchAaveUserPositions(wallet, chain)
      return apiSuccess({ chain, wallet, borrows, supplies, userReserveStates, spokePositions })
    }

    if (action === 'loans') {
      const wallet = (url.searchParams.get('wallet') || '').trim()
      if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) {
        return apiError('Valid EVM wallet address is required.', 'INVALID_WALLET', 400)
      }
      const [morphoLoans, circleLoans] = await Promise.all([
        fetchMorphoBlueUserLoans(chain, wallet),
        kit.borrow
          .getLoans({ walletAddress: wallet, chain: chain as any })
          .then((res) =>
            Array.isArray((res as any)?.loans) ? ((res as any).loans as Array<Record<string, unknown>>) : []
          )
          .catch(() => [] as Array<Record<string, unknown>>),
      ])

      if (morphoLoans !== null) {
        const circleLoanIdByMarket = new Map<string, string>()
        for (const cl of circleLoans) {
          const mid = String(cl?.marketId || '').trim().toLowerCase()
          const lid = String(cl?.loanId || '').trim()
          if (mid && lid) circleLoanIdByMarket.set(mid, lid)
        }
        const merged = morphoLoans.map((loan) => {
          const mid = String(loan.marketId || '').trim().toLowerCase()
          const circleId = circleLoanIdByMarket.get(mid)
          return circleId ? { ...loan, loanId: circleId } : loan
        })
        return apiSuccess({ chain, wallet, loans: merged, source: 'morpho-rest' })
      }

      return apiSuccess({ chain, wallet, loans: circleLoans, source: 'circle-fallback' })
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

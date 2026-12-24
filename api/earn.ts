// api/earn.ts
// Server-side read proxy for Circle App Kit Earn vault discovery (Arc Mainnet).
// Keeps both Circle API keys strictly server-side (App Kit rejects API keys passed from browsers)
// and caches vault listings briefly to stay within Circle rate limits.

import { getCircleApiKey } from './_utils/circleCredentials.js'
import { fetchAaveEarnVaults, fetchAaveExecutionPlan, fetchAaveUserPositions } from './_utils/aaveV4.js'
import { AppKit } from '@circle-fin/app-kit'
import { apiError, apiSuccess } from './_utils/apiResponse.js'
import { isHiddenEarnVault } from '../src/config/earnVaultBlacklist.js'

const CACHE_TTL_MS = 30_000
const MORPHO_META_CACHE_TTL_MS = 6 * 60 * 60 * 1000 // Immutable contract/curator metadata
const MORPHO_ALLOC_CACHE_TTL_MS = 10 * 60 * 1000 // Active exposure allocations
const MORPHO_TOKEN_CACHE_TTL_MS = 24 * 60 * 60 * 1000 // Immutable token symbol & logo
const MORPHO_PERF_CACHE_TTL_MS = 60 * 1000 // User position performance snapshot
const MORPHO_REST_ORIGIN = 'https://api.morpho.org'
const ALLOWED_CHAINS = new Set(['Arc', 'Arc_Testnet'])
const ALLOWED_SORT_BY = new Set(['apy', 'tvl', 'name'])

interface CachedVaultsEntry {
  vaults: unknown[]
  totalCount: number
  fetchedAt: number
}

interface MorphoVaultMeta {
  creationTimestamp: number | null
  creationBlockNumber: string | null
  curatorAddress: string | null
  ownerAddress: string | null
}

interface MorphoCuratorInfo {
  name: string
  imageUrl: string | null
  verified: boolean
}

interface MorphoTokenInfo {
  symbol: string
  logoUri: string | null
}

interface MorphoCollateralExposure {
  assetAddress: string
  allocatedAssets: bigint
}

interface CachedMorphoMetaEntry {
  byAddress: Map<string, MorphoVaultMeta>
  fetchedAt: number
}

interface CachedCuratorsEntry {
  byAddress: Map<string, MorphoCuratorInfo>
  byName: Map<string, MorphoCuratorInfo>
  fetchedAt: number
}

interface MorphoVaultStateMeta {
  totalAssets: bigint
  idleAssets: bigint
}

interface CachedAllocEntry {
  exposures: MorphoCollateralExposure[]
  state: MorphoVaultStateMeta | null
  fetchedAt: number
}

interface CachedTokenEntry {
  info: MorphoTokenInfo
  fetchedAt: number
}

interface MorphoPositionPerformanceEntry {
  vaultAddress: string
  netEarningsAssets: string | null
  returnOnCapital: number | null
  accountingMethod: string | null
  lastIndexedBlock: string | null
}

const vaultCache = new Map<string, CachedVaultsEntry>()
const morphoMetaCache = new Map<string, CachedMorphoMetaEntry>()
const morphoCuratorCache = new Map<string, CachedCuratorsEntry>()
const morphoAllocCache = new Map<string, CachedAllocEntry>()
const morphoTokenCache = new Map<string, CachedTokenEntry>()
const morphoPerfCache = new Map<string, { entry: MorphoPositionPerformanceEntry | null; fetchedAt: number }>()
let sharedKit: AppKit | null = null

const MORPHO_CHAIN_ID: Record<string, number> = {
  Arc: 5042,
}

const ARC_RPC_URLS: Record<string, readonly string[]> = {
  Arc: [
    'https://rpc.mainnet.arc.io',
    'https://rpc.blockdaemon.mainnet.arc.io',
    'https://rpc.drpc.mainnet.arc.io',
    'https://rpc.quicknode.mainnet.arc.io',
  ],
}

interface ContractCreationMeta {
  creationTimestamp: number
  creationBlockNumber: string
}

const contractCreationCache = new Map<string, ContractCreationMeta>()
const contractCreationInFlight = new Map<string, Promise<ContractCreationMeta | null>>()

async function jsonRpcCall(rpcUrl: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(4_000),
  })
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`)
  const json = (await res.json()) as { result?: unknown; error?: { message?: string } }
  if (json.error) throw new Error(json.error.message || `RPC error on ${method}`)
  return json.result
}

async function resolveContractCreationMeta(
  chain: string,
  address: string
): Promise<ContractCreationMeta | null> {
  const chainId = MORPHO_CHAIN_ID[chain]
  const rpcUrls = ARC_RPC_URLS[chain]
  const addr = address.trim().toLowerCase()
  if (!chainId || !rpcUrls || !/^0x[a-f0-9]{40}$/.test(addr)) return null

  const key = `${chainId}:${addr}`
  const cached = contractCreationCache.get(key)
  if (cached) return cached

  const pending = contractCreationInFlight.get(key)
  if (pending) return pending

  const job = (async (): Promise<ContractCreationMeta | null> => {
    for (const rpcUrl of rpcUrls) {
      try {
        const latestHex = await jsonRpcCall(rpcUrl, 'eth_blockNumber', [])
        const latest = Number(BigInt(String(latestHex)))
        if (!Number.isFinite(latest) || latest <= 0) continue

        const latestCode = await jsonRpcCall(rpcUrl, 'eth_getCode', [addr, 'latest'])
        if (typeof latestCode !== 'string' || latestCode === '0x' || latestCode.length <= 2) {
          return null
        }

        // Binary search the first block where contract bytecode exists.
        let lo = 0
        let hi = latest
        while (lo < hi) {
          const mid = Math.floor((lo + hi) / 2)
          const code = await jsonRpcCall(rpcUrl, 'eth_getCode', [addr, `0x${mid.toString(16)}`])
          if (typeof code === 'string' && code !== '0x' && code.length > 2) {
            hi = mid
          } else {
            lo = mid + 1
          }
        }

        const block = (await jsonRpcCall(rpcUrl, 'eth_getBlockByNumber', [`0x${lo.toString(16)}`, false])) as {
          timestamp?: string
        } | null
        if (!block?.timestamp) continue
        const ts = Number(BigInt(block.timestamp))
        if (!Number.isFinite(ts) || ts <= 0) continue

        const meta: ContractCreationMeta = {
          creationTimestamp: Math.floor(ts),
          creationBlockNumber: String(lo),
        }
        contractCreationCache.set(key, meta)
        return meta
      } catch {
        // Try next RPC endpoint.
      }
    }
    return null
  })().finally(() => {
    contractCreationInFlight.delete(key)
  })

  contractCreationInFlight.set(key, job)
  return job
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

async function getMorphoVaultMetaMap(chain: string): Promise<Map<string, MorphoVaultMeta>> {
  const chainId = MORPHO_CHAIN_ID[chain]
  if (!chainId) return new Map()

  const now = Date.now()
  const cached = morphoMetaCache.get(chain)
  if (cached && now - cached.fetchedAt < MORPHO_META_CACHE_TTL_MS) {
    return cached.byAddress
  }

  const byAddress = new Map<string, MorphoVaultMeta>()
  try {
    let cursor: string | null = null
    const seenCursors = new Set<string>()
    for (let page = 0; page < 5; page += 1) {
      const params = new URLSearchParams({ chain_ids: String(chainId), limit: '50' })
      if (cursor) params.set('cursor', cursor)
      const res = await fetch(`${MORPHO_REST_ORIGIN}/v0/vaults-v2?${params.toString()}`, {
        signal: AbortSignal.timeout(4_000),
      })
      if (!res.ok) break
      const json = (await res.json()) as {
        data?: Array<{
          vault_address?: string
          creation_timestamp?: number | string | null
          creation_block_number?: number | string | null
          curator?: string | null
          owner?: string | null
        }>
        cursor?: string | null
      }
      const rows = Array.isArray(json?.data) ? json.data : []
      for (const row of rows) {
        const addr = String(row?.vault_address || '').trim().toLowerCase()
        if (!/^0x[a-f0-9]{40}$/.test(addr)) continue
        const tsNum = Number(row?.creation_timestamp)
        const curatorRaw = String(row?.curator || '').trim().toLowerCase()
        const ownerRaw = String(row?.owner || '').trim().toLowerCase()
        byAddress.set(addr, {
          creationTimestamp: Number.isFinite(tsNum) && tsNum > 0 ? Math.floor(tsNum) : null,
          creationBlockNumber: row?.creation_block_number != null ? String(row.creation_block_number) : null,
          curatorAddress: /^0x[a-f0-9]{40}$/.test(curatorRaw) ? curatorRaw : null,
          ownerAddress: /^0x[a-f0-9]{40}$/.test(ownerRaw) ? ownerRaw : null,
        })
      }
      const nextCursor = typeof json?.cursor === 'string' && json.cursor.trim() ? json.cursor.trim() : null
      if (!nextCursor || seenCursors.has(nextCursor)) break
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }
    if (byAddress.size > 0) {
      morphoMetaCache.set(chain, { byAddress, fetchedAt: now })
    }
  } catch {
    if (cached) return cached.byAddress
  }
  return byAddress
}

async function getMorphoCuratorsMaps(chain: string): Promise<CachedCuratorsEntry> {
  const empty: CachedCuratorsEntry = { byAddress: new Map(), byName: new Map(), fetchedAt: 0 }
  const chainId = MORPHO_CHAIN_ID[chain]
  if (!chainId) return empty

  const now = Date.now()
  const cached = morphoCuratorCache.get(chain)
  if (cached && now - cached.fetchedAt < MORPHO_META_CACHE_TTL_MS) {
    return cached
  }

  const byAddress = new Map<string, MorphoCuratorInfo>()
  const byName = new Map<string, MorphoCuratorInfo>()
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
        byName.set(name.toLowerCase(), info)
        for (const a of Array.isArray(row?.addresses) ? row.addresses : []) {
          if (a?.chain_id !== chainId) continue
          const addr = String(a?.curator_address || '').trim().toLowerCase()
          if (/^0x[a-f0-9]{40}$/.test(addr)) byAddress.set(addr, info)
        }
      }
      const entry: CachedCuratorsEntry = { byAddress, byName, fetchedAt: now }
      if (byName.size > 0) morphoCuratorCache.set(chain, entry)
      return entry
    }
  } catch {
    if (cached) return cached
  }
  return cached ?? empty
}

function matchCurator(
  curators: CachedCuratorsEntry,
  meta: MorphoVaultMeta | undefined,
  circleManagerName: string
): MorphoCuratorInfo | null {
  if (meta?.curatorAddress) {
    const hit = curators.byAddress.get(meta.curatorAddress)
    if (hit) return hit
  }
  if (meta?.ownerAddress) {
    const hit = curators.byAddress.get(meta.ownerAddress)
    if (hit) return hit
  }
  const needle = circleManagerName.trim().toLowerCase()
  if (needle) {
    const exact = curators.byName.get(needle)
    if (exact) return exact
    for (const [key, info] of curators.byName.entries()) {
      if (key.includes(needle) || needle.includes(key)) return info
    }
  }
  return null
}

async function getMorphoVaultAllocAndState(
  chainId: number,
  vaultAddress: string
): Promise<{ exposures: MorphoCollateralExposure[]; state: MorphoVaultStateMeta | null }> {
  const key = `${chainId}:${vaultAddress}`
  const now = Date.now()
  const cached = morphoAllocCache.get(key)
  if (cached && now - cached.fetchedAt < MORPHO_ALLOC_CACHE_TTL_MS) {
    return { exposures: cached.exposures, state: cached.state }
  }

  let exposures: MorphoCollateralExposure[] = cached?.exposures ?? []
  let state: MorphoVaultStateMeta | null = cached?.state ?? null

  const [allocRes, stateRes] = await Promise.allSettled([
    fetch(`${MORPHO_REST_ORIGIN}/v0/vaults-v2/${chainId}:${vaultAddress}/allocations`, {
      signal: AbortSignal.timeout(4_000),
    }),
    fetch(`${MORPHO_REST_ORIGIN}/v1/vaults-v2/${chainId}:${vaultAddress}/state`, {
      signal: AbortSignal.timeout(4_000),
    }),
  ])

  if (allocRes.status === 'fulfilled' && allocRes.value.ok) {
    try {
      const json = (await allocRes.value.json()) as {
        data?: {
          unscoped_caps?: Array<{
            cap_type?: string
            collateral_address?: string
            allocated_assets?: string | number | null
          }>
        }
      }
      const caps = Array.isArray(json?.data?.unscoped_caps) ? json.data.unscoped_caps : []
      const next: MorphoCollateralExposure[] = []
      for (const cap of caps) {
        if (cap?.cap_type !== 'collateral') continue
        const addr = String(cap?.collateral_address || '').trim().toLowerCase()
        if (!/^0x[a-f0-9]{40}$/.test(addr)) continue
        let allocated = 0n
        try {
          allocated = BigInt(String(cap?.allocated_assets ?? '0'))
        } catch {
          allocated = 0n
        }
        if (allocated > 0n) next.push({ assetAddress: addr, allocatedAssets: allocated })
      }
      exposures = next
    } catch {
      // Preserve previous cached exposures on parse failure.
    }
  }

  if (stateRes.status === 'fulfilled' && stateRes.value.ok) {
    try {
      const json = (await stateRes.value.json()) as {
        data?: { total_assets?: string | number | null; idle_assets?: string | number | null }
      }
      const totalRaw = json?.data?.total_assets
      const idleRaw = json?.data?.idle_assets
      if (totalRaw != null && idleRaw != null) {
        state = {
          totalAssets: BigInt(String(totalRaw)),
          idleAssets: BigInt(String(idleRaw)),
        }
      }
    } catch {
      // Preserve previous cached state on parse failure.
    }
  }

  morphoAllocCache.set(key, { exposures, state, fetchedAt: now })
  return { exposures, state }
}

async function getMorphoTokenInfo(chainId: number, address: string): Promise<MorphoTokenInfo | null> {
  const key = `${chainId}:${address}`
  const now = Date.now()
  const cached = morphoTokenCache.get(key)
  if (cached && now - cached.fetchedAt < MORPHO_TOKEN_CACHE_TTL_MS) {
    return cached.info
  }

  try {
    const res = await fetch(`${MORPHO_REST_ORIGIN}/v0/tokens/${chainId}:${address}`, {
      signal: AbortSignal.timeout(4_000),
    })
    if (!res.ok) return cached?.info ?? null
    const json = (await res.json()) as {
      data?: { symbol?: string; logo_uri?: string | null }
    }
    const symbol = String(json?.data?.symbol || '').trim()
    if (!symbol) return cached?.info ?? null
    const info: MorphoTokenInfo = { symbol, logoUri: safeHttpsUrl(json?.data?.logo_uri) }
    morphoTokenCache.set(key, { info, fetchedAt: now })
    return info
  } catch {
    return cached?.info ?? null
  }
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

async function enrichVaultsWithMorpho(
  chain: string,
  rawVaults: unknown[],
  metaMap: Map<string, MorphoVaultMeta>,
  curators: CachedCuratorsEntry
): Promise<unknown[]> {
  const chainId = MORPHO_CHAIN_ID[chain]
  if (!chainId || rawVaults.length === 0) return rawVaults

  const morphoTargets: string[] = []
  const vedaCreationTargets: string[] = []
  for (const item of rawVaults) {
    if (!item || typeof item !== 'object') continue
    const v = item as Record<string, unknown>
    const proto = String(v.protocol || '').trim().toUpperCase()
    const addr = String(v.vaultAddress || v.address || '').trim().toLowerCase()
    if (!/^0x[a-f0-9]{40}$/.test(addr)) continue
    if (proto === 'MORPHO') {
      morphoTargets.push(addr)
    } else if (proto === 'VEDA' && !metaMap.get(addr)?.creationTimestamp) {
      vedaCreationTargets.push(addr)
    }
  }

  // Fetch active collateral exposures + idle state only for Morpho vaults (bounded concurrency).
  const exposureByVault = new Map<string, MorphoCollateralExposure[]>()
  const stateByVault = new Map<string, MorphoVaultStateMeta>()
  const vedaCreationByVault = new Map<string, ContractCreationMeta>()
  await Promise.all([
    mapWithConcurrency(morphoTargets, 4, async (addr) => {
      const { exposures, state } = await getMorphoVaultAllocAndState(chainId, addr)
      exposureByVault.set(addr, exposures)
      if (state) stateByVault.set(addr, state)
    }),
    mapWithConcurrency(vedaCreationTargets, 2, async (addr) => {
      const created = await resolveContractCreationMeta(chain, addr)
      if (created) vedaCreationByVault.set(addr, created)
    }),
  ])

  // Collect every unique collateral address across Circle rows and Morpho allocations.
  const tokenAddrs = new Set<string>()
  for (const item of rawVaults) {
    if (!item || typeof item !== 'object') continue
    const v = item as Record<string, unknown>
    const cols = Array.isArray(v.collateral) ? v.collateral : []
    for (const c of cols) {
      const a = String((c as Record<string, unknown>)?.assetAddress || '').trim().toLowerCase()
      if (/^0x[a-f0-9]{40}$/.test(a)) tokenAddrs.add(a)
    }
  }
  for (const exps of exposureByVault.values()) {
    for (const e of exps) tokenAddrs.add(e.assetAddress)
  }

  const tokenInfoByAddr = new Map<string, MorphoTokenInfo>()
  await mapWithConcurrency([...tokenAddrs], 6, async (addr) => {
    const info = await getMorphoTokenInfo(chainId, addr)
    if (info) tokenInfoByAddr.set(addr, info)
  })

  return rawVaults.map((item) => {
    if (!item || typeof item !== 'object') return item
    const v = item as Record<string, unknown>
    const addr = String(v.vaultAddress || v.address || '').trim().toLowerCase()
    const meta = metaMap.get(addr)
    const managerObj = (v.manager && typeof v.manager === 'object' ? v.manager : null) as Record<string, unknown> | null
    const circleManagerName = String(managerObj?.name || '')
    const curatorInfo = matchCurator(curators, meta, circleManagerName)

    const existingCollateral = Array.isArray(v.collateral)
      ? (v.collateral as Array<Record<string, unknown>>).map((c) => {
          const cAddr = String(c?.assetAddress || '').trim().toLowerCase()
          const tok = tokenInfoByAddr.get(cAddr)
          return tok?.logoUri ? { ...c, logoUri: tok.logoUri } : c
        })
      : []

    const morphoExps = exposureByVault.get(addr) ?? []
    const morphoState = stateByVault.get(addr) ?? null
    const assetScale = 1_000_000 // USDC and EURC on Arc both use 6 decimals
    const idleAssets =
      morphoState && morphoState.idleAssets >= 0n
        ? Number(morphoState.idleAssets) / assetScale
        : null
    const idleAllocationPct =
      morphoState && morphoState.totalAssets > 0n
        ? Number((morphoState.idleAssets * 10_000n) / morphoState.totalAssets) / 10_000
        : null

    let mergedCollateral = existingCollateral.map((c) => {
      const cAddr = String(c?.assetAddress || '').trim().toLowerCase()
      const match = morphoExps.find((e) => e.assetAddress === cAddr)
      if (!match) return c
      const allocatedAmount = Number(match.allocatedAssets) / assetScale
      const pct =
        morphoState && morphoState.totalAssets > 0n
          ? Number((match.allocatedAssets * 10_000n) / morphoState.totalAssets) / 10_000
          : c.allocationPct
      return { ...c, allocatedAmount, allocationPct: pct }
    })

    if (morphoExps.length > 0) {
      const seenAddrs = new Set(
        mergedCollateral
          .filter((c) => String(c?.asset || '').toLowerCase() !== 'idle')
          .map((c) => String(c?.assetAddress || '').trim().toLowerCase())
          .filter(Boolean)
      )
      const totalDenom =
        morphoState && morphoState.totalAssets > 0n
          ? morphoState.totalAssets
          : morphoExps.reduce((sum, e) => sum + e.allocatedAssets, 0n)
      const extras: Array<Record<string, unknown>> = []
      for (const exp of morphoExps) {
        if (seenAddrs.has(exp.assetAddress)) continue
        const tok = tokenInfoByAddr.get(exp.assetAddress)
        if (!tok) continue
        const pct = totalDenom > 0n ? Number((exp.allocatedAssets * 10_000n) / totalDenom) / 10_000 : 0
        extras.push({
          asset: tok.symbol,
          assetAddress: exp.assetAddress,
          lltv: 0,
          supplyUsd: 0,
          allocatedAmount: Number(exp.allocatedAssets) / assetScale,
          allocationPct: pct,
          logoUri: tok.logoUri,
        })
      }
      if (extras.length > 0) {
        mergedCollateral = [...mergedCollateral, ...extras]
      }
    }

    const vedaCreated = vedaCreationByVault.get(addr)
    return {
      ...v,
      creationTimestamp: meta?.creationTimestamp ?? vedaCreated?.creationTimestamp ?? null,
      creationBlockNumber: meta?.creationBlockNumber ?? vedaCreated?.creationBlockNumber ?? null,
      curatorImage: curatorInfo?.imageUrl ?? null,
      curatorVerified: curatorInfo?.verified ?? false,
      curatorDisplayName: curatorInfo?.name ?? null,
      idleAssets,
      idleAllocationPct,
      collateral: mergedCollateral,
    }
  })
}

function getKit(): AppKit {
  if (!sharedKit) {
    sharedKit = new AppKit()
  }
  return sharedKit
}

export async function GET(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url)
    const action = (url.searchParams.get('action') || 'vaults').trim().toLowerCase()
    const chain = (url.searchParams.get('chain') || 'Arc').trim()
    const asset = (url.searchParams.get('asset') || '').trim().toUpperCase()
    const protocol = (url.searchParams.get('protocol') || '').trim().toUpperCase()
    const sortByRaw = (url.searchParams.get('sortBy') || 'tvl').trim().toLowerCase()
    const forceRefresh = url.searchParams.get('refresh') === 'true'

    if (!ALLOWED_CHAINS.has(chain)) {
      return apiError(`Unsupported Earn chain: ${chain}`, 'UNSUPPORTED_CHAIN', 400)
    }

    if (action === 'aave-positions') {
      const wallet = (url.searchParams.get('wallet') || '').trim()
      if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) {
        return apiError('Valid EVM wallet address is required.', 'INVALID_WALLET', 400)
      }
      const { supplies } = await fetchAaveUserPositions(wallet, chain)
      return apiSuccess({ chain, wallet, supplies })
    }

    if (action === 'morpho-performance') {
      const wallet = (url.searchParams.get('wallet') || '').trim().toLowerCase()
      if (!/^0x[a-f0-9]{40}$/.test(wallet)) {
        return apiError('Valid EVM wallet address is required.', 'INVALID_WALLET', 400)
      }
      const chainId = MORPHO_CHAIN_ID[chain]
      if (!chainId) {
        return apiSuccess({ chain, wallet, performances: {} })
      }
      const vaultsParam = (url.searchParams.get('vaults') || '').trim()
      const requestedVaults = Array.from(
        new Set(
          vaultsParam
            .split(',')
            .map((v) => v.trim().toLowerCase())
            .filter((v) => /^0x[a-f0-9]{40}$/.test(v))
        )
      ).slice(0, 20)

      if (requestedVaults.length === 0) {
        return apiSuccess({ chain, wallet, performances: {} })
      }

      const now = Date.now()
      const performances: Record<string, MorphoPositionPerformanceEntry | null> = {}
      await Promise.all(
        requestedVaults.map(async (vaultAddr) => {
          const perfKey = `${chainId}:${vaultAddr}:${wallet}`
          const cachedPerf = !forceRefresh ? morphoPerfCache.get(perfKey) : undefined
          if (cachedPerf && now - cachedPerf.fetchedAt < MORPHO_PERF_CACHE_TTL_MS) {
            performances[vaultAddr] = cachedPerf.entry
            return
          }
          try {
            const res = await fetch(
              `${MORPHO_REST_ORIGIN}/v0/vaults-v2/${chainId}:${vaultAddr}/users/${wallet}/position/performance`,
              { signal: AbortSignal.timeout(4_000) }
            )
            if (!res.ok) {
              performances[vaultAddr] = cachedPerf?.entry ?? null
              return
            }
            const json = (await res.json()) as { data?: Record<string, unknown> | null }
            const d = json?.data
            if (!d || typeof d !== 'object') {
              performances[vaultAddr] = null
              morphoPerfCache.set(perfKey, { entry: null, fetchedAt: now })
              return
            }
            const rawNet = d.net_earnings_assets
            const netEarningsAssets =
              typeof rawNet === 'string' && /^-?\d+$/.test(rawNet.trim()) ? rawNet.trim() : null
            const rawRoc = d.return_on_capital
            const returnOnCapital =
              typeof rawRoc === 'number' && Number.isFinite(rawRoc) ? rawRoc : null
            const entry: MorphoPositionPerformanceEntry = {
              vaultAddress: vaultAddr,
              netEarningsAssets,
              returnOnCapital,
              accountingMethod: typeof d.accounting_method === 'string' ? d.accounting_method : null,
              lastIndexedBlock:
                d.last_indexed_block != null ? String(d.last_indexed_block) : null,
            }
            performances[vaultAddr] = entry
            morphoPerfCache.set(perfKey, { entry, fetchedAt: now })
          } catch {
            performances[vaultAddr] = cachedPerf?.entry ?? null
          }
        })
      )
      return apiSuccess({ chain, wallet, performances })
    }

    const sortBy = (ALLOWED_SORT_BY.has(sortByRaw) ? sortByRaw : 'tvl') as 'apy' | 'tvl' | 'name'
    const cacheKey = `${chain}|${asset}|${protocol}|${sortBy}`
    const now = Date.now()
    const cached = !forceRefresh ? vaultCache.get(cacheKey) : undefined

    if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
      return apiSuccess(
        {
          chain,
          vaults: cached.vaults,
          totalCount: cached.totalCount,
          cached: true,
        },
        200,
        { 'Cache-Control': 'public, max-age=15, stale-while-revalidate=30' }
      )
    }

    const apiKey = getCircleApiKey(chain === 'Arc' ? 'mainnet' : 'testnet')
    const kit = getKit()
    const shouldFetchCircle = !protocol || protocol !== 'AAVE'
    const shouldFetchAave = (!protocol || protocol === 'AAVE') && chain === 'Arc'
    const [result, morphoMeta, morphoCurators, aaveVaultsRaw] = await Promise.all([
      shouldFetchCircle
        ? kit.earn.exploreVaults({
            chain: chain as any,
            ...(asset ? { asset } : {}),
            ...(protocol ? { protocol } : {}),
            sortBy,
            ...(apiKey ? { config: { apiKey } } : {}),
          })
        : Promise.resolve({ vaults: [] }),
      shouldFetchCircle ? getMorphoVaultMetaMap(chain) : Promise.resolve(new Map()),
      shouldFetchCircle ? getMorphoCuratorsMaps(chain) : Promise.resolve({ byAddress: new Map(), byName: new Map(), fetchedAt: 0 }),
      shouldFetchAave ? fetchAaveEarnVaults(chain, forceRefresh) : Promise.resolve([]),
    ])

    const rawVaults = (Array.isArray(result?.vaults) ? result.vaults : []).filter((item) => {
      if (!item || typeof item !== 'object') return false
      const v = item as Record<string, unknown>
      const addr = String(v.vaultAddress || v.address || '')
      const name = String(v.name || '')
      const lp = (v.liquidityProfile && typeof v.liquidityProfile === 'object' ? v.liquidityProfile : null) as Record<string, unknown> | null
      const totalDeposits = Number.parseFloat(String(v.totalDeposits ?? lp?.totalDeposits ?? 0))
      return !isHiddenEarnVault(addr, name, Number.isFinite(totalDeposits) ? totalDeposits : 0)
    })
    const morphoVaults = shouldFetchCircle
      ? await enrichVaultsWithMorpho(chain, rawVaults, morphoMeta, morphoCurators)
      : []
    const aaveVaults = asset
      ? aaveVaultsRaw.filter((v) => String((v as Record<string, unknown>)?.asset || '').toUpperCase() === asset)
      : aaveVaultsRaw
    const vaults = [...morphoVaults, ...aaveVaults]
    const totalCount = vaults.length

    vaultCache.set(cacheKey, { vaults, totalCount, fetchedAt: now })

    return apiSuccess(
      {
        chain,
        vaults,
        totalCount,
        cached: false,
      },
      200,
      { 'Cache-Control': 'public, max-age=15, stale-while-revalidate=30' }
    )
  } catch (err: any) {
    return apiError(
      err?.message || 'Failed to fetch Circle Earn vaults.',
      'EARN_VAULTS_FETCH_FAILED',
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
      return apiError(`Unsupported Earn chain: ${chain}`, 'UNSUPPORTED_CHAIN', 400)
    }
    if (action !== 'supply' && action !== 'withdraw') {
      return apiError(`Unsupported Earn action: ${action}`, 'INVALID_ACTION', 400)
    }
    const plan = await fetchAaveExecutionPlan({
      chain,
      action,
      reserveId: String(body.reserveId || ''),
      sender: String(body.sender || ''),
      amount: body.amount !== undefined ? String(body.amount) : undefined,
      max: body.max === true,
      ...(typeof body.useAsCollateral === 'boolean' ? { useAsCollateral: body.useAsCollateral } : {}),
    })
    return apiSuccess({ chain, action, plan })
  } catch (err: any) {
    return apiError(
      err?.message || 'Failed to build Aave V4 Earn execution plan.',
      'AAVE_EXECUTION_PLAN_FAILED',
      400
    )
  }
}

import { collectPages, morphoPages } from '../_utils/defiPages.js'
import { BoundedMap, defiFetch, incomplete, forced } from '../_utils/defiRead.js'
import { tokenPrice } from '../_utils/defiPrices.js'
import { catalog, privateResponse } from '../_utils/defiCatalog.js'
// api/earn.ts
// Server-side read proxy for Circle App Kit Earn vault discovery (Arc Mainnet).
// Keeps both Circle API keys strictly server-side (App Kit rejects API keys passed from browsers)
// and caches vault listings briefly to stay within Circle rate limits.

import { getCircleApiKey } from '../_utils/circleCredentials.js'
import { previewWithdrawal, fetchAaveEarnVaults, fetchAaveExecutionPlan, fetchAaveUserPositions } from '../_utils/aaveV4.js'
import { AppKit } from '@circle-fin/app-kit'
import { apiError, apiSuccess } from '../_utils/apiResponse.js'
import { isHiddenEarnVault } from '../../src/config/earnVaultBlacklist.js'

const MORPHO_META_CACHE_TTL_MS = 6 * 60 * 60 * 1000 // Immutable contract/curator metadata
const MORPHO_ALLOC_CACHE_TTL_MS = 10 * 60 * 1000 // Active exposure allocations
const MORPHO_TOKEN_CACHE_TTL_MS = 24 * 60 * 60 * 1000 // Immutable token symbol & logo
const MORPHO_PERF_CACHE_TTL_MS = 60 * 1000 // User position performance snapshot
const MORPHO_REST_ORIGIN = 'https://api.morpho.org'
const ALLOWED_CHAINS = new Set(['Arc', 'Arc_Testnet'])
const ALLOWED_SORT_BY = new Set(['apy', 'tvl', 'name'])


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
  decimals: number | null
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
  fetchedAt: number
  stale?: boolean
}

const morphoMetaCache = new BoundedMap<string, CachedMorphoMetaEntry>()
const morphoCuratorCache = new BoundedMap<string, CachedCuratorsEntry>()
const morphoAllocCache = new BoundedMap<string, CachedAllocEntry>()
const morphoTokenCache = new BoundedMap<string, CachedTokenEntry>()
const morphoPerfCache = new BoundedMap<string, { entry: MorphoPositionPerformanceEntry | null; fetchedAt: number }>()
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

const contractCreationCache = new BoundedMap<string, ContractCreationMeta>()
const contractCreationInFlight = new BoundedMap<string, Promise<ContractCreationMeta | null>>()

async function jsonRpcCall(rpcUrl: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await defiFetch(rpcUrl, {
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
  if (!forced() && cached && now - cached.fetchedAt < MORPHO_META_CACHE_TTL_MS) {
    return cached.byAddress
  }

  const byAddress = new Map<string, MorphoVaultMeta>()
  try {
    const result = await morphoPages<{
      vault_address?: string
      creation_timestamp?: number | string | null
      creation_block_number?: number | string | null
      curator?: string | null
      owner?: string | null
    }>('/v0/vaults-v2', {
      chain_ids: String(chainId), limit: '50',
    })
    if (!result.complete && cached) return cached.byAddress
    for (const row of result.rows) {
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
    if (!byAddress.size) throw new Error('Empty Morpho vault metadata.')
    if (result.complete) morphoMetaCache.set(chain, { byAddress, fetchedAt: now })
  } catch {
    incomplete('Morpho')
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
  if (!forced() && cached && now - cached.fetchedAt < MORPHO_META_CACHE_TTL_MS) {
    return cached
  }

  const byAddress = new Map<string, MorphoCuratorInfo>()
  const byName = new Map<string, MorphoCuratorInfo>()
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
  } catch {
    incomplete('Morpho')
    if (cached) return cached
  }
  return cached ?? empty
}

function matchCurator(curators: CachedCuratorsEntry, meta: MorphoVaultMeta | undefined) {
  return meta?.curatorAddress ? curators.byAddress.get(meta.curatorAddress) ?? null : null
}

async function getMorphoVaultAllocAndState(
  chainId: number,
  vaultAddress: string
): Promise<{ exposures: MorphoCollateralExposure[]; state: MorphoVaultStateMeta | null }> {
  const key = `${chainId}:${vaultAddress}`
  const now = Date.now()
  const cached = morphoAllocCache.get(key)
  if (!forced() && cached && now - cached.fetchedAt < MORPHO_ALLOC_CACHE_TTL_MS) {
    return { exposures: cached.exposures, state: cached.state }
  }

  let allocationsOk = false
  let stateOk = false
  let exposures: MorphoCollateralExposure[] = cached?.exposures ?? []
  let state: MorphoVaultStateMeta | null = cached?.state ?? null

  const [allocRes, stateRes] = await Promise.allSettled([
    defiFetch(`${MORPHO_REST_ORIGIN}/v0/vaults-v2/${chainId}:${vaultAddress}/allocations`, {
      signal: AbortSignal.timeout(4_000),
    }),
    defiFetch(`${MORPHO_REST_ORIGIN}/v1/vaults-v2/${chainId}:${vaultAddress}/state`, {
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
      if (!Array.isArray(json?.data?.unscoped_caps)) throw new Error('Missing allocations.')
      const caps = json.data.unscoped_caps
      const next: MorphoCollateralExposure[] = []
      for (const cap of caps) {
        if (cap?.cap_type !== 'collateral') continue
        const addr = String(cap?.collateral_address || '').trim().toLowerCase()
        if (!/^0x[a-f0-9]{40}$/.test(addr)) continue
        let allocated = 0n
        try {
          allocated = BigInt(String(cap?.allocated_assets ?? '0'))
        } catch {
          throw new Error('Invalid allocation.')
        }
        if (allocated > 0n) next.push({ assetAddress: addr, allocatedAssets: allocated })
      }
      exposures = next
      allocationsOk = true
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
        stateOk = true
      }
    } catch {
      // Preserve previous cached state on parse failure.
    }
  }

  if (allocationsOk && stateOk) morphoAllocCache.set(key, { exposures, state, fetchedAt: Date.now() })
  else {
    incomplete('Morpho allocations / state')
    if (cached) return cached
  }
  return { exposures, state }
}

async function getMorphoTokenInfo(chainId: number, address: string): Promise<MorphoTokenInfo | null> {
  const key = `${chainId}:${address}`
  const now = Date.now()
  const cached = morphoTokenCache.get(key)
  if (!forced() && cached && now - cached.fetchedAt < MORPHO_TOKEN_CACHE_TTL_MS) {
    return cached.info
  }

  try {
    const res = await defiFetch(`${MORPHO_REST_ORIGIN}/v0/tokens/${chainId}:${address}`, {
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

async function getVaultAssetPrice(chainId: number, address: string) {
  if (!/^0x[a-f0-9]{40}$/i.test(address)) return null
  try {
    const record = await tokenPrice(chainId, address)
    return record.fresh ? record : null
  } catch {
    return null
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

export async function enrichVaultsWithMorpho(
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
      else incomplete('Veda creation date')
    }),
  ])

  // Collect every unique underlying and collateral address across Circle rows and Morpho allocations.
  const tokenAddrs = new Set<string>()
  const vaultAssetAddrs = new Set<string>()
  for (const item of rawVaults) {
    if (!item || typeof item !== 'object') continue
    const v = item as Record<string, unknown>
    const assetAddr = String(v.assetAddress || '').trim().toLowerCase()
    if (/^0x[a-f0-9]{40}$/.test(assetAddr)) {
      tokenAddrs.add(assetAddr)
      vaultAssetAddrs.add(assetAddr)
    }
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
  const assetPriceByAddr = new Map<string, NonNullable<Awaited<ReturnType<typeof getVaultAssetPrice>>>>()
  await Promise.all([
    mapWithConcurrency([...tokenAddrs], 6, async (addr) => {
      const info = await getMorphoTokenInfo(chainId, addr)
      if (info) tokenInfoByAddr.set(addr, info)
    }),
    mapWithConcurrency([...vaultAssetAddrs], 6, async (addr) => {
      const price = await getVaultAssetPrice(chainId, addr)
      if (price) assetPriceByAddr.set(addr, price)
    }),
  ])

  return rawVaults.map((item) => {
    if (!item || typeof item !== 'object') return item
    const v = item as Record<string, unknown>
    const addr = String(v.vaultAddress || v.address || '').trim().toLowerCase()
    const assetAddr = String(v.assetAddress || '').trim().toLowerCase()
    const assetInfo = /^0x[a-f0-9]{40}$/.test(assetAddr) ? tokenInfoByAddr.get(assetAddr) : undefined
    const assetPrice = /^0x[a-f0-9]{40}$/.test(assetAddr) ? assetPriceByAddr.get(assetAddr) : undefined
    const meta = metaMap.get(addr)
    const curatorInfo = matchCurator(curators, meta)

    const existingCollateral = Array.isArray(v.collateral)
      ? (v.collateral as Array<Record<string, unknown>>).map((c) => {
          const cAddr = String(c?.assetAddress || '').trim().toLowerCase()
          const tok = tokenInfoByAddr.get(cAddr)
          return tok?.logoUri ? { ...c, logoUri: tok.logoUri } : c
        })
      : []

    const morphoExps = exposureByVault.get(addr) ?? []
    const morphoState = stateByVault.get(addr) ?? null
    const rawDecimals = Number(v.assetDecimals)
    const resolvedDecimals =
      Number.isInteger(rawDecimals) && rawDecimals >= 0 && rawDecimals <= 36
        ? rawDecimals
        : assetInfo?.decimals != null && assetInfo.decimals >= 0 && assetInfo.decimals <= 36
          ? assetInfo.decimals
          : ['USDC', 'EURC'].includes(String(v.asset).toUpperCase())
            ? 6
            : null
    const assetScale = resolvedDecimals !== null ? 10 ** resolvedDecimals : null
    const idleAssets =
      morphoState && morphoState.idleAssets >= 0n && assetScale !== null
        ? Number(morphoState.idleAssets) / assetScale
        : null
    const idleAllocationPct =
      morphoState && morphoState.totalAssets > 0n
        ? Number((morphoState.idleAssets * 10_000n) / morphoState.totalAssets) / 10_000
        : null

    const mergedByAddr = new Map<string, Record<string, unknown>>()
    let mergedCollateral: Array<Record<string, unknown>> = []
    for (const c of existingCollateral) {
      const cAddr = String(c?.assetAddress || '').trim().toLowerCase()
      const match = /^0x[a-f0-9]{40}$/.test(cAddr) ? morphoExps.find((e) => e.assetAddress === cAddr) : undefined
      if (!match) {
        mergedCollateral.push(c)
        continue
      }
      const prev = mergedByAddr.get(cAddr)
      if (prev) {
        const prevSupply = Number(prev.supplyUsd)
        const curSupply = Number(c.supplyUsd)
        const prevLltv = Number(prev.lltv)
        const curLltv = Number(c.lltv)
        prev.supplyUsd = (Number.isFinite(prevSupply) ? prevSupply : 0) + (Number.isFinite(curSupply) ? curSupply : 0)
        prev.lltv = Math.max(Number.isFinite(prevLltv) ? prevLltv : 0, Number.isFinite(curLltv) ? curLltv : 0)
        if (!(morphoState && morphoState.totalAssets > 0n)) {
          const prevPct = Number(prev.allocationPct)
          const curPct = Number(c.allocationPct)
          if (Number.isFinite(prevPct) && Number.isFinite(curPct)) prev.allocationPct = prevPct + curPct
        }
        if (!prev.logoUri && c.logoUri) prev.logoUri = c.logoUri
        continue
      }
      const allocatedAmount = assetScale !== null ? Number(match.allocatedAssets) / assetScale : null
      const pct =
        morphoState && morphoState.totalAssets > 0n
          ? Number((match.allocatedAssets * 10_000n) / morphoState.totalAssets) / 10_000
          : c.allocationPct
      const entry: Record<string, unknown> = { ...c, allocatedAmount, allocationPct: pct }
      mergedByAddr.set(cAddr, entry)
      mergedCollateral.push(entry)
    }

    if (morphoExps.length > 0) {
      const seenAddrs = new Set(
        mergedCollateral
          .map((c) => String(c?.assetAddress || '').trim().toLowerCase())
          .filter(Boolean)
      )
      const totalDenom = morphoState?.totalAssets ?? 0n
      const extras: Array<Record<string, unknown>> = []
      for (const exp of morphoExps) {
        if (seenAddrs.has(exp.assetAddress)) continue
        seenAddrs.add(exp.assetAddress)
        const tok = tokenInfoByAddr.get(exp.assetAddress)
        // An unreadable token is still a risk of the vault: show it with its address and share.
        if (!tok) incomplete('Morpho token')
        const pct = totalDenom > 0n ? Number((exp.allocatedAssets * 10_000n) / totalDenom) / 10_000 : null
        extras.push({
          asset: tok?.symbol ?? 'Unknown',
          assetAddress: exp.assetAddress,
          lltv: 0,
          supplyUsd: 0,
          allocatedAmount: assetScale !== null ? Number(exp.allocatedAssets) / assetScale : null,
          allocationPct: pct,
          logoUri: tok?.logoUri ?? null,
        })
      }
      if (extras.length > 0) {
        mergedCollateral = [...mergedCollateral, ...extras]
      }
    }

    const vedaCreated = vedaCreationByVault.get(addr)
    return {
      ...v,
      ...(resolvedDecimals !== null ? { assetDecimals: resolvedDecimals } : {}),
      assetPriceUsd: assetPrice?.price ?? null,
      priceExpiresAt: assetPrice ? assetPrice.timestamp + 300_000 : 0,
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
  const params = new URL(req.url).searchParams
  const action = (params.get('action') || 'vaults').trim().toLowerCase()
  if (action === 'vaults' && !params.has('wallet')) return handleGet(req)
  return privateResponse(req, handleGet)
}

async function handleGet(req: Request): Promise<Response> {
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
      const positions = await fetchAaveUserPositions(wallet, chain)
      return apiSuccess({ chain, wallet, ...positions })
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
      )
      if (requestedVaults.length > 20) return apiError('Use batches of up to 20 vaults.', 'TOO_MANY_VAULTS', 400)

      if (requestedVaults.length === 0) {
        return apiSuccess({ chain, wallet, performances: {} })
      }

      const now = Date.now()
      const performances: Record<string, MorphoPositionPerformanceEntry | null> = {}
      await Promise.all(
        requestedVaults.map(async (vaultAddr) => {
          const perfKey = `${chainId}:${vaultAddr}:${wallet}`
          const cachedPerf = morphoPerfCache.get(perfKey)
          if (cachedPerf && now - cachedPerf.fetchedAt < (forceRefresh ? 15000 : MORPHO_PERF_CACHE_TTL_MS)) {
            performances[vaultAddr] = cachedPerf.entry
            return
          }
          try {
            const res = await defiFetch(
              `${MORPHO_REST_ORIGIN}/v0/vaults-v2/${chainId}:${vaultAddr}/users/${wallet}/position/performance`,
              { signal: AbortSignal.timeout(4_000) }
            )
            if (!res.ok) {
              performances[vaultAddr] = cachedPerf?.entry ? { ...cachedPerf.entry, stale: true } : null
              return
            }
            const json = (await res.json()) as { data?: Record<string, unknown> | null }
            const d = json?.data
            if (!d || typeof d !== 'object') {
              performances[vaultAddr] = cachedPerf?.entry ? { ...cachedPerf.entry, stale: true } : null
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
              fetchedAt: Date.now(),
              netEarningsAssets,
              returnOnCapital,
              accountingMethod: typeof d.accounting_method === 'string' ? d.accounting_method : null,
              lastIndexedBlock:
                d.last_indexed_block != null ? String(d.last_indexed_block) : null,
            }
            performances[vaultAddr] = entry
            morphoPerfCache.set(perfKey, { entry, fetchedAt: now })
          } catch {
            performances[vaultAddr] = cachedPerf?.entry ? { ...cachedPerf.entry, stale: true } : null
          }
        })
      )
      return apiSuccess({ chain, wallet, performances, attemptedAt: now })
    }

    const sortBy = (ALLOWED_SORT_BY.has(sortByRaw) ? sortByRaw : 'tvl') as 'apy' | 'tvl' | 'name'
    if (![asset, protocol].every(value => /^[A-Z0-9_-]{0,24}$/.test(value))) {
      return apiError('Invalid filter.', 'INVALID_FILTER', 400)
    }
    const providers: Record<string, (base: boolean) => Promise<unknown[]>> = {}
    if (protocol !== 'AAVE') {
      providers.Circle = async base => {
        const apiKey = getCircleApiKey(chain === 'Arc' ? 'mainnet' : 'testnet')
        const result = await collectPages('Circle', async (_, page) => {
          const batch = await getKit().earn.exploreVaults({
            page, pageSize: 100,
            chain: chain as any,
            ...(asset ? { asset } : {}),
            ...(protocol ? { protocol } : {}),
            sortBy,
            ...(apiKey ? { config: { apiKey } } : {}),
          })
          if (batch.pagination.page !== page || !Number.isInteger(batch.pagination.totalPages) ||
              batch.pagination.totalPages < (batch.vaults.length ? page : 0)) {
            throw new Error('Unexpected vault page.')
          }
          return { rows: batch.vaults, next: page < batch.pagination.totalPages ? String(page + 1) : null }
        })
        const rawVaults = result.rows.filter((item) => {
          if (!item || typeof item !== 'object') return false
          const v = item as Record<string, unknown>
          const addr = String(v.vaultAddress || v.address || '')
          const name = String(v.name || '')
          const lp = (v.liquidityProfile && typeof v.liquidityProfile === 'object' ? v.liquidityProfile : null) as Record<string, unknown> | null
          const totalDeposits = Number.parseFloat(String(v.totalDeposits ?? lp?.totalDeposits ?? ''))
          const rawPrice = Number.parseFloat(String(v.assetPriceUsd ?? ''))
          return !isHiddenEarnVault(addr, name, totalDeposits, Number.isFinite(rawPrice) ? rawPrice : null)
        })
        if (base) return rawVaults
        const [meta, curators] = await Promise.all([getMorphoVaultMetaMap(chain), getMorphoCuratorsMaps(chain)])
        return enrichVaultsWithMorpho(chain, rawVaults, meta, curators)
      }
    }
    if ((!protocol || protocol === 'AAVE') && chain === 'Arc') {
      providers.Aave = async base => {
        const vaults = await fetchAaveEarnVaults(chain, forced(), base)
        return asset ? vaults.filter(v => String((v as Record<string, unknown>).asset || '').toUpperCase() === asset) : vaults
      }
    }
    return await catalog(req, chain, 'vaults', asset || protocol || sortBy !== 'tvl' ? [asset, protocol, sortBy].join(':') : '', providers)
  } catch (err: any) {
    return apiError(
      err?.message || 'Failed to fetch Circle Earn vaults.',
      'EARN_VAULTS_FETCH_FAILED',
      502
    )
  }
}

export async function POST(req: Request): Promise<Response> {
  return privateResponse(req, handlePost)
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
      return apiError(`Unsupported Earn chain: ${chain}`, 'UNSUPPORTED_CHAIN', 400)
    }
    if (action === 'preview-withdraw' && chain === 'Arc') {
      const preview = await previewWithdrawal(String(body.reserveId || ''), String(body.sender || ''),
        String(body.amount || ''), body.max === true)
      return apiSuccess({ preview }, 200, { 'Cache-Control': 'private, no-store' })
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

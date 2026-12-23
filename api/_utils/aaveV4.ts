// api/_utils/aaveV4.ts
// Server-side adapter for Aave V4 on Arc Mainnet (chainId 5042) via AaveKit GraphQL.
// - Reads: Hub assets -> Earn vault rows; Spoke borrowable reserves -> Borrow market rows.
// - Positions: userSupplies & userBorrows for a wallet on Arc Mainnet.
// - Execution plans: supply / withdraw / borrow / repay calldata (official AaveKit ExecutionPlan).
// Fields with no Aave V4 equivalent (managementFee, creationTimestamp, trustedBy) stay null/empty
// so the UI tables render them cleanly as "—".

const AAVE_V4_GRAPHQL_URL = 'https://api.v4.aave.com/graphql'
const AAVE_CHAIN_ID: Record<string, number> = { Arc: 5042 }
const STATE_CACHE_TTL_MS = 30_000
const RATES_CACHE_TTL_MS = 5 * 60 * 1000
const CREATION_CACHE_TTL_MS = 6 * 60 * 60 * 1000
const SIX_HOURS_MS = 6 * 60 * 60 * 1000
const SAFE_RESERVE_ID_RE = /^[A-Za-z0-9+/=_-]+$/
const EVM_ADDR_RE = /^0x[a-fA-F0-9]{40}$/
const POSITIVE_DECIMAL_RE = /^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/

export type AaveExecutionAction = 'supply' | 'withdraw' | 'borrow' | 'repay'

export interface AaveTxRequest {
  to: `0x${string}`
  from: `0x${string}`
  data: `0x${string}`
  value: string
  chainId: number
}

export type AaveExecutionPlanResult =
  | { kind: 'ready'; transactions: AaveTxRequest[]; reason?: string }
  | { kind: 'approval_required'; transactions: AaveTxRequest[]; reason: string }
  | { kind: 'pre_action_required'; transactions: AaveTxRequest[]; reason: string }
  | { kind: 'insufficient_balance'; required: string; available: string; reason: string }

export interface AaveUserSupply {
  id: string
  reserveId: string
  spokeName: string
  spokeAddress: string
  symbol: string
  assetAddress: string
  decimals: number
  isCollateral: boolean
  balance: number
  balanceFormatted: string
  balanceUsd: number | null
  withdrawable: number
  withdrawableFormatted: string
}

export interface AaveUserBorrow {
  id: string
  reserveId: string
  marketId: string
  spokeName: string
  spokeAddress: string
  symbol: string
  assetAddress: string
  decimals: number
  debt: number
  debtFormatted: string
  debtUsd: number | null
  principal: number
  interest: number
  borrowApy: number | null
}

export interface AaveUserReserveState {
  borrowable: number
  suppliable: number
  balance: number
}

export interface AaveSpokePosition {
  spokeAddress: string
  spokeName: string
  healthFactor: number | null
  totalCollateralUsd: number
  totalDebtUsd: number
  maxBorrowingPowerUsd: number
  remainingBorrowingPowerUsd: number
}

export interface AaveApySample {
  date?: string | null
  avgRate?: { value?: string | number | null } | null
}

export interface AaveHubAssetRaw {
  id: string
  hub: { name: string; address: string }
  underlying: {
    address: string
    info: { symbol: string; name?: string | null; decimals: number; icon?: string | null }
  }
  summary: {
    supplied?: { amount?: { value?: string | null } | null; exchange?: { value?: string | null } | null } | null
    borrowed?: { amount?: { value?: string | null } | null; exchange?: { value?: string | null } | null } | null
    availableLiquidity?: { amount?: { value?: string | null } | null; exchange?: { value?: string | null } | null } | null
    supplyApy?: { value?: string | null } | null
    borrowApy?: { value?: string | null } | null
    trailingSupplyApy?: { value?: string | null } | null
    utilizationRate?: { value?: string | null } | null
  }
  settings?: {
    liquidityFee?: { value?: string | null } | null
  } | null
  collateralExposure?: {
    byAsset?: Array<{
      asset?: { underlying?: { address?: string | null; info?: { symbol?: string | null; icon?: string | null } | null } | null } | null
      amount?: { value?: string | null } | null
      value?: { value?: string | null } | null
      share?: { value?: string | null } | null
    }> | null
  } | null
}

export interface AaveReserveRaw {
  id: string
  spoke: { id: string; name: string; displayName?: string | null; address: string }
  asset: {
    id: string
    hub: { id: string; name: string; address: string }
    underlying: {
      address: string
      info: { symbol: string; name?: string | null; decimals: number; icon?: string | null }
    }
    summary: {
      supplied?: { amount?: { value?: string | null } | null; exchange?: { value?: string | null } | null } | null
      borrowed?: { amount?: { value?: string | null } | null; exchange?: { value?: string | null } | null } | null
      availableLiquidity?: { amount?: { value?: string | null } | null; exchange?: { value?: string | null } | null } | null
      utilizationRate?: { value?: string | null } | null
      supplyApy?: { value?: string | null } | null
      borrowApy?: { value?: string | null } | null
      trailingSupplyApy?: { value?: string | null } | null
    }
  }
  canBorrow: boolean
  canSupply: boolean
  canUseAsCollateral: boolean
  status?: { active?: boolean; paused?: boolean; frozen?: boolean } | null
  summary: {
    supplied?: { amount?: { value?: string | null } | null; exchange?: { value?: string | null } | null } | null
    borrowed?: { amount?: { value?: string | null } | null; exchange?: { value?: string | null } | null } | null
    borrowable?: { amount?: { value?: string | null } | null; exchange?: { value?: string | null } | null } | null
    supplyApy?: { value?: string | null } | null
    borrowApy?: { value?: string | null } | null
    trailingSupplyApy?: { value?: string | null } | null
  }
  settings?: {
    collateralFactor?: { value?: string | null } | null
  } | null
}

export interface AaveRateAverages {
  borrowRate6h: number | null
  borrowRate7d: number | null
  lendRate6h: number | null
  lendRate7d: number | null
}

interface PrimarySupplyReserve {
  reserveId: string
  spokeName: string
  spokeAddress: string
}

const earnCache = new Map<string, { vaults: unknown[]; fetchedAt: number }>()
const borrowCache = new Map<string, { markets: unknown[]; fetchedAt: number }>()
const rateHistoryCache = new Map<string, { byReserveId: Map<string, AaveRateAverages>; fetchedAt: number }>()
const creationDateCache = new Map<string, { byHubAssetId: Map<string, number>; fetchedAt: number }>()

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

function toNum(raw: unknown, fallback = 0): number {
  const n = typeof raw === 'number' ? raw : Number.parseFloat(String(raw ?? ''))
  return Number.isFinite(n) ? n : fallback
}

function toNullableNum(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const n = typeof raw === 'number' ? raw : Number.parseFloat(String(raw))
  return Number.isFinite(n) ? n : null
}

function deriveUnitPriceUsd(amountRaw: unknown, exchangeUsdRaw: unknown): number | null {
  const amount = toNullableNum(amountRaw)
  const exchange = toNullableNum(exchangeUsdRaw)
  if (amount === null || exchange === null || amount <= 0 || exchange <= 0) return null
  return exchange / amount
}

/** Computes 6h (latest 6h window) and 7d (full window) mean rates from Aave APY samples. */
export function computeApyAverages(samples: readonly AaveApySample[] | null | undefined): {
  avg6h: number | null
  avg7d: number | null
} {
  if (!Array.isArray(samples) || samples.length === 0) return { avg6h: null, avg7d: null }
  const parsed: Array<{ ts: number | null; rate: number }> = []
  for (const s of samples) {
    const rate = toNullableNum(s?.avgRate?.value)
    if (rate === null) continue
    const tsRaw = s?.date ? Date.parse(s.date) : Number.NaN
    parsed.push({ ts: Number.isFinite(tsRaw) ? tsRaw : null, rate })
  }
  if (parsed.length === 0) return { avg6h: null, avg7d: null }

  const avg7d = parsed.reduce((sum, p) => sum + p.rate, 0) / parsed.length
  const withTs = parsed.filter((p): p is { ts: number; rate: number } => p.ts !== null)
  let avg6h: number | null = null
  if (withTs.length > 0) {
    const latestTs = Math.max(...withTs.map((p) => p.ts))
    const cutoff = latestTs - SIX_HOURS_MS
    const recent = withTs.filter((p) => p.ts >= cutoff)
    if (recent.length > 0) {
      avg6h = recent.reduce((sum, p) => sum + p.rate, 0) / recent.length
    }
  }
  return { avg6h, avg7d }
}

function pickPrimarySupplyReservesByHubAsset(
  reserves: readonly AaveReserveRaw[]
): Map<string, PrimarySupplyReserve> {
  const byHubAsset = new Map<string, PrimarySupplyReserve>()
  for (const r of reserves) {
    if (!r?.status?.active || r?.status?.paused || !r?.canSupply) continue
    const hubAssetId = r.asset?.id
    if (!hubAssetId || !r.id) continue
    const spokeName = String(r.spoke?.displayName || r.spoke?.name || '').trim()
    const isMain = spokeName.toLowerCase() === 'main'
    const existing = byHubAsset.get(hubAssetId)
    if (!existing || isMain) {
      byHubAsset.set(hubAssetId, {
        reserveId: r.id,
        spokeName: spokeName || 'Main',
        spokeAddress: String(r.spoke?.address || ''),
      })
    }
  }
  return byHubAsset
}

/** Maps Aave V4 Hub assets into EarnVault-compatible API objects. */
export function mapAaveHubAssetsToEarnVaults(
  hubAssets: readonly AaveHubAssetRaw[],
  chain = 'Arc',
  primaryReserveByHubAsset?: ReadonlyMap<string, PrimarySupplyReserve>,
  creationTsByHubAsset?: ReadonlyMap<string, number>
): unknown[] {
  const out: unknown[] = []
  for (const ha of hubAssets) {
    const hubAddr = String(ha?.hub?.address || '').trim()
    if (!EVM_ADDR_RE.test(hubAddr)) continue
    const symbol = String(ha?.underlying?.info?.symbol || '').trim()
    if (!symbol) continue

    const decimals = Number.isInteger(ha?.underlying?.info?.decimals) ? ha.underlying.info.decimals : 6
    const totalDeposits = toNum(ha?.summary?.supplied?.amount?.value, 0)
    const availableLiquidity = toNum(ha?.summary?.availableLiquidity?.amount?.value, 0)
    const currentApy = toNum(ha?.summary?.supplyApy?.value, 0)
    const apy7d = toNullableNum(ha?.summary?.trailingSupplyApy?.value)
    const liquidityFee = toNullableNum(ha?.settings?.liquidityFee?.value)
    const assetPriceUsd = deriveUnitPriceUsd(
      ha?.summary?.supplied?.amount?.value,
      ha?.summary?.supplied?.exchange?.value
    )
    const primaryReserve = primaryReserveByHubAsset?.get(ha.id)

    const collateral = (ha?.collateralExposure?.byAsset ?? [])
      .map((item) => {
        const colSym = String(item?.asset?.underlying?.info?.symbol || '').trim()
        if (!colSym) return null
        return {
          asset: colSym,
          assetAddress: String(item?.asset?.underlying?.address || ''),
          lltv: 0,
          supplyUsd: toNum(item?.value?.value, 0),
          allocationPct: toNum(item?.share?.value, 0),
          allocatedAmount: null,
          logoUri: safeHttpsUrl(item?.asset?.underlying?.info?.icon),
        }
      })
      .filter((c): c is NonNullable<typeof c> => c !== null)

    out.push({
      id: `aave:${AAVE_CHAIN_ID[chain] ?? 5042}:${ha.id}`,
      vaultAddress: hubAddr,
      chain,
      name: `${ha.hub.name} ${symbol}`,
      protocol: 'AAVE',
      asset: symbol,
      assetAddress: String(ha?.underlying?.address || ''),
      assetDecimals: decimals,
      assetLogoUri: safeHttpsUrl(ha?.underlying?.info?.icon),
      assetPriceUsd,
      aaveReserveId: primaryReserve?.reserveId ?? null,
      spokeName: primaryReserve?.spokeName ?? null,
      spokeAddress: primaryReserve?.spokeAddress ?? null,
      apyProfile: {
        current: currentApy,
        d7: apy7d,
        d30: null,
      },
      currentApy,
      totalDeposits,
      liquidityProfile: {
        available: availableLiquidity,
        totalDeposits,
        status: availableLiquidity > 0 ? 'active' : 'low_liquidity',
      },
      liquidity: availableLiquidity,
      fee: {
        performance: liquidityFee,
        management: 0,
      },
      manager: { name: 'Aave DAO' },
      curatorDisplayName: 'Aave DAO',
      curatorImage: null,
      curatorVerified: true,
      circleGuarded: false,
      riskSignals: { circleSentinel: false, warnings: [] },
      collateral,
      status: 'active',
      asOf: null,
      creationTimestamp: creationTsByHubAsset?.get(ha.id) ?? null,
      idleAssets: null,
      idleAllocationPct: null,
    })
  }
  return out
}

/** Maps Aave V4 borrowable Spoke reserves into BorrowMarket-compatible API objects. */
export function mapAaveReservesToBorrowMarkets(
  reserves: readonly AaveReserveRaw[],
  rateHistoryByReserveId: ReadonlyMap<string, AaveRateAverages>,
  chain = 'Arc'
): unknown[] {
  // Group collateral-eligible reserves by spoke so each borrow row reflects the pooled spoke model.
  const collateralsBySpoke = new Map<
    string,
    Array<{
      reserveId: string
      canSupply: boolean
      symbol: string
      address: string
      decimals: number
      logoUri: string | null
      priceUsd: number | null
      collateralFactor: number | null
    }>
  >()

  for (const r of reserves) {
    if (!r?.status?.active || r?.status?.paused || !r?.canUseAsCollateral) continue
    const spokeId = r.spoke?.id
    const sym = String(r.asset?.underlying?.info?.symbol || '').trim()
    if (!spokeId || !sym) continue
    const list = collateralsBySpoke.get(spokeId) ?? []
    list.push({
      reserveId: r.id,
      canSupply: Boolean(r.canSupply),
      symbol: sym,
      address: String(r.asset.underlying.address || ''),
      decimals: Number.isInteger(r.asset.underlying.info.decimals) ? r.asset.underlying.info.decimals : 18,
      logoUri: safeHttpsUrl(r.asset.underlying.info.icon),
      priceUsd: deriveUnitPriceUsd(r.summary?.supplied?.amount?.value, r.summary?.supplied?.exchange?.value),
      collateralFactor: toNullableNum(r.settings?.collateralFactor?.value),
    })
    collateralsBySpoke.set(spokeId, list)
  }

  const out: unknown[] = []
  for (const r of reserves) {
    if (!r?.status?.active || r?.status?.paused || !r?.canBorrow) continue
    const loanSymbol = String(r.asset?.underlying?.info?.symbol || '').trim()
    if (!loanSymbol) continue

    const spokeCollaterals = collateralsBySpoke.get(r.spoke?.id) ?? []
    const primaryCollateral = spokeCollaterals[0] ?? null
    const maxCf = spokeCollaterals.reduce<number>(
      (max, c) => (c.collateralFactor !== null && c.collateralFactor > max ? c.collateralFactor : max),
      0
    )
    const loanPriceUsd =
      deriveUnitPriceUsd(r.summary?.supplied?.amount?.value, r.summary?.supplied?.exchange?.value) ??
      deriveUnitPriceUsd(r.asset?.summary?.supplied?.amount?.value, r.asset?.summary?.supplied?.exchange?.value)
    const totalCollateralAmount = toNullableNum(r.summary?.supplied?.amount?.value)
    const totalCollateralUsd = toNullableNum(r.summary?.supplied?.exchange?.value)
    const rates = rateHistoryByReserveId.get(r.id)
    const spokeName = String(r.spoke?.displayName || r.spoke?.name || '').trim() || null

    out.push({
      marketId: `aave:${AAVE_CHAIN_ID[chain] ?? 5042}:${r.id}`,
      aaveReserveId: r.id,
      protocol: 'AAVE',
      chain,
      spokeName,
      spokeAddress: String(r.spoke?.address || ''),
      loanAsset: {
        symbol: loanSymbol,
        address: String(r.asset.underlying.address || ''),
        decimals: Number.isInteger(r.asset.underlying.info.decimals) ? r.asset.underlying.info.decimals : 6,
        logoUri: safeHttpsUrl(r.asset.underlying.info.icon),
        priceUsd: loanPriceUsd,
      },
      collateralAsset: primaryCollateral
        ? {
            symbol: primaryCollateral.symbol,
            address: primaryCollateral.address,
            decimals: primaryCollateral.decimals,
            logoUri: primaryCollateral.logoUri,
            priceUsd: primaryCollateral.priceUsd,
          }
        : {
            symbol: '—',
            address: '',
            decimals: 18,
            logoUri: null,
            priceUsd: null,
          },
      collateralAssets: spokeCollaterals,
      lltv: spokeCollaterals.length > 0 ? maxCf : 0,
      borrowApy: toNum(r.summary?.borrowApy?.value, 0),
      utilization: toNum(r.asset?.summary?.utilizationRate?.value, 0),
      liquidity: {
        amount: String(r.summary?.borrowable?.amount?.value ?? '0'),
        token: loanSymbol,
        tokenAddress: String(r.asset.underlying.address || ''),
      },
      borrowAssets: {
        amount: String(r.summary?.borrowed?.amount?.value ?? '0'),
        token: loanSymbol,
      },
      refreshedAt: null,
      totalLiquidityAmount: toNullableNum(r.asset?.summary?.supplied?.amount?.value),
      reallocatableLiquidityAmount: null,
      totalCollateralAmount,
      totalCollateralUsd,
      borrowRate6h: rates?.borrowRate6h ?? null,
      borrowRate24h: null,
      borrowRate7d: rates?.borrowRate7d ?? null,
      borrowRate30d: null,
      lendRate6h: rates?.lendRate6h ?? null,
      lendRate24h: null,
      lendRate7d: rates?.lendRate7d ?? null,
      lendRate30d: null,
      trustedBy: [],
      oracleAddress: null,
      creationTimestamp: null,
    })
  }
  return out
}

function validateTxRequest(raw: unknown, expectedChainId: number): AaveTxRequest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Aave V4 returned an invalid transaction payload.')
  }
  const t = raw as Record<string, unknown>
  const to = String(t.to || '').trim()
  const from = String(t.from || '').trim()
  const data = String(t.data || '').trim()
  const value = String(t.value ?? '0').trim()
  const chainId = Number(t.chainId)

  if (!EVM_ADDR_RE.test(to) || !EVM_ADDR_RE.test(from)) {
    throw new Error('Aave V4 returned an invalid transaction address.')
  }
  if (!/^0x[a-fA-F0-9]*$/.test(data)) {
    throw new Error('Aave V4 returned invalid calldata.')
  }
  if (!/^\d+$/.test(value)) {
    throw new Error('Aave V4 returned an invalid transaction value.')
  }
  if (chainId !== expectedChainId) {
    throw new Error(`Aave V4 returned unexpected chainId ${chainId} (expected ${expectedChainId}).`)
  }
  return {
    to: to as `0x${string}`,
    from: from as `0x${string}`,
    data: data as `0x${string}`,
    value,
    chainId,
  }
}

/** Normalizes AaveKit ExecutionPlan union into validated sequential transactions. */
export function normalizeAaveExecutionPlan(
  plan: unknown,
  expectedChainId = 5042
): AaveExecutionPlanResult {
  if (!plan || typeof plan !== 'object') {
    throw new Error('Aave V4 did not return an execution plan.')
  }
  const p = plan as Record<string, unknown>
  const kind = String(p.__typename || '')

  if (kind === 'TransactionRequest') {
    return {
      kind: 'ready',
      transactions: [validateTxRequest(p, expectedChainId)],
    }
  }

  if (kind === 'Erc20ApprovalRequired') {
    const approvalsRaw = Array.isArray(p.approvals) ? p.approvals : []
    const approvalTxs = approvalsRaw.map((entry) =>
      validateTxRequest((entry as Record<string, unknown>)?.byTransaction, expectedChainId)
    )
    const targetTx = validateTxRequest(p.originalTransaction, expectedChainId)
    if (approvalTxs.length === 0) {
      throw new Error('Aave V4 reported approval required without approval transaction.')
    }
    return {
      kind: 'approval_required',
      transactions: [...approvalTxs, targetTx],
      reason: String(p.reason || 'Token approval required before executing transaction.'),
    }
  }

  if (kind === 'PreContractActionRequired') {
    const preTx = validateTxRequest(p.transaction, expectedChainId)
    const targetTx = validateTxRequest(p.originalTransaction, expectedChainId)
    return {
      kind: 'pre_action_required',
      transactions: [preTx, targetTx],
      reason: String(p.reason || 'Additional contract action required before executing transaction.'),
    }
  }

  if (kind === 'InsufficientBalanceError') {
    const reqObj = (p.required ?? {}) as Record<string, unknown>
    const availObj = (p.available ?? {}) as Record<string, unknown>
    const required = String(reqObj.value ?? '0')
    const available = String(availObj.value ?? '0')
    return {
      kind: 'insufficient_balance',
      required,
      available,
      reason: `Insufficient balance: need ${required}, available ${available}.`,
    }
  }

  throw new Error(`Unsupported Aave V4 execution plan type: ${kind || 'unknown'}`)
}

async function queryAaveGraphQLRaw<T>(
  query: string,
  timeoutMs = 6_000
): Promise<{ data: T | null; errorMessage: string | null }> {
  try {
    const res = await fetch(AAVE_V4_GRAPHQL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const json = (await res.json()) as {
      data?: T | null
      errors?: Array<{ message?: string }>
    }
    const errMsg = Array.isArray(json?.errors)
      ? json.errors.map((e) => String(e?.message || '').trim()).filter(Boolean).join('; ') || null
      : null
    if (!res.ok) {
      return { data: null, errorMessage: errMsg || `Aave V4 API responded with HTTP ${res.status}.` }
    }
    return { data: json?.data ?? null, errorMessage: errMsg }
  } catch (err) {
    return {
      data: null,
      errorMessage: err instanceof Error ? err.message : 'Aave V4 GraphQL request failed.',
    }
  }
}

async function queryAaveGraphQL<T>(query: string, timeoutMs = 5_000): Promise<T | null> {
  const { data } = await queryAaveGraphQLRaw<T>(query, timeoutMs)
  return data
}

const PLAN_FRAGMENT = `{
  __typename
  ... on TransactionRequest { to from data value chainId }
  ... on Erc20ApprovalRequired {
    reason
    approvals { byTransaction { to from data value chainId } }
    originalTransaction { to from data value chainId }
  }
  ... on PreContractActionRequired {
    reason
    transaction { to from data value chainId }
    originalTransaction { to from data value chainId }
  }
  ... on InsufficientBalanceError {
    required { value }
    available { value }
  }
}`

/** Requests an official Aave V4 ExecutionPlan for supply / withdraw / borrow / repay on Arc Mainnet. */
export async function fetchAaveExecutionPlan(params: {
  chain: string
  action: AaveExecutionAction
  reserveId: string
  sender: string
  amount?: string
  max?: boolean
  useAsCollateral?: boolean
}): Promise<AaveExecutionPlanResult> {
  const chainId = AAVE_CHAIN_ID[params.chain]
  if (!chainId) throw new Error(`Unsupported Aave V4 chain: ${params.chain}`)

  const reserveId = String(params.reserveId || '').trim()
  if (!SAFE_RESERVE_ID_RE.test(reserveId)) {
    throw new Error('Invalid Aave V4 reserveId.')
  }

  const sender = String(params.sender || '').trim()
  if (!EVM_ADDR_RE.test(sender)) {
    throw new Error('Valid EVM wallet address is required.')
  }

  const useMax = Boolean(params.max) && (params.action === 'withdraw' || params.action === 'repay')
  const amount = String(params.amount || '').trim()
  if (!useMax) {
    if (!POSITIVE_DECIMAL_RE.test(amount) || Number.parseFloat(amount) <= 0) {
      throw new Error('Enter a valid positive amount.')
    }
  }

  let queryField: string
  if (params.action === 'supply') {
    const colArg = typeof params.useAsCollateral === 'boolean' ? `, useAsCollateral: ${params.useAsCollateral}` : ''
    queryField = `plan: supply(request: { reserve: "${reserveId}", amount: { erc20: { value: "${amount}" } }, sender: "${sender}"${colArg} }) ${PLAN_FRAGMENT}`
  } else if (params.action === 'withdraw') {
    const amtInput = useMax ? `{ max: true }` : `{ exact: "${amount}" }`
    queryField = `plan: withdraw(request: { reserve: "${reserveId}", amount: { erc20: ${amtInput} }, sender: "${sender}" }) ${PLAN_FRAGMENT}`
  } else if (params.action === 'borrow') {
    queryField = `plan: borrow(request: { reserve: "${reserveId}", amount: { erc20: { value: "${amount}" } }, sender: "${sender}" }) ${PLAN_FRAGMENT}`
  } else {
    const amtInput = useMax ? `{ max: true }` : `{ exact: "${amount}" }`
    queryField = `plan: repay(request: { reserve: "${reserveId}", amount: { erc20: { value: ${amtInput} } }, sender: "${sender}" }) ${PLAN_FRAGMENT}`
  }

  const { data, errorMessage } = await queryAaveGraphQLRaw<{ plan?: unknown }>(`{ ${queryField} }`, 10_000)
  if (!data?.plan) {
    const cleanMsg = (errorMessage || 'Aave V4 failed to build execution plan.').replace(/^bad request:\s*/i, '')
    throw new Error(cleanMsg)
  }

  return normalizeAaveExecutionPlan(data.plan, chainId)
}

/** Fetches user's active Aave V4 supplies, borrows, per-reserve limits, and spoke positions on Arc Mainnet. */
export async function fetchAaveUserPositions(
  walletAddress: string,
  chain = 'Arc'
): Promise<{
  supplies: AaveUserSupply[]
  borrows: AaveUserBorrow[]
  userReserveStates: Record<string, AaveUserReserveState>
  spokePositions: Record<string, AaveSpokePosition>
}> {
  const chainId = AAVE_CHAIN_ID[chain]
  const wallet = String(walletAddress || '').trim()
  if (!chainId || !EVM_ADDR_RE.test(wallet)) {
    return { supplies: [], borrows: [], userReserveStates: {}, spokePositions: {} }
  }

  const data = await queryAaveGraphQL<{
    supplies?: Array<{
      id: string
      isCollateral?: boolean
      reserve: {
        id: string
        spoke: { name?: string; displayName?: string | null; address?: string }
        asset: { underlying: { address?: string; info?: { symbol?: string; decimals?: number } } }
      }
      balance?: { amount?: { value?: string | null }; exchange?: { value?: string | null } }
      withdrawable?: { amount?: { value?: string | null } }
    }>
    borrows?: Array<{
      id: string
      reserve: {
        id: string
        spoke: { name?: string; displayName?: string | null; address?: string }
        asset: { underlying: { address?: string; info?: { symbol?: string; decimals?: number } } }
        summary?: { borrowApy?: { value?: string | null } | null } | null
      }
      debt?: { amount?: { value?: string | null }; exchange?: { value?: string | null } }
      principal?: { amount?: { value?: string | null } }
      interest?: { amount?: { value?: string | null } }
    }>
    reserveStates?: Array<{
      id: string
      userState?: {
        borrowable?: { amount?: { value?: string | null } | null } | null
        suppliable?: { amount?: { value?: string | null } | null } | null
        balance?: { amount?: { value?: string | null } | null } | null
      } | null
    }>
    positions?: Array<{
      spoke?: { address?: string | null; name?: string | null; displayName?: string | null } | null
      healthFactor?: { current?: string | number | null } | null
      totalCollateral?: { current?: { value?: string | null } | null } | null
      totalDebt?: { current?: { value?: string | null } | null } | null
      maxBorrowingPower?: { value?: string | null } | null
      remainingBorrowingPower?: { value?: string | null } | null
    }>
  }>(`{
    supplies: userSupplies(request: { query: { userChains: { user: "${wallet}", chainIds: [${chainId}] } }, orderBy: { amount: DESC }, includeZeroBalances: false }) {
      id
      isCollateral
      reserve {
        id
        spoke { name displayName address }
        asset { underlying { address info { symbol decimals } } }
      }
      balance { amount { value } exchange { value } }
      withdrawable { amount { value } }
    }
    borrows: userBorrows(request: { query: { userChains: { user: "${wallet}", chainIds: [${chainId}] } }, orderBy: { amount: DESC }, includeZeroBalances: false }) {
      id
      reserve {
        id
        spoke { name displayName address }
        asset { underlying { address info { symbol decimals } } }
        summary { borrowApy { value } }
      }
      debt { amount { value } exchange { value } }
      principal { amount { value } }
      interest { amount { value } }
    }
    reserveStates: reserves(request: { query: { chainIds: [${chainId}] }, user: "${wallet}" }) {
      id
      userState {
        borrowable { amount { value } }
        suppliable { amount { value } }
        balance { amount { value } }
      }
    }
    positions: userPositions(request: { user: "${wallet}", filter: { chainIds: [${chainId}] } }) {
      spoke { address name displayName }
      healthFactor { current }
      totalCollateral { current { value } }
      totalDebt { current { value } }
      maxBorrowingPower { value }
      remainingBorrowingPower { value }
    }
  }`, 8_000)

  const supplies: AaveUserSupply[] = (data?.supplies ?? []).map((s) => {
    const balanceFormatted = String(s.balance?.amount?.value ?? '0')
    const withdrawableFormatted = String(s.withdrawable?.amount?.value ?? '0')
    return {
      id: s.id,
      reserveId: s.reserve.id,
      spokeName: String(s.reserve.spoke?.displayName || s.reserve.spoke?.name || 'Main'),
      spokeAddress: String(s.reserve.spoke?.address || ''),
      symbol: String(s.reserve.asset?.underlying?.info?.symbol || ''),
      assetAddress: String(s.reserve.asset?.underlying?.address || ''),
      decimals: Number.isInteger(s.reserve.asset?.underlying?.info?.decimals)
        ? Number(s.reserve.asset.underlying.info!.decimals)
        : 6,
      isCollateral: Boolean(s.isCollateral),
      balance: toNum(balanceFormatted, 0),
      balanceFormatted,
      balanceUsd: toNullableNum(s.balance?.exchange?.value),
      withdrawable: toNum(withdrawableFormatted, 0),
      withdrawableFormatted,
    }
  })

  const borrows: AaveUserBorrow[] = (data?.borrows ?? []).map((b) => {
    const debtFormatted = String(b.debt?.amount?.value ?? '0')
    return {
      id: b.id,
      reserveId: b.reserve.id,
      marketId: `aave:${chainId}:${b.reserve.id}`,
      spokeName: String(b.reserve.spoke?.displayName || b.reserve.spoke?.name || 'Main'),
      spokeAddress: String(b.reserve.spoke?.address || ''),
      symbol: String(b.reserve.asset?.underlying?.info?.symbol || ''),
      assetAddress: String(b.reserve.asset?.underlying?.address || ''),
      decimals: Number.isInteger(b.reserve.asset?.underlying?.info?.decimals)
        ? Number(b.reserve.asset.underlying.info!.decimals)
        : 6,
      debt: toNum(debtFormatted, 0),
      debtFormatted,
      debtUsd: toNullableNum(b.debt?.exchange?.value),
      principal: toNum(b.principal?.amount?.value, 0),
      interest: toNum(b.interest?.amount?.value, 0),
      borrowApy: toNullableNum(b.reserve.summary?.borrowApy?.value),
    }
  })

  const userReserveStates: Record<string, AaveUserReserveState> = {}
  for (const rs of data?.reserveStates ?? []) {
    if (!rs?.id || !rs.userState) continue
    userReserveStates[`aave:${chainId}:${rs.id}`] = {
      borrowable: Math.max(0, toNum(rs.userState.borrowable?.amount?.value, 0)),
      suppliable: Math.max(0, toNum(rs.userState.suppliable?.amount?.value, 0)),
      balance: Math.max(0, toNum(rs.userState.balance?.amount?.value, 0)),
    }
  }

  const spokePositions: Record<string, AaveSpokePosition> = {}
  for (const p of data?.positions ?? []) {
    const spokeAddr = String(p?.spoke?.address || '').trim()
    if (!EVM_ADDR_RE.test(spokeAddr)) continue
    spokePositions[spokeAddr.toLowerCase()] = {
      spokeAddress: spokeAddr,
      spokeName: String(p?.spoke?.displayName || p?.spoke?.name || 'Main'),
      healthFactor: toNullableNum(p?.healthFactor?.current),
      totalCollateralUsd: Math.max(0, toNum(p?.totalCollateral?.current?.value, 0)),
      totalDebtUsd: Math.max(0, toNum(p?.totalDebt?.current?.value, 0)),
      maxBorrowingPowerUsd: Math.max(0, toNum(p?.maxBorrowingPower?.value, 0)),
      remainingBorrowingPowerUsd: Math.max(0, toNum(p?.remainingBorrowingPower?.value, 0)),
    }
  }

  return { supplies, borrows, userReserveStates, spokePositions }
}

async function fetchAaveCreationTimestamps(
  chain: string,
  hubAssetIds: readonly string[],
  forceRefresh = false
): Promise<Map<string, number>> {
  const now = Date.now()
  const cached = !forceRefresh ? creationDateCache.get(chain) : undefined
  if (cached && now - cached.fetchedAt < CREATION_CACHE_TTL_MS) {
    return cached.byHubAssetId
  }

  const safeIds = hubAssetIds.filter((id) => SAFE_RESERVE_ID_RE.test(id))
  if (safeIds.length === 0) return new Map()

  // Batch up to 8 aliases per call to stay under Aave V4's 10-alias GraphQL limit.
  const CHUNK_SIZE = 8
  const chunks: string[][] = []
  for (let i = 0; i < safeIds.length; i += CHUNK_SIZE) {
    chunks.push(safeIds.slice(i, i + CHUNK_SIZE))
  }

  const chunkResults = await Promise.all(
    chunks.map(async (chunk) => {
      const fields = chunk
        .map(
          (id, i) =>
            `h${i}: supplyApyHistory(request: { hubAsset: "${id}", window: ALL, includeRewards: false }) { date }`
        )
        .join('\n')
      const data = await queryAaveGraphQL<Record<string, Array<{ date?: string | null }>>>(`{ ${fields} }`, 6_000)
      return { chunk, data }
    })
  )

  if (chunkResults.every((r) => !r.data)) {
    return cached?.byHubAssetId ?? new Map()
  }

  const byHubAssetId = new Map<string, number>()
  for (const { chunk, data } of chunkResults) {
    if (!data) continue
    chunk.forEach((id, i) => {
      const samples = data[`h${i}`]
      if (!Array.isArray(samples) || samples.length === 0) return
      let earliestMs = Number.POSITIVE_INFINITY
      for (const s of samples) {
        if (!s?.date) continue
        const ms = Date.parse(s.date)
        if (Number.isFinite(ms) && ms > 0 && ms < earliestMs) earliestMs = ms
      }
      if (Number.isFinite(earliestMs)) {
        byHubAssetId.set(id, Math.floor(earliestMs / 1000))
      }
    })
  }
  if (byHubAssetId.size > 0) {
    creationDateCache.set(chain, { byHubAssetId, fetchedAt: now })
  }
  return byHubAssetId
}

export async function fetchAaveEarnVaults(chain: string, forceRefresh = false): Promise<unknown[]> {
  const chainId = AAVE_CHAIN_ID[chain]
  if (!chainId) return []

  const now = Date.now()
  const cached = !forceRefresh ? earnCache.get(chain) : undefined
  if (cached && now - cached.fetchedAt < STATE_CACHE_TTL_MS) {
    return cached.vaults
  }

  const data = await queryAaveGraphQL<{
    hubAssets?: AaveHubAssetRaw[]
    reserves?: AaveReserveRaw[]
  }>(`{
    hubAssets(request: { query: { chainIds: [${chainId}] } }) {
      id
      hub { name address }
      underlying { address info { symbol name decimals icon } }
      summary {
        supplied { amount { value } exchange { value } }
        borrowed { amount { value } exchange { value } }
        availableLiquidity { amount { value } exchange { value } }
        supplyApy { value }
        borrowApy { value }
        trailingSupplyApy { value }
        utilizationRate { value }
      }
      settings { liquidityFee { value } }
      collateralExposure {
        byAsset {
          asset { underlying { address info { symbol icon } } }
          amount { value }
          value { value }
          share { value }
        }
      }
    }
    reserves(request: { query: { chainIds: [${chainId}] } }) {
      id
      spoke { id name displayName address }
      asset { id }
      canSupply
      status { active paused frozen }
    }
  }`)

  if (!data?.hubAssets) {
    return cached?.vaults ?? []
  }

  const primaryByHubAsset = pickPrimarySupplyReservesByHubAsset(data.reserves ?? [])
  const creationTsByHubAsset = await fetchAaveCreationTimestamps(
    chain,
    data.hubAssets.map((ha) => ha.id),
    forceRefresh
  )
  const vaults = mapAaveHubAssetsToEarnVaults(
    data.hubAssets,
    chain,
    primaryByHubAsset,
    creationTsByHubAsset
  )
  earnCache.set(chain, { vaults, fetchedAt: now })
  return vaults
}

async function fetchAaveRateHistories(
  chain: string,
  reserveIds: readonly string[],
  forceRefresh = false
): Promise<Map<string, AaveRateAverages>> {
  const now = Date.now()
  const cached = !forceRefresh ? rateHistoryCache.get(chain) : undefined
  if (cached && now - cached.fetchedAt < RATES_CACHE_TTL_MS) {
    return cached.byReserveId
  }

  const safeIds = reserveIds.filter((id) => SAFE_RESERVE_ID_RE.test(id))
  if (safeIds.length === 0) return new Map()

  // Aave V4 GraphQL enforces max 10 top-level aliases per query; batch 4 reserves (8 aliases) per call.
  const CHUNK_SIZE = 4
  const chunks: string[][] = []
  for (let i = 0; i < safeIds.length; i += CHUNK_SIZE) {
    chunks.push(safeIds.slice(i, i + CHUNK_SIZE))
  }

  const chunkResults = await Promise.all(
    chunks.map(async (chunk) => {
      const fields = chunk
        .map(
          (id, i) =>
            `b${i}: borrowApyHistory(request: { reserve: "${id}", window: LAST_WEEK, includeRewards: false }) { date avgRate { value } }\n` +
            `s${i}: supplyApyHistory(request: { reserve: "${id}", window: LAST_WEEK, includeRewards: false }) { date avgRate { value } }`
        )
        .join('\n')
      const data = await queryAaveGraphQL<Record<string, AaveApySample[]>>(`{ ${fields} }`, 6_000)
      return { chunk, data }
    })
  )

  if (chunkResults.every((r) => !r.data)) {
    return cached?.byReserveId ?? new Map()
  }

  const byReserveId = new Map<string, AaveRateAverages>()
  for (const { chunk, data } of chunkResults) {
    if (!data) continue
    chunk.forEach((id, i) => {
      const b = computeApyAverages(data[`b${i}`])
      const s = computeApyAverages(data[`s${i}`])
      byReserveId.set(id, {
        borrowRate6h: b.avg6h,
        borrowRate7d: b.avg7d,
        lendRate6h: s.avg6h,
        lendRate7d: s.avg7d,
      })
    })
  }
  rateHistoryCache.set(chain, { byReserveId, fetchedAt: now })
  return byReserveId
}

export async function fetchAaveBorrowMarkets(chain: string, forceRefresh = false): Promise<unknown[]> {
  const chainId = AAVE_CHAIN_ID[chain]
  if (!chainId) return []

  const now = Date.now()
  const cached = !forceRefresh ? borrowCache.get(chain) : undefined
  if (cached && now - cached.fetchedAt < STATE_CACHE_TTL_MS) {
    return cached.markets
  }

  const data = await queryAaveGraphQL<{ reserves?: AaveReserveRaw[] }>(`{
    reserves(request: { query: { chainIds: [${chainId}] } }) {
      id
      spoke { id name displayName address }
      asset {
        id
        hub { id name address }
        underlying { address info { symbol name decimals icon } }
        summary {
          supplied { amount { value } exchange { value } }
          borrowed { amount { value } exchange { value } }
          availableLiquidity { amount { value } exchange { value } }
          utilizationRate { value }
          supplyApy { value }
          borrowApy { value }
          trailingSupplyApy { value }
        }
      }
      canBorrow
      canSupply
      canUseAsCollateral
      status { active paused frozen }
      summary {
        supplied { amount { value } exchange { value } }
        borrowed { amount { value } exchange { value } }
        borrowable { amount { value } exchange { value } }
        supplyApy { value }
        borrowApy { value }
        trailingSupplyApy { value }
      }
      settings { collateralFactor { value } }
    }
  }`)

  if (!data?.reserves) {
    return cached?.markets ?? []
  }

  const borrowableIds = data.reserves
    .filter((r) => r?.status?.active && !r?.status?.paused && r?.canBorrow)
    .map((r) => r.id)
  const rates = await fetchAaveRateHistories(chain, borrowableIds, forceRefresh)
  const markets = mapAaveReservesToBorrowMarkets(data.reserves, rates, chain)
  borrowCache.set(chain, { markets, fetchedAt: now })
  return markets
}

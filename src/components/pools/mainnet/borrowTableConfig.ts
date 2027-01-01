import type { BorrowCollateralOption } from '../../../services/borrowService'
import type { AaveUserBorrow } from '../../../services/aaveV4Service'
import type { BorrowLoan, BorrowMarket } from '../../../services/borrowService'
import { resolveUsdValue, withinUsdRange } from './earnTableConfig'
import { registeredSymbol } from '../../../config/tokenIdentity'
import type { TokenPriceMap } from '../../../services/tokenPriceService'

export type BorrowTableColumnId =
  | 'network'
  | 'loan'
  | 'collateral'
  | 'lltv'
  | 'trustedBy'
  | 'outstandingLoans'
  | 'totalLiquidity'
  | 'borrowRate6h'
  | 'lendRate6h'
  | 'utilization'
  | 'marketLiquidity'
  | 'totalCollateral'
  | 'instantRate'
  | 'borrowRate7d'

export type BorrowSortField =
  | 'loan'
  | 'collateral'
  | 'lltv'
  | 'outstandingLoans'
  | 'totalLiquidity'
  | 'borrowRate6h'
  | 'lendRate6h'
  | 'utilization'
  | 'marketLiquidity'
  | 'totalCollateral'
  | 'instantRate'
  | 'borrowRate7d'

export type BorrowSortDirection = 'asc' | 'desc'

export interface BorrowTableColumnDef {
  id: BorrowTableColumnId
  label: string
  width: number
  locked?: boolean
  sortField?: BorrowSortField
  align?: 'left' | 'right'
  defaultVisible: boolean
}

export const BORROW_TABLE_COLUMNS: readonly BorrowTableColumnDef[] = [
  { id: 'network', label: 'Network', width: 72, defaultVisible: true },
  { id: 'loan', label: 'Loan', width: 184, locked: true, sortField: 'loan', defaultVisible: true },
  { id: 'collateral', label: 'Collateral', width: 176, sortField: 'collateral', defaultVisible: true },
  { id: 'lltv', label: 'CF / LLTV', width: 155, sortField: 'lltv', defaultVisible: true },
  { id: 'trustedBy', label: 'Trusted by', width: 112, defaultVisible: true },
  { id: 'outstandingLoans', label: 'Outstanding Loans', width: 168, sortField: 'outstandingLoans', defaultVisible: true },
  { id: 'totalLiquidity', label: 'Hub / Total Liquidity', width: 156, sortField: 'totalLiquidity', defaultVisible: true },
  { id: 'borrowRate6h', label: 'Borrow Rate (6h)', width: 150, sortField: 'borrowRate6h', defaultVisible: true },
  { id: 'lendRate6h', label: 'Lend Rate (6h)', width: 140, sortField: 'lendRate6h', defaultVisible: true },
  { id: 'utilization', label: 'Utilization', width: 108, sortField: 'utilization', defaultVisible: true },
  { id: 'marketLiquidity', label: 'Borrowable / Liquidity', width: 164, sortField: 'marketLiquidity', defaultVisible: true },
  { id: 'totalCollateral', label: 'Supply / Collateral', width: 164, sortField: 'totalCollateral', defaultVisible: true },
  { id: 'instantRate', label: 'Instant Rate', width: 132, sortField: 'instantRate', defaultVisible: true },
  { id: 'borrowRate7d', label: '7D Rate', width: 120, sortField: 'borrowRate7d', defaultVisible: true },
] as const

export const DEFAULT_BORROW_VISIBLE_COLUMNS: Record<BorrowTableColumnId, boolean> = Object.fromEntries(
  BORROW_TABLE_COLUMNS.map((c) => [c.id, c.defaultVisible])
) as Record<BorrowTableColumnId, boolean>

export const DEFAULT_BORROW_COLUMN_ORDER: readonly BorrowTableColumnId[] = BORROW_TABLE_COLUMNS.map((c) => c.id)

export const BORROW_TABLE_STORAGE_KEY = 'arcis:borrow-table:v2'
export const BORROW_TABLE_ORDER_STORAGE_KEY = 'arcis:borrow-table-order:v2'

export interface BorrowTableFilters {
  protocols: string[]
  loanAssets: string[]
  collaterals: string[]
  excludedCollaterals: string[]
  hasLiquidityOnly: boolean
  minOutstandingLoans: string
  maxOutstandingLoans: string
  minTotalLiquidity: string
  maxTotalLiquidity: string
  minMarketLiquidity: string
  maxMarketLiquidity: string
  minTotalCollateral: string
  maxTotalCollateral: string
  minBorrowRate6h: string
  maxBorrowRate6h: string
  minLendRate6h: string
  maxLendRate6h: string
  minLltv: string
  maxLltv: string
  minUtilization: string
  maxUtilization: string
  inWalletOnly: boolean
  search: string
}

export const EMPTY_BORROW_FILTERS: BorrowTableFilters = {
  protocols: [],
  loanAssets: [],
  collaterals: [],
  excludedCollaterals: [],
  hasLiquidityOnly: false,
  minOutstandingLoans: '',
  maxOutstandingLoans: '',
  minTotalLiquidity: '',
  maxTotalLiquidity: '',
  minMarketLiquidity: '',
  maxMarketLiquidity: '',
  minTotalCollateral: '',
  maxTotalCollateral: '',
  minBorrowRate6h: '',
  maxBorrowRate6h: '',
  minLendRate6h: '',
  maxLendRate6h: '',
  minLltv: '',
  maxLltv: '',
  minUtilization: '',
  maxUtilization: '',
  inWalletOnly: false,
  search: '',
}

function parseNonNegativeFilter(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  return Number.isFinite(num) && num >= 0 ? num : null
}

function parseFiniteFilter(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  return Number.isFinite(num) ? num : null
}

export function resolveLoanAssetUsdValue(
  amount: number | null | undefined,
  tokenAddress: string | null | undefined,
  marketPriceUsd?: number | null,
  prices?: TokenPriceMap | null
): number | null {
  return amount == null ? null : resolveUsdValue(amount, tokenAddress, prices, marketPriceUsd)
}

export function marketUsd(market: BorrowMarket, prices?: TokenPriceMap | null) {
  const loan = (amount?: number | null) =>
    resolveLoanAssetUsdValue(amount, market.loanAsset.address, market.loanAsset.priceUsd, prices)
  return {
    outstandingLoans: loan(market.totalBorrowedAmount),
    totalLiquidity: loan(market.totalLiquidityAmount),
    marketLiquidity: loan(market.liquidityAmount),
    totalCollateral: market.protocol === 'AAVE'
      ? market.reserveSupplyUsd ?? loan(market.reserveSupplyAmount)
      : market.totalCollateralUsd ?? resolveLoanAssetUsdValue(market.totalCollateralAmount,
        market.collateralAsset.address, market.collateralAsset.priceUsd, prices),
  }
}

export function stableLiquidity(markets: readonly BorrowMarket[], prices?: TokenPriceMap | null) {
  const hubs = new Set<string>()
  let total = 0
  let missing = 0
  let priced = 0
  for (const market of markets) {
    if (!['USDC', 'EURC'].includes(registeredSymbol(market.loanAsset.address) ?? '')) continue
    const shared = market.protocol === 'AAVE'
    if (shared && !market.hubAddress) { missing++; continue }
    if (shared) {
      const key = [market.chain, market.hubAddress, market.loanAsset.address].join(':').toLowerCase()
      if (hubs.has(key)) continue
      hubs.add(key)
    }
    const usd = marketUsd(market, prices)
    const value = shared ? usd.totalLiquidity : usd.marketLiquidity
    if (value === null) missing++
    else { total += value; priced++ }
  }
  return { total: priced ? total : null, missing }
}

export function countActiveBorrowFilters(filters: BorrowTableFilters): number {
  let count = 0
  if (filters.protocols.length > 0) count += 1
  if (filters.loanAssets.length > 0) count += 1
  if (filters.collaterals.length > 0) count += 1
  if (filters.excludedCollaterals.length > 0) count += 1
  if (filters.hasLiquidityOnly) count += 1
  if (parseNonNegativeFilter(filters.minOutstandingLoans) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxOutstandingLoans) !== null) count += 1
  if (parseNonNegativeFilter(filters.minTotalLiquidity) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxTotalLiquidity) !== null) count += 1
  if (parseNonNegativeFilter(filters.minMarketLiquidity) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxMarketLiquidity) !== null) count += 1
  if (parseNonNegativeFilter(filters.minTotalCollateral) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxTotalCollateral) !== null) count += 1
  if (parseFiniteFilter(filters.minBorrowRate6h) !== null) count += 1
  if (parseFiniteFilter(filters.maxBorrowRate6h) !== null) count += 1
  if (parseFiniteFilter(filters.minLendRate6h) !== null) count += 1
  if (parseFiniteFilter(filters.maxLendRate6h) !== null) count += 1
  if (parseNonNegativeFilter(filters.minLltv) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxLltv) !== null) count += 1
  if (parseNonNegativeFilter(filters.minUtilization) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxUtilization) !== null) count += 1
  if (filters.inWalletOnly) count += 1
  if (filters.search.trim().length > 0) count += 1
  return count
}

export function countActiveBorrowAdvancedFilters(filters: BorrowTableFilters): number {
  let count = 0
  if (filters.collaterals.length > 0) count += 1
  if (filters.excludedCollaterals.length > 0) count += 1
  if (filters.hasLiquidityOnly) count += 1
  if (parseNonNegativeFilter(filters.minOutstandingLoans) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxOutstandingLoans) !== null) count += 1
  if (parseNonNegativeFilter(filters.minTotalLiquidity) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxTotalLiquidity) !== null) count += 1
  if (parseNonNegativeFilter(filters.minMarketLiquidity) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxMarketLiquidity) !== null) count += 1
  if (parseNonNegativeFilter(filters.minTotalCollateral) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxTotalCollateral) !== null) count += 1
  if (parseFiniteFilter(filters.minBorrowRate6h) !== null) count += 1
  if (parseFiniteFilter(filters.maxBorrowRate6h) !== null) count += 1
  if (parseFiniteFilter(filters.minLendRate6h) !== null) count += 1
  if (parseFiniteFilter(filters.maxLendRate6h) !== null) count += 1
  if (parseNonNegativeFilter(filters.minLltv) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxLltv) !== null) count += 1
  if (parseNonNegativeFilter(filters.minUtilization) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxUtilization) !== null) count += 1
  return count
}

function marketCollateralFactors(market: BorrowMarket): number[] {
  if (market.protocol.toUpperCase() === 'AAVE') {
    return eligibleCollateral(market)
      .map((c) => c.collateralFactor)
      .filter((cf): cf is number => typeof cf === 'number' && Number.isFinite(cf))
  }
  return typeof market.lltv === 'number' && Number.isFinite(market.lltv) ? [market.lltv] : []
}

function getSortValue(market: BorrowMarket, field: BorrowSortField, prices?: TokenPriceMap | null): string | number | null {
  switch (field) {
    case 'loan':
      return market.loanAsset.symbol.toLowerCase()
    case 'collateral': {
      const first = eligibleCollateral(market)[0]?.symbol
      return first ? first.toLowerCase() : null
    }
    case 'lltv': {
      const factors = marketCollateralFactors(market)
      return factors.length > 0 ? Math.max(...factors) : null
    }
    case 'outstandingLoans':
    case 'totalLiquidity':
    case 'marketLiquidity':
    case 'totalCollateral':
      return marketUsd(market, prices)[field]
    case 'borrowRate6h':
      return typeof market.borrowRate6h === 'number' && Number.isFinite(market.borrowRate6h)
        ? market.borrowRate6h
        : null
    case 'lendRate6h':
      return typeof market.lendRate6h === 'number' && Number.isFinite(market.lendRate6h)
        ? market.lendRate6h
        : null
    case 'utilization':
      return Number.isFinite(market.utilization) ? market.utilization : null
    case 'instantRate':
      return Number.isFinite(market.borrowApy) ? market.borrowApy : null
    case 'borrowRate7d':
      return typeof market.borrowRate7d === 'number' && Number.isFinite(market.borrowRate7d)
        ? market.borrowRate7d
        : null
  }
}

export function eligibleCollateral(market: BorrowMarket): BorrowCollateralOption[] {
  if (market.protocol.toUpperCase() !== 'AAVE') return [market.collateralAsset]
  return (market.collateralAssets ?? []).filter(asset => asset.canSupply !== false && asset.reserveId)
}

export function filterAndSortBorrowMarkets(
  markets: readonly BorrowMarket[],
  filters: BorrowTableFilters,
  sort: { field: BorrowSortField; direction: BorrowSortDirection },
  walletAssetBalances: Record<string, number> = {},
  tokenPrices?: TokenPriceMap | null
): BorrowMarket[] {
  const q = filters.search.trim().toLowerCase()
  const protocolSet = new Set(filters.protocols.map((p) => p.toUpperCase()))
  const loanAssetSet = new Set(filters.loanAssets.map((a) => a.toUpperCase()))
  const collateralSet = new Set(filters.collaterals.map((c) => c.toLowerCase()))
  const excludedCollateralSet = new Set(filters.excludedCollaterals.map((c) => c.toLowerCase()))

  const minOut = parseNonNegativeFilter(filters.minOutstandingLoans)
  const maxOut = parseNonNegativeFilter(filters.maxOutstandingLoans)
  const minTotLiq = parseNonNegativeFilter(filters.minTotalLiquidity)
  const maxTotLiq = parseNonNegativeFilter(filters.maxTotalLiquidity)
  const minMktLiq = parseNonNegativeFilter(filters.minMarketLiquidity)
  const maxMktLiq = parseNonNegativeFilter(filters.maxMarketLiquidity)
  const minTotCol = parseNonNegativeFilter(filters.minTotalCollateral)
  const maxTotCol = parseNonNegativeFilter(filters.maxTotalCollateral)
  const minB6 = parseFiniteFilter(filters.minBorrowRate6h)
  const maxB6 = parseFiniteFilter(filters.maxBorrowRate6h)
  const minL6 = parseFiniteFilter(filters.minLendRate6h)
  const maxL6 = parseFiniteFilter(filters.maxLendRate6h)
  const minLltv = parseNonNegativeFilter(filters.minLltv)
  const maxLltv = parseNonNegativeFilter(filters.maxLltv)
  const minUtil = parseNonNegativeFilter(filters.minUtilization)
  const maxUtil = parseNonNegativeFilter(filters.maxUtilization)

  const filtered = markets.filter((m) => {
    const protocolKey = m.protocol.toUpperCase()
    const loanKey = m.loanAsset.symbol.toUpperCase()
    const collateral = eligibleCollateral(m)
    const collateralSymbols = new Set(collateral.map(asset => asset.symbol.toLowerCase()))
    if (protocolSet.size > 0 && !protocolSet.has(protocolKey)) return false
    if (loanAssetSet.size > 0 && !loanAssetSet.has(loanKey)) return false
    if (collateralSet.size > 0 && ![...collateralSet].some((c) => collateralSymbols.has(c))) return false
    if (excludedCollateralSet.size > 0 && [...excludedCollateralSet].some((c) => collateralSymbols.has(c))) return false
    if (filters.hasLiquidityOnly && !(Number.isFinite(m.liquidityAmount) && m.liquidityAmount > 0)) return false

    const usd = marketUsd(m, tokenPrices)
    if (!withinUsdRange(usd.outstandingLoans, minOut, maxOut) ||
        !withinUsdRange(usd.totalLiquidity, minTotLiq, maxTotLiq) ||
        !withinUsdRange(usd.marketLiquidity, minMktLiq, maxMktLiq) ||
        !withinUsdRange(usd.totalCollateral, minTotCol, maxTotCol)) return false

    if (minB6 !== null || maxB6 !== null) {
      if (m.borrowRate6h == null || !Number.isFinite(m.borrowRate6h)) return false
      const pct = m.borrowRate6h * 100
      if (minB6 !== null && pct < minB6) return false
      if (maxB6 !== null && pct > maxB6) return false
    }

    if (minL6 !== null || maxL6 !== null) {
      if (m.lendRate6h == null || !Number.isFinite(m.lendRate6h)) return false
      const pct = m.lendRate6h * 100
      if (minL6 !== null && pct < minL6) return false
      if (maxL6 !== null && pct > maxL6) return false
    }

    if (minLltv !== null || maxLltv !== null) {
      const factors = marketCollateralFactors(m)
      if (factors.length === 0) return false
      const matchesRange = factors.some((f) => {
        const pct = f * 100
        return (minLltv === null || pct >= minLltv) && (maxLltv === null || pct <= maxLltv)
      })
      if (!matchesRange) return false
    }

    if (minUtil !== null || maxUtil !== null) {
      if (!Number.isFinite(m.utilization)) return false
      const utilPct = m.utilization * 100
      if (minUtil !== null && utilPct < minUtil) return false
      if (maxUtil !== null && utilPct > maxUtil) return false
    }

    if (filters.inWalletOnly && (m.chain !== 'Arc' || !collateral.some(asset =>
      walletAssetBalances[asset.address.toLowerCase()] > 0 &&
      (!collateralSet.size || collateralSet.has(asset.symbol.toLowerCase()))
    ))) return false

    if (q) {
      const curatorText = (m.trustedBy ?? []).map((c) => c.name).join(' ')
      const allCollateralText = collateral.map((c) => c.symbol).join(' ')
      const haystack = `${allCollateralText} ${m.loanAsset.symbol} ${m.protocol} ${m.spokeName ?? ''} ${m.marketId} ${curatorText}`.toLowerCase()
      if (!haystack.includes(q)) return false
    }

    return true
  })

  const dir = sort.direction === 'asc' ? 1 : -1
  return [...filtered].sort((a, b) => {
    const valA = getSortValue(a, sort.field, tokenPrices)
    const valB = getSortValue(b, sort.field, tokenPrices)

    // Missing/null/non-finite values always sort last regardless of direction.
    const missingA = valA === null || (typeof valA === 'number' && !Number.isFinite(valA))
    const missingB = valB === null || (typeof valB === 'number' && !Number.isFinite(valB))
    if (missingA && missingB) return 0
    if (missingA) return 1
    if (missingB) return -1

    if (typeof valA === 'string' && typeof valB === 'string') {
      return valA.localeCompare(valB) * dir
    }

    const diff = (valA as number) - (valB as number)
    if (diff !== 0) return diff * dir
    return `${a.collateralAsset.symbol}/${a.loanAsset.symbol}`.localeCompare(
      `${b.collateralAsset.symbol}/${b.loanAsset.symbol}`
    )
  })
}

export function loadBorrowVisibleColumns(): Record<BorrowTableColumnId, boolean> {
  if (typeof window === 'undefined') return { ...DEFAULT_BORROW_VISIBLE_COLUMNS }
  try {
    const raw = window.localStorage.getItem(BORROW_TABLE_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_BORROW_VISIBLE_COLUMNS }
    const parsed = JSON.parse(raw) as Partial<Record<BorrowTableColumnId, unknown>>
    const merged: Record<BorrowTableColumnId, boolean> = { ...DEFAULT_BORROW_VISIBLE_COLUMNS }
    for (const col of BORROW_TABLE_COLUMNS) {
      if (col.locked) {
        merged[col.id] = true
      } else if (typeof parsed?.[col.id] === 'boolean') {
        merged[col.id] = parsed[col.id] as boolean
      }
    }
    return merged
  } catch {
    return { ...DEFAULT_BORROW_VISIBLE_COLUMNS }
  }
}

export function saveBorrowVisibleColumns(visible: Record<BorrowTableColumnId, boolean>): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(
      BORROW_TABLE_STORAGE_KEY,
      JSON.stringify({ ...visible, loan: true })
    )
  } catch (err) {
    console.warn('[BorrowTable] Could not persist column preferences:', err)
  }
}

export function loadBorrowColumnOrder(): BorrowTableColumnId[] {
  if (typeof window === 'undefined') return [...DEFAULT_BORROW_COLUMN_ORDER]
  try {
    const raw = window.localStorage.getItem(BORROW_TABLE_ORDER_STORAGE_KEY)
    if (!raw) return [...DEFAULT_BORROW_COLUMN_ORDER]
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...DEFAULT_BORROW_COLUMN_ORDER]
    const validIds = new Set<BorrowTableColumnId>(DEFAULT_BORROW_COLUMN_ORDER)
    const seen = new Set<BorrowTableColumnId>()
    const next: BorrowTableColumnId[] = []
    for (const id of parsed) {
      if (validIds.has(id as BorrowTableColumnId) && !seen.has(id as BorrowTableColumnId)) {
        seen.add(id as BorrowTableColumnId)
        next.push(id as BorrowTableColumnId)
      }
    }
    for (const id of DEFAULT_BORROW_COLUMN_ORDER) {
      if (!seen.has(id)) next.push(id)
    }
    return next
  } catch {
    return [...DEFAULT_BORROW_COLUMN_ORDER]
  }
}

export function saveBorrowColumnOrder(order: readonly BorrowTableColumnId[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(BORROW_TABLE_ORDER_STORAGE_KEY, JSON.stringify(order))
  } catch (err) {
    console.warn('[BorrowTable] Could not persist column order:', err)
  }
}

export type BorrowPositionSortField =
  | 'network'
  | 'loan'
  | 'collateral'
  | 'rate'
  | 'health'
  | 'utilization'
  | 'accruedInterest'

export interface BorrowPositionRow {
  rowKey: string
  protocol: 'MORPHO' | 'AAVE' | string
  chain: string
  marketId: string
  market?: BorrowMarket
  loan?: BorrowLoan
  aaveBorrow?: AaveUserBorrow
  spokeCollateralItems?: Array<{ reserveId?: string; symbol: string; address?: string | null; logoUri?: string | null; amount: number; usd: number | null }>
  loanSymbol: string
  loanAddress?: string | null
  loanLogoUri?: string | null
  loanAmount: number | null
  loanFormatted: string
  loanUsd: number | null
  collateralSymbol: string | null
  collateralAddress?: string | null
  collateralLogoUri?: string | null
  collateralAmount: number | null
  collateralFormatted: string | null
  collateralUsd: number | null
  isSpokeCollateral: boolean
  rateApy: number | null
  healthFactor: number | null
  ltv: number | null
  lltv: number | null
  liquidationPrice: string | null
  liquidationPriceSymbol: string | null
  utilization: number | null
  accruedInterestAmount: number | null
  accruedInterestFormatted: string | null
  accruedInterestUsd: number | null
}

function getBorrowPositionSortValue(
  row: BorrowPositionRow,
  field: BorrowPositionSortField
): string | number | null {
  switch (field) {
    case 'network':
      return row.chain.toLowerCase()
    case 'loan':
      return row.loanUsd
    case 'collateral':
      return row.collateralUsd
    case 'rate':
      return row.rateApy
    case 'health':
      return row.healthFactor
    case 'utilization':
      return row.utilization
    case 'accruedInterest':
      return row.accruedInterestUsd
  }
}

export interface BorrowPositionsSummary {
  totalDebtUsd: number | null
  missingDebtCount: number
  totalCollateralUsd: number | null
  missingCollateralCount: number
  lowestHealthFactor: number | null
  sharedSpokeCounts: Record<string, number>
}

export function getBorrowSpokeKey(row: BorrowPositionRow): string {
  return (row.aaveBorrow?.spokeAddress ?? row.market?.spokeAddress ?? row.rowKey).toLowerCase()
}

export function summarizeBorrowPositions(rows: readonly BorrowPositionRow[]): BorrowPositionsSummary {
  let debtSum = 0
  let pricedDebtCount = 0
  let missingDebtCount = 0

  let collateralSum = 0
  let pricedCollateralCount = 0
  let missingCollateralCount = 0

  let lowestHealthFactor: number | null = null
  const sharedSpokeCounts: Record<string, number> = {}
  const spokeCollateral = new Map<string, number | null>()

  for (const row of rows) {
    if (row.loanUsd !== null && Number.isFinite(row.loanUsd)) {
      debtSum += row.loanUsd
      pricedDebtCount += 1
    } else {
      missingDebtCount += 1
    }

    if (row.isSpokeCollateral) {
      const spokeKey = getBorrowSpokeKey(row)
      sharedSpokeCounts[spokeKey] = (sharedSpokeCounts[spokeKey] ?? 0) + 1
      const current = spokeCollateral.get(spokeKey)
      const candidate =
        row.collateralUsd !== null && Number.isFinite(row.collateralUsd) ? row.collateralUsd : null
      if (current == null) {
        spokeCollateral.set(spokeKey, candidate)
      }
    } else if (row.collateralUsd !== null && Number.isFinite(row.collateralUsd)) {
      collateralSum += row.collateralUsd
      pricedCollateralCount += 1
    } else {
      missingCollateralCount += 1
    }

    if (row.healthFactor !== null && Number.isFinite(row.healthFactor)) {
      lowestHealthFactor =
        lowestHealthFactor === null ? row.healthFactor : Math.min(lowestHealthFactor, row.healthFactor)
    }
  }

  for (const value of spokeCollateral.values()) {
    if (value !== null) {
      collateralSum += value
      pricedCollateralCount += 1
    } else {
      missingCollateralCount += 1
    }
  }

  return {
    totalDebtUsd: pricedDebtCount > 0 ? debtSum : null,
    missingDebtCount,
    totalCollateralUsd: pricedCollateralCount > 0 ? collateralSum : null,
    missingCollateralCount,
    lowestHealthFactor,
    sharedSpokeCounts,
  }
}

export function sortBorrowPositionRows(
  rows: readonly BorrowPositionRow[],
  sort: { field: BorrowPositionSortField; direction: BorrowSortDirection }
): BorrowPositionRow[] {
  const dir = sort.direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const valA = getBorrowPositionSortValue(a, sort.field)
    const valB = getBorrowPositionSortValue(b, sort.field)

    // Unknown/null/non-finite metrics always sort last regardless of direction.
    const missingA = valA === null || (typeof valA === 'number' && !Number.isFinite(valA))
    const missingB = valB === null || (typeof valB === 'number' && !Number.isFinite(valB))
    if (missingA && missingB) return a.loanSymbol.localeCompare(b.loanSymbol)
    if (missingA) return 1
    if (missingB) return -1

    if (typeof valA === 'string' && typeof valB === 'string') {
      const cmp = valA.localeCompare(valB)
      return cmp !== 0 ? cmp * dir : a.loanSymbol.localeCompare(b.loanSymbol)
    }

    const diff = (valA as number) - (valB as number)
    if (diff !== 0) return diff * dir
    return a.loanSymbol.localeCompare(b.loanSymbol)
  })
}

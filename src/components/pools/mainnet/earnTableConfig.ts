import type { EarnVault } from '../../../services/earnService'

export type EarnTableColumnId =
  | 'network'
  | 'vault'
  | 'deposits'
  | 'liquidity'
  | 'exposure'
  | 'curator'
  | 'apy7d'
  | 'performanceFee'
  | 'managementFee'
  | 'creationDate'

export type EarnSortField =
  | 'vault'
  | 'deposits'
  | 'liquidity'
  | 'apy7d'
  | 'performanceFee'
  | 'managementFee'
  | 'creationDate'

export type EarnSortDirection = 'asc' | 'desc'

export interface EarnTableColumnDef {
  id: EarnTableColumnId
  label: string
  locked?: boolean
  sortField?: EarnSortField
  align?: 'left' | 'right'
  defaultVisible: boolean
}

export const EARN_TABLE_COLUMNS: readonly EarnTableColumnDef[] = [
  { id: 'network', label: 'Network', defaultVisible: true },
  { id: 'vault', label: 'Vault', locked: true, sortField: 'vault', defaultVisible: true },
  { id: 'deposits', label: 'Deposits', sortField: 'deposits', defaultVisible: true },
  { id: 'liquidity', label: 'Liquidity', sortField: 'liquidity', defaultVisible: true },
  { id: 'exposure', label: 'Exposure', defaultVisible: true },
  { id: 'curator', label: 'Curator', defaultVisible: true },
  { id: 'apy7d', label: 'APY (7d)', sortField: 'apy7d', defaultVisible: true },
  { id: 'performanceFee', label: 'Performance Fee', sortField: 'performanceFee', defaultVisible: true },
  { id: 'managementFee', label: 'Management Fee', sortField: 'managementFee', defaultVisible: true },
  { id: 'creationDate', label: 'Creation Date', sortField: 'creationDate', defaultVisible: true },
] as const

export const DEFAULT_VISIBLE_COLUMNS: Record<EarnTableColumnId, boolean> = Object.fromEntries(
  EARN_TABLE_COLUMNS.map((c) => [c.id, c.defaultVisible])
) as Record<EarnTableColumnId, boolean>

export const DEFAULT_COLUMN_ORDER: readonly EarnTableColumnId[] = EARN_TABLE_COLUMNS.map((c) => c.id)

export const EARN_TABLE_STORAGE_KEY = 'arcis:earn-table:v1'
export const EARN_TABLE_ORDER_STORAGE_KEY = 'arcis:earn-table-order:v1'

export interface EarnTableFilters {
  protocols: string[]
  assets: string[]
  curators: string[]
  collaterals: string[]
  excludedCollaterals: string[]
  guardedOnly: boolean
  minDeposits: string
  maxDeposits: string
  minLiquidity: string
  maxLiquidity: string
  minApy: string
  maxApy: string
  inWalletOnly: boolean
  search: string
}

export const EMPTY_EARN_FILTERS: EarnTableFilters = {
  protocols: [],
  assets: [],
  curators: [],
  collaterals: [],
  excludedCollaterals: [],
  guardedOnly: false,
  minDeposits: '',
  maxDeposits: '',
  minLiquidity: '',
  maxLiquidity: '',
  minApy: '',
  maxApy: '',
  inWalletOnly: false,
  search: '',
}

export function countActiveEarnFilters(filters: EarnTableFilters): number {
  let count = 0
  if (filters.protocols.length > 0) count += 1
  if (filters.assets.length > 0) count += 1
  if (filters.curators.length > 0) count += 1
  if (filters.collaterals.length > 0) count += 1
  if (filters.excludedCollaterals.length > 0) count += 1
  if (filters.guardedOnly) count += 1
  if (parseNonNegativeFilter(filters.minDeposits) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxDeposits) !== null) count += 1
  if (parseNonNegativeFilter(filters.minLiquidity) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxLiquidity) !== null) count += 1
  if (parseFiniteFilter(filters.minApy) !== null) count += 1
  if (parseFiniteFilter(filters.maxApy) !== null) count += 1
  if (filters.inWalletOnly) count += 1
  if (filters.search.trim().length > 0) count += 1
  return count
}

export function countActiveAdvancedFilters(filters: EarnTableFilters): number {
  let count = 0
  if (filters.collaterals.length > 0) count += 1
  if (filters.excludedCollaterals.length > 0) count += 1
  if (filters.guardedOnly) count += 1
  if (parseNonNegativeFilter(filters.minDeposits) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxDeposits) !== null) count += 1
  if (parseNonNegativeFilter(filters.minLiquidity) !== null) count += 1
  if (parseNonNegativeFilter(filters.maxLiquidity) !== null) count += 1
  if (parseFiniteFilter(filters.minApy) !== null) count += 1
  if (parseFiniteFilter(filters.maxApy) !== null) count += 1
  return count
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

function getSortValue(vault: EarnVault, field: EarnSortField): string | number | null {
  switch (field) {
    case 'vault':
      return vault.name.toLowerCase()
    case 'deposits':
      return vault.totalDeposits
    case 'liquidity':
      return vault.availableLiquidity
    case 'apy7d':
      return vault.apy7d
    case 'performanceFee':
      return vault.performanceFee
    case 'managementFee':
      return vault.managementFee
    case 'creationDate':
      return vault.creationTimestamp
  }
}

export function filterAndSortEarnVaults(
  vaults: readonly EarnVault[],
  filters: EarnTableFilters,
  sort: { field: EarnSortField; direction: EarnSortDirection },
  walletAssetBalances: Record<string, number> = {}
): EarnVault[] {
  const q = filters.search.trim().toLowerCase()
  const protocolSet = new Set(filters.protocols.map((p) => p.toUpperCase()))
  const assetSet = new Set(filters.assets.map((a) => a.toUpperCase()))
  const curatorSet = new Set(filters.curators)
  const collateralSet = new Set(filters.collaterals.map((c) => c.toLowerCase()))
  const excludedCollateralSet = new Set(filters.excludedCollaterals.map((c) => c.toLowerCase()))
  const minDeposits = parseNonNegativeFilter(filters.minDeposits)
  const maxDeposits = parseNonNegativeFilter(filters.maxDeposits)
  const minLiquidity = parseNonNegativeFilter(filters.minLiquidity)
  const maxLiquidity = parseNonNegativeFilter(filters.maxLiquidity)
  const minApy = parseFiniteFilter(filters.minApy)
  const maxApy = parseFiniteFilter(filters.maxApy)

  const filtered = vaults.filter((v) => {
    if (protocolSet.size > 0 && !protocolSet.has(v.protocol.toUpperCase())) return false
    if (assetSet.size > 0 && !assetSet.has(v.asset.toUpperCase())) return false
    if (curatorSet.size > 0 && !curatorSet.has(v.curatorName)) return false
    if (filters.guardedOnly && !v.circleSentinel) return false
    if (minDeposits !== null && v.totalDeposits < minDeposits) return false
    if (maxDeposits !== null && v.totalDeposits > maxDeposits) return false
    if (minLiquidity !== null && v.availableLiquidity < minLiquidity) return false
    if (maxLiquidity !== null && v.availableLiquidity > maxLiquidity) return false
    const apyPct = v.currentApy * 100
    if (minApy !== null && apyPct < minApy) return false
    if (maxApy !== null && apyPct > maxApy) return false

    if (collateralSet.size > 0) {
      const hasCollateral = v.collateral.some((c) => collateralSet.has(c.asset.toLowerCase()))
      if (!hasCollateral) return false
    }

    if (excludedCollateralSet.size > 0) {
      const hasExcluded = v.collateral.some((c) => excludedCollateralSet.has(c.asset.toLowerCase()))
      if (hasExcluded) return false
    }

    if (filters.inWalletOnly) {
      const bal = walletAssetBalances[v.asset.toUpperCase()] ?? 0
      if (bal <= 0) return false
    }

    if (q) {
      const collateralText = v.collateral
        .filter((c) => c.asset.toLowerCase() !== 'idle')
        .map((c) => c.asset)
        .join(' ')
      const haystack = `${v.name} ${v.curatorName} ${v.protocol} ${v.asset} ${collateralText}`.toLowerCase()
      if (!haystack.includes(q)) return false
    }

    return true
  })

  const dir = sort.direction === 'asc' ? 1 : -1
  return [...filtered].sort((a, b) => {
    const valA = getSortValue(a, sort.field)
    const valB = getSortValue(b, sort.field)

    // Missing/null values always sort last regardless of direction.
    if (valA === null && valB === null) return 0
    if (valA === null) return 1
    if (valB === null) return -1

    if (typeof valA === 'string' && typeof valB === 'string') {
      return valA.localeCompare(valB) * dir
    }

    const diff = (valA as number) - (valB as number)
    if (diff !== 0) return diff * dir
    return a.name.localeCompare(b.name)
  })
}

export function loadEarnVisibleColumns(): Record<EarnTableColumnId, boolean> {
  if (typeof window === 'undefined') return { ...DEFAULT_VISIBLE_COLUMNS }
  try {
    const raw = window.localStorage.getItem(EARN_TABLE_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_VISIBLE_COLUMNS }
    const parsed = JSON.parse(raw) as Partial<Record<EarnTableColumnId, unknown>>
    const merged: Record<EarnTableColumnId, boolean> = { ...DEFAULT_VISIBLE_COLUMNS }
    for (const col of EARN_TABLE_COLUMNS) {
      if (col.locked) {
        merged[col.id] = true
      } else if (typeof parsed?.[col.id] === 'boolean') {
        merged[col.id] = parsed[col.id] as boolean
      }
    }
    return merged
  } catch {
    return { ...DEFAULT_VISIBLE_COLUMNS }
  }
}

export function saveEarnVisibleColumns(visible: Record<EarnTableColumnId, boolean>): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(
      EARN_TABLE_STORAGE_KEY,
      JSON.stringify({ ...visible, vault: true })
    )
  } catch (err) {
    console.warn('[EarnTable] Could not persist column preferences:', err)
  }
}

export function loadEarnColumnOrder(): EarnTableColumnId[] {
  if (typeof window === 'undefined') return [...DEFAULT_COLUMN_ORDER]
  try {
    const raw = window.localStorage.getItem(EARN_TABLE_ORDER_STORAGE_KEY)
    if (!raw) return [...DEFAULT_COLUMN_ORDER]
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...DEFAULT_COLUMN_ORDER]
    const validIds = new Set<EarnTableColumnId>(DEFAULT_COLUMN_ORDER)
    const seen = new Set<EarnTableColumnId>()
    const next: EarnTableColumnId[] = []
    for (const id of parsed) {
      if (validIds.has(id as EarnTableColumnId) && !seen.has(id as EarnTableColumnId)) {
        seen.add(id as EarnTableColumnId)
        next.push(id as EarnTableColumnId)
      }
    }
    for (const id of DEFAULT_COLUMN_ORDER) {
      if (!seen.has(id)) next.push(id)
    }
    return next
  } catch {
    return [...DEFAULT_COLUMN_ORDER]
  }
}

export function saveEarnColumnOrder(order: readonly EarnTableColumnId[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(EARN_TABLE_ORDER_STORAGE_KEY, JSON.stringify(order))
  } catch (err) {
    console.warn('[EarnTable] Could not persist column order:', err)
  }
}

export function formatCreationDate(unixSeconds: number | null): string {
  if (unixSeconds === null || !Number.isFinite(unixSeconds) || unixSeconds <= 0) return '—'
  return new Date(unixSeconds * 1000).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

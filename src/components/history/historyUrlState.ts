import type {
  HistoryFilterType,
  HistorySortDirection,
  HistorySortField,
} from './HistoryTableHeader'

// P1-1: the History tab's filters live in the URL, so a filtered view survives a
// reload, the back button and a shared link. Only non-default values are written;
// query params this module does not own (and the location hash) are preserved.

export interface HistoryUrlState {
  type: string
  network: string
  q: string
  from?: number
  to?: number
  min?: number
  max?: number
  vmin?: number
  vmax?: number
  recipient: string
  sortField: HistorySortField
  sortDirection: HistorySortDirection
  page: number
  pageSize: number
  timeFormat: 'relative' | 'utc'
  /** Deep link to one transaction's receipt. */
  tx: string | null
}

export const DEFAULT_HISTORY_URL_STATE: HistoryUrlState = {
  type: 'all',
  network: 'all',
  q: '',
  recipient: '',
  sortField: 'time',
  sortDirection: 'desc',
  page: 1,
  pageSize: 10,
  timeFormat: 'relative',
  tx: null,
}

const FILTER_TYPES: readonly HistoryFilterType[] = [
  'all',
  'send',
  'swap',
  'bridge',
  'deposit',
  'ai_service',
  'pool',
  'add_liquidity',
  'remove_liquidity',
  'harvest',
  'earn_deposit',
  'earn_withdraw',
  'claim_rewards',
  'borrow',
  'add_collateral',
  'repay',
  'close_loan',
  'memo',
]

const SORT_FIELDS: readonly HistorySortField[] = ['time', 'amount', 'value']
const SORT_DIRECTIONS: readonly HistorySortDirection[] = ['asc', 'desc']
const PAGE_SIZES: readonly number[] = [10, 25, 50, 100]
const TIME_FORMATS: readonly ('relative' | 'utc')[] = ['relative', 'utc']

/** Every query key this module reads or writes. */
const URL_KEYS = ['type', 'network', 'q', 'from', 'to', 'min', 'max', 'vmin', 'vmax', 'recipient', 'sort', 'dir', 'page', 'pageSize', 'tf', 'tx'] as const

const TX_HASH_PATTERN = /^0x[a-fA-F0-9]{64}$/

function toSearchParams(search?: string): URLSearchParams {
  if (typeof search === 'string') {
    return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  }
  if (typeof window !== 'undefined' && window.location) {
    return new URLSearchParams(window.location.search)
  }
  return new URLSearchParams()
}

function parseFiniteNumber(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === '') return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

function parsePage(raw: string | null): number {
  if (raw === null || raw.trim() === '') return 1
  const value = Number(raw)
  return Number.isInteger(value) && value >= 1 ? value : 1
}

function parsePageSize(raw: string | null): number {
  if (raw === null || raw.trim() === '') return DEFAULT_HISTORY_URL_STATE.pageSize
  const value = Number(raw)
  return PAGE_SIZES.includes(value) ? value : DEFAULT_HISTORY_URL_STATE.pageSize
}

function parseTimeFormat(raw: string | null): 'relative' | 'utc' {
  return raw && (TIME_FORMATS as readonly string[]).includes(raw)
    ? (raw as 'relative' | 'utc')
    : DEFAULT_HISTORY_URL_STATE.timeFormat
}

function parseFilterType(raw: string | null): HistoryFilterType | string {
  if (!raw) return 'all'
  const valid = Array.from(
    new Set(
      raw
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== '' && part !== 'all' && (FILTER_TYPES as readonly string[]).includes(part))
    )
  )
  return valid.length > 0 ? valid.join(',') : 'all'
}

/** Splits a comma-separated URL filter param into unique non-default values. */
export function parseMultiFilterParam(raw: string): string[] {
  if (!raw || raw === 'all') return []
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== '' && part !== 'all')
    )
  )
}

/** Serializes a multi-select filter array back to its URL representation. */
export function serializeMultiFilterParam(values: readonly string[]): string {
  const unique = Array.from(new Set(values.map((v) => v.trim()).filter((v) => v !== '' && v !== 'all')))
  return unique.length > 0 ? unique.join(',') : 'all'
}

function parseSortField(raw: string | null): HistorySortField {
  return raw && (SORT_FIELDS as readonly string[]).includes(raw) ? (raw as HistorySortField) : 'time'
}

function parseSortDirection(raw: string | null): HistorySortDirection {
  return raw && (SORT_DIRECTIONS as readonly string[]).includes(raw)
    ? (raw as HistorySortDirection)
    : 'desc'
}

/** Reads filter state from a query string (defaults to the current URL). */
export function readHistoryUrlState(search?: string): HistoryUrlState {
  const params = toSearchParams(search)
  const tx = params.get('tx')
  const vmin = parseFiniteNumber(params.get('vmin'))
  const vmax = parseFiniteNumber(params.get('vmax'))

  return {
    type: parseFilterType(params.get('type')),
    network: params.get('network')?.trim() || 'all',
    q: params.get('q') ?? '',
    from: parseFiniteNumber(params.get('from')),
    to: parseFiniteNumber(params.get('to')),
    min: parseFiniteNumber(params.get('min')),
    max: parseFiniteNumber(params.get('max')),
    ...(vmin !== undefined ? { vmin } : {}),
    ...(vmax !== undefined ? { vmax } : {}),
    recipient: params.get('recipient') ?? '',
    sortField: parseSortField(params.get('sort')),
    sortDirection: parseSortDirection(params.get('dir')),
    page: parsePage(params.get('page')),
    pageSize: parsePageSize(params.get('pageSize')),
    timeFormat: parseTimeFormat(params.get('tf')),
    tx: tx && TX_HASH_PATTERN.test(tx) ? tx : null,
  }
}

/**
 * Builds the query string for a state: a copy of `base` with this module's keys
 * removed, then only the values that differ from the defaults.
 */
export function buildHistorySearchParams(state: HistoryUrlState, base?: URLSearchParams): URLSearchParams {
  const params = new URLSearchParams(base ? base.toString() : '')
  for (const key of URL_KEYS) params.delete(key)

  if (state.type !== DEFAULT_HISTORY_URL_STATE.type) params.set('type', state.type)
  if (state.network && state.network !== DEFAULT_HISTORY_URL_STATE.network) params.set('network', state.network)
  if (state.q.trim()) params.set('q', state.q.trim())
  if (Number.isFinite(state.from)) params.set('from', String(state.from))
  if (Number.isFinite(state.to)) params.set('to', String(state.to))
  if (Number.isFinite(state.min)) params.set('min', String(state.min))
  if (Number.isFinite(state.max)) params.set('max', String(state.max))
  if (Number.isFinite(state.vmin)) params.set('vmin', String(state.vmin))
  if (Number.isFinite(state.vmax)) params.set('vmax', String(state.vmax))
  if (state.recipient.trim()) params.set('recipient', state.recipient.trim())
  if (state.sortField !== DEFAULT_HISTORY_URL_STATE.sortField) params.set('sort', state.sortField)
  if (state.sortDirection !== DEFAULT_HISTORY_URL_STATE.sortDirection) params.set('dir', state.sortDirection)
  if (Number.isInteger(state.page) && state.page > 1) params.set('page', String(state.page))
  if (PAGE_SIZES.includes(state.pageSize) && state.pageSize !== DEFAULT_HISTORY_URL_STATE.pageSize) {
    params.set('pageSize', String(state.pageSize))
  }
  if (state.timeFormat !== DEFAULT_HISTORY_URL_STATE.timeFormat) params.set('tf', state.timeFormat)
  if (state.tx && TX_HASH_PATTERN.test(state.tx)) params.set('tx', state.tx)

  return params
}

/**
 * Writes the filter state into the current URL without adding a history entry.
 * The hash and unrelated query params are kept; an unchanged URL is left alone.
 */
export function writeHistoryUrlState(state: HistoryUrlState): void {
  if (typeof window === 'undefined' || !window.history || !window.location) return

  const current = new URLSearchParams(window.location.search)
  const params = buildHistorySearchParams(state, current)
  const query = params.toString()
  const next = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash || ''}`
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash || ''}`

  if (next === currentUrl) return
  window.history.replaceState(window.history.state ?? null, '', next)
}

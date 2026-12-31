import { getExplorerTxUrl, getExplorerAddressUrl } from '../../config/sendConfig'
import { getNetwork, type NetworkMode } from '../../config/networks/networkRegistry'
import { getChainDisplayName } from '../../config/chainMeta'
import { resolveHistoryItemMode, type HistoryItem } from '../../utils/history'
import { normalizeTokenSymbol, type TokenPriceMap } from '../../services/tokenPriceService'
import type { HistoryFilterType, HistorySortDirection, HistorySortField } from './HistoryTableHeader'

/**
 * True when a stored record is one this view can show: the active wallet's own,
 * settled transaction. Pending and failed rows are stored and returned truthfully
 * but the History tab deliberately shows completed activity only, so they must not
 * count as "this wallet has records" when deciding which empty state to render.
 */
export function isDisplayableHistoryItem(item: HistoryItem, walletAddress: string): boolean {
  if (!walletAddress) return false
  const address = walletAddress.toLowerCase().trim()
  const isSender = Boolean(item.userAddress) && item.userAddress!.toLowerCase().trim() === address
  const isRecipient = Boolean(item.recipient) && item.recipient!.toLowerCase().trim() === address
  if (!isSender && !isRecipient) return false
  return !item.status || item.status === 'success'
}

/** x402 provider claims are settlement inflows, not paid calls. */
export const isProviderClaimEntry = (
  item: Pick<HistoryItem, 'type' | 'serviceId' | 'serviceName'>,
): boolean =>
  Boolean(
    item.type === 'ai_service' &&
      (item.serviceName?.toLowerCase().includes('claim') ||
        item.serviceName?.toLowerCase().includes('settlement') ||
        item.serviceId === 'provider_claim'),
  )

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
]

export const CHAIN_DISPLAY_NAMES: Record<string, string> = {
  Arc_Testnet: 'Arc Testnet',
  Ethereum_Sepolia: 'Ethereum Sepolia',
  Base_Sepolia: 'Base Sepolia',
  Arbitrum_Sepolia: 'Arbitrum Sepolia',
  Optimism_Sepolia: 'Optimism Sepolia',
  Polygon_Amoy_Testnet: 'Polygon Amoy',
  Polygon_Amoy: 'Polygon Amoy',
  Avalanche_Fuji: 'Avalanche Fuji',
  HyperEVM_Testnet: 'HyperEVM Testnet',
  Sei_Testnet: 'Sei Testnet',
  Solana_Devnet: 'Solana Devnet',
  Sonic_Testnet: 'Sonic Testnet',
  Unichain_Sepolia: 'Unichain Sepolia',
  World_Chain_Sepolia: 'World Sepolia'
}

export const formatChain = (chainKey?: string) => {
  if (!chainKey || !chainKey.trim()) return 'Arc Testnet'
  return CHAIN_DISPLAY_NAMES[chainKey] || getChainDisplayName(chainKey) || chainKey.replace(/_/g, ' ')
}

export const formatShortChain = (chainKey?: string) => {
  if (!chainKey || !chainKey.trim()) return 'Arc'
  const full = formatChain(chainKey)
  if (full.startsWith('Arc')) return 'Arc'
  if (full.startsWith('Ethereum')) return 'Ethereum'
  if (full.startsWith('Base')) return 'Base'
  if (full.startsWith('Arbitrum')) return 'Arbitrum'
  if (full.startsWith('Polygon')) return 'Polygon'
  if (full.startsWith('Avalanche')) return 'Avalanche'
  if (full.startsWith('Solana')) return 'Solana'
  if (full.startsWith('Optimism')) return 'Optimism'
  return full.replace(/ Testnet| Sepolia| Devnet| Amoy| Fuji/gi, '').trim() || 'Arc'
}

export const formatAddress = (addr?: string, prefix = 6, suffix = 4) => {
  if (!addr) return '-'
  if (addr.length < prefix + suffix + 2) return addr
  return `${addr.substring(0, prefix)}...${addr.substring(addr.length - suffix)}`
}

/** Cobalt dashed-pill highlight shared between table cells and the Quick Preview popover on hover. */
export const RECIPIENT_MATCH_HIGHLIGHT_CLASS =
  'bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-dashed border-[var(--v2-accent)] shadow-[0_0_10px_rgba(11,83,191,0.18)] font-semibold'

export const getExplorerLink = (hash: string, chainKey: string, mode?: NetworkMode) => {
  const effectiveMode = mode ?? (getNetwork(chainKey)?.testnet === false ? 'mainnet' : 'testnet')
  return getExplorerTxUrl(chainKey, hash, effectiveMode)
}

export const getAddressExplorerLink = (addr?: string, chainKey?: string, mode?: NetworkMode) => {
  const effectiveMode = mode ?? (getNetwork(chainKey)?.testnet === false ? 'mainnet' : 'testnet')
  return getExplorerAddressUrl(chainKey, addr, effectiveMode)
}

export const formatUtcTime = (timestamp: number) => {
  const d = new Date(timestamp)
  const pad = (n: number) => n.toString().padStart(2, '0')
  const hours = pad(d.getUTCHours())
  const minutes = pad(d.getUTCMinutes())
  const seconds = pad(d.getUTCSeconds())
  const month = MONTH_NAMES[d.getUTCMonth()].substring(0, 3)
  const day = d.getUTCDate()
  const year = d.getUTCFullYear()
  return `${hours}:${minutes}:${seconds} ${month} ${day}, ${year}`
}

export const getRelativeTime = (timestamp: number) => {
  const diff = Date.now() - timestamp
  if (diff < 30000) return 'Just now'

  const mins = Math.floor(diff / 60000)
  if (mins < 60) return `${mins} min${mins > 1 ? 's' : ''} ago`

  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} hour${hours > 1 ? 's' : ''} ago`

  const days = Math.floor(hours / 24)
  return `${days} day${days > 1 ? 's' : ''} ago`
}

export const formatDisplayDate = (isoStr: string) => {
  if (!isoStr) return ''
  const d = new Date(isoStr)
  if (isNaN(d.getTime())) return isoStr
  const pad = (n: number) => n.toString().padStart(2, '0')
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * Raw on-chain amount a history row moved, in the row's own token units.
 *
 * Used only as a fallback when a row cannot be valued in USDC (an asset with no
 * price feed): comparisons must never mix token units, so anything user-facing
 * goes through {@link getItemUsdcValue} first.
 */
export const getItemRawAmount = (item: HistoryItem): number => {
  if (item.type === 'swap') {
    const valIn = item.amountIn ? parseFloat(item.amountIn) : 0
    const valOut = item.amountOut ? parseFloat(item.amountOut) : 0
    if (!isNaN(valIn) && valIn > 0) return valIn
    if (!isNaN(valOut) && valOut > 0) return valOut
  }
  if (item.type === 'add_liquidity' && item.amountB) {
    const a = parseFloat(item.amount || '0')
    const b = parseFloat(item.amountB || '0')
    return (isNaN(a) ? 0 : a) + (isNaN(b) ? 0 : b)
  }
  const val = parseFloat(item.amount || '0')
  return isNaN(val) ? 0 : val
}

/**
 * USDC-equivalent value of a history row at the supplied token prices.
 *
 * A swap is valued on the leg the wallet actually spent (input first, output as
 * the fallback); a dual-token liquidity deposit sums both priced legs. Returns
 * `null` when no part of the row can be priced, so callers can fall back to the
 * raw amount instead of treating an unknown asset as worth $1.
 */
export const getItemUsdcValue = (
  item: HistoryItem,
  prices: TokenPriceMap | null | undefined
): number | null => {
  const unitPrice = (symbol?: string): number | null => {
    if (!symbol || !symbol.trim()) return null
    const norm = normalizeTokenSymbol(symbol)
    // USDC is the numeraire: one USDC is one unit of the comparison value.
    if (norm === 'USDC') return 1
    const price = prices?.[norm]
    return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null
  }

  const parseAmount = (raw?: string): number | null => {
    if (raw === undefined || raw === null || raw === '') return null
    const value = parseFloat(raw)
    return Number.isFinite(value) && value >= 0 ? value : null
  }

  const legValue = (amount?: string, symbol?: string): number | null => {
    const parsed = parseAmount(amount)
    const price = unitPrice(symbol)
    if (parsed === null || price === null) return null
    return parsed * price
  }

  if (item.poolAction?.action === 'claim_rewards' && item.claimedRewards?.length) {
    const amounts = item.claimedRewards.map(reward => legValue(reward.amount, reward.symbol))
    return amounts.some(value => value === null) ? null : amounts.reduce<number>((sum, value) => sum + (value ?? 0), 0)
  }
  if (item.type === 'swap') {
    const spent = legValue(item.amountIn, item.tokenIn)
    if (spent !== null) return spent
    const received = legValue(item.amountOut, item.tokenOut)
    if (received !== null) return received
    return legValue(item.amount, item.tokenSymbol)
  }

  if (item.type === 'add_liquidity') {
    const parts = [legValue(item.amount, item.tokenSymbol), legValue(item.amountB, item.tokenB)]
      .filter((value): value is number => value !== null)
    if (parts.length === 0) return null
    return parts.reduce((sum, value) => sum + value, 0)
  }

  return legValue(item.amount, item.tokenSymbol)
}

/**
 * Exact, human-readable form of a stored amount: every significant digit is kept
 * and only insignificant trailing zeros are removed, so `12.345600` reads as
 * `12.3456` while `0.0000001234` never collapses to zero or to exponential
 * notation. Values that are not plain decimals (hex, transcripts) pass through.
 */
export const formatAmountExact = (val?: string | number): string => {
  if (val === undefined || val === null) return ''
  const raw = String(val).trim()
  if (!raw || !/^[+-]?\d+(\.\d+)?$/.test(raw)) return raw

  const negative = raw.startsWith('-')
  const unsigned = raw.replace(/^[+-]/, '')
  const [integerPart, fractionPart = ''] = unsigned.split('.')
  const trimmedFraction = fractionPart.replace(/0+$/, '')

  return `${negative ? '-' : ''}${integerPart}${trimmedFraction ? `.${trimmedFraction}` : ''}`
}

/**
 * Compact display value for a table/card amount. Precision is deliberately
 * limited for readability — `formatAmountExact` is the value shown on hover and
 * in the receipt, so no digit is lost, only hidden.
 */
export const formatAmountDisplay = (val?: string) => {
  if (!val) return '0'
  const cleanStr = val.toString().replace(/^-/, '').trim()
  const num = parseFloat(cleanStr)
  if (isNaN(num)) return cleanStr
  if (num === 0) return '0'
  if (num < 0.0001) {
    // `toFixed(6)` used to render every sub-micro amount as "0.000000". Keep up to
    // 10 decimals and trim, without switching to exponential notation.
    return num.toFixed(10).replace(/0+$/, '').replace(/\.$/, '') || '0'
  }
  if (num < 1) return parseFloat(num.toFixed(4)).toString()
  return parseFloat(num.toFixed(2)).toString()
}

const SUBSCRIPT_DIGITS = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉']

function toSubscriptDigits(count: number): string {
  return String(count)
    .split('')
    .map((digit) => SUBSCRIPT_DIGITS[Number(digit)] ?? digit)
    .join('')
}

function expandTinyDecimalString(raw: string): string | null {
  const trimmed = raw.trim().replace(/^[+-]/, '')
  if (/^\d+(\.\d+)?$/.test(trimmed)) return trimmed
  const sci = trimmed.match(/^(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/)
  if (!sci) return null
  const [, intPart, fracPart = '', expStr] = sci
  const exp = Number(expStr)
  if (!Number.isInteger(exp) || exp >= 0) return null
  const digits = `${intPart}${fracPart}`.replace(/^0+/, '')
  if (!digits) return '0'
  const leadingZeros = Math.abs(exp) - intPart.length
  if (leadingZeros < 0) return null
  return `0.${'0'.repeat(leadingZeros)}${digits}`
}

/**
 * Compact explorer display for tiny fractional amounts (`< 0.0001`), compressing
 * 4+ leading decimal zeros into Unicode subscript counts (`0.0000059` → `0.0₅59`).
 * Falls back to `formatAmountDisplay` for normal amounts and non-numeric inputs.
 */
export function formatSubscriptAmount(val?: string): string {
  if (!val) return '0'
  const raw = val.toString().trim()
  if (!raw) return '0'

  const expanded = expandTinyDecimalString(raw)
  if (expanded) {
    const match = expanded.match(/^0\.(0{4,})([1-9]\d*)/)
    if (match) {
      const zeroCount = match[1].length
      const significant = match[2].slice(0, 4).replace(/0+$/, '')
      const prefix = raw.startsWith('-') ? '-' : ''
      return `${prefix}0.0${toSubscriptDigits(zeroCount)}${significant}`
    }
  }

  return formatAmountDisplay(val)
}

/**
 * Returns true when displaying a muted `≈ $X.XX` USD line adds clarity:
 * non-USDC transfers/deposits, dual-asset LP deposits, or swaps involving a non-USDC leg.
 */
export function shouldShowUsdEquivalent(
  item: Pick<HistoryItem, 'type' | 'tokenSymbol' | 'tokenIn' | 'tokenOut' | 'tokenB'>,
): boolean {
  if (item.type === 'add_liquidity' && Boolean(item.tokenB)) {
    return true
  }
  if (item.type === 'swap') {
    const legIn = normalizeTokenSymbol(item.tokenIn || item.tokenSymbol || '')
    const legOut = normalizeTokenSymbol(item.tokenOut || '')
    return Boolean((legIn && legIn !== 'USDC') || (legOut && legOut !== 'USDC'))
  }
  const symbol = normalizeTokenSymbol(item.tokenSymbol || '')
  return Boolean(symbol && symbol !== 'USDC')
}

/** Formats a precomputed USDC-equivalent amount as a muted `≈ $X.XX` label. */
export function formatUsdEquivalent(usdValue: number | null | undefined): string | null {
  if (usdValue === null || usdValue === undefined || !Number.isFinite(usdValue) || usdValue <= 0) {
    return null
  }
  if (usdValue < 0.01) return '≈ <$0.01'
  return `≈ $${usdValue.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export interface HistoricalUsdResolution {
  value: number | null
  source: 'recorded' | 'usdc_leg' | 'unavailable'
}

function parseNonNegativeAmount(raw?: string): number | null {
  if (raw === undefined || raw === null || raw === '') return null
  const val = parseFloat(raw)
  return Number.isFinite(val) && val >= 0 ? val : null
}

/**
 * Resolves the USD value of a history row *at transaction time*.
 *
 * 1. `recorded`: uses `item.usdValueAtTx` stamped when the transaction was created.
 * 2. `usdc_leg`: derives exact $1.00/USDC value from a USDC amount or USDC swap leg
 *    for legacy rows written before `usdValueAtTx` existed.
 * 3. `unavailable`: returns `null` for legacy non-USDC rows without a recorded snapshot,
 *    rather than misleadingly substituting today's live price.
 */
export function resolveHistoricalUsdValue(
  item: Pick<
    HistoryItem,
    'type' | 'usdValueAtTx' | 'amount' | 'tokenSymbol' | 'amountIn' | 'tokenIn' | 'amountOut' | 'tokenOut' | 'amountB' | 'tokenB'
  >,
): HistoricalUsdResolution {
  if (typeof item.usdValueAtTx === 'number' && Number.isFinite(item.usdValueAtTx) && item.usdValueAtTx >= 0) {
    return { value: item.usdValueAtTx, source: 'recorded' }
  }

  if (item.type === 'swap') {
    if (normalizeTokenSymbol(item.tokenIn || '') === 'USDC') {
      const inVal = parseNonNegativeAmount(item.amountIn)
      if (inVal !== null) return { value: inVal, source: 'usdc_leg' }
    }
    if (normalizeTokenSymbol(item.tokenOut || '') === 'USDC') {
      const outVal = parseNonNegativeAmount(item.amountOut)
      if (outVal !== null) return { value: outVal, source: 'usdc_leg' }
    }
    if (!item.amountIn && !item.amountOut && normalizeTokenSymbol(item.tokenSymbol || '') === 'USDC') {
      const amtVal = parseNonNegativeAmount(item.amount)
      if (amtVal !== null) return { value: amtVal, source: 'usdc_leg' }
    }
    return { value: null, source: 'unavailable' }
  }

  if (item.type === 'add_liquidity' && item.tokenB) {
    if (
      normalizeTokenSymbol(item.tokenSymbol || '') === 'USDC' &&
      normalizeTokenSymbol(item.tokenB || '') === 'USDC'
    ) {
      const valA = parseNonNegativeAmount(item.amount)
      const valB = parseNonNegativeAmount(item.amountB)
      if (valA !== null && valB !== null) return { value: valA + valB, source: 'usdc_leg' }
    }
    return { value: null, source: 'unavailable' }
  }

  const effectiveSymbol =
    item.type === 'ai_service' && !item.tokenSymbol ? 'USDC' : item.tokenSymbol || ''
  if (normalizeTokenSymbol(effectiveSymbol) === 'USDC') {
    const val = parseNonNegativeAmount(item.amount)
    if (val !== null) return { value: val, source: 'usdc_leg' }
  }

  return { value: null, source: 'unavailable' }
}

/** Formats a tx-time USD value for the dedicated `VALUE` column (`$1,250.00`, `<$0.01`, or `N/A`). */
export function formatHistoricalUsdDisplay(usdValue: number | null | undefined): string {
  if (usdValue === null || usdValue === undefined || !Number.isFinite(usdValue) || usdValue < 0) {
    return 'N/A'
  }
  if (usdValue === 0) return '$0.00'
  if (usdValue < 0.01) return '<$0.01'
  return `$${usdValue.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

/** Formats a sub-cent or standard gas fee USD equivalent cleanly (`$0.007172`, `$0.00`, `$0.12`). */
export function formatFeeUsdDisplay(usdValue: number | null | undefined): string | null {
  if (usdValue === null || usdValue === undefined || !Number.isFinite(usdValue) || usdValue < 0) {
    return null
  }
  if (usdValue === 0) return '$0.00'
  if (usdValue < 0.01) {
    return `$${usdValue.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`
  }
  return `$${usdValue.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })}`
}

const STABLE_SYMBOLS = new Set(['USDC', 'EURC'])

/**
 * Formats the effective execution rate (`1 wETH = 2,450 USDC`) for a swap row
 * when both `amountIn` and `amountOut` are positive decimals.
 */
export function formatSwapRate(
  item: Pick<HistoryItem, 'type' | 'amountIn' | 'amountOut' | 'tokenIn' | 'tokenOut'>,
): string | null {
  if (item.type !== 'swap' || !item.tokenIn || !item.tokenOut) return null
  const inVal = parseFloat(item.amountIn || '')
  const outVal = parseFloat(item.amountOut || '')
  if (!Number.isFinite(inVal) || !Number.isFinite(outVal) || inVal <= 0 || outVal <= 0) {
    return null
  }

  const normIn = normalizeTokenSymbol(item.tokenIn)
  const normOut = normalizeTokenSymbol(item.tokenOut)
  const invertToQuoteVolatile = STABLE_SYMBOLS.has(normIn) && !STABLE_SYMBOLS.has(normOut)

  const baseSymbol = invertToQuoteVolatile ? item.tokenOut : item.tokenIn
  const quoteSymbol = invertToQuoteVolatile ? item.tokenIn : item.tokenOut
  const ratio = invertToQuoteVolatile ? inVal / outVal : outVal / inVal

  const formattedRatio =
    ratio < 0.0001
      ? formatSubscriptAmount(ratio.toFixed(10))
      : ratio < 1
      ? parseFloat(ratio.toFixed(4)).toString()
      : ratio >= 100
      ? ratio.toLocaleString('en-US', { maximumFractionDigits: 2 })
      : parseFloat(ratio.toFixed(4)).toString()

  return `1 ${baseSymbol} = ${formattedRatio} ${quoteSymbol}`
}

/**
 * Sorts history rows by the selected column (`time`, `amount`, `value`),
 * keeping `null` (`N/A`) USD values at the bottom and using timestamp as the tie-breaker.
 */
export function sortHistoryItems(
  items: readonly HistoryItem[],
  sortField: HistorySortField,
  sortDirection: HistorySortDirection,
  getComparableAmount: (item: HistoryItem) => number = getItemRawAmount
): HistoryItem[] {
  const list = [...items]
  list.sort((a, b) => {
    if (sortField === 'amount') {
      const amtA = getComparableAmount(a)
      const amtB = getComparableAmount(b)
      if (amtA !== amtB) {
        return sortDirection === 'asc' ? amtA - amtB : amtB - amtA
      }
    } else if (sortField === 'value') {
      const valA = resolveHistoricalUsdValue(a).value
      const valB = resolveHistoricalUsdValue(b).value
      if (valA !== null && valB !== null) {
        if (valA !== valB) {
          return sortDirection === 'asc' ? valA - valB : valB - valA
        }
      } else if (valA !== null || valB !== null) {
        return valA === null ? 1 : -1
      }
    }
    const tsA = a.timestamp || 0
    const tsB = b.timestamp || 0
    return sortDirection === 'asc' ? tsA - tsB : tsB - tsA
  })
  return list
}

/**
 * Classifies a history row against an Action filter option across both Testnet
 * and Mainnet without requiring a backend schema migration.
 */
export function matchesHistoryActionFilter(
  item: Pick<HistoryItem, 'type' | 'memo' | 'poolName' | 'poolAction'>,
  selected: HistoryFilterType,
  isMainnet = false
): boolean {
  if (selected === 'all') return true
  if (selected === 'memo') return Boolean(item.memo)
  if (item.poolAction) return selected === item.poolAction.action
  if (selected === 'pool') {
    return item.type === 'add_liquidity' || item.type === 'remove_liquidity' || item.type === 'harvest'
  }
  if (selected === 'harvest' || selected === 'claim_rewards') {
    return item.type === 'harvest'
  }

  const pool = (item.poolName || '').toLowerCase()
  const isCloseLoan = pool.includes('close loan')
  const isRepay = pool.includes('repay')
  const isCollateral = pool.includes('collateral')
  const isBorrow = pool.includes('borrow') && !isCollateral && !isRepay && !isCloseLoan
  const isEarn = Boolean(pool) && !isBorrow && !isCollateral && !isRepay && !isCloseLoan

  if (selected === 'add_collateral') return item.type === 'deposit' && isCollateral
  if (selected === 'repay') return isRepay
  if (selected === 'close_loan') return isCloseLoan
  if (selected === 'borrow') return isBorrow
  if (selected === 'earn_deposit') return item.type === 'deposit' && isEarn
  if (selected === 'earn_withdraw') return item.type === 'remove_liquidity' && isEarn
  if (selected === 'deposit' && isMainnet) {
    return item.type === 'deposit' && !pool
  }

  return item.type === selected
}

export type HistoryMainnetActionKey =
  | 'earn_deposit'
  | 'earn_withdraw'
  | 'claim_rewards'
  | 'borrow'
  | 'add_collateral'
  | 'repay'
  | 'close_loan'

/**
 * Resolves the specific Mainnet Earn/Borrow action key for a history row so the
 * table badge and Action filter share one single source of truth.
 */
export function resolveHistoryMainnetAction(
  item: Pick<HistoryItem, 'type' | 'memo' | 'poolName' | 'poolAction' | 'networkMode' | 'sourceChain' | 'destChain'>
): HistoryMainnetActionKey | null {
  if (resolveHistoryItemMode(item) !== 'mainnet') return null
  if (item.poolAction) return item.poolAction.action
  for (const key of [
    'add_collateral',
    'repay',
    'close_loan',
    'borrow',
    'earn_deposit',
    'earn_withdraw',
    'claim_rewards',
  ] as const) {
    if (matchesHistoryActionFilter(item, key, true)) return key
  }
  return null
}

// src/utils/history.ts
//
// Pure Database Transaction History Utility for Arcis Protocol.
// All persistent records are stored and fetched exclusively via Vercel KV / Redis (/api/history).
// LocalStorage is completely eliminated for privacy, cross-device persistence, and strict per-wallet isolation.

import { getNetwork, type NetworkMode } from '../config/networks/networkRegistry'
import {
  getCachedTokenPriceMap,
  normalizeTokenSymbol,
  type TokenPriceMap,
} from '../services/tokenPriceService'
import { mergeHistoryTransaction, sameHistoryTransaction, type HistoryItem } from './historyTransactionIdentity'

export type { HistoryItem }

export const ARCIS_HISTORY_UPDATED_EVENT = 'arcis_history_updated'
export const LEGACY_ARC_HISTORY_UPDATED_EVENT = 'arc_history_updated'

/**
 * Dispatches history update notifications to active browser listeners.
 * Emits both canonical 'arcis_history_updated' and legacy 'arc_history_updated'
 * to guarantee complete backwards compatibility and reactive UI updates.
 */
export const notifyHistoryUpdated = (userAddress?: string) => {
  if (typeof window === 'undefined') return
  const detail = { userAddress }
  window.dispatchEvent(new CustomEvent(ARCIS_HISTORY_UPDATED_EVENT, { detail }))
  window.dispatchEvent(new CustomEvent(LEGACY_ARC_HISTORY_UPDATED_EVENT, { detail }))
}

// In-memory runtime cache partitioned by wallet address for instant UI reactivity
const inMemoryWalletHistory = new Map<string, HistoryItem[]>()
// Monotonic per-wallet counter so an in-flight fetch never clobbers newer local writes
const walletMutationVersion = new Map<string, number>()
// Track in-flight promises to deduplicate simultaneous requests for the same address
const inFlightHistoryFetches = new Map<string, Promise<HistoryFetchResult>>()
// Set of wallet addresses that have completed at least one successful fetch from the server
const loadedWallets = new Set<string>()
let hasCleanedLegacyStorage = false

function generateClientHistoryId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

function bumpWalletVersion(address: string) {
  walletMutationVersion.set(address, (walletMutationVersion.get(address) ?? 0) + 1)
}

/**
 * Server page size for `/api/history`. The per-user KV list is capped at 300 rows
 * today, so one page normally covers a wallet; the cursor loop keeps a single
 * fetch complete if that cap ever grows.
 */
const HISTORY_PAGE_LIMIT = 300
/** Safety stop: at most 5 pages (1500 rows) per wallet fetch. */
const HISTORY_MAX_PAGES = 5
/** In-memory cap per wallet after merging every page. */
const HISTORY_MAX_ITEMS = 1000

export interface HistoryFetchResult {
  /** Merged rows, newest first. On failure this is the last cached list, not an empty verdict. */
  items: HistoryItem[]
  /** False when the server could not be read (the cache was served instead). */
  ok: boolean
  error?: string
}

/**
 * Merges fetched pages into one newest-first list using the shared transaction
 * identity rules (hash + chain + networkMode) so rows arriving on multiple pages
 * collapse safely without conflating distinct chains or modes.
 */
function mergeHistoryPages(pages: HistoryItem[][]): HistoryItem[] {
  const merged: HistoryItem[] = []

  for (const page of pages) {
    for (const item of page) {
      const hasIdentity = Boolean(item.txHash || item.id)
      if (!hasIdentity) continue
      const existingIdx = item.txHash
        ? merged.findIndex((existing) => sameHistoryTransaction(existing, item))
        : merged.findIndex((existing) => !existing.txHash && existing.id === item.id)

      if (existingIdx < 0) {
        merged.push(item)
      } else {
        const existing = merged[existingIdx]
        merged[existingIdx] = (item.timestamp || 0) >= (existing.timestamp || 0)
          ? mergeHistoryTransaction(existing, item)
          : mergeHistoryTransaction(item, existing)
      }
    }
  }

  return merged
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, HISTORY_MAX_ITEMS)
}

/**
 * Checks if transactions for a wallet have been loaded into memory from the server.
 */
export const isHistoryLoaded = (filterAddress?: string): boolean => {
  if (!filterAddress || !filterAddress.trim()) return false
  const norm = filterAddress.toLowerCase().trim()
  return loadedWallets.has(norm) || inMemoryWalletHistory.has(norm)
}

/**
 * One-time clean up of deprecated legacy localStorage keys so no transaction history remains in the browser
 */
function cleanLegacyLocalStorage() {
  if (hasCleanedLegacyStorage || typeof window === 'undefined') return
  try {
    localStorage.removeItem('arc_unified_history')
    localStorage.removeItem('cctp_bridge_history')
    localStorage.removeItem('arcis_history_cache')
    // Clear any prefixed local caches if they were created
    const keysToRemove: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key && key.startsWith('arcis_history_cache')) {
        keysToRemove.push(key)
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k))
    hasCleanedLegacyStorage = true
  } catch {
    // Ignore storage restriction errors
  }
}

/**
 * Synchronous getter that returns current in-memory history for a specific wallet address.
 * If no address is provided, returns an empty array.
 */
export const getHistory = (filterAddress?: string): HistoryItem[] => {
  cleanLegacyLocalStorage()

  if (!filterAddress || !filterAddress.trim()) {
    return []
  }

  const norm = filterAddress.toLowerCase().trim()
  const cached = inMemoryWalletHistory.get(norm) || []
  return [...cached].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
}

/**
 * Asynchronously fetches transactions directly from the Vercel KV / Redis database.
 * Scoped strictly to the provided wallet address.
 * Automatically deduplicates simultaneous in-flight requests.
 *
 * Reads every page: the server pages by `cursor` and each page is capped, so a
 * single request used to stop at the server default (100 rows) and silently drop
 * every older transaction. Pages are merged, de-duplicated by tx hash and sorted
 * newest-first before they replace the in-memory cache.
 *
 * Statuses are kept verbatim — `pending` is never rewritten as `success` here.
 * The History tab renders settled rows only, but every other reader of this
 * module must be able to tell an unsettled transaction from a final one.
 */
export async function fetchHistoryResult(filterAddress?: string): Promise<HistoryFetchResult> {
  cleanLegacyLocalStorage()

  if (!filterAddress || !filterAddress.trim()) {
    return { items: [], ok: false, error: 'No wallet address provided.' }
  }

  const norm = filterAddress.toLowerCase().trim()

  // Deduplicate: If there is already an in-flight fetch for this wallet, return the existing Promise
  const existingFetch = inFlightHistoryFetches.get(norm)
  if (existingFetch) {
    return existingFetch
  }

  const startVersion = walletMutationVersion.get(norm) ?? 0

  const fetchPromise = (async (): Promise<HistoryFetchResult> => {
    try {
      const pages: HistoryItem[][] = []
      let cursor: number | undefined
      let cursorId: string | undefined

      for (let page = 0; page < HISTORY_MAX_PAGES; page += 1) {
        const params = new URLSearchParams({
          address: norm,
          limit: String(HISTORY_PAGE_LIMIT),
        })
        if (cursor !== undefined) params.set('cursor', String(cursor))
        if (cursorId !== undefined && cursorId !== '') params.set('cursorId', cursorId)

        const res = await fetch(`/api/history?${params.toString()}`, {
          headers: {
            Accept: 'application/json',
          },
        })

        if (!res.ok) {
          throw new Error(`Failed to fetch history from database (status ${res.status})`)
        }

        const data = await res.json()
        if (!data?.success || !Array.isArray(data.transactions)) {
          throw new Error('History response was not readable.')
        }

        // Strict address filter: records must involve this wallet address
        pages.push(
          (data.transactions as HistoryItem[]).filter((item) => {
            const isSender = item.userAddress && item.userAddress.toLowerCase().trim() === norm
            const isRecipient = item.recipient && item.recipient.toLowerCase().trim() === norm
            return Boolean(isSender || isRecipient)
          })
        )

        if (!data.hasMore || typeof data.nextCursor !== 'number') break
        cursor = data.nextCursor
        cursorId = typeof data.nextCursorId === 'string' ? data.nextCursorId : undefined
      }

      const items =
        (walletMutationVersion.get(norm) ?? 0) !== startVersion
          ? mergeHistoryPages([...pages, inMemoryWalletHistory.get(norm) || []])
          : mergeHistoryPages(pages)
      inMemoryWalletHistory.set(norm, items)
      loadedWallets.add(norm)
      return { items, ok: true }
    } catch (err) {
      console.warn('[history.ts] Vercel KV database fetch failed, serving in-memory state:', err)
      return {
        items: getHistory(norm),
        ok: false,
        error: err instanceof Error && err.message ? err.message : 'History could not be loaded.',
      }
    } finally {
      inFlightHistoryFetches.delete(norm)
    }
  })()

  inFlightHistoryFetches.set(norm, fetchPromise)
  return fetchPromise
}

/**
 * Array-only view of {@link fetchHistoryResult} for callers that only prefetch
 * (the failure flag is consumed by the History tab's error state).
 */
export const fetchHistory = async (filterAddress?: string): Promise<HistoryItem[]> =>
  (await fetchHistoryResult(filterAddress)).items

/**
 * Prefetches history for a wallet address in the background without blocking the UI.
 */
export const prefetchHistory = (filterAddress?: string): Promise<HistoryItem[]> => {
  return fetchHistory(filterAddress)
}

/**
 * Computes the transaction-time USD value snapshot when a new row is recorded.
 * Prefers deterministic USDC legs (for USDC transfers or swaps with a USDC side)
 * and uses the latest cached live oracle price map for non-USDC assets.
 */
function snapshotUsdValueAtTx(
  item: Omit<HistoryItem, 'id' | 'timestamp'>,
  prices: TokenPriceMap = getCachedTokenPriceMap(),
): number | undefined {
  if (typeof item.usdValueAtTx === 'number' && Number.isFinite(item.usdValueAtTx) && item.usdValueAtTx >= 0) {
    return item.usdValueAtTx
  }

  const legUsd = (rawAmount?: string, symbol?: string): number | null => {
    const parsed = parseFloat(rawAmount || '')
    if (!Number.isFinite(parsed) || parsed < 0) return null
    const norm = normalizeTokenSymbol(symbol || '')
    if (norm === 'USDC') return parsed
    const unitPrice = norm ? prices[norm] : undefined
    return typeof unitPrice === 'number' && Number.isFinite(unitPrice) && unitPrice > 0
      ? parsed * unitPrice
      : null
  }

  if (item.type === 'swap') {
    if (normalizeTokenSymbol(item.tokenIn || '') === 'USDC') {
      const inVal = legUsd(item.amountIn, 'USDC')
      if (inVal !== null) return Number(inVal.toFixed(6))
    }
    if (normalizeTokenSymbol(item.tokenOut || '') === 'USDC') {
      const outVal = legUsd(item.amountOut, 'USDC')
      if (outVal !== null) return Number(outVal.toFixed(6))
    }
    const spent = legUsd(item.amountIn, item.tokenIn)
    if (spent !== null) return Number(spent.toFixed(6))
    const received = legUsd(item.amountOut, item.tokenOut)
    if (received !== null) return Number(received.toFixed(6))
  }

  if (item.type === 'add_liquidity' && item.amountB && item.tokenB) {
    const valA = legUsd(item.amount, item.tokenSymbol)
    const valB = legUsd(item.amountB, item.tokenB)
    if (valA !== null && valB !== null) return Number((valA + valB).toFixed(6))
    if (valA !== null) return Number(valA.toFixed(6))
    if (valB !== null) return Number(valB.toFixed(6))
  }

  if (item.poolAction?.action === 'claim_rewards' && item.claimedRewards?.length) {
    const amounts = item.claimedRewards.map(reward => legUsd(reward.amount, reward.symbol))
    if (amounts.some(value => value == null)) return undefined
    return amounts.reduce<number>((sum, value) => sum + (value ?? 0), 0)
  }
  const single = legUsd(item.amount, item.tokenSymbol)
  return single !== null ? Number(single.toFixed(6)) : undefined
}

function snapshotFeeUsdAtTx(
  item: Omit<HistoryItem, 'id' | 'timestamp'>,
  prices: TokenPriceMap = getCachedTokenPriceMap(),
): number | undefined {
  if (typeof item.feeUsdAtTx === 'number' && Number.isFinite(item.feeUsdAtTx) && item.feeUsdAtTx >= 0) {
    return item.feeUsdAtTx
  }
  if (item.feeAmount === undefined || item.feeAmount === '') return undefined
  const parsed = parseFloat(item.feeAmount)
  if (!Number.isFinite(parsed) || parsed < 0) return undefined
  const norm = normalizeTokenSymbol(item.feeSymbol || 'USDC')
  if (norm === 'USDC') return Number(parsed.toFixed(8))
  const unitPrice = norm ? prices[norm] : undefined
  return typeof unitPrice === 'number' && Number.isFinite(unitPrice) && unitPrice > 0
    ? Number((parsed * unitPrice).toFixed(8))
    : undefined
}

/**
 * Resolves the network environment ('testnet' | 'mainnet') for a history item.
 * Explicit `item.networkMode` takes precedence; legacy rows fall back to the
 * network registry lookup on `sourceChain` / `destChain`.
 */
export function resolveHistoryItemMode(
  item: Pick<HistoryItem, 'networkMode' | 'sourceChain' | 'destChain'>
): NetworkMode {
  if (item.networkMode === 'mainnet' || item.networkMode === 'testnet') {
    return item.networkMode
  }
  const net = getNetwork(item.sourceChain) || getNetwork(item.destChain)
  if (net) return net.testnet ? 'testnet' : 'mainnet'
  return 'testnet'
}

/**
 * Adds a new transaction record to Vercel KV database via /api/history.
 * Also updates in-memory cache for immediate UI responsiveness.
 */
export const addTransaction = (item: Omit<HistoryItem, 'id' | 'timestamp'>) => {
  cleanLegacyLocalStorage()

  const normUser = item.userAddress ? item.userAddress.toLowerCase().trim() : undefined
  const normRecipient = item.recipient ? item.recipient.toLowerCase().trim() : undefined
  const usdValueAtTx = snapshotUsdValueAtTx(item)
  const feeUsdAtTx = snapshotFeeUsdAtTx(item)
  const resolvedMode = resolveHistoryItemMode(item)

  const newTx: HistoryItem = {
    ...item,
    networkMode: resolvedMode,
    userAddress: normUser,
    recipient: normRecipient,
    ...(usdValueAtTx !== undefined ? { usdValueAtTx } : {}),
    ...(feeUsdAtTx !== undefined ? { feeUsdAtTx } : {}),
    id: generateClientHistoryId(),
    timestamp: Date.now(),
  }

  // 1. Immediately insert into in-memory runtime store using immutable copies
  if (normUser) {
    const userItems = [...(inMemoryWalletHistory.get(normUser) || [])]
    const existingIndex = newTx.txHash
      ? userItems.findIndex((x) => sameHistoryTransaction(x, newTx))
      : -1

    if (existingIndex >= 0) {
      userItems[existingIndex] = mergeHistoryTransaction(userItems[existingIndex], newTx)
    } else {
      userItems.unshift(newTx)
      if (userItems.length > 300) {
        userItems.pop()
      }
    }
    inMemoryWalletHistory.set(normUser, userItems)
    loadedWallets.add(normUser)
    bumpWalletVersion(normUser)
  }

  // If recipient is a different wallet on the same client, update its runtime store too
  if (normRecipient && normRecipient !== normUser) {
    const recipItems = [...(inMemoryWalletHistory.get(normRecipient) || [])]
    const existingIndex = newTx.txHash
      ? recipItems.findIndex((x) => sameHistoryTransaction(x, newTx))
      : -1

    if (existingIndex >= 0) {
      recipItems[existingIndex] = mergeHistoryTransaction(recipItems[existingIndex], newTx)
    } else {
      recipItems.unshift(newTx)
      if (recipItems.length > 300) {
        recipItems.pop()
      }
    }
    inMemoryWalletHistory.set(normRecipient, recipItems)
    loadedWallets.add(normRecipient)
    bumpWalletVersion(normRecipient)
  }

  // 2. Notify active components for both sender and distinct recipient
  if (normUser || !normRecipient) {
    notifyHistoryUpdated(normUser)
  }
  if (normRecipient && normRecipient !== normUser) {
    notifyHistoryUpdated(normRecipient)
  }

  // 3. Persist transaction directly to KV database via API
  void persistTransactionToServer(newTx)
}

/**
 * Persist transaction to backend API with explicit response.ok check.
 */
export async function persistTransactionToServer(tx: HistoryItem): Promise<boolean> {
  try {
    const res = await fetch('/api/history', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(tx),
    })
    if (!res.ok) {
      console.error(`[history.ts] Failed to persist transaction to KV database: HTTP ${res.status} ${res.statusText}`)
      return false
    }
    return true
  } catch (err) {
    console.error('[history.ts] Failed to persist transaction to Vercel KV database:', err)
    return false
  }
}

/**
 * Hash shown and linked for a history row.
 *
 * Bridge rows can carry two hashes: `txHash` (the source burn while the
 * transfer is pending) and `destTxHash` (the destination mint once confirmed).
 * The destination hash wins when present.
 */
export const historyDisplayTxHash = (item: HistoryItem): string => item.destTxHash || item.txHash

/**
 * Explorer chain for a history row's displayed hash. A still-pending bridge row
 * only knows its SOURCE hash, so it must open on the source chain — linking it
 * against the destination chain produces a dead explorer link.
 */
export const historyDisplayChain = (item: HistoryItem): string => {
  const fallback = item.sourceChain || 'Arc_Testnet'
  if (item.type === 'swap' && item.destTxHash && item.destChain) return item.destChain
  if (item.type !== 'bridge' || !item.destChain) return fallback
  const hashIsOnDestination = Boolean(item.destTxHash) || item.status === 'success'
  return hashIsOnDestination ? item.destChain : fallback
}

export interface CompleteBridgeTransactionInput
  extends Omit<HistoryItem, 'id' | 'timestamp' | 'txHash' | 'type' | 'status'> {
  /** txHash of the pending bridge row to complete (the source/burn hash). */
  sourceTxHash?: string
  /** Destination (mint) transaction hash that confirms the transfer. */
  destTxHash: string
}

/**
 * Completes a pending bridge row in place instead of inserting a second row.
 *
 * Direct CCTP bridges are first recorded as "pending" with the source (burn)
 * hash and only learn the destination (mint) hash minutes later. Inserting a
 * success row for the mint hash left TWO rows for one bridge — one of them
 * pending forever — because dedupe is keyed by txHash and the two hashes differ.
 *
 * The completed row keeps its source hash as the stable merge key (the server
 * also merges by txHash) and stores the mint hash in `destTxHash`.
 *
 * Returns true when an existing row was completed, false when no pending row
 * existed and a normal success record was inserted instead.
 */
export const completeBridgeTransaction = (item: CompleteBridgeTransactionInput): boolean => {
  cleanLegacyLocalStorage()

  const { sourceTxHash, ...patch } = item
  const normUser = item.userAddress ? item.userAddress.toLowerCase().trim() : undefined
  const normRecipient = item.recipient ? item.recipient.toLowerCase().trim() : undefined

  const findPending = (list: HistoryItem[]) =>
    sourceTxHash
      ? list.findIndex(
          (x) =>
            x.type === 'bridge' &&
            x.status === 'pending' &&
            x.txHash &&
            x.txHash.toLowerCase() === sourceTxHash.toLowerCase()
        )
      : -1

  let completed: HistoryItem | null = null
  let updatedRecipient = false

  if (normUser) {
    const userItems = [...(inMemoryWalletHistory.get(normUser) || [])]
    const idx = findPending(userItems)
    if (idx >= 0) {
      completed = {
        ...userItems[idx],
        ...patch,
        type: 'bridge',
        status: 'success',
        txHash: userItems[idx].txHash,
        destTxHash: item.destTxHash,
        userAddress: normUser,
        recipient: normRecipient,
      }
      userItems[idx] = completed
      inMemoryWalletHistory.set(normUser, userItems)
      bumpWalletVersion(normUser)
    }
  }

  if (normRecipient && normRecipient !== normUser) {
    const recipItems = [...(inMemoryWalletHistory.get(normRecipient) || [])]
    const idx = findPending(recipItems)
    if (idx >= 0) {
      recipItems[idx] = completed
        ? { ...completed, recipient: normRecipient }
        : {
            ...recipItems[idx],
            ...patch,
            type: 'bridge',
            status: 'success',
            txHash: recipItems[idx].txHash,
            destTxHash: item.destTxHash,
            recipient: normRecipient,
          }
      inMemoryWalletHistory.set(normRecipient, recipItems)
      loadedWallets.add(normRecipient)
      bumpWalletVersion(normRecipient)
      updatedRecipient = true
    }
  }

  if (!completed) {
    // No pending row to complete (e.g. the destination was already confirmed
    // when the row was written) — behave exactly like a normal insert.
    addTransaction({ ...patch, type: 'bridge', txHash: item.destTxHash, status: 'success' })
    return false
  }

  if (normUser) loadedWallets.add(normUser)

  notifyHistoryUpdated(normUser)
  if (updatedRecipient) {
    notifyHistoryUpdated(normRecipient)
  }

  void persistTransactionToServer(completed)
  return true
}



// api/_utils/historyStore.ts
//
// Shared server-side transaction history store backed by Vercel KV / Upstash Redis
// with an in-memory fallback. Used by `/api/history` and background settlement steps.

import {
  kvGet,
  kvMget,
  kvSet,
  isStorageAvailable,
  getStorageDriver,
} from './redisStorage.js'
import { mergeHistoryTransaction, sameHistoryTransaction } from '../../src/utils/historyTransactionIdentity.js'

export interface ServerHistoryItem {
  id: string
  type:
    | 'send'
    | 'swap'
    | 'bridge'
    | 'deposit'
    | 'ai_service'
    | 'add_liquidity'
    | 'remove_liquidity'
    | 'harvest'
  txHash: string
  destTxHash?: string
  amount: string
  tokenSymbol: string
  sourceChain: string
  destChain?: string
  networkMode?: 'testnet' | 'mainnet'
  recipient?: string
  userAddress?: string
  timestamp: number
  status: 'success' | 'pending' | 'failed'

  // Swap specific
  amountIn?: string
  amountOut?: string
  tokenIn?: string
  tokenOut?: string
  swapProvider?: string

  // Privacy specific
  isPrivate?: boolean

  // USD valuation snapshot captured at transaction time
  usdValueAtTx?: number

  // Network fee snapshot captured at transaction time
  feeAmount?: string
  feeSymbol?: string
  feeUsdAtTx?: number

  // Arc Transaction Memo specific
  memo?: string
  memoId?: string
  memoIndex?: number

  // Pool specific
  poolId?: string
  poolName?: string
  lpMinted?: string
  poolShare?: number
  amountB?: string
  tokenB?: string

  // AI Service specific
  serviceId?: string
  serviceName?: string
  providerAddress?: string
  latencyMs?: number
}

const memoryHistory: ServerHistoryItem[] = []

const REDIS_KEY_ALL = 'arcis:history:all'
const REDIS_KEY_USER_PREFIX = 'arcis:history:user:'

function parseItems(raw: string | null): ServerHistoryItem[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function mergeItemIntoList(
  list: ServerHistoryItem[],
  newItem: ServerHistoryItem,
  maxLimit: number
): ServerHistoryItem[] {
  const nextList = [...list]
  const existingIdx = newItem.txHash
    ? nextList.findIndex((m) => sameHistoryTransaction(m, newItem))
    : nextList.findIndex((m) => m.id === newItem.id)

  if (existingIdx >= 0) {
    nextList[existingIdx] = mergeHistoryTransaction(nextList[existingIdx], newItem)
  } else {
    nextList.unshift(newItem)
  }

  return nextList.slice(0, maxLimit)
}

export async function queryServerHistory(address?: string): Promise<{
  items: ServerHistoryItem[]
  source: string
}> {
  let items: ServerHistoryItem[] = []
  let source = 'memory'

  const storageOnline = await isStorageAvailable()

  if (storageOnline) {
    if (address) {
      const userKey = `${REDIS_KEY_USER_PREFIX}${address}`
      // Concurrent fetch: per-user list first-class, global list legacy fallback.
      const [rawUser, rawAll] = await kvMget([userKey, REDIS_KEY_ALL])
      const matchesAddress = (item: ServerHistoryItem) => {
        const userMatch = item.userAddress && item.userAddress.toLowerCase() === address
        const recipientMatch = item.recipient && item.recipient.toLowerCase() === address
        return Boolean(userMatch || recipientMatch)
      }
      const userList = parseItems(rawUser).filter(matchesAddress)

      if (userList.length > 0) {
        items = userList
        source = getStorageDriver()
      } else {
        items = parseItems(rawAll).filter(matchesAddress)
        if (items.length > 0) {
          source = getStorageDriver()
        }
      }
    } else {
      items = []
      source = getStorageDriver()
    }
  }

  if (items.length === 0 && address) {
    items = memoryHistory.filter((item) => {
      const userMatch = item.userAddress && item.userAddress.toLowerCase() === address
      const recipientMatch = item.recipient && item.recipient.toLowerCase() === address
      return Boolean(userMatch || recipientMatch)
    })
    source = 'memory'
  }

  return { items, source }
}

export async function upsertServerHistoryItem(newItem: ServerHistoryItem): Promise<string> {
  const existingIndex = newItem.txHash
    ? memoryHistory.findIndex((m) => sameHistoryTransaction(m, newItem))
    : memoryHistory.findIndex((m) => m.id === newItem.id)

  if (existingIndex >= 0) {
    memoryHistory[existingIndex] = mergeHistoryTransaction(memoryHistory[existingIndex], newItem)
  } else {
    memoryHistory.unshift(newItem)
    if (memoryHistory.length > 1000) {
      memoryHistory.pop()
    }
  }

  let savedDriver = 'memory'
  try {
    const userKey = newItem.userAddress
      ? `${REDIS_KEY_USER_PREFIX}${newItem.userAddress.toLowerCase()}`
      : null
    const recipKey =
      newItem.recipient &&
      newItem.recipient.toLowerCase() !== newItem.userAddress?.toLowerCase()
        ? `${REDIS_KEY_USER_PREFIX}${newItem.recipient.toLowerCase()}`
        : null
    const readKeys = [REDIS_KEY_ALL, ...(userKey ? [userKey] : []), ...(recipKey ? [recipKey] : [])]
    const [rawAll, rawUser, rawRecip] = await (async () => {
      const results = await kvMget(readKeys)
      let offset = 1
      const user = userKey ? (results[offset++] ?? null) : null
      const recip = recipKey ? (results[offset++] ?? null) : null
      return [results[0] ?? null, user, recip] as const
    })()

    const updatedAll = mergeItemIntoList(parseItems(rawAll), newItem, 500)
    const writes: Promise<boolean>[] = [kvSet(REDIS_KEY_ALL, JSON.stringify(updatedAll))]
    if (userKey) {
      writes.push(
        kvSet(userKey, JSON.stringify(mergeItemIntoList(parseItems(rawUser), newItem, 300)))
      )
    }
    if (recipKey) {
      writes.push(
        kvSet(recipKey, JSON.stringify(mergeItemIntoList(parseItems(rawRecip), newItem, 300)))
      )
    }
    const [successAll] = await Promise.all(writes)
    if (successAll) {
      savedDriver = getStorageDriver()
    }
  } catch (storageErr) {
    console.warn('[History API] Failed to persist to remote KV storage, in-memory updated:', storageErr)
  }

  return savedDriver
}

/**
 * Updates an existing pending bridge record in history once the destination mint settles,
 * or inserts a settled record if no pending row existed yet.
 */
export async function settleServerBridgeHistory(params: {
  sourceTxHash?: string
  destTxHash: string
  amount: string
  tokenSymbol: string
  sourceChain: string
  destChain: string
  networkMode?: 'testnet' | 'mainnet'
  recipient: string
  userAddress?: string
}): Promise<void> {
  const cleanUser = params.userAddress?.toLowerCase().trim()
  const cleanRecipient = params.recipient.toLowerCase().trim()
  const primaryHash = params.sourceTxHash || params.destTxHash
  if (!primaryHash) return

  // Preserve the original pending row's id & timestamp if it exists in memory/Redis.
  let existing: ServerHistoryItem | undefined
  const lookupAddr = cleanUser || cleanRecipient
  if (lookupAddr) {
    const { items } = await queryServerHistory(lookupAddr)
    existing = items.find(
      (item) =>
        item.type === 'bridge' &&
        item.txHash?.toLowerCase() === primaryHash.toLowerCase()
    )
  }

  await upsertServerHistoryItem({
    ...(existing || {}),
    id: existing?.id || `bridge_${primaryHash.slice(2, 10)}`,
    type: 'bridge',
    txHash: existing?.txHash || primaryHash,
    destTxHash: params.destTxHash,
    amount: existing?.amount || params.amount,
    tokenSymbol: existing?.tokenSymbol || params.tokenSymbol,
    sourceChain: existing?.sourceChain || params.sourceChain,
    destChain: existing?.destChain || params.destChain,
    ...(existing?.networkMode || params.networkMode
      ? { networkMode: existing?.networkMode || params.networkMode }
      : {}),
    recipient: existing?.recipient || cleanRecipient,
    userAddress: existing?.userAddress || cleanUser,
    timestamp: existing?.timestamp || Date.now(),
    status: 'success',
  })
}

export { kvGet }

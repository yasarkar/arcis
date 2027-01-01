// api/_utils/historyStore.ts
//
// Shared server-side transaction history store backed by Vercel KV / Upstash Redis
// with an in-memory fallback. Used by `/api/history` and background settlement steps.

import {
  kvEval,
  kvGet,
  kvMget,
  isStorageAvailable,
  getStorageDriver,
} from './redisStorage.js'
import {
  mergeHistoryTransaction,
  sameHistoryTransaction,
  type HistoryItem,
} from '../../src/utils/historyTransactionIdentity.js'

export type ServerHistoryItem = HistoryItem

const memoryHistory: ServerHistoryItem[] = []

const REDIS_KEY_ALL = 'arcis:history:all'
const REDIS_KEY_USER_PREFIX = 'arcis:history:user:'
const MAX_SERVER_HISTORY_ITEMS = 1000

// Atomic upsert Lua script: prevents lost updates under concurrent POST / settlement writes.
const UPSERT_HISTORY_LUA = `
  local raw = redis.call('GET', KEYS[1])
  local ok, list = pcall(cjson.decode, raw or '[]')
  if not ok or type(list) ~= 'table' then list = {} end
  local incoming = cjson.decode(ARGV[1])
  local maxLimit = tonumber(ARGV[2]) or 1000

  local function sameTx(a, b)
    if not a.txHash or a.txHash == '' or not b.txHash or b.txHash == '' then return false end
    if string.lower(a.txHash) ~= string.lower(b.txHash) then return false end
    if a.sourceChain and b.sourceChain and a.sourceChain ~= b.sourceChain then return false end
    if a.networkMode and b.networkMode and a.networkMode ~= b.networkMode then return false end
    return true
  end

  local found = nil
  for i, item in ipairs(list) do
    if incoming.txHash and incoming.txHash ~= '' then
      if sameTx(item, incoming) then found = i; break end
    elseif item.id == incoming.id then
      found = i; break
    end
  end

  if found then
    local prev = list[found]
    local keepPrev = (prev.status == 'success' and incoming.status ~= 'success')
      or (prev.status ~= 'pending' and incoming.status == 'pending')
    if not keepPrev then
      for k, v in pairs(incoming) do
        prev[k] = v
      end
      list[found] = prev
    end
  else
    table.insert(list, 1, incoming)
  end

  while #list > maxLimit do
    table.remove(list)
  end

  redis.call('SET', KEYS[1], cjson.encode(list))
  return #list
`

function parseItems(raw: string | null): ServerHistoryItem[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function mergeLists(primary: ServerHistoryItem[], secondary: ServerHistoryItem[]): ServerHistoryItem[] {
  const merged = [...primary]
  for (const item of secondary) {
    const existingIdx = item.txHash
      ? merged.findIndex((m) => sameHistoryTransaction(m, item))
      : merged.findIndex((m) => !m.txHash && m.id === item.id)
    if (existingIdx >= 0) {
      merged[existingIdx] = mergeHistoryTransaction(merged[existingIdx], item)
    } else {
      merged.push(item)
    }
  }
  return merged
}

export async function queryServerHistory(address?: string): Promise<{
  items: ServerHistoryItem[]
  source: string
}> {
  let remoteItems: ServerHistoryItem[] = []
  let source = 'memory'
  const cleanAddress = address?.toLowerCase().trim()

  const matchesAddress = (item: ServerHistoryItem) => {
    if (!cleanAddress) return false
    const userMatch = item.userAddress && item.userAddress.toLowerCase() === cleanAddress
    const recipientMatch = item.recipient && item.recipient.toLowerCase() === cleanAddress
    return Boolean(userMatch || recipientMatch)
  }

  const storageOnline = await isStorageAvailable()

  if (storageOnline) {
    if (cleanAddress) {
      const userKey = `${REDIS_KEY_USER_PREFIX}${cleanAddress}`
      // Concurrent fetch: per-user list first-class, global list legacy fallback.
      const [rawUser, rawAll] = await kvMget([userKey, REDIS_KEY_ALL])
      const userList = parseItems(rawUser).filter(matchesAddress)
      remoteItems = userList.length > 0 ? userList : parseItems(rawAll).filter(matchesAddress)
      source = getStorageDriver()
    } else {
      return { items: [], source: getStorageDriver() }
    }
  }

  const localItems = cleanAddress ? memoryHistory.filter(matchesAddress) : []
  if (remoteItems.length === 0) {
    return { items: localItems, source: localItems.length > 0 ? 'memory' : source }
  }
  if (localItems.length === 0) {
    return { items: remoteItems, source }
  }
  // Merge memory fallback rows written during transient Redis blips so they stay visible.
  return { items: mergeLists(remoteItems, localItems), source }
}

export async function upsertServerHistoryItem(newItem: ServerHistoryItem): Promise<string> {
  const existingIndex = newItem.txHash
    ? memoryHistory.findIndex((m) => sameHistoryTransaction(m, newItem))
    : memoryHistory.findIndex((m) => m.id === newItem.id)

  if (existingIndex >= 0) {
    memoryHistory[existingIndex] = mergeHistoryTransaction(memoryHistory[existingIndex], newItem)
  } else {
    memoryHistory.unshift(newItem)
    if (memoryHistory.length > MAX_SERVER_HISTORY_ITEMS) {
      memoryHistory.pop()
    }
  }

  let savedDriver = 'memory'
  try {
    const serialized = JSON.stringify(newItem)
    const userKey = newItem.userAddress
      ? `${REDIS_KEY_USER_PREFIX}${newItem.userAddress.toLowerCase()}`
      : null
    const recipKey =
      newItem.recipient &&
      newItem.recipient.toLowerCase() !== newItem.userAddress?.toLowerCase()
        ? `${REDIS_KEY_USER_PREFIX}${newItem.recipient.toLowerCase()}`
        : null

    const writes: Promise<unknown>[] = [kvEval(UPSERT_HISTORY_LUA, [REDIS_KEY_ALL], [serialized, MAX_SERVER_HISTORY_ITEMS])]
    if (userKey) {
      writes.push(kvEval(UPSERT_HISTORY_LUA, [userKey], [serialized, MAX_SERVER_HISTORY_ITEMS]))
    }
    if (recipKey) {
      writes.push(kvEval(UPSERT_HISTORY_LUA, [recipKey], [serialized, MAX_SERVER_HISTORY_ITEMS]))
    }
    const results = await Promise.all(writes)
    if (results.every((res) => res !== null)) {
      savedDriver = getStorageDriver()
    }
  } catch (storageErr) {
    console.warn('[History API] Failed to persist to remote KV storage, in-memory updated:', storageErr)
  }

  return savedDriver
}

/**
 * Updates an existing pending bridge record in history once the destination mint settles,
 * or inserts a settled record if no pending row existed yet. Call it only with parties that
 * the chain proved (`partiesVerified`): it writes into the history of `userAddress`.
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
  userAddress: string
  isPrivate?: boolean
}): Promise<void> {
  const cleanUser = params.userAddress.toLowerCase().trim()
  const cleanRecipient = params.recipient.toLowerCase().trim()
  const primaryHash = params.sourceTxHash || params.destTxHash
  if (!primaryHash) return

  // Preserve the original pending row's id & timestamp if it exists in memory/Redis.
  const identityCandidate: ServerHistoryItem = {
    id: `bridge_${primaryHash.slice(2, 10)}`,
    type: 'bridge',
    txHash: primaryHash,
    destTxHash: params.destTxHash,
    amount: params.amount,
    tokenSymbol: params.tokenSymbol,
    sourceChain: params.sourceChain,
    destChain: params.destChain,
    ...(params.networkMode ? { networkMode: params.networkMode } : {}),
    recipient: cleanRecipient,
    userAddress: cleanUser,
    timestamp: Date.now(),
    status: 'success',
    // Left out when public, so that the merge keeps a row that was private before.
    ...(params.isPrivate ? { isPrivate: true } : {}),
  }

  let existing: ServerHistoryItem | undefined
  if (cleanUser) {
    const { items } = await queryServerHistory(cleanUser)
    existing = items.find(
      (item) => item.type === 'bridge' && sameHistoryTransaction(item, identityCandidate)
    )
  }

  await upsertServerHistoryItem(
    existing ? mergeHistoryTransaction(existing, { ...identityCandidate, id: existing.id, timestamp: existing.timestamp }) : identityCandidate
  )
}

export { kvGet }

// api/history.ts
//
// Server-side transaction history API for Arcis Protocol.
// Stores and queries transaction records by connected wallet address.
// Leverages Vercel KV / Upstash Redis with a resilient in-memory fallback.

import { apiSuccess, apiError, safeJsonParse } from '../_utils/apiResponse.js'
import {
  queryServerHistory,
  upsertServerHistoryItem,
  type ServerHistoryItem,
} from '../_utils/historyStore.js'

import { parsePoolAction } from '../../src/utils/poolAction.js'
export type { ServerHistoryItem }

const ALLOWED_HISTORY_TYPES = new Set([
  'send',
  'swap',
  'bridge',
  'deposit',
  'ai_service',
  'add_liquidity',
  'remove_liquidity',
  'harvest',
  'pool_action',
])
const ALLOWED_STATUSES = new Set(['success', 'pending', 'failed'])
const EVM_ADDRESS_PATTERN = /^0x[a-f0-9]{40}$/
const SOLANA_ADDRESS_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const MAX_HASH_LENGTH = 128
const MAX_MEMO_LENGTH = 2000

function isValidWalletAddress(addr: string): boolean {
  return EVM_ADDRESS_PATTERN.test(addr.toLowerCase()) || SOLANA_ADDRESS_PATTERN.test(addr)
}

function parseOptionalFiniteNumber(value: unknown, min = 0): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(num) && num >= min ? num : undefined
}

function generateServerHistoryId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

function sanitizePrivateHistoryItem(item: ServerHistoryItem): ServerHistoryItem {
  if (!item.isPrivate) return { ...item }
  // Security (SEC-04): strip sensitive details for private rows on public GET reads.
  return {
    id: item.id,
    type: item.type,
    txHash: item.txHash,
    destTxHash: item.destTxHash,
    amount: '',
    tokenSymbol: item.tokenSymbol,
    sourceChain: item.sourceChain,
    destChain: item.destChain,
    networkMode: item.networkMode,
    userAddress: item.userAddress,
    timestamp: item.timestamp,
    status: item.status,
    isPrivate: true,
  }
}

/**
 * GET /api/history
 * Query params:
 *   - address: string (required to retrieve rows; returns empty array when omitted)
 *   - limit: number (optional, default 100, max 500)
 *   - cursor: number (optional, upper bound on `timestamp`; paired with `cursorId` to avoid skips on ties)
 *   - cursorId: string (optional, tie-breaker id returned as `nextCursorId`)
 */
// shortcut: no wallet-signed session auth yet (app has no SIWE layer); add session check before storing private off-chain data.
export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    const address = url.searchParams.get('address')?.toLowerCase().trim()
    const limitRaw = url.searchParams.get('limit')
    const limitParsed = limitRaw !== null && limitRaw !== '' ? Number(limitRaw) : 100
    const limit = Number.isFinite(limitParsed)
      ? Math.min(Math.max(1, Math.trunc(limitParsed)), 500)
      : 100
    const cursorRaw = url.searchParams.get('cursor')
    const cursor = cursorRaw !== null && cursorRaw !== '' ? Number(cursorRaw) : undefined
    const cursorId = url.searchParams.get('cursorId')
    if (cursorRaw !== null && cursorRaw !== '' && !Number.isFinite(cursor)) {
      return apiError('Invalid cursor parameter.', 'INVALID_CURSOR', 400)
    }

    const { items, source } = await queryServerHistory(address)

    // Deterministic descending order: newest timestamp first, then descending id for ties.
    const sorted = [...items].sort((a, b) => {
      const tsDiff = (b.timestamp || 0) - (a.timestamp || 0)
      if (tsDiff !== 0) return tsDiff
      return String(b.id || '').localeCompare(String(a.id || ''))
    })
    const afterCursor = cursor !== undefined
      ? sorted.filter((item) => {
          const ts = item.timestamp || 0
          if (ts < cursor) return true
          if (ts === cursor && cursorId !== null && cursorId !== '') {
            return String(item.id || '').localeCompare(cursorId) < 0
          }
          return false
        })
      : sorted
    const page = afterCursor.slice(0, limit)
    const hasMore = afterCursor.length > page.length
    const lastItem = page.length > 0 ? page[page.length - 1] : null
    const nextCursor = hasMore && lastItem ? lastItem.timestamp : null
    const nextCursorId = hasMore && lastItem ? lastItem.id : null

    const sanitized = page.map(sanitizePrivateHistoryItem)

    return apiSuccess({
      address: address || null,
      count: sanitized.length,
      transactions: sanitized,
      source,
      nextCursor,
      nextCursorId,
      hasMore,
    })
  } catch (error: any) {
    console.error('[History API] GET Error:', error)
    return apiError(error.message || 'Internal server error in History query', 'HISTORY_GET_ERROR', 500)
  }
}

/**
 * POST /api/history
 * Body: Partial<ServerHistoryItem>
 * Adds or updates a transaction in server storage (Vercel KV / Redis + memory fallback).
 * Scoped and indexed by userAddress and recipient wallet addresses.
 */
// shortcut: unauthenticated POST relies on strict input validation and terminal-status guards; add SIWE/session auth to block spoofed writes.
export async function POST(req: Request) {
  try {
    const jsonResult = await safeJsonParse(req)
    if (!jsonResult.success) {
      return apiError(
        jsonResult.error || 'Invalid or malformed JSON payload in request body.',
        'INVALID_JSON',
        400
      )
    }

    const body = jsonResult.data
    if (!body || typeof body !== 'object') {
      return apiError('Invalid request body.', 'INVALID_BODY', 400)
    }

    const {
      type = 'send',
      txHash = '',
      destTxHash,
      amount = '0',
      tokenSymbol = 'USDC',
      sourceChain = 'Arc_Testnet',
      destChain,
      networkMode,
      recipient,
      userAddress,
      status = 'success',
      amountIn,
      amountOut,
      tokenIn,
      tokenOut,
      swapProvider,
      isPrivate,
      usdValueAtTx,
      feeAmount,
      feeSymbol,
      feeUsdAtTx,
      memo,
      memoId,
      memoIndex,
      poolId,
      poolName,
      lpMinted,
      poolShare,
      amountB,
      tokenB,
      serviceId,
      serviceName,
      providerAddress,
      latencyMs,
    } = body

    const rawUser = userAddress ? String(userAddress).trim() : undefined
    const rawRecipient = recipient ? String(recipient).trim() : undefined
    const cleanUser = rawUser && EVM_ADDRESS_PATTERN.test(rawUser.toLowerCase()) ? rawUser.toLowerCase() : rawUser
    const cleanRecipient = rawRecipient && EVM_ADDRESS_PATTERN.test(rawRecipient.toLowerCase()) ? rawRecipient.toLowerCase() : rawRecipient

    if (!cleanUser && !cleanRecipient) {
      return apiError('Wallet address (userAddress or recipient) is required.', 'WALLET_REQUIRED', 400)
    }

    if (cleanUser && !isValidWalletAddress(cleanUser)) {
      return apiError('Invalid userAddress format.', 'INVALID_ADDRESS', 400)
    }
    if (cleanRecipient && !isValidWalletAddress(cleanRecipient)) {
      return apiError('Invalid recipient format.', 'INVALID_ADDRESS', 400)
    }
    if (typeof type !== 'string' || !ALLOWED_HISTORY_TYPES.has(type)) {
      return apiError('Invalid transaction type.', 'INVALID_TYPE', 400)
    }
    if (typeof status !== 'string' || !ALLOWED_STATUSES.has(status)) {
      return apiError('Invalid transaction status.', 'INVALID_STATUS', 400)
    }

    const validTimestamp =
      typeof body.timestamp === 'number' && Number.isFinite(body.timestamp) && body.timestamp > 0
        ? Math.trunc(body.timestamp)
        : Date.now()

    const poolAction = type === 'pool_action' ? parsePoolAction(body.poolAction) : null
    if (type === 'pool_action' && !poolAction) return apiError('Invalid pool action.', 'INVALID_POOL_ACTION', 400)
    const newItem: ServerHistoryItem = {
      poolAction: poolAction ?? undefined,
      id: body.id ? String(body.id).trim().slice(0, 128) : generateServerHistoryId(),
      type: type as ServerHistoryItem['type'],
      txHash: String(txHash || '').trim().slice(0, MAX_HASH_LENGTH),
      destTxHash: destTxHash ? String(destTxHash).trim().slice(0, MAX_HASH_LENGTH) : undefined,
      amount: String(amount ?? '0'),
      tokenSymbol: String(tokenSymbol || 'USDC'),
      claimedRewards: (type === 'harvest' || poolAction?.action === 'claim_rewards') && Array.isArray(body.claimedRewards)
        ? body.claimedRewards.flatMap((entry: { symbol?: unknown; amount?: unknown }) =>
            typeof entry?.symbol === 'string' && typeof entry.amount === 'string' && /^\d+(\.\d+)?$/.test(entry.amount)
              ? [{ symbol: entry.symbol, amount: entry.amount }] : [])
        : undefined,
      sourceChain: String(sourceChain || 'Arc_Testnet'),
      destChain: destChain ? String(destChain) : undefined,
      networkMode: networkMode === 'mainnet' || networkMode === 'testnet' ? networkMode : undefined,
      recipient: cleanRecipient,
      userAddress: cleanUser,
      timestamp: validTimestamp,
      status: status as ServerHistoryItem['status'],
      amountIn: amountIn ? String(amountIn) : undefined,
      amountOut: amountOut ? String(amountOut) : undefined,
      tokenIn: tokenIn ? String(tokenIn) : undefined,
      tokenOut: tokenOut ? String(tokenOut) : undefined,
      swapProvider: type === 'swap' && typeof swapProvider === 'string' ? swapProvider.trim().slice(0, 80) : undefined,
      isPrivate: Boolean(isPrivate),
      usdValueAtTx: parseOptionalFiniteNumber(usdValueAtTx, 0),
      feeAmount: feeAmount !== undefined && feeAmount !== '' ? String(feeAmount) : undefined,
      feeSymbol: feeSymbol ? String(feeSymbol) : undefined,
      feeUsdAtTx: parseOptionalFiniteNumber(feeUsdAtTx, 0),
      memo: memo ? String(memo).slice(0, MAX_MEMO_LENGTH) : undefined,
      memoId: memoId ? String(memoId).slice(0, 128) : undefined,
      memoIndex: parseOptionalFiniteNumber(memoIndex, 0),
      poolId: poolId ? String(poolId).slice(0, 128) : undefined,
      poolName: poolName ? String(poolName).slice(0, 160) : undefined,
      lpMinted: lpMinted ? String(lpMinted) : undefined,
      poolShare: parseOptionalFiniteNumber(poolShare, 0),
      amountB: amountB ? String(amountB) : undefined,
      tokenB: tokenB ? String(tokenB) : undefined,
      serviceId: serviceId ? String(serviceId).slice(0, 128) : undefined,
      serviceName: serviceName ? String(serviceName).slice(0, 160) : undefined,
      providerAddress: providerAddress ? String(providerAddress).slice(0, 128) : undefined,
      latencyMs: parseOptionalFiniteNumber(latencyMs, 0),
    }

    const savedDriver = await upsertServerHistoryItem(newItem)

    return apiSuccess({
      transaction: newItem,
      storage: savedDriver,
    })
  } catch (error: any) {
    console.error('[History API] POST Error:', error)
    return apiError(error.message || 'Internal server error in History save', 'HISTORY_POST_ERROR', 500)
  }
}

/**
 * DELETE /api/history
 */
export async function DELETE(_req: Request) {
  return apiError('Public unauthenticated history deletion is disabled.', 'FORBIDDEN', 403)
}

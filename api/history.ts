// api/history.ts
//
// Server-side transaction history API for Arcis Protocol.
// Stores and queries transaction records by connected wallet address.
// Leverages Vercel KV / Upstash Redis with a resilient in-memory fallback.

import { apiSuccess, apiError, safeJsonParse } from './_utils/apiResponse.js'
import {
  queryServerHistory,
  upsertServerHistoryItem,
  type ServerHistoryItem,
} from './_utils/historyStore.js'

export type { ServerHistoryItem }

/**
 * GET /api/history
 * Query params:
 *   - address: string (optional, wallet address to filter by)
 *   - limit: number (optional, default 100, max 500)
 *   - cursor: number (optional, exclusive upper bound on `timestamp`; pages older items)
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    const address = url.searchParams.get('address')?.toLowerCase()
    const limit = Math.min(Math.max(1, parseInt(url.searchParams.get('limit') || '100', 10)), 500)
    const cursorRaw = url.searchParams.get('cursor')
    const cursor = cursorRaw !== null && cursorRaw !== '' ? Number(cursorRaw) : undefined
    if (cursorRaw !== null && cursorRaw !== '' && !Number.isFinite(cursor)) {
      return apiError('Invalid cursor parameter.', 'INVALID_CURSOR', 400)
    }

    const { items, source } = await queryServerHistory(address)

    // Sort descending by timestamp (newest first), apply cursor, then cap the page.
    // Cursor is an exclusive timestamp bound: only rows strictly older than the
    // cursor are returned, so re-requesting with nextCursor never repeats rows.
    const sorted = items.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    const afterCursor = cursor !== undefined ? sorted.filter((item) => (item.timestamp || 0) < cursor) : sorted
    const page = afterCursor.slice(0, limit)
    const hasMore = afterCursor.length > page.length
    const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].timestamp : null

    // Security (SEC-04): Strip private memo content for public unauthenticated requests
    const sanitized = page.map((item) => {
      if (item.isPrivate) {
        return {
          ...item,
          memo: undefined,
          memoId: undefined,
          memoIndex: undefined,
        }
      }
      return { ...item }
    })

    return apiSuccess({
      address: address || null,
      count: sanitized.length,
      transactions: sanitized,
      source,
      nextCursor,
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

    const cleanUser = userAddress ? String(userAddress).toLowerCase().trim() : undefined
    const cleanRecipient = recipient ? String(recipient).toLowerCase().trim() : undefined

    if (!cleanUser && !cleanRecipient) {
      return apiError('Wallet address (userAddress or recipient) is required.', 'WALLET_REQUIRED', 400)
    }

    const hexPattern = /^0x[a-f0-9]{40}$/
    if (cleanUser && cleanUser.startsWith('0x') && !hexPattern.test(cleanUser)) {
      return apiError('Invalid userAddress format.', 'INVALID_ADDRESS', 400)
    }
    if (cleanRecipient && cleanRecipient.startsWith('0x') && !hexPattern.test(cleanRecipient)) {
      return apiError('Invalid recipient format.', 'INVALID_ADDRESS', 400)
    }

    const newItem: ServerHistoryItem = {
      id: body.id ? String(body.id) : Math.random().toString(36).substring(2, 9),
      type,
      txHash: String(txHash || ''),
      destTxHash: destTxHash ? String(destTxHash) : undefined,
      amount: String(amount ?? '0'),
      tokenSymbol: String(tokenSymbol || 'USDC'),
      sourceChain: String(sourceChain || 'Arc_Testnet'),
      destChain: destChain ? String(destChain) : undefined,
      networkMode: networkMode === 'mainnet' || networkMode === 'testnet' ? networkMode : undefined,
      recipient: cleanRecipient,
      userAddress: cleanUser,
      timestamp: typeof body.timestamp === 'number' ? body.timestamp : Date.now(),
      status: ['success', 'pending', 'failed'].includes(status) ? status : 'success',
      amountIn: amountIn ? String(amountIn) : undefined,
      amountOut: amountOut ? String(amountOut) : undefined,
      tokenIn: tokenIn ? String(tokenIn) : undefined,
      tokenOut: tokenOut ? String(tokenOut) : undefined,
      swapProvider: type === 'swap' && typeof swapProvider === 'string' ? swapProvider.trim().slice(0, 80) : undefined,
      isPrivate: Boolean(isPrivate),
      usdValueAtTx:
        typeof usdValueAtTx === 'number' && Number.isFinite(usdValueAtTx) && usdValueAtTx >= 0
          ? usdValueAtTx
          : undefined,
      feeAmount: feeAmount !== undefined && feeAmount !== '' ? String(feeAmount) : undefined,
      feeSymbol: feeSymbol ? String(feeSymbol) : undefined,
      feeUsdAtTx:
        typeof feeUsdAtTx === 'number' && Number.isFinite(feeUsdAtTx) && feeUsdAtTx >= 0
          ? feeUsdAtTx
          : undefined,
      memo: memo ? String(memo) : undefined,
      memoId: memoId ? String(memoId) : undefined,
      memoIndex: typeof memoIndex === 'number' ? memoIndex : undefined,
      poolId: poolId ? String(poolId) : undefined,
      poolName: poolName ? String(poolName) : undefined,
      lpMinted: lpMinted ? String(lpMinted) : undefined,
      poolShare: typeof poolShare === 'number' ? poolShare : (poolShare ? Number(poolShare) : undefined),
      amountB: amountB ? String(amountB) : undefined,
      tokenB: tokenB ? String(tokenB) : undefined,
      serviceId: serviceId ? String(serviceId) : undefined,
      serviceName: serviceName ? String(serviceName) : undefined,
      providerAddress: providerAddress ? String(providerAddress) : undefined,
      latencyMs: typeof latencyMs === 'number' ? latencyMs : (latencyMs ? Number(latencyMs) : undefined),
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

import type { Address, Hex, PublicClient } from 'viem'
import type { MainnetSwapToken } from '../mainnetSwapService'
import { SWAP_HASH } from './circleSwap'

export const PENDING_SWAP_STALE_MS = 15 * 60_000
export const PENDING_SWAP_SAME_CHAIN_MAX_POLL_MS = 30 * 60_000
export const PENDING_SWAP_CROSS_CHAIN_MAX_POLL_MS = 60 * 60_000

export interface PendingMainnetSwap {
  txHash: string
  stage: 'approve' | 'swap'
  chainKey: string
  destination: string
  explorerUrl: string
  broadcastId: string
  toolName: string
  amountIn: string
  tokenIn: string
  tokenOut: string
  toToken: MainnetSwapToken
  recipient: string
  owner: string
  sender?: string
  createdAt?: number
  nonce?: number
  challengeId?: string
  blockchain?: string
  estimatedAmountOut?: string
  watchKind?: 'receipt' | 'lifi'
  bridge?: string
}

// Keep the original key so previously submitted Circle swaps resume after upgrade.
export function pendingSwapKey(owner: string) {
  return 'arcis:circle-mainnet-swap:' + owner.toLowerCase()
}

export function savePendingMainnetSwap(owner: string, pending: PendingMainnetSwap | null) {
  try {
    if (pending) localStorage.setItem(pendingSwapKey(owner), JSON.stringify(pending))
    else localStorage.removeItem(pendingSwapKey(owner))
  } catch {
    // Tracking continues in memory when storage is unavailable.
  }
}

export function loadPendingMainnetSwap(owner: string): PendingMainnetSwap | null {
  if (!owner) return null
  try {
    const pending = JSON.parse(localStorage.getItem(pendingSwapKey(owner)) || 'null') as PendingMainnetSwap | null
    return pending?.owner.toLowerCase() === owner.toLowerCase() &&
      (SWAP_HASH.test(pending.txHash) || pending.challengeId) ? pending : null
  } catch {
    return null
  }
}

export function isPendingMainnetSwapStale(pending: Pick<PendingMainnetSwap, 'createdAt'>, nowMs = Date.now()): boolean {
  if (typeof pending.createdAt !== 'number' || !Number.isFinite(pending.createdAt)) return true
  return nowMs - pending.createdAt >= PENDING_SWAP_STALE_MS
}

export function isPendingMainnetSwapPollExpired(
  pending: Pick<PendingMainnetSwap, 'createdAt' | 'chainKey' | 'destination' | 'stage' | 'txHash'>,
  nowMs = Date.now(),
): boolean {
  if (typeof pending.createdAt !== 'number' || !Number.isFinite(pending.createdAt)) return false
  const isCrossChainSwap = pending.stage === 'swap' && Boolean(pending.txHash) && pending.chainKey !== pending.destination
  const limit = isCrossChainSwap ? PENDING_SWAP_CROSS_CHAIN_MAX_POLL_MS : PENDING_SWAP_SAME_CHAIN_MAX_POLL_MS
  return nowMs - pending.createdAt >= limit
}

export type PendingSwapCheckResult =
  | { status: 'replaced' }
  | { status: 'pending'; discoveredNonce?: number }

/**
 * Inspects an unmined transaction to learn its nonce while in mempool, or detect
 * when the user replaced/canceled it with another mined transaction of the same nonce.
 */
export async function checkUnminedPendingSwap(
  client: Pick<PublicClient, 'getTransaction' | 'getTransactionCount'>,
  pending: Pick<PendingMainnetSwap, 'txHash' | 'nonce' | 'sender' | 'owner'>,
): Promise<PendingSwapCheckResult> {
  if (!SWAP_HASH.test(pending.txHash)) return { status: 'pending' }
  const tx = await client.getTransaction({ hash: pending.txHash as Hex }).catch(() => null)
  if (tx) {
    return typeof tx.nonce === 'number' && pending.nonce === undefined
      ? { status: 'pending', discoveredNonce: tx.nonce }
      : { status: 'pending' }
  }
  if (typeof pending.nonce === 'number') {
    const account = (pending.sender || pending.owner) as Address
    const confirmedNonce = await client.getTransactionCount({ address: account, blockTag: 'latest' }).catch(() => null)
    if (typeof confirmedNonce === 'number' && confirmedNonce > pending.nonce) {
      return { status: 'replaced' }
    }
  }
  return { status: 'pending' }
}

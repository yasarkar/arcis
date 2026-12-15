import { describe, expect, it, vi } from 'vitest'
import {
  checkUnminedPendingSwap,
  isPendingMainnetSwapPollExpired,
  isPendingMainnetSwapStale,
  PENDING_SWAP_CROSS_CHAIN_MAX_POLL_MS,
  PENDING_SWAP_SAME_CHAIN_MAX_POLL_MS,
  PENDING_SWAP_STALE_MS,
} from '../pendingMainnetSwap'

const OWNER = '0x5f8f4cC0403332fC9c22a23222DDb9B267BF2E70' as const
const HASH = `0x${'a'.repeat(64)}` as const

describe('pendingMainnetSwap recovery & stale guards (MSW-06)', () => {
  it('detects stale and poll-expired pending swaps based on age and route type', () => {
    const now = 1_800_000_000_000
    expect(isPendingMainnetSwapStale({ createdAt: now - PENDING_SWAP_STALE_MS + 1 }, now)).toBe(false)
    expect(isPendingMainnetSwapStale({ createdAt: now - PENDING_SWAP_STALE_MS }, now)).toBe(true)
    expect(isPendingMainnetSwapStale({ createdAt: undefined }, now)).toBe(true)

    const sameChain = { stage: 'swap' as const, txHash: HASH, chainKey: 'Base', destination: 'Base', createdAt: now - PENDING_SWAP_SAME_CHAIN_MAX_POLL_MS }
    expect(isPendingMainnetSwapPollExpired(sameChain, now)).toBe(true)

    const crossChain = { ...sameChain, destination: 'Arc' }
    expect(isPendingMainnetSwapPollExpired(crossChain, now)).toBe(false)
    expect(isPendingMainnetSwapPollExpired({ ...crossChain, createdAt: now - PENDING_SWAP_CROSS_CHAIN_MAX_POLL_MS }, now)).toBe(true)
  })

  it('captures the mempool nonce while pending and detects replacement when confirmed nonce advances', async () => {
    const getTransaction = vi.fn()
    const getTransactionCount = vi.fn()
    const client = { getTransaction, getTransactionCount }

    // 1. Still in mempool -> learns nonce without falsely marking replaced
    getTransaction.mockResolvedValueOnce({ nonce: 42 })
    await expect(checkUnminedPendingSwap(client, { txHash: HASH, owner: OWNER }))
      .resolves.toEqual({ status: 'pending', discoveredNonce: 42 })
    expect(getTransactionCount).not.toHaveBeenCalled()

    // 2. Dropped from mempool, confirmed nonce is still <= 42 -> still pending
    getTransaction.mockRejectedValueOnce(new Error('not found'))
    getTransactionCount.mockResolvedValueOnce(42)
    await expect(checkUnminedPendingSwap(client, { txHash: HASH, owner: OWNER, nonce: 42 }))
      .resolves.toEqual({ status: 'pending' })

    // 3. Dropped from mempool AND confirmed nonce > 42 -> proven replaced/canceled
    getTransaction.mockRejectedValueOnce(new Error('not found'))
    getTransactionCount.mockResolvedValueOnce(43)
    await expect(checkUnminedPendingSwap(client, { txHash: HASH, owner: OWNER, nonce: 42 }))
      .resolves.toEqual({ status: 'replaced' })
  })
})

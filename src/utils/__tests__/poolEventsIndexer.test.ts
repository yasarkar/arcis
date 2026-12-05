import { describe, it, expect, vi } from 'vitest'
import { POOL_CONTRACTS } from '../../config/poolsConfig'
import {
  POOL_ACTION_EVENT_TOPICS,
  recordOptimisticPoolTx,
  fetchTotalPoolTransactionCount,
  discoverContractBirthBlock,
} from '../../services/poolEventsIndexer'

describe('poolEventsIndexer', () => {
  it('contains valid 32-byte event topic hashes for pool interactions', () => {
    const topics = POOL_ACTION_EVENT_TOPICS[0]
    expect(topics.length).toBe(6)
    for (const t of topics) {
      expect(t).toMatch(/^0x[a-fA-F0-9]{64}$/)
    }
  })

  it('discovers contract birth block dynamically via binary search', async () => {
    const mockClient: any = {
      getBlockNumber: vi.fn().mockResolvedValue(1000n),
      getBytecode: vi.fn().mockImplementation(async ({ blockNumber }: { blockNumber: bigint }) => {
        return blockNumber >= 500n ? '0x6080604052' : '0x'
      }),
    }

    const birth = await discoverContractBirthBlock(
      mockClient,
      '0xC3EdDA15AdfaC31ADfC23aC86dC96d791f72bE8a'
    )
    expect(birth).toBe(500n)
  })

  it('optimistically records new valid transaction hashes without polluting verified logs', async () => {
    const fakeTx = '0x1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff'
    const verifiedTx = '0xabc1230000000000000000000000000000000000000000000000000000000001'
    recordOptimisticPoolTx(fakeTx)
    // Duplicate call should be idempotent
    recordOptimisticPoolTx(fakeTx)
    // Invalid or short tx hashes should be ignored
    recordOptimisticPoolTx('invalid')
    recordOptimisticPoolTx('0x1234')

    const mockClient: any = {
      getBlockNumber: vi.fn().mockResolvedValue(1000n),
      getBytecode: vi.fn().mockResolvedValue('0x6080604052'),
      getLogs: vi.fn().mockResolvedValue([{ transactionHash: verifiedTx }]),
    }

    const count = await fetchTotalPoolTransactionCount(mockClient)
    // Verified tx (1) + active optimistic tx (1) = 2
    expect(count).toBe(2)

    // Recording the already-verified tx must not double-count
    recordOptimisticPoolTx(verifiedTx)
    const countAfterDup = await fetchTotalPoolTransactionCount(mockClient)
    expect(countAfterDup).toBe(2)
  })

  it('scans all 7 active pool and vault contracts dynamically via publicClient', async () => {
    const getLogs = vi.fn().mockResolvedValue([
      { transactionHash: '0xabc1230000000000000000000000000000000000000000000000000000000002' },
    ])
    const mockClient: any = {
      getBlockNumber: vi.fn().mockResolvedValue(2000n),
      getBytecode: vi.fn().mockResolvedValue('0x6080604052'),
      getLogs,
    }

    const count = await fetchTotalPoolTransactionCount(mockClient)
    expect(typeof count).toBe('number')
    expect(count).toBeGreaterThanOrEqual(2)

    expect(getLogs).toHaveBeenCalled()
    const scannedAddresses = (getLogs.mock.calls[0][0].address as string[]).map((a) => a.toLowerCase())
    for (const expected of [
      POOL_CONTRACTS.STABLE_SWAP_POOL,
      POOL_CONTRACTS.CONSTANT_PRODUCT_POOL,
      POOL_CONTRACTS.WETH_POOL,
      POOL_CONTRACTS.EURC_WETH_POOL,
      POOL_CONTRACTS.EURC_CIRBTC_POOL,
      POOL_CONTRACTS.CIRBTC_WETH_POOL,
      POOL_CONTRACTS.YIELD_VAULT,
    ]) {
      expect(scannedAddresses).toContain(expected.toLowerCase())
    }
  })

  it('bounds getLogs chunks per run and resumes incrementally without losing history', async () => {
    const getLogs = vi.fn().mockResolvedValue([])
    const mockClient: any = {
      getBlockNumber: vi.fn().mockResolvedValue(200_000n),
      getBytecode: vi.fn().mockResolvedValue('0x6080604052'),
      getLogs,
    }

    await fetchTotalPoolTransactionCount(mockClient)
    // Bounded to MAX_CHUNKS_PER_RUN (15 chunks = 60,000 blocks) instead of scanning all 200k blocks in one shot
    expect(getLogs.mock.calls.length).toBe(15)
    expect(getLogs.mock.calls[0][0].fromBlock).toBe(2001n)
    expect(getLogs.mock.calls[14][0].toBlock).toBe(62000n)

    // Next poll resumes seamlessly from block 62001
    getLogs.mockClear()
    await fetchTotalPoolTransactionCount(mockClient)
    expect(getLogs.mock.calls.length).toBe(15)
    expect(getLogs.mock.calls[0][0].fromBlock).toBe(62001n)
  })
})

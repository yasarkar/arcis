import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseUnits, type Address } from 'viem'
import { ARCIS_POOLS } from '../../../config/poolsConfig'
import type { PoolExecutionContext } from '../poolTypes'

const { mockReadContract, mockWriteContract } = vi.hoisted(() => ({ mockReadContract: vi.fn(), mockWriteContract: vi.fn() }))
vi.mock('../../rpc', () => ({ resilientReadContract: mockReadContract, resilientWriteContract: mockWriteContract }))
vi.mock('../../modularWalletService', () => ({ getActiveSmartAccount: () => null, sendModularUserOperation: vi.fn() }))

import { executeDepositDual, executeZapIn } from '../poolDepositService'
import { firstDepositLpShares } from '../../../utils/poolMath'

const WALLET = `0x${'11'.repeat(20)}` as Address
const pool = ARCIS_POOLS.find((item) => item.id === 'usdc-weth-pool')!
const approveToken = vi.fn()
let unreadable = ''
let state: Record<string, bigint> = {}

const context = (): PoolExecutionContext => ({
  walletAddress: WALLET,
  authSource: 'evm',
  publicClient: { estimateContractGas: vi.fn().mockResolvedValue(150_000n), readContract: (params: unknown) => mockReadContract(undefined, params) },
  queryClient: new QueryClient(),
  getWalletClient: vi.fn().mockResolvedValue({ getAddresses: async () => [WALLET] }),
  approveToken,
  waitForReceiptSafe: vi.fn().mockResolvedValue({ status: 'success', logs: [] }),
  invalidatePoolCaches: vi.fn().mockResolvedValue(undefined),
  livePrices: { btc: 50_000, eurc: 1.05, weth: 2_500 },
  userPoolPositions: {},
  // An older copy of the pool that must not replace a failed read.
  onchainPoolState: { [pool.contractAddress]: { totalLp: '100', reserveA: '2500', reserveB: '1' } },
  poolsWithUserStats: [],
}) as unknown as PoolExecutionContext

const deposit = () => executeDepositDual(context(), pool.id, '100', '0.04', 0.5)

beforeEach(() => {
  vi.clearAllMocks()
  unreadable = ''
  state = { reserveA: parseUnits('2500', 6), reserveB: parseUnits('1', 18), totalLp: parseUnits('100', 18) }
  mockWriteContract.mockResolvedValue(`0x${'ab'.repeat(32)}`)
  mockReadContract.mockImplementation(async (_client: unknown, { functionName }: { functionName: string }) => {
    if (functionName === unreadable) throw new Error('rpc down')
    return state[functionName] ?? 0n
  })
})

describe('dual deposit', () => {
  it.each(['reserveA', 'reserveB', 'totalLp'])('sends nothing when %s cannot be read', async (name) => {
    unreadable = name
    await expect(deposit()).rejects.toThrow('Could not read the live pool reserves')
    await expect(executeZapIn(context(), pool.id, 'USDC', '60', 0.5, { tokenA: 2500, tokenB: 1 })).rejects.toThrow('Nothing was deposited')
    expect(approveToken).not.toHaveBeenCalled()
    expect(mockWriteContract).not.toHaveBeenCalled()
  })

  it('signs a minimum above zero for a filled pool', async () => {
    await deposit()
    expect(mockWriteContract.mock.calls[0][1].args[2]).toBe(parseUnits('3.98', 18))
  })

  it('signs the exact LP amount for the first deposit', async () => {
    state = { reserveA: 0n, reserveB: 0n, totalLp: 0n }
    await deposit()
    expect(mockWriteContract.mock.calls[0][1].args[2]).toBe(2_000_000_000_000n * 1_000_000n - 1_000n)
  })
})

describe('firstDepositLpShares', () => {
  it('matches the scale of each contract', () => {
    expect(firstDepositLpShares('usdc-eurc-stable-pool', 100_000_000n, 100_000_000n)).toBe(200n * 10n ** 18n - 1_000n)
    expect(firstDepositLpShares('usdc-cirbtc-pool', 400n, 100n)).toBe(200n * 10n ** 11n - 1_000n)
    expect(firstDepositLpShares('eurc-cirbtc-pool', 400n, 100n)).toBe(200n * 10n ** 11n - 1_000n)
    expect(firstDepositLpShares('eurc-weth-pool', 400n, 100n)).toBe(200n * 10n ** 6n - 1_000n)
    expect(firstDepositLpShares('cirbtc-weth-pool', 400n, 100n)).toBe(200n * 10n ** 5n - 1_000n)
  })

  it('is zero for an unknown pool and for amounts the contract refuses', () => {
    expect(firstDepositLpShares('other-pool', 400n, 100n)).toBe(0n)
    expect(firstDepositLpShares('usdc-weth-pool', 0n, 100n)).toBe(0n)
  })
})

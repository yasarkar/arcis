import { beforeEach, describe, expect, it, vi } from 'vitest'
import { recordPoolAction, recordRewardClaim } from '../poolReceipt'
import { extractBorrowWriteResult } from '../borrowService'
import { parsePoolAction } from '../../utils/poolAction'
import { matchesHistoryActionFilter, resolveHistoryMainnetAction } from '../../components/history/historyHelpers'
import type { HistoryItem } from '../../utils/history'

const save = vi.hoisted(() => vi.fn())
vi.mock('../../utils/history', async importOriginal => ({
  ...await importOriginal<typeof import('../../utils/history')>(), addTransaction: save,
}))
vi.mock('../gatewayService', () => ({ resolvePaidNetworkFee: () => ({ amount: '0.000001', symbol: 'USDC' }) }))

const wallet = '0x' + '1'.repeat(40)
const hash = '0x' + '2'.repeat(64)
const asset = { tokenAddress: wallet, token: 'USDC', decimals: 6, amount: '10' }
const base = { wallet, protocol: 'MORPHO', productId: 'market', loanId: 'loan', name: 'Pool', symbol: 'USDC' }

describe('Mainnet pool receipts', () => {
  beforeEach(() => save.mockClear())

  it.each(['repay', 'add_collateral', 'close_loan'] as const)('keeps the %s receipt and history aligned', async action => {
    const result = extractBorrowWriteResult({
      status: 'confirmed', txHash: hash,
      ...(action === 'add_collateral' ? { collateralAdded: asset } : { amountRepaid: asset }),
      ...(action === 'close_loan' ? { collateralWithdrawn: { token: 'WETH', amount: '0.004' } } : {}),
    }, 'Arc')
    const receipt = await recordPoolAction({ ...base, action, result })
    const item = save.mock.calls[0][0] as HistoryItem
    expect(item.poolAction).toEqual(receipt.action)
    expect(parsePoolAction(item.poolAction)).toEqual(receipt.action)
    expect(item.feeAmount).toBe('0.000001')
    expect(resolveHistoryMainnetAction(item)).toBe(action)
    expect(matchesHistoryActionFilter(item, 'deposit', true)).toBe(false)
    expect(matchesHistoryActionFilter(item, 'pool', true)).toBe(false)
    if (action === 'close_loan') expect(item.poolAction?.collateral).toEqual({ amount: '0.004', symbol: 'WETH' })
  })

  it('uses the settled origination fee to calculate net proceeds', async () => {
    const result = extractBorrowWriteResult({
      status: 'confirmed', txHash: hash, amountBorrowed: asset, fees: [{ amount: { ...asset, amount: '0.1' } }],
    }, 'Arc')
    const receipt = await recordPoolAction({ ...base, action: 'borrow', result })
    expect(receipt.action).toMatchObject({ gross: '10', net: '9.9', fee: '0.1', direction: 'in' })
    expect(save.mock.calls[0][0].amount).toBe('9.9')
  })

  it('records reward tokens separately without a fictitious total', async () => {
    const rewards = [{ symbol: 'MORPHO', amount: '0.004' }, { symbol: 'USDC', amount: '1' }]
    const receipt = await recordRewardClaim(wallet, { ...base, vaultAddress: wallet }, { txHash: hash, rewards })
    const item = save.mock.calls[0][0] as HistoryItem
    expect(receipt.rewards).toEqual(rewards)
    expect(item.claimedRewards).toEqual(rewards)
    expect(item.amount).toBe('')
    expect(parsePoolAction(item.poolAction)?.action).toBe('claim_rewards')
    expect(resolveHistoryMainnetAction(item)).toBe('claim_rewards')
  })
})

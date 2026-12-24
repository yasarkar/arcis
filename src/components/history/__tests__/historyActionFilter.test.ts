import { describe, expect, it } from 'vitest'
import { matchesHistoryActionFilter, resolveHistoryMainnetAction } from '../historyHelpers'

describe('matchesHistoryActionFilter', () => {
  it('distinguishes Gateway Deposit from Mainnet Earn Deposit and Borrow Collateral', () => {
    const gateway = { type: 'deposit' as const }
    const earn = { type: 'deposit' as const, poolName: 'Steakhouse USDC (MORPHO)' }
    const collateral = { type: 'deposit' as const, poolName: 'WETH Collateral · Main (AAVE V4)' }

    expect(matchesHistoryActionFilter(gateway, 'deposit', true)).toBe(true)
    expect(matchesHistoryActionFilter(earn, 'deposit', true)).toBe(false)
    expect(matchesHistoryActionFilter(collateral, 'deposit', true)).toBe(false)

    expect(matchesHistoryActionFilter(earn, 'earn_deposit', true)).toBe(true)
    expect(matchesHistoryActionFilter(collateral, 'add_collateral', true)).toBe(true)
  })

  it('classifies Mainnet Earn Withdraw and Claim Rewards', () => {
    const withdraw = { type: 'remove_liquidity' as const, poolName: 'Steakhouse USDC (MORPHO)' }
    const rewards = { type: 'harvest' as const, poolName: 'Steakhouse USDC (MORPHO)' }

    expect(matchesHistoryActionFilter(withdraw, 'earn_withdraw', true)).toBe(true)
    expect(matchesHistoryActionFilter(rewards, 'claim_rewards', true)).toBe(true)
    expect(matchesHistoryActionFilter(rewards, 'harvest', false)).toBe(true)
  })

  it('classifies Mainnet Borrow, Add Collateral, Repay and Close Loan', () => {
    const borrow = { type: 'deposit' as const, poolName: 'WETH / USDC Borrow (Morpho)' }
    const collateral = { type: 'deposit' as const, poolName: 'WETH / USDC Add Collateral (Morpho)' }
    const repay = { type: 'remove_liquidity' as const, poolName: 'WETH / USDC Repay (Morpho)' }
    const closeLoan = { type: 'remove_liquidity' as const, poolName: 'WETH / USDC Close Loan (Morpho)' }

    expect(matchesHistoryActionFilter(borrow, 'borrow', true)).toBe(true)
    expect(matchesHistoryActionFilter(collateral, 'add_collateral', true)).toBe(true)
    expect(matchesHistoryActionFilter(collateral, 'borrow', true)).toBe(false)
    expect(matchesHistoryActionFilter(repay, 'repay', true)).toBe(true)
    expect(matchesHistoryActionFilter(closeLoan, 'close_loan', true)).toBe(true)
  })

  it('keeps Testnet deposit behavior unchanged', () => {
    expect(matchesHistoryActionFilter({ type: 'deposit', poolName: 'USDC Pool' }, 'deposit', false)).toBe(true)
    expect(matchesHistoryActionFilter({ type: 'ai_service' }, 'ai_service', false)).toBe(true)
  })

  it('resolves Mainnet badge keys only for mainnet rows', () => {
    expect(
      resolveHistoryMainnetAction({
        type: 'remove_liquidity',
        sourceChain: 'Arc',
        networkMode: 'mainnet',
        poolName: 'WETH / USDC Close Loan (Morpho)',
      })
    ).toBe('close_loan')
    expect(
      resolveHistoryMainnetAction({
        type: 'harvest',
        sourceChain: 'Arc',
        networkMode: 'mainnet',
        poolName: 'Steakhouse USDC Rewards',
      })
    ).toBe('claim_rewards')
    expect(
      resolveHistoryMainnetAction({
        type: 'deposit',
        sourceChain: 'Arc',
        networkMode: 'mainnet',
      })
    ).toBeNull()
    expect(
      resolveHistoryMainnetAction({
        type: 'deposit',
        sourceChain: 'Arc_Testnet',
        networkMode: 'testnet',
        poolName: 'USDC Pool',
      })
    ).toBeNull()
  })
})

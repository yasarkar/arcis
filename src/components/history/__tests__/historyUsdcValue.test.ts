import { describe, it, expect } from 'vitest'
import type { HistoryItem } from '../../../utils/history'
import {
  formatFeeUsdDisplay,
  formatHistoricalUsdDisplay,
  formatSwapRate,
  formatUsdEquivalent,
  getItemRawAmount,
  getItemUsdcValue,
  resolveHistoricalUsdValue,
  shouldShowUsdEquivalent,
} from '../historyHelpers'

// P0-4: the amount filter compares USDC-equivalent values, so a 0.5 wETH row is
// ~$1,250 and a 95 EURC leg is ~$102 — never "0.5" or "95" against USDC thresholds.

const prices = { USDC: 1, EURC: 1.08, WETH: 2500, CIRBTC: 80000 }

function item(overrides: Partial<HistoryItem>): HistoryItem {
  return {
    id: 'x',
    type: 'send',
    txHash: '0xabc',
    amount: '0',
    tokenSymbol: 'USDC',
    sourceChain: 'Arc_Testnet',
    timestamp: 1,
    status: 'success',
    ...overrides,
  }
}

describe('getItemUsdcValue', () => {
  it('values a USDC transfer one-to-one', () => {
    expect(getItemUsdcValue(item({ amount: '25', tokenSymbol: 'USDC' }), prices)).toBe(25)
  })

  it('values a non-USDC transfer at the live price', () => {
    expect(getItemUsdcValue(item({ amount: '0.5', tokenSymbol: 'wETH' }), prices)).toBe(1250)
  })

  it('normalizes token symbols when looking up a price', () => {
    expect(getItemUsdcValue(item({ amount: '0.0001', tokenSymbol: 'cirBTC' }), prices)).toBe(8)
    expect(getItemUsdcValue(item({ amount: '1', tokenSymbol: 'WETH' }), prices)).toBe(2500)
  })

  it('values a swap on the leg the wallet spent', () => {
    const swap = item({
      type: 'swap',
      amountIn: '1',
      tokenIn: 'wETH',
      amountOut: '2450',
      tokenOut: 'USDC',
      amount: '1',
      tokenSymbol: 'wETH',
    })
    expect(getItemUsdcValue(swap, prices)).toBe(2500)
  })

  it('falls back to the received leg when the spent leg cannot be priced', () => {
    const swap = item({
      type: 'swap',
      amountIn: '100',
      tokenIn: 'UNKNOWN',
      amountOut: '108',
      tokenOut: 'USDC',
      amount: '100',
      tokenSymbol: 'UNKNOWN',
    })
    expect(getItemUsdcValue(swap, prices)).toBe(108)
  })

  it('sums both priced legs of a dual-token liquidity deposit', () => {
    const deposit = item({
      type: 'add_liquidity',
      amount: '100',
      tokenSymbol: 'USDC',
      amountB: '95',
      tokenB: 'EURC',
    })
    expect(getItemUsdcValue(deposit, prices)).toBeCloseTo(202.6, 6)
  })

  it('values harvest and x402 rows like any other USDC amount', () => {
    expect(getItemUsdcValue(item({ type: 'harvest', amount: '2.5', tokenSymbol: 'USDC' }), prices)).toBe(2.5)
    expect(getItemUsdcValue(item({ type: 'ai_service', amount: '0.05', tokenSymbol: 'USDC' }), prices)).toBe(0.05)
  })

  it('returns null for an asset with no price instead of assuming $1', () => {
    expect(getItemUsdcValue(item({ amount: '10', tokenSymbol: 'UNKNOWN' }), prices)).toBeNull()
    expect(getItemUsdcValue(item({ amount: '10', tokenSymbol: 'UNKNOWN' }), null)).toBeNull()
  })

  it('returns null for a malformed amount', () => {
    expect(getItemUsdcValue(item({ amount: 'not-a-number', tokenSymbol: 'USDC' }), prices)).toBeNull()
  })
})

describe('getItemRawAmount', () => {
  it('keeps the raw swap input amount', () => {
    expect(getItemRawAmount(item({ type: 'swap', amountIn: '10', amountOut: '9.9' }))).toBe(10)
  })

  it('sums both raw legs of an add-liquidity row', () => {
    expect(getItemRawAmount(item({ type: 'add_liquidity', amount: '100', amountB: '95' }))).toBe(195)
  })

  it('falls back to the amount field', () => {
    expect(getItemRawAmount(item({ type: 'bridge', amount: '500' }))).toBe(500)
  })
})

describe('USD subline and swap rate helpers', () => {
  it('shows USD equivalent for non-USDC assets, non-USDC swaps, and dual LP deposits', () => {
    expect(shouldShowUsdEquivalent(item({ tokenSymbol: 'USDC' }))).toBe(false)
    expect(shouldShowUsdEquivalent(item({ tokenSymbol: 'wETH' }))).toBe(true)
    expect(shouldShowUsdEquivalent(item({ type: 'add_liquidity', tokenSymbol: 'USDC', tokenB: 'EURC' }))).toBe(true)
    expect(
      shouldShowUsdEquivalent(item({ type: 'swap', tokenIn: 'USDC', tokenOut: 'wETH' }))
    ).toBe(true)
  })

  it('formats USD equivalents cleanly', () => {
    expect(formatUsdEquivalent(1250)).toBe('≈ $1,250.00')
    expect(formatUsdEquivalent(0.005)).toBe('≈ <$0.01')
    expect(formatUsdEquivalent(0)).toBeNull()
    expect(formatUsdEquivalent(null)).toBeNull()
  })

  it('formats effective swap rates in a consistent base-asset orientation', () => {
    expect(
      formatSwapRate(
        item({ type: 'swap', amountIn: '1', tokenIn: 'wETH', amountOut: '2450', tokenOut: 'USDC' })
      )
    ).toBe('1 wETH = 2,450 USDC')

    expect(
      formatSwapRate(
        item({ type: 'swap', amountIn: '2450', tokenIn: 'USDC', amountOut: '1', tokenOut: 'wETH' })
      )
    ).toBe('1 wETH = 2,450 USDC')

    expect(formatSwapRate(item({ type: 'send', amount: '10' }))).toBeNull()
  })
})

describe('resolveHistoricalUsdValue & formatHistoricalUsdDisplay', () => {
  it('prefers the recorded usdValueAtTx snapshot when present', () => {
    const row = item({ type: 'send', amount: '0.5', tokenSymbol: 'wETH', usdValueAtTx: 1412.5 })
    expect(resolveHistoricalUsdValue(row)).toEqual({ value: 1412.5, source: 'recorded' })
    expect(formatHistoricalUsdDisplay(1412.5)).toBe('$1,412.50')
  })

  it('derives exact $1.00/USDC value for legacy USDC rows and swaps with a USDC leg', () => {
    expect(resolveHistoricalUsdValue(item({ type: 'send', amount: '250', tokenSymbol: 'USDC' }))).toEqual({
      value: 250,
      source: 'usdc_leg',
    })
    expect(
      resolveHistoricalUsdValue(
        item({ type: 'swap', amountIn: '0.5', tokenIn: 'wETH', amountOut: '1320', tokenOut: 'USDC' }),
      ),
    ).toEqual({ value: 1320, source: 'usdc_leg' })
  })

  it('returns unavailable for legacy non-USDC rows without a recorded snapshot', () => {
    expect(resolveHistoricalUsdValue(item({ type: 'send', amount: '0.5', tokenSymbol: 'wETH' }))).toEqual({
      value: null,
      source: 'unavailable',
    })
    expect(
      resolveHistoricalUsdValue(
        item({ type: 'swap', amountIn: '0.5', tokenIn: 'wETH', amountOut: '1200', tokenOut: 'EURC' }),
      ),
    ).toEqual({ value: null, source: 'unavailable' })
    expect(formatHistoricalUsdDisplay(null)).toBe('N/A')
    expect(formatHistoricalUsdDisplay(0.004)).toBe('<$0.01')
  })

  it('formats transaction fees with sub-cent precision for Quick Preview', () => {
    expect(formatFeeUsdDisplay(0.007172)).toBe('$0.007172')
    expect(formatFeeUsdDisplay(0)).toBe('$0.00')
    expect(formatFeeUsdDisplay(0.25)).toBe('$0.25')
    expect(formatFeeUsdDisplay(null)).toBeNull()
  })
})

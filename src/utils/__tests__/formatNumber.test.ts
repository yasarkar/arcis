import { describe, expect, it } from 'vitest'
import { formatBroadcastAmount, formatDynamicAmount } from '../formatNumber'

describe('formatDynamicAmount', () => {
  it('strips meaningless trailing zeros', () => {
    expect(formatDynamicAmount('0.0010')).toBe('0.001')
    expect(formatDynamicAmount(0.001, { maxDecimals: 4 })).toBe('0.001')
    expect(formatDynamicAmount('1.5000')).toBe('1.5')
    expect(formatDynamicAmount('10.00')).toBe('10')
    expect(formatDynamicAmount(1250.5)).toBe('1,250.5')
  })

  it('respects useGrouping: false for input fields', () => {
    expect(formatDynamicAmount(1250.5, { useGrouping: false })).toBe('1250.5')
  })

  it('shows threshold for tiny non-zero values and 0 for empty/zero', () => {
    expect(formatDynamicAmount(0)).toBe('0')
    expect(formatDynamicAmount('')).toBe('0')
    expect(formatDynamicAmount(0.00004, { maxDecimals: 4 })).toBe('<0.0001')
  })
})

describe('formatBroadcastAmount', () => {
  it('formats token amounts without trailing zeros', () => {
    expect(formatBroadcastAmount('0.0010', 'USDC')).toBe('0.001')
    expect(formatBroadcastAmount('0.0010', 'WETH')).toBe('0.001')
    expect(formatBroadcastAmount('5.00', 'USDC')).toBe('5')
    expect(formatBroadcastAmount('1250.50', 'USDC')).toBe('1,250.5')
    expect(formatBroadcastAmount('0.00001', 'cirBTC')).toBe('< 0.0001')
    expect(formatBroadcastAmount('Yield', 'USDC')).toBe('Yield')
  })
})

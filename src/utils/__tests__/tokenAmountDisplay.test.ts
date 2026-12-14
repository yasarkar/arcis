import { describe, expect, it } from 'vitest'
import { formatTokenAmountDisplay } from '../tokenAmountDisplay'

describe('formatTokenAmountDisplay', () => {
  it('truncates a small amount at the display limit and keeps the exact string', () => {
    const exact = '0.004373739396023445'
    const expected = { text: '0.00437373', exact }
    expect(formatTokenAmountDisplay(exact, { decimals: 18, unitPriceUsd: 2500 })).toEqual(expected)
    expect(formatTokenAmountDisplay(exact, { decimals: 18 })).toEqual(expected)
  })

  it('adapts to price and size without using a token symbol', () => {
    expect(formatTokenAmountDisplay('1.234567', { decimals: 6, unitPriceUsd: 1 }).text).toBe('1.23')
    expect(formatTokenAmountDisplay('0.234567', { decimals: 6, unitPriceUsd: 1 }).text).toBe('0.2345')
    expect(formatTokenAmountDisplay('0.234567', { decimals: 6, unitPriceUsd: 30 }).text).toBe('0.234567')
  })

  it('accepts decimal strings as typed in the editable amount field', () => {
    expect(formatTokenAmountDisplay('.004373739396023445', { decimals: 18 }))
      .toEqual({ text: '0.00437373', exact: '.004373739396023445' })
    expect(formatTokenAmountDisplay('1.', { decimals: 18 })).toEqual({ text: '1', exact: '1.' })
  })

  it('respects the on-chain precision even for expensive assets', () => {
    expect(formatTokenAmountDisplay('0.9876', { decimals: 3, unitPriceUsd: 90000 }).text).toBe('0.987')
    expect(formatTokenAmountDisplay('25', { decimals: 0, unitPriceUsd: 90000 }).text).toBe('25')
  })

  it('shows small positive amounts below the smallest visible unit', () => {
    const exact = '0.000000000000000001'
    expect(formatTokenAmountDisplay(exact, { decimals: 18, unitPriceUsd: 2500 }))
      .toEqual({ text: '<0.00000001', exact })
    expect(formatTokenAmountDisplay('0.00000000', { decimals: 18 }).text).toBe('0')
  })

  it('groups very large amounts and falls back to the amount when the price is invalid', () => {
    const exact = '9007199254740993.125678'
    expect(formatTokenAmountDisplay(exact, { decimals: 18, unitPriceUsd: Infinity, useGrouping: true }))
      .toEqual({ text: '9,007,199,254,740,993.1256', exact })
    expect(formatTokenAmountDisplay('', { decimals: 18 }).text).toBe('')
  })
})

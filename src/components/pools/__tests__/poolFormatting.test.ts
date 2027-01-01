import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AssetInputPanel } from '../../fintech/AssetInputPanel'
import {
  formatAssetAmount,
  formatCollateralFactorRange,
  formatCompactAmount,
  formatCompactUsd,
  formatCompactUsdBadge,
  formatHealthFactor,
  formatPositionAmount,
  formatProtocolLabel,
  formatRatePct,
  formatSignedUsdBadge,
  formatTokenAmount,
  formatTrimmedPct,
  formatUsdValue,
} from '../mainnet/poolFormatting'

describe('poolFormatting shared contract', () => {
  it('formats protocol labels consistently across filters, tables, and notifications', () => {
    expect(formatProtocolLabel('AAVE')).toBe('Aave V4')
    expect(formatProtocolLabel('aave')).toBe('Aave V4')
    expect(formatProtocolLabel('MORPHO')).toBe('Morpho')
    expect(formatProtocolLabel('VEDA')).toBe('Veda')
    expect(formatProtocolLabel('')).toBe('—')
  })

  it('formats token amounts consistently without rounding tiny balances to zero or hiding cirBTC precision', () => {
    expect(formatTokenAmount(null)).toBe('—')
    expect(formatTokenAmount(Number.NaN)).toBe('—')
    expect(formatCompactAmount(0)).toBe('0')
    expect(formatPositionAmount(0)).toBe('0.00')
    expect(formatPositionAmount(1e-8)).toBe('<0.000001')
    expect(formatPositionAmount(-1e-8)).toBe('-<0.000001')
    expect(formatCompactAmount(0.00005)).toBe('0.00005')
    expect(formatPositionAmount(0.000412)).toBe('0.000412')
    expect(formatPositionAmount(0.05)).toBe('0.05')
    expect(formatPositionAmount(0.99)).toBe('0.99')
    expect(formatCompactAmount(0.5)).toBe('0.5')
    expect(formatCompactAmount(500)).toBe('500.00')
    expect(formatPositionAmount(1)).toBe('1.00')
    expect(formatCompactAmount(12_340)).toBe('12.34K')
    expect(formatCompactAmount(105_150_000)).toBe('105.15M')
    expect(formatCompactAmount(2_500_000_000)).toBe('2.50B')
  })

  it('omits token symbols when amount is unknown or symbol is placeholder dash', () => {
    expect(formatAssetAmount(null, 'USDC')).toBe('—')
    expect(formatAssetAmount(Number.NaN, 'USDC')).toBe('—')
    expect(formatAssetAmount(0, 'USDC')).toBe('0 USDC')
    expect(formatAssetAmount(0, 'USDC', { mode: 'position' })).toBe('0.00 USDC')
    expect(formatAssetAmount(5, '—')).toBe('5.00')
    expect(formatAssetAmount(null, '—', { mode: 'position' })).toBe('—')
  })

  it('formats USD uniformly across Hero, tables, positions, and tooltips', () => {
    expect(formatUsdValue(null)).toBeNull()
    expect(formatUsdValue(Number.NaN)).toBeNull()
    expect(formatCompactUsd(null)).toBe('—')
    expect(formatUsdValue(0)).toBe('$0.00')
    expect(formatCompactUsd(0)).toBe('$0.00')
    expect(formatCompactUsdBadge(0)).toBeNull()
    expect(formatCompactUsdBadge(0, { hideZero: false })).toBe('$0.00')
    expect(formatUsdValue(0.002)).toBe('<$0.01')
    expect(formatCompactUsd(0.002)).toBe('<$0.01')
    expect(formatSignedUsdBadge(-0.002)).toBe('-<$0.01')
    expect(formatSignedUsdBadge(-12.5)).toBe('-$12.50')
    expect(formatCompactUsd(12_340)).toBe('$12.34K')
    expect(formatCompactUsd(169_740_000)).toBe('$169.74M')
    expect(formatCompactUsd(1_250_000_000)).toBe('$1.25B')
  })

  it('standardizes health factors to 2 decimals with >99 cap and rate vs fee percentages', () => {
    expect(formatHealthFactor(null)).toBe('—')
    expect(formatHealthFactor(Number.NaN)).toBe('—')
    expect(formatHealthFactor(2.629)).toBe('2.63')
    expect(formatHealthFactor(2.45)).toBe('2.45')
    expect(formatHealthFactor(142.5)).toBe('>99')

    expect(formatRatePct(0.86)).toBe('86.00%')
    expect(formatRatePct(0.785)).toBe('78.50%')
    expect(formatRatePct(0.33)).toBe('33.00%')
    expect(formatRatePct(null)).toBe('—')
    expect(formatCollateralFactorRange([{ collateralFactor: 0.78 }, { collateralFactor: 0.83 }])).toBe('78.00% – 83.00%')
    expect(formatCollateralFactorRange([{ collateralFactor: 0.785 }])).toBe('78.50%')
    expect(formatCollateralFactorRange([{ collateralFactor: 0 }])).toBe('—')

    expect(formatTrimmedPct(0)).toBe('0%')
    expect(formatTrimmedPct(0.1)).toBe('10%')
    expect(formatTrimmedPct(0.085)).toBe('8.5%')
    expect(formatTrimmedPct(null)).toBe('—')
  })

  it('does not append token symbol when AssetInputPanel balance is dash placeholder', () => {
    const html = renderToStaticMarkup(
      React.createElement(AssetInputPanel, {
        label: 'Deposit USDC',
        amount: '',
        tokenSymbol: 'USDC',
        balance: '—',
      })
    )
    expect(html).not.toContain('— USDC')
    expect(html).toContain('>—</button>')
  })
})

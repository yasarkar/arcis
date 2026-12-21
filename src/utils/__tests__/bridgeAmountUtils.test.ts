import { describe, expect, it } from 'vitest'
import {
  bridgeAmountForPercentage,
  formatEtaRangeSeconds,
  getBridgeEtaBaseline,
  getDirectCctpTimeEstimate,
  isGatewayBalanceInsufficient,
  maxBridgeAmount,
  maxUsdcAfterFee,
  parseUsdcUnits,
  sumBridgeDeductedFees,
  sumBridgeNativeRelayerFees,
  sumBridgeSourceGasFee,
} from '../bridgeAmountUtils'

describe('maxBridgeAmount — MAX must never exceed what execution can debit', () => {
  it('reserves the Direct CCTP platform fee on top of the amount', () => {
    // 100.00 balance, 0.50 platform fee → 99.50 debited exactly.
    expect(maxBridgeAmount('100.00', { platformFeeUsdc: 0.5, gatewayMaxFeeUsdc: 0 })).toBe('99.5')
    // requiredDebit = 99.5 + 0.5 = 100 → fits the balance exactly.
    expect(99.5 + 0.5).toBeLessThanOrEqual(100)
  })

  it('reserves live Gateway maxFee headroom without any hardcoded 1.0 USDC floor', () => {
    // Sub-dollar Arbitrum balance (0.09 USDC) with live ~0.013001 USDC buffered quote
    expect(maxUsdcAfterFee('0.09', 13_001n)).toBe('0.076999')
    expect(isGatewayBalanceInsufficient('0.078', '0.09', 11_001n)).toBe(false)
    expect(isGatewayBalanceInsufficient('0.08', '0.09', 11_001n)).toBe(true)
    expect(parseUsdcUnits('0.09')).toBe(90_000n)
    expect(maxBridgeAmount('100', { platformFeeUsdc: 0, gatewayMaxFeeUsdc: 0.015 })).toBe('99.985')
  })

  it('reserves both when both apply', () => {
    expect(
      maxBridgeAmount('50', { platformFeeUsdc: 0.5, gatewayMaxFeeUsdc: 1 })
    ).toBe('48.5')
  })

  it('never returns a negative amount', () => {
    expect(maxBridgeAmount('0.4', { platformFeeUsdc: 0.5, gatewayMaxFeeUsdc: 0 })).toBe('0')
    expect(maxBridgeAmount('0', { platformFeeUsdc: 0, gatewayMaxFeeUsdc: 1 })).toBe('0')
    expect(maxBridgeAmount('garbage', { platformFeeUsdc: 0.5, gatewayMaxFeeUsdc: 1 })).toBe('0')
  })

  it('caps precision at 6 USDC decimals without rounding up', () => {
    expect(maxBridgeAmount('10.0000009', { platformFeeUsdc: 0, gatewayMaxFeeUsdc: 0 })).toBe(
      '10'
    )
    expect(
      maxBridgeAmount('1.2345678', { platformFeeUsdc: 0.1111111, gatewayMaxFeeUsdc: 0 })
    ).toBe('1.123456')
  })
})

describe('bridgeAmountForPercentage — chips are clamped to the same budget as MAX', () => {
  const reserves = { platformFeeUsdc: 0.5, gatewayMaxFeeUsdc: 0 }

  it('computes plain percentages while under the available budget', () => {
    expect(bridgeAmountForPercentage('100', 25, reserves)).toBe('25')
    expect(bridgeAmountForPercentage('100', 50, reserves)).toBe('50')
    expect(bridgeAmountForPercentage('100', 75, reserves)).toBe('75')
  })

  it('clamps 100% (MAX) to the available budget', () => {
    expect(bridgeAmountForPercentage('100', 100, reserves)).toBe('99.5')
    expect(bridgeAmountForPercentage('100', 100, reserves)).toBe(
      maxBridgeAmount('100', reserves)
    )
  })

  it('clamps oversized percentages too', () => {
    expect(bridgeAmountForPercentage('100', 150, reserves)).toBe('99.5')
  })

  it('never exceeds the budget even for mid-range percentages', () => {
    for (const pct of [25, 50, 75, 100]) {
      const value = parseFloat(bridgeAmountForPercentage('1', pct, reserves))
      expect(value + 0.5).toBeLessThanOrEqual(1)
    }
  })

  it('returns 0 for empty or non-positive balances', () => {
    expect(bridgeAmountForPercentage('0', 100, reserves)).toBe('0')
    expect(bridgeAmountForPercentage('', 100, reserves)).toBe('0')
    expect(bridgeAmountForPercentage('abc', 50, reserves)).toBe('0')
  })

  it('treats invalid percentages as 0', () => {
    expect(bridgeAmountForPercentage('100', Number.NaN, reserves)).toBe('0')
  })
})

describe('sumBridgeDeductedFees — Net Received must exclude the on-top platform fee', () => {
  it('sums only the provider and forwarder fees deducted from the amount', () => {
    expect(
      sumBridgeDeductedFees([
        { type: 'provider', amount: '0.01' },
        { type: 'forwarder', amount: '0.05' },
      ])
    ).toBeCloseTo(0.06, 10)
  })

  it('never counts the App Kit kit (platform) fee, which Circle charges on top', () => {
    expect(
      sumBridgeDeductedFees([
        { type: 'provider', amount: '0.01' },
        { type: 'forwarder', amount: '0.05' },
        { type: 'kit', amount: '0.50' },
      ])
    ).toBeCloseTo(0.06, 10)
  })

  it('excludes native-gas CCTP-X relayer fees from deducted fees and extracts them via sumBridgeNativeRelayerFees', () => {
    const cctpxFees = [
      { type: 'provider', token: 'ETH', amount: '0.0012' },
      { type: 'kit', token: 'ETH', amount: '0.0005' },
    ]
    expect(sumBridgeDeductedFees(cctpxFees, 'WETH')).toBe(0)
    expect(sumBridgeDeductedFees(cctpxFees, 'cirBTC')).toBe(0)
    expect(sumBridgeNativeRelayerFees(cctpxFees, 'ETH')).toBeCloseTo(0.0012, 10)
    expect(sumBridgeNativeRelayerFees(cctpxFees, 'USDC')).toBe(0)

    const arcCctpxFees = [{ type: 'provider', token: 'USDC', amount: '0.18' }]
    expect(sumBridgeDeductedFees(arcCctpxFees, 'cirBTC')).toBe(0)
    expect(sumBridgeNativeRelayerFees(arcCctpxFees, 'USDC')).toBeCloseTo(0.18, 10)
  })

  it('ignores null, missing and unparsable amounts without throwing', () => {
    expect(sumBridgeDeductedFees([{ type: 'provider', amount: null }, { type: 'forwarder' }])).toBe(0)
    expect(sumBridgeDeductedFees([{ type: 'provider', amount: 'oops' }])).toBe(0)
    expect(sumBridgeDeductedFees(undefined)).toBe(0)
    expect(sumBridgeDeductedFees(null)).toBe(0)
    expect(sumBridgeDeductedFees([])).toBe(0)
  })
})

describe('P1-7 Arc native gas reserve & Gateway balance floor', () => {
  it('reserves Arc native USDC gas when clicking MAX or 100% on Arc Direct CCTP', () => {
    const arcReserves = { platformFeeUsdc: 0, gatewayMaxFeeUsdc: 0, nativeGasReserveUsdc: 0.01 }
    expect(maxBridgeAmount('10', arcReserves)).toBe('9.99')
    expect(bridgeAmountForPercentage('10', 100, arcReserves)).toBe('9.99')
    expect(maxBridgeAmount('0.005', arcReserves)).toBe('0')
  })

  it('uses live quoteGatewayBridgeFee, live Direct CCTP native gas reserve (no 0.01/0.002 floors), and floors Gateway balances down', async () => {
    const { readFileSync } = await import('node:fs')
    const modalSrc = readFileSync(new URL('../../components/BridgeModal.tsx', import.meta.url), 'utf8')
    const hookSrc = readFileSync(new URL('../../hooks/useGatewayBalance.ts', import.meta.url), 'utf8')

    expect(modalSrc).toContain('quoteGatewayBridgeFee(')
    expect(modalSrc).toContain('isGatewayBalanceInsufficient(amount, activeBalance, liveGatewayQuote.minRequiredFeeUnits)')
    expect(modalSrc).toContain('needsDirectNativeGasReserve')
    expect(modalSrc).not.toContain('rawBal - 0.002')
    expect(hookSrc).toContain("floorToPlaces(parseFloat(item.balance || '0'), 2).toFixed(2)")
    expect(hookSrc).toContain('floorToPlaces(effectiveTotal, 2).toFixed(2)')
  })
})

describe('P2-3 live source gas sum & Standard CCTP ETA', () => {
  it('sums only source-chain gasFees entries from App Kit wei estimates', () => {
    const total = sumBridgeSourceGasFee(
      [
        { blockchain: 'Ethereum', token: 'ETH', fees: { fee: '2000000000000000' } }, // 0.002 ETH approve
        { blockchain: 'Ethereum', token: 'ETH', fees: { fee: '4500000000000000' } }, // 0.0045 ETH burn
        { blockchain: 'Base', token: 'ETH', fees: { fee: '9990000000000000' } },     // destination (ignored)
      ],
      'Ethereum',
      18
    )
    expect(total).toBeCloseTo(0.0065, 8)
    expect(sumBridgeSourceGasFee([], 'Ethereum', 18)).toBeNull()
  })

  it('reports realistic Standard & Fast CCTP finality windows by source chain (Layer 1)', () => {
    expect(getDirectCctpTimeEstimate('standard', 'Arc')).toBe('~10-20 sec')
    expect(getDirectCctpTimeEstimate('standard', 'Avalanche')).toBe('~15-30 sec')
    expect(getDirectCctpTimeEstimate('standard', 'Polygon')).toBe('~15-30 sec')
    expect(getDirectCctpTimeEstimate('standard', 'HyperEVM')).toBe('~15-25 sec')
    expect(getDirectCctpTimeEstimate('standard', 'Ethereum')).toBe('~15-20 min')
    expect(getDirectCctpTimeEstimate('standard', 'Base')).toBe('~15-20 min')
    expect(getDirectCctpTimeEstimate('standard', 'Ink')).toBe('~30 min')
    expect(getDirectCctpTimeEstimate('standard', 'Linea')).toBe('~6-32 hours')
    expect(getDirectCctpTimeEstimate('fast', 'Ethereum')).toBe('~25-40 sec')
    expect(getDirectCctpTimeEstimate('fast', 'Base')).toBe('~15-25 sec')
    expect(getDirectCctpTimeEstimate('fast', 'Arc')).toBe('~10-25 sec')
    expect(getBridgeEtaBaseline({ mode: 'gateway', speed: 'FAST', sourceChain: 'Base' }).label).toBe(
      '~2-5 sec (Instant)'
    )
    expect(formatEtaRangeSeconds(18, 26)).toBe('~18-26 sec')
    expect(formatEtaRangeSeconds(20, 22)).toBe('~20 sec')
    expect(formatEtaRangeSeconds(900, 1140)).toBe('~15-19 min')
  })
})

describe('P2-4 multi-decimal precision & wrapEth receipt verification', () => {
  it('preserves 8-decimal cirBTC balances without truncating to 6 decimals or scientific notation', () => {
    const zero = { platformFeeUsdc: 0, gatewayMaxFeeUsdc: 0 }
    expect(maxBridgeAmount('0.00000090', zero, 8)).toBe('0.0000009')
    expect(bridgeAmountForPercentage('0.00000100', 50, zero, 8)).toBe('0.0000005')
    // 6-decimal default remains unchanged for USDC.
    expect(maxBridgeAmount('0.00000090', zero)).toBe('0')
  })
})

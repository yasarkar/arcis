import { parseEther, parseUnits } from 'viem'
import { describe, expect, it } from 'vitest'
import {
  GAS_RESERVE_POLICIES,
  applyReserveMargin,
  assertSufficientForBarrier,
  computeGasReserveBarrier,
  evaluateBalanceAgainstBarrier,
  floorUnits,
  formatBarrierUnits,
  formatGasReserveNotice,
  parseFlooredUnits,
  rescaleUnitsCeil,
} from '../gasReserve'

describe('gasReserve centralized barrier', () => {
  it('exposes expected per-flow margin policy defaults', () => {
    expect(GAS_RESERVE_POLICIES.send.marginBps).toBe(0)
    expect(GAS_RESERVE_POLICIES.swap.marginBps).toBe(0)
    expect(GAS_RESERVE_POLICIES.bridgeDirect.marginBps).toBe(5000)
    expect(GAS_RESERVE_POLICIES.earnDeposit.marginBps).toBe(5000)
    expect(GAS_RESERVE_POLICIES.borrowAction.marginBps).toBe(5000)
    expect(GAS_RESERVE_POLICIES.poolAction.marginBps).toBe(5000)
    expect(GAS_RESERVE_POLICIES.gatewayDeposit.marginBps).toBe(5000)
  })

  it('rounds reserves up and balances down across precision boundaries', () => {
    // 1 wei above 1 micro-USDC on 18-dec Arc native gas must reserve 2 micro-USDC.
    expect(rescaleUnitsCeil(1_000_000_000_001n, 18, 6)).toBe(2n)
    expect(rescaleUnitsCeil(1_000_000_000_000n, 18, 6)).toBe(1n)
    expect(floorUnits(1_999_999_999_999n, 18, 6)).toBe(1n)
    expect(parseFlooredUnits('1.23456789', 6)).toBe(1_234_567n)
    expect(parseFlooredUnits('', 6)).toBe(0n)
  })

  it('applies basis-point safety margins with ceiling division', () => {
    expect(applyReserveMargin(1000n, 0)).toBe(1000n)
    expect(applyReserveMargin(1000n, 5000)).toBe(1500n)
    expect(applyReserveMargin(1001n, 5000)).toBe(1502n)
    expect(applyReserveMargin(0n, 5000)).toBe(0n)
  })

  it('computes Arc 18-dec native gas barrier for 6-dec USDC deposits/sends', () => {
    const barrier = computeGasReserveBarrier({
      balanceUnits: 1_000_000n, // 1.000000 USDC
      decimals: 6,
      paysGasFromAsset: true,
      nativeBalanceUnits: parseEther('1'),
      nativeDecimals: 18,
      gasReserveUnits: 1_000_000_000_000n, // 0.000001 USDC
      marginBps: GAS_RESERVE_POLICIES.bridgeDirect.marginBps, // 1.5x => 0.0000015 -> ceil 2 micro-USDC
    })
    expect(barrier.effectiveReserveUnits).toBe(1_500_000_000_000n)
    expect(barrier.maxSpendableUnits).toBe(999_998n)
    expect(barrier.isShortNativeGas).toBe(false)
  })

  it('includes extraNativeReserveUnits (e.g. relayer fee) on top of margined gas', () => {
    const barrier = computeGasReserveBarrier({
      balanceUnits: parseEther('1'),
      decimals: 18,
      paysGasFromAsset: true,
      nativeBalanceUnits: parseEther('1'),
      nativeDecimals: 18,
      gasReserveUnits: parseUnits('0.01', 18),
      marginBps: 5000,
      extraNativeReserveUnits: parseUnits('0.005', 18),
    })
    expect(barrier.effectiveReserveUnits).toBe(parseUnits('0.02', 18))
    expect(barrier.maxSpendableUnits).toBe(parseUnits('0.98', 18))
  })

  it('flags isShortOnlyByGasBuffer when amount fits balance but not gas reserve', () => {
    const res = evaluateBalanceAgainstBarrier({
      connected: true,
      amount: '10',
      balanceUnits: parseEther('10'),
      decimals: 18,
      paysGasFromAsset: true,
      nativeBalanceUnits: parseEther('10'),
      nativeDecimals: 18,
      gasReserveUnits: parseUnits('0.05', 18),
    })
    expect(res.isInsufficient).toBe(true)
    expect(res.isShortOnlyByGasBuffer).toBe(true)
    expect(res.shouldShowReserveNotice).toBe(true)
    expect(formatBarrierUnits(res.maxSpendableUnits, 18, 6)).toBe('9.95')
    expect(
      formatGasReserveNotice({
        reserveUnits: res.effectiveReserveUnits,
        nativeDecimals: 18,
        nativeSymbol: 'USDC',
        chainLabel: 'Arc',
      })
    ).toBe('0.05 USDC reserved automatically for gas on Arc.')
  })

  it('hides reserve notice when partial amount is entered or asset does not pay gas', () => {
    const partial = evaluateBalanceAgainstBarrier({
      connected: true,
      amount: '5',
      balanceUnits: parseEther('10'),
      decimals: 18,
      paysGasFromAsset: true,
      nativeBalanceUnits: parseEther('10'),
      nativeDecimals: 18,
      gasReserveUnits: parseUnits('0.05', 18),
    })
    expect(partial.shouldShowReserveNotice).toBe(false)

    const nonNative = evaluateBalanceAgainstBarrier({
      connected: true,
      amount: '10',
      balanceUnits: parseEther('10'),
      decimals: 18,
      paysGasFromAsset: false,
      nativeBalanceUnits: parseEther('1'),
      nativeDecimals: 18,
      gasReserveUnits: parseUnits('0.05', 18),
    })
    expect(nonNative.shouldShowReserveNotice).toBe(false)
    expect(formatGasReserveNotice({ reserveUnits: 0n, nativeDecimals: 18, nativeSymbol: 'USDC' })).toBeNull()
  })

  it('throws on assertSufficientForBarrier when native balance cannot cover amount + reserve', () => {
    expect(() =>
      assertSufficientForBarrier({
        nativeBalanceUnits: 1_000_000n,
        nativeDecimals: 6,
        nativeSymbol: 'USDC',
        amountUnits: 990_000n,
        decimals: 6,
        paysGasFromAsset: true,
        effectiveReserveUnits: 20_000n,
      })
    ).toThrow('Not enough USDC for the updated network fee')
  })
})

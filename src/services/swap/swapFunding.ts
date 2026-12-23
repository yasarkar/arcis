import { formatUnits, parseUnits } from 'viem'
import type { SpeedTier } from '../../config/feeTiers.js'
import {
  GAS_RESERVE_POLICIES,
  applyReserveMargin,
  assertSufficientForBarrier,
  computeGasReserveBarrier,
  evaluateBalanceAgainstBarrier,
  floorUnits,
  parseFlooredUnits,
  rescaleUnitsCeil,
} from '../gasReserve.js'

export const SWAP_GAS_UNAVAILABLE = 'Network fee estimate unavailable. Try again or enter an amount manually.'

export interface SwapFundingBreakdown {
  speedTier: SpeedTier
  source: 'onchain' | 'quoted_fallback'
  swapExecutionGas: bigint
  l1DataFee: bigint
  operatorFee: bigint
  approvalGas: bigint
  attachedNativeFee: bigint
}

export interface SwapFunding {
  nativeBalance: bigint
  nativeDecimals: number
  nativeSymbol: string
  reserve: bigint
  breakdown?: SwapFundingBreakdown
}

/** Round the native reserve up when the asset used to display it has fewer decimals. */
export const rescaleSwapUnits = rescaleUnitsCeil

/** Floor a higher-precision native balance (e.g. Arc 18-dec USDC) down to token base units. */
export const floorSwapUnits = floorUnits

export function evaluateSwapBalance(params: {
  connected: boolean
  amountIn: string
  tokenBalance: string
  decimals: number
  paysGas: boolean
  funding?: SwapFunding
  overrideBalance?: string
}): {
  maxSpendableUnits: bigint
  isInsufficient: boolean
  isShortOnlyByGasBuffer: boolean
  shouldShowReserveNotice: boolean
  effectiveReserveUnits: bigint
} {
  const { connected, amountIn, tokenBalance, decimals, paysGas, funding, overrideBalance } = params
  const balanceUnits = overrideBalance !== undefined
    ? parseFlooredUnits(overrideBalance, decimals)
    : paysGas && funding
      ? floorUnits(funding.nativeBalance, funding.nativeDecimals, decimals)
      : parseFlooredUnits(tokenBalance, decimals)

  if (!funding) {
    const res = evaluateBalanceAgainstBarrier({
      connected,
      amount: amountIn,
      balanceUnits,
      decimals,
      paysGasFromAsset: false,
      nativeBalanceUnits: 0n,
      nativeDecimals: decimals,
      gasReserveUnits: 0n,
      marginBps: GAS_RESERVE_POLICIES.swap.marginBps,
    })
    return {
      maxSpendableUnits: res.maxSpendableUnits,
      isInsufficient: res.isInsufficient,
      isShortOnlyByGasBuffer: false,
      shouldShowReserveNotice: false,
      effectiveReserveUnits: 0n,
    }
  }

  const res = evaluateBalanceAgainstBarrier({
    connected,
    amount: amountIn,
    balanceUnits,
    decimals,
    paysGasFromAsset: paysGas,
    nativeBalanceUnits: funding.nativeBalance,
    nativeDecimals: funding.nativeDecimals,
    gasReserveUnits: funding.reserve,
    marginBps: GAS_RESERVE_POLICIES.swap.marginBps,
  })
  return {
    maxSpendableUnits: res.maxSpendableUnits,
    isInsufficient: res.isInsufficient,
    isShortOnlyByGasBuffer: res.isShortOnlyByGasBuffer,
    shouldShowReserveNotice: res.shouldShowReserveNotice,
    effectiveReserveUnits: res.effectiveReserveUnits,
  }
}

export function swapSpendableUnits(balance: bigint, decimals: number, paysGas: boolean, funding: SwapFunding): bigint {
  return computeGasReserveBarrier({
    balanceUnits: balance,
    decimals,
    paysGasFromAsset: paysGas,
    nativeBalanceUnits: funding.nativeBalance,
    nativeDecimals: funding.nativeDecimals,
    gasReserveUnits: funding.reserve,
    marginBps: GAS_RESERVE_POLICIES.swap.marginBps,
  }).maxSpendableUnits
}

export function assertSwapFunding(funding: SwapFunding, amount: bigint, decimals: number, paysGas: boolean) {
  assertSufficientForBarrier({
    nativeBalanceUnits: funding.nativeBalance,
    nativeDecimals: funding.nativeDecimals,
    nativeSymbol: funding.nativeSymbol,
    amountUnits: amount,
    decimals,
    paysGasFromAsset: paysGas,
    effectiveReserveUnits: applyReserveMargin(funding.reserve, GAS_RESERVE_POLICIES.swap.marginBps),
  })
}

/** Recheck the exact candidate amount because changing the input can change its route and fees. */
export async function resolveSwapMaxAmount(params: {
  balance: string
  decimals: number
  places: number
  percentage: number
  paysGas: boolean
  reserveMarginPercent?: bigint
  currentAmount?: string
  estimate: (amount: string) => Promise<SwapFunding>
}) {
  const { decimals, places, percentage, paysGas, reserveMarginPercent = 0n, estimate } = params
  const balance = parseUnits(params.balance, decimals)
  const step = 10n ** BigInt(decimals - places)
  const atPrecision = (amount: bigint) => amount / step * step
  const previous = params.currentAmount ? parseUnits(params.currentAmount, decimals) : 0n
  const probe = previous > 0n && previous <= balance ? previous : atPrecision(balance / 2n)
  let candidate = probe > 0n ? probe : atPrecision(balance)
  if (candidate <= 0n) throw new Error('No spendable balance.')

  let target: bigint | undefined
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const funding = await estimate(formatUnits(candidate, decimals))
    const marginBps = GAS_RESERVE_POLICIES.swap.marginBps + Number(reserveMarginPercent) * 100
    const cap = swapSpendableUnits(balance, decimals, paysGas, {
      ...funding,
      reserve: applyReserveMargin(funding.reserve, marginBps),
    })
    const next = atPrecision(cap * BigInt(percentage) / 100n)
    if (next <= 0n) throw new Error(`Not enough ${funding.nativeSymbol} for network gas.`)
    if (candidate === next || (target !== undefined && candidate <= next)) {
      return { amount: formatUnits(candidate, decimals), funding }
    }
    target = next
    candidate = next
  }
  throw new Error('The route fee is changing. Try Max again.')
}

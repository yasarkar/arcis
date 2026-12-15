import { formatUnits, parseUnits } from 'viem'
import type { SpeedTier } from '../../config/feeTiers.js'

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
export function rescaleSwapUnits(units: bigint, from: number, to: number): bigint {
  if (from <= to) return units * 10n ** BigInt(to - from)
  const factor = 10n ** BigInt(from - to)
  return (units + factor - 1n) / factor
}

/** Floor a higher-precision native balance (e.g. Arc 18-dec USDC) down to token base units. */
export function floorSwapUnits(units: bigint, from: number, to: number): bigint {
  if (units <= 0n) return 0n
  if (from <= to) return units * 10n ** BigInt(to - from)
  return units / 10n ** BigInt(from - to)
}

function parseFlooredDecimalUnits(raw: string, decimals: number): bigint {
  const clean = raw.trim()
  if (!/^\d+(?:\.\d+)?$/.test(clean)) return 0n
  const dot = clean.indexOf('.')
  const truncated = dot === -1 ? clean : clean.slice(0, dot + 1 + decimals)
  return parseUnits(truncated.endsWith('.') ? truncated.slice(0, -1) : truncated, decimals)
}

export function evaluateSwapBalance(params: {
  connected: boolean
  amountIn: string
  tokenBalance: string
  decimals: number
  paysGas: boolean
  funding?: SwapFunding
  overrideBalance?: string
}): { maxSpendableUnits: bigint; isInsufficient: boolean; isShortOnlyByGasBuffer: boolean } {
  const { connected, amountIn, tokenBalance, decimals, paysGas, funding, overrideBalance } = params
  const balanceUnits = overrideBalance !== undefined
    ? parseFlooredDecimalUnits(overrideBalance, decimals)
    : paysGas && funding
      ? floorSwapUnits(funding.nativeBalance, funding.nativeDecimals, decimals)
      : parseFlooredDecimalUnits(tokenBalance, decimals)
  const maxSpendableUnits = funding
    ? swapSpendableUnits(balanceUnits, decimals, paysGas, funding)
    : balanceUnits

  const clean = amountIn.trim()
  if (!connected || !/^\d+(?:\.\d+)?$/.test(clean)) {
    return { maxSpendableUnits, isInsufficient: false, isShortOnlyByGasBuffer: false }
  }
  const fracLen = clean.includes('.') ? clean.length - clean.indexOf('.') - 1 : 0
  const compareDecimals = Math.max(decimals, fracLen)
  const scale = 10n ** BigInt(compareDecimals - decimals)
  const amountUnits = parseUnits(clean, compareDecimals)
  if (amountUnits <= 0n) {
    return { maxSpendableUnits, isInsufficient: false, isShortOnlyByGasBuffer: false }
  }
  const isInsufficient = amountUnits > maxSpendableUnits * scale
  const isShortOnlyByGasBuffer = Boolean(funding) && isInsufficient && amountUnits <= balanceUnits * scale
  return { maxSpendableUnits, isInsufficient, isShortOnlyByGasBuffer }
}

export function swapSpendableUnits(balance: bigint, decimals: number, paysGas: boolean, funding: SwapFunding): bigint {
  const availableGas = funding.nativeBalance - funding.reserve
  if (availableGas < 0n) return 0n
  if (!paysGas) return balance
  const nativeSpendable = availableGas / 10n ** BigInt(Math.max(0, funding.nativeDecimals - decimals))
    * 10n ** BigInt(Math.max(0, decimals - funding.nativeDecimals))
  const reserve = rescaleSwapUnits(funding.reserve, funding.nativeDecimals, decimals)
  const tokenSpendable = balance > reserve ? balance - reserve : 0n
  return nativeSpendable < tokenSpendable ? nativeSpendable : tokenSpendable
}

export function assertSwapFunding(funding: SwapFunding, amount: bigint, decimals: number, paysGas: boolean) {
  const required = funding.reserve + (paysGas ? rescaleSwapUnits(amount, decimals, funding.nativeDecimals) : 0n)
  if (required > funding.nativeBalance) {
    throw new Error(`Not enough ${funding.nativeSymbol} for the updated network fee. Review the amount or select Max again.`)
  }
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
    const margin = (funding.reserve * reserveMarginPercent + 99n) / 100n
    const cap = swapSpendableUnits(balance, decimals, paysGas, { ...funding, reserve: funding.reserve + margin })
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

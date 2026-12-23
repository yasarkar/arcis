// src/services/gasReserve.ts
//
// Centralized dynamic gas-reserve barrier math and native gas estimator.
// Adjust per-flow safety margins in GAS_RESERVE_POLICIES below.

import { formatUnits, parseUnits } from 'viem'
import { getNetwork } from '../config/networks/networkRegistry.js'
import type { SpeedTier } from '../config/feeTiers.js'
import { CHAIN_NATIVE_MAP } from '../utils/tokenUtils.js'
import { getDynamicArcGasOptions } from './arcGasService.js'
import { getResilientPublicClient } from './rpc/index.js'

/**
 * Per-flow gas reserve safety margins (basis points added on top of estimated gas).
 * 0 = 1.0x (exact estimate), 2500 = 1.25x, 5000 = 1.5x.
 */
export const GAS_RESERVE_POLICIES = {
  send: { marginBps: 0 },
  swap: { marginBps: 0 },
  bridgeDirect: { marginBps: 5000 },
  earnDeposit: { marginBps: 5000 },
  borrowAction: { marginBps: 5000 },
  poolAction: { marginBps: 5000 },
  gatewayDeposit: { marginBps: 5000 },
} as const satisfies Record<string, { marginBps: number }>

export type GasReserveFlow = keyof typeof GAS_RESERVE_POLICIES

export interface GasReserveBarrierInput {
  balanceUnits: bigint
  decimals: number
  paysGasFromAsset: boolean
  nativeBalanceUnits: bigint
  nativeDecimals: number
  /** Estimated native gas fee in native base units (e.g. wei). */
  gasReserveUnits: bigint
  /** Extra safety margin in bps (defaults to 0). */
  marginBps?: number
  /** Additional native-denominated reserve (e.g. CCTP-X relayer fee). */
  extraNativeReserveUnits?: bigint
}

export interface GasReserveBarrierResult {
  effectiveReserveUnits: bigint
  maxSpendableUnits: bigint
  isShortNativeGas: boolean
}

export interface BalanceBarrierEvaluation extends GasReserveBarrierResult {
  isInsufficient: boolean
  isShortOnlyByGasBuffer: boolean
  /** True when the user uses MAX / full spendable balance while the asset pays gas. */
  shouldShowReserveNotice: boolean
}

/** Round up when converting a reserve to fewer decimals so gas is never under-reserved. */
export function rescaleUnitsCeil(units: bigint, from: number, to: number): bigint {
  if (units <= 0n) return 0n
  if (from <= to) return units * 10n ** BigInt(to - from)
  const factor = 10n ** BigInt(from - to)
  return (units + factor - 1n) / factor
}

/** Floor down when converting a balance to fewer decimals so spendable never rounds up. */
export function floorUnits(units: bigint, from: number, to: number): bigint {
  if (units <= 0n) return 0n
  if (from <= to) return units * 10n ** BigInt(to - from)
  return units / 10n ** BigInt(from - to)
}

/** Parse a plain decimal string into base units, truncating past `decimals`. */
export function parseFlooredUnits(raw: string, decimals: number): bigint {
  const clean = raw.trim()
  if (!/^\d+(?:\.\d+)?$/.test(clean)) return 0n
  const dot = clean.indexOf('.')
  const truncated = dot === -1 ? clean : clean.slice(0, dot + 1 + decimals)
  return parseUnits(truncated.endsWith('.') ? truncated.slice(0, -1) : truncated, decimals)
}

/** Apply an integer basis-point safety margin using ceiling division. */
export function applyReserveMargin(reserveUnits: bigint, marginBps: number = 0): bigint {
  if (reserveUnits <= 0n) return 0n
  const bps = Math.max(0, Math.trunc(marginBps))
  if (bps === 0) return reserveUnits
  return (reserveUnits * BigInt(10_000 + bps) + 9_999n) / 10_000n
}

export function computeGasReserveBarrier(input: GasReserveBarrierInput): GasReserveBarrierResult {
  const {
    balanceUnits,
    decimals,
    paysGasFromAsset,
    nativeBalanceUnits,
    nativeDecimals,
    gasReserveUnits,
    marginBps = 0,
    extraNativeReserveUnits = 0n,
  } = input

  const effectiveReserveUnits =
    applyReserveMargin(gasReserveUnits, marginBps) +
    (extraNativeReserveUnits > 0n ? extraNativeReserveUnits : 0n)

  const availableGas = nativeBalanceUnits - effectiveReserveUnits
  if (availableGas < 0n) {
    return { effectiveReserveUnits, maxSpendableUnits: 0n, isShortNativeGas: true }
  }
  if (!paysGasFromAsset) {
    return { effectiveReserveUnits, maxSpendableUnits: balanceUnits, isShortNativeGas: false }
  }

  const nativeSpendable =
    (availableGas / 10n ** BigInt(Math.max(0, nativeDecimals - decimals))) *
    10n ** BigInt(Math.max(0, decimals - nativeDecimals))
  const reserveInAsset = rescaleUnitsCeil(effectiveReserveUnits, nativeDecimals, decimals)
  const tokenSpendable = balanceUnits > reserveInAsset ? balanceUnits - reserveInAsset : 0n
  return {
    effectiveReserveUnits,
    maxSpendableUnits: nativeSpendable < tokenSpendable ? nativeSpendable : tokenSpendable,
    isShortNativeGas: false,
  }
}

export function evaluateBalanceAgainstBarrier(
  params: GasReserveBarrierInput & { connected: boolean; amount: string }
): BalanceBarrierEvaluation {
  const barrier = computeGasReserveBarrier(params)
  const clean = params.amount.trim()
  if (!params.connected || !/^\d+(?:\.\d+)?$/.test(clean)) {
    return { ...barrier, isInsufficient: false, isShortOnlyByGasBuffer: false, shouldShowReserveNotice: false }
  }
  const fracLen = clean.includes('.') ? clean.length - clean.indexOf('.') - 1 : 0
  const compareDecimals = Math.max(params.decimals, fracLen)
  const scale = 10n ** BigInt(compareDecimals - params.decimals)
  const amountUnits = parseUnits(clean, compareDecimals)
  if (amountUnits <= 0n) {
    return { ...barrier, isInsufficient: false, isShortOnlyByGasBuffer: false, shouldShowReserveNotice: false }
  }
  const isInsufficient = amountUnits > barrier.maxSpendableUnits * scale
  const isShortOnlyByGasBuffer = isInsufficient && amountUnits <= params.balanceUnits * scale
  const shouldShowReserveNotice =
    params.paysGasFromAsset &&
    barrier.effectiveReserveUnits > 0n &&
    params.balanceUnits > 0n &&
    amountUnits >= barrier.maxSpendableUnits * scale
  return { ...barrier, isInsufficient, isShortOnlyByGasBuffer, shouldShowReserveNotice }
}

export function assertSufficientForBarrier(params: {
  nativeBalanceUnits: bigint
  nativeDecimals: number
  nativeSymbol: string
  amountUnits: bigint
  decimals: number
  paysGasFromAsset: boolean
  effectiveReserveUnits: bigint
}): void {
  const required =
    params.effectiveReserveUnits +
    (params.paysGasFromAsset
      ? rescaleUnitsCeil(params.amountUnits, params.decimals, params.nativeDecimals)
      : 0n)
  if (required > params.nativeBalanceUnits) {
    throw new Error(
      `Not enough ${params.nativeSymbol} for the updated network fee. Review the amount or select Max again.`
    )
  }
}

/** Format base units truncated (never rounded up) to `maxPlaces` decimals without scientific notation. */
export function formatBarrierUnits(units: bigint, decimals: number, maxPlaces: number = decimals): string {
  if (units <= 0n) return '0'
  const places = Math.min(Math.max(0, maxPlaces), decimals)
  const step = 10n ** BigInt(decimals - places)
  const floored = (units / step) * step
  const raw = formatUnits(floored, decimals)
  return raw.includes('.') ? raw.replace(/\.?0+$/, '') || '0' : raw
}

/** Human-readable info message shown when MAX / full balance reserves native gas. */
export function formatGasReserveNotice(params: {
  reserveUnits: bigint
  nativeDecimals: number
  nativeSymbol: string
  chainLabel?: string
}): string | null {
  if (params.reserveUnits <= 0n) return null
  const displayPlaces = Math.min(params.nativeDecimals, 6)
  const ceiledUnits = rescaleUnitsCeil(params.reserveUnits, params.nativeDecimals, displayPlaces)
  const exact = formatUnits(ceiledUnits, displayPlaces)
  const trimmed = exact.includes('.') ? exact.replace(/\.?0+$/, '') || '0' : exact
  const amountLabel = ceiledUnits === 0n ? '<0.000001' : trimmed
  const chainSuffix = params.chainLabel ? ` on ${params.chainLabel}` : ''
  return `${amountLabel} ${params.nativeSymbol} reserved automatically for gas${chainSuffix}.`
}

/** Fetch live native gas reserve in native base units for Arc L1 or standard EVM chains. */
export async function estimateNativeGasReserveWei(params: {
  chainKey: string
  speedTier: SpeedTier
  gasLimit: bigint
}): Promise<{ reserveWei: bigint; nativeDecimals: number; nativeSymbol: string } | null> {
  const net = getNetwork(params.chainKey)
  if (!net?.viemChain || params.gasLimit <= 0n) return null
  const client = getResilientPublicClient(net.viemChain)
  const isArc = params.chainKey === 'Arc' || params.chainKey === 'Arc_Testnet'
  const nativeMeta = CHAIN_NATIVE_MAP[params.chainKey]
  const nativeDecimals = nativeMeta?.decimals ?? 18
  const nativeSymbol = nativeMeta?.symbol ?? 'ETH'

  try {
    const reserveWei = isArc
      ? (await getDynamicArcGasOptions(client, params.speedTier, params.gasLimit)).maxFeePerGas * params.gasLimit
      : (await client.getGasPrice()) * params.gasLimit
    return reserveWei > 0n ? { reserveWei, nativeDecimals, nativeSymbol } : null
  } catch {
    return null
  }
}

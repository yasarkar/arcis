import { formatUnits } from 'viem'
import type { SwapRouteFee } from '../../src/services/swap/arcSwapContract.js'

export function readLifiDurationSeconds(value: unknown): number | undefined {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value))) return undefined
  const seconds = Number(value)
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined
}

export function readLifiRouteFees(value: unknown): SwapRouteFee[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((fee) => {
    const rawDecimals = fee?.token?.decimals
    const symbol = typeof fee?.token?.symbol === 'string' ? fee.token.symbol.trim() : ''
    if (typeof fee?.amount !== 'string' || !/^\d{1,78}$/.test(fee.amount) ||
      (typeof rawDecimals !== 'number' && (typeof rawDecimals !== 'string' || !/^\d+$/.test(rawDecimals))) || !symbol) return []
    const decimals = Number(rawDecimals)
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) return []
    const name = typeof fee.name === 'string' && fee.name.trim() ? fee.name.trim() : 'Route fee'
    return [{
      name: name.slice(0, 60),
      amount: formatUnits(BigInt(fee.amount), decimals) + ' ' + symbol.slice(0, 16),
      ...(typeof fee.included === 'boolean' ? { included: fee.included } : {}),
    }]
  })
}

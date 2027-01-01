import { erc20Abi, formatUnits, parseUnits, type Address } from 'viem'
import { getTokenAddress } from '../config/networks/networkRegistry'
import { computeGasReserveBarrier, estimateNativeGasReserveWei, formatGasReserveNotice, GAS_RESERVE_POLICIES, parseFlooredUnits } from './gasReserve'
import { getResilientPublicClient } from './rpc'

export function amountUnits(text: string, decimals: number) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36 ||
      !/^\d+(\.\d+)?$/.test(text) || (text.split('.')[1]?.length ?? 0) > decimals) return null
  return parseUnits(text, decimals)
}

export function limitAmount(decimals: number, ...limits: (bigint | string | null | undefined)[]) {
  const cap = limits.reduce<bigint>((min, limit) => {
    const value = typeof limit === 'bigint' ? limit : amountUnits(limit ?? '', decimals) ?? 0n
    return value < min ? value : min
  }, 2n ** 256n - 1n)
  return {
    cap,
    max: formatUnits(cap, decimals),
    percent: (pct: number) => formatUnits(cap * BigInt(pct) / 100n, decimals),
    accepts: (text: string) => {
      const value = amountUnits(text, decimals)
      return value !== null && value > 0n && value <= cap
    },
  }
}

export function decimalText(value: number) {
  if (!Number.isFinite(value)) return ''
  return value.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 21 })
}

export interface PoolBalance {
  balance: bigint
  spendable: bigint
  reserve: bigint
  paysGasFromAsset: boolean
  gasShort: boolean
}

export function poolGasReserveNotice(
  spending: PoolBalance | null | undefined,
  amount: string,
  decimals: number
): string | null {
  if (!spending?.paysGasFromAsset || spending.reserve <= 0n || spending.balance <= 0n) return null
  const entered = amountUnits(amount.trim(), decimals)
  if (entered === null || entered <= 0n || entered < spending.spendable) return null
  return formatGasReserveNotice({
    reserveUnits: spending.reserve,
    nativeDecimals: 18,
    nativeSymbol: 'USDC',
    chainLabel: 'Arc',
  })
}

export async function readPoolBalance(wallet: string, token: string, decimals: number, flow: 'earnDeposit' | 'borrowAction') {
  if (!/^0x[0-9a-f]{40}$/i.test(wallet) || !/^0x[0-9a-f]{40}$/i.test(token)) throw new Error('Token identity unavailable.')
  const usdc = getTokenAddress('Arc', 'USDC')
  if (!usdc) throw new Error('Arc native token unavailable.')
  const client = getResilientPublicClient('Arc')
  if (client.chain?.id !== 5042) throw new Error('Arc Mainnet required.')
  const [balance, nativeBalanceUnits, estimate] = await Promise.all([
    client.readContract({ address: token as Address, abi: erc20Abi, functionName: 'balanceOf', args: [wallet as Address] }),
    client.getBalance({ address: wallet as Address }),
    estimateNativeGasReserveWei({ chainKey: 'Arc', speedTier: 'standard', gasLimit: flow === 'earnDeposit' ? 240000n : 260000n }),
  ])
  const paysGasFromAsset = token.toLowerCase() === usdc.toLowerCase()
  const barrier = computeGasReserveBarrier({
    balanceUnits: balance, decimals, nativeBalanceUnits, nativeDecimals: 18,
    paysGasFromAsset,
    gasReserveUnits: estimate?.reserveWei ?? parseFlooredUnits('0.05', 18),
    marginBps: estimate ? GAS_RESERVE_POLICIES[flow].marginBps : 0,
  })
  return {
    balance,
    spendable: barrier.maxSpendableUnits,
    reserve: paysGasFromAsset ? barrier.effectiveReserveUnits : 0n,
    paysGasFromAsset,
    gasShort: barrier.isShortNativeGas,
  }
}

export async function assertPoolBalance(wallet: string, token: string, decimals: number, flow: 'earnDeposit' | 'borrowAction', amount: string) {
  const live = await readPoolBalance(wallet, token, decimals, flow)
  if (live.gasShort || !limitAmount(decimals, live.spendable).accepts(amount)) {
    throw new Error('Wallet balance or USDC gas reserve changed. Review the amount.')
  }
}

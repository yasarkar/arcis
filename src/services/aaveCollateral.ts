import { type Hex } from 'viem'
import { getResilientPublicClient } from './rpc'

export interface CollateralStep {
  previousBalance: number
  reserveId: string
  symbol: string
  amount: string
  txHash: Hex
  confirmed: boolean
}

export function collateralKey(account: string, marketId: string) {
  return ['arcis:aave:collateral:5042', account.toLowerCase(), marketId].join(':')
}

export function readCollateral(key: string): CollateralStep | null {
  const raw = localStorage.getItem(key)
  if (!raw) return null
  const step = JSON.parse(raw)
  if (!/^0x[0-9a-f]{64}$/i.test(step.txHash) || !step.reserveId || !(Number(step.amount) > 0)) {
    throw new Error('Review the saved collateral transaction before continuing.')
  }
  return step
}

export async function checkCollateral(step: CollateralStep) {
  const client = getResilientPublicClient('Arc')
  if (client.chain?.id !== 5042) throw new Error('Arc Mainnet RPC is required.')
  const receipt = await client.getTransactionReceipt({ hash: step.txHash })
  return receipt.status
}

export function collateralIndexed(step: CollateralStep, balance?: number, decimals?: number) {
  if (!step.confirmed || balance == null || !Number.isFinite(balance)) return false
  const added = Number(step.amount)
  if (!Number.isFinite(added) || added <= 0 || !Number.isFinite(step.previousBalance)) return false
  const expected = step.previousBalance + added
  // Allow up to 2 atomic units for Aave V4 share->asset floor rounding plus float epsilon (capped for tiny deposits).
  const unitDust = decimals != null && Number.isInteger(decimals) && decimals >= 0
    ? 2 * 10 ** -decimals
    : 2e-6
  const tolerance = Math.min(added * 0.01, Math.max(unitDust, Number.EPSILON * Math.max(1, expected) * 16))
  return balance >= expected - tolerance
}

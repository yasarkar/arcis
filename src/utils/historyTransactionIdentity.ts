import type { PoolAction } from './poolAction.js'

export interface HistoryItem {
  poolAction?: PoolAction
  id: string
  type:
    | 'send'
    | 'swap'
    | 'bridge'
    | 'deposit'
    | 'ai_service'
    | 'add_liquidity'
    | 'remove_liquidity'
    | 'harvest'
    | 'pool_action'
  txHash: string
  /**
   * Destination transaction hash for a bridge or cross-chain swap. The source
   * hash remains in txHash so a pending row can be updated after delivery.
   */
  destTxHash?: string
  amount: string
  tokenSymbol: string
  claimedRewards?: readonly { symbol: string; amount: string }[]
  sourceChain: string
  destChain?: string
  /** Network environment this transaction was executed in ('testnet' | 'mainnet'). */
  networkMode?: 'testnet' | 'mainnet'
  recipient?: string
  userAddress?: string
  timestamp: number
  status: 'success' | 'pending' | 'failed'

  // Swap specific
  amountIn?: string
  amountOut?: string
  tokenIn?: string
  tokenOut?: string
  swapProvider?: string

  // Privacy specific
  isPrivate?: boolean

  // USD valuation snapshot captured when the transaction was recorded
  usdValueAtTx?: number

  // Network fee snapshot captured when the transaction was recorded
  feeAmount?: string
  feeSymbol?: string
  feeUsdAtTx?: number

  // Arc Transaction Memo specific
  memo?: string
  memoId?: string
  memoIndex?: number

  // AI Service specific
  serviceId?: string
  serviceName?: string
  providerAddress?: string
  latencyMs?: number

  // Pool / AMM specific
  poolId?: string
  poolName?: string
  lpMinted?: string
  poolShare?: number
  amountB?: string
  tokenB?: string
}

type TransactionIdentity = {
  type?: string
  txHash?: string
  sourceChain?: string
  networkMode?: string
  status: 'pending' | 'failed' | 'success'
}

export function sameHistoryTransaction(previous: TransactionIdentity, incoming: TransactionIdentity) {
  if (!previous.txHash || !incoming.txHash || previous.txHash.toLowerCase() !== incoming.txHash.toLowerCase()) return false
  return !(previous.sourceChain && incoming.sourceChain && previous.sourceChain !== incoming.sourceChain) &&
    !(previous.networkMode && incoming.networkMode && previous.networkMode !== incoming.networkMode)
}

export function mergeHistoryTransaction<T extends TransactionIdentity>(previous: T, incoming: T): T {
  // Never regress a settled/terminal row back to pending or downgrade success to failed.
  if (previous.status === 'success' && incoming.status !== 'success') {
    return previous
  }
  if (previous.status !== 'pending' && incoming.status === 'pending') {
    return previous
  }
  const definedIncoming: Partial<T> = {}
  for (const key of Object.keys(incoming) as Array<keyof T>) {
    if (incoming[key] !== undefined) {
      definedIncoming[key] = incoming[key]
    }
  }
  return { ...previous, ...definedIncoming }
}

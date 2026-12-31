import { addTransaction, type HistoryItem } from '../utils/history'
import { poolDirection, type PoolAction, type PoolActionKey } from '../utils/poolAction'
import { resolvePaidNetworkFee } from './gatewayService'

export interface PoolReceipt {
  action: PoolAction
  symbol: string
  txHash: string
  explorerUrl?: string
  networkFee?: string
  rewards?: HistoryItem['claimedRewards']
}

export function recordRewardClaim(wallet: string, vault: { protocol: string; name: string; vaultAddress: string },
  result: { txHash: string; explorerUrl?: string; rewards: readonly { symbol: string; amount: string }[] }) {
  const first = result.rewards[0]
  if (!first) throw new Error('Reward details unavailable.')
  return recordPoolAction({
    wallet, protocol: vault.protocol, name: vault.name, productId: vault.vaultAddress,
    action: 'claim_rewards', symbol: result.rewards.length === 1 ? first.symbol : 'Rewards',
    result: { ...result, amount: result.rewards.length === 1 ? first.amount : undefined },
    rewards: result.rewards.map(({ symbol, amount }) => ({ symbol, amount })),
  })
}

export async function recordPoolAction(input: {
  action: PoolActionKey
  protocol: string
  productId: string
  loanId?: string
  wallet: string
  name: string
  symbol: string
  result: { txHash: string; explorerUrl?: string; amount?: string; net?: string; fee?: string; collateral?: PoolAction['collateral'] }
  rewards?: HistoryItem['claimedRewards']
}): Promise<PoolReceipt> {
  const { result, rewards, symbol } = input
  const directTransfer = input.protocol === 'AAVE' || ['repay', 'add_collateral', 'close_loan'].includes(input.action)
  const action: PoolAction = {
    action: input.action, protocol: input.protocol, productId: input.productId, loanId: input.loanId,
    direction: poolDirection(input.action), gross: result.amount,
    net: result.net ?? (directTransfer ? result.amount : undefined),
    fee: result.fee ?? (directTransfer ? '0' : undefined), collateral: result.collateral,
  }
  const fee = await resolvePaidNetworkFee('Arc', result.txHash)
  addTransaction({
    type: 'pool_action', poolAction: action, userAddress: input.wallet, networkMode: 'mainnet',
    txHash: result.txHash, sourceChain: 'Arc', status: 'success', poolName: input.name,
    tokenSymbol: symbol, amount: action.net ?? action.gross ?? '', claimedRewards: rewards,
    feeAmount: fee?.amount, feeSymbol: fee?.symbol,
  })
  return { action, symbol, txHash: result.txHash, explorerUrl: result.explorerUrl, rewards,
    networkFee: fee && `${fee.amount} ${fee.symbol}` }
}

// Read-only Mainnet lookups for Ask Arco cards: the balance a card would spend, and the outcome of a
// submitted transaction that could not be confirmed in time. Nothing here can reach a signer.
import { formatUnits, type Hex } from 'viem'
import { findNetworkKey, getNetwork } from '../../config/networks/networkRegistry'
import { getExplorerTxUrl } from '../../config/sendConfig'
import { COPILOT_SEND_DECIMALS, hasNativeEth } from '../../config/copilotTokens'
import type { CopilotActionPayload } from '../../types/marketplace'
import type { InlineExecutionReceipt } from '../../types/sessionKey'
import { warningTokenKey, type CopilotAvailableBalances } from '../../utils/copilotActionWarnings'
import { numberToExactDecimal } from '../../utils/copilotAmount'
import { addTransaction } from '../../utils/history'
import {
  extractMainnetSwapReceiptActuals,
  fetchMainnetSwapNetworkBalance,
  getMainnetSwapTokensForChain,
} from '../mainnetSwapService'
import {
  budgetActionType,
  getVerifiedArcReceipt,
  isTransactionHash,
  readArcSendBalance,
  verifyArcTokenTransferReceipt,
  verifyNativeTransfer,
} from './copilotCommon'

function mainnetChainKey(data: Record<string, any>): string | undefined {
  return findNetworkKey(String(data.chain || data.fromChain || data.network || 'Arc'), 'mainnet')
}

/** Balance of the token a Mainnet send, swap or bridge card spends, on that card's own chain; null when unknown. */
export async function readMainnetCardBalance(
  action: CopilotActionPayload,
  walletAddress: string
): Promise<CopilotAvailableBalances | null> {
  const data = action.data || {}
  const kind = budgetActionType(action)
  const chainKey = mainnetChainKey(data)
  if (chainKey && kind === 'bridge') {
    const units = await readArcSendBalance('USDC', walletAddress, chainKey)
    return { USDC: Number(formatUnits(units, getNetwork(chainKey)?.tokenDecimals?.USDC ?? 6)) }
  }
  if (!chainKey || (kind !== 'send' && kind !== 'swap')) return null
  const symbol = String((kind === 'swap' ? data.fromToken : data.tokenSymbol || data.token) || 'USDC')
  const token = getMainnetSwapTokensForChain(chainKey).find((t) => t.symbol.toLowerCase() === symbol.toLowerCase())
  if (!token) return null
  const balance = await fetchMainnetSwapNetworkBalance(chainKey, walletAddress, token)
  const key = warningTokenKey(symbol)
  return balance === null || !key ? null : ({ [key]: Number(balance) } as CopilotAvailableBalances)
}

/**
 * Re-reads a pending Mainnet send or swap. Returns the final receipt once the chain proves the outcome,
 * or undefined while it is still unknown, so the card keeps warning against paying twice.
 */
export async function settleMainnetPendingReceipt(
  action: CopilotActionPayload,
  receipt: InlineExecutionReceipt,
  walletAddress?: string
): Promise<InlineExecutionReceipt | undefined> {
  const data = action.data || {}
  const chainKey = mainnetChainKey({ ...data, ...(receipt.fromChain ? { chain: receipt.fromChain } : {}) })
  const wallet = receipt.userAddress || walletAddress
  const kind = receipt.actionType
  if (receipt.status !== 'PENDING' || (kind !== 'send' && kind !== 'swap')) return undefined
  if (!chainKey || !wallet || !isTransactionHash(receipt.txHash)) return undefined

  const mined = await getVerifiedArcReceipt(receipt.txHash as Hex, 'Mainnet pending status', chainKey)
  if (!mined) return undefined
  const base: InlineExecutionReceipt = {
    ...receipt,
    explorerUrl: receipt.explorerUrl || getExplorerTxUrl(chainKey, receipt.txHash, 'mainnet'),
    fromChain: chainKey,
    networkMode: 'mainnet',
    userAddress: wallet,
    errorMessage: undefined,
  }
  const isApproval = receipt.pendingStage === 'approval'
  if (mined.status === 'reverted') {
    return {
      ...base,
      status: 'FAILED',
      title: isApproval ? 'Token Approval Reverted' : kind === 'send' ? 'Transfer Reverted' : 'Swap Reverted',
      errorMessage: 'The transaction was mined but reverted on-chain. Only the network fee was spent.',
    }
  }
  if (mined.status !== 'success') return undefined
  if (isApproval) {
    return {
      ...base,
      status: 'FAILED',
      title: 'Approval Confirmed — Swap Not Sent',
      errorMessage: 'Your token approval is confirmed, but the swap itself was never submitted. Try again to swap.',
    }
  }

  const amount = Number(data.amount)
  const amountDecimal = String(data.amountDecimal || numberToExactDecimal(amount) || '')
  if (kind === 'send') {
    const symbol = String(data.tokenSymbol || data.token || 'USDC')
    const recipient = String(data.recipient || data.recipientAddress || '')
    const net = getNetwork(chainKey)
    const tokenAddress = net?.tokens?.[symbol]
    const decimals = net?.tokenDecimals?.[symbol] ?? COPILOT_SEND_DECIMALS[symbol]
    if (!recipient || !Number.isFinite(amount)) return undefined
    if (symbol === 'ETH' && hasNativeEth(chainKey)) {
      if (!(await verifyNativeTransfer(receipt.txHash as Hex, recipient, amount, wallet, chainKey))) return undefined
    } else {
      if (!tokenAddress || decimals === undefined) return undefined
      if (!verifyArcTokenTransferReceipt(mined, tokenAddress, recipient, amount, decimals, wallet)) return undefined
    }
    addTransaction({
      type: 'send', txHash: receipt.txHash, amount: amountDecimal, tokenSymbol: symbol, sourceChain: chainKey,
      recipient, userAddress: wallet, status: 'success', networkMode: 'mainnet', ...(data.memo && { memo: String(data.memo) }),
    })
    return { ...base, status: 'SUCCESS', title: 'Send Completed Successfully', fromToken: symbol, amountIn: amount, recipient }
  }

  const toToken = getMainnetSwapTokensForChain(chainKey)
    .find((t) => t.symbol.toLowerCase() === String(data.toToken || '').toLowerCase())
  if (!toToken) return undefined
  // A native output leaves no Transfer log, so its amount stays unknown instead of being guessed.
  const received = extractMainnetSwapReceiptActuals({
    receipt: mined as any, chainKey, toToken, recipientAddress: wallet,
  }).actualAmountOut
  if (!received && !toToken.isNative) return undefined
  const amountOut = received ? Number(received) : undefined
  addTransaction({
    type: 'swap', txHash: receipt.txHash, amount: amountDecimal, tokenSymbol: String(data.fromToken), sourceChain: chainKey,
    recipient: wallet, userAddress: wallet, status: 'success', networkMode: 'mainnet', amountIn: amountDecimal,
    tokenIn: String(data.fromToken), tokenOut: toToken.symbol, ...(received && { amountOut: received }),
  })
  return {
    ...base, status: 'SUCCESS', title: 'Swap Completed Successfully', fromToken: String(data.fromToken), toToken: toToken.symbol,
    amountIn: amount, amountOut, rate: amountOut && amount > 0 ? amountOut / amount : undefined,
  }
}

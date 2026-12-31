// src/services/copilot/copilotVaultWithdrawAction.ts
// Takes USDC out of the Arc Testnet yield vault: `redeemWithMinAssets(shares, wallet, wallet, minAssets)`.
// The receiver and the owner are always the connected wallet. Exactly the shares shown on the card are
// redeemed, and the minimum shown there is never loosened.

import { createWalletClient, custom, decodeEventLog, encodeFunctionData, formatUnits, type Address, type Hex } from 'viem'
import { POOL_CONTRACTS, YIELD_VAULT_ABI, poolMinOut, poolSlippageBps } from '../../config/poolsConfig'
import type { InlineExecutionReceipt } from '../../types/sessionKey'
import { formatCopilotError } from '../../utils/errorUtils'
import { addTransaction } from '../../utils/history'
import { logger } from '../../utils/logger'
import { resolveUcwTxHash, ucwHashPendingMessage } from '../../utils/ucwTxHash'
import { resolveArcActualFeeUsdc } from '../arcGasService'
import { arcTestnetChain, sendModularUserOperation } from '../modularWalletService'
import { estimateSafeGas } from '../pools/poolUtils'
import { getResilientPublicClient } from '../rpc'
import {
  failedActionReceipt,
  getVerifiedArcReceipt,
  isPasskeyWalletContext,
  isTransactionHash,
  type CopilotActionContext,
} from './copilotCommon'
import {
  VAULT_POOL_ID,
  VAULT_POOL_NAME,
  VAULT_SHARE_DECIMALS,
  VAULT_SHARE_SYMBOL,
  previewVaultRedeem,
  readVaultShares,
} from './copilotVaultWithdrawQuote'

const log = logger.createScope('copilotVaultWithdrawAction')

const positiveUnits = (value: unknown): bigint =>
  typeof value === 'string' && /^\d+$/.test(value) ? BigInt(value) : 0n

/** The wallet lost its connection, so the transaction may still have been broadcast. */
const isUnknownOutcome = (error: any) =>
  /timed? ?out|network error|connection|disconnected|failed to fetch/i.test(String(error?.message || ''))

/** USDC paid out by this exact redeem, or null when the receipt does not prove it. */
function redeemedAssets(receipt: { logs: readonly any[] }, wallet: string, shares: bigint): bigint | null {
  for (const entry of receipt.logs) {
    if (String(entry.address).toLowerCase() !== POOL_CONTRACTS.YIELD_VAULT.toLowerCase()) continue
    try {
      const decoded = decodeEventLog({ abi: YIELD_VAULT_ABI, data: entry.data, topics: entry.topics })
      if (decoded.eventName !== 'Withdraw') continue
      const { owner, receiver, assets, shares: burned } = decoded.args
      if (owner.toLowerCase() === wallet.toLowerCase() && receiver.toLowerCase() === wallet.toLowerCase() && burned === shares) {
        return assets
      }
    } catch {
      // Vault logs this ABI does not describe are irrelevant: only a matching Withdraw event counts.
    }
  }
  return null
}

export async function executeCopilotVaultWithdrawAction(context: CopilotActionContext): Promise<InlineExecutionReceipt> {
  const { activeWallet, onProgress, ucwHandlers, onSubmission, startTime } = context
  const data = context.actionPayload.data || {}
  const wallet = activeWallet as Address

  const fail = (title: string, message: string, txHash = ''): InlineExecutionReceipt => {
    onProgress?.('failed')
    return { ...failedActionReceipt('withdraw', title, message, startTime), txHash }
  }
  const pending = (message: string, txHash = '', userOpHash?: string): InlineExecutionReceipt => {
    onProgress?.('pending')
    return {
      ...failedActionReceipt('withdraw', 'Vault Withdrawal Submitted — Confirmation Pending', message, startTime),
      status: 'PENDING',
      txHash,
      ...(userOpHash ? { userOpHash } : {}),
      poolId: VAULT_POOL_ID,
      poolName: VAULT_POOL_NAME,
    }
  }

  const shares = positiveUnits(data.sharesRaw)
  const approvedMin = positiveUnits(data.minAssetsRaw)
  if (shares <= 0n || approvedMin <= 0n) {
    return fail('Fresh Quote Required', 'This withdrawal has no live amount or minimum-received guard; no transaction was sent.')
  }

  onProgress?.('routing')
  let balance: bigint
  let expected: bigint
  try {
    balance = await readVaultShares(wallet)
    expected = await previewVaultRedeem(shares)
  } catch (error) {
    log.warn('Vault position could not be read before signing:', error)
    return fail('Vault Position Unavailable', 'Could not read your live vault position; no transaction was sent.')
  }
  if (balance < shares) {
    return fail('Vault Position Changed', 'Your wallet now holds fewer vault shares than this card withdraws. Please request a fresh quote; no transaction was sent.')
  }
  if (expected < approvedMin) {
    return fail('Vault Price Moved', 'The vault would now pay less than the minimum you approved. Please request a fresh quote; no transaction was sent.')
  }
  const liveMin = poolMinOut(expected, poolSlippageBps(Number(data.slippageBps) / 100))
  const args = [shares, wallet, wallet, liveMin > approvedMin ? liveMin : approvedMin] as const

  const eoaProvider = context.provider || (typeof window !== 'undefined' ? (window as any).ethereum : undefined)
  let txHash = ''
  onProgress?.('signing')
  try {
    if (ucwHandlers?.authSource === 'ucw') {
      if (!ucwHandlers.executeUcwContract) {
        return fail('Circle UCW Unavailable', 'The Circle wallet signer is missing; no fallback signer was used.')
      }
      const result = await ucwHandlers.executeUcwContract({
        contractAddress: POOL_CONTRACTS.YIELD_VAULT,
        abiFunctionSignature: 'redeemWithMinAssets(uint256,address,address,uint256)',
        abiParameters: args.map(String),
        blockchain: 'ARC-TESTNET',
      })
      if (!result.success) throw new Error(result.error || 'Vault withdrawal authorization failed.')
      txHash = resolveUcwTxHash(result) || ''
      if (!txHash) return pending(ucwHashPendingMessage('The vault withdrawal'))
    } else if (isPasskeyWalletContext(context)) {
      const operation = await sendModularUserOperation({
        calls: [{
          to: POOL_CONTRACTS.YIELD_VAULT as Hex,
          data: encodeFunctionData({ abi: YIELD_VAULT_ABI, functionName: 'redeemWithMinAssets', args }),
        }],
        paymaster: true,
      })
      txHash = operation.txHash || ''
      if (!txHash && operation.userOpHash && !operation.failed) {
        return pending('The withdrawal was submitted but is not confirmed yet. Check your vault position before trying again.', '', operation.userOpHash)
      }
      if (!txHash) throw new Error(operation.error || 'The passkey wallet could not submit the vault withdrawal.')
    } else if (eoaProvider) {
      const gas = await estimateSafeGas(
        getResilientPublicClient('Arc_Testnet'),
        { address: POOL_CONTRACTS.YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'redeemWithMinAssets', args: args as any, account: wallet },
        350_000n
      )
      txHash = await createWalletClient({ account: wallet, chain: arcTestnetChain, transport: custom(eoaProvider) }).writeContract({
        address: POOL_CONTRACTS.YIELD_VAULT,
        abi: YIELD_VAULT_ABI,
        functionName: 'redeemWithMinAssets',
        args,
        gas,
      })
    } else {
      return fail('Wallet Not Connected', 'Please connect your wallet to withdraw from the vault.')
    }
  } catch (error: any) {
    log.warn('Vault withdrawal was not submitted:', error)
    const clean = formatCopilotError(error)
    if (!clean.isCanceled && isUnknownOutcome(error)) {
      return pending('Your wallet did not report whether the withdrawal was sent. Check your vault position before trying again.')
    }
    const failed = fail(clean.title || 'Vault Withdrawal Failed', clean.message || 'The vault withdrawal failed.')
    return clean.isCanceled ? { ...failed, status: 'CANCELED', title: 'Vault Withdrawal Cancelled' } : failed
  }

  if (!isTransactionHash(txHash)) {
    return pending('No valid transaction hash was returned. Check your vault position before trying again.')
  }
  onSubmission?.({ txHash, phase: 'spend' })
  onProgress?.('broadcasting')
  const mined = await getVerifiedArcReceipt(txHash, 'Copilot vault withdrawal')
  if (!mined) return pending('The withdrawal was sent but is not confirmed yet. Do not submit it again until it resolves.', txHash)
  if (mined.status !== 'success') {
    return fail('Vault Withdrawal Reverted', 'The confirmed withdrawal transaction reverted on Arc Testnet; your vault shares were not redeemed.', txHash)
  }
  const assets = redeemedAssets(mined, wallet, shares)
  if (assets === null) {
    return pending('The transaction succeeded, but its receipt does not contain the matching vault Withdraw event yet.', txHash)
  }

  const received = formatUnits(assets, 6)
  const burned = formatUnits(shares, VAULT_SHARE_DECIMALS)
  const fee = await resolveArcActualFeeUsdc(txHash)
  try {
    addTransaction({
      type: 'remove_liquidity',
      txHash,
      amount: received,
      tokenSymbol: 'USDC',
      sourceChain: 'Arc_Testnet',
      recipient: POOL_CONTRACTS.YIELD_VAULT,
      userAddress: wallet,
      status: 'success',
      poolId: VAULT_POOL_ID,
      poolName: VAULT_POOL_NAME,
    })
  } catch (error) {
    log.warn('The confirmed vault withdrawal could not be saved to local history:', error)
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('arcis_portfolio_updated'))
    window.dispatchEvent(new CustomEvent('arcis:pool-tx-indexed'))
  }
  onProgress?.('confirmed')

  return {
    id: `rcpt_${Date.now()}`,
    actionType: 'withdraw',
    title: 'Vault Withdrawal Completed',
    subtitle: 'Vault shares redeemed and USDC returned to your wallet',
    status: 'SUCCESS',
    txHash,
    fromToken: 'USDC',
    amountIn: Number(received),
    receivedAmountA: received,
    lpBurned: burned,
    lpTokenSymbol: VAULT_SHARE_SYMBOL,
    poolId: VAULT_POOL_ID,
    poolName: VAULT_POOL_NAME,
    userAddress: wallet,
    gasUsdc: fee.feeUsdc ?? 0,
    actualGasUsdc: fee.feeUsdc,
    baseFeeUsdc: fee.baseFeeUsdcExact,
    priorityFeeUsdc: fee.priorityFeeUsdcExact,
    settlementLatencyMs: Date.now() - startTime,
    timestamp: Date.now(),
  }
}

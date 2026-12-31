// Direct on-chain Copilot execution via connected wallets or Circle UCW challenges.
// Client-side session metadata does not authorize transaction signing.
import { type Hex, parseUnits, decodeEventLog } from 'viem'
import {
  COPILOT_SEND_DECIMALS,
} from '../config/copilotTokens'
import { findNetworkKey, getActiveArcKey, IS_TESTNET, type NetworkMode } from '../config/networks/networkRegistry'
import { numberToExactDecimal } from '../utils/copilotAmount'
import type { CopilotActionPayload } from '../types/marketplace'
import type { InlineExecutionReceipt, ExecutionProgressState } from '../types/sessionKey'
import {
  getSessionKeyConfig,
} from './sessionKeyService'
import { logger } from '../utils/logger'
import {
  admitSessionSpend,
  claimSessionSpend,
  updateSessionSpend,
  readSessionSpendLedger,
  outstandingSpendMicros,
  spendMicros,
} from './sessionSpendLedger'
import { pollCctpDestinationTx } from './bridgeUcwService'
import { getStoredMscaAddress } from './modularWalletService'
import {
  POOL_CONTRACTS,
  YIELD_VAULT_ABI,
} from '../config/poolsConfig'
import { resolveCanonicalChainKey } from '../config/chainMeta'
import { isUserCanceled } from '../utils/errorUtils'
import { getExplorerTxUrl } from '../config/sendConfig'

import { ARC_TOKENS } from '../config/arcChain'
import {
  type CopilotUcwHandlers,
  type CopilotActionContext,
  valueTokenAmountUsd,
  isTransactionHash,
  resolveCopilotToken,
  getVerifiedArcReceipt,
  verifyArcTokenTransferReceipt,
  failedActionReceipt,
  budgetActionType,
  isCopilotActionAllowedInMode,
} from './copilot/copilotCommon'
import { verifyArcSwapReceipt } from './copilot/copilotReceiptVerifier'
import { settleMainnetPendingReceipt } from './copilot/copilotMainnetStatus'
import { executeCopilotSwapAction } from './copilot/copilotSwapAction'
import { executeCopilotDepositAction } from './copilot/copilotDepositAction'
import { executeCopilotLpDepositAction, decodeLiquidityAddedFromReceipt } from './copilot/copilotLpDepositAction'
import { executeCopilotLpRemoveAction } from './copilot/copilotLpRemoveAction'
import { executeCopilotVaultWithdrawAction } from './copilot/copilotVaultWithdrawAction'
import { executeCopilotClaimFeesAction } from './copilot/copilotClaimAction'
import { executeCopilotBridgeAction } from './copilot/copilotBridgeAction'
import { executeCopilotSendAction } from './copilot/copilotSendAction'

// Re-exports for backward compatibility
export type { CopilotUcwHandlers }
export { verifyArcSwapReceipt }

/** Scoped logger: expected non-matching receipt logs are recorded so a real decode failure is visible. */
const log = logger.createScope('copilotExecutionService')

/** Read-only evidence reconciliation; never re-enters a signer, even after reload. */
export async function reconcileCopilotReservation(wallet: string, id: string): Promise<InlineExecutionReceipt | undefined> {
  const record = readSessionSpendLedger(wallet).reservations[id]
  if (!record || ['committed', 'released'].includes(record.state)) return record?.receipt
  const hash = record.txHash
  if (!isTransactionHash(hash) && !isTransactionHash(record.userOpHash)) {
    const isFailedOrCanceled =
      record.receipt?.status === 'FAILED' ||
      record.receipt?.status === 'CANCELED' ||
      /slippage|price moved|revert|insufficient|approved minimum|not submitted|no transaction/i.test(
        record.receipt?.errorMessage || ''
      )
    if (isFailedOrCanceled) {
      const receipt: InlineExecutionReceipt = {
        ...record.receipt,
        id: record.receipt?.id || `rcpt_${id}`,
        actionType: record.actionType,
        status: 'FAILED',
        title: record.receipt?.title || 'Transaction Not Submitted',
        errorMessage: record.receipt?.errorMessage || 'No on-chain transaction hash was broadcast.',
        txHash: '',
        reservationId: id,
        reservationWallet: wallet,
        gasUsdc: 0,
        timestamp: Date.now(),
        settlementLatencyMs: 0,
      }
      const settled = await updateSessionSpend(wallet, id, { state: 'released', receipt })
      return settled.receipt
    }
    return record.receipt
  }
  if (!isTransactionHash(hash)) return record.receipt
  const data = record.action.data || {}
  let confirmed = false
  let reverted = false
  let destinationHash: string | undefined
  const activeArcKey = getActiveArcKey(
    record.action.data?.networkMode === 'mainnet' ? 'mainnet' : IS_TESTNET ? 'testnet' : 'mainnet'
  )
  if (record.actionType === 'bridge' && record.phase !== 'approval') {
    const destDefault = activeArcKey === 'Arc' ? 'Base' : 'Ethereum_Sepolia'
    const result = await pollCctpDestinationTx({ sourceChain: resolveCanonicalChainKey(data.fromChain || activeArcKey), destChain: resolveCanonicalChainKey(data.toChain || destDefault), burnTxHash: hash, recipientAddress: String(data.recipient || wallet), amount: numberToExactDecimal(Number(data.amount))!, maxAttempts: 1, intervalMs: 0 })
    confirmed = result.status === 'confirmed' && isTransactionHash(result.destTxHash)
    destinationHash = result.destTxHash
  } else if (activeArcKey === 'Arc') {
    // Mainnet tokens and routers differ from Testnet, so its own verifier decides.
    const settled = record.phase === 'approval' ? undefined : await settleMainnetPendingReceipt(record.action, {
      ...record.receipt, id: record.receipt?.id || `rcpt_${id}`, actionType: record.actionType, title: record.receipt?.title || '',
      status: 'PENDING', txHash: hash, gasUsdc: 0, settlementLatencyMs: 0, timestamp: Date.now(),
    }, wallet)
    confirmed = settled?.status === 'SUCCESS'
    reverted = settled?.status === 'FAILED'
  } else {
    const chainReceipt = await getVerifiedArcReceipt(hash, 'Session budget reconciliation', activeArcKey)
    if (!chainReceipt) return record.receipt
    reverted = chainReceipt.status === 'reverted'
    // A session-key action is paid by the session account, so its events name that account, not the wallet.
    const signers = [...new Set([wallet.toLowerCase(), String(chainReceipt.from || wallet).toLowerCase()])]
    if (chainReceipt.status === 'success' && record.phase !== 'approval') {
      if (record.actionType === 'send') {
        const token = resolveCopilotToken(data.tokenSymbol || data.token, 'USDC')
        if (token) confirmed = signers.some((signer) => verifyArcTokenTransferReceipt(chainReceipt, ARC_TOKENS[token as keyof typeof ARC_TOKENS], String(data.recipient || data.recipientAddress), Number(data.amount), COPILOT_SEND_DECIMALS[token], signer))
      } else if (record.actionType === 'swap') {
        for (const signer of signers) {
          if (!confirmed) confirmed = (await verifyArcSwapReceipt(hash, signer, String(data.fromToken), String(data.toToken), Number(data.amount))).status === 'success'
        }
      } else if (record.actionType === 'deposit') {
        if (record.action.type === 'interactive_lp_deposit' && data.poolAddress) {
          confirmed = signers.some((signer) => decodeLiquidityAddedFromReceipt(chainReceipt, String(data.poolAddress), signer) !== null)
        } else {
          confirmed = chainReceipt.logs.some((logItem: any) => {
            if (logItem.address.toLowerCase() !== POOL_CONTRACTS.YIELD_VAULT.toLowerCase()) return false
            try {
              const event = decodeEventLog({ abi: YIELD_VAULT_ABI, data: logItem.data, topics: logItem.topics })
              const args = event.args as any
              return event.eventName === 'Deposit' && String(args.owner).toLowerCase() === wallet.toLowerCase() && BigInt(args.assets) === parseUnits(numberToExactDecimal(Number(data.amount))!, 6) && BigInt(args.shares) > 0n
            } catch (err) {
              // Expected for every log that is not this vault's Deposit event; logged so that a genuine
              // ABI mismatch shows up as "no log decoded" instead of a silent non-confirmation.
              log.debug('Receipt log did not decode as a YieldVault deposit event; continuing with the remaining logs.', err)
              return false
            }
          })
        }
      }
    }
  }
  // A confirmed approval alone is not proof that the following spend was never submitted.
  if (!confirmed && !reverted) return record.receipt
  const receipt: InlineExecutionReceipt = { ...record.receipt, id: record.receipt?.id || `rcpt_${id}`, actionType: record.actionType, status: confirmed ? 'SUCCESS' : 'FAILED', title: confirmed ? 'Transaction Evidence Confirmed' : 'Transaction Reverted', txHash: destinationHash || hash, reservationId: id, reservationWallet: wallet, gasUsdc: record.receipt?.gasUsdc || 0, timestamp: Date.now(), settlementLatencyMs: 0,
    // The pending wording no longer applies, and a reverted transaction left no output anywhere.
    errorMessage: confirmed ? undefined : 'The transaction reverted on-chain, so the payment did not happen.',
    ...(confirmed ? {} : { sessionCustody: undefined }) }
  const settled = await updateSessionSpend(wallet, id, { state: confirmed ? 'committed' : 'released', receipt })
  return settled.receipt
}

/** approve and increaseAllowance (App Kit bridges use the latter); neither one moves funds. */
const ALLOWANCE_SELECTORS = ['0x095ea7b3', '0x39509351']

/** Errors a wallet or node returns only when it refused the transaction before broadcasting it. */
function isRefusedBeforeBroadcast(error: any): boolean {
  return (
    isUserCanceled(error) ||
    [4001, 4100, 4200, 4902, -32601, -32602].includes(Number(error?.code)) ||
    /insufficient funds|not supported|unsupported|unauthori[sz]ed/i.test(String(error?.message || ''))
  )
}

/**
 * Mainnet actions are approved one by one in the connected wallet and never touch the Testnet session
 * budget. The signer is still observed: once a spend may have reached the network, an unverified
 * failure is reported as pending, because "Failed" offers a retry and a retry could pay twice.
 */
async function executeMainnetWalletAction(
  actionPayload: CopilotActionPayload,
  wallet: string,
  provider: any,
  onProgress: ((state: ExecutionProgressState) => void) | undefined,
  ucwHandlers: CopilotUcwHandlers | undefined
): Promise<InlineExecutionReceipt> {
  const started = Date.now()
  let spendMayBeSubmitted = false
  let spendHash = ''
  const noteSpend = (hash?: string) => {
    spendMayBeSubmitted = true
    if (isTransactionHash(hash)) spendHash = hash
  }
  const observe = async <T>(isApproval: boolean, submit: () => Promise<T>, hashOf: (result: T) => string | undefined): Promise<T> => {
    try {
      const result = await submit()
      if (!isApproval) noteSpend(hashOf(result))
      return result
    } catch (error) {
      if (!isApproval && !isRefusedBeforeBroadcast(error)) noteSpend()
      throw error
    }
  }
  const observeUcw = async <T extends { success?: boolean; txHash?: string; error?: string }>(isApproval: boolean, submit: () => Promise<T>): Promise<T> => {
    const result = await submit().catch((error) => {
      if (!isApproval && !isRefusedBeforeBroadcast(error)) noteSpend()
      throw error
    })
    const refused = result.success === false && !result.txHash && isRefusedBeforeBroadcast({ message: result.error })
    if (!isApproval && !refused) noteSpend(result.txHash)
    return result
  }

  const actualProvider = provider || (typeof window !== 'undefined' ? (window as any).ethereum : undefined)
  const observedProvider = actualProvider && {
    on: actualProvider.on?.bind(actualProvider),
    removeListener: actualProvider.removeListener?.bind(actualProvider),
    request: (params: any) => {
      if (!['eth_sendTransaction', 'eth_sendRawTransaction', 'eth_signTransaction', 'wallet_sendCalls'].includes(params?.method)) {
        return actualProvider.request(params)
      }
      const calldata = String(params.params?.[0]?.data || params.params?.[0]?.input || '')
      return observe<any>(ALLOWANCE_SELECTORS.includes(calldata.slice(0, 10).toLowerCase()), () => actualProvider.request(params), String)
    },
  }
  const observedUcw: CopilotUcwHandlers | undefined = ucwHandlers && {
    ...ucwHandlers,
    executeUcwTransfer: ucwHandlers.executeUcwTransfer && ((params) => observeUcw(false, () => ucwHandlers.executeUcwTransfer!(params))),
    executeUcwContract: ucwHandlers.executeUcwContract && ((params) =>
      observeUcw(/^(?:approve|increaseAllowance)\b/.test(params.abiFunctionSignature || ''), () => ucwHandlers.executeUcwContract!(params))),
  }

  let result: InlineExecutionReceipt
  try {
    result = await executeCopilotActionUnreserved(actionPayload, wallet, observedProvider, onProgress, observedUcw, false,
      (evidence) => { if (evidence.phase === 'spend') noteSpend(evidence.txHash) }, 'mainnet')
  } catch (error) {
    result = failedActionReceipt(budgetActionType(actionPayload) || 'send', 'Transaction Failed', (error as Error).message, started)
    if (isUserCanceled(error)) result = { ...result, status: 'CANCELED', title: 'Transaction Canceled' }
  }
  if (!spendMayBeSubmitted || (result.status !== 'FAILED' && result.status !== 'CANCELED')) return result

  const chainKey = findNetworkKey(String(actionPayload.data?.chain || actionPayload.data?.fromChain || 'Arc'), 'mainnet')
  if (spendHash && chainKey) {
    const chainReceipt = await getVerifiedArcReceipt(spendHash as Hex, 'Mainnet copilot outcome check', chainKey).catch((error) => {
      log.warn('Could not read the Mainnet receipt; the transaction stays pending.', error)
      return undefined
    })
    if (chainReceipt?.status === 'reverted') return { ...result, txHash: spendHash }
  }
  onProgress?.('pending')
  return {
    ...result,
    status: 'PENDING',
    title: 'Transaction Submitted — Status Unconfirmed',
    txHash: spendHash,
    ...(spendHash && chainKey ? { explorerUrl: getExplorerTxUrl(chainKey, spendHash, 'mainnet') } : {}),
    networkMode: 'mainnet',
    userAddress: wallet,
    ...(chainKey ? { fromChain: chainKey } : {}),
    errorMessage: `The transaction may have been sent, but its result could not be confirmed. Check your wallet activity${spendHash ? ' or the explorer' : ''} before preparing it again, so it is not paid twice.`,
  }
}

/** Every hook/card/auto-execute caller passes through this gate before any signer. */
export async function executeDirectCopilotAction(
  actionPayload: CopilotActionPayload,
  walletAddress?: string,
  provider?: any,
  onProgress?: (state: ExecutionProgressState) => void,
  ucwHandlers?: CopilotUcwHandlers,
  networkMode?: NetworkMode
): Promise<InlineExecutionReceipt> {
  const wallet = walletAddress || getStoredMscaAddress()
  const actionType = budgetActionType(actionPayload)
  const effectiveMode: NetworkMode = networkMode ?? (IS_TESTNET ? 'testnet' : 'mainnet')
  if (!wallet || !actionType || !isCopilotActionAllowedInMode(actionPayload.type, effectiveMode)) {
    return executeCopilotActionUnreserved(actionPayload, walletAddress, provider, onProgress, ucwHandlers, false, undefined, networkMode)
  }
  if (effectiveMode === 'mainnet') return executeMainnetWalletAction(actionPayload, wallet, provider, onProgress, ucwHandlers)
  const started = Date.now()
  let id: string | undefined
  let claimed = false
  let signerEntered = false
  let phase: 'approval' | 'spend' | undefined
  const persistSubmission = async (hash?: string) => {
    if (id && (hash || userOpHash)) await updateSessionSpend(wallet, id, { state: 'pending', txHash: hash, userOpHash, phase })
  }
  let txHash: string | undefined
  let userOpHash: string | undefined
  const observedUcw: CopilotUcwHandlers | undefined = ucwHandlers && {
    ...ucwHandlers,
    executeUcwTransfer: ucwHandlers.executeUcwTransfer && (async params => {
      phase = 'spend'; signerEntered = true
      const result = await ucwHandlers.executeUcwTransfer!(params)
      if (isTransactionHash(result.txHash)) txHash = result.txHash
      await persistSubmission(txHash)
      return result
    }),
    executeUcwContract: ucwHandlers.executeUcwContract && (async params => {
      phase = params.abiFunctionSignature?.startsWith('approve') ? 'approval' : 'spend'; signerEntered = true
      const result = await ucwHandlers.executeUcwContract!(params)
      if (isTransactionHash(result.txHash)) txHash = result.txHash
      await persistSubmission(txHash)
      return result
    }),
  }
  try {
    const config = getSessionKeyConfig(wallet, 'copilot')
    if (!config.isActive) {
      // A revoke/reset does not make previously submitted principal disappear.
      if (config.reservedUsdc === Infinity || (typeof localStorage !== 'undefined' && outstandingSpendMicros(readSessionSpendLedger(wallet)) > 0)) throw new Error('You have a pending transaction reserving part of your wallet budget. Please check or reconcile its status before starting another transaction.')
      return executeCopilotActionUnreserved(actionPayload, walletAddress, provider, onProgress, ucwHandlers, false, undefined, networkMode)
    }
    const data = actionPayload.data || {}
    const isLpDeposit = actionPayload.type === 'interactive_lp_deposit'
    const token = actionType === 'swap'
      ? String(data.fromToken || 'USDC')
      : actionType === 'send'
        ? String(data.tokenSymbol || data.token || 'USDC')
        : isLpDeposit
          ? String(data.tokenA || 'USDC')
          : 'USDC'
    const amount = isLpDeposit ? Number(data.amountA ?? data.amount) : Number(data.amount)
    let usd: number
    if (isLpDeposit) {
      const usdA = await valueTokenAmountUsd(token, amount)
      const usdB =
        data.lpMode === 'dual' && data.tokenB && Number(data.amountB) > 0
          ? await valueTokenAmountUsd(String(data.tokenB), Number(data.amountB))
          : 0
      usd = Number((usdA + usdB).toFixed(4))
    } else {
      usd = actionType === 'send' || actionType === 'swap' ? await valueTokenAmountUsd(token, amount) : amount
    }
    const fingerprint = JSON.stringify([actionType, token, data.toToken, data.amount, data.recipient || data.recipientAddress, data.fromChain, data.toChain, data.memo, data.slippageBps, data.minReceived, data.poolId, data.lpMode, data.amountA, data.amountB, data.minLpSharesRaw])
    id = `${actionPayload.draftId || fingerprint}:${actionPayload.revision || 1}`
    const prior = await admitSessionSpend(wallet, () => getSessionKeyConfig(wallet, 'copilot'), { id, actionType, amountMicros: spendMicros(usd), fingerprint, action: actionPayload })
    const pendingReceipt = (): InlineExecutionReceipt => ({ id: `rcpt_reservation_${id}`, actionType, title: 'Transaction Pending — Status Check Required', status: 'PENDING', txHash: prior.txHash || '', userOpHash: prior.userOpHash, reservationId: id, reservationWallet: wallet, gasUsdc: 0, timestamp: Date.now(), settlementLatencyMs: Date.now() - started, errorMessage: 'This transaction is already pending and holding reserved budget. No duplicate signature was requested.' })
    if (prior.state === 'committed' || prior.state === 'released') return prior.receipt || failedActionReceipt(actionType, 'Transaction Already Finalized', 'This transaction was already completed or canceled. Please start a new transaction.', started)
    if (!await claimSessionSpend(wallet, id)) return await reconcileCopilotReservation(wallet, id) || prior.receipt || pendingReceipt()
    claimed = true
    const actualProvider = provider || (typeof window !== 'undefined' ? (window as any).ethereum : undefined)
    const observedProvider = actualProvider && { request: async (params: any) => {
      if (['eth_sendTransaction', 'eth_sendRawTransaction', 'eth_signTransaction'].includes(params.method)) { signerEntered = true; phase = 'spend' }
      const result = await actualProvider.request(params)
      if (params.method === 'eth_sendTransaction' && isTransactionHash(result)) { txHash = result; await persistSubmission(txHash) }
      return result
    } }
    const receipt = await executeCopilotActionUnreserved(actionPayload, wallet, observedProvider,
      state => { if (state === 'broadcasting') signerEntered = true; onProgress?.(state) }, observedUcw, true,
      evidence => { signerEntered = true; phase = evidence.phase; txHash = evidence.txHash || txHash; userOpHash = evidence.userOpHash || userOpHash }, networkMode)
    let result: InlineExecutionReceipt = { ...receipt, reservationId: id, reservationWallet: wallet }
    const canceled = !txHash && !userOpHash && (isUserCanceled({ message: result.errorMessage || '' }) || result.status === 'CANCELED')
    const reverted = /confirmed.*reverted|swap reverted on arc|confirmed.*receipt.*revert|price moved beyond slippage|slippage tolerance|liquidity may be insufficient|approved minimum|execution reverted/i.test(result.errorMessage || '')
    const safePreflight = !signerEntered || (!txHash && !userOpHash && /slippage|price moved|insufficient|approved minimum|not submitted|no transaction|quote moved/i.test(result.errorMessage || '')) || (phase === 'approval' && /no swap|not submitted|no transaction|approved minimum/i.test(result.errorMessage || ''))
    if ((result.status === 'FAILED' || result.status === 'CANCELED') && !canceled && !reverted && !safePreflight && !result.fundsMoved) {
      result = { ...result, status: 'PENDING', title: 'Transaction Status Pending — Budget Reserved', txHash: result.txHash || txHash || '', userOpHash, errorMessage: result.errorMessage || 'The transaction status could not be confirmed yet. Please check its status before retrying so it is not sent twice.' }
    }
    await updateSessionSpend(wallet, id, { state: result.status === 'SUCCESS' || result.fundsMoved ? 'committed' : result.status === 'PENDING' ? 'pending' : 'released', receipt: result, txHash: result.txHash || txHash, userOpHash: result.userOpHash || userOpHash, phase })
    return result
  } catch (error) {
    const failed = failedActionReceipt(actionType, 'Session Budget Blocked', (error as Error).message, started)
    if (!id || !claimed) return failed
    const result: InlineExecutionReceipt = { ...failed, status: signerEntered && (!isUserCanceled(error) || Boolean(txHash || userOpHash)) ? 'PENDING' : 'FAILED', txHash: txHash || '', userOpHash, reservationId: id, reservationWallet: wallet }
    try {
      await updateSessionSpend(wallet, id, { state: result.status === 'PENDING' ? 'pending' : 'released', receipt: result, txHash, userOpHash, phase })
    } catch {
      // The pre-signing durable record remains held; never report a release that was not persisted.
      return { ...result, status: 'PENDING', title: 'Budget Journal Unavailable — Reservation Retained' }
    }
    return result
  }
}

/** Internal dispatcher; the exported gate owns all active-session accounting. */
async function executeCopilotActionUnreserved(
  actionPayload: CopilotActionPayload,
  walletAddress?: string,
  provider?: any,
  onProgress?: (state: ExecutionProgressState) => void,
  ucwHandlers?: CopilotUcwHandlers,
  budgetManaged = false,
  onSubmission?: (evidence: { txHash?: string; userOpHash?: string; phase: 'approval' | 'spend' }) => void,
  networkMode?: NetworkMode
): Promise<InlineExecutionReceipt> {
  const startTime = Date.now()
  const actType = actionPayload.type
  const activeMsca = getStoredMscaAddress()
  const activeWallet = walletAddress || activeMsca

  if (!activeWallet) {
    if (onProgress) onProgress('failed')
    return {
      id: `rcpt_err_${Date.now()}`,
      actionType: 'swap',
      title: 'Wallet Not Connected',
      status: 'FAILED',
      txHash: '',
      gasUsdc: 0,
      settlementLatencyMs: 0,
      timestamp: Date.now(),
      errorMessage: 'Please connect your wallet first (Passkey FaceID, Circle UCW or Web3 / MetaMask).',
    }
  }

  const effectiveMode: NetworkMode = networkMode ?? (IS_TESTNET ? 'testnet' : 'mainnet')
  if (!isCopilotActionAllowedInMode(actType, effectiveMode)) {
    if (onProgress) onProgress('failed')
    const actionTypeMapped: InlineExecutionReceipt['actionType'] =
      actType === 'interactive_swap' || actType === 'trade'
        ? 'swap'
        : actType === 'interactive_deposit' || actType === 'interactive_lp_deposit'
        ? 'deposit'
        : actType === 'interactive_lp_remove' || actType === 'interactive_vault_withdraw'
        ? 'withdraw'
        : actType === 'interactive_claim_fees'
        ? 'claim'
        : 'send'
    return failedActionReceipt(
      actionTypeMapped,
      'Network Not Enabled',
      'Mainnet execution is disabled until deployments and signing routes are verified.',
      startTime
    )
  }

  const sessionConfig = getSessionKeyConfig(activeWallet, 'copilot')

  const context: CopilotActionContext = {
    actionPayload,
    activeWallet,
    activeMsca,
    provider,
    onProgress,
    ucwHandlers,
    budgetManaged,
    networkMode,
    onSubmission,
    startTime,
  }

  // 1. REAL ON-CHAIN SWAP EXECUTION (Arc Testnet DEX Router)
  if (actType === 'interactive_swap' || actType === 'trade') {
    return executeCopilotSwapAction(context, sessionConfig)
  }

  // 2. YIELD VAULT DEPOSIT EXECUTION
  if (actType === 'interactive_deposit' || actType === 'view_pool') {
    return executeCopilotDepositAction(context, sessionConfig)
  }

  // 2b. AMM LP POOL DEPOSIT EXECUTION (1-Click Zap / Dual-Asset)
  if (actType === 'interactive_lp_deposit') {
    return executeCopilotLpDepositAction(context, sessionConfig)
  }

  // 2c. AMM LP POOL REMOVAL EXECUTION (removeLiquidity)
  if (actType === 'interactive_lp_remove') {
    return executeCopilotLpRemoveAction(context)
  }

  // 2c-2. YIELD VAULT WITHDRAWAL EXECUTION (redeemWithMinAssets)
  if (actType === 'interactive_vault_withdraw') {
    return executeCopilotVaultWithdrawAction(context)
  }

  // 2d. CLAIM ALL FEES / POOL HARVEST EXECUTION
  if (actType === 'interactive_claim_fees') {
    return executeCopilotClaimFeesAction(context)
  }

  // 3. REAL ON-CHAIN BRIDGE EXECUTION (Circle CCTP via AppKit)
  if (actType === 'interactive_bridge' || actType === 'bridge') {
    return executeCopilotBridgeAction(context, sessionConfig)
  }

  // 4. REAL ON-CHAIN TOKEN SEND EXECUTION
  if (actType === 'interactive_send' || actType === 'send') {
    return executeCopilotSendAction(context, sessionConfig)
  }

  // No executable branch matched this action type: never imply an on-chain transaction.
  if (onProgress) onProgress('failed')
  return failedActionReceipt(
    'send',
    actionPayload.title || 'Action Not Supported',
    `This action (${actType}) is not supported for direct execution. No transaction was sent.`,
    startTime
  )
}

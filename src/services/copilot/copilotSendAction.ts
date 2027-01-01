import { type Hex, encodeFunctionData, type Address, parseUnits } from 'viem'
import {
  COPILOT_SEND_DECIMALS,
  COPILOT_SEND_TOKENS,
  hasNativeEth,
  isValidEvmAddress,
  isUnsupportedCopilotToken,
  isZeroAddress,
  sendTokenOnNetwork,
  validateSendAmount,
  WBTC_UNSUPPORTED_MESSAGE,
} from '../../config/copilotTokens'
import { ARC_TOKENS } from '../../config/arcChain'
import { numberToExactDecimal } from '../../utils/copilotAmount'
import { resolveArcActualFeeUsdc } from '../arcGasService'
import { ARC_GAS_LIMITS } from '../../config/feeTiers'
import { estimateNativeGasReserveWei } from '../gasReserve'
import type { InlineExecutionReceipt } from '../../types/sessionKey'
import {
  verifySessionLimits,
  deductSessionSpend,
} from '../sessionKeyService'
import {
  fetchEnclaveUsdcBalance,
} from '../sessionEnclaveService'
import { autonomousSessionAccount, type AutonomousSessionConfig } from '../autonomousSession'
import { tokenAmountToUsd } from '../tokenPriceService'
import { createViemAdapter, sendToken } from '../sendService'
import { buildMemoCall, sendTokenWithMemo } from '../memoService'
import { walletSettingsService } from '../walletSettingsService'
import {
  sendModularUserOperation,
  createModularUsdcTransferCall,
} from '../modularWalletService'
import { POOL_CONTRACTS, ERC20_ABI } from '../../config/poolsConfig'
import { findNetworkKey, getActiveArcKey, getNetwork, IS_TESTNET, type NetworkMode } from '../../config/networks/networkRegistry'
import { getExplorerTxUrl } from '../../config/sendConfig'
import { isUcwMainnetConfigured } from '../../config/walletAuthPolicy'
import { isCircleUcwChain } from '../../utils/circleBlockchain'
import { getResilientPublicClient } from '../rpc'
import { addTransaction } from '../../utils/history'
import { formatCopilotError, isUserCanceled } from '../../utils/errorUtils'
import { logger } from '../../utils/logger'
import {
  type CopilotActionContext,
  failedActionReceipt,
  isPasskeyWalletContext,
  isTransactionHash,
  resolveCopilotToken,
  readArcSendBalance,
  tokenUnits,
  getVerifiedArcReceipt,
  verifyArcTokenTransferReceipt,
  verifyNativeTransfer,
} from './copilotCommon'
import { createSessionSigner, unconfirmedSessionSpend } from './sessionSpend'

const log = logger.createScope('copilotSendAction')

export async function executeCopilotSendAction(
  context: CopilotActionContext,
  sessionConfig: AutonomousSessionConfig
): Promise<InlineExecutionReceipt> {
  const {
    actionPayload,
    activeWallet,
    provider,
    onProgress,
    ucwHandlers,
    budgetManaged,
    onSubmission,
    startTime,
  } = context
  const data = actionPayload.data || {}

  const amount = Number(data.amount)
  const effectiveMode: NetworkMode = context.networkMode ?? (IS_TESTNET ? 'testnet' : 'mainnet')
  const isMainnetMode = effectiveMode === 'mainnet'
  const arcKey = getActiveArcKey(effectiveMode)
  const rawChain = String(data.chain || data.network || arcKey).trim()
  const sendChainKey = findNetworkKey(rawChain, effectiveMode) || ''
  const rawToken = data.tokenSymbol || data.token
  // Outside Arc a card for ETH moves native ETH; resolving it to WETH would send another token than the card shows.
  const knownToken = resolveCopilotToken(rawToken, 'USDC')
  const tokenSymbol = knownToken && rawToken ? sendTokenOnNetwork(String(rawToken), sendChainKey) : knownToken
  const recipient = String(data.recipient || data.recipientAddress || data.to || '').trim()
  const memo = String(data.memo || '').trim()
  const hasMemo = memo.length > 0

  if (!tokenSymbol) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('send', 'Unknown Token', 'The requested token is not recognized; no transaction was sent.', startTime)
  }
  if (isUnsupportedCopilotToken(tokenSymbol)) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('send', 'Unsupported Token', WBTC_UNSUPPORTED_MESSAGE, startTime)
  }
  if (tokenSymbol !== 'ETH' && !COPILOT_SEND_TOKENS.includes(tokenSymbol as any)) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('send', 'Unsupported Token', `${tokenSymbol} cannot be sent from the copilot.`, startTime)
  }
  const amountCheck = validateSendAmount(data.amount, tokenSymbol)
  if (!amountCheck.ok || amountCheck.normalized == null) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('send', 'Invalid Transfer Amount', amountCheck.error || 'Transfer amount is invalid.', startTime)
  }
  if (!isValidEvmAddress(recipient)) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('send', 'Invalid Recipient Address', 'Please specify a valid EVM wallet address.', startTime)
  }
  if (isZeroAddress(recipient)) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('send', 'Invalid Recipient Address', 'Transfers to the zero address are not allowed.', startTime)
  }
  if (recipient.toLowerCase() === activeWallet.toLowerCase()) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('send', 'Invalid Recipient Address', 'Transfers to your own wallet are not allowed.', startTime)
  }
  if (!recipient || !/^0x[a-fA-F0-9]{40}$/i.test(recipient)) {
    if (onProgress) onProgress('failed')
    return {
      id: `rcpt_err_${Date.now()}`,
      actionType: 'send',
      title: 'Invalid Recipient Address',
      status: 'FAILED',
      txHash: '',
      fromToken: tokenSymbol,
      amountIn: amount,
      gasUsdc: 0,
      settlementLatencyMs: Date.now() - startTime,
      timestamp: Date.now(),
      errorMessage: 'Please specify a valid EVM wallet address (e.g. 0x...).',
    }
  }

  const normalizedAmount = amountCheck.normalized
  const spendUsdc = tokenAmountToUsd(tokenSymbol, normalizedAmount)
  const sendNet = sendChainKey ? getNetwork(sendChainKey) : undefined
  const expectedTestnet = !isMainnetMode
  if (!sendNet || sendNet.testnet !== expectedTestnet || !sendNet.capabilities.send) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt(
      'send',
      'Network Not Supported',
      `${rawChain} is not supported for ${effectiveMode} transfers; no transaction was sent.`,
      startTime
    )
  }
  const isArcChain = sendChainKey === 'Arc' || sendChainKey === 'Arc_Testnet'
  if (hasMemo && !isArcChain) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt(
      'send',
      'Memo Not Supported',
      `On-chain memos are only supported on Arc chains (${sendNet.name} is unsupported); no transaction was sent.`,
      startTime
    )
  }
  const resolvedTokenAddress = (sendNet.tokens?.[tokenSymbol] ||
    (sendChainKey === 'Arc_Testnet' ? ARC_TOKENS[tokenSymbol as keyof typeof ARC_TOKENS] : undefined)) as Address | undefined
  const resolvedTokenDecimals = sendNet.tokenDecimals?.[tokenSymbol] ?? COPILOT_SEND_DECIMALS[tokenSymbol] ?? 6
  const isNativeEth = tokenSymbol === 'ETH' && hasNativeEth(sendChainKey)
  if (!resolvedTokenAddress && !isNativeEth) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt(
      'send',
      'Unsupported Token',
      `No ${sendNet.name} contract address is configured for ${tokenSymbol}.`,
      startTime
    )
  }
  const chainClient = getResilientPublicClient(sendChainKey)
  /** Native ETH also pays the network fee, so the amount alone is not enough. */
  const coversAmount = async (): Promise<boolean> => {
    const [balance, fee] = await Promise.all([
      readArcSendBalance(tokenSymbol, activeWallet, sendChainKey),
      isNativeEth ? estimateNativeGasReserveWei({ chainKey: sendChainKey, speedTier: 'fast', gasLimit: ARC_GAS_LIMITS.nativeTransfer }) : null,
    ])
    return balance >= parseUnits(numberToExactDecimal(normalizedAmount)!, resolvedTokenDecimals) + (fee?.reserveWei ?? 0n)
  }
  const insufficient = `Insufficient ${tokenSymbol} balance on ${sendNet.name}${isNativeEth ? ' for the amount and the network fee' : ''}; no transaction was sent.`
  /** The mined receipt and whether it proves this payment; no receipt while either cannot be read. */
  const readOutcome = async (hash: Hex, description: string) => {
    const receipt = await getVerifiedArcReceipt(hash, description, sendChainKey)
    if (receipt?.status !== 'success') return { receipt, isProven: false }
    if (!isNativeEth) {
      return { receipt, isProven: verifyArcTokenTransferReceipt(receipt, resolvedTokenAddress!, recipient, normalizedAmount, resolvedTokenDecimals, activeWallet) }
    }
    const isProven = await verifyNativeTransfer(hash, recipient, normalizedAmount, activeWallet, sendChainKey)
    return { receipt: isProven === undefined ? null : receipt, isProven: Boolean(isProven) }
  }

  // ── 0. AUTONOMOUS SESSION ENCLAVE DIRECT EXECUTION (ZERO-POPUP, ARC TESTNET ONLY) ──
  const ephemeralAccount = !isMainnetMode && sendChainKey === 'Arc_Testnet' ? autonomousSessionAccount(sessionConfig, activeWallet) : null
  if (ephemeralAccount && tokenSymbol === 'USDC') {
    const limitCheck = verifySessionLimits('send', spendUsdc, activeWallet, 'copilot')
    if (limitCheck.allowed || budgetManaged) {
      let enclaveBalance = 0
      try {
        enclaveBalance = await fetchEnclaveUsdcBalance(ephemeralAccount.address)
      } catch (balErr) {
        log.debug('Could not fetch enclave balance:', balErr)
      }

      if (enclaveBalance >= normalizedAmount) {
      if (onProgress) onProgress('routing')
      if (onProgress) onProgress('signing')
      if (onProgress) onProgress('broadcasting')

      const session = createSessionSigner(ephemeralAccount)
      try {
        const enclaveMemoCall = hasMemo
          ? buildMemoCall({
              tokenAddress: POOL_CONTRACTS.USDC as Address,
              decimals: 6,
              recipient,
              amount: numberToExactDecimal(normalizedAmount)!,
              memoText: memo,
            })
          : null

        const realTxHash = await session.spend(
          enclaveMemoCall
            ? {
                to: enclaveMemoCall.to,
                data: enclaveMemoCall.data,
              }
            : {
                to: POOL_CONTRACTS.USDC as Address,
                data: encodeFunctionData({
                  abi: ERC20_ABI,
                  functionName: 'transfer',
                  args: [recipient as Address, parseUnits(numberToExactDecimal(normalizedAmount)!, 6)],
                }),
              }
        )

        onSubmission?.({ txHash: realTxHash, phase: 'spend' })
        if (!isTransactionHash(realTxHash)) {
          if (onProgress) onProgress('failed')
          return failedActionReceipt('send', 'Transfer Not Confirmed', 'Ephemeral session key did not return a valid transaction hash.', startTime)
        }

        const receipt = await getVerifiedArcReceipt(realTxHash as Hex, 'Copilot autonomous enclave transfer')
        if (!receipt) {
          if (onProgress) onProgress('pending')
          return {
            id: `rcpt_pending_${Date.now()}`,
            actionType: 'send',
            title: 'Autonomous Transfer Submitted — Pending',
            status: 'PENDING',
            txHash: realTxHash,
            fromToken: tokenSymbol,
            amountIn: normalizedAmount,
            recipient,
            gasUsdc: 0,
            settlementLatencyMs: Date.now() - startTime,
            timestamp: Date.now(),
          }
        }

        if (receipt.status !== 'success') {
          if (onProgress) onProgress('failed')
          return failedActionReceipt('send', 'Transfer Reverted', 'Autonomous transfer reverted on Arc Testnet.', startTime)
        }

        const transferProof = verifyArcTokenTransferReceipt(
          receipt,
          ARC_TOKENS.USDC,
          recipient,
          normalizedAmount,
          6,
          ephemeralAccount.address
        )
        if (!transferProof) {
          if (onProgress) onProgress('failed')
          return failedActionReceipt('send', 'Transfer Not Verified', 'Receipt did not contain a matching Transfer event from session enclave.', startTime)
        }

        const fee = await resolveArcActualFeeUsdc(realTxHash)
        const durationMs = Date.now() - startTime
        if (!budgetManaged) deductSessionSpend(tokenAmountToUsd(tokenSymbol, normalizedAmount), activeWallet, 'copilot')

        addTransaction({
          type: 'send',
          txHash: realTxHash,
          amount: numberToExactDecimal(normalizedAmount)!,
          tokenSymbol: 'USDC',
          sourceChain: 'Arc_Testnet',
          recipient,
          userAddress: activeWallet,
          status: 'success',
          ...(enclaveMemoCall && { memo, memoId: enclaveMemoCall.memoId }),
        })

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('arcis_portfolio_updated'))
        }

        if (onProgress) onProgress('confirmed')

        return {
          id: `rcpt_${Date.now()}`,
          actionType: 'send',
          title: 'Send Completed Successfully',
          subtitle: 'Executed via Session Key (Zero-Popup)',
          status: 'SUCCESS',
          txHash: realTxHash,
          fromToken: tokenSymbol,
          amountIn: normalizedAmount,
          recipient,
          memo,
          gasUsdc: fee.feeUsdc ?? 0,
          actualGasUsdc: fee.feeUsdc,
          baseFeeUsdc: fee.baseFeeUsdcExact,
          priorityFeeUsdc: fee.priorityFeeUsdcExact,
          settlementLatencyMs: durationMs,
          timestamp: Date.now(),
        }
      } catch (enclaveErr: any) {
        if (session.spendHash) {
          log.error('Autonomous send failed after it was submitted; not falling back to the wallet:', enclaveErr)
          onProgress?.('pending')
          return unconfirmedSessionSpend({ actionType: 'send', txHash: session.spendHash, fromToken: tokenSymbol, amountIn: normalizedAmount, recipient }, startTime)
        }
        log.warn('Autonomous enclave send error, falling back to connected provider:', enclaveErr)
      }
    }
  }
}

  if (ucwHandlers?.authSource === 'ucw') {
    if (isMainnetMode && !isUcwMainnetConfigured()) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Circle UCW Unavailable', 'Circle UCW Mainnet is not configured; no fallback signer was used.', startTime)
    }
    if (!ucwHandlers.executeUcwTransfer || !isCircleUcwChain(sendChainKey)) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Circle UCW Unavailable', `Circle UCW transfer handler is unavailable for ${sendNet.name}; no fallback signer was used.`, startTime)
    }
    if (memo) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Memo Not Supported', 'Memos cannot be attached to Circle UCW transfers; no transaction was sent.', startTime)
    }
    try {
      if (!(await coversAmount())) {
        if (onProgress) onProgress('failed')
        return failedActionReceipt('send', 'Insufficient Balance', insufficient, startTime)
      }
    } catch {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Balance Unavailable', `Could not verify the ${tokenSymbol} balance on ${sendNet.name}; no transaction was sent.`, startTime)
    }

    if (onProgress) onProgress('routing')
    // Circle takes an empty address as the network's own coin.
    const tokenAddress = isNativeEth || (isArcChain && tokenSymbol === 'USDC') ? '' : resolvedTokenAddress
    const transfer = await ucwHandlers.executeUcwTransfer({
      destinationAddress: recipient,
      amount: numberToExactDecimal(normalizedAmount)!,
      tokenSymbol,
      tokenAddress,
      blockchain: sendNet.circleBlockchain || (isMainnetMode ? 'ARC' : 'ARC-TESTNET'),
    })
    if (!transfer.success) throw new Error(transfer.error || 'Circle UCW transfer challenge failed.')
    if (!isTransactionHash(transfer.txHash)) {
      if (onProgress) onProgress('pending')
      return {
        id: `rcpt_pending_${Date.now()}`, actionType: 'send', title: 'Transfer Submitted — Confirmation Pending',
        status: 'PENDING', txHash: '', fromChain: sendChainKey, networkMode: effectiveMode, fromToken: tokenSymbol, amountIn: normalizedAmount, recipient, gasUsdc: 0,
        settlementLatencyMs: Date.now() - startTime, timestamp: Date.now(),
        errorMessage: 'Circle accepted the challenge, but no valid transaction hash is available yet.',
      }
    }
    if (onProgress) onProgress('broadcasting')
    const { receipt, isProven: transferProof } = await readOutcome(transfer.txHash, 'Copilot UCW transfer')
    if (!receipt) {
      if (onProgress) onProgress('pending')
      return {
        id: `rcpt_pending_${Date.now()}`, actionType: 'send', title: 'Transfer Submitted — Confirmation Pending',
        status: 'PENDING', txHash: transfer.txHash, fromChain: sendChainKey, networkMode: effectiveMode, fromToken: tokenSymbol, amountIn: normalizedAmount, recipient, gasUsdc: 0,
        settlementLatencyMs: Date.now() - startTime, timestamp: Date.now(),
        errorMessage: 'The transaction is awaiting a successful on-chain receipt.',
      }
    }
    if (receipt.status !== 'success') {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Transfer Reverted', `The confirmed ${sendNet.name} transfer transaction reverted; no success history or session spend was recorded.`, startTime)
    }
    if (!transferProof) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Transfer Not Verified', 'The mined transaction does not match this sender, recipient, token, and amount; no success history or session spend was recorded.', startTime)
    }
    const fee = isArcChain ? await resolveArcActualFeeUsdc(transfer.txHash, chainClient) : { feeUsdc: null, baseFeeUsdcExact: null, priorityFeeUsdcExact: null }
    addTransaction({ type: 'send', txHash: transfer.txHash, amount: numberToExactDecimal(normalizedAmount)!, tokenSymbol, sourceChain: sendChainKey, recipient, userAddress: activeWallet, status: 'success', networkMode: effectiveMode })
    if (onProgress) onProgress('confirmed')
    return {
      id: `rcpt_${Date.now()}`, actionType: 'send', title: 'Transfer Completed Successfully', status: 'SUCCESS',
      txHash: transfer.txHash, explorerUrl: getExplorerTxUrl(sendChainKey, transfer.txHash, effectiveMode),
      fromChain: sendChainKey, fromToken: tokenSymbol, amountIn: normalizedAmount, recipient, networkMode: effectiveMode,
      gasUsdc: fee.feeUsdc ?? 0, actualGasUsdc: fee.feeUsdc,
      baseFeeUsdc: fee.baseFeeUsdcExact, priorityFeeUsdc: fee.priorityFeeUsdcExact,
      settlementLatencyMs: Date.now() - startTime, timestamp: Date.now(),
    }
  }

  const isPasskeyMode = !isMainnetMode && isPasskeyWalletContext(context)
  if (isPasskeyMode && !isArcChain) {
    // The smart account exists on Arc only; going on would spend there what the card shows on another network.
    if (onProgress) onProgress('failed')
    return failedActionReceipt('send', 'Network Not Supported', `A passkey wallet can only send on Arc, not on ${sendNet.name}; no transaction was sent.`, startTime)
  }
  if (isPasskeyMode) {
    if (onProgress) onProgress('routing')

    if (onProgress) onProgress('signing')
    if (onProgress) onProgress('broadcasting')

    const tokenContractAddress = ARC_TOKENS[tokenSymbol as keyof typeof ARC_TOKENS] as Address | undefined
    const tokenAddress = tokenSymbol === 'USDC' ? '' : tokenContractAddress
    if ((tokenSymbol !== 'USDC' && !tokenAddress) || (hasMemo && !tokenContractAddress)) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Unsupported Token', `No Arc Testnet contract address is configured for ${tokenSymbol}.`, startTime)
    }
    const passkeyMemoCall = hasMemo && tokenContractAddress
      ? buildMemoCall({
          tokenAddress: tokenContractAddress,
          decimals: COPILOT_SEND_DECIMALS[tokenSymbol] ?? 6,
          recipient,
          amount: numberToExactDecimal(normalizedAmount)!,
          memoText: memo,
        })
      : null
    let realTxHash = ''
    if (!realTxHash) {
      // Modular UserOp with Paymaster
      const call = passkeyMemoCall
        ? { to: passkeyMemoCall.to, data: passkeyMemoCall.data }
        : tokenSymbol === 'USDC'
          ? createModularUsdcTransferCall(recipient as Hex, normalizedAmount)
          : {
              to: tokenAddress as Hex,
              data: encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [recipient as Hex, tokenUnits(normalizedAmount, tokenSymbol)] }),
            }
      const userOpRes = await sendModularUserOperation({
        calls: [call],
        paymaster: true,
      })
      onSubmission?.({ txHash: userOpRes.txHash, userOpHash: userOpRes.userOpHash, phase: 'spend' })
      if (!userOpRes.success || !userOpRes.txHash) {
        throw new Error(userOpRes.error || 'Transfer could not be confirmed on Arc Testnet.')
      }
      realTxHash = userOpRes.txHash
    }

    if (!isTransactionHash(realTxHash)) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Transfer Not Confirmed', 'No valid transaction hash was returned; refusing to report success.', startTime)
    }
    const receipt = await getVerifiedArcReceipt(realTxHash as Hex, 'Copilot passkey transfer')
    if (!receipt) {
      if (onProgress) onProgress('pending')
      return { id: `rcpt_pending_${Date.now()}`, actionType: 'send', title: 'Transfer Submitted — Confirmation Pending', status: 'PENDING', txHash: realTxHash, fromToken: tokenSymbol, amountIn: normalizedAmount, recipient, gasUsdc: 0, settlementLatencyMs: Date.now() - startTime, timestamp: Date.now() }
    }
    if (receipt.status !== 'success') {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Transfer Reverted', 'The confirmed Arc transfer transaction reverted; no success history or session spend was recorded.', startTime)
    }
    const transferProof = verifyArcTokenTransferReceipt(receipt, ARC_TOKENS[tokenSymbol as keyof typeof ARC_TOKENS], recipient, normalizedAmount, COPILOT_SEND_DECIMALS[tokenSymbol], activeWallet)
    if (!transferProof) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Transfer Not Verified', 'The mined transaction does not match this sender, recipient, token, and amount; no success history or session spend was recorded.', startTime)
    }
    const fee = await resolveArcActualFeeUsdc(realTxHash)
    const durationMs = Date.now() - startTime

    addTransaction({
      type: 'send',
      txHash: realTxHash,
      amount: numberToExactDecimal(normalizedAmount)!,
      tokenSymbol,
      sourceChain: 'Arc_Testnet',
      recipient,
      userAddress: activeWallet,
      status: 'success',
      ...(passkeyMemoCall && { memo, memoId: passkeyMemoCall.memoId }),
    })

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('arcis_portfolio_updated'))
    }

    if (onProgress) onProgress('confirmed')

    return {
      id: `rcpt_${Date.now()}`,
      actionType: 'send',
      title: `Send Completed Successfully`,
      status: 'SUCCESS',
      txHash: realTxHash,
      fromToken: tokenSymbol,
      amountIn: normalizedAmount,
      recipient,
      memo: hasMemo ? memo : undefined,
      gasUsdc: fee.feeUsdc ?? 0,
      actualGasUsdc: fee.feeUsdc,
      baseFeeUsdc: fee.baseFeeUsdcExact,
      priorityFeeUsdc: fee.priorityFeeUsdcExact,
      settlementLatencyMs: durationMs,
      timestamp: Date.now(),
    }
  }

  // Viem / Browser Wallet Provider Fallback
  let sourceAdapter: any
  const effectiveProvider = provider || (typeof window !== 'undefined' && (window as any).ethereum ? (window as any).ethereum : null)

  if (effectiveProvider) {
    sourceAdapter = await createViemAdapter(effectiveProvider)
  } else {
    if (onProgress) onProgress('failed')
    return {
      id: `rcpt_err_${Date.now()}`,
      actionType: 'send',
      title: `Send Failed`,
      status: 'FAILED',
      txHash: '',
      fromToken: tokenSymbol,
      amountIn: amount,
      recipient,
      gasUsdc: 0,
      settlementLatencyMs: Date.now() - startTime,
      timestamp: Date.now(),
      errorMessage: 'Unable to initialize transaction adapter. Please connect your wallet.',
    }
  }

  try {
    if (!(await coversAmount())) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Insufficient Balance', insufficient, startTime)
    }
  } catch {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('send', 'Balance Unavailable', `Could not verify the ${tokenSymbol} balance on ${sendNet.name}; no transaction was sent.`, startTime)
  }

  try {
    if (onProgress) onProgress('routing')
    if (onProgress) onProgress('signing')
    if (onProgress) onProgress('broadcasting')

    let realTxHash = ''
    let eoaMemoId: string | undefined
    let eoaMemoIndex: number | undefined

    if (hasMemo) {
      const speedTier = walletSettingsService.getCopilotSpeedTier(activeWallet)
      const memoRes = await sendTokenWithMemo(effectiveProvider, {
        tokenAddress: resolvedTokenAddress!,
        decimals: resolvedTokenDecimals,
        recipient,
        amount: numberToExactDecimal(normalizedAmount)!,
        memoText: memo,
        tier: speedTier,
        mode: effectiveMode,
      })
      realTxHash = memoRes.txHash
      eoaMemoId = memoRes.memoId
      eoaMemoIndex = memoRes.memoIndex !== undefined ? Number(memoRes.memoIndex) : undefined
    } else {
      const sendRes = await sendToken(
        effectiveProvider,
        sendChainKey,
        tokenSymbol,
        recipient,
        numberToExactDecimal(normalizedAmount)!
      )
      realTxHash = (sendRes as any)?.txHash || (sendRes as any)?.transactionHash || ''
    }

    onSubmission?.({ txHash: realTxHash, phase: 'spend' })
    if (!isTransactionHash(realTxHash)) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Transfer Not Confirmed', 'Send service did not return a valid transaction hash.', startTime)
    }
    const { receipt, isProven: transferProof } = await readOutcome(realTxHash as Hex, 'Copilot EOA transfer')
    if (!receipt) {
      if (onProgress) onProgress('pending')
      return { id: `rcpt_pending_${Date.now()}`, actionType: 'send', title: 'Transfer Submitted — Confirmation Pending', status: 'PENDING', txHash: realTxHash, fromChain: sendChainKey, networkMode: effectiveMode, fromToken: tokenSymbol, amountIn: normalizedAmount, recipient, gasUsdc: 0, settlementLatencyMs: Date.now() - startTime, timestamp: Date.now() }
    }
    if (receipt.status !== 'success') {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Transfer Reverted', `The confirmed ${sendNet.name} transfer transaction reverted; no success history or session spend was recorded.`, startTime)
    }
    if (!transferProof) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('send', 'Transfer Not Verified', 'The mined transaction does not match this sender, recipient, token, and amount; no success history or session spend was recorded.', startTime)
    }
    const fee = isArcChain ? await resolveArcActualFeeUsdc(realTxHash, chainClient) : { feeUsdc: null, baseFeeUsdcExact: null, priorityFeeUsdcExact: null }
    const durationMs = Date.now() - startTime

    addTransaction({
      type: 'send',
      txHash: realTxHash,
      amount: numberToExactDecimal(normalizedAmount)!,
      tokenSymbol,
      sourceChain: sendChainKey,
      recipient,
      userAddress: activeWallet,
      status: 'success',
      networkMode: effectiveMode,
      ...(hasMemo && {
        memo,
        ...(eoaMemoId && { memoId: eoaMemoId }),
        ...(eoaMemoIndex !== undefined && { memoIndex: eoaMemoIndex }),
      }),
    })

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('arcis_portfolio_updated'))
    }

    if (onProgress) onProgress('confirmed')

    return {
      id: `rcpt_${Date.now()}`,
      actionType: 'send',
      title: `Send Completed Successfully`,
      status: 'SUCCESS',
      txHash: realTxHash,
      explorerUrl: getExplorerTxUrl(sendChainKey, realTxHash, effectiveMode),
      fromChain: sendChainKey,
      networkMode: effectiveMode,
      fromToken: tokenSymbol,
      amountIn: normalizedAmount,
      recipient,
      memo: hasMemo ? memo : undefined,
      gasUsdc: fee.feeUsdc ?? 0,
      actualGasUsdc: fee.feeUsdc,
      baseFeeUsdc: fee.baseFeeUsdcExact,
      priorityFeeUsdc: fee.priorityFeeUsdcExact,
      settlementLatencyMs: durationMs,
      timestamp: Date.now(),
    }
  } catch (err: any) {
    console.error('[copilotExecutionService] Send error:', err)
    if (onProgress) onProgress('failed')
    const cleanErr = formatCopilotError(err)
    const isCanceled = cleanErr.isCanceled || isUserCanceled(err) || err?.isCanceled === true
    return {
      id: `rcpt_err_${Date.now()}`,
      actionType: 'send',
      title: isCanceled ? 'Send Canceled' : (cleanErr.title || `Send Failed`),
      status: isCanceled ? 'CANCELED' : 'FAILED',
      txHash: '',
      fromToken: tokenSymbol,
      amountIn: amount,
      recipient,
      gasUsdc: 0,
      settlementLatencyMs: Date.now() - startTime,
      timestamp: Date.now(),
      errorMessage: cleanErr.message || err.message || 'Transfer transaction failed.',
    }
  }
}

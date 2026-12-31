import { parseUnits } from 'viem'
import { numberToExactDecimal } from '../../utils/copilotAmount'
import { getChainDisplayName } from '../../config/chainMeta'
import { isBridgeRouteSupported } from '../../config/bridgeRouteMatrix'
import {
  findNetworkKey,
  getNetwork,
  IS_TESTNET,
  type NetworkMode,
} from '../../config/networks/networkRegistry'
import { getExplorerTxUrl } from '../../config/sendConfig'
import { isCircleUcwChain } from '../../utils/circleBlockchain'
import { formatFeeDecimals } from '../../utils/tokenUtils'
import { addTransaction } from '../../utils/history'
import { formatCopilotError, isUserCanceled } from '../../utils/errorUtils'
import { logger } from '../../utils/logger'
import type { InlineExecutionReceipt } from '../../types/sessionKey'
import { createHeadlessSessionAdapter, createViemAdapter } from '../sendService'
import { verifySessionLimits } from '../sessionKeyService'
import {
  getEphemeralSessionAccount,
  getEphemeralSessionPrivateKey,
  fetchEnclaveUsdcBalance,
} from '../sessionEnclaveService'
import { executeBridge } from '../bridgeService'
import { pollCctpDestinationTx, executeUcwBridgeTransfer } from '../bridgeUcwService'
import {
  type CopilotActionContext,
  failedActionReceipt,
  isPositiveTokenAmount,
  isTransactionHash,
  readArcSendBalance,
} from './copilotCommon'
import { readCopilotBridgeCosts, walletBridgeFees } from './copilotBridgeCosts'

const log = logger.createScope('copilotBridgeAction')
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/

export async function executeCopilotBridgeAction(
  context: CopilotActionContext,
  sessionConfig: { isActive: boolean }
): Promise<InlineExecutionReceipt> {
  const {
    actionPayload,
    activeWallet,
    provider,
    onProgress,
    ucwHandlers,
    budgetManaged,
    startTime,
  } = context
  const data = actionPayload.data || {}

  const rawToken = String(data.tokenSymbol || data.token || data.fromToken || '').trim()
  if (rawToken && rawToken.toUpperCase() !== 'USDC') {
    if (onProgress) onProgress('failed')
    return failedActionReceipt(
      'bridge',
      'Unsupported Bridge Asset',
      `Ask Arco supports bridging for USDC only. To bridge ${rawToken}, please use the manual Bridge tab in the navigation menu.`,
      startTime
    )
  }

  const amount = Number(data.amount)
  if (!isPositiveTokenAmount(amount, 6)) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('bridge', 'Invalid Bridge Amount', 'Bridge amount must be greater than zero and have at most 6 decimal places.', startTime)
  }
  const effectiveMode: NetworkMode = context.networkMode ?? (IS_TESTNET ? 'testnet' : 'mainnet')
  const isMainnetMode = effectiveMode === 'mainnet'
  const defaultSource = isMainnetMode ? 'Arc' : 'Arc Testnet'
  const defaultDest = isMainnetMode ? 'Base' : 'Ethereum Sepolia'
  const arcKeyForMode = isMainnetMode ? 'Arc' : 'Arc_Testnet'

  const rawFromChain = String(data.fromChain || defaultSource).trim()
  const sourceChainKey = findNetworkKey(rawFromChain, effectiveMode) || ''
  const rawToChain = String(
    data.toChain || (sourceChainKey === arcKeyForMode ? defaultDest : defaultSource)
  ).trim()
  const destChainKey = findNetworkKey(rawToChain, effectiveMode) || ''
  const fromDisplayName = sourceChainKey ? getChainDisplayName(sourceChainKey) : rawFromChain
  const toDisplayName = destChainKey ? getChainDisplayName(destChainKey) : rawToChain
  const bridgeRecipient = String(data.recipient || activeWallet).trim()
  if (!EVM_ADDRESS_RE.test(bridgeRecipient)) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt(
      'bridge',
      'Invalid Bridge Recipient',
      'A valid 20-byte EVM recipient address (0x...) is required; no transaction was sent.',
      startTime
    )
  }

  const srcNet = getNetwork(sourceChainKey)
  const destNet = getNetwork(destChainKey)
  const expectedTestnet = !isMainnetMode
  if (
    !srcNet ||
    !destNet ||
    srcNet.testnet !== expectedTestnet ||
    destNet.testnet !== expectedTestnet ||
    !isBridgeRouteSupported('USDC', sourceChainKey, destChainKey)
  ) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt(
      'bridge',
      'Route Not Supported',
      `USDC cannot be bridged from ${fromDisplayName} to ${toDisplayName} in this app. No transaction was sent.`,
      startTime
    )
  }

  // The platform fee and, on Arc, the gas are paid in USDC too, so whoever pays must hold the total.
  const costs = await readCopilotBridgeCosts(amount, sourceChainKey, effectiveMode)
  const { amountUnits, decimals: usdcDecimals, feeRecipient, platformFeeAmount } = costs

  // ── 0. AUTONOMOUS SESSION ENCLAVE EXECUTION (ZERO-POPUP, ARC TESTNET SOURCE) ──
  // When the user has an active, funded Session Enclave on Arc Testnet, bridge directly
  // from the enclave via the headless Viem adapter so MetaMask does not pop up.
  let sourceAdapter: any = null
  if (sourceChainKey === 'Arc_Testnet') {
    const ephemeralAccount = getEphemeralSessionAccount(activeWallet, 'copilot')
    const ephemeralKey = ephemeralAccount
      ? getEphemeralSessionPrivateKey(activeWallet, 'copilot', ephemeralAccount.address)
      : null
    if (ephemeralAccount && ephemeralKey) {
      const limitCheck = verifySessionLimits('bridge', amount, activeWallet, 'copilot')
      if (limitCheck.allowed || budgetManaged) {
        let enclaveBalance = 0
        try {
          enclaveBalance = await fetchEnclaveUsdcBalance(ephemeralAccount.address)
        } catch (balErr) {
          log.debug('Could not fetch enclave balance for bridge:', balErr)
        }
        if (parseUnits(enclaveBalance.toFixed(usdcDecimals), usdcDecimals) >= amountUnits + costs.platformFeeUnits + costs.gasUnits) {
          sourceAdapter = createHeadlessSessionAdapter(ephemeralKey)
        }
      }
    }
  }

  // The connected wallet pays: check its balance on the source chain before asking for any signature.
  if (!sourceAdapter) {
    let balance: bigint
    try {
      balance = await readArcSendBalance('USDC', activeWallet, sourceChainKey)
    } catch (balErr) {
      log.warn(`USDC balance on ${sourceChainKey} is unavailable:`, balErr)
      if (onProgress) onProgress('failed')
      return failedActionReceipt('bridge', 'Balance Unavailable', `Could not verify the USDC balance on ${srcNet.name}; no transaction was sent.`, startTime)
    }
    const fees = walletBridgeFees(costs, ucwHandlers?.authSource === 'ucw')
    if (balance >= amountUnits && balance < amountUnits + fees.units) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('bridge', 'Insufficient Balance', `The ${fees.text} must be paid on top of the amount, and the USDC balance on ${srcNet.name} does not cover it all; no transaction was sent.`, startTime)
    }
    if (balance < amountUnits) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('bridge', 'Insufficient Balance', `Insufficient USDC balance on ${srcNet.name}; no transaction was sent.`, startTime)
    }
  }

  if (!sourceAdapter && ucwHandlers?.authSource === 'ucw') {
    if (!ucwHandlers.executeUcwContract || !isCircleUcwChain(sourceChainKey)) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt(
        'bridge',
        'Circle UCW Bridge Unavailable',
        `UCW bridge requires its contract challenge handler and a Circle UCW-supported source chain (${fromDisplayName} is unsupported); no fallback signer was used.`,
        startTime
      )
    }
    try {
      const result = await executeUcwBridgeTransfer({
        amount: numberToExactDecimal(amount)!, sourceChain: sourceChainKey, destChain: destChainKey,
        recipientAddress: bridgeRecipient, connectedAddress: activeWallet,
        mode: effectiveMode,
        executeUcwContract: ucwHandlers.executeUcwContract,
        resolveChallengeTx: ucwHandlers.pollChallengeTx,
        onStepProgress: (step) => {
          if (step === 'approving') onProgress?.('signing')
          else if (step === 'burning') onProgress?.('broadcasting')
          else if (step === 'completed') onProgress?.('pending')
        },
      })
      if (!isTransactionHash(result.burnTxHash)) {
        if (onProgress) onProgress('pending')
        return {
          id: `rcpt_pending_${Date.now()}`, actionType: 'bridge', title: 'Bridge Submitted — Source Transaction Pending',
          status: 'PENDING', txHash: '', fromChain: fromDisplayName, toChain: toDisplayName, networkMode: effectiveMode, amountIn: amount, recipient: bridgeRecipient,
          gasUsdc: 0, settlementLatencyMs: Date.now() - startTime, timestamp: Date.now(),
          errorMessage: 'Circle UCW accepted the challenge but no valid source transaction hash is available yet.',
        }
      }
      if (onProgress) onProgress('pending')
      return {
        id: `rcpt_pending_${Date.now()}`,
        actionType: 'bridge',
        title: 'Source Burn Confirmed but Destination Mint Pending.',
        subtitle: 'The burn transaction has been confirmed on the source network, while the mint process on the destination network is currently in progress via Circle CCTP.',
        status: 'PENDING',
        txHash: result.burnTxHash,
        sourceTxHash: result.burnTxHash,
        explorerUrl: result.sourceExplorerUrl,
        fromChain: fromDisplayName,
        toChain: toDisplayName,
        networkMode: effectiveMode,
        amountIn: amount,
        recipient: bridgeRecipient,
        gasUsdc: 0,
        settlementLatencyMs: Date.now() - startTime,
        timestamp: Date.now(),
        errorMessage: 'The burn transaction has been confirmed on the source network, while the mint process on the destination network is currently in progress via Circle CCTP.',
      }
    } catch (error: any) {
      if (onProgress) onProgress('failed')
      const cleanError = formatCopilotError(error)
      return failedActionReceipt('bridge', cleanError.title || 'Bridge Failed', cleanError.message || error.message, startTime)
    }
  }

  if (!sourceAdapter) {
    const effectiveProvider = provider || (typeof window !== 'undefined' && (window as any).ethereum ? (window as any).ethereum : null)

    if (effectiveProvider) {
      sourceAdapter = await createViemAdapter(effectiveProvider)
    } else {
      if (onProgress) onProgress('failed')
      return {
        id: `rcpt_err_${Date.now()}`,
        actionType: 'bridge',
        title: `Bridge Failed: ${amount} USDC`,
        status: 'FAILED',
        txHash: '',
        fromChain: fromDisplayName,
        toChain: toDisplayName,
        amountIn: amount,
        gasUsdc: 0,
        settlementLatencyMs: Date.now() - startTime,
        timestamp: Date.now(),
        errorMessage: 'Could not initialize the bridge adapter. Please connect your Web3 wallet (MetaMask/Rainbow).',
      }
    }
  }

  try {
    if (onProgress) onProgress('routing')

    const result: any = await executeBridge(
      {
        fromChain: sourceChainKey,
        toChain: destChainKey,
        amount: numberToExactDecimal(amount)!,
        sourceAdapter,
        recipientAddress: bridgeRecipient,
        useForwarder: true,
        transferSpeed: 'FAST',
        ...(platformFeeAmount > 0 && {
          customFee: {
            value: formatFeeDecimals(platformFeeAmount),
            recipientAddress: feeRecipient,
          },
        }),
      },
      (step) => {
        if (step.name === 'approve' || step.name === 'approveFee') {
          if (onProgress) onProgress('signing')
        } else if (step.name === 'burn' || step.name === 'transfer') {
          if (onProgress) onProgress('broadcasting')
        } else if (step.name === 'fetchAttestation') {
          if (onProgress) onProgress('routing')
        } else if (step.name === 'mint' || step.name === 'forward') {
          if (onProgress) onProgress('broadcasting')
        }
      }
    )

    if (!result || result.state === 'error' || result.status === 'error' || result.status === 'failed') {
      const errorStep = result?.steps?.find((s: any) => s.state === 'error' || s.errorMessage || s.error)
      const errorMsg = errorStep?.errorMessage || errorStep?.error?.message || result?.errorMessage || result?.error?.message || 'CCTP Bridge transfer failed.'
      throw new Error(typeof errorMsg === 'string' ? errorMsg : JSON.stringify(errorMsg))
    }

    const mintTxHash =
      result?.mintTxHash ||
      result?.forwardTxHash ||
      result?.steps?.find((s: any) => s.name === 'mint' || s.name === 'forward')?.txHash ||
      result?.steps?.find((s: any) => s.name === 'mint' || s.name === 'forward')?.data?.forwardTxHash
    const burnTxHash =
      result?.burnTxHash ||
      result?.transferTxHash ||
      result?.txHash ||
      result?.steps?.find((s: any) => s.name === 'burn' || s.name === 'transfer')?.txHash
    const sourceHash = isTransactionHash(burnTxHash) ? burnTxHash : ''
    const destinationHash = isTransactionHash(mintTxHash) ? mintTxHash : ''
    if (!sourceHash && !destinationHash) {
      throw new Error('Bridge result did not include a valid source or destination transaction hash.')
    }
    if (!destinationHash) {
      if (sourceHash) {
        addTransaction({ type: 'bridge', txHash: sourceHash, amount: numberToExactDecimal(amount)!, tokenSymbol: 'USDC', sourceChain: sourceChainKey, destChain: destChainKey, recipient: bridgeRecipient, userAddress: activeWallet, status: 'pending', networkMode: effectiveMode })
      }
      if (onProgress) onProgress('pending')
      return {
        id: `rcpt_pending_${Date.now()}`,
        actionType: 'bridge',
        title: 'Source Burn Confirmed but Destination Mint Pending.',
        subtitle: 'The burn transaction has been confirmed on the source network, while the mint process on the destination network is currently in progress via Circle CCTP.',
        status: 'PENDING',
        txHash: sourceHash,
        sourceTxHash: sourceHash,
        explorerUrl: sourceHash ? getExplorerTxUrl(sourceChainKey, sourceHash, effectiveMode) : undefined,
        fromChain: fromDisplayName,
        toChain: toDisplayName,
        networkMode: effectiveMode,
        amountIn: amount,
        recipient: bridgeRecipient,
        gasUsdc: 0,
        settlementLatencyMs: Date.now() - startTime,
        timestamp: Date.now(),
        errorMessage: 'The burn transaction has been confirmed on the source network, while the mint process on the destination network is currently in progress via Circle CCTP.',
      }
    }
    const destinationSettlement = await pollCctpDestinationTx({
      sourceChain: sourceChainKey,
      destChain: destChainKey,
      burnTxHash: sourceHash,
      recipientAddress: bridgeRecipient,
      amount: numberToExactDecimal(amount)!,
      maxAttempts: 1,
      intervalMs: 0,
    })
    if (
      destinationSettlement.status !== 'confirmed' ||
      destinationSettlement.destTxHash?.toLowerCase() !== destinationHash.toLowerCase()
    ) {
      if (sourceHash) addTransaction({ type: 'bridge', txHash: sourceHash, amount: numberToExactDecimal(amount)!, tokenSymbol: 'USDC', sourceChain: sourceChainKey, destChain: destChainKey, recipient: bridgeRecipient, userAddress: activeWallet, status: 'pending', networkMode: effectiveMode })
      if (onProgress) onProgress('pending')
      return {
        id: `rcpt_pending_${Date.now()}`,
        actionType: 'bridge',
        title: 'Source Burn Confirmed but Destination Mint Pending.',
        subtitle: 'The burn transaction has been confirmed on the source network, while the mint process on the destination network is currently in progress via Circle CCTP.',
        status: 'PENDING',
        txHash: sourceHash,
        sourceTxHash: sourceHash,
        explorerUrl: sourceHash ? getExplorerTxUrl(sourceChainKey, sourceHash, effectiveMode) : undefined,
        fromChain: fromDisplayName,
        toChain: toDisplayName,
        networkMode: effectiveMode,
        amountIn: amount,
        recipient: bridgeRecipient,
        gasUsdc: 0,
        settlementLatencyMs: Date.now() - startTime,
        timestamp: Date.now(),
        errorMessage: 'The burn transaction has been confirmed on the source network, while the mint process on the destination network is currently in progress via Circle CCTP.',
      }
    }
    const realTxHash = destinationHash

    // Determine explorer URL for confirmed destination mint.
    const explorerUrl = getExplorerTxUrl(destChainKey, realTxHash, effectiveMode)
    const durationMs = Date.now() - startTime

    addTransaction({
      type: 'bridge',
      txHash: realTxHash,
      amount: numberToExactDecimal(amount)!,
      tokenSymbol: 'USDC',
      sourceChain: sourceChainKey,
      destChain: destChainKey,
      recipient: bridgeRecipient,
      userAddress: activeWallet,
      status: 'success',
      networkMode: effectiveMode,
    })

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('arcis_portfolio_updated'))
    }

    if (onProgress) onProgress('confirmed')

    return {
      id: `rcpt_${Date.now()}`,
      actionType: 'bridge',
      title: `Bridge Completed Successfully`,
      status: 'SUCCESS',
      txHash: realTxHash,
      sourceTxHash: sourceHash || undefined,
      destTxHash: realTxHash,
      explorerUrl,
      fromChain: fromDisplayName,
      toChain: toDisplayName,
      networkMode: effectiveMode,
      amountIn: amount,
      amountOut: Number(destinationSettlement.receivedAmount),
      recipient: bridgeRecipient,
      gasUsdc: 0,
      actualGasUsdc: null,
      settlementLatencyMs: durationMs,
      timestamp: Date.now(),
    }
  } catch (err: any) {
    console.error('[copilotExecutionService] Bridge error:', err)
    if (onProgress) onProgress('failed')
    const cleanErr = formatCopilotError(err)
    const isCanceled = cleanErr.isCanceled || isUserCanceled(err) || err?.isCanceled === true
    return {
      id: `rcpt_err_${Date.now()}`,
      actionType: 'bridge',
      title: isCanceled ? 'Bridge Canceled' : (cleanErr.title || `Bridge Failed: ${amount} USDC`),
      status: isCanceled ? 'CANCELED' : 'FAILED',
      txHash: '',
      fromChain: fromDisplayName,
      toChain: toDisplayName,
      networkMode: effectiveMode,
      amountIn: amount,
      gasUsdc: 0,
      settlementLatencyMs: Date.now() - startTime,
      timestamp: Date.now(),
      errorMessage: cleanErr.message || err.message || 'Bridge transaction failed.',
    }
  }
}

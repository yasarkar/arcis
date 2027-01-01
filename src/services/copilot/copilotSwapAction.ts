import { type Hex, parseUnits, formatUnits, encodeFunctionData, type Address } from 'viem'
import {
  isUnsupportedCopilotToken,
  WBTC_UNSUPPORTED_MESSAGE,
} from '../../config/copilotTokens'
import { numberToExactDecimal } from '../../utils/copilotAmount'
import { resolveArcActualFeeUsdc } from '../arcGasService'
import { getResilientPublicClient } from '../rpc'
import type { CopilotActionPayload } from '../../types/marketplace'
import type { InlineExecutionReceipt, SessionCustody } from '../../types/sessionKey'
import {
  verifySessionLimits,
  deductSessionSpend,
} from '../sessionKeyService'
import {
  fetchEnclaveUsdcBalance,
} from '../sessionEnclaveService'
import { autonomousSessionAccount, type AutonomousSessionConfig } from '../autonomousSession'
import { createViemAdapter } from '../sendService'
import { getSwapEstimate, executeSwap, resolveArcNativeRoute } from '../swapService'
import { walletSettingsService } from '../walletSettingsService'
import { copilotSlippageBps, approvedSwapMinimum } from '../../utils/swapSlippage'
import { sendModularUserOperation } from '../modularWalletService'
import { buildPoolSwapCall } from '../pools/poolDeadline'
import {
  POOL_CONTRACTS,
  STABLE_SWAP_ABI,
  ERC20_ABI,
} from '../../config/poolsConfig'
import { findNetworkKey, getActiveArcKey, getNetwork, IS_TESTNET } from '../../config/networks/networkRegistry'
import { MAINNET_SWAP_CHAIN_KEYS, type MainnetSwapChainKey } from '../../config/networks/mainnetSwapRoutes'
import {
  executeMainnetSwap,
  fetchMainnetSwapQuote,
  getMainnetSwapTokensForChain,
  isFreshQuoteWithinApprovedMinimum,
  MAINNET_MAX_SLIPPAGE_BPS,
  MAINNET_MIN_SLIPPAGE_BPS,
} from '../mainnetSwapService'
import { getExplorerTxUrl } from '../../config/sendConfig'
import { addTransaction } from '../../utils/history'
import { formatCopilotError, isUserCanceled } from '../../utils/errorUtils'
import { logger } from '../../utils/logger'
import {
  type CopilotActionContext,
  failedActionReceipt,
  isPasskeyWalletContext,
  isPositiveTokenAmount,
  isTransactionHash,
  resolveCopilotToken,
  valueTokenAmountUsd,
} from './copilotCommon'
import { verifyArcSwapReceipt } from './copilotReceiptVerifier'
import { createSessionSigner, forwardSessionToken, unconfirmedSessionSpend } from './sessionSpend'

const log = logger.createScope('copilotSwapAction')

function resolveMainnetSwapSlippageBps(data: Record<string, any>): number {
  const rawBps = Number(data.slippageBps)
  if (Number.isFinite(rawBps) && rawBps > 0) {
    return Math.min(Math.max(Math.round(rawBps), MAINNET_MIN_SLIPPAGE_BPS), MAINNET_MAX_SLIPPAGE_BPS)
  }
  const rawPct = Number(data.slippage)
  if (Number.isFinite(rawPct) && rawPct > 0) {
    return Math.min(Math.max(Math.round(rawPct * 100), MAINNET_MIN_SLIPPAGE_BPS), MAINNET_MAX_SLIPPAGE_BPS)
  }
  return 50
}

async function executeMainnetCopilotSwapAction(
  context: CopilotActionContext
): Promise<InlineExecutionReceipt> {
  const { actionPayload, activeWallet, provider, onProgress, ucwHandlers, onSubmission, startTime } = context
  const data = actionPayload.data || {}
  const effectiveProvider =
    provider || (typeof window !== 'undefined' && (window as any).ethereum ? (window as any).ethereum : null)

  // Non-custodial Mainnet swaps via LI.FI require an injected EVM browser wallet.
  if (ucwHandlers?.authSource === 'ucw' || ucwHandlers?.authSource === 'passkey') {
    onProgress?.('failed')
    return failedActionReceipt(
      'swap',
      'Browser Wallet Required',
      'Mainnet DEX swaps require a connected EVM browser wallet (MetaMask, Rabby, or Coinbase).',
      startTime
    )
  }
  if (!effectiveProvider) {
    onProgress?.('failed')
    return failedActionReceipt(
      'swap',
      'Wallet Not Connected',
      'Connect an EVM browser wallet (MetaMask, Rabby, or Coinbase) to swap on Mainnet.',
      startTime
    )
  }

  const rawChain = String(data.chain || data.fromChain || data.network || 'Arc').trim()
  const isTestnetChainHint = /(?:sepolia|amoy|fuji|devnet|testnet|apothem)/i.test(rawChain)
  const chainKey = isTestnetChainHint ? undefined : findNetworkKey(rawChain, 'mainnet')
  const net = chainKey ? getNetwork(chainKey) : undefined
  if (!chainKey || !net || net.testnet || !MAINNET_SWAP_CHAIN_KEYS.includes(chainKey as MainnetSwapChainKey)) {
    onProgress?.('failed')
    return failedActionReceipt(
      'swap',
      'Unsupported Swap Network',
      `${rawChain} is not supported for Mainnet DEX swaps; no transaction was sent.`,
      startTime
    )
  }

  const tokens = getMainnetSwapTokensForChain(chainKey)
  const rawFrom = String(data.fromToken || '').trim().toLowerCase()
  const rawTo = String(data.toToken || '').trim().toLowerCase()
  const fromToken = tokens.find((t) => t.symbol.toLowerCase() === rawFrom)
  const toToken = tokens.find((t) => t.symbol.toLowerCase() === rawTo)
  if (!fromToken || !toToken) {
    onProgress?.('failed')
    return failedActionReceipt(
      'swap',
      'Unsupported Swap Token',
      `Pair ${String(data.fromToken || '?')} → ${String(data.toToken || '?')} is not available on ${net.name}.`,
      startTime
    )
  }
  if (fromToken.address.toLowerCase() === toToken.address.toLowerCase()) {
    onProgress?.('failed')
    return failedActionReceipt('swap', 'Invalid Swap Pair', 'Choose two different tokens to swap.', startTime)
  }

  const amountIn = Number(data.amount)
  const amountDec = typeof data.amountDecimal === 'string' && /^\d+(\.\d+)?$/.test(data.amountDecimal)
    ? data.amountDecimal
    : numberToExactDecimal(amountIn)
  if (!amountDec || !isPositiveTokenAmount(amountIn, fromToken.decimals)) {
    onProgress?.('failed')
    return failedActionReceipt(
      'swap',
      'Invalid Swap Amount',
      `Swap amount must be positive and within ${fromToken.symbol}'s ${fromToken.decimals} decimals.`,
      startTime
    )
  }

  const slippageBps = resolveMainnetSwapSlippageBps(data)
  const speedTier = walletSettingsService.getCopilotSpeedTier(activeWallet)

  try {
    onProgress?.('routing')
    // Enforce the minimum output the user approved on the confirmation card before signing.
    const approvedMinRaw =
      typeof data.toAmountMin === 'string' && /^\d+$/.test(data.toAmountMin) && BigInt(data.toAmountMin) > 0n
        ? data.toAmountMin
        : typeof data.minReceived === 'string' && /^\d+(\.\d+)?$/.test(data.minReceived)
          ? parseUnits(data.minReceived, toToken.decimals).toString()
          : null
    if (!approvedMinRaw) {
      onProgress?.('failed')
      return failedActionReceipt('swap', 'Quote Requires Confirmation', 'This card has no approved minimum output. Request a fresh quote and confirm it; no swap was signed.', startTime)
    }

    /**
     * A small price drop lowers the quoted minimum as well. Ask once more with the slippage that is left
     * between the live output and the approved minimum, so the calldata itself carries that minimum.
     */
    const fetchQuoteAtApprovedMinimum = async () => {
      const request = { chainKey, fromToken, toToken, amount: amountDec, fromAddress: activeWallet, recipientAddress: activeWallet }
      const quote = await fetchMainnetSwapQuote({ ...request, slippageBps })
      if (isFreshQuoteWithinApprovedMinimum({ toAmountMin: approvedMinRaw }, quote)) return quote
      const output = BigInt(quote.toAmount)
      const approved = BigInt(approvedMinRaw)
      const remainingBps = output > approved ? Number(((output - approved) * 10_000n) / output) : 0
      if (remainingBps < MAINNET_MIN_SLIPPAGE_BPS || remainingBps >= slippageBps) return quote
      return fetchMainnetSwapQuote({ ...request, slippageBps: remainingBps })
    }
    const freshQuote = await fetchQuoteAtApprovedMinimum()

    if (!isFreshQuoteWithinApprovedMinimum({ toAmountMin: approvedMinRaw }, freshQuote)) {
      onProgress?.('failed')
      return failedActionReceipt(
        'swap',
        'Quote Moved Below Minimum',
        `Live output moved below your approved minimum (${data.minReceived || formatUnits(BigInt(approvedMinRaw), toToken.decimals)} ${toToken.symbol}). Request a fresh quote and retry.`,
        startTime
      )
    }

    onProgress?.('signing')
    onProgress?.('broadcasting')

    const result = await executeMainnetSwap({
      provider: effectiveProvider,
      // The approved minimum is the floor for the calldata check, before and after an approval.
      quote: { ...freshQuote, toAmountMin: approvedMinRaw },
      walletAddress: activeWallet,
      recipientAddress: activeWallet,
      speedTier,
      validateFunding: true,
      prepareTransaction: async (afterApproval) => {
        if (!afterApproval) return freshQuote.transactionRequest
        const postApprovalQuote = await fetchQuoteAtApprovedMinimum()
        if (!isFreshQuoteWithinApprovedMinimum({ toAmountMin: approvedMinRaw }, postApprovalQuote)) {
          throw new Error('Price moved below your approved minimum output after approval; swap was not submitted.')
        }
        return postApprovalQuote.transactionRequest
      },
      onSubmitted: (stage, hash) => {
        onSubmission?.({ txHash: hash, phase: stage === 'approve' ? 'approval' : 'spend' })
      },
    })

    const explorerUrl = result.explorerUrl || getExplorerTxUrl(chainKey, result.txHash, 'mainnet')
    if (result.status === 'pending') {
      const isApproval = result.pendingStage === 'approve'
      onProgress?.('pending')
      return {
        id: `rcpt_pending_${Date.now()}`,
        actionType: 'swap',
        title: isApproval ? 'Token Approval Pending — Swap Not Sent' : 'Swap Submitted — Confirmation Pending',
        status: 'PENDING',
        ...(isApproval && { pendingStage: 'approval' as const }),
        txHash: isTransactionHash(result.txHash) ? result.txHash : '',
        explorerUrl,
        fromChain: chainKey,
        networkMode: 'mainnet',
        fromToken: fromToken.symbol,
        toToken: toToken.symbol,
        amountIn,
        gasUsdc: 0,
        settlementLatencyMs: Date.now() - startTime,
        timestamp: Date.now(),
        errorMessage: isApproval
          ? 'Your token approval was submitted and is awaiting confirmation. The swap itself has not been sent.'
          : 'The swap was submitted and is awaiting on-chain confirmation.',
      }
    }

    const actualOut = Number(result.amountOut)
    addTransaction({
      type: 'swap',
      txHash: result.txHash,
      amount: amountDec,
      tokenSymbol: fromToken.symbol,
      sourceChain: chainKey,
      recipient: activeWallet,
      userAddress: activeWallet,
      status: 'success',
      networkMode: 'mainnet',
      amountIn: amountDec,
      amountOut: result.amountOut,
      tokenIn: fromToken.symbol,
      tokenOut: toToken.symbol,
      ...(result.feeAmount && { feeAmount: result.feeAmount }),
      ...(result.feeSymbol && { feeSymbol: result.feeSymbol }),
    })

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('arcis_portfolio_updated'))
    }

    onProgress?.('confirmed')
    return {
      id: `rcpt_${Date.now()}`,
      actionType: 'swap',
      title: 'Swap Completed Successfully',
      subtitle: `${net.name} • ${freshQuote.toolName}`,
      status: 'SUCCESS',
      txHash: result.txHash,
      explorerUrl,
      fromChain: chainKey,
      networkMode: 'mainnet',
      fromToken: fromToken.symbol,
      toToken: toToken.symbol,
      amountIn,
      ...(Number.isFinite(actualOut) && actualOut > 0 ? { amountOut: actualOut, rate: actualOut / amountIn } : {}),
      ...(result.isAmountOutQuoted && { isAmountOutQuoted: true as const }),
      gasUsdc: 0,
      actualGasUsdc: null,
      settlementLatencyMs: Date.now() - startTime,
      timestamp: Date.now(),
    }
  } catch (err: any) {
    console.error('[copilotSwapAction] Mainnet swap error:', err)
    onProgress?.('failed')
    const cleanErr = formatCopilotError(err)
    const isCanceled = cleanErr.isCanceled || isUserCanceled(err) || err?.isCanceled === true
    return {
      id: `rcpt_err_${Date.now()}`,
      actionType: 'swap',
      title: isCanceled ? 'Swap Canceled' : cleanErr.title || 'Swap Failed',
      status: isCanceled ? 'CANCELED' : 'FAILED',
      txHash: '',
      fromChain: chainKey,
      networkMode: 'mainnet',
      fromToken: fromToken.symbol,
      toToken: toToken.symbol,
      amountIn,
      gasUsdc: 0,
      settlementLatencyMs: Date.now() - startTime,
      timestamp: Date.now(),
      errorMessage: cleanErr.message || err?.message || 'Mainnet swap transaction failed.',
    }
  }
}

export async function attachMainnetSwapPreviewQuote(
  actionPayload: CopilotActionPayload,
  walletAddress?: string,
  signal?: AbortSignal
): Promise<{ ok: true; actionPayload: CopilotActionPayload } | { ok: false; error: string }> {
  const sData = actionPayload.data || {}
  const sChainKey = String(sData.chain || sData.fromChain || 'Arc')
  const sTokens = getMainnetSwapTokensForChain(sChainKey)
  const fromTok = sTokens.find((t) => t.symbol.toLowerCase() === String(sData.fromToken || '').toLowerCase())
  const toTok = sTokens.find((t) => t.symbol.toLowerCase() === String(sData.toToken || '').toLowerCase())
  if (!fromTok || !toTok) {
    return { ok: false, error: `Pair ${String(sData.fromToken || '?')} → ${String(sData.toToken || '?')} is not supported on ${sChainKey}.` }
  }
  try {
    const liveQ = await fetchMainnetSwapQuote({
      chainKey: sChainKey,
      fromToken: fromTok,
      toToken: toTok,
      amount: String(sData.amountDecimal || sData.amount),
      fromAddress: walletAddress,
      recipientAddress: walletAddress,
      slippageBps: resolveMainnetSwapSlippageBps(sData),
      signal,
    })
    return {
      ok: true,
      actionPayload: {
        ...actionPayload,
        title: `🔄 Confirm Swap: ${sData.amount} ${fromTok.symbol} ➔ ${liveQ.toAmountFormatted} ${toTok.symbol}`,
        data: {
          ...sData,
          fromToken: fromTok.symbol,
          toToken: toTok.symbol,
          estimatedOut: liveQ.toAmountFormatted,
          minReceived: liveQ.toAmountMinFormatted,
          toAmountMin: liveQ.toAmountMin,
          rate: Number(liveQ.toAmountFormatted) / Number(sData.amount),
          gasCostUsd: liveQ.gasCostUsd,
          gasLabel: liveQ.gasLabel,
          toolName: liveQ.toolName,
          networkMode: 'mainnet',
        },
      },
    }
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Could not fetch a live quote from the DEX aggregator.' }
  }
}

export async function executeCopilotSwapAction(
  context: CopilotActionContext,
  sessionConfig: AutonomousSessionConfig
): Promise<InlineExecutionReceipt> {
  const effectiveMode = context.networkMode ?? (IS_TESTNET ? 'testnet' : 'mainnet')
  if (effectiveMode === 'mainnet') {
    return executeMainnetCopilotSwapAction(context)
  }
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

  const amountIn = Number(data.amount)
  const fromTok = resolveCopilotToken(data.fromToken, 'USDC')
  const toTok = resolveCopilotToken(data.toToken, 'EURC')
  let slippageBps: number
  try {
    slippageBps = copilotSlippageBps(data)
  } catch (error) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('swap', 'Invalid Slippage', (error as Error).message, startTime)
  }
  if (!fromTok || !toTok) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('swap', 'Unknown Token', 'The requested token is not recognized; no transaction was sent.', startTime)
  }
  const swapRoute = resolveArcNativeRoute(fromTok, toTok)
  const swapInputDecimals = swapRoute?.decIn ?? 6
  if (!swapRoute) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('swap', 'Unsupported Swap Route', `No on-chain Arc swap route exists for ${fromTok} → ${toTok}.`, startTime)
  }
  if (!isPositiveTokenAmount(amountIn, swapInputDecimals)) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('swap', 'Invalid Swap Amount', 'Swap amount must be a finite value greater than zero.', startTime)
  }
  if (isUnsupportedCopilotToken(fromTok) || isUnsupportedCopilotToken(toTok)) {
    if (onProgress) onProgress('failed')
    return failedActionReceipt('swap', 'Unsupported Token', WBTC_UNSUPPORTED_MESSAGE, startTime)
  }

  const spendUsdc = await valueTokenAmountUsd(fromTok, amountIn)

  // ─────────────────────────────────────────────────────────────
  // 0. AUTONOMOUS SESSION ENCLAVE EXECUTION (ZERO-POPUP)
  // ─────────────────────────────────────────────────────────────
  const ephemeralAccount = autonomousSessionAccount(sessionConfig, activeWallet)
  if (ephemeralAccount && fromTok === 'USDC' && swapRoute) {
    const limitCheck = verifySessionLimits('swap', spendUsdc, activeWallet, 'copilot')
    if (limitCheck.allowed || budgetManaged) {
      let enclaveBalance = 0
      try {
        enclaveBalance = await fetchEnclaveUsdcBalance(ephemeralAccount.address)
      } catch (balErr) {
        log.debug('Could not fetch enclave balance:', balErr)
      }

      if (enclaveBalance >= amountIn) {
      if (onProgress) onProgress('routing')

      let quote: Awaited<ReturnType<typeof getSwapEstimate>>
      try {
        quote = await getSwapEstimate({
          fromChain: 'Arc_Testnet',
          tokenIn: fromTok,
          tokenOut: toTok,
          amountIn: numberToExactDecimal(amountIn)!,
          slippageBps,
        })
      } catch (quoteErr: any) {
        log.warn('Live swap quote unavailable for autonomous enclave swap; refusing to broadcast:', quoteErr)
        if (onProgress) onProgress('failed')
        const cleanError = formatCopilotError(quoteErr)
        return failedActionReceipt(
          'swap',
          cleanError.title || 'Swap Quote Failed',
          cleanError.message || quoteErr?.message || 'Live swap quote is unavailable; no transaction was sent.',
          startTime
        )
      }

      const quoteValue = Number(quote?.estimatedOutput)
      if (!Number.isFinite(quoteValue) || quoteValue <= 0) {
        if (onProgress) onProgress('failed')
        return failedActionReceipt('swap', 'Invalid Swap Quote', 'The live pool quote was invalid; no transaction was sent.', startTime)
      }

      let minOutUnits: bigint
      try {
        minOutUnits = approvedSwapMinimum(data, swapRoute.decOut, String(quote.estimatedOutput))
      } catch (minErr) {
        if (onProgress) onProgress('failed')
        return failedActionReceipt('swap', 'Quote Requires Confirmation', (minErr as Error).message, startTime)
      }

      if (onProgress) onProgress('signing')
      if (onProgress) onProgress('broadcasting')

      const session = createSessionSigner(ephemeralAccount)
      const outputInSession: SessionCustody = {
        ownerAddress: activeWallet,
        sessionAddress: ephemeralAccount.address,
        tokenAddress: swapRoute.tokenOutAddr,
        tokenSymbol: toTok,
      }
      let reachedWallet = activeWallet.toLowerCase() === ephemeralAccount.address.toLowerCase()
      try {
        const resilientClient = getResilientPublicClient('Arc_Testnet')

        const amountInUnits = parseUnits(numberToExactDecimal(amountIn)!, swapRoute.decIn)

        const allowance = (await resilientClient.readContract({
          address: swapRoute.tokenInAddr as Hex,
          abi: ERC20_ABI,
          functionName: 'allowance',
          args: [ephemeralAccount.address, swapRoute.poolAddress as Hex],
        })) as bigint

        if (allowance < amountInUnits) {
          const approveHash = await session.send({
            to: swapRoute.tokenInAddr as Hex,
            data: encodeFunctionData({
              abi: ERC20_ABI,
              functionName: 'approve',
              args: [swapRoute.poolAddress as Hex, amountInUnits * 100n],
            }),
          })
          onSubmission?.({ txHash: approveHash, phase: 'approval' })
          await resilientClient.waitForTransactionReceipt({ hash: approveHash, timeout: 20000 })
        }

        const swapHash = await session.spend({
          to: swapRoute.poolAddress as Hex,
          data: encodeFunctionData({
            abi: STABLE_SWAP_ABI,
            ...buildPoolSwapCall(swapRoute.poolAddress, swapRoute.tokenInAddr, swapRoute.tokenOutAddr, amountInUnits, minOutUnits),
          }),
        })

        onSubmission?.({ txHash: swapHash, phase: 'spend' })
        if (!isTransactionHash(swapHash)) {
          if (onProgress) onProgress('failed')
          return failedActionReceipt('swap', 'Swap Not Confirmed', 'Autonomous session key did not return a valid transaction hash.', startTime)
        }

        const swapProof = await verifyArcSwapReceipt(swapHash, ephemeralAccount.address, fromTok, toTok, amountIn)
        if (swapProof.status === 'unknown') {
          if (onProgress) onProgress('pending')
          return {
            id: `rcpt_pending_${Date.now()}`,
            actionType: 'swap',
            title: 'Swap Submitted — Output Verification Pending',
            status: 'PENDING',
            txHash: swapHash,
            fromToken: fromTok,
            toToken: toTok,
            amountIn,
            sessionCustody: outputInSession,
            gasUsdc: 0,
            settlementLatencyMs: Date.now() - startTime,
            timestamp: Date.now(),
            errorMessage: 'A matching successful pool/router event has not been verified yet.',
          }
        }
        if (swapProof.status === 'reverted') {
          if (onProgress) onProgress('failed')
          return failedActionReceipt('swap', 'Swap Reverted', 'Autonomous swap reverted on Arc Testnet; your USDC stayed in the session account and your wallet was not asked to repeat it.', startTime)
        }

        // Forward output tokens to activeWallet so the user's primary wallet receives the swapped token
        if (!reachedWallet) {
          try {
            const moved = await forwardSessionToken(session, ephemeralAccount.address, activeWallet as Address, swapRoute.tokenOutAddr as Address)
            reachedWallet = moved === 'moved'
          } catch (fwdErr) {
            log.warn('Could not forward swapped tokenOut to activeWallet:', fwdErr)
          }
        }

        const fee = await resolveArcActualFeeUsdc(swapHash)
        const durationMs = Date.now() - startTime

        if (!budgetManaged) deductSessionSpend(spendUsdc, activeWallet, 'copilot')

        addTransaction({
          type: 'swap',
          txHash: swapHash,
          amount: numberToExactDecimal(amountIn)!,
          tokenSymbol: fromTok,
          sourceChain: 'Arc_Testnet',
          recipient: activeWallet,
          userAddress: activeWallet,
          status: 'success',
          amountIn: numberToExactDecimal(amountIn)!,
          amountOut: swapProof.amountOut.toString(),
          tokenIn: fromTok,
          tokenOut: toTok,
        })

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('arcis_portfolio_updated'))
        }

        if (onProgress) onProgress('confirmed')

        return {
          id: `rcpt_${Date.now()}`,
          actionType: 'swap',
          title: reachedWallet ? 'Swap Completed Successfully' : `Swap Completed — ${toTok} in Session Account`,
          subtitle: reachedWallet
            ? 'Executed via Session Key (Zero-Popup)'
            : `The swap succeeded, but the transfer of your ${toTok} to your wallet did not confirm.`,
          ...(reachedWallet ? {} : { sessionCustody: outputInSession }),
          status: 'SUCCESS',
          txHash: swapHash,
          fromToken: fromTok,
          toToken: toTok,
          amountIn,
          amountOut: swapProof.amountOut,
          rate: swapProof.amountOut / amountIn,
          gasUsdc: fee.feeUsdc ?? 0,
          actualGasUsdc: fee.feeUsdc,
          baseFeeUsdc: fee.baseFeeUsdcExact,
          priorityFeeUsdc: fee.priorityFeeUsdcExact,
          settlementLatencyMs: durationMs,
          timestamp: Date.now(),
        }
      } catch (enclaveSwapErr: any) {
        if (session.spendHash) {
          log.error('Autonomous swap failed after it was submitted; not falling back to the wallet:', enclaveSwapErr)
          onProgress?.('pending')
          return unconfirmedSessionSpend({ actionType: 'swap', txHash: session.spendHash, fromToken: fromTok, toToken: toTok, amountIn, ...(reachedWallet ? {} : { sessionCustody: outputInSession }) }, startTime)
        }
        log.warn('Autonomous enclave swap error, falling back to connected provider:', enclaveSwapErr)
      }
    }
  }
}

  // ─────────────────────────────────────────────────────────────
  // A. CIRCLE MODULAR WALLET & SESSION KEY EXECUTION
  // ─────────────────────────────────────────────────────────────
  const isPasskeyMode = isPasskeyWalletContext(context)

  if (ucwHandlers?.authSource === 'ucw') {
    if (!ucwHandlers.executeUcwContract) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('swap', 'Circle UCW Unavailable', 'Circle UCW contract challenge handler is missing; no fallback signer was used.', startTime)
    }
    try {
      if (onProgress) onProgress('routing')
      const resilientClient = getResilientPublicClient('Arc_Testnet')
      try {
        const balanceUnits = await resilientClient.readContract({
          address: swapRoute.tokenInAddr as Hex,
          abi: ERC20_ABI,
          functionName: 'balanceOf',
          args: [activeWallet as Hex],
        })
        const requiredUnits = parseUnits(numberToExactDecimal(amountIn)!, swapInputDecimals)
        if (balanceUnits < requiredUnits) {
          if (onProgress) onProgress('failed')
          return failedActionReceipt(
            'swap',
            'Insufficient Balance',
            `Your Arc Testnet balance is insufficient for ${amountIn} ${fromTok} (available: ${(Number(balanceUnits) / 10 ** swapInputDecimals).toFixed(6)} ${fromTok}).`,
            startTime
          )
        }
      } catch (e: any) {
        if (e.message?.includes('insufficient') || e.message?.includes('Insufficient')) throw e
        console.warn('[copilotSwapAction] UCW balance read warning:', e)
      }

      const quote = await getSwapEstimate({
        fromChain: 'Arc_Testnet', tokenIn: fromTok, tokenOut: toTok, amountIn: numberToExactDecimal(amountIn)!,
        slippageBps, authSource: 'ucw', senderAddress: activeWallet, recipientAddress: activeWallet,
        executeUcwContract: ucwHandlers.executeUcwContract,
      })
      const quoteValue = Number(quote.estimatedOutput)
      if (!Number.isFinite(quoteValue) || quoteValue <= 0) throw new Error('Live swap quote is invalid; no transaction was sent.')
      approvedSwapMinimum(data, swapRoute.decOut, quote.estimatedOutput)
      if (onProgress) onProgress('signing')
      if (onProgress) onProgress('broadcasting')
      const execution = await executeSwap({
        minimumOutput: String(data.minReceived),
        fromChain: 'Arc_Testnet', tokenIn: fromTok, tokenOut: toTok, amountIn: numberToExactDecimal(amountIn)!,
        slippageBps, authSource: 'ucw', senderAddress: activeWallet, recipientAddress: activeWallet,
        executeUcwContract: ucwHandlers.executeUcwContract,
      })
      onSubmission?.({ txHash: execution.destinationTxHash || execution.sourceTxHash, phase: execution.pendingStage === 'approve' ? 'approval' : 'spend' })
      if (execution.status === 'PENDING') {
        if (onProgress) onProgress('pending')
        return {
          id: `rcpt_pending_${Date.now()}`, actionType: 'swap', title: 'Swap Submitted — Confirmation Pending',
          status: 'PENDING', txHash: isTransactionHash(execution.sourceTxHash) ? execution.sourceTxHash : '',
          fromToken: fromTok, toToken: toTok, amountIn,
          gasUsdc: 0, settlementLatencyMs: Date.now() - startTime, timestamp: Date.now(),
          errorMessage: execution.errorMessage || 'Swap is awaiting on-chain confirmation.',
        }
      }
      const hash = execution.destinationTxHash || execution.sourceTxHash
      if (execution.status !== 'DONE' || !isTransactionHash(hash)) throw new Error(execution.errorMessage || 'Circle UCW swap did not return a confirmed transaction hash.')
      const swapProof = await verifyArcSwapReceipt(hash, activeWallet, fromTok, toTok, amountIn)
      if (swapProof.status === 'unknown') {
        if (onProgress) onProgress('pending')
        return { id: `rcpt_pending_${Date.now()}`, actionType: 'swap', title: 'Swap Submitted — Output Verification Pending', status: 'PENDING', txHash: hash, fromToken: fromTok, toToken: toTok, amountIn, gasUsdc: 0, settlementLatencyMs: Date.now() - startTime, timestamp: Date.now(), errorMessage: 'A matching successful pool/router event has not been verified yet.' }
      }
      if (swapProof.status === 'reverted') throw new Error('Swap reverted on Arc Testnet.')
      const fee = await resolveArcActualFeeUsdc(hash)
      const effectiveMode = context.networkMode ?? (IS_TESTNET ? 'testnet' : 'mainnet')
      const arcKey = getActiveArcKey(effectiveMode)
      addTransaction({ type: 'swap', txHash: hash, amount: numberToExactDecimal(amountIn)!, tokenSymbol: fromTok, sourceChain: arcKey, recipient: activeWallet, userAddress: activeWallet, status: 'success', networkMode: effectiveMode, amountIn: numberToExactDecimal(amountIn)!, amountOut: swapProof.amountOut.toString(), tokenIn: fromTok, tokenOut: toTok })
      if (onProgress) onProgress('confirmed')
      return {
        id: `rcpt_${Date.now()}`, actionType: 'swap', title: 'Swap Completed Successfully', status: 'SUCCESS', txHash: hash,
        explorerUrl: getExplorerTxUrl(arcKey, hash, effectiveMode), fromToken: fromTok, toToken: toTok, amountIn, networkMode: effectiveMode,
        amountOut: swapProof.amountOut, rate: swapProof.amountOut / amountIn, gasUsdc: fee.feeUsdc ?? 0, actualGasUsdc: fee.feeUsdc,
        baseFeeUsdc: fee.baseFeeUsdcExact, priorityFeeUsdc: fee.priorityFeeUsdcExact,
        settlementLatencyMs: Date.now() - startTime, timestamp: Date.now(),
      }
    } catch (error: any) {
      if (onProgress) onProgress('failed')
      const cleanError = formatCopilotError(error)
      return failedActionReceipt('swap', cleanError.title || 'Swap Failed', cleanError.message || error.message, startTime)
    }
  }

  if (isPasskeyMode) {
    if (onProgress) onProgress('routing')

    const arcRoute = resolveArcNativeRoute(fromTok, toTok)
    if (!arcRoute) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('swap', 'Unsupported Swap Route', `No on-chain Arc swap route exists for ${fromTok} → ${toTok}.`, startTime)
    }
    let quote
    try {
      quote = await getSwapEstimate({ fromChain: 'Arc_Testnet', tokenIn: fromTok, tokenOut: toTok, amountIn: numberToExactDecimal(amountIn)!, slippageBps })
    } catch (error: any) {
      if (onProgress) onProgress('failed')
      const cleanError = formatCopilotError(error)
      return failedActionReceipt('swap', cleanError.title || 'Swap Quote Failed', cleanError.message || error.message, startTime)
    }
    const quoteValue = Number(quote.estimatedOutput)
    if (!Number.isFinite(quoteValue) || quoteValue <= 0) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('swap', 'Invalid Swap Quote', 'The live pool quote was invalid; no transaction was sent.', startTime)
    }
    const estimatedOutput = quote.estimatedOutput

    // Step 1: Check this input token balance in its own decimals; never compare it to native USDC.
    const decIn = arcRoute ? arcRoute.decIn : 6
    const decOut = arcRoute ? arcRoute.decOut : 6
    const amountInUnits = parseUnits(numberToExactDecimal(amountIn)!, decIn)
    let minOutUnits: bigint
    try {
      minOutUnits = approvedSwapMinimum(data, decOut, estimatedOutput)
    } catch (error) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('swap', 'Quote Requires Confirmation', (error as Error).message, startTime)
    }

    const resilientClient = getResilientPublicClient('Arc_Testnet')

    let effectiveBalUnits = 0n
    try {
      // Every configured swap route consumes an ERC-20; Arc's native gas-token balance
      // is a separate asset and must never satisfy a USDC token balance check.
      effectiveBalUnits = await resilientClient.readContract({
        address: arcRoute.tokenInAddr as Hex,
        abi: ERC20_ABI,
        functionName: 'balanceOf',
        args: [activeWallet as Hex],
      })
    } catch (balanceError) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('swap', 'Balance Unavailable', `Could not verify the ${fromTok} balance; no transaction was sent.`, startTime)
    }

    if (effectiveBalUnits < amountInUnits) {
      if (onProgress) onProgress('failed')
      return {
        id: `rcpt_err_${Date.now()}`,
        actionType: 'swap',
        title: `Swap Failed: ${amountIn} ${fromTok} ➔ ${toTok}`,
        status: 'FAILED',
        txHash: '',
        fromToken: fromTok,
        toToken: toTok,
        amountIn,
        gasUsdc: 0,
        settlementLatencyMs: Date.now() - startTime,
        timestamp: Date.now(),
        errorMessage: `Arc Testnet wallet balance is insufficient for ${amountIn} ${fromTok} (available: ${(Number(effectiveBalUnits) / 10 ** decIn).toFixed(6)} ${fromTok}).`,
      }
    }

    if (onProgress) onProgress('signing')
    if (onProgress) onProgress('broadcasting')

    // Session keys cannot sign; use the passkey-controlled MSCA path only.
    let realTxHash = ''

    if (!realTxHash && arcRoute) {
      // Modular smart account batch user operation (approve + swap)
      const approveCall = {
        to: arcRoute.tokenInAddr as Hex,
        data: encodeFunctionData({
          abi: ERC20_ABI,
          functionName: 'approve',
          args: [arcRoute.poolAddress, amountInUnits],
        }),
      }
      const swapCall = {
        to: arcRoute.poolAddress as Hex,
        data: encodeFunctionData({
          abi: STABLE_SWAP_ABI,
          ...buildPoolSwapCall(arcRoute.poolAddress, arcRoute.tokenInAddr, arcRoute.tokenOutAddr, amountInUnits, minOutUnits),
        }),
      }
      const userOpRes = await sendModularUserOperation({
        calls: [approveCall, swapCall],
        paymaster: true,
      })
      onSubmission?.({ txHash: userOpRes.txHash, userOpHash: userOpRes.userOpHash, phase: 'spend' })
      if (!userOpRes.success || !userOpRes.txHash) {
        throw new Error(userOpRes.error || 'The pool swap could not be confirmed on Arc Testnet.')
      }
      realTxHash = userOpRes.txHash
    }

    if (!isTransactionHash(realTxHash)) {
      if (onProgress) onProgress('failed')
      return failedActionReceipt('swap', 'Swap Not Confirmed', 'No valid transaction hash was returned; refusing to report success.', startTime)
    }
    const swapProof = await verifyArcSwapReceipt(realTxHash, activeWallet, fromTok, toTok, amountIn)
    if (swapProof.status === 'unknown') {
      if (onProgress) onProgress('pending')
      return { id: `rcpt_pending_${Date.now()}`, actionType: 'swap', title: 'Swap Submitted — Output Verification Pending', status: 'PENDING', txHash: realTxHash, fromToken: fromTok, toToken: toTok, amountIn, gasUsdc: 0, settlementLatencyMs: Date.now() - startTime, timestamp: Date.now(), errorMessage: 'A matching successful pool/router event has not been verified yet.' }
    }
    if (swapProof.status === 'reverted') throw new Error('Swap reverted on Arc Testnet.')
    const fee = await resolveArcActualFeeUsdc(realTxHash)
    const durationMs = Date.now() - startTime

    // Add to transaction history
    addTransaction({
      type: 'swap',
      txHash: realTxHash,
      amount: numberToExactDecimal(amountIn)!,
      tokenSymbol: fromTok,
      sourceChain: 'Arc_Testnet',
      recipient: activeWallet,
      userAddress: activeWallet,
      status: 'success',
      amountIn: numberToExactDecimal(amountIn)!,
      amountOut: swapProof.amountOut.toString(),
      tokenIn: fromTok,
      tokenOut: toTok,
    })

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('arcis_portfolio_updated'))
    }

    if (onProgress) onProgress('confirmed')

    return {
      id: `rcpt_${Date.now()}`,
      actionType: 'swap',
      title: `Swap Completed Successfully`,
      status: 'SUCCESS',
      txHash: realTxHash,
      fromToken: fromTok,
      toToken: toTok,
      amountIn,
      amountOut: swapProof.amountOut,
      rate: swapProof.amountOut / amountIn,
      gasUsdc: fee.feeUsdc ?? 0,
      actualGasUsdc: fee.feeUsdc,
      baseFeeUsdc: fee.baseFeeUsdcExact,
      priorityFeeUsdc: fee.priorityFeeUsdcExact,
      settlementLatencyMs: durationMs,
      timestamp: Date.now(),
    }
  }

  // ─────────────────────────────────────────────────────────────
  // B. METAMASK / RAINBOWKIT EOA EXECUTION (VIA VIEM ADAPTER)
  // ─────────────────────────────────────────────────────────────
  let sourceAdapter: any
  const effectiveProvider = provider || (typeof window !== 'undefined' && (window as any).ethereum ? (window as any).ethereum : null)

  if (effectiveProvider) {
    sourceAdapter = await createViemAdapter(effectiveProvider)
  } else {
    if (onProgress) onProgress('failed')
    return {
      id: `rcpt_err_${Date.now()}`,
      actionType: 'swap',
      title: `Swap Failed`,
      status: 'FAILED',
      txHash: '',
      fromToken: fromTok,
      toToken: toTok,
      amountIn,
      gasUsdc: 0,
      settlementLatencyMs: Date.now() - startTime,
      timestamp: Date.now(),
      errorMessage: 'Could not create the transaction adapter. Please connect your wallet or sign in with Passkey.',
    }
  }

  try {
    // Step 1: Real On-Chain Estimate & Routing
    if (onProgress) onProgress('routing')

    const resilientClient = getResilientPublicClient('Arc_Testnet')
    try {
      const balanceUnits = await resilientClient.readContract({
        address: swapRoute.tokenInAddr as Hex,
        abi: ERC20_ABI,
        functionName: 'balanceOf',
        args: [activeWallet as Hex],
      })
      const requiredUnits = parseUnits(numberToExactDecimal(amountIn)!, swapInputDecimals)
      if (balanceUnits < requiredUnits) {
        if (onProgress) onProgress('failed')
        return failedActionReceipt(
          'swap',
          'Insufficient Balance',
          `Your Arc Testnet balance is insufficient for ${amountIn} ${fromTok} (available: ${(Number(balanceUnits) / 10 ** swapInputDecimals).toFixed(6)} ${fromTok}).`,
          startTime
        )
      }
    } catch (e: any) {
      if (e.message?.includes('insufficient') || e.message?.includes('Insufficient')) throw e
      console.warn('[copilotSwapAction] EOA balance read warning:', e)
    }

    const quote = await getSwapEstimate({
      fromChain: 'Arc_Testnet',
      tokenIn: fromTok,
      tokenOut: toTok,
      amountIn: numberToExactDecimal(amountIn)!,
      sourceAdapter,
      slippageBps,
      allowanceStrategy: 'approve',
      recipientAddress: activeWallet,
    })

    if (!Number.isFinite(Number(quote.estimatedOutput)) || Number(quote.estimatedOutput) <= 0) {
      throw new Error('Live swap quote is invalid; no transaction was sent.')
    }

    approvedSwapMinimum(data, swapRoute.decOut, quote.estimatedOutput)
    // Step 2: Sign transaction
    if (onProgress) onProgress('signing')

    // Step 3: Broadcast transaction to Arc L1
    if (onProgress) onProgress('broadcasting')
    const speedTier = walletSettingsService.getCopilotSpeedTier(activeWallet)
    const finalStatus = await executeSwap({
      minimumOutput: String(data.minReceived),
      fromChain: 'Arc_Testnet',
      tokenIn: fromTok,
      tokenOut: toTok,
      amountIn: numberToExactDecimal(amountIn)!,
      sourceAdapter,
      slippageBps,
      speedTier,
      allowanceStrategy: 'approve',
      // Explicit 'evm' routing: a warm passkey MSCA cache must never sign this EOA swap.
      authSource: 'evm',
      senderAddress: activeWallet,
      recipientAddress: activeWallet,
    })
    onSubmission?.({ txHash: finalStatus.destinationTxHash || finalStatus.sourceTxHash, phase: finalStatus.pendingStage === 'approve' ? 'approval' : 'spend' })
    if (finalStatus.status === 'PENDING') {
      const pendingHash = isTransactionHash(finalStatus.sourceTxHash) ? finalStatus.sourceTxHash : ''
      if (onProgress) onProgress('pending')
      return {
        id: `rcpt_pending_${Date.now()}`,
        actionType: 'swap',
        title: 'Swap Submitted — Confirmation Pending',
        status: 'PENDING',
        txHash: pendingHash,
        fromToken: fromTok,
        toToken: toTok,
        amountIn,
        gasUsdc: 0,
        settlementLatencyMs: Date.now() - startTime,
        timestamp: Date.now(),
        errorMessage: finalStatus.errorMessage || 'The swap was submitted and is awaiting on-chain confirmation.',
      }
    }

    if (finalStatus.status === 'DONE') {
      const candidateHash = finalStatus.destinationTxHash || finalStatus.sourceTxHash
      if (!isTransactionHash(candidateHash)) {
        throw new Error('Swap reported completion without a valid on-chain transaction hash; refusing to record success.')
      }
      const realTxHash = candidateHash
      const swapProof = await verifyArcSwapReceipt(realTxHash, activeWallet, fromTok, toTok, amountIn)
      if (swapProof.status === 'unknown') {
        if (onProgress) onProgress('pending')
        return { id: `rcpt_pending_${Date.now()}`, actionType: 'swap', title: 'Swap Submitted — Output Verification Pending', status: 'PENDING', txHash: realTxHash, fromToken: fromTok, toToken: toTok, amountIn, gasUsdc: 0, settlementLatencyMs: Date.now() - startTime, timestamp: Date.now(), errorMessage: 'A matching successful pool/router event has not been verified yet.' }
      }
      if (swapProof.status === 'reverted') throw new Error('Swap reverted on Arc Testnet.')
      const fee = await resolveArcActualFeeUsdc(realTxHash)
      const durationMs = Date.now() - startTime

      // Add real transaction to history & broadcast event
      addTransaction({
        type: 'swap',
        txHash: realTxHash,
        amount: numberToExactDecimal(amountIn)!,
        tokenSymbol: fromTok,
        sourceChain: 'Arc_Testnet',
        recipient: activeWallet,
        userAddress: activeWallet,
        status: 'success',
        amountIn: numberToExactDecimal(amountIn)!,
        amountOut: swapProof.amountOut.toString(),
        tokenIn: fromTok,
        tokenOut: toTok,
      })

      if (onProgress) onProgress('confirmed')

      return {
        id: `rcpt_${Date.now()}`,
        actionType: 'swap',
        title: `Swap Completed Successfully`,
        status: 'SUCCESS',
        txHash: realTxHash,
        fromToken: fromTok,
        toToken: toTok,
        amountIn,
        amountOut: swapProof.amountOut,
        rate: swapProof.amountOut / amountIn,
        gasUsdc: fee.feeUsdc ?? 0,
        actualGasUsdc: fee.feeUsdc,
        baseFeeUsdc: fee.baseFeeUsdcExact,
        priorityFeeUsdc: fee.priorityFeeUsdcExact,
        settlementLatencyMs: durationMs,
        timestamp: Date.now(),
      }
    } else {
      throw new Error(finalStatus.errorMessage || 'Swap transaction failed on Arc Testnet.')
    }
  } catch (err: any) {
    console.error('[copilotExecutionService] Swap error:', err)
    if (onProgress) onProgress('failed')
    const cleanErr = formatCopilotError(err)
    const isCanceled = cleanErr.isCanceled || isUserCanceled(err) || err?.isCanceled === true
    return {
      id: `rcpt_err_${Date.now()}`,
      actionType: 'swap',
      title: isCanceled ? 'Swap Canceled' : cleanErr.title,
      status: isCanceled ? 'CANCELED' : 'FAILED',
      txHash: '',
      fromToken: fromTok,
      toToken: toTok,
      amountIn,
      gasUsdc: 0,
      settlementLatencyMs: Date.now() - startTime,
      timestamp: Date.now(),
      errorMessage: cleanErr.message,
    }
  }
}

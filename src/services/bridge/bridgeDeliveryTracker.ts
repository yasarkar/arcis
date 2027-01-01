import { logger } from '../../utils/logger'
import { pollForwardedGatewayTransfer } from '../gatewayUcwService'
import { pollCctpDestinationTx } from '../bridgeUcwService'
import {
  verifyDestinationUsdcMint,
  gatewayTransferFeeCeiling,
  resolveDestinationUsdcMintAmount,
  gatewayDeliveredUsdc,
} from '../gatewayService'
import { getExplorerTxUrl } from '../../config/sendConfig'
import type { NetworkMode } from '../../config/networks/networkRegistry'
import { resolveBridgeNetworkFee } from '../bridgeService'
import { normalizeMatrixToken } from '../../config/bridgeRouteMatrix'
import { applyBridgeDelivery } from '../../utils/bridgeReceipt'
import { completeBridgeTransaction, notifyHistoryUpdated } from '../../utils/history'

const bridgeLog = logger.createScope('bridgeDeliveryTracker')

export type ServerBridgeDeliveryStage =
  | 'source_submitted'
  | 'attestation_pending'
  | 'attestation_ready'
  | 'confirmed'
  | 'failed'
  | 'expired'

export interface ServerBridgeDeliveryRecord {
  deliveryKey: string
  mode: 'direct' | 'gateway'
  sourceChain: string
  destChain: string
  amount: string
  tokenSymbol: string
  recipientAddress: string
  userAddress?: string
  burnTxHash?: string
  gatewayTransferId?: string
  mintTxHash?: string
  destTxHash?: string
  destExplorerUrl?: string
  receivedAmount?: string
  destFee?: string
  stage: ServerBridgeDeliveryStage
  status: 'pending' | 'confirmed' | 'failed' | 'expired'
  attempts: number
  runId?: string
  error?: string
  createdAt: number
  updatedAt: number
}

export const BRIDGE_STAGE_LABELS: Record<ServerBridgeDeliveryStage, string> = {
  source_submitted: 'Source Transaction Submitted — Tracking Live',
  attestation_pending: 'Awaiting Circle Attestation...',
  attestation_ready: 'Attestation Ready — Confirming Destination Mint...',
  confirmed: 'Destination Mint Confirmed',
  failed: 'Destination Delivery Failed',
  expired: 'Attestation Expired',
}

export interface DestinationDeliveryPollParams {
  isGateway: boolean
  transferSpeed?: 'FAST' | 'SLOW'
  gatewayTransferId?: string
  burnTxHash?: string
  mintTxHash?: string
  sourceChain: string
  destChain: string
  targetRecipient: string
  amount: string
  deliveredTokenSymbol: string
  deliveredTokenIcon: any
  connectedAddress: string
  isPrivateBridge: boolean
  broadcastId: string
  networkMode?: NetworkMode
  expectedMaxFeeUnits?: bigint
  signal: AbortSignal
  setSuccessReceipt: React.Dispatch<React.SetStateAction<any>>
  setIsBridgePending: (pending: boolean) => void
  updateBroadcast: (id: string, update: any) => void
  onSuccess: (amount: string, destTxHash: string) => void
  onStageChange?: (stage: ServerBridgeDeliveryStage, label: string) => void
}

export async function applyConfirmedDelivery(params: {
  isGateway: boolean
  burnTxHash?: string
  destTxHash: string
  sourceChain: string
  destChain: string
  targetRecipient: string
  amount: string
  deliveredTokenSymbol: string
  deliveredTokenIcon: any
  connectedAddress: string
  isPrivateBridge: boolean
  broadcastId: string
  networkMode?: NetworkMode
  receivedAmount?: string
  destFee?: string
  setSuccessReceipt: React.Dispatch<React.SetStateAction<any>>
  setIsBridgePending: (pending: boolean) => void
  updateBroadcast: (id: string, update: any) => void
  onSuccess: (amount: string, destTxHash: string) => void
}): Promise<void> {
  const {
    isGateway,
    burnTxHash,
    destTxHash,
    sourceChain,
    destChain,
    targetRecipient,
    amount,
    deliveredTokenSymbol,
    deliveredTokenIcon,
    connectedAddress,
    isPrivateBridge,
    broadcastId,
    networkMode,
    setSuccessReceipt,
    setIsBridgePending,
    updateBroadcast,
    onSuccess,
  } = params

  const resolvedExplorerUrl = getExplorerTxUrl(destChain, destTxHash, networkMode)
  if (!destTxHash || !resolvedExplorerUrl || resolvedExplorerUrl === '#') {
    setIsBridgePending(false)
    updateBroadcast(broadcastId, {
      title: 'Bridge Delivery Failed',
      status: 'failed',
      badgeText: 'Failed',
      message: 'Destination transaction could not be verified on the explorer.',
    })
    return
  }

  const resolvedDestFeeText =
    params.destFee ?? (await resolveBridgeNetworkFee(destChain, destTxHash).catch(() => undefined))

  let resolvedGatewayReceivedAmount: string | undefined = params.receivedAmount
  if (isGateway && !resolvedGatewayReceivedAmount) {
    const mintedSubunits = await resolveDestinationUsdcMintAmount(destChain, destTxHash, targetRecipient, networkMode)
    resolvedGatewayReceivedAmount =
      mintedSubunits === null ? undefined : gatewayDeliveredUsdc(mintedSubunits) ?? undefined
  }

  setSuccessReceipt((prev: any) =>
    applyBridgeDelivery(prev, {
      txHash: isGateway ? destTxHash : undefined,
      destTxHash,
      explorerUrl: isGateway ? resolvedExplorerUrl : undefined,
      destExplorerUrl: resolvedExplorerUrl,
      netReceived: isGateway ? resolvedGatewayReceivedAmount : params.receivedAmount,
      destFee: resolvedDestFeeText,
      tokenSymbol: deliveredTokenSymbol,
      tokenIcon: deliveredTokenIcon,
    })
  )
  setIsBridgePending(false)
  completeBridgeTransaction({
    sourceTxHash: burnTxHash,
    destTxHash,
    amount,
    tokenSymbol: deliveredTokenSymbol,
    sourceChain,
    destChain,
    recipient: targetRecipient,
    userAddress: connectedAddress,
    isPrivate: isPrivateBridge,
    ...(networkMode ? { networkMode } : {}),
  })
  onSuccess(amount, destTxHash)

  updateBroadcast(broadcastId, {
    title: 'Bridge Completed Successfully',
    status: 'success',
    badgeText: 'Confirmed',
    details: {
      amount,
      tokenSymbol: deliveredTokenSymbol,
      tokenIcon: deliveredTokenIcon,
      sourceChain,
      destChain,
      bridgeMode: isGateway ? 'gateway' : 'direct',
      network: destChain,
      ...(networkMode ? { networkMode } : {}),
      txHash: destTxHash,
      destTxHash,
      explorerUrl: resolvedExplorerUrl,
      destExplorerUrl: resolvedExplorerUrl,
    },
  })
}

/** True when a server record describes the bridge on screen, field by field. */
export function isSameDelivery(params: DestinationDeliveryPollParams, delivery: ServerBridgeDeliveryRecord): boolean {
  const key = params.isGateway ? `gateway:${params.gatewayTransferId}` : `cctp:${params.burnTxHash?.toLowerCase()}`
  return (
    delivery.deliveryKey === key &&
    delivery.sourceChain === params.sourceChain &&
    delivery.destChain === params.destChain &&
    delivery.amount === params.amount &&
    delivery.recipientAddress?.toLowerCase() === params.targetRecipient.toLowerCase() &&
    normalizeMatrixToken(delivery.tokenSymbol) === normalizeMatrixToken(params.deliveredTokenSymbol)
  )
}

/** A private record hides the received amount in the stream, so the browser reads it from the chain. */
async function applyServerDelivery(params: DestinationDeliveryPollParams, delivery: ServerBridgeDeliveryRecord): Promise<void> {
  const destTxHash = delivery.destTxHash!
  let receivedAmount = delivery.receivedAmount
  if (!receivedAmount && !params.isGateway && params.burnTxHash) {
    const read = await pollCctpDestinationTx({
      sourceChain: params.sourceChain,
      destChain: params.destChain,
      burnTxHash: params.burnTxHash,
      recipientAddress: params.targetRecipient,
      amount: params.amount,
      tokenSymbol: params.deliveredTokenSymbol,
      mintTxHash: destTxHash,
      maxAttempts: 1,
      intervalMs: 0,
      signal: params.signal,
    })
    if (read.destTxHash?.toLowerCase() === destTxHash.toLowerCase()) receivedAmount = read.receivedAmount
  }
  await applyConfirmedDelivery({ ...params, destTxHash, receivedAmount, destFee: delivery.destFee })
}

const REGISTER_ATTEMPTS = 6

function cancelReaderSafely(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  return reader.cancel().catch((cancelErr) => {
    bridgeLog.debug('Bridge SSE reader cancel notice:', cancelErr)
  })
}

/**
 * Registers the bridge with the server-side Vercel Workflow tracker (`POST /api/bridge`)
 * and consumes live SSE updates (`GET /api/bridge?key=...&stream=1`).
 * Returns `'handled'` if the server stream reached a terminal state or was aborted,
 * or `'fallback'` when the client should fall back to local RPC/Iris polling.
 */
async function trackViaServerWorkflowSse(
  params: DestinationDeliveryPollParams
): Promise<'handled' | 'fallback'> {
  if (typeof fetch !== 'function') return 'fallback'

  const {
    isGateway,
    transferSpeed,
    gatewayTransferId,
    burnTxHash,
    mintTxHash,
    sourceChain,
    destChain,
    targetRecipient,
    amount,
    deliveredTokenSymbol,
    connectedAddress,
    networkMode,
    expectedMaxFeeUnits,
    isPrivateBridge,
    signal,
    onStageChange,
    updateBroadcast,
    broadcastId,
  } = params

  try {
    const register = () => fetch('/api/bridge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        mode: isGateway ? 'gateway' : 'direct',
        ...(transferSpeed ? { transferSpeed } : {}),
        ...(networkMode ? { networkMode } : {}),
        sourceChain,
        destChain,
        amount,
        tokenSymbol: deliveredTokenSymbol,
        ...(expectedMaxFeeUnits !== undefined ? { expectedMaxFeeUnits: expectedMaxFeeUnits.toString() } : {}),
        recipientAddress: targetRecipient,
        userAddress: connectedAddress || undefined,
        burnTxHash: burnTxHash || undefined,
        gatewayTransferId: gatewayTransferId || undefined,
        mintTxHash: mintTxHash || undefined,
        ...(isPrivateBridge ? { isPrivate: true } : {}),
      }),
    })

    // The server reads the burn itself, and its RPC may see the block a few seconds later.
    let startRes = await register()
    let startPayload: any = await startRes.json().catch(() => null)
    for (let attempt = 1; attempt < REGISTER_ATTEMPTS; attempt++) {
      if (startPayload?.code !== 'SOURCE_NOT_FOUND' && startPayload?.code !== 'SOURCE_UNAVAILABLE') break
      await new Promise((r) => setTimeout(r, 3000))
      if (signal.aborted) return 'handled'
      startRes = await register()
      startPayload = await startRes.json().catch(() => null)
    }
    if (!startRes.ok) return 'fallback'
    const delivery: ServerBridgeDeliveryRecord | undefined = startPayload?.delivery
    const workflowStarted = Boolean(startPayload?.started || startPayload?.alreadyTracked)
    if (!delivery || !isSameDelivery(params, delivery)) return 'fallback'

    onStageChange?.(delivery.stage, BRIDGE_STAGE_LABELS[delivery.stage] || 'Awaiting Destination Confirmation')

    if (delivery.status === 'confirmed' && delivery.destTxHash) {
      await applyServerDelivery(params, delivery)
      return 'handled'
    }

    if (!workflowStarted) {
      // Server workflow could not start (e.g. offline/local environment without flow endpoint);
      // let client-side polling take over seamlessly.
      return 'fallback'
    }

    const deliveryKey = delivery.deliveryKey
    const maxSseReconnects = 120 // ~50 minutes of 25s SSE windows
    let consecutiveErrors = 0

    for (let windowIdx = 0; windowIdx < maxSseReconnects; windowIdx++) {
      if (signal.aborted) return 'handled'

      try {
        const sseRes = await fetch(
          `/api/bridge?key=${encodeURIComponent(deliveryKey)}&stream=1`,
          {
            method: 'GET',
            headers: { Accept: 'text/event-stream' },
            signal,
          }
        )
        if (!sseRes.ok || !sseRes.body) {
          consecutiveErrors++
          if (consecutiveErrors >= 3) return 'fallback'
          await new Promise((r) => setTimeout(r, 2000))
          continue
        }

        consecutiveErrors = 0
        const reader = sseRes.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let shouldReconnect = false

        while (!signal.aborted) {
          const { done, value } = await reader.read()
          if (done) break

          buffer += decoder.decode(value, { stream: true })
          const frames = buffer.split('\n\n')
          buffer = frames.pop() || ''

          for (const frame of frames) {
            if (!frame.trim() || frame.startsWith(':')) continue
            let eventType = 'message'
            const dataLines: string[] = []
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) eventType = line.slice(6).trim()
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
            }
            if (eventType === 'reconnect') {
              shouldReconnect = true
              continue
            }
            if (eventType === 'paused') {
              await cancelReaderSafely(reader)
              return 'handled'
            }
            if (eventType === 'missing') {
              await cancelReaderSafely(reader)
              return 'fallback'
            }
            if (eventType === 'status' && dataLines.length > 0) {
              const latest = JSON.parse(dataLines.join('\n')) as ServerBridgeDeliveryRecord
              if (latest.deliveryKey !== deliveryKey) continue
              onStageChange?.(
                latest.stage,
                BRIDGE_STAGE_LABELS[latest.stage] || 'Awaiting Destination Confirmation'
              )
              if (latest.status === 'confirmed' && latest.destTxHash) {
                await cancelReaderSafely(reader)
                await applyServerDelivery(params, latest)
                return 'handled'
              }
              if (latest.status === 'failed' || latest.status === 'expired') {
                await cancelReaderSafely(reader)
                updateBroadcast(broadcastId, {
                  title: latest.status === 'expired' ? 'Bridge Attestation Expired' : 'Bridge Delivery Failed',
                  status: 'failed',
                  badgeText: latest.status === 'expired' ? 'Expired' : 'Failed',
                  message: latest.error || BRIDGE_STAGE_LABELS[latest.stage],
                })
                return 'handled'
              }
            }
          }
        }

        await cancelReaderSafely(reader)
        if (signal.aborted) return 'handled'
        if (!shouldReconnect) {
          // Small pause before re-subscribing if stream closed cleanly without reconnect tag.
          await new Promise((r) => setTimeout(r, 1000))
        }
      } catch (streamErr) {
        if (signal.aborted) return 'handled'
        consecutiveErrors++
        bridgeLog.debug('Bridge SSE reconnect notice:', streamErr)
        if (consecutiveErrors >= 3) return 'fallback'
        await new Promise((r) => setTimeout(r, 2000))
      }
    }

    return 'fallback'
  } catch (err) {
    if (signal.aborted) return 'handled'
    bridgeLog.debug('Server workflow bridge tracker unavailable, falling back to local poll:', err)
    return 'fallback'
  }
}

/**
 * Reconciles background-confirmed bridge deliveries for a wallet on reopen/reload.
 */
export async function syncPendingBridgeDeliveries(address?: string): Promise<ServerBridgeDeliveryRecord[]> {
  if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address) || typeof fetch !== 'function') return []
  try {
    const res = await fetch(`/api/bridge?address=${encodeURIComponent(address)}`)
    if (!res.ok) return []
    const payload: any = await res.json().catch(() => null)
    const deliveries: ServerBridgeDeliveryRecord[] = Array.isArray(payload?.deliveries)
      ? payload.deliveries
      : []
    if (deliveries.some((d) => d.status === 'confirmed')) {
      notifyHistoryUpdated(address)
    }
    return deliveries
  } catch {
    return []
  }
}

/**
 * Tracks destination transaction settlement: prefers the durable Vercel Workflow +
 * Redis SSE stream so tracking survives modal closes/reloads, and falls back to
 * client-side Gateway/CCTP polling when the server tracker is unavailable.
 */
export async function pollDestinationDelivery(
  params: DestinationDeliveryPollParams
): Promise<void> {
  const {
    isGateway,
    transferSpeed,
    gatewayTransferId,
    burnTxHash,
    mintTxHash,
    sourceChain,
    destChain,
    targetRecipient,
    amount,
    deliveredTokenSymbol,
    networkMode,
    expectedMaxFeeUnits,
    signal,
    setIsBridgePending,
    updateBroadcast,
    onStageChange,
  } = params

  try {
    const serverOutcome = await trackViaServerWorkflowSse(params)
    if (serverOutcome === 'handled' || signal.aborted) return

    let resolvedDestTx: string | undefined = undefined
    let confirmedCctpReceivedAmount: string | undefined = undefined

    if (isGateway && gatewayTransferId) {
      bridgeLog.debug('Polling Circle Gateway Forwarding for real destination tx:', gatewayTransferId)
      onStageChange?.('attestation_pending', BRIDGE_STAGE_LABELS.attestation_pending)
      const forwarded = await pollForwardedGatewayTransfer(gatewayTransferId, {
        maxAttempts: 30,
        intervalMs: 2500,
        destChain,
        recipient: targetRecipient,
        amount,
        signal,
      })
      if ((forwarded.status === 'confirmed' || forwarded.status === 'finalized') && forwarded.txHash) {
        resolvedDestTx = forwarded.txHash
      }
    } else if (!isGateway && burnTxHash && burnTxHash.startsWith('0x')) {
      bridgeLog.debug('Polling Circle CCTP destination mint for real destination tx:', burnTxHash)
      onStageChange?.('attestation_pending', BRIDGE_STAGE_LABELS.attestation_pending)
      const cctpDest = await pollCctpDestinationTx({
        sourceChain,
        destChain,
        burnTxHash,
        recipientAddress: targetRecipient,
        amount,
        tokenSymbol: deliveredTokenSymbol,
        mintTxHash: mintTxHash || undefined,
        expectedMaxFeeUnits,
        maxAttempts: 300,
        intervalMs: 3000,
        signal,
      })
      if (cctpDest.status === 'confirmed' && cctpDest.destTxHash && /^0x[0-9a-fA-F]{64}$/.test(cctpDest.destTxHash)) {
        resolvedDestTx = cctpDest.destTxHash
        confirmedCctpReceivedAmount = cctpDest.receivedAmount
      } else {
        bridgeLog.warn(
          `Background CCTP destination poll ended without confirmation for burn ${burnTxHash} → status: ${cctpDest.status}`
        )
      }
    }

    if (
      resolvedDestTx &&
      isGateway &&
      !(await verifyDestinationUsdcMint(
        destChain,
        resolvedDestTx,
        targetRecipient,
        amount,
        gatewayTransferFeeCeiling(amount),
        networkMode
      ))
    ) {
      resolvedDestTx = undefined
    }

    if (resolvedDestTx) {
      bridgeLog.debug('Real destination tx confirmed on-chain:', resolvedDestTx)
      onStageChange?.('confirmed', BRIDGE_STAGE_LABELS.confirmed)
      await applyConfirmedDelivery({
        ...params,
        destTxHash: resolvedDestTx,
        receivedAmount: confirmedCctpReceivedAmount,
      })
    } else if (!signal.aborted) {
      setIsBridgePending(false)
      updateBroadcast(params.broadcastId, {
        title: 'Bridge Delivery Failed',
        status: 'failed',
        badgeText: 'Failed',
        message: 'Destination confirmation timed out. Check your explorer or history before retrying.',
      })
    }
  } catch (pollingErr) {
    bridgeLog.warn('Background destination tx resolution notice:', pollingErr)
    if (!signal.aborted) {
      setIsBridgePending(false)
      updateBroadcast(params.broadcastId, {
        title: 'Bridge Delivery Failed',
        status: 'failed',
        badgeText: 'Failed',
        message: 'Unable to confirm destination delivery. Check your explorer or history before retrying.',
      })
    }
  }
}

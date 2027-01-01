// workflows/bridgeDeliverySteps.ts
//
// Node.js-capable durable step functions for tracking cross-chain bridge
// settlement on the destination chain (Circle Gateway + CCTP v2 + CCTP-X)
// and persisting live stage transitions into Redis + history.

import { formatUnits, parseAbi, type Hex } from 'viem'
import {
  getBridgeDelivery,
  isTerminalBridgeStatus,
  saveBridgeDelivery,
  type BridgeDeliveryMode,
  type BridgeDeliveryRecord,
  type BridgeDeliveryStage,
  type BridgeDeliveryStatus,
} from '../api/_utils/bridgeTracking.js'
import { settleServerBridgeHistory } from '../api/_utils/historyStore.js'
import { recordBridgeDeliveryDuration } from '../api/_utils/bridgeEta.js'
import {
  TX_HASH_RE,
  createServerPublicClient,
  getBridgeTokenAddress,
  getBridgeTokenDecimals,
  parseBridgeMessage,
  readCctpDelivery,
  readGatewayDelivery,
  readGatewayTransfer,
  type BridgeMessage,
} from '../api/_utils/bridgeProof.js'
import {
  CIRCLE_ENDPOINTS,
  getCctpContractsForChain,
  getNetwork,
  IS_TESTNET,
  type NetworkMode,
} from '../src/config/networks/networkRegistry.js'
import { getExplorerTxUrl } from '../src/config/sendConfig.js'

export interface BridgeDeliveryWorkflowInput {
  deliveryKey: string
  mode: BridgeDeliveryMode
  transferSpeed?: 'FAST' | 'SLOW'
  networkMode?: NetworkMode
  sourceChain: string
  destChain: string
  amount: string
  tokenSymbol: string
  expectedMaxFeeUnits?: string
  recipientAddress: string
  userAddress?: string
  burnTxHash?: string
  gatewayTransferId?: string
  mintTxHash?: string
  isPrivate?: boolean
  partiesVerified?: boolean
  sourceMessage?: string
}

export interface BridgeDeliveryProbeResult {
  done: boolean
  status: BridgeDeliveryStatus
  stage: BridgeDeliveryStage
  destTxHash?: string
  receivedAmount?: string
  destFee?: string
}

const INITIAL_LOOKBACK_BLOCKS = 2000n
const MAX_LOGS_WINDOW_BLOCKS = 999n
const NARROW_LOGS_WINDOW_BLOCKS = 99n

const MESSAGE_RECEIVED_ABI = parseAbi([
  'event MessageReceived(address indexed caller, uint32 sourceDomain, bytes32 indexed nonce, bytes32 sender, uint32 indexed finalityThresholdExecuted, bytes messageBody)',
])

function resolveDeliveryMode(sourceChain: string, destChain: string): NetworkMode {
  const srcNet = getNetwork(sourceChain)
  if (srcNet) return srcNet.testnet ? 'testnet' : 'mainnet'
  const destNet = getNetwork(destChain)
  if (destNet) return destNet.testnet ? 'testnet' : 'mainnet'
  return IS_TESTNET ? 'testnet' : 'mainnet'
}

async function fetchTxBlockTimestampSec(chainKey: string, txHash?: string): Promise<number | null> {
  if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return null
  const client = createServerPublicClient(chainKey)
  if (!client) return null
  try {
    const receipt = await client.getTransactionReceipt({ hash: txHash as Hex })
    const block = await client.getBlock({ blockNumber: receipt.blockNumber })
    const ts = Number(block.timestamp)
    return Number.isFinite(ts) && ts > 0 ? ts : null
  } catch {
    return null
  }
}

async function recordConfirmedDeliveryEta(
  record: BridgeDeliveryRecord,
  destTxHash: string,
  effectiveMode: NetworkMode
): Promise<void> {
  try {
    let durationSec: number | null = null

    if (record.mode === 'direct' && record.burnTxHash) {
      const [burnTs, destTs] = await Promise.all([
        fetchTxBlockTimestampSec(record.sourceChain, record.burnTxHash),
        fetchTxBlockTimestampSec(record.destChain, destTxHash),
      ])
      if (burnTs !== null && destTs !== null && destTs > burnTs) {
        durationSec = destTs - burnTs
      }
    } else if (record.mode === 'gateway') {
      const destTs = await fetchTxBlockTimestampSec(record.destChain, destTxHash)
      if (destTs !== null && destTs * 1000 >= record.createdAt) {
        durationSec = Math.max(1, Math.round((destTs * 1000 - record.createdAt) / 1000))
      }
    }

    if (durationSec !== null) {
      await recordBridgeDeliveryDuration({
        networkMode: effectiveMode,
        mode: record.mode,
        transferSpeed: record.transferSpeed,
        sourceChain: record.sourceChain,
        destChain: record.destChain,
        durationSec,
      })
    }
  } catch {
    // ETA telemetry must never block or fail delivery settlement.
  }
}

async function resolveDestGasFee(
  chainKey: string,
  receipt: { gasUsed?: bigint; effectiveGasPrice?: bigint }
): Promise<string | undefined> {
  if (typeof receipt.gasUsed !== 'bigint' || typeof receipt.effectiveGasPrice !== 'bigint') {
    return undefined
  }
  const net = getNetwork(chainKey)
  const decimals = net?.nativeCurrency?.decimals ?? 18
  const symbol = net?.nativeCurrency?.symbol ?? 'NATIVE'
  const value = Number(formatUnits(receipt.gasUsed * receipt.effectiveGasPrice, decimals))
  if (!Number.isFinite(value) || value < 0) return undefined
  const display =
    value === 0 ? '0' : value.toFixed(8).replace(/0+$/, '').replace(/\.$/, '')
  return `${display} ${symbol}`
}

/** Circle's copy of our burn message: same signed content, now with its nonce and attestation. */
function findAttestedMessage(messages: unknown, source: BridgeMessage, sourceChain: string): { iris: any; message: BridgeMessage } | null {
  for (const iris of Array.isArray(messages) ? messages : []) {
    if (iris?.status !== 'complete') continue
    const message = parseBridgeMessage(iris.message, sourceChain)
    if (
      message &&
      message.kind === source.kind &&
      message.sourceDomain === source.sourceDomain &&
      message.destDomain === source.destDomain &&
      message.signedBody === source.signedBody
    ) return { iris, message }
  }
  return null
}

/**
 * Durable step: performs a single non-blocking probe for destination settlement,
 * persists updated progress (and bounded `lastScannedBlock`) to Redis, and settles
 * persistent history on confirmation.
 */
export async function probeBridgeDeliveryStep(
  input: BridgeDeliveryWorkflowInput
): Promise<BridgeDeliveryProbeResult> {
  'use step'

  const now = Date.now()
  let record: BridgeDeliveryRecord = (await getBridgeDelivery(input.deliveryKey)) ?? {
    deliveryKey: input.deliveryKey,
    mode: input.mode,
    ...(input.transferSpeed ? { transferSpeed: input.transferSpeed } : {}),
    ...(input.networkMode ? { networkMode: input.networkMode } : {}),
    sourceChain: input.sourceChain,
    destChain: input.destChain,
    amount: input.amount,
    tokenSymbol: input.tokenSymbol,
    ...(input.expectedMaxFeeUnits !== undefined ? { expectedMaxFeeUnits: input.expectedMaxFeeUnits } : {}),
    recipientAddress: input.recipientAddress,
    userAddress: input.userAddress,
    burnTxHash: input.burnTxHash,
    gatewayTransferId: input.gatewayTransferId,
    mintTxHash: input.mintTxHash,
    ...(input.isPrivate ? { isPrivate: true } : {}),
    ...(input.partiesVerified ? { partiesVerified: true } : {}),
    ...(input.sourceMessage ? { sourceMessage: input.sourceMessage } : {}),
    stage: 'source_submitted',
    status: 'pending',
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  }

  if (isTerminalBridgeStatus(record.status)) {
    return {
      done: true,
      status: record.status,
      stage: record.stage,
      destTxHash: record.destTxHash,
      receivedAmount: record.receivedAmount,
      destFee: record.destFee,
    }
  }

  record = {
    ...record,
    attempts: record.attempts + 1,
    stage: record.stage === 'source_submitted' ? 'attestation_pending' : record.stage,
  }

  const effectiveMode = resolveDeliveryMode(record.sourceChain, record.destChain)

  const settleConfirmed = async (
    destTxHash: string,
    receivedAmount: string,
    destFee: string | undefined
  ): Promise<BridgeDeliveryProbeResult> => {
    record.status = 'confirmed'
    record.stage = 'confirmed'
    record.destTxHash = destTxHash
    record.destExplorerUrl = getExplorerTxUrl(record.destChain, destTxHash, effectiveMode)
    record.receivedAmount = receivedAmount
    record.destFee = destFee
    await saveBridgeDelivery(record)
    await recordConfirmedDeliveryEta(record, destTxHash, effectiveMode)
    if (record.partiesVerified && record.userAddress) {
      await settleServerBridgeHistory({
        sourceTxHash: record.burnTxHash,
        destTxHash,
        amount: record.amount,
        tokenSymbol: record.tokenSymbol,
        sourceChain: record.sourceChain,
        destChain: record.destChain,
        networkMode: effectiveMode,
        recipient: record.recipientAddress,
        userAddress: record.userAddress,
        isPrivate: record.isPrivate,
      })
    }
    return { done: true, status: 'confirmed', stage: 'confirmed', destTxHash, receivedAmount, destFee }
  }

  // ── Path A: Circle Gateway Forwarding ────────────────────────────────────────
  if (record.mode === 'gateway' && record.gatewayTransferId) {
    const transfer = await readGatewayTransfer(record.gatewayTransferId, effectiveMode)
    if (transfer.status === 'found') {
      const details = transfer.details
      const gwStatus = String(details.status || '')
      if (gwStatus === 'confirmed' || gwStatus === 'finalized') {
        record.stage = 'attestation_ready'
        const fwd = details.forwardingDetails || {}
        const txHash =
          details.transactionHash || details.txHash || fwd.transactionHash || fwd.txHash || fwd.mintTransactionHash
        const client = createServerPublicClient(record.destChain)
        if (client && typeof txHash === 'string' && TX_HASH_RE.test(txHash)) {
          try {
            const receipt = await client.getTransactionReceipt({ hash: txHash as Hex })
            const delivery = readGatewayDelivery(receipt, details, record, effectiveMode)
            if (delivery) {
              // The mint names the wallet that paid. Another claimed wallet gets no row in its history.
              if (record.userAddress && delivery.owners.includes(record.userAddress.toLowerCase())) {
                record.partiesVerified = true
              } else {
                record.userAddress = undefined
              }
              return await settleConfirmed(txHash, formatUnits(delivery.units, 6), await resolveDestGasFee(record.destChain, receipt))
            }
          } catch (err) {
            console.warn('[bridgeDeliveryStep] Gateway receipt not readable yet:', err instanceof Error ? err.message : err)
          }
        }
      } else if (gwStatus === 'failed' || gwStatus === 'expired') {
        record.status = gwStatus
        record.stage = gwStatus
        record.error =
          String(details.forwardingDetails?.failureReason || '').slice(0, 300) ||
          (gwStatus === 'expired' ? 'Attestation expired before forwarding' : 'Forwarding service failure')
        await saveBridgeDelivery(record)
        return { done: true, status: record.status, stage: record.stage }
      }
    }

    await saveBridgeDelivery(record)
    return { done: false, status: record.status, stage: record.stage }
  }

  // ── Path B: Direct CCTP v2 / CCTP-X ──────────────────────────────────────────
  const source = parseBridgeMessage(record.sourceMessage, record.sourceChain)
  const destToken = getBridgeTokenAddress(record.destChain, record.tokenSymbol)
  const destClient = createServerPublicClient(record.destChain)
  if (!source || !destToken || !destClient || !record.burnTxHash || !TX_HASH_RE.test(record.burnTxHash)) {
    // Without the message from the source receipt nothing could ever prove this delivery.
    record.error = 'The source transaction was not verified; tracking stopped.'
    await saveBridgeDelivery(record)
    return { done: true, status: record.status, stage: record.stage }
  }
  const decimals = getBridgeTokenDecimals(record.destChain, record.tokenSymbol, effectiveMode)

  try {
    const irisRes = await fetch(
      `${CIRCLE_ENDPOINTS.iris[effectiveMode]}/v2/messages/${source.sourceDomain}?transactionHash=${record.burnTxHash}`,
      { signal: AbortSignal.timeout(8000) }
    )
    const attested = irisRes.ok
      ? findAttestedMessage(((await irisRes.json()) as any)?.messages, source, record.sourceChain)
      : null

    if (attested) {
      record.stage = 'attestation_ready'
      const settleIfDelivered = async (txHash: string) => {
        const receipt = await destClient.getTransactionReceipt({ hash: txHash as Hex })
        const units = readCctpDelivery(receipt, attested.message, record.destChain, destToken)
        return units === null
          ? null
          : settleConfirmed(txHash, formatUnits(units, decimals), await resolveDestGasFee(record.destChain, receipt))
      }

      // 1. Hashes named by Circle or by the browser: both are only candidates.
      const candidates = new Set(
        [attested.iris.forwardTxHash, attested.iris.destinationMintTxHash, record.mintTxHash]
          .filter((hash): hash is string => typeof hash === 'string' && TX_HASH_RE.test(hash))
          .map((hash) => hash.toLowerCase())
      )
      for (const hash of candidates) {
        try {
          const settled = await settleIfDelivered(hash)
          if (settled) return settled
        } catch (err) {
          console.warn('[bridgeDeliveryStep] Candidate mint not readable yet:', err instanceof Error ? err.message : err)
        }
      }

      // 2. Sliding bounded destination MessageReceived log scan by message nonce
      const latestBlock = await destClient.getBlockNumber()
      const fromBlock = record.lastScannedBlock
        ? BigInt(record.lastScannedBlock) + 1n
        : latestBlock > INITIAL_LOOKBACK_BLOCKS
          ? latestBlock - INITIAL_LOOKBACK_BLOCKS
          : 0n
      if (fromBlock <= latestBlock) {
        const scan = (toBlock: bigint) =>
          destClient.getLogs({
            address: getCctpContractsForChain(record.destChain).messageTransmitter,
            event: MESSAGE_RECEIVED_ABI[0],
            args: { nonce: `0x${attested.message.nonce.toString(16).padStart(64, '0')}` as Hex },
            fromBlock,
            toBlock,
          })
        const windowEnd = (size: bigint) => (fromBlock + size < latestBlock ? fromBlock + size : latestBlock)

        let toBlock = windowEnd(MAX_LOGS_WINDOW_BLOCKS)
        let logs: Awaited<ReturnType<typeof scan>>
        try {
          logs = await scan(toBlock)
        } catch (logsErr) {
          // Public RPCs on chains like Edge and X Layer cap eth_getLogs to <= 100 blocks.
          if (toBlock - fromBlock <= NARROW_LOGS_WINDOW_BLOCKS) throw logsErr
          toBlock = windowEnd(NARROW_LOGS_WINDOW_BLOCKS)
          logs = await scan(toBlock)
        }

        for (const entry of logs) {
          const settled = entry.transactionHash ? await settleIfDelivered(entry.transactionHash) : null
          if (settled) return settled
        }
        // Only now: a receipt that could not be read must be found again by the next probe.
        record.lastScannedBlock = toBlock.toString()
      }
    }
  } catch (err) {
    console.warn('[bridgeDeliveryStep] CCTP probe error:', err instanceof Error ? err.message : err)
  }

  await saveBridgeDelivery(record)
  return { done: false, status: record.status, stage: record.stage }
}

/**
 * Marks a delivery as paused after exhausting the active tracking window without
 * overwriting any concurrent confirmation.
 */
export async function finalizeTimeoutStep(
  deliveryKey: string
): Promise<BridgeDeliveryProbeResult> {
  'use step'

  const existing = await getBridgeDelivery(deliveryKey)
  if (!existing) {
    return { done: true, status: 'pending', stage: 'attestation_pending' }
  }
  if (isTerminalBridgeStatus(existing.status)) {
    return {
      done: true,
      status: existing.status,
      stage: existing.stage,
      destTxHash: existing.destTxHash,
      receivedAmount: existing.receivedAmount,
      destFee: existing.destFee,
    }
  }

  await saveBridgeDelivery({
    ...existing,
    error: 'Active tracking window elapsed; source transaction remains submitted.',
  })
  return {
    done: true,
    status: existing.status,
    stage: existing.stage,
  }
}

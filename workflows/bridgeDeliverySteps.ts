// workflows/bridgeDeliverySteps.ts
//
// Node.js-capable durable step functions for tracking cross-chain bridge
// settlement on the destination chain (Circle Gateway + CCTP v2 + CCTP-X)
// and persisting live stage transitions into Redis + history.

import {
  createPublicClient,
  decodeEventLog,
  erc20Abi,
  fallback,
  formatUnits,
  http,
  parseUnits,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem'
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
  getGatewayApiUrl,
  getUsdcAddressesForMode,
} from '../src/config/gatewayConfig.js'
import {
  getNonUsdcTokenDeploymentsForMode,
  normalizeMatrixToken,
  type NonUsdcBridgeToken,
} from '../src/config/bridgeRouteMatrix.js'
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

const CCTP_MESSAGE_RECEIVED_ABI = [
  {
    type: 'event',
    name: 'MessageReceived',
    inputs: [
      { type: 'address', indexed: true, name: 'caller' },
      { type: 'uint32', indexed: false, name: 'sourceDomain' },
      { type: 'bytes32', indexed: true, name: 'nonce' },
      { type: 'bytes32', indexed: false, name: 'sender' },
      { type: 'uint32', indexed: true, name: 'finalityThresholdExecuted' },
      { type: 'bytes', indexed: false, name: 'messageBody' },
    ],
  },
] as const

const CCTP_BURN_RECEIVED_ABI = [
  {
    type: 'event',
    name: 'MintAndWithdraw',
    inputs: [
      { type: 'address', indexed: true, name: 'mintRecipient' },
      { type: 'uint256', indexed: false, name: 'amount' },
      { type: 'address', indexed: true, name: 'mintToken' },
      { type: 'uint256', indexed: false, name: 'feeCollected' },
    ],
  },
] as const

function normalizeAddressLike(val?: string | null): string | null {
  if (!val) return null
  const lower = val.toLowerCase().trim()
  if (/^0x[0-9a-f]{40}$/.test(lower)) return lower
  if (/^0x[0-9a-f]{64}$/.test(lower)) return `0x${lower.slice(-40)}`
  return null
}

function isSameAddress(a?: string | null, b?: string | null): boolean {
  const na = normalizeAddressLike(a)
  const nb = normalizeAddressLike(b)
  return Boolean(na && nb && na === nb)
}

function resolveDeliveryMode(sourceChain: string, destChain: string): NetworkMode {
  const srcNet = getNetwork(sourceChain)
  if (srcNet) return srcNet.testnet ? 'testnet' : 'mainnet'
  const destNet = getNetwork(destChain)
  if (destNet) return destNet.testnet ? 'testnet' : 'mainnet'
  return IS_TESTNET ? 'testnet' : 'mainnet'
}

function getBridgeTokenAddress(chainKey: string, tokenSymbol?: string): Address | undefined {
  const symbol = normalizeMatrixToken(tokenSymbol ?? 'USDC')
  const tokenAddr = getNetwork(chainKey)?.tokens?.[symbol]
  return tokenAddr && tokenAddr.startsWith('0x') ? (tokenAddr as Address) : undefined
}

function getBridgeTokenDecimals(
  chainKey: string,
  tokenSymbol: string | undefined,
  mode: NetworkMode
): number {
  const symbol = normalizeMatrixToken(tokenSymbol ?? 'USDC')
  if (symbol === 'USDC') return 6
  const chainDecimals = getNetwork(chainKey)?.tokenDecimals?.[symbol]
  if (typeof chainDecimals === 'number') return chainDecimals
  const deployment = getNonUsdcTokenDeploymentsForMode(mode)[symbol as NonUsdcBridgeToken]
  return deployment?.decimals ?? 6
}

function gatewayTransferFeeCeiling(amount: string): bigint {
  try {
    const units = parseUnits(amount, 6)
    if (units <= 0n) return 0n
    return (units * 5n + 99_999n) / 100_000n
  } catch {
    return 0n
  }
}

function createServerPublicClient(chainKey: string) {
  const net = getNetwork(chainKey)
  if (!net?.viemChain) return null
  const urls = Array.from(
    new Set([
      ...(net.rpcUrls.primary ? [net.rpcUrls.primary] : []),
      ...net.rpcUrls.fallbacks,
      ...(net.viemChain.rpcUrls?.default?.http ?? []),
    ])
  ).filter((u) => typeof u === 'string' && u.startsWith('http'))
  if (urls.length === 0) return null

  const transports = urls.slice(0, 4).map((url) => http(url, { timeout: 8000, retryCount: 1 }))
  return createPublicClient({
    chain: net.viemChain,
    transport: transports.length > 1 ? fallback(transports) : transports[0],
  })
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
    const now = Date.now()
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

    if (durationSec === null && record.createdAt > 0 && now > record.createdAt) {
      durationSec = Math.max(1, Math.round((now - record.createdAt) / 1000))
    }

    if (durationSec !== null) {
      await recordBridgeDeliveryDuration({
        networkMode: effectiveMode,
        mode: record.mode,
        transferSpeed: record.transferSpeed,
        sourceChain: record.sourceChain,
        destChain: record.destChain,
        durationSec,
        now,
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

async function verifyGatewayReceipt(
  destChain: string,
  txHash: string,
  recipient: string,
  amount: string,
  mode: NetworkMode
): Promise<{ receivedAmount: string; destFee?: string } | null> {
  const destNet = getNetwork(destChain)
  const usdcAddress =
    getUsdcAddressesForMode(mode)[destChain] ??
    (destNet?.tokens?.USDC?.startsWith('0x') ? (destNet.tokens.USDC as Address) : undefined)
  const client = createServerPublicClient(destChain)
  if (!client || !usdcAddress || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return null

  try {
    const receipt = await client.getTransactionReceipt({ hash: txHash as Hex })
    if (!receipt || receipt.status !== 'success') return null

    let mintedUnits: bigint | null = null
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== usdcAddress.toLowerCase()) continue
      try {
        const decoded = decodeEventLog({
          abi: erc20Abi,
          data: log.data,
          topics: log.topics,
        })
        if (decoded.eventName !== 'Transfer') continue
        const args = decoded.args as { from: Address; to: Address; value: bigint }
        if (
          args.from.toLowerCase() === zeroAddress &&
          args.to.toLowerCase() === recipient.toLowerCase()
        ) {
          mintedUnits = args.value
          break
        }
      } catch {
        // Ignore non-Transfer logs.
      }
    }

    if (mintedUnits === null) return null
    const expectedUnits = parseUnits(amount, 6)
    const ceiling = gatewayTransferFeeCeiling(amount)
    const minReceived = expectedUnits > ceiling ? expectedUnits - ceiling : 0n
    if (mintedUnits < minReceived) return null

    const destFee = await resolveDestGasFee(destChain, receipt)
    return {
      receivedAmount: formatUnits(mintedUnits, 6),
      destFee,
    }
  } catch {
    return null
  }
}

async function verifyCctpReceipt(
  destChain: string,
  txHash: string,
  recipient: string,
  destToken: Address,
  decimals: number,
  expectedAmountUnits: bigint | null
): Promise<{ destTxHash: string; receivedAmount?: string; destFee?: string } | null> {
  const client = createServerPublicClient(destChain)
  if (!client || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return null

  try {
    const receipt = await client.getTransactionReceipt({ hash: txHash as Hex })
    if (!receipt || receipt.status !== 'success') return null

    const tokenMessenger = getCctpContractsForChain(destChain).tokenMessenger.toLowerCase()

    // 1. Prefer TokenMessengerV2 MintAndWithdraw (standard CCTP v2 USDC/EURC)
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== tokenMessenger) continue
      try {
        const decoded = decodeEventLog({
          abi: CCTP_BURN_RECEIVED_ABI,
          data: log.data,
          topics: log.topics,
        })
        const args = decoded.args as {
          mintRecipient: Address
          amount: bigint
          mintToken: Address
          feeCollected: bigint
        }
        if (
          isSameAddress(args.mintRecipient, recipient) &&
          isSameAddress(args.mintToken, destToken)
        ) {
          const destFee = await resolveDestGasFee(destChain, receipt)
          return {
            destTxHash: receipt.transactionHash,
            receivedAmount: formatUnits(args.amount, decimals),
            destFee,
          }
        }
      } catch {
        // Ignore other TokenMessenger events.
      }
    }

    // 2. Fallback: ERC-20 Transfer to recipient on destToken (covers CCTP-X wETH/cirBTC forwarder mints)
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== destToken.toLowerCase()) continue
      try {
        const decoded = decodeEventLog({
          abi: erc20Abi,
          data: log.data,
          topics: log.topics,
        })
        if (decoded.eventName !== 'Transfer') continue
        const args = decoded.args as { from: Address; to: Address; value: bigint }
        if (args.to.toLowerCase() === recipient.toLowerCase()) {
          if (expectedAmountUnits !== null && args.value === 0n) continue
          const destFee = await resolveDestGasFee(destChain, receipt)
          return {
            destTxHash: receipt.transactionHash,
            receivedAmount: formatUnits(args.value, decimals),
            destFee,
          }
        }
      } catch {
        // Ignore non-Transfer logs.
      }
    }

    return null
  } catch {
    return null
  }
}

function parseCctpNonce(rawNonce: unknown): bigint | null {
  if (typeof rawNonce !== 'string' && typeof rawNonce !== 'number' && typeof rawNonce !== 'bigint') {
    return null
  }
  try {
    return BigInt(rawNonce)
  } catch {
    return null
  }
}

function messageAmountMatches(
  body: any,
  expectedUnits: bigint | null,
  expectedMaxFeeUnits?: string
): boolean {
  if (expectedUnits === null) return true
  if (body?.amount === undefined || body?.amount === null) return true
  try {
    const msgAmount = BigInt(body.amount)
    if (msgAmount === expectedUnits) return true
    if (expectedMaxFeeUnits && /^\d+$/.test(expectedMaxFeeUnits)) {
      const expectedMaxFee = BigInt(expectedMaxFeeUnits)
      if (msgAmount === expectedUnits + expectedMaxFee) return true
    }
    // Forwarded transfers may include reserved maxFee on top of user's net amount.
    if (msgAmount > expectedUnits) {
      const maxFee = body?.maxFee !== undefined ? BigInt(body.maxFee) : expectedUnits / 10n + 1_000_000n
      return msgAmount - expectedUnits <= maxFee
    }
    return false
  } catch {
    return false
  }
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

  // ── Path A: Circle Gateway Forwarding ────────────────────────────────────────
  if (record.mode === 'gateway' && record.gatewayTransferId) {
    try {
      const gatewayApiUrl = getGatewayApiUrl(effectiveMode)
      const res = await fetch(`${gatewayApiUrl}/transfer/${record.gatewayTransferId}`, {
        signal: AbortSignal.timeout(8000),
      })
      if (res.ok) {
        const details: any = await res.json()
        const gwStatus = String(details?.status || '')
        if (gwStatus === 'confirmed' || gwStatus === 'finalized') {
          record.stage = 'attestation_ready'
          const fwd = details?.forwardingDetails || {}
          const txHash =
            fwd.transactionHash ||
            fwd.txHash ||
            fwd.mintTransactionHash ||
            details?.transactionHash ||
            details?.txHash
          if (typeof txHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(txHash)) {
            const verified = await verifyGatewayReceipt(
              record.destChain,
              txHash,
              record.recipientAddress,
              record.amount,
              effectiveMode
            )
            if (verified) {
              record.status = 'confirmed'
              record.stage = 'confirmed'
              record.destTxHash = txHash
              record.destExplorerUrl = getExplorerTxUrl(record.destChain, txHash, effectiveMode)
              record.receivedAmount = verified.receivedAmount
              record.destFee = verified.destFee
              await saveBridgeDelivery(record)
              await recordConfirmedDeliveryEta(record, txHash, effectiveMode)
              await settleServerBridgeHistory({
                sourceTxHash: record.burnTxHash,
                destTxHash: txHash,
                amount: record.amount,
                tokenSymbol: record.tokenSymbol,
                sourceChain: record.sourceChain,
                destChain: record.destChain,
                networkMode: effectiveMode,
                recipient: record.recipientAddress,
                userAddress: record.userAddress,
              })
              return {
                done: true,
                status: 'confirmed',
                stage: 'confirmed',
                destTxHash: txHash,
                receivedAmount: verified.receivedAmount,
                destFee: verified.destFee,
              }
            }
          }
        } else if (gwStatus === 'failed' || gwStatus === 'expired') {
          record.status = gwStatus === 'expired' ? 'expired' : 'failed'
          record.stage = record.status
          record.error =
            details?.forwardingDetails?.failureReason ||
            (gwStatus === 'expired' ? 'Attestation expired before forwarding' : 'Forwarding service failure')
          await saveBridgeDelivery(record)
          return { done: true, status: record.status, stage: record.stage }
        }
      }
    } catch (err) {
      console.warn('[bridgeDeliveryStep] Gateway probe error:', err instanceof Error ? err.message : err)
    }

    await saveBridgeDelivery(record)
    return { done: false, status: record.status, stage: record.stage }
  }

  // ── Path B: Direct CCTP v2 / CCTP-X ──────────────────────────────────────────
  const sourceDomain = getNetwork(record.sourceChain)?.cctpDomain
  const destDomain = getNetwork(record.destChain)?.cctpDomain
  const sourceToken = getBridgeTokenAddress(record.sourceChain, record.tokenSymbol)
  const destToken = getBridgeTokenAddress(record.destChain, record.tokenSymbol)
  const decimals = getBridgeTokenDecimals(record.destChain, record.tokenSymbol, effectiveMode)

  let expectedUnits: bigint | null = null
  try {
    if (record.amount && /^\d+(?:\.\d+)?$/.test(record.amount)) {
      expectedUnits = parseUnits(record.amount, decimals)
    }
  } catch {
    expectedUnits = null
  }

  const settleConfirmed = async (hit: {
    destTxHash: string
    receivedAmount?: string
    destFee?: string
  }): Promise<BridgeDeliveryProbeResult> => {
    record.status = 'confirmed'
    record.stage = 'confirmed'
    record.destTxHash = hit.destTxHash
    record.destExplorerUrl = getExplorerTxUrl(record.destChain, hit.destTxHash, effectiveMode)
    record.receivedAmount = hit.receivedAmount
    record.destFee = hit.destFee
    await saveBridgeDelivery(record)
    await recordConfirmedDeliveryEta(record, hit.destTxHash, effectiveMode)
    await settleServerBridgeHistory({
      sourceTxHash: record.burnTxHash,
      destTxHash: hit.destTxHash,
      amount: record.amount,
      tokenSymbol: record.tokenSymbol,
      sourceChain: record.sourceChain,
      destChain: record.destChain,
      networkMode: effectiveMode,
      recipient: record.recipientAddress,
      userAddress: record.userAddress,
    })
    return {
      done: true,
      status: 'confirmed',
      stage: 'confirmed',
      destTxHash: hit.destTxHash,
      receivedAmount: hit.receivedAmount,
      destFee: hit.destFee,
    }
  }

  // 1. Fast path: verify candidate mintTxHash if known
  if (
    destToken &&
    record.mintTxHash &&
    /^0x[0-9a-fA-F]{64}$/.test(record.mintTxHash)
  ) {
    const candidateHit = await verifyCctpReceipt(
      record.destChain,
      record.mintTxHash,
      record.recipientAddress,
      destToken,
      decimals,
      expectedUnits
    )
    if (candidateHit) return settleConfirmed(candidateHit)
  }

  // 2. Query Circle Iris v2 messages for burnTxHash
  if (
    sourceDomain !== undefined &&
    destDomain !== undefined &&
    destToken &&
    record.burnTxHash &&
    /^0x[0-9a-fA-F]{64}$/.test(record.burnTxHash)
  ) {
    const irisBase = `${CIRCLE_ENDPOINTS.iris[effectiveMode]}/v2/messages`

    try {
      const irisRes = await fetch(
        `${irisBase}/${sourceDomain}?transactionHash=${record.burnTxHash}`,
        { signal: AbortSignal.timeout(8000) }
      )
      if (irisRes.ok) {
        const data: any = await irisRes.json()
        const messages = Array.isArray(data?.messages) ? data.messages : []
        const matched = messages.find((candidate: any) => {
          const decoded = candidate?.decodedMessage
          const body = decoded?.decodedMessageBody
          const matchesDomain =
            decoded?.sourceDomain === String(sourceDomain) &&
            decoded?.destinationDomain === String(destDomain)
          if (!matchesDomain) return false
          if (candidate?.status !== 'complete') return false

          const matchesRecipient =
            !body?.mintRecipient || isSameAddress(body.mintRecipient, record.recipientAddress)
          const matchesToken =
            !sourceToken || !body?.burnToken || isSameAddress(body.burnToken, sourceToken)
          return (
            matchesRecipient &&
            matchesToken &&
            messageAmountMatches(body, expectedUnits, record.expectedMaxFeeUnits)
          )
        })

        if (matched) {
          record.stage = 'attestation_ready'
          const forwardHash =
            matched.forwardTxHash ||
            matched.destinationTransactionHash ||
            matched.destTxHash
          if (typeof forwardHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(forwardHash)) {
            const forwardHit = await verifyCctpReceipt(
              record.destChain,
              forwardHash,
              record.recipientAddress,
              destToken,
              decimals,
              expectedUnits
            )
            if (forwardHit) return settleConfirmed(forwardHit)
          }

          // 3. Sliding bounded destination MessageReceived log scan by message nonce
          const nonce = parseCctpNonce(matched?.decodedMessage?.nonce)
          const destClient = createServerPublicClient(record.destChain)
          if (nonce !== null && destClient) {
            const latestBlock = await destClient.getBlockNumber()
            const fromBlock = record.lastScannedBlock
              ? BigInt(record.lastScannedBlock) + 1n
              : latestBlock > INITIAL_LOOKBACK_BLOCKS
                ? latestBlock - INITIAL_LOOKBACK_BLOCKS
                : 0n
            if (fromBlock <= latestBlock) {
              let toBlock =
                fromBlock + MAX_LOGS_WINDOW_BLOCKS < latestBlock
                  ? fromBlock + MAX_LOGS_WINDOW_BLOCKS
                  : latestBlock

              const transmitter = getCctpContractsForChain(record.destChain).messageTransmitter
              const nonceTopic = `0x${nonce.toString(16).padStart(64, '0')}` as Hex

              let logs
              try {
                logs = await destClient.getLogs({
                  address: transmitter,
                  event: CCTP_MESSAGE_RECEIVED_ABI[0],
                  args: { nonce: nonceTopic },
                  fromBlock,
                  toBlock,
                })
              } catch (logsErr) {
                // Public RPCs on chains like Edge and X Layer cap eth_getLogs to <= 100 blocks.
                if (toBlock - fromBlock <= NARROW_LOGS_WINDOW_BLOCKS) throw logsErr
                toBlock = fromBlock + NARROW_LOGS_WINDOW_BLOCKS < latestBlock
                  ? fromBlock + NARROW_LOGS_WINDOW_BLOCKS
                  : latestBlock
                logs = await destClient.getLogs({
                  address: transmitter,
                  event: CCTP_MESSAGE_RECEIVED_ABI[0],
                  args: { nonce: nonceTopic },
                  fromBlock,
                  toBlock,
                })
              }

              record.lastScannedBlock = toBlock.toString()

              for (const entry of logs) {
                if (!entry.transactionHash) continue
                const expectedBody = matched?.decodedMessage?.messageBody?.toLowerCase()
                if (
                  expectedBody &&
                  entry.args?.messageBody &&
                  entry.args.messageBody.toLowerCase() !== expectedBody
                ) {
                  continue
                }
                const logHit = await verifyCctpReceipt(
                  record.destChain,
                  entry.transactionHash,
                  record.recipientAddress,
                  destToken,
                  decimals,
                  expectedUnits
                )
                if (logHit) return settleConfirmed(logHit)
              }
            }
          }
        }
      }
    } catch (err) {
      console.warn('[bridgeDeliveryStep] CCTP probe error:', err instanceof Error ? err.message : err)
    }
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

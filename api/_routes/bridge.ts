// api/bridge.ts
//
// Server-side durable bridge tracking API:
//   - POST /api/bridge: registers a pending bridge in Redis and launches `bridgeDeliveryWorkflow`
//   - GET /api/bridge?key=...: fetches current delivery record from Redis
//   - GET /api/bridge?key=...&stream=1: streams live SSE stage updates from Redis
//   - GET /api/bridge?address=0x...: lists tracked bridge deliveries for a wallet

import { getRun, start } from 'workflow/api'
import { apiError, apiSuccess, safeJsonParse } from '../_utils/apiResponse.js'
import { extractTrustedClientIp } from '../_utils/trustedIp.js'
import { checkRateLimit } from '../_utils/rateLimiter.js'
import { GATEWAY_TRANSFER_ID_RE, TX_HASH_RE, readGatewayTransfer, readSourceBurn } from '../_utils/bridgeProof.js'
import {
  DELIVERY_KEY_RE,
  buildBridgeDeliveryKey,
  getBridgeDelivery,
  isTerminalBridgeStatus,
  listBridgeDeliveriesForUser,
  publicBridgeDelivery,
  saveBridgeDelivery,
  withoutSourceMessage,
  type BridgeDeliveryMode,
  type BridgeDeliveryRecord,
} from '../_utils/bridgeTracking.js'
import { getBridgeEtaEstimate, type BridgeTransferSpeed } from '../_utils/bridgeEta.js'
import { normalizeMatrixToken } from '../../src/config/bridgeRouteMatrix.js'
import { findNetworkKey, getNetwork, type NetworkMode } from '../../src/config/networks/networkRegistry.js'
import { bridgeDeliveryWorkflow } from '../_workflow/client.mjs'
import type { BridgeDeliveryWorkflowInput } from '../../workflows/bridgeDeliverySteps.js'

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/
const POSITIVE_AMOUNT_RE = /^\d{1,30}(?:\.\d{1,18})?$/
const NON_NEGATIVE_INT_RE = /^\d{1,30}$/
const ALLOWED_BRIDGE_TOKENS = new Set(['USDC', 'EURC', 'WETH', 'CIRBTC', 'ETH'])
const POST_RATE_LIMIT_MAX = 30
const POST_RATE_LIMIT_WINDOW_MS = 60_000
const GET_RATE_LIMIT_MAX = 120
// One bridge opens a stream about every 26 seconds.
const STREAM_RATE_LIMIT_MAX = 20
const MAX_OPEN_STREAMS_PER_CLIENT = 8
// A tracking run can last 40 minutes. Above these limits the browser follows the bridge itself.
const RUNS_PER_CLIENT_PER_HOUR = 30
const RUNS_PER_HOUR = 1_000
const HOUR_MS = 3_600_000
const SSE_MAX_DURATION_MS = 25_000
const SSE_POLL_INTERVAL_MS = 1_000
const SSE_KEEPALIVE_INTERVAL_MS = 10_000

function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

/** Open streams of this server instance, by client. */
const openStreams = new Map<string, number>()

function releaseStream(clientIp: string) {
  const left = (openStreams.get(clientIp) ?? 1) - 1
  if (left > 0) openStreams.set(clientIp, left)
  else openStreams.delete(clientIp)
}

function rateLimited(retryAfterSeconds: number): Response {
  const res = apiError(
    `Too many bridge tracking requests. Retry in ${retryAfterSeconds}s.`,
    'RATE_LIMITED',
    429,
    { retryAfterSeconds },
    { retryAfterSeconds }
  )
  res.headers.set('Retry-After', String(retryAfterSeconds))
  return res
}

/** The registered network key for a name from the request, or undefined. */
function readChain(value: unknown): string | undefined {
  const name = String(value || '').trim()
  const net = name && name.length <= 64 ? getNetwork(name) : undefined
  return net ? findNetworkKey(name, net.testnet ? 'testnet' : 'mainnet') : undefined
}

export async function POST(req: Request): Promise<Response> {
  try {
    const clientIp = extractTrustedClientIp(req)
    const rate = await checkRateLimit(`bridge:post:${clientIp}`, POST_RATE_LIMIT_MAX, POST_RATE_LIMIT_WINDOW_MS)
    if (!rate.allowed) {
      return rateLimited(rate.retryAfterSeconds)
    }

    const parsed = await safeJsonParse(req)
    if (!parsed.success || !parsed.data || typeof parsed.data !== 'object') {
      return apiError(parsed.error || 'Invalid JSON body.', 'INVALID_JSON', 400)
    }

    const body = parsed.data as Record<string, unknown>
    const mode: BridgeDeliveryMode = body.mode === 'gateway' ? 'gateway' : 'direct'
    const transferSpeed: BridgeTransferSpeed =
      mode === 'gateway'
        ? 'FAST'
        : body.transferSpeed === 'SLOW'
          ? 'SLOW'
          : 'FAST'
    const amount = String(body.amount || '').trim()
    const tokenSymbol = String(body.tokenSymbol || 'USDC').trim()
    const recipientAddress = String(body.recipientAddress || '').trim()
    const userAddress = body.userAddress ? String(body.userAddress).trim() : undefined
    // Each mode has one identity. A burn hash sent with a Gateway transfer proves nothing about it.
    const burnTxHash = mode === 'direct' && body.burnTxHash ? String(body.burnTxHash).trim().toLowerCase() : undefined
    const gatewayTransferId = mode === 'gateway' && body.gatewayTransferId ? String(body.gatewayTransferId).trim() : undefined
    const isPrivate = body.isPrivate === true
    const mintTxHash = body.mintTxHash ? String(body.mintTxHash).trim() : undefined
    const requestedNetworkMode =
      body.networkMode === 'mainnet' || body.networkMode === 'testnet' ? body.networkMode : undefined
    const expectedMaxFeeUnits =
      body.expectedMaxFeeUnits !== undefined && body.expectedMaxFeeUnits !== null && body.expectedMaxFeeUnits !== ''
        ? String(body.expectedMaxFeeUnits).trim()
        : undefined

    if (!body.sourceChain || !body.destChain || !amount) {
      return apiError('sourceChain, destChain, and amount are required.', 'INVALID_PARAMS', 400)
    }
    const sourceChain = readChain(body.sourceChain)
    const destChain = readChain(body.destChain)
    const srcNet = sourceChain ? getNetwork(sourceChain) : undefined
    const destNet = destChain ? getNetwork(destChain) : undefined
    if (!sourceChain || !destChain || !srcNet || !destNet) {
      return apiError('Unknown sourceChain or destChain.', 'INVALID_CHAIN', 400)
    }
    if (sourceChain === destChain) {
      return apiError('sourceChain and destChain must be distinct networks.', 'INVALID_CHAIN', 400)
    }
    if (srcNet.testnet !== destNet.testnet) {
      return apiError('Cross-environment bridge routes (mainnet/testnet) are not allowed.', 'NETWORK_MODE_MISMATCH', 400)
    }
    const networkMode: NetworkMode = srcNet.testnet === false ? 'mainnet' : 'testnet'
    if (requestedNetworkMode && requestedNetworkMode !== networkMode) {
      return apiError('networkMode does not match the selected chains.', 'NETWORK_MODE_MISMATCH', 400)
    }
    if (!POSITIVE_AMOUNT_RE.test(amount) || !(Number.parseFloat(amount) > 0)) {
      return apiError('amount must be a positive decimal number.', 'INVALID_AMOUNT', 400)
    }
    if (!ALLOWED_BRIDGE_TOKENS.has(tokenSymbol.toUpperCase())) {
      return apiError('Unsupported bridge tokenSymbol.', 'INVALID_TOKEN', 400)
    }
    if (expectedMaxFeeUnits !== undefined && !NON_NEGATIVE_INT_RE.test(expectedMaxFeeUnits)) {
      return apiError('Invalid expectedMaxFeeUnits.', 'INVALID_PARAMS', 400)
    }
    if (!EVM_ADDRESS_RE.test(recipientAddress)) {
      return apiError('Invalid recipientAddress.', 'INVALID_ADDRESS', 400)
    }
    if (userAddress && !EVM_ADDRESS_RE.test(userAddress)) {
      return apiError('Invalid userAddress.', 'INVALID_ADDRESS', 400)
    }
    if (burnTxHash && !TX_HASH_RE.test(burnTxHash)) {
      return apiError('Invalid burnTxHash.', 'INVALID_TX_HASH', 400)
    }
    if (mintTxHash && !TX_HASH_RE.test(mintTxHash)) {
      return apiError('Invalid mintTxHash.', 'INVALID_TX_HASH', 400)
    }

    if (gatewayTransferId && !GATEWAY_TRANSFER_ID_RE.test(gatewayTransferId)) {
      return apiError('Invalid gatewayTransferId.', 'INVALID_PARAMS', 400)
    }

    const deliveryKey = buildBridgeDeliveryKey({ mode, gatewayTransferId, burnTxHash })
    if (!deliveryKey) {
      return apiError(
        'Either a valid burnTxHash (direct) or gatewayTransferId (gateway) is required.',
        'MISSING_DELIVERY_ID',
        400
      )
    }

    const existing = await getBridgeDelivery(deliveryKey)
    const sameClaim = Boolean(
      existing &&
        existing.sourceChain === sourceChain &&
        existing.destChain === destChain &&
        existing.amount === amount &&
        normalizeMatrixToken(existing.tokenSymbol) === normalizeMatrixToken(tokenSymbol) &&
        existing.recipientAddress.toLowerCase() === recipientAddress.toLowerCase() &&
        existing.userAddress?.toLowerCase() === userAddress?.toLowerCase()
    )

    // Read the chain before anything is stored, returned or started for this claim.
    let sourceMessage = existing?.sourceMessage
    let verifiedSpeed = existing?.transferSpeed ?? transferSpeed
    if (!sameClaim) {
      const proof = burnTxHash
        ? await readSourceBurn({
            networkMode, sourceChain, destChain, tokenSymbol, amount, recipientAddress, userAddress, burnTxHash,
          })
        : await readGatewayTransfer(gatewayTransferId!, networkMode)
      if (proof.status === 'not_found') {
        return apiError('The source transaction was not found yet.', 'SOURCE_NOT_FOUND', 404)
      }
      if (proof.status === 'unavailable') {
        return apiError('The source transaction could not be read. Try again shortly.', 'SOURCE_UNAVAILABLE', 503)
      }
      const otherDestination =
        proof.status === 'found' &&
        proof.details.destinationDomain !== undefined &&
        Number(proof.details.destinationDomain) !== destNet.cctpDomain
      // A Gateway transfer names its wallets only in the mint; once that is read, no other claim is accepted.
      const settledForOthers = proof.status === 'found' && existing?.status === 'confirmed'
      if (proof.status === 'mismatch' || otherDestination || settledForOthers) {
        return apiError('The source transaction does not match this bridge.', 'SOURCE_MISMATCH', 422)
      }
      if (proof.status === 'verified') {
        sourceMessage = proof.sourceMessage
        verifiedSpeed = proof.transferSpeed
      }
    }

    // A direct claim may leave the wallet out; it must not take a proven wallet off the record.
    const owner = userAddress ?? (existing?.partiesVerified ? existing.userAddress : undefined)
    let running = false
    if (existing) {
      // Privacy only ever gets stricter.
      if (isPrivate && !existing.isPrivate) {
        existing.isPrivate = true
        await saveBridgeDelivery(existing)
      }
      if (isTerminalBridgeStatus(existing.status)) {
        return apiSuccess({ delivery: withoutSourceMessage(existing), alreadyTracked: true, started: false })
      }
      if (existing.runId) {
        try {
          const runStatus = await getRun(existing.runId).status
          running = runStatus === 'running' || runStatus === 'pending'
        } catch {
          // Run may no longer exist in current World; proceed to start a fresh tracker.
        }
      }
      if (running && (sameClaim || (existing.partiesVerified && existing.userAddress))) {
        return apiSuccess({ delivery: withoutSourceMessage(existing), alreadyTracked: true, started: false })
      }
    }

    const now = Date.now()
    const record: BridgeDeliveryRecord = {
      deliveryKey,
      mode,
      transferSpeed: verifiedSpeed,
      networkMode,
      sourceChain,
      destChain,
      amount,
      tokenSymbol,
      ...(expectedMaxFeeUnits !== undefined ? { expectedMaxFeeUnits } : {}),
      recipientAddress,
      userAddress: owner,
      burnTxHash,
      gatewayTransferId,
      mintTxHash: mintTxHash || existing?.mintTxHash,
      ...(isPrivate || existing?.isPrivate ? { isPrivate: true } : {}),
      ...(mode === 'direct' ? { partiesVerified: true, sourceMessage } : {}),
      stage: existing?.stage ?? 'source_submitted',
      status: 'pending',
      lastScannedBlock: existing?.lastScannedBlock,
      attempts: existing?.attempts ?? 0,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }

    // The run reads the stored record, so a corrected claim needs no second run.
    if (running) record.runId = existing?.runId
    await saveBridgeDelivery(record)
    if (running) {
      return apiSuccess({ delivery: withoutSourceMessage(record), alreadyTracked: true, started: false })
    }

    const clientRuns = await checkRateLimit(`bridge:run:${clientIp}`, RUNS_PER_CLIENT_PER_HOUR, HOUR_MS)
    if (!clientRuns.allowed || !(await checkRateLimit('bridge:run:all', RUNS_PER_HOUR, HOUR_MS)).allowed) {
      return apiSuccess({ delivery: withoutSourceMessage(record), alreadyTracked: false, started: false })
    }

    const workflowInput: BridgeDeliveryWorkflowInput = {
      deliveryKey,
      mode,
      transferSpeed: verifiedSpeed,
      networkMode,
      sourceChain,
      destChain,
      amount,
      tokenSymbol,
      ...(expectedMaxFeeUnits !== undefined ? { expectedMaxFeeUnits } : {}),
      recipientAddress,
      userAddress: owner,
      burnTxHash,
      gatewayTransferId,
      mintTxHash: record.mintTxHash,
      isPrivate: record.isPrivate,
      partiesVerified: record.partiesVerified,
      sourceMessage: record.sourceMessage,
    }

    let started = false
    let workflowError: string | undefined
    try {
      const run = await start(bridgeDeliveryWorkflow, [workflowInput])
      record.runId = run.runId
      started = true
      await saveBridgeDelivery(record)
    } catch (err) {
      workflowError = err instanceof Error ? err.message : String(err)
      console.warn('[Bridge API] Could not start durable workflow:', workflowError)
    }

    return apiSuccess({
      delivery: withoutSourceMessage(record),
      alreadyTracked: false,
      started,
      ...(workflowError ? { workflowError } : {}),
    })
  } catch (err: any) {
    console.error('[Bridge API] POST Error:', err)
    return apiError(err?.message || 'Failed to register bridge tracking.', 'BRIDGE_TRACK_ERROR', 500)
  }
}

export async function GET(req: Request): Promise<Response> {
  try {
    const clientIp = extractTrustedClientIp(req)
    const rate = await checkRateLimit(`bridge:get:${clientIp}`, GET_RATE_LIMIT_MAX, 60_000)
    if (!rate.allowed) return rateLimited(rate.retryAfterSeconds)

    const url = new URL(req.url)
    if (url.searchParams.get('eta') === '1') {
      const mode: BridgeDeliveryMode = url.searchParams.get('mode') === 'gateway' ? 'gateway' : 'direct'
      const speed: BridgeTransferSpeed =
        mode === 'gateway'
          ? 'FAST'
          : url.searchParams.get('speed')?.toUpperCase() === 'SLOW'
            ? 'SLOW'
            : 'FAST'
      const sourceChain = readChain(url.searchParams.get('sourceChain'))
      const destChain = readChain(url.searchParams.get('destChain'))
      const srcNet = sourceChain ? getNetwork(sourceChain) : undefined
      const destNet = destChain ? getNetwork(destChain) : undefined
      if (!sourceChain || !destChain || !srcNet || !destNet || srcNet.testnet !== destNet.testnet) {
        return apiError('Valid same-environment sourceChain and destChain are required.', 'INVALID_CHAIN', 400)
      }
      const networkMode: NetworkMode = srcNet.testnet === false ? 'mainnet' : 'testnet'
      const eta = await getBridgeEtaEstimate({
        networkMode,
        mode,
        transferSpeed: speed,
        sourceChain,
        destChain,
      })
      const res = apiSuccess({ eta })
      res.headers.set('Cache-Control', 'public, max-age=30')
      return res
    }

    const address = url.searchParams.get('address')?.trim()
    const key = url.searchParams.get('key')?.trim()
    const wantsStream = url.searchParams.get('stream') === '1'

    if (address) {
      if (!EVM_ADDRESS_RE.test(address)) {
        return apiError('Invalid address parameter.', 'INVALID_ADDRESS', 400)
      }
      const deliveries = await listBridgeDeliveriesForUser(address)
      return apiSuccess({ address: address.toLowerCase(), deliveries: deliveries.map(publicBridgeDelivery) })
    }

    if (!key) {
      return apiError('Query parameter "key" or "address" is required.', 'MISSING_PARAM', 400)
    }

    if (!DELIVERY_KEY_RE.test(key)) {
      return apiError('Invalid key parameter.', 'INVALID_PARAMS', 400)
    }

    if (!wantsStream) {
      const delivery = await getBridgeDelivery(key)
      if (!delivery) {
        return apiError('Bridge delivery record not found.', 'NOT_FOUND', 404)
      }
      return apiSuccess({ delivery: publicBridgeDelivery(delivery) })
    }

    const streamRate = await checkRateLimit(`bridge:stream:${clientIp}`, STREAM_RATE_LIMIT_MAX, 60_000)
    if (!streamRate.allowed) return rateLimited(streamRate.retryAfterSeconds)
    const open = openStreams.get(clientIp) ?? 0
    if (open >= MAX_OPEN_STREAMS_PER_CLIENT) return rateLimited(Math.ceil(SSE_MAX_DURATION_MS / 1000))
    openStreams.set(clientIp, open + 1)

    const encoder = new TextEncoder()
    let closed = false
    let pollTimer: ReturnType<typeof setInterval> | null = null
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null
    let maxTimer: ReturnType<typeof setTimeout> | null = null

    const cleanup = () => {
      if (!closed) releaseStream(clientIp)
      closed = true
      if (pollTimer) clearInterval(pollTimer)
      if (keepaliveTimer) clearInterval(keepaliveTimer)
      if (maxTimer) clearTimeout(maxTimer)
      pollTimer = null
      keepaliveTimer = null
      maxTimer = null
    }

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const safeEnqueue = (payload: string) => {
          if (closed) return
          try {
            controller.enqueue(encoder.encode(payload))
          } catch {
            cleanup()
          }
        }

        const safeClose = () => {
          if (closed) return
          cleanup()
          try {
            controller.close()
          } catch {
            // Already closed.
          }
        }

        req.signal?.addEventListener('abort', safeClose, { once: true })

        let lastUpdatedAt = 0
        let lastStage = ''
        let lastStatus = ''

        const emitCurrent = async () => {
          const stored = await getBridgeDelivery(key)
          const current = stored && publicBridgeDelivery(stored)
          if (!current) {
            safeEnqueue(formatSseEvent('missing', { deliveryKey: key }))
            safeClose()
            return false
          }
          if (
            current.updatedAt !== lastUpdatedAt ||
            current.stage !== lastStage ||
            current.status !== lastStatus
          ) {
            lastUpdatedAt = current.updatedAt
            lastStage = current.stage
            lastStatus = current.status
            safeEnqueue(formatSseEvent('status', current))
          }
          if (isTerminalBridgeStatus(current.status)) {
            safeClose()
            return false
          }
          if (current.status === 'pending' && Boolean(current.error)) {
            safeEnqueue(formatSseEvent('paused', current))
            safeClose()
            return false
          }
          return true
        }

        // A failed first read ends the stream; the client connects again.
        const keepGoing = await emitCurrent().catch((err) => {
          console.warn('[Bridge API] Stream read failed:', err instanceof Error ? err.message : err)
          safeClose()
          return false
        })
        if (!keepGoing || closed) return

        pollTimer = setInterval(() => {
          void emitCurrent().catch(() => {
            // Transient KV read error; try next interval.
          })
        }, SSE_POLL_INTERVAL_MS)

        keepaliveTimer = setInterval(() => {
          safeEnqueue(': keepalive\n\n')
        }, SSE_KEEPALIVE_INTERVAL_MS)

        maxTimer = setTimeout(() => {
          safeEnqueue(formatSseEvent('reconnect', { deliveryKey: key }))
          safeClose()
        }, SSE_MAX_DURATION_MS)
      },
      cancel() {
        cleanup()
      },
    })

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    })
  } catch (err: any) {
    console.error('[Bridge API] GET Error:', err)
    return apiError(err?.message || 'Failed to read bridge tracking.', 'BRIDGE_QUERY_ERROR', 500)
  }
}

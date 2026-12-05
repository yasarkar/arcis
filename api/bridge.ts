// api/bridge.ts
//
// Server-side durable bridge tracking API:
//   - POST /api/bridge: registers a pending bridge in Redis and launches `bridgeDeliveryWorkflow`
//   - GET /api/bridge?key=...: fetches current delivery record from Redis
//   - GET /api/bridge?key=...&stream=1: streams live SSE stage updates from Redis
//   - GET /api/bridge?address=0x...: lists tracked bridge deliveries for a wallet

import { getRun, start } from 'workflow/api'
import { apiError, apiSuccess, safeJsonParse } from './_utils/apiResponse.js'
import {
  buildBridgeDeliveryKey,
  getBridgeDelivery,
  isTerminalBridgeStatus,
  listBridgeDeliveriesForUser,
  saveBridgeDelivery,
  type BridgeDeliveryMode,
  type BridgeDeliveryRecord,
} from './_utils/bridgeTracking.js'
import { bridgeDeliveryWorkflow } from './_workflow/client.mjs'
import type { BridgeDeliveryWorkflowInput } from '../workflows/bridgeDeliverySteps.js'

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/
const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/
const SSE_MAX_DURATION_MS = 25_000
const SSE_POLL_INTERVAL_MS = 1_000
const SSE_KEEPALIVE_INTERVAL_MS = 10_000

function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

export async function POST(req: Request): Promise<Response> {
  try {
    const parsed = await safeJsonParse(req)
    if (!parsed.success || !parsed.data || typeof parsed.data !== 'object') {
      return apiError(parsed.error || 'Invalid JSON body.', 'INVALID_JSON', 400)
    }

    const body = parsed.data as Record<string, unknown>
    const mode: BridgeDeliveryMode = body.mode === 'gateway' ? 'gateway' : 'direct'
    const sourceChain = String(body.sourceChain || '').trim()
    const destChain = String(body.destChain || '').trim()
    const amount = String(body.amount || '').trim()
    const tokenSymbol = String(body.tokenSymbol || 'USDC').trim()
    const recipientAddress = String(body.recipientAddress || '').trim()
    const userAddress = body.userAddress ? String(body.userAddress).trim() : undefined
    const burnTxHash = body.burnTxHash ? String(body.burnTxHash).trim() : undefined
    const gatewayTransferId = body.gatewayTransferId ? String(body.gatewayTransferId).trim() : undefined
    const mintTxHash = body.mintTxHash ? String(body.mintTxHash).trim() : undefined

    if (!sourceChain || !destChain || !amount) {
      return apiError('sourceChain, destChain, and amount are required.', 'INVALID_PARAMS', 400)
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

    const deliveryKey = buildBridgeDeliveryKey({ mode, gatewayTransferId, burnTxHash })
    if (!deliveryKey) {
      return apiError(
        'Either a valid burnTxHash (direct) or gatewayTransferId (gateway) is required.',
        'MISSING_DELIVERY_ID',
        400
      )
    }

    const existing = await getBridgeDelivery(deliveryKey)
    if (existing) {
      if (isTerminalBridgeStatus(existing.status)) {
        return apiSuccess({ delivery: existing, alreadyTracked: true, started: false })
      }
      if (existing.runId) {
        try {
          const runStatus = await getRun(existing.runId).status
          if (runStatus === 'running' || runStatus === 'pending') {
            return apiSuccess({ delivery: existing, alreadyTracked: true, started: false })
          }
        } catch {
          // Run may no longer exist in current World; proceed to start a fresh tracker.
        }
      }
    }

    const now = Date.now()
    const record: BridgeDeliveryRecord = {
      deliveryKey,
      mode,
      sourceChain,
      destChain,
      amount,
      tokenSymbol,
      recipientAddress,
      userAddress,
      burnTxHash,
      gatewayTransferId,
      mintTxHash: mintTxHash || existing?.mintTxHash,
      stage: existing?.stage ?? 'source_submitted',
      status: 'pending',
      lastScannedBlock: existing?.lastScannedBlock,
      attempts: existing?.attempts ?? 0,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }

    await saveBridgeDelivery(record)

    const workflowInput: BridgeDeliveryWorkflowInput = {
      deliveryKey,
      mode,
      sourceChain,
      destChain,
      amount,
      tokenSymbol,
      recipientAddress,
      userAddress,
      burnTxHash,
      gatewayTransferId,
      mintTxHash: record.mintTxHash,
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
      delivery: record,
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
    const url = new URL(req.url)
    const address = url.searchParams.get('address')?.trim()
    const key = url.searchParams.get('key')?.trim()
    const wantsStream = url.searchParams.get('stream') === '1'

    if (address) {
      if (!EVM_ADDRESS_RE.test(address)) {
        return apiError('Invalid address parameter.', 'INVALID_ADDRESS', 400)
      }
      const deliveries = await listBridgeDeliveriesForUser(address)
      return apiSuccess({ address: address.toLowerCase(), deliveries })
    }

    if (!key) {
      return apiError('Query parameter "key" or "address" is required.', 'MISSING_PARAM', 400)
    }

    if (!wantsStream) {
      const delivery = await getBridgeDelivery(key)
      if (!delivery) {
        return apiError('Bridge delivery record not found.', 'NOT_FOUND', 404)
      }
      return apiSuccess({ delivery })
    }

    const encoder = new TextEncoder()
    let closed = false
    let pollTimer: ReturnType<typeof setInterval> | null = null
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null
    let maxTimer: ReturnType<typeof setTimeout> | null = null

    const cleanup = () => {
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
          const current = await getBridgeDelivery(key)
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
          return true
        }

        const keepGoing = await emitCurrent()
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

// workflows/bridgeDelivery.ts
//
// Durable Vercel Workflow that tracks destination-chain confirmation for an
// in-flight cross-chain bridge (Gateway or CCTP/CCTP-X) for up to ~40 minutes,
// surviving browser closes, page reloads, and serverless function timeouts.

import { sleep } from 'workflow'
import {
  finalizeTimeoutStep,
  probeBridgeDeliveryStep,
  type BridgeDeliveryProbeResult,
  type BridgeDeliveryWorkflowInput,
} from './bridgeDeliverySteps.js'

const MAX_PROBE_ATTEMPTS = 112

function sleepDurationForAttempt(attempt: number): '5s' | '15s' | '30s' {
  if (attempt <= 24) return '5s'
  if (attempt <= 48) return '15s'
  return '30s'
}

export async function bridgeDeliveryWorkflow(
  input: BridgeDeliveryWorkflowInput
): Promise<BridgeDeliveryProbeResult> {
  'use workflow'

  console.log(`[bridgeDeliveryWorkflow] Tracking ${input.deliveryKey} (${input.sourceChain} -> ${input.destChain})`)

  for (let attempt = 1; attempt <= MAX_PROBE_ATTEMPTS; attempt++) {
    const result = await probeBridgeDeliveryStep(input)
    if (result.done) {
      console.log(`[bridgeDeliveryWorkflow] Finished ${input.deliveryKey}: ${result.status}`)
      return result
    }
    await sleep(sleepDurationForAttempt(attempt))
  }

  console.log(`[bridgeDeliveryWorkflow] Window elapsed for ${input.deliveryKey}`)
  return await finalizeTimeoutStep(input.deliveryKey)
}

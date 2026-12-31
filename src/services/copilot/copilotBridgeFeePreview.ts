// Fetches live Source Network Fee (native gas) and Circle CCTP Forwarding Fee (USDC) for Ask Arco bridge cards.
// Unknown is never zero: a failed or timed-out quote stays undefined so the card displays Unavailable / —.
import type { SpeedTier } from '../../config/feeTiers'
import { findNetworkKey, getActiveArcKey, getNetwork, type NetworkMode } from '../../config/networks/networkRegistry'
import type { CopilotActionPayload } from '../../types/marketplace'
import { numberToExactDecimal } from '../../utils/copilotAmount'
import { estimateLiveSourceGasFee, formatSourceGasAmount, quoteDirectCctpFee } from '../bridge/bridgeFeeEstimator'
import { walletSettingsService } from '../walletSettingsService'

const FEE_PREVIEW_TIMEOUT_MS = 6_000

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Bridge fee preview timed out.')), FEE_PREVIEW_TIMEOUT_MS)
  })
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

export async function attachBridgeFeePreview(
  payload: CopilotActionPayload,
  networkMode: NetworkMode,
  walletAddress?: string,
  overrideSpeedTier?: SpeedTier
): Promise<CopilotActionPayload> {
  const data = payload.data || {}
  const arcKey = getActiveArcKey(networkMode)
  const sourceKey = data.fromChain ? findNetworkKey(String(data.fromChain), networkMode) : arcKey
  const destKey = data.toChain ? findNetworkKey(String(data.toChain), networkMode) : undefined
  if (!sourceKey) return payload

  const nativeSymbol = getNetwork(sourceKey)?.nativeCurrency?.symbol || 'USDC'
  const speedTier = overrideSpeedTier ?? walletSettingsService.getCopilotSpeedTier(walletAddress)
  const amountNum = Number(data.amount)
  const amountStr = Number.isFinite(amountNum) && amountNum > 0 ? numberToExactDecimal(amountNum) ?? undefined : undefined

  const [gasResult, forwardResult] = await Promise.allSettled([
    withTimeout(estimateLiveSourceGasFee({ sourceChain: sourceKey, speedTier })),
    amountStr && destKey && destKey !== sourceKey
      ? withTimeout(quoteDirectCctpFee('fast', sourceKey, destKey, amountStr, 'USDC'))
      : Promise.resolve(null),
  ])

  const sourceGasAmount =
    gasResult.status === 'fulfilled' && gasResult.value !== null && gasResult.value > 0
      ? gasResult.value
      : undefined
  const sourceGasLabel =
    sourceGasAmount !== undefined
      ? formatSourceGasAmount(sourceGasAmount, nativeSymbol)
      : undefined
  const forwardingFeeUsdc =
    forwardResult.status === 'fulfilled' && typeof forwardResult.value === 'string' && forwardResult.value.trim()
      ? forwardResult.value.trim()
      : undefined

  return {
    ...payload,
    data: {
      ...data,
      sourceGasAmount,
      sourceGasLabel,
      forwardingFeeUsdc,
    },
  }
}

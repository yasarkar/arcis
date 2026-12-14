import { parseGwei, type PublicClient } from 'viem'
import { ARC_MIN_BASE_FEE_FLOOR, type SpeedTier } from '../../config/feeTiers'

export async function estimateMainnetSwapPriorityTiers(
  client: Pick<PublicClient, 'estimateFeesPerGas'>,
  chain: string,
) {
  const estimate = await client.estimateFeesPerGas({ chain: undefined, type: 'eip1559' }).catch(() => null)
  if (typeof estimate?.maxFeePerGas !== 'bigint' ||
      typeof estimate.maxPriorityFeePerGas !== 'bigint' ||
      estimate.maxFeePerGas <= estimate.maxPriorityFeePerGas ||
      estimate.maxPriorityFeePerGas < 0n) {
    throw new Error('Network priority fees are unavailable. Retry or select Standard in Swap Settings.')
  }

  const standard = {
    maxFeePerGas: estimate.maxFeePerGas,
    maxPriorityFeePerGas: estimate.maxPriorityFeePerGas,
  }
  const isArc = chain === 'Arc'
  const arcMinimumTip = parseGwei('1')
  const recommendedTip = isArc && estimate.maxPriorityFeePerGas < arcMinimumTip
    ? arcMinimumTip
    : estimate.maxPriorityFeePerGas
  if (recommendedTip <= 0n) {
    return { standard, fast: null, turbo: null }
  }

  const baseFeeAllowance = estimate.maxFeePerGas - estimate.maxPriorityFeePerGas
  const baseFeeFloor = isArc ? ARC_MIN_BASE_FEE_FLOOR : 0n
  const base = baseFeeAllowance < baseFeeFloor ? baseFeeFloor : baseFeeAllowance
  const withPriority = (multiplier: bigint) => {
    const maxPriorityFeePerGas = (recommendedTip * multiplier + 99n) / 100n
    return { maxPriorityFeePerGas, maxFeePerGas: base + maxPriorityFeePerGas }
  }
  return { standard, fast: withPriority(125n), turbo: withPriority(150n) }
}

export async function getMainnetSwapPriorityFees(
  client: Pick<PublicClient, 'estimateFeesPerGas'>,
  chain: string,
  tier?: SpeedTier,
) {
  if (!tier || tier === 'standard') return undefined
  const fees = (await estimateMainnetSwapPriorityTiers(client, chain))[tier]
  if (!fees) {
    throw new Error('This network returned no priority fee. Select Standard in Swap Settings.')
  }
  return fees
}

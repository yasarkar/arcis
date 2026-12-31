// What an Ask Arco USDC bridge takes from the paying account besides its amount. The check before the card
// opens and the check before signing both read it here, so they cannot disagree.
import { parseUnits } from 'viem'
import {
  getBridgeFeeRecipient,
  getBridgePlatformFeeValue,
  isBridgePlatformFeeCharged,
} from '../../config/fees.js'
import { ARC_GAS_LIMITS } from '../../config/feeTiers.js'
import { getActiveArcKey, getNetwork, type NetworkMode } from '../../config/networks/networkRegistry.js'
import { numberToExactDecimal } from '../../utils/copilotAmount.js'
import { formatFeeDecimals } from '../../utils/tokenUtils.js'
import { estimateNativeGasReserveWei, formatBarrierUnits, parseFlooredUnits, rescaleUnitsCeil } from '../gasReserve.js'

export interface CopilotBridgeCosts {
  decimals: number
  amountUnits: bigint
  /** Debited on top of the amount; a Circle UCW signature does not pay it. */
  platformFeeUnits: bigint
  platformFeeAmount: number
  feeRecipient: string
  /** Only on Arc, where USDC pays the gas too. */
  gasUnits: bigint
}

export async function readCopilotBridgeCosts(
  amount: number,
  sourceChainKey: string,
  networkMode: NetworkMode
): Promise<CopilotBridgeCosts> {
  const charged = isBridgePlatformFeeCharged({ bridgeMode: 'direct', authSource: 'evm', networkMode })
  const feeRecipient = charged ? getBridgeFeeRecipient(sourceChainKey, networkMode) : ''
  const platformFeeAmount = feeRecipient ? getBridgePlatformFeeValue(amount, networkMode) : 0
  const decimals = getNetwork(sourceChainKey)?.tokenDecimals?.USDC ?? 6
  let gasUnits = 0n
  if (sourceChainKey === getActiveArcKey(networkMode)) {
    // The approval and the burn. This must stay below what copilotShareAmount leaves for "all", or a
    // bridge of the whole balance would be refused.
    const gas = await estimateNativeGasReserveWei({
      chainKey: sourceChainKey, speedTier: 'fast', gasLimit: ARC_GAS_LIMITS.contractInteraction * 2n,
    })
    gasUnits = gas
      ? rescaleUnitsCeil(gas.reserveWei, gas.nativeDecimals, decimals)
      : parseFlooredUnits('0.05', decimals)
  }
  return {
    decimals,
    amountUnits: parseUnits(numberToExactDecimal(amount)!, decimals),
    platformFeeUnits: parseUnits(formatFeeDecimals(platformFeeAmount), decimals),
    platformFeeAmount,
    feeRecipient,
    gasUnits,
  }
}

/** The fees the connected wallet pays: their sum, and their names for a message. */
export function walletBridgeFees(costs: CopilotBridgeCosts, isUcw: boolean): { units: bigint; text: string } {
  const platform = isUcw ? 0n : costs.platformFeeUnits
  const text = [
    platform > 0n && `${formatFeeDecimals(costs.platformFeeAmount)} USDC platform fee`,
    costs.gasUnits > 0n && `~${formatBarrierUnits(costs.gasUnits, costs.decimals)} USDC network fee`,
  ].filter(Boolean).join(' and the ')
  return { units: platform + costs.gasUnits, text }
}

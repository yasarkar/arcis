import { formatFeeDecimals } from '../../utils/tokenUtils'
import { fetchCctpFastFeeBps, fetchCctpForwardQuote } from '../bridgeUcwService'
import type { SpeedTier } from '../../config/feeTiers'

/**
 * Direct CCTP fee quote (both EVM fallback and UCW): Direct CCTP always runs
 * with Circle's Forwarding Service (`useForwarder: true`), so even Standard
 * (SLOW, finalityThreshold 2000) transfers deduct the destination forwarding
 * fee even though the Fast protocol fee is 0 bps.
 *
 * Quotes Circle's live `?forward=true` endpoint first; falls back to Fast bps
 * (or 0.20 / 0.00) only when the forwarding quote itself is unavailable.
 */
export async function quoteDirectCctpFee(
  speedTier: SpeedTier,
  sourceChain: string,
  destChain: string,
  amount?: string
): Promise<string> {
  const threshold = speedTier === 'standard' ? 2000 : 1000
  try {
    const quote = await fetchCctpForwardQuote(sourceChain, destChain, threshold)
    if (quote) {
      const protocolFee = (parseFloat(amount || '0') * quote.minimumFeeBps) / 10000
      const forwardFee = Number(quote.forwardFeeSubunits) / 1_000_000
      return formatFeeDecimals(protocolFee + forwardFee)
    }
  } catch {
    // Forwarding quote unavailable → fall back below.
  }

  if (speedTier === 'standard') return '0.00'
  try {
    const feeBps = await fetchCctpFastFeeBps(sourceChain, destChain)
    if (feeBps !== null) {
      return formatFeeDecimals((parseFloat(amount || '0') * feeBps) / 10000)
    }
  } catch {
    // Quote unavailable → keep the static fallback below.
  }
  return '0.20'
}

/**
 * UCW direct CCTP transfers use the same Circle Forwarding Service quote
 * (protocol fee + live destination forwarding fee) as Direct CCTP.
 */
export async function quoteUcwDirectBridgeFee(
  speedTier: SpeedTier,
  sourceChain: string,
  destChain: string,
  amount?: string
): Promise<string> {
  return quoteDirectCctpFee(speedTier, sourceChain, destChain, amount)
}

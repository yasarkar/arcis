// Whether a new loan may be opened in a market, and what the user has to accept first.
// Repaying, adding collateral and closing stay possible in every market.
import { impersonatesToken, isVerifiedToken, shortTokenAddress, type TokenRef } from '../config/tokenIdentity'
import type { BorrowMarket } from './borrowService'

export interface MarketTrust {
  /** Set when no new loan may be opened here. */
  blocked: string | null
  /** Facts that could not be confirmed. Each needs the user's consent. */
  cautions: string[]
}

export function marketTrust(
  market: Pick<BorrowMarket, 'protocol' | 'listed' | 'loanAsset' | 'collateralAsset'>,
  collateral: TokenRef & { priceUsd?: number | null } = market.collateralAsset
): MarketTrust {
  const tokens = [market.loanAsset, collateral]
  const fake = tokens.find(impersonatesToken)
  if (fake) {
    return {
      blocked: `The token named ${fake.symbol} in this market (${shortTokenAddress(fake.address)}) is not the ${fake.symbol} registered on Arc. New loans are blocked.`,
      cautions: [],
    }
  }
  // Aave V4 reserves are added by Aave governance; anyone can create a Morpho market.
  if (market.protocol.trim().toUpperCase() === 'AAVE') return { blocked: null, cautions: [] }
  if (market.listed === false) {
    return { blocked: 'Morpho does not list this market. New loans are blocked.', cautions: [] }
  }
  const cautions: string[] = []
  if (market.listed !== true) cautions.push("Morpho's list of reviewed markets could not be checked.")
  for (const token of tokens) {
    if (!isVerifiedToken(token)) cautions.push(`${token.symbol} (${shortTokenAddress(token.address)}) is not a verified token.`)
    // Morpho's price feed is often empty for listed tokens (all 10 markets on 2027-01-01), so a missing
    // price says something about a market only while its listing is unconfirmed.
    if (market.listed !== true && !(Number(token.priceUsd) > 0)) cautions.push(`No live price source for ${token.symbol}.`)
  }
  return { blocked: null, cautions }
}

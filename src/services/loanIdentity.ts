type Row = Record<string, unknown>

export function isCircleLoanId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)
}

export function mergeLoans(blue: Row[], circle: Row[], wallet: string, chain: string): Row[] {
  const matches = circle.filter(row =>
    String(row.walletAddress ?? row.wallet).toLowerCase() === wallet.toLowerCase() &&
    typeof row.marketId === 'string' && row.marketId.trim() && row.chain === chain && row.status === 'active' && isCircleLoanId(row.loanId))
  const key = (r: Row) => String(r.marketId).trim().toLowerCase()
  const remaining = new Set(matches)
  const result: Row[] = blue.map(row => {
    const candidates = row.chain === chain && String(row.walletAddress).toLowerCase() === wallet.toLowerCase()
      ? matches.filter(c => key(c) === key(row)) : []
    const linked = candidates.length === 1 ? candidates[0] : undefined
    if (linked) remaining.delete(linked)
    return {
      ...row,
      loanId: linked?.loanId ?? null,
      ...(row.borrowApy == null && linked?.borrowApy != null ? { borrowApy: linked.borrowApy } : {}),
    }
  })
  return [...result, ...remaining]
}

export function isUnmatchedPendingCircleLoan(row: Row): boolean {
  return (
    row.dataStatus === 'PENDING' &&
    isCircleLoanId(row.loanId) &&
    row.borrowed == null &&
    row.collateral == null &&
    typeof row.marketId === 'string' &&
    /^0x[a-f0-9]{64}$/i.test(row.marketId.trim())
  )
}

export const STALE_PENDING_LOAN_MAX_AGE_MS = 30 * 60 * 1000

/** Returns true only when registeredAt parses to a timestamp strictly older than maxAgeMs. */
export function isStalePendingLoan(
  registeredAt: unknown,
  nowMs: number,
  maxAgeMs = STALE_PENDING_LOAN_MAX_AGE_MS
): boolean {
  if (typeof registeredAt !== 'string' || !registeredAt.trim()) return false
  const parsedMs = Date.parse(registeredAt)
  if (!Number.isFinite(parsedMs)) return false
  return nowMs - parsedMs > maxAgeMs
}

export function isVerifiedZeroMorphoPosition(
  data: Row | null | undefined,
  expectedMarketId: string,
  expectedWallet: string
): boolean {
  if (!data || typeof data !== 'object') return false
  if (String(data.market_id ?? '').trim().toLowerCase() !== expectedMarketId.toLowerCase()) return false
  if (String(data.user_address ?? '').trim().toLowerCase() !== expectedWallet.toLowerCase()) return false
  return ['borrow_shares', 'borrow_assets', 'collateral_assets'].every(
    field => data[field] !== undefined && data[field] !== null && /^0+$/.test(String(data[field]).trim())
  )
}

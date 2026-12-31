export const poolActionLabels = {
  earn_deposit: 'Earn deposit',
  earn_withdraw: 'Earn withdrawal',
  borrow: 'Borrow',
  repay: 'Repayment',
  add_collateral: 'Add collateral',
  close_loan: 'Close loan',
  claim_rewards: 'Claim rewards',
}

export type PoolActionKey = keyof typeof poolActionLabels
export interface PoolAction {
  action: PoolActionKey
  protocol: string
  productId: string
  loanId?: string
  direction: 'in' | 'out' | 'both'
  gross?: string
  net?: string
  fee?: string
  collateral?: { amount: string; symbol: string }
}

export function poolDirection(action: PoolActionKey): PoolAction['direction'] {
  if (action === 'close_loan') return 'both'
  if (action === 'borrow') return 'in'
  return action === 'earn_withdraw' || action === 'claim_rewards' ? 'in' : 'out'
}

export function parsePoolAction(input: unknown): PoolAction | null {
  if (!input || typeof input !== 'object') return null
  const row = input as Partial<PoolAction>
  const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256
  const decimal = (value: unknown): value is string => text(value) && /^\d+(\.\d+)?$/.test(value)
  if (!row.action || !Object.hasOwn(poolActionLabels, row.action) || !text(row.protocol) ||
      !text(row.productId) || (row.gross === undefined ? row.action !== "claim_rewards" : !decimal(row.gross)) || (row.net != null && !decimal(row.net)) ||
      (row.fee != null && !decimal(row.fee)) || (row.loanId != null && !text(row.loanId))) return null
  if (row.collateral && (!decimal(row.collateral.amount) || !text(row.collateral.symbol))) return null
  return {
    action: row.action, protocol: row.protocol, productId: row.productId, loanId: row.loanId,
    direction: poolDirection(row.action), gross: row.gross, net: row.net, fee: row.fee,
    collateral: row.collateral && { amount: row.collateral.amount, symbol: row.collateral.symbol },
  }
}

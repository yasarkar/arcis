type TransactionIdentity = {
  type?: string
  txHash?: string
  sourceChain?: string
  networkMode?: string
  status: 'pending' | 'failed' | 'success'
}

export function sameHistoryTransaction(previous: TransactionIdentity, incoming: TransactionIdentity) {
  if (!previous.txHash || !incoming.txHash || previous.txHash.toLowerCase() !== incoming.txHash.toLowerCase()) return false
  if (previous.type !== 'swap' || incoming.type !== 'swap') return true
  return !(previous.sourceChain && incoming.sourceChain && previous.sourceChain !== incoming.sourceChain) &&
    !(previous.networkMode && incoming.networkMode && previous.networkMode !== incoming.networkMode)
}

export function mergeHistoryTransaction<T extends TransactionIdentity>(previous: T, incoming: T): T {
  if (previous.type === 'swap' && incoming.type === 'swap' && previous.status !== 'pending' && incoming.status === 'pending') {
    return previous
  }
  return { ...previous, ...incoming }
}

import { describe, expect, it } from 'vitest'
import { resolveHistoryItemMode } from '../history'
import { mergeHistoryTransaction, sameHistoryTransaction } from '../historyTransactionIdentity'
import { buildDepositHistoryEntry } from '../depositFlow'
import { getAddressExplorerLink, getExplorerLink } from '../../components/history/historyHelpers'

const TX_HASH = `0x${'ef'.repeat(32)}`
const WALLET = '0x1111111111111111111111111111111111111111'

describe('History Testnet / Mainnet environment isolation', () => {
  it('preserves the original source chain and terminal result when a pending swap update is retried', () => {
    const pending = { type: 'swap', txHash: TX_HASH, sourceChain: 'Arc', networkMode: 'mainnet', status: 'pending' } as const
    const confirmed = { ...pending, status: 'success' as const, destTxHash: '0x' + 'ab'.repeat(32) }
    expect(sameHistoryTransaction(pending, confirmed)).toBe(true)
    expect(sameHistoryTransaction(pending, { ...pending, sourceChain: 'Base' })).toBe(false)
    expect(sameHistoryTransaction(pending, { ...pending, sourceChain: 'Arc_Testnet', networkMode: 'testnet' })).toBe(false)
    expect(mergeHistoryTransaction<typeof pending | typeof confirmed>(confirmed, pending)).toEqual(confirmed)
  })

  it('applies chain/mode isolation, terminal status protection, and undefined-preservation to all tx types', () => {
    const sendMainnet = {
      type: 'send',
      txHash: TX_HASH,
      sourceChain: 'Arc',
      networkMode: 'mainnet',
      status: 'success' as const,
      memo: 'invoice-7',
    }
    expect(sameHistoryTransaction(sendMainnet, { ...sendMainnet, sourceChain: 'Base' })).toBe(false)
    expect(sameHistoryTransaction(sendMainnet, { ...sendMainnet, networkMode: 'testnet' })).toBe(false)

    const bridgePending: {
      type: string
      txHash: string
      sourceChain: string
      networkMode: string
      status: 'pending' | 'failed' | 'success'
      memo?: string
    } = {
      type: 'bridge',
      txHash: TX_HASH,
      sourceChain: 'Arc',
      networkMode: 'mainnet',
      status: 'pending',
      memo: 'keep-me',
    }
    expect(
      mergeHistoryTransaction(
        { ...bridgePending, status: 'success' },
        { ...bridgePending, status: 'failed' }
      ).status
    ).toBe('success')
    expect(
      mergeHistoryTransaction(bridgePending, {
        ...bridgePending,
        status: 'success',
        memo: undefined,
      }).memo
    ).toBe('keep-me')
  })
  it('honors explicit networkMode even when sourceChain is ambiguous', () => {
    expect(resolveHistoryItemMode({ sourceChain: 'Unified_Gateway', networkMode: 'mainnet' })).toBe('mainnet')
    expect(resolveHistoryItemMode({ sourceChain: 'Unified_Gateway', networkMode: 'testnet' })).toBe('testnet')
  })

  it('infers environment from chain registry for legacy rows without networkMode', () => {
    expect(resolveHistoryItemMode({ sourceChain: 'Arc' })).toBe('mainnet')
    expect(resolveHistoryItemMode({ sourceChain: 'Base' })).toBe('mainnet')
    expect(resolveHistoryItemMode({ sourceChain: 'Arc_Testnet' })).toBe('testnet')
    expect(resolveHistoryItemMode({ sourceChain: 'Base_Sepolia' })).toBe('testnet')
    expect(resolveHistoryItemMode({ sourceChain: 'Unified_Gateway' })).toBe('testnet')
  })

  it('records explicit networkMode on Gateway deposit history entries', () => {
    const entry = buildDepositHistoryEntry(
      { amount: '50', chainKey: 'Base', txHash: TX_HASH },
      WALLET,
      'mainnet'
    )
    expect(entry.networkMode).toBe('mainnet')
    expect(entry.sourceChain).toBe('Base')
  })

  it('resolves mainnet explorer links for mainnet history chains without falling back to testnet', () => {
    expect(getExplorerLink(TX_HASH, 'Base')).toBe(`https://basescan.org/tx/${TX_HASH}`)
    expect(getExplorerLink(TX_HASH, 'Arc')).toBe(`https://explorer.arc.io/tx/${TX_HASH}`)
    expect(getAddressExplorerLink(WALLET, 'Base')).toBe(`https://basescan.org/address/${WALLET}`)
    expect(getExplorerLink(TX_HASH, 'Base_Sepolia')).toBe(`https://sepolia.basescan.org/tx/${TX_HASH}`)
  })
})

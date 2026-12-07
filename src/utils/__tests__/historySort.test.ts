import { describe, it, expect } from 'vitest'
import type { HistoryItem } from '../history'
import { sortHistoryItems } from '../../components/history/historyHelpers'

describe('history sorting logic', () => {
  const mockItems: HistoryItem[] = [
    {
      id: '1',
      type: 'send',
      txHash: '0x11',
      amount: '50',
      tokenSymbol: 'USDC',
      sourceChain: 'Arc_Testnet',
      timestamp: 1000,
      status: 'success',
    },
    {
      id: '2',
      type: 'swap',
      txHash: '0x22',
      amountIn: '10',
      amountOut: '9.98',
      amount: '10',
      tokenSymbol: 'USDC',
      sourceChain: 'Base_Sepolia',
      timestamp: 2000,
      status: 'success',
    },
    {
      id: '3',
      type: 'bridge',
      txHash: '0x33',
      amount: '500',
      tokenSymbol: 'USDC',
      sourceChain: 'Ethereum_Sepolia',
      destChain: 'Arc_Testnet',
      timestamp: 500,
      status: 'success',
    },
  ]

  it('sorts by amount descending (high to low)', () => {
    const sorted = sortHistoryItems(mockItems, 'amount', 'desc')
    expect(sorted.map((i) => i.id)).toEqual(['3', '1', '2']) // 500, 50, 10
  })

  it('sorts by amount ascending (low to high)', () => {
    const sorted = sortHistoryItems(mockItems, 'amount', 'asc')
    expect(sorted.map((i) => i.id)).toEqual(['2', '1', '3']) // 10, 50, 500
  })

  it('sorts by timestamp descending (newest first)', () => {
    const sorted = sortHistoryItems(mockItems, 'time', 'desc')
    expect(sorted.map((i) => i.id)).toEqual(['2', '1', '3']) // 2000, 1000, 500
  })

  it('sorts by timestamp ascending (oldest first)', () => {
    const sorted = sortHistoryItems(mockItems, 'time', 'asc')
    expect(sorted.map((i) => i.id)).toEqual(['3', '1', '2']) // 500, 1000, 2000
  })

  it('sorts by USD value while keeping N/A (null) rows at the bottom', () => {
    const itemsWithUsd: HistoryItem[] = [
      { ...mockItems[0], id: 'na-row', amount: '1', tokenSymbol: 'wETH', usdValueAtTx: undefined },
      { ...mockItems[0], id: 'low-usd', amount: '25', tokenSymbol: 'USDC' },
      { ...mockItems[0], id: 'high-usd', amount: '10', tokenSymbol: 'wETH', usdValueAtTx: 2500 },
    ]
    expect(sortHistoryItems(itemsWithUsd, 'value', 'desc').map((i) => i.id)).toEqual([
      'high-usd',
      'low-usd',
      'na-row',
    ])
    expect(sortHistoryItems(itemsWithUsd, 'value', 'asc').map((i) => i.id)).toEqual([
      'low-usd',
      'high-usd',
      'na-row',
    ])
  })
})

import React from 'react'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { HistoryEmptyState } from '../HistoryEmptyState'

describe('HistoryEmptyState', () => {
  it('shows history-specific heading and Connect Wallet CTA when disconnected', () => {
    const html = renderToStaticMarkup(
      React.createElement(HistoryEmptyState, {
        activeWalletAddress: '',
        historyLength: 0,
        hasActiveFilters: false,
        fetchError: null,
        onClearFilters: () => {},
        onRetry: () => {},
        onConnectWallet: () => {},
      }),
    )

    expect(html).toContain('Connect wallet to view history')
    expect(html).not.toContain('view balances')
    expect(html).toContain('Connect Wallet')
  })
})

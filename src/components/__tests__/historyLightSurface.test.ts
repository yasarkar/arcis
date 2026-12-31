import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>()
  return {
    ...actual,
    createPortal: (node: React.ReactNode) => node,
  }
})
vi.mock('wagmi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('wagmi')>()
  return {
    ...actual,
    useAccount: () => ({ isConnected: false, address: undefined, chainId: undefined }),
  }
})

import { NetworkModeProvider } from '../../context/NetworkModeContext'
import type { HistoryItem } from '../../utils/history'
import HistoryTable from '../HistoryTable'
import { ReceiptModal } from '../ReceiptModal'
import {
  CustomCalendarPicker,
  HistoryCard,
  HistoryEmptyState,
  HistoryPagination,
  HistoryQuickPreviewPopover,
  HistoryTableHeader,
  HistoryTableRow,
} from '../history'

const SAMPLE_WALLET = '0x1111111111111111111111111111111111111111'
const SAMPLE_RECIPIENT = '0x2222222222222222222222222222222222222222'
const SAMPLE_TX: HistoryItem = {
  id: 'tx-meridian-1',
  type: 'bridge',
  txHash: `0x${'aa'.repeat(32)}`,
  destTxHash: `0x${'bb'.repeat(32)}`,
  amount: '25',
  tokenSymbol: 'USDC',
  sourceChain: 'Arc',
  destChain: 'Base',
  networkMode: 'mainnet',
  recipient: SAMPLE_RECIPIENT,
  userAddress: SAMPLE_WALLET,
  timestamp: Date.UTC(2026, 11, 20, 12, 30, 0),
  status: 'success',
  memo: 'Invoice #402',
  memoId: 'inv-402',
}

function assertNoLegacyDarkTokens(html: string) {
  expect(html).not.toContain('transition-all')
  expect(html).not.toContain('ub-asset-card')
  expect(html).not.toContain('ub-action-btn')
  expect(html).not.toContain('arc-eyebrow')
  expect(html).not.toContain('var(--purple-1)')
  expect(html).not.toContain('var(--fp-')
  expect(html).not.toContain('var(--fonts--')
  expect(html).not.toContain('var(--secondary-colors--')
  expect(html).not.toContain('var(--earned-green')
  expect(html).not.toContain('#9896ff')
  expect(html).not.toContain('#7c3aed')
  expect(html).not.toContain('text-slate-')
  expect(html).not.toContain('text-indigo-')
  expect(html).not.toContain('bg-indigo-')
  expect(html).not.toContain('bg-rose-500/10')
  expect(html).not.toContain('bg-amber-500/10')
  expect(html).not.toContain('Arc-Icon.svg')
}

function renderHistoryTable(mode: 'mainnet' | 'testnet') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(
        NetworkModeProvider,
        { initialMode: mode },
        React.createElement(HistoryTable as React.ComponentType<{ walletAddress?: string }>, {
          walletAddress: SAMPLE_WALLET,
        }),
      ),
    ),
  )
}

describe('History tab USDC Liquid Meridian light surface', () => {
  it('renders Meridian glass shell, horizon KPI strip, and mode-aware labels on Mainnet and Testnet', () => {
    const mainnetHtml = renderHistoryTable('mainnet')
    expect(mainnetHtml).toContain('meridian-glass')
    expect(mainnetHtml).toContain('meridian-glass-bar')
    expect(mainnetHtml).toContain('Transaction history')
    expect(mainnetHtml).toContain('Arc Mainnet')
    expect(mainnetHtml).toContain('Chain ID 5042')
    expect(mainnetHtml).toContain('Total activity')
    expect(mainnetHtml).toContain('USDC volume')
    expect(mainnetHtml).toContain('Active networks')
    expect(mainnetHtml).toContain('AI agent calls')
    expect(mainnetHtml).toContain('x402 pay-per-call is Testnet-only')
    expect(mainnetHtml).toContain('v2-tabular')
    assertNoLegacyDarkTokens(mainnetHtml)

    const testnetHtml = renderHistoryTable('testnet')
    expect(testnetHtml).toContain('Arc Testnet')
    expect(testnetHtml).toContain('Chain ID 5042002')
    expect(testnetHtml).toContain('x402 pay-per-call settled')
    expect(testnetHtml).not.toContain('x402 pay-per-call is Testnet-only')
    assertNoLegacyDarkTokens(testnetHtml)
  })

  it('renders light table header, rows, mobile card, empty state, pagination, and calendar picker', () => {
    const tableHtml = renderToStaticMarkup(
      React.createElement(
        'table',
        null,
        React.createElement(HistoryTableHeader, {
          sortField: 'time',
          sortDirection: 'desc',
          onSort: vi.fn(),
          timeFormat: 'utc',
          onToggleTimeFormat: vi.fn(),
        }),
        React.createElement(
          'tbody',
          null,
          React.createElement(HistoryTableRow, {
            item: { ...SAMPLE_TX, type: 'add_liquidity', poolName: 'USDC / EURC' },
            globalPrivate: false,
            settings: { maskSymbol: '*****' },
            hoveredRecipient: SAMPLE_RECIPIENT.toLowerCase(),
            setHoveredRecipient: vi.fn(),
            timeFormat: 'utc',
            onSelectReceipt: vi.fn(),
            onPreview: vi.fn(),
            isPreviewOpen: true,
          }),
        ),
      ),
    )
    expect(tableHtml).toContain('var(--v2-border)')
    expect(tableHtml).toContain('var(--v2-accent-soft)')
    expect(tableHtml).toContain('<svg')
    expect(tableHtml).toContain('Arcis:')
    assertNoLegacyDarkTokens(tableHtml)

    const cardHtml = renderToStaticMarkup(
      React.createElement(HistoryCard, {
        item: SAMPLE_TX,
        globalPrivate: false,
        settings: { maskSymbol: '*****' },
        hoveredRecipient: null,
        setHoveredRecipient: vi.fn(),
        timeFormat: 'relative',
        onSelectReceipt: vi.fn(),
      }),
    )
    expect(cardHtml).toContain('meridian-glass-quiet')
    assertNoLegacyDarkTokens(cardHtml)

    const emptyHtml = renderToStaticMarkup(
      React.createElement(HistoryEmptyState, {
        activeWalletAddress: '',
        historyLength: 0,
        hasActiveFilters: false,
        fetchError: null,
        onClearFilters: vi.fn(),
        onRetry: vi.fn(),
        onConnectWallet: vi.fn(),
      }),
    )
    expect(emptyHtml).toContain('meridian-cta-btn')
    assertNoLegacyDarkTokens(emptyHtml)

    const paginationHtml = renderToStaticMarkup(
      React.createElement(HistoryPagination, {
        totalItems: 25,
        currentPage: 1,
        totalPages: 3,
        onPageChange: vi.fn(),
        pageSize: 10,
        onPageSizeChange: vi.fn(),
      }),
    )
    expect(paginationHtml).toContain('var(--v2-control-border)')
    assertNoLegacyDarkTokens(paginationHtml)

    const calendarHtml = renderToStaticMarkup(
      React.createElement(CustomCalendarPicker, {
        initialDateStr: '2026-12-20T12:30:00',
        onApply: vi.fn(),
        onClear: vi.fn(),
        onClose: vi.fn(),
      }),
    )
    expect(calendarHtml).toContain('meridian-cta-btn')
    expect(calendarHtml).toContain('aria-label="Previous month"')
    expect(calendarHtml).toContain('aria-label="Next month"')
    expect(calendarHtml).toContain('aria-label="Month"')
    assertNoLegacyDarkTokens(calendarHtml)
  })

  it('renders portaled QuickPreviewPopover and ReceiptModal with data-arcis-surface="light" and modal-unzoom-100', () => {
    vi.stubGlobal('document', { body: {} })
    try {
      const previewHtml = renderToStaticMarkup(
        React.createElement(HistoryQuickPreviewPopover, {
          item: SAMPLE_TX,
          anchorEl: {} as HTMLElement,
          globalPrivate: false,
          maskSymbol: '*****',
          onClose: vi.fn(),
          onOpenFullReceipt: vi.fn(),
        }),
      )
      expect(previewHtml).toContain('data-arcis-surface="light"')
      expect(previewHtml).toContain('Additional info')
      expect(previewHtml).toContain('var(--v2-mainnet-soft)')
      assertNoLegacyDarkTokens(previewHtml)

      const receiptHtml = renderToStaticMarkup(
        React.createElement(ReceiptModal, {
          isOpen: true,
          onClose: vi.fn(),
          item: SAMPLE_TX,
        }),
      )
      expect(receiptHtml).toContain('data-arcis-surface="light"')
      expect(receiptHtml).toContain('modal-unzoom-100')
      expect(receiptHtml).toContain('Digital transaction receipt')
      expect(receiptHtml).toContain('meridian-cta-btn')
      expect(receiptHtml).toContain('Invoice #402')
      expect(receiptHtml).not.toContain('bg-black/75')
      assertNoLegacyDarkTokens(receiptHtml)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

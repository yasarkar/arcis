import React from 'react'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { HistoryItem } from '../../../utils/history'
import { HistoryPreviewButton, HistoryRecipient } from '../HistoryItemCells'
import { formatAddress, RECIPIENT_MATCH_HIGHLIGHT_CLASS } from '../historyHelpers'

const BASE_ITEM: HistoryItem = {
  id: 'tx-1',
  type: 'send',
  txHash: '0x' + 'a'.repeat(64),
  amount: '10',
  tokenSymbol: 'USDC',
  sourceChain: 'Arc_Testnet',
  recipient: '0xb2a6000000000000000000000000000000009e9a',
  userAddress: '0x1111111111111111111111111111111111111111',
  timestamp: 1_700_000_000_000,
  status: 'success',
}

describe('History hover highlight', () => {
  it('formats addresses into 0xb2a6...9e9a short notation', () => {
    expect(formatAddress(BASE_ITEM.recipient)).toBe('0xb2a6...9e9a')
  })

  it('highlights matching recipient addresses with the indigo dashed pill', () => {
    const html = renderToStaticMarkup(
      React.createElement(HistoryRecipient, {
        item: BASE_ITEM,
        globalPrivate: false,
        hoveredRecipient: BASE_ITEM.recipient!.toLowerCase(),
        setHoveredRecipient: () => {},
      }),
    )

    expect(html).toContain('0xb2a6...9e9a')
    expect(html).toContain(RECIPIENT_MATCH_HIGHLIGHT_CLASS)
    expect(html).toContain('https://testnet.arcscan.app/address/')
  })

  it('highlights matching pool and ai_service rows by contract/service key', () => {
    const poolHtml = renderToStaticMarkup(
      React.createElement(HistoryRecipient, {
        item: {
          ...BASE_ITEM,
          type: 'add_liquidity',
          poolName: 'USDC / EURC',
        },
        globalPrivate: false,
        hoveredRecipient: BASE_ITEM.recipient!.toLowerCase(),
        setHoveredRecipient: () => {},
      }),
    )
    expect(poolHtml).toContain(RECIPIENT_MATCH_HIGHLIGHT_CLASS)
    expect(poolHtml).toContain('Arcis:')
    expect(poolHtml).toContain('USDC / EURC')

    const aiHtml = renderToStaticMarkup(
      React.createElement(HistoryRecipient, {
        item: {
          ...BASE_ITEM,
          type: 'ai_service',
          recipient: undefined,
          providerAddress: undefined,
          serviceName: 'x402 Weather',
        },
        globalPrivate: false,
        hoveredRecipient: 'service:x402 weather',
        setHoveredRecipient: () => {},
      }),
    )
    expect(aiHtml).toContain(RECIPIENT_MATCH_HIGHLIGHT_CLASS)
    expect(aiHtml).toContain('Arcis:')
    expect(aiHtml).toContain('x402 Weather')
  })

  it('does not apply highlight when hoveredRecipient does not match', () => {
    const html = renderToStaticMarkup(
      React.createElement(HistoryRecipient, {
        item: BASE_ITEM,
        globalPrivate: false,
        hoveredRecipient: '0x9999999999999999999999999999999999999999',
        setHoveredRecipient: () => {},
      }),
    )

    expect(html).not.toContain(RECIPIENT_MATCH_HIGHLIGHT_CLASS)
  })

  it('renders the dedicated Quick Preview eye trigger button', () => {
    const html = renderToStaticMarkup(
      React.createElement(HistoryPreviewButton, {
        item: BASE_ITEM,
        onPreview: () => {},
        isPreviewOpen: true,
      }),
    )

    expect(html).toContain('aria-label="Quick preview transaction"')
    expect(html).toContain('aria-expanded="true"')
  })
})

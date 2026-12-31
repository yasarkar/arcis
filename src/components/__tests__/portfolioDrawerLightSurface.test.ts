import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'

vi.mock('react-dom', () => ({
  createPortal: (children: React.ReactNode) => children,
}))

vi.mock('../../hooks/useBodyScrollLock', () => ({
  useBodyScrollLock: vi.fn(),
}))

vi.mock('../../hooks/useWalletTestnetBalances', () => ({
  useWalletTestnetBalances: () => ({
    walletBalances: {
      Arc_Testnet: {
        chainName: 'Arc Testnet',
        usdc: '125.50',
        nativeAmount: '125.50',
        nativeSymbol: 'USDC',
      },
    },
    loading: false,
    isFetching: false,
    refetch: vi.fn(),
  }),
}))

vi.mock('../../hooks/useLiveTokenPrices', () => ({
  useLiveTokenPrices: () => ({
    data: { USDC: 1, EURC: 1.08, ETH: 2500 },
    refetch: vi.fn(),
    isFetching: false,
  }),
  formatFiatEstimate: () => null,
}))

import { NetworkModeProvider } from '../../context/NetworkModeContext'
import PortfolioDrawer from '../PortfolioDrawer'
import { PortfolioAssetIcon } from '../portfolio/PortfolioAssetIcon'

describe('PortfolioDrawer (USDC Liquid Meridian light surface)', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { body: {} })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders drawer, overview card, and chain card with Meridian light tokens and no legacy dark/purple classes', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'testnet' },
        React.createElement(PortfolioDrawer, {
          isOpen: true,
          onClose: vi.fn(),
          walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
          onNavigateToTab: vi.fn(),
        })
      )
    )

    expect(html).toContain('data-arcis-surface="light"')
    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-modal="true"')
    expect(html).toContain('aria-labelledby="portfolio-drawer-title"')
    expect(html).toContain('var(--v2-scrim)')
    expect(html).toContain('var(--v2-canvas)')
    expect(html).toContain('var(--v2-surface-solid)')
    expect(html).toContain('var(--v2-accent)')
    expect(html).toContain('v2-focus-ring')
    expect(html).toContain('v2-tabular')
    expect(html).toContain('Portfolio')
    expect(html).toContain('Total Estimated Portfolio Value')
    expect(html).toContain('Arc Testnet')

    expect(html).not.toContain('#0c0f1d')
    expect(html).not.toContain('#0e1224')
    expect(html).not.toContain('#080a14')
    expect(html).not.toContain('#070912')
    expect(html).not.toContain('bg-black/60')
    expect(html).not.toContain('indigo-')
    expect(html).not.toContain('purple-')
    expect(html).not.toContain('text-slate-')
    expect(html).not.toContain('transition-all')
    expect(html).not.toContain('arc-eyebrow')
  })

  it('uses ink foreground instead of white for mono asset icons on light surfaces', () => {
    for (const symbol of ['sonic', 'xpl', 'okb']) {
      const html = renderToStaticMarkup(React.createElement(PortfolioAssetIcon, { symbol }))
      expect(html).toContain('text-[var(--v2-ink)]')
      expect(html).not.toContain('text-white')
    }
  })
})

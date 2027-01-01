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
    useAccount: () => ({ isConnected: false, address: undefined, chainId: undefined, connector: undefined }),
    useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
  }
})

import { NetworkModeProvider } from '../../context/NetworkModeContext'
import { OFFICIAL_MANIFESTS } from '../../config/x402/manifests'
import { arbitrageSentinelManifest } from '../../config/x402/manifests/arbitrageSentinel'
import MarketplaceTab from '../marketplace/MarketplaceTab'
import MarketplaceSelect from '../marketplace/MarketplaceSelect'
import ProviderHubModal from '../marketplace/ProviderHubModal'
import RegisterServiceModal from '../marketplace/RegisterServiceModal'
import ServiceActionCard from '../marketplace/ServiceActionCard'
import ServicePlaygroundModal from '../marketplace/ServicePlaygroundModal'
import SessionBudgetModal from '../marketplace/SessionBudgetModal'
import SpreadScannerTicketReport from '../marketplace/SpreadScannerTicketReport'
import TradeExecutionTicketReport from '../marketplace/TradeExecutionTicketReport'

const SAMPLE_WALLET = '0x1111111111111111111111111111111111111111'

function assertNoLegacyDarkTokens(html: string) {
  expect(html).not.toContain('transition-all')
  expect(html).not.toContain('arc-eyebrow')
  expect(html).not.toContain('ub-hero-card')
  expect(html).not.toContain('ub-action-btn')
  expect(html).not.toContain('glass-panel')
  expect(html).not.toContain('ai-service-card')
  expect(html).not.toContain('ai-focus-ring')
  expect(html).not.toContain('var(--purple-')
  expect(html).not.toContain('var(--fp-')
  expect(html).not.toContain('var(--fonts--')
  expect(html).not.toContain('var(--secondary-colors--')
  expect(html).not.toContain('var(--earned-green')
  expect(html).not.toContain('var(--color-brand-')
  expect(html).not.toContain('#9896ff')
  expect(html).not.toContain('#7c3aed')
  expect(html).not.toContain('#e88c8c')
  expect(html).not.toContain('#c9b896')
  expect(html).not.toContain('text-slate-')
  expect(html).not.toContain('text-indigo-')
  expect(html).not.toContain('bg-indigo-')
  expect(html).not.toContain('text-white/45')
}

function withProviders(mode: 'mainnet' | 'testnet', element: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(NetworkModeProvider, { initialMode: mode }, element),
    ),
  )
}

function stubDomForPortals<T>(fn: () => T): T {
  const hadDocument = 'document' in globalThis
  const hadStorage = 'localStorage' in globalThis
  if (!hadDocument) {
    ;(globalThis as Record<string, unknown>).document = { body: {} }
  }
  if (!hadStorage) {
    ;(globalThis as Record<string, unknown>).localStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    }
  }
  try {
    return fn()
  } finally {
    if (!hadDocument) delete (globalThis as Record<string, unknown>).document
    if (!hadStorage) delete (globalThis as Record<string, unknown>).localStorage
  }
}

describe('AI Services tab USDC Liquid Meridian light surface', () => {
  it('renders MarketplaceTab with Meridian glass, CTAs, tabular figures, and Testnet-only guard on Mainnet', () => {
    stubDomForPortals(() => {
      const mainnetHtml = withProviders(
        'mainnet',
        React.createElement(MarketplaceTab, { walletAddress: SAMPLE_WALLET, walletConnected: true }),
      )
      expect(mainnetHtml).toContain('meridian-glass')
      expect(mainnetHtml).toContain('X402 NANOPAYMENTS · ARC TESTNET ONLY')
      expect(mainnetHtml).toContain('Switch to Testnet')
      expect(mainnetHtml).toContain('v2-tabular')
      expect(mainnetHtml).toContain('v2-focus-ring')
      assertNoLegacyDarkTokens(mainnetHtml)

      const testnetHtml = withProviders(
        'testnet',
        React.createElement(MarketplaceTab, { walletAddress: SAMPLE_WALLET, walletConnected: true }),
      )
      expect(testnetHtml).toContain('meridian-glass')
      expect(testnetHtml).toContain('meridian-tile')
      expect(testnetHtml).not.toContain('X402 NANOPAYMENTS · ARC TESTNET ONLY')
      assertNoLegacyDarkTokens(testnetHtml)
    })
  })

  it('renders portaled AI Services modals with data-arcis-surface="light", modal-unzoom-100, and dialog semantics', () => {
    stubDomForPortals(() => {
      const providerHtml = withProviders(
        'testnet',
        React.createElement(ProviderHubModal, {
          isOpen: true,
          onClose: vi.fn(),
          walletAddress: SAMPLE_WALLET,
          services: OFFICIAL_MANIFESTS,
          onOpenRegister: vi.fn(),
        }),
      )
      expect(providerHtml).toContain('data-arcis-surface="light"')
      expect(providerHtml).toContain('modal-unzoom-100')
      expect(providerHtml).toContain('role="dialog"')
      expect(providerHtml).toContain('aria-modal="true"')
      expect(providerHtml).toContain('Provider Hub')
      assertNoLegacyDarkTokens(providerHtml)

      const registerHtml = withProviders(
        'testnet',
        React.createElement(RegisterServiceModal, {
          isOpen: true,
          onClose: vi.fn(),
          walletAddress: SAMPLE_WALLET,
          onRegisterService: vi.fn(),
        }),
      )
      expect(registerHtml).toContain('data-arcis-surface="light"')
      expect(registerHtml).toContain('modal-unzoom-100')
      expect(registerHtml).toContain('role="dialog"')
      expect(registerHtml).toContain('List New AI Service')
      expect(registerHtml).toContain('meridian-cta-btn')
      assertNoLegacyDarkTokens(registerHtml)

      const sessionHtml = withProviders(
        'testnet',
        React.createElement(SessionBudgetModal, {
          isOpen: true,
          onClose: vi.fn(),
          walletAddress: SAMPLE_WALLET,
        }),
      )
      expect(sessionHtml).toContain('data-arcis-surface="light"')
      expect(sessionHtml).toContain('modal-unzoom-100')
      expect(sessionHtml).toContain('role="dialog"')
      expect(sessionHtml).toContain('Session Key &amp; Autonomous Enclave')
      assertNoLegacyDarkTokens(sessionHtml)

      const playgroundHtml = withProviders(
        'testnet',
        React.createElement(ServicePlaygroundModal, {
          isOpen: true,
          onClose: vi.fn(),
          service: OFFICIAL_MANIFESTS[0],
          isExecuting: false,
          executionResult: null,
          onExecute: vi.fn(),
          walletAddress: SAMPLE_WALLET,
          sessionBudget: {
            enabled: false,
            maxBudgetUsdc: 0,
            spentUsdc: 0,
            autoApprove: false,
            expiresAt: 0,
          },
        }),
      )
      expect(playgroundHtml).toContain('data-arcis-surface="light"')
      expect(playgroundHtml).toContain('modal-unzoom-100')
      expect(playgroundHtml).toContain('role="dialog"')
      expect(playgroundHtml).toContain('var(--v2-ink)')
      assertNoLegacyDarkTokens(playgroundHtml)
    })
  })

  it('renders MarketplaceSelect, ServiceActionCard, and ticket reports with Meridian tokens only', () => {
    const selectHtml = renderToStaticMarkup(
      React.createElement(MarketplaceSelect, {
        value: 'Arbitrage',
        onChange: vi.fn(),
        options: [{ value: 'Arbitrage', label: 'Arbitrage' }],
      }),
    )
    expect(selectHtml).toContain('v2-focus-ring')
    expect(selectHtml).toContain('var(--v2-control-border)')
    assertNoLegacyDarkTokens(selectHtml)

    const actionHtml = withProviders(
      'testnet',
      React.createElement(ServiceActionCard, {
        payload: {
          type: 'swap',
          title: 'Swap 100 USDC → WETH',
          badgeText: 'Arcis WETH Pool',
          details: { fromToken: 'USDC', toToken: 'WETH', amountIn: 100, estimatedOut: 0.034 },
        },
        walletAddress: SAMPLE_WALLET,
        walletConnected: true,
      }),
    )
    expect(actionHtml).toContain('meridian-glass')
    expect(actionHtml).toContain('meridian-cta-btn')
    assertNoLegacyDarkTokens(actionHtml)

    const spreadHtml = withProviders(
      'testnet',
      React.createElement(SpreadScannerTicketReport, {
        data: arbitrageSentinelManifest.examples.response as Record<string, unknown>,
        walletAddress: SAMPLE_WALLET,
        walletConnected: true,
      }),
    )
    expect(spreadHtml).toContain('meridian-glass')
    expect(spreadHtml).toContain('v2-tabular')
    assertNoLegacyDarkTokens(spreadHtml)

    const tradeHtml = withProviders(
      'testnet',
      React.createElement(TradeExecutionTicketReport, {
        data: {
          status: 'ROUTE_OPTIMIZED',
          fromToken: 'USDC',
          toToken: 'WETH',
          inputAmount: '100 USDC',
          expectedOutput: '0.035 WETH',
          minGuaranteedOutput: '0.0343 WETH',
          recommendedPath: 'USDC → WETH',
          recommendedHops: 1,
          ammPriceImpactPct: 0.34,
          poolFeePct: 0.3,
          signedPriceImpactPct: 0.25,
          tradeReserveExposurePct: 1.2,
          estimatedGasCostUsdc: 0.0024,
        },
        walletAddress: SAMPLE_WALLET,
        walletConnected: true,
      }),
    )
    expect(tradeHtml).toContain('meridian-glass')
    expect(tradeHtml).toContain('v2-tabular')
    assertNoLegacyDarkTokens(tradeHtml)
  })
})

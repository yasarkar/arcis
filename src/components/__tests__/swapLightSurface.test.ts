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
vi.mock('wagmi', () => ({
  useAccount: () => ({ isConnected: false, address: undefined, chainId: undefined }),
  useSwitchChain: () => ({ switchChainAsync: vi.fn(), isPending: false }),
}))
vi.mock('../BroadcastNotification', () => ({
  useBroadcast: () => ({ addBroadcast: vi.fn(), updateBroadcast: vi.fn() }),
}))
vi.mock('../../hooks/useMultiChainWallet', () => ({
  useMultiChainWallet: () => ({
    solana: { isConnected: false, address: null },
    injective: { isConnected: false, address: null },
  }),
}))

import { NetworkModeProvider } from '../../context/NetworkModeContext'
import SwapModal from '../SwapModal'
import { DirectionSwitchButton } from '../fintech/DirectionSwitchButton'
import { SwapPriceChartCard } from '../fintech/SwapPriceChartCard'
import { SwapSuccessReceipt } from '../fintech/SwapSuccessReceipt'
import { TokenSelectorModal } from '../fintech/TokenSelectorModal'
import { SwapAlerts, SwapErrorAlert } from '../swap/SwapAlerts'
import { SwapRouteComparison } from '../swap/SwapRouteComparison'
import { SwapSettingsModal } from '../swap/SwapSettingsModal'
import { getMainnetSwapTokensForChain } from '../../services/mainnetSwapService'
import type { ExternalSwapQuote } from '../../services/swap/arcSwapComparison'

const TEST_WALLET = '0x1111111111111111111111111111111111111111'
const OTHER_WALLET = '0x2222222222222222222222222222222222222222'
const TX_HASH = `0x${'cd'.repeat(32)}`
const DEST_TX_HASH = `0x${'ef'.repeat(32)}`

function renderSwap(
  mode: 'mainnet' | 'testnet',
  surface?: 'light' | 'dark',
  extra?: Partial<React.ComponentProps<typeof SwapModal>>,
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(
        NetworkModeProvider,
        { initialMode: mode },
        React.createElement(SwapModal, {
          isOpen: true,
          isInline: true,
          onClose: vi.fn(),
          connectedAddress: TEST_WALLET,
          provider: { request: vi.fn() },
          currentChainId: mode === 'mainnet' ? 5042 : 5042002,
          authSource: 'evm',
          onSuccess: vi.fn(),
          surface,
          ...extra,
        }),
      ),
    ),
  )
}

function makeExternalQuote(source: 'uniswap' | 'de1', amount: string): ExternalSwapQuote {
  const [usdc, eurc] = getMainnetSwapTokensForChain('Arc')
  return {
    chainId: 5042,
    chainKey: 'Arc',
    fromToken: usdc,
    toToken: eurc,
    fromAmount: '5',
    fromAmountBaseUnits: '5000000',
    toAmount: amount,
    toAmountMin: '4580000',
    toAmountFormatted: String(Number(amount) / 1e6),
    toAmountMinFormatted: '4.58',
    approvalAddress: usdc.address,
    toolName: source,
    executionDurationSec: 0,
    gasCostUsd: 0,
    fromAmountUsd: 5,
    toAmountUsd: 4.9,
    external: {
      quoteId: 'quote',
      quotedAt: Date.now(),
      expiresAt: Date.now() + 30_000,
      expected: amount,
      minimum: '4580000',
      gasUsdc: '0.01',
      steps: [],
      routeKey: source,
      request: {
        source,
        sender: usdc.address,
        recipient: usdc.address,
        tokenIn: usdc.address,
        tokenOut: eurc.address,
        amount: '5000000',
        slippageBps: 50,
      },
    },
  }
}

describe('Swap tab USDC Liquid Meridian light surface', () => {
  it('renders Meridian tokens and sentence-case labels in light mode on both Mainnet and Testnet', () => {
    for (const mode of ['mainnet', 'testnet'] as const) {
      const html = renderSwap(mode, 'light', {
        initialSwapPrefill: mode === 'mainnet' ? { chainKey: 'Arc', amount: '5', nonce: 1 } : undefined,
      })
      expect(html).toContain('meridian-glass')
      expect(html).toContain('var(--v2-accent)')
      expect(html).toContain('var(--v2-ink)')
      expect(html).toContain('border-[var(--v2-border)]')
      expect(html).toContain('>Swap<')
      expect(html).toContain('>You pay<')
      expect(html).toContain('>You receive<')
      expect(html).toContain('aria-label="Swap direction"')
      const chartIdx = html.indexOf('aria-label="Show price chart"')
      const settingsIdx = html.indexOf('aria-label="Swap Settings"')
      expect(chartIdx).toBeGreaterThan(-1)
      expect(chartIdx).toBeLessThan(settingsIdx)
      expect(html).toContain('aria-pressed="false"')
      expect(html).not.toContain('Fetching live market data...')
      if (mode === 'mainnet') {
        expect(html).toContain('>Swap routes<')
      } else {
        expect(html).toContain('Recipient address')
      }
      expect(html).not.toContain('bg-[#121626]')
      expect(html).not.toContain('#9896ff')
      expect(html).not.toContain('#7c3aed')
      expect(html).not.toContain('transition-all')
      expect(html).not.toContain('text-indigo-400')
      expect(html).not.toContain('text-slate-')
      expect(html).not.toContain('--secondary-colors--sky-sync')
      expect(html).not.toContain('--fonts--space-grotesk')
    }
  })

  it('defaults to the light Meridian surface when surface is omitted', () => {
    for (const mode of ['mainnet', 'testnet'] as const) {
      const html = renderSwap(mode)
      expect(html).toContain('>Swap<')
      expect(html).toContain('>You pay<')
      expect(html).toContain('meridian-glass')
      expect(html).not.toContain('bg-[#121626]')
    }
  })

  it('renders light SwapAlerts, DirectionSwitchButton, and SwapRouteComparison cleanly', () => {
    const cancelHtml = renderToStaticMarkup(
      React.createElement(SwapErrorAlert, {
        surface: 'light',
        error: 'User cancelled',
        isCanceledError: true,
      }),
    )
    expect(cancelHtml).toContain('role="status"')
    expect(cancelHtml).toContain('var(--v2-testnet-soft)')
    expect(cancelHtml).not.toContain('bg-amber-500/10')

    const alertsHtml = renderToStaticMarkup(
      React.createElement(SwapAlerts, {
        surface: 'light',
        error: 'Swap reverted',
        isCanceledError: false,
        estimateError: null,
      }),
    )
    expect(alertsHtml).toContain('role="alert"')
    expect(alertsHtml).toContain('var(--v2-danger-soft)')
    expect(alertsHtml).not.toContain('bg-rose-500/10')

    const directionHtml = renderToStaticMarkup(
      React.createElement(DirectionSwitchButton, {
        surface: 'light',
        onClick: vi.fn(),
      }),
    )
    expect(directionHtml).toContain('aria-label="Swap direction"')
    expect(directionHtml).toContain('v2-focus-ring')
    expect(directionHtml).not.toContain('transition-all')
    expect(directionHtml).not.toContain('#0e111f')

    const routesHtml = renderToStaticMarkup(
      React.createElement(SwapRouteComparison, {
        surface: 'light',
        selected: 'uniswap',
        onSelect: vi.fn(),
        disabled: false,
        isExpired: true,
        onRefresh: vi.fn(),
        offers: {
          uniswap: { status: 'ready', quote: makeExternalQuote('uniswap', '4630000') },
          de1: { status: 'ready', quote: makeExternalQuote('de1', '4650000') },
          circle: { status: 'unavailable', reason: 'Temporarily unavailable' },
        },
      }),
    )
    expect(routesHtml).toContain('>Swap routes<')
    expect(routesHtml).toContain('Best Offer')
    expect(routesHtml).toContain('var(--v2-mainnet-soft)')
    expect(routesHtml).not.toContain('Sorted by estimated output')
    expect(routesHtml).toContain('v2-tabular')
    expect(routesHtml).toContain('var(--v2-testnet)')
    expect(routesHtml).toContain('var(--v2-accent)')
    expect(routesHtml).not.toContain('--fonts--space-grotesk')
    expect(routesHtml).not.toContain('--secondary-colors--sky-sync')
    expect(routesHtml).not.toContain('--color-brand-border')
  })

  it('renders light SwapSuccessReceipt including cross-chain destination tx link without dark classes', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'mainnet' },
        React.createElement(SwapSuccessReceipt, {
          surface: 'light',
          networkMode: 'mainnet',
          amountIn: '10',
          amountOut: '9.95',
          tokenIn: 'USDC',
          tokenOut: 'EURC',
          fromChain: 'Arc',
          toChain: 'Base',
          isCrossChain: true,
          txHash: TX_HASH,
          destTxHash: DEST_TX_HASH,
          recipient: OTHER_WALLET,
          connectedAddress: TEST_WALLET,
          swapProvider: 'Uniswap',
          isInline: true,
          onSwapAgain: vi.fn(),
        }),
      ),
    )
    expect(html).toContain('>You paid<')
    expect(html).toContain('>You received<')
    expect(html).toContain('var(--v2-mainnet-soft)')
    expect(html).toContain('var(--v2-accent)')
    expect(html).toContain('meridian-cta-btn')
    expect(html).toContain(`https://basescan.org/tx/${DEST_TX_HASH}`)
    expect(html).not.toContain('text-slate-200')
    expect(html).not.toContain('text-indigo-400')
    expect(html).not.toContain('transition-all')
  })

  it('renders light SwapPriceChartCard, SwapSettingsModal, and multi-chain TokenSelectorModal without dark classes', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const chartHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(SwapPriceChartCard, {
          surface: 'light',
          tokenIn: 'USDC',
          tokenOut: 'EURC',
          isInline: true,
        }),
      ),
    )
    expect(chartHtml).toContain('meridian-glass')
    expect(chartHtml).toContain('v2-focus-ring')
    expect(chartHtml).toContain('Fetching live market data...')
    expect(chartHtml).toContain('aspect-[460/260]')
    expect(chartHtml).toContain('>—<')
    expect(chartHtml).not.toContain('$0.000000')
    expect(chartHtml).not.toContain('+0.00%')
    expect(chartHtml).not.toContain('bg-white/[0.03]')
    expect(chartHtml).not.toContain('transition-all')
    expect(chartHtml).not.toContain('text-slate-')

    const routesWithChartHtml = renderSwap('mainnet', 'light', {
      initialSwapPrefill: { chainKey: 'Arc', amount: '5', nonce: 1 },
    })
    expect(routesWithChartHtml).toContain('items-stretch')
    expect(routesWithChartHtml).toContain('h-full swap-routes-reveal')

    vi.stubGlobal('document', { body: {} })
    try {
      const settingsHtml = renderToStaticMarkup(
        React.createElement(SwapSettingsModal, {
          surface: 'light',
          isOpen: true,
          onClose: vi.fn(),
          slippageTolerance: 0.005,
          selectedSlippageType: '0.5',
          customSlippage: '',
          isHighSlippageWarning: false,
          onSelectPreset: vi.fn(),
          onToggleCustom: vi.fn(),
          onChangeCustom: vi.fn(),
          gasNotice: {
            badge: 'SPONSORED',
            title: 'Gas Sponsored by Circle Gas Station',
            description: 'Passkey swaps are gasless.',
          },
          onSave: vi.fn(),
        }),
      )
      expect(settingsHtml).toContain('data-arcis-surface="light"')
      expect(settingsHtml).toContain('modal-unzoom-100')
      expect(settingsHtml).toContain('meridian-cta-btn')
      expect(settingsHtml).toContain('Slippage tolerance')
      expect(settingsHtml).not.toContain('bg-black/70')
      expect(settingsHtml).not.toContain('#7c3aed')
      expect(settingsHtml).not.toContain('transition-all')

      const pickerHtml = renderToStaticMarkup(
        React.createElement(TokenSelectorModal, {
          surface: 'light',
          isOpen: true,
          onClose: vi.fn(),
          tokens: [{ symbol: 'USDC', name: 'USD Coin', balance: '10' }],
          selectedToken: 'USDC',
          onSelectToken: vi.fn(),
          chainKey: 'Arc',
          selectedChain: 'Arc',
          chains: [
            { chain: 'Arc', name: 'Arc' },
            { chain: 'Base', name: 'Base' },
          ],
          onSelectChain: vi.fn(),
        }),
      )
      expect(pickerHtml).toContain('data-arcis-surface="light"')
      expect(pickerHtml).toContain('Popular Chains')
      expect(pickerHtml).toContain('var(--v2-control-border)')
      expect(pickerHtml).not.toContain('bg-white/[0.03]')
      expect(pickerHtml).not.toContain('text-indigo-300')
      expect(pickerHtml).not.toContain('transition-all')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

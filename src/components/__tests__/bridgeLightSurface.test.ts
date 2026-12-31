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
vi.mock('../../services/soundService', () => ({ playSound: vi.fn() }))

import { NetworkModeProvider } from '../../context/NetworkModeContext'
import BridgeModal from '../BridgeModal'
import { BridgeLegacyWethBanner } from '../bridge/BridgeLegacyWethBanner'
import { BridgeSettingsModal } from '../bridge/BridgeSettingsModal'
import { BridgeSuccessReceipt } from '../fintech/BridgeSuccessReceipt'

const TEST_WALLET = '0x1111111111111111111111111111111111111111'
const OTHER_WALLET = '0x2222222222222222222222222222222222222222'
const TX_HASH = `0x${'ab'.repeat(32)}`
const DEST_TX_HASH = `0x${'cd'.repeat(32)}`

function renderBridge(mode: 'mainnet' | 'testnet', surface?: 'light' | 'dark') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(
        NetworkModeProvider,
        { initialMode: mode },
        React.createElement(BridgeModal, {
          isOpen: true,
          isInline: true,
          onClose: vi.fn(),
          connectedAddress: TEST_WALLET,
          provider: null,
          currentChainId: mode === 'mainnet' ? 5042 : 5042002,
          authSource: 'evm',
          onSuccess: vi.fn(),
          surface,
        }),
      ),
    ),
  )
}

describe('Bridge tab USDC Liquid Meridian light surface', () => {
  it('renders Meridian tokens and sentence-case labels in light mode on both Mainnet and Testnet', () => {
    for (const mode of ['mainnet', 'testnet'] as const) {
      const html = renderBridge(mode, 'light')
      expect(html).toContain('meridian-glass')
      expect(html).toContain('var(--v2-accent)')
      expect(html).toContain('var(--v2-ink)')
      expect(html).toContain('border-[var(--v2-border)]')
      expect(html).toContain('>Bridge<')
      expect(html).toContain('Direct CCTP')
      expect(html).toContain('Gateway fast')
      expect(html).toContain('>From network<')
      expect(html).toContain('>To network<')
      expect(html).toContain('Amount to bridge')
      expect(html).toContain('Recipient address')
      expect(html).toContain('meridian-amount-panel')
      expect(html).toContain('meridian-pct-chip')
      expect(html).toContain('aria-label="Swap direction"')
      expect(html).not.toContain('bg-[#121626]')
      expect(html).not.toContain('#9896ff')
      expect(html).not.toContain('#7c3aed')
      expect(html).not.toContain('transition-all')
      expect(html).not.toContain('text-indigo-400')
      expect(html).not.toContain('text-slate-')
      expect(html).not.toContain('bg-amber-500/10')
      expect(html).not.toContain('bg-rose-500/10')
    }
  })

  it('defaults to the light Meridian surface when surface is omitted', () => {
    const html = renderBridge('testnet')
    expect(html).toContain('>Bridge<')
    expect(html).toContain('Direct CCTP')
    expect(html).toContain('>From network<')
    expect(html).toContain('meridian-glass')
    expect(html).not.toContain('bg-[#121626]')
  })

  it('renders light BridgeSettingsModal and BridgeLegacyWethBanner without dark classes', () => {
    vi.stubGlobal('document', { body: {} })
    let settingsHtml = ''
    try {
      settingsHtml = renderToStaticMarkup(
        React.createElement(BridgeSettingsModal, {
          surface: 'light',
          isOpen: true,
          onClose: vi.fn(),
          speedTier: 'fast',
          onSelectTier: vi.fn(),
          onSave: vi.fn(),
          sourceChain: 'Ethereum',
          authSource: 'evm',
          isCctpxRoute: true,
          estimatedGasLabel: '~0.0012 ETH',
        }),
      )
    } finally {
      vi.unstubAllGlobals()
    }
    expect(settingsHtml).toContain('data-arcis-surface="light"')
    expect(settingsHtml).toContain('modal-unzoom-100')
    expect(settingsHtml).toContain('CCTP transfer speed')
    expect(settingsHtml).toContain('SLOW · Full finality')
    expect(settingsHtml).toContain('FAST · Pre-finality')
    expect(settingsHtml).toContain('~0.0012 ETH')
    expect(settingsHtml).toContain('Lower fee')
    expect(settingsHtml).not.toContain('Gwei cap')
    expect(settingsHtml).not.toContain('Circle CCTP finality speed')
    expect(settingsHtml).not.toContain('grid-cols-2')
    expect(settingsHtml).toContain('meridian-cta-btn')
    expect(settingsHtml).toContain('aria-pressed="true"')
    expect(settingsHtml).not.toContain('#9896ff')
    expect(settingsHtml).not.toContain('bg-indigo-500/15')
    expect(settingsHtml).not.toContain('transition-all')

    const bannerHtml = renderToStaticMarkup(
      React.createElement(BridgeLegacyWethBanner, {
        surface: 'light',
        sourceChain: 'Ethereum_Sepolia',
        legacyWethBalance: '0.25',
        isUnwrapping: false,
        onUnwrap: vi.fn(),
      }),
    )
    expect(bannerHtml).toContain('role="status"')
    expect(bannerHtml).toContain('var(--v2-testnet-soft)')
    expect(bannerHtml).toContain('v2-focus-ring')
    expect(bannerHtml).not.toContain('bg-amber-500/10')
  })

  it('renders light BridgeSuccessReceipt (direct confirmed, direct pending, gateway pending/confirmed) without dark classes', () => {
    const directHtml = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'mainnet' },
        React.createElement(BridgeSuccessReceipt, {
          surface: 'light',
          amount: '100',
          netReceived: '99.85',
          tokenSymbol: 'USDC',
          sourceChain: 'Arc',
          destChain: 'Base',
          sourceChainName: 'Arc',
          destChainName: 'Base',
          sourceIconId: 'arc',
          destIconId: 'base',
          recipient: OTHER_WALLET,
          connectedAddress: TEST_WALLET,
          mode: 'direct',
          sourceTxHash: TX_HASH,
          destTxHash: DEST_TX_HASH,
          platformFee: '0.10 USDC',
          networkFee: '0.0005 USDC',
          destinationFee: '0.00001 ETH',
          isInline: true,
          onBridgeAgain: vi.fn(),
        }),
      ),
    )
    expect(directHtml).toContain('>Bridged amount<')
    expect(directHtml).toContain('>Net received<')
    expect(directHtml).toContain('var(--v2-mainnet-soft)')
    expect(directHtml).toContain('meridian-cta-btn')
    expect(directHtml).toContain('Platform Fee:')
    expect(directHtml).toContain('Source Network Fee:')
    expect(directHtml).toContain('Destination Network Fee:')
    expect(directHtml).not.toContain('text-slate-')
    expect(directHtml).not.toContain('text-indigo-400')
    expect(directHtml).not.toContain('bg-indigo-950/40')
    expect(directHtml).not.toContain('transition-all')

    const pendingDirectHtml = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'testnet' },
        React.createElement(BridgeSuccessReceipt, {
          surface: 'light',
          amount: '25',
          tokenSymbol: 'USDC',
          sourceChain: 'Arc_Testnet',
          destChain: 'Base_Sepolia',
          sourceChainName: 'Arc Testnet',
          destChainName: 'Base Sepolia',
          sourceIconId: 'arc',
          destIconId: 'base',
          recipient: OTHER_WALLET,
          connectedAddress: TEST_WALLET,
          mode: 'direct',
          pending: true,
          isInline: true,
          onBridgeAgain: vi.fn(),
        }),
      ),
    )
    expect(pendingDirectHtml).toContain('var(--v2-accent-soft)')
    expect(pendingDirectHtml).not.toContain('bg-indigo-950/40')
    expect(pendingDirectHtml).not.toContain('text-indigo-400')

    const gatewayPendingHtml = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'mainnet' },
        React.createElement(BridgeSuccessReceipt, {
          surface: 'light',
          amount: '50',
          tokenSymbol: 'USDC',
          sourceChain: 'Arbitrum',
          destChain: 'Arc',
          sourceChainName: 'Arbitrum One',
          destChainName: 'Arc',
          sourceIconId: 'arbitrum',
          destIconId: 'arc',
          recipient: OTHER_WALLET,
          connectedAddress: TEST_WALLET,
          mode: 'gateway',
          gatewayFee: '≤ 0.02 USDC',
          isInline: true,
          onBridgeAgain: vi.fn(),
        }),
      ),
    )
    expect(gatewayPendingHtml).toContain('Gateway Fee:')
    expect(gatewayPendingHtml).toContain('var(--v2-accent-soft)')
    expect(gatewayPendingHtml).not.toContain('bg-indigo-950/40')
    expect(gatewayPendingHtml).not.toContain('text-indigo-400')
    expect(gatewayPendingHtml).not.toContain('text-slate-')
  })
})

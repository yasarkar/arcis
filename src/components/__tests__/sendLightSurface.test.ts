import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'

vi.mock('wagmi', () => ({
  useAccount: () => ({ isConnected: false, address: undefined, chainId: undefined }),
  useSwitchChain: () => ({ switchChainAsync: vi.fn(), isPending: false }),
}))
vi.mock('../BroadcastNotification', () => ({
  useBroadcast: () => ({ addBroadcast: vi.fn(), updateBroadcast: vi.fn() }),
}))

import { NetworkModeProvider } from '../../context/NetworkModeContext'
import SendModal from '../SendModal'
import { SendSuccessReceipt } from '../fintech/SendSuccessReceipt'
import { SpeedFeeSelector } from '../common/SpeedFeeSelector'
import { FeeBreakdownCard } from '../common/FeeBreakdownCard'

const TEST_WALLET = '0x1111111111111111111111111111111111111111'
const OTHER_WALLET = '0x2222222222222222222222222222222222222222'
const TX_HASH = `0x${'ab'.repeat(32)}`

function renderSend(
  mode: 'mainnet' | 'testnet',
  surface?: 'light' | 'dark',
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(
        NetworkModeProvider,
        { initialMode: mode },
        React.createElement(SendModal, {
          isOpen: true,
          isInline: true,
          onClose: vi.fn(),
          connectedAddress: TEST_WALLET,
          provider: null,
          authSource: 'evm',
          surface,
        }),
      ),
    ),
  )
}

describe('Send tab USDC Liquid Meridian light surface', () => {
  it('renders Meridian tokens and sentence-case labels in light mode on both Mainnet and Testnet', () => {
    for (const mode of ['mainnet', 'testnet'] as const) {
      const html = renderSend(mode, 'light')
      expect(html).toContain('meridian-glass')
      expect(html).toContain('var(--v2-accent)')
      expect(html).toContain('var(--v2-ink)')
      expect(html).toContain('border-[var(--v2-border)]')
      expect(html).not.toContain('var(--v2-control-border)')
      expect(html).toContain('>Send<')
      expect(html).toContain('Direct wallet')
      expect(html).toContain('Gateway fast')
      expect(html).toContain('Amount to send')
      expect(html).toContain('Recipient address')
      expect(html).toContain('meridian-amount-panel')
      expect(html).toContain('meridian-pct-chip')
      expect(html).toContain('--pct-delay:0ms')
      expect(html).toContain('--pct-delay:165ms')
      expect(html.indexOf('>25%</button>')).toBeGreaterThan(-1)
      expect(html.indexOf('>25%</button>')).toBeLessThan(html.indexOf('inputMode="decimal"'))
      expect(html.indexOf('>0.00 USDC</button>')).toBeGreaterThan(html.indexOf('inputMode="decimal"'))
      expect(html).not.toContain('bg-[#121626]')
      expect(html).not.toContain('#9896ff')
      expect(html).not.toContain('#7c3aed')
      expect(html).not.toContain('transition-all')
      expect(html).not.toContain('text-indigo-400')
      expect(html).not.toContain('text-slate-')
    }
  })

  it('defaults to the light Meridian surface when surface is omitted', () => {
    const html = renderSend('testnet')
    expect(html).toContain('>Send<')
    expect(html).toContain('Direct wallet')
    expect(html).toContain('meridian-glass')
    expect(html).not.toContain('bg-[#121626]')
    expect(html.indexOf('>25%</button>')).toBeGreaterThan(-1)
    expect(html.indexOf('>25%</button>')).toBeLessThan(html.indexOf('inputMode="decimal"'))
    expect(html.indexOf('>0.00 USDC</button>')).toBeGreaterThan(html.indexOf('inputMode="decimal"'))
  })

  it('renders light SendSuccessReceipt tokens without legacy dark classes', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'mainnet' },
        React.createElement(SendSuccessReceipt, {
          surface: 'light',
          amount: '42.5',
          tokenSymbol: 'USDC',
          recipient: OTHER_WALLET,
          connectedAddress: TEST_WALLET,
          network: 'Arc',
          txHash: TX_HASH,
          gasFee: '0.0005 USDC',
          isInline: true,
          onSendAgain: vi.fn(),
        }),
      ),
    )
    expect(html).toContain('var(--v2-mainnet-soft)')
    expect(html).toContain('var(--v2-ink)')
    expect(html).toContain('meridian-cta-btn')
    expect(html).toContain('border-[var(--v2-border)]')
    expect(html).toContain('0x222222...222222')
    expect(html).toContain(`https://explorer.arc.io/tx/${TX_HASH}`)
    expect(html).not.toContain('border-slate-800')
    expect(html).not.toContain('text-slate-400')
    expect(html).not.toContain('text-emerald-400')
    expect(html).not.toContain('transition-all')
  })

  it('renders light SpeedFeeSelector and FeeBreakdownCard without dark colors', () => {
    const speedHtml = renderToStaticMarkup(
      React.createElement(SpeedFeeSelector, {
        surface: 'light',
        selectedTier: 'standard',
        onSelectTier: vi.fn(),
        context: 'send',
        feeMode: 'evm',
        sourceNetwork: { key: 'Arc', name: 'Arc' },
        evmGasLimit: 21_000n,
        mainnetFeePreview: {
          standard: { maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 0n },
          fast: { maxFeePerGas: 25_000_000_000n, maxPriorityFeePerGas: 2_000_000_000n },
          turbo: { maxFeePerGas: 50_000_000_000n, maxPriorityFeePerGas: 5_000_000_000n },
        },
      }),
    )
    expect(speedHtml).toContain('var(--v2-accent-soft)')
    expect(speedHtml).toContain('var(--v2-border)')
    expect(speedHtml).toContain('Speed &amp; priority')
    expect(speedHtml).toContain('~0.00042 USDC')
    expect(speedHtml).toContain('~0.000525 USDC')
    expect(speedHtml).toContain('~0.00105 USDC')
    expect(speedHtml).not.toContain('Gwei cap')
    expect(speedHtml).not.toContain('Network gas &amp; priority')
    expect(speedHtml).not.toContain('Wallet sets the final fee')
    expect(speedHtml).not.toContain('text-indigo-400')
    expect(speedHtml).not.toContain('bg-white/[0.09]')

    const breakdownHtml = renderToStaticMarkup(
      React.createElement(FeeBreakdownCard, {
        surface: 'light',
        summaryTitle: 'Transfer Breakdown',
        items: [{ label: 'Network Fee', value: '0.0005 USDC', tooltip: 'Estimated fee' }],
      }),
    )
    expect(breakdownHtml).toContain('var(--v2-surface-subtle)')
    expect(breakdownHtml).toContain('var(--v2-border)')
    expect(breakdownHtml).toContain('aria-expanded="false"')
    expect(breakdownHtml).not.toContain('rgba(14, 16, 28, 0.72)')

    const openBreakdownHtml = renderToStaticMarkup(
      React.createElement(FeeBreakdownCard, {
        surface: 'light',
        defaultOpen: true,
        summaryTitle: 'Transfer Breakdown',
        items: [{ label: 'Network Fee', value: '0.0005 USDC', tooltip: 'Estimated fee' }],
      }),
    )
    expect(openBreakdownHtml).toContain('border-t')
    expect(openBreakdownHtml).not.toContain('divide-y divide-[var(--v2-border)]')
    expect(openBreakdownHtml).toContain('py-2 text-xs font-medium text-[var(--v2-ink-muted)]')
    expect(openBreakdownHtml).toContain('text-right text-xs font-medium text-[var(--v2-ink)] v2-tabular')
    expect(openBreakdownHtml).toContain('font-family:var(--v2-font-sans)')
    expect(openBreakdownHtml).not.toContain('font-mono')
    expect(openBreakdownHtml).not.toContain('role="tooltip"')
  })
})

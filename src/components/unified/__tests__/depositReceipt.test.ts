// src/components/unified/__tests__/depositReceipt.test.ts
// Verifies that a confirmed Gateway deposit (as wired in UnifiedBalance) renders through the
// shared UnifiedSuccessReceipt template with the Gateway wording, amount and explorer link.

import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { UnifiedSuccessReceipt } from '../../fintech/UnifiedSuccessReceipt'
import { getChainIconId } from '../../../config/chainMeta'
import { getExplorerTxUrl } from '../../../config/sendConfig'

// The sound service touches localStorage at import time; the receipt visual does not depend on it.
vi.mock('../../../services/soundService', () => ({ playSound: vi.fn() }))

const TX_HASH = `0x${'a'.repeat(64)}`

describe('Gateway deposit success receipt', () => {
  it('renders Gateway-specific deposit copy instead of the vault deposit defaults', () => {
    const markup = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type: 'deposit',
        subtitle: 'USDC deposited into your Gateway unified balance via Circle Gateway',
        method: 'Circle Gateway Deposit',
        amount: '125.5',
        tokenSymbol: 'USDC',
        network: 'Arc_Testnet',
        networkIconId: getChainIconId('Arc_Testnet'),
        txHash: TX_HASH,
        explorerUrl: getExplorerTxUrl('Arc_Testnet', TX_HASH),
        isInline: true,
        onActionAgain: () => {},
      })
    )

    expect(markup).toContain('Deposit Finalized!')
    expect(markup).toContain('USDC deposited into your Gateway unified balance via Circle Gateway')
    expect(markup).toContain('Deposited Amount')
    expect(markup).toContain('125.5')
    expect(markup).not.toContain('Yield Vault')
    expect(markup).toContain('arcscan')
    expect(markup).toContain('Deposit again')
  })

  it('prints the REAL receipt fee (and the approval fee) when they were resolved', () => {
    const markup = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type: 'deposit',
        subtitle: 'USDC deposited into your Gateway unified balance via Circle Gateway',
        method: 'Circle Gateway Deposit',
        amount: '125.5',
        tokenSymbol: 'USDC',
        network: 'Arc_Testnet',
        networkIconId: getChainIconId('Arc_Testnet'),
        txHash: TX_HASH,
        explorerUrl: getExplorerTxUrl('Arc_Testnet', TX_HASH),
        networkFee: '0.000792866025 USDC',
        approvalFee: '0.00031 USDC',
        isInline: true,
        onActionAgain: () => {},
      })
    )

    expect(markup).toContain('Network Fee:')
    // UnifiedSuccessReceipt caps the displayed Network Fee to 6 decimals (UX precision rule),
    // so the raw 0.000792866025 resolves to 0.000793 in the markup.
    expect(markup).toContain('0.000793 USDC')
    expect(markup).toContain('Approval Fee:')
    expect(markup).toContain('0.00031 USDC')
    expect(markup).not.toContain('Sponsored')
  })

  it('renders very small fees (< 0.000001) as <0.000001 instead of rounding to zero', () => {
    const markup = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type: 'deposit',
        subtitle: 'USDC deposited into your Gateway unified balance via Circle Gateway',
        method: 'Circle Gateway Deposit',
        amount: '125.5',
        tokenSymbol: 'USDC',
        network: 'Base_Sepolia',
        networkIconId: getChainIconId('Base_Sepolia'),
        txHash: TX_HASH,
        explorerUrl: getExplorerTxUrl('Base_Sepolia', TX_HASH),
        networkFee: '0.000000312 ETH',
        approvalFee: '0.00000014 ETH',
        isInline: true,
        onActionAgain: () => {},
      })
    )

    expect(markup).toContain('Deposit Finalized!')
    expect(markup).toContain('Network Fee:')
    expect(markup).toMatch(/Network Fee:[\s\S]*?&lt;0\.000001 ETH[\s\S]*?Approval Fee:/)
    expect(markup).not.toContain('0 ETH')
    expect(markup).toMatch(/Approval Fee:[\s\S]*?&lt;0\.000001 ETH/)
  })

  it('reports a sponsored deposit instead of a fake zero fee when nothing was charged', () => {
    const markup = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type: 'deposit',
        amount: '125.5',
        tokenSymbol: 'USDC',
        network: 'Arc_Testnet',
        txHash: TX_HASH,
        feeSponsored: true,
        isInline: true,
        onActionAgain: () => {},
      })
    )

    expect(markup).toContain('Network Fee:')
    expect(markup).toContain('Sponsored')
  })

  it('omits the fee row entirely when the receipt could not be read', () => {
    const markup = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type: 'deposit',
        amount: '125.5',
        tokenSymbol: 'USDC',
        network: 'Arc_Testnet',
        txHash: TX_HASH,
        isInline: true,
        onActionAgain: () => {},
      })
    )

    expect(markup).not.toContain('Network Fee:')
    expect(markup).not.toContain('Approval Fee:')
  })

  it('renders light USDC Liquid Meridian surface tokens when surface="light"', () => {
    const markup = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        surface: 'light',
        type: 'deposit',
        subtitle: 'USDC deposited into your Gateway unified balance via Circle Gateway',
        amount: '125.5',
        tokenSymbol: 'USDC',
        network: 'Arc_Testnet',
        txHash: TX_HASH,
        networkFee: '0.0005 USDC',
        isInline: true,
        onActionAgain: () => {},
      })
    )

    expect(markup).toContain('var(--v2-mainnet-soft)')
    expect(markup).toContain('var(--v2-ink)')
    expect(markup).toContain('meridian-cta-btn')
    expect(markup).toContain('border-t border-[var(--v2-border)]')
    expect(markup).toContain('divide-y divide-[var(--v2-border)]')
    expect(markup).not.toContain('alt="USDC"')
    expect(markup).not.toContain('bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] rounded-2xl')
    expect(markup).not.toContain('bg-slate-900')
    expect(markup).not.toContain('transition-all')
  })
})

// src/components/__tests__/bridgeReceiptFeeRows.test.ts
// The bridge receipt stacks fee rows like every other receipt: Platform Fee,
// the source-chain Network Fee, and — once the destination mint is verified —
// the Destination Network Fee: the REAL gas that chain charged for the mint, in its
// native currency (ETH on Base, USDC on Arc), resolved from the mint receipt
// exactly like the source row. Circle's old combined "Bridge Fee" row was
// removed per product decision, so no row may ever say "Bridge Fee". Both
// Network Fee and Destination Network Fee must be REAL on-chain values (resolved by
// BridgeModal), never estimates.
//
// Gateway Fast shows neither a Platform Fee nor a Gateway Fee row: Arcis charges
// nothing on that route and Circle bills its own cost from the user's unified
// Gateway balance, so no fee is deducted from the bridged amount. The source row
// still reads 0.00 (with the gasless reason in its tooltip) because an EIP-712 burn intent never submits a
// source-chain transaction — that row must not vanish, and it must never quote
// the CCTP gas estimate the Direct route charges.

import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  BridgeSuccessReceipt,
  type BridgeSuccessReceiptProps,
} from '../fintech/BridgeSuccessReceipt'
import { UnifiedSuccessReceipt } from '../fintech/UnifiedSuccessReceipt'

// The sound service touches localStorage at import time; the receipt visual does not depend on it.
vi.mock('../../services/soundService', () => ({ playSound: vi.fn() }))

const baseProps: Omit<BridgeSuccessReceiptProps, 'platformFee' | 'networkFee'> = {
  amount: '25',
  sourceChain: 'Arc_Testnet',
  destChain: 'Base_Sepolia',
  sourceChainName: 'Arc Testnet',
  destChainName: 'Base Sepolia',
  sourceIconId: 'arc',
  destIconId: 'base',
  recipient: `0x${'1'.repeat(40)}`,
  mode: 'direct',
  onBridgeAgain: () => {},
  isInline: true,
}

function renderFees(props: Partial<BridgeSuccessReceiptProps>): string {
  return renderToStaticMarkup(
    React.createElement(BridgeSuccessReceipt, {
      ...baseProps,
      ...props,
    } as BridgeSuccessReceiptProps)
  )
}

describe('bridge receipt fee rows', () => {
  it('stacks Platform Fee and Source Network Fee as the only fee rows', () => {
    const markup = renderFees({
      platformFee: '0.50 USDC',
      networkFee: '0.0000198 USDC',
    })

    expect(markup).toContain('Platform Fee:')
    expect(markup).toContain('0.50 USDC')
    // Bridge receipts name the source row after the chain it belongs to (compact-formatted).
    expect(markup).toContain('Source Network Fee:')
    expect(markup).toContain('0.00002 USDC')
    // The protocol-fee row is gone from the bridge receipt.
    expect(markup).not.toContain('Bridge Fee:')
    expect(markup).not.toContain('Protocol Fee:')
  })

  it('orders the rows Platform Fee → Source Network Fee', () => {
    const markup = renderFees({ platformFee: '0.50 USDC', networkFee: '0.0000198 USDC' })

    const platformPos = markup.indexOf('Platform Fee:')
    const networkPos = markup.indexOf('Source Network Fee:')

    expect(platformPos).toBeGreaterThan(-1)
    expect(networkPos).toBeGreaterThan(platformPos)
  })

  it('omits the Source Network Fee row when the real gas could not be verified', () => {
    const markup = renderFees({ platformFee: '0.50 USDC' })

    expect(markup).not.toContain('Source Network Fee:')
    expect(markup).toContain('Platform Fee:')
  })

  it('shows the verified destination-chain fee in the destination native currency', () => {
    const markup = renderFees({
      platformFee: '0.50 USDC',
      networkFee: '0.00001502 ETH',
      // Arc -> Base: the destination mint's real gas is ETH on Base, not USDC.
      destinationFee: '0.0000011 ETH',
    })

    expect(markup).toContain('0.000015 ETH')
    expect(markup).toContain('Destination Network Fee:')
    expect(markup).toContain('0.000001 ETH')
  })

  it('omits the Destination Network Fee row until the destination mint is verified', () => {
    const markup = renderFees({ platformFee: '0.50 USDC', networkFee: '0.0000198 USDC' })

    expect(markup).not.toContain('Destination Network Fee:')
  })

  it('orders the rows Platform Fee → Source Network Fee → Destination Network Fee', () => {
    const markup = renderFees({
      platformFee: '0.50 USDC',
      networkFee: '0.0000198 USDC',
      destinationFee: '0.0000011 ETH',
    })

    const platformPos = markup.indexOf('Platform Fee:')
    const networkPos = markup.indexOf('Source Network Fee:')
    const destPos = markup.indexOf('Destination Network Fee:')

    expect(networkPos).toBeGreaterThan(platformPos)
    expect(destPos).toBeGreaterThan(networkPos)
  })

  it('discloses a free platform fee honestly when none is charged', () => {
    const markup = renderFees({ platformFee: '0.00 USDC (Free)' })

    expect(markup).toContain('Platform Fee:')
    expect(markup).toContain('0.00 USDC (Free)')
  })
})

// Gateway Fast never submits a user source-chain transaction (source gas is
// always 0.00), so it omits Source Network Fee and Platform Fee and instead
// discloses the real Gateway Fee paid from the user's unified Gateway balance
// (followed by Destination Network Fee on EVM where the user submits gatewayMint).
describe('gateway fast transfer receipt rows', () => {
  it('suppresses Platform Fee and always-zero Source Network Fee, showing Gateway Fee instead', () => {
    const markup = renderFees({
      mode: 'gateway',
      // Handed a platform fee or gasless source flag anyway: Gateway suppresses both.
      platformFee: '0.50 USDC',
      sourceFeeGasless: true,
      gatewayFee: '≤ 0.012 USDC',
      destinationFee: '0.00379878 USDC',
    })

    expect(markup).not.toContain('Platform Fee:')
    expect(markup).not.toContain('Source Network Fee:')
    expect(markup).not.toContain('0.50 USDC')
    expect(markup).not.toContain('(Free)')
    expect(markup).toContain('Gateway Fee:')
    expect(markup).toContain('≤ 0.012 USDC')
    expect(markup).toContain('Destination Network Fee:')
    expect(markup).toContain('0.003799 USDC')
  })

  it('orders EVM gateway rows Gateway Fee → Destination Network Fee and splits Source Burn / Destination Mint Tx', () => {
    const markup = renderFees({
      mode: 'gateway',
      sourceChain: 'Arbitrum',
      sourceChainName: 'Arbitrum One',
      destChain: 'Arc',
      destChainName: 'Arc',
      gatewayFee: '0.010004 USDC',
      destinationFee: '0.00379878 USDC',
      txHash: `0x${'ab'.repeat(32)}`,
    })

    const gatewayPos = markup.indexOf('Gateway Fee:')
    const destPos = markup.indexOf('Destination Network Fee:')

    expect(gatewayPos).toBeGreaterThan(-1)
    expect(destPos).toBeGreaterThan(gatewayPos)
    expect(markup).not.toContain('Source Network Fee:')
    expect(markup).toContain('0.010004 USDC')
    expect(markup).toContain('Source Burn:')
    expect(markup).toContain('Off-chain (Circle Gateway)')
    expect(markup).toContain('Destination Mint Tx:')
  })

  it('shows only Gateway Fee on forwarded UCW gateway transfers (no user destination gas)', () => {
    const markup = renderFees({
      mode: 'gateway',
      sourceChain: 'Arc_Testnet',
      destChain: 'Base_Sepolia',
      gatewayFee: '≤ 0.059468 USDC',
      txHash: `0x${'ab'.repeat(32)}`,
    })

    expect(markup).toContain('Gateway Fee:')
    expect(markup).toContain('≤ 0.059468 USDC')
    expect(markup).not.toContain('Source Network Fee:')
    expect(markup).not.toContain('Destination Network Fee:')
  })

  it('never labels a Direct bridge as gasless', () => {
    const markup = renderFees({ platformFee: '0.50 USDC', networkFee: '0.0000198 USDC' })

    expect(markup).not.toContain('gasless')
  })
})

describe('protocol fee row suppression is bridge-specific', () => {
  const render = (type: 'bridge' | 'swap', fee: string) =>
    renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type,
        fee,
        amountIn: '1',
        amountOut: '1',
        onActionAgain: () => {},
        isInline: true,
      } as any)
    )

  it('never renders a protocol fee row for bridge receipts', () => {
    const markup = render('bridge', '0.554663 USDC')

    expect(markup).not.toContain('Bridge Fee:')
    expect(markup).not.toContain('Protocol Fee:')
    expect(markup).not.toContain('0.554663')
  })

  it('keeps the Protocol Fee row for every other receipt type', () => {
    const markup = render('swap', '0.554663 USDC')

    expect(markup).toContain('Protocol Fee:')
    expect(markup).toContain('0.554663 USDC')
  })
})

import React from 'react'
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { UnifiedSuccessReceipt } from '../fintech/UnifiedSuccessReceipt'

describe('Swap Receipt Network Fee Precision (Max 6 Decimals)', () => {
  it('clamps a long-decimal network fee to at most 6 decimal places', () => {
    const markup = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type: 'swap',
        amountIn: '100',
        amountOut: '99.88',
        tokenIn: 'USDC',
        tokenOut: 'EURC',
        networkFee: '0.0004812345678 USDC',
        onActionAgain: () => {},
      })
    )

    expect(markup).toContain('Network Fee:')
    expect(markup).toContain('0.000481 USDC')
    expect(markup).not.toContain('0.0004812345678')
  })

  it('keeps standard 5-decimal network fee intact', () => {
    const markup = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type: 'swap',
        amountIn: '100',
        amountOut: '99.88',
        tokenIn: 'USDC',
        tokenOut: 'EURC',
        networkFee: '0.00053 USDC',
        onActionAgain: () => {},
      })
    )

    expect(markup).toContain('Network Fee:')
    expect(markup).toContain('0.00053 USDC')
  })

  it('keeps short decimal network fee intact', () => {
    const markup = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type: 'swap',
        amountIn: '100',
        amountOut: '99.88',
        tokenIn: 'USDC',
        tokenOut: 'EURC',
        networkFee: '0.00 USDC',
        onActionAgain: () => {},
      })
    )

    expect(markup).toContain('Network Fee:')
    expect(markup).toContain('0.00 USDC')
  })

  it('renders sub-precision network fee (< 0.000001) as <0.000001', () => {
    const markup = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type: 'swap',
        amountIn: '100',
        amountOut: '99.88',
        tokenIn: 'USDC',
        tokenOut: 'EURC',
        networkFee: '0.000000412 USDC',
        onActionAgain: () => {},
      })
    )

    expect(markup).toContain('Network Fee:')
    expect(markup).toContain('&lt;0.000001 USDC')
  })

  it('preserves exact on-chain network fee and approval fee on mainnet swaps without 5-decimal rounding or <0.00001 masking', () => {
    const srcHash = `0x${'11'.repeat(32)}`
    const dstHash = `0x${'22'.repeat(32)}`
    const markup = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type: 'swap',
        networkMode: 'mainnet',
        sourceChain: 'Ethereum',
        destChain: 'Arbitrum',
        isCrossChain: true,
        txHash: srcHash,
        destTxHash: dstHash,
        sourceExplorerUrl: `https://etherscan.io/tx/${srcHash}`,
        destExplorerUrl: `https://arbiscan.io/tx/${dstHash}`,
        amountIn: '0.05',
        amountOut: '0.04992',
        tokenIn: 'ETH',
        tokenOut: 'ETH',
        networkFee: '0.000007422 ETH',
        approvalFee: '0.00000315 ETH',
        onActionAgain: () => {},
      })
    )

    expect(markup).toContain('Network Fee:')
    expect(markup).toContain('0.000007422 ETH')
    expect(markup).not.toContain('&lt;0.00001')
    expect(markup).toContain('Approval Fee:')
    expect(markup).toContain('0.00000315 ETH')
    expect(markup).toContain(`https://etherscan.io/tx/${srcHash}`)
    expect(markup).toContain(`https://arbiscan.io/tx/${dstHash}`)
  })
})

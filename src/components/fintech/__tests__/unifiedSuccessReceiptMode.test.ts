import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NetworkModeProvider } from '../../../context/NetworkModeContext'
import { UnifiedSuccessReceipt } from '../UnifiedSuccessReceipt'

const TX_HASH = `0x${'ab'.repeat(32)}`

describe('UnifiedSuccessReceipt networkMode explorer & fallback resolution', () => {
  it('resolves default Arc chain and explorer URL to Mainnet when networkMode is mainnet', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'mainnet' },
        React.createElement(UnifiedSuccessReceipt, {
          type: 'deposit',
          amount: '100',
          tokenSymbol: 'USDC',
          txHash: TX_HASH,
          isInline: true,
        })
      )
    )

    expect(html).toContain(`https://explorer.arc.io/tx/${TX_HASH}`)
    expect(html).not.toContain('testnet.arcscan.app')
    expect(html).not.toContain('Arc Testnet')
  })

  it('resolves fuzzy chain names (e.g. Base) to Mainnet explorers in mainnet mode', () => {
    const html = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type: 'send',
        networkMode: 'mainnet',
        network: 'Base',
        amount: '25',
        tokenSymbol: 'USDC',
        txHash: TX_HASH,
        isInline: true,
      })
    )

    expect(html).toContain(`https://basescan.org/tx/${TX_HASH}`)
    expect(html).not.toContain('sepolia.basescan.org')
  })

  it('keeps Testnet ArcScan fallback when networkMode is testnet', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'testnet' },
        React.createElement(UnifiedSuccessReceipt, {
          type: 'deposit',
          amount: '10',
          tokenSymbol: 'USDC',
          txHash: TX_HASH,
          isInline: true,
        })
      )
    )

    expect(html).toContain(`https://testnet.arcscan.app/tx/${TX_HASH}`)
  })

  it('renders the route provider icon alongside the label on swap receipts', () => {
    const html = renderToStaticMarkup(
      React.createElement(UnifiedSuccessReceipt, {
        type: 'swap',
        networkMode: 'mainnet',
        amountIn: '10',
        amountOut: '9.98',
        tokenIn: 'USDC',
        tokenOut: 'EURC',
        swapProvider: 'Uniswap',
        txHash: TX_HASH,
        isInline: true,
      })
    )

    expect(html).toContain('Route Provider:')
    expect(html).toContain('Uniswap')
    expect(html).toContain('<img')
  })
})

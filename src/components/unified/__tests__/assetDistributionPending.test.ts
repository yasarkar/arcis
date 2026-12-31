// src/components/unified/__tests__/assetDistributionPending.test.ts
// The asset breakdown must label pending (not yet indexed) deposits on the chain that
// received them, and amounts must render with grouped thousands.

import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import AssetDistributionList from '../AssetDistributionList'
import { getGatewaySupportedNetworks } from '../../../config/gatewayConfig'

describe('AssetDistributionList pending transparency', () => {
  it('shows the pending badge only on the chain that received the deposit', () => {
    const markup = renderToStaticMarkup(
      React.createElement(AssetDistributionList, {
        balances: [
          { domain: 0, chainKey: 'Base_Sepolia', name: 'Base Sepolia', balance: '125.00', status: 'success' as const },
          { domain: 1, chainKey: 'Arc_Testnet', name: 'Arc Testnet', balance: '0.00', status: 'success' as const },
        ],
        total: 125,
        loading: false,
        hasError: false,
        walletAddress: '0x0000000000000000000000000000000000000001',
        pendingByChain: { Base_Sepolia: 25 },
        onDeposit: () => {},
      })
    )

    expect(markup).toContain('25.00 USDC pending')
    expect(markup).toContain('125.00')
    expect(markup.match(/USDC pending/g)).toHaveLength(1)
  })

  it('renders grouped thousands for large balances', () => {
    const markup = renderToStaticMarkup(
      React.createElement(AssetDistributionList, {
        balances: [
          { domain: 0, chainKey: 'Base_Sepolia', name: 'Base Sepolia', balance: '1234.50', status: 'success' as const },
        ],
        total: 1234.5,
        loading: false,
        hasError: false,
        walletAddress: '0x0000000000000000000000000000000000000001',
        onDeposit: () => {},
      })
    )

    expect(markup).toContain('1,234.50')
  })

  it('applies icon-matched gradient bars with live class only on funded rows and matches testnet/mainnet palettes', () => {
    const markup = renderToStaticMarkup(
      React.createElement(AssetDistributionList, {
        balances: [
          { domain: 16, chainKey: 'Sei_Testnet', name: 'Sei Testnet', balance: '50.00', status: 'success' as const },
          { domain: 26, chainKey: 'Arc_Testnet', name: 'Arc Testnet', balance: '0.00', status: 'success' as const },
        ],
        total: 50,
        loading: false,
        hasError: false,
        walletAddress: '0x0000000000000000000000000000000000000001',
        networkMode: 'testnet',
        onDeposit: () => {},
      })
    )

    expect(markup.match(/ub-progress-fill-live/g)).toHaveLength(1)
    expect(markup.match(/ub-progress-track/g)).toHaveLength(1)
    expect(markup).toContain('background-image:linear-gradient(90deg, #90305C 0%, #C0354D 52%, #DF3C41 100%)')
    expect(markup).toContain('--ub-bar-color:#DF3C41')
    expect(markup).toContain('--ub-bar-delay:')
    expect(markup).not.toContain('text-[15px]')
    expect(markup).toContain('Funded chains')
    expect(markup).toContain('Pending indexing')
    expect(markup).toContain('All settled')
    expect(markup).not.toContain('Deposit USDC on ')
    expect(markup).not.toMatch(/Top chain[\s\S]{0,400}100\.0%/)
    expect(markup).not.toContain('chains funded')

    const testnetByDomain = new Map(getGatewaySupportedNetworks('testnet').map((n) => [n.cctpDomain, n.ui]))
    const mainnetByDomain = new Map(getGatewaySupportedNetworks('mainnet').map((n) => [n.cctpDomain, n.ui]))
    expect(testnetByDomain.size).toBe(13)
    expect(mainnetByDomain.size).toBe(13)
    for (const [domain, tUi] of testnetByDomain.entries()) {
      const mUi = mainnetByDomain.get(domain)
      expect(mUi?.color, `domain ${domain} color`).toBe(tUi.color)
      expect(mUi?.gradient, `domain ${domain} gradient`).toBe(tUi.gradient)
    }
  })
})

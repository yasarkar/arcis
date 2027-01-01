import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('wagmi', () => ({
  useAccount: () => ({ isConnected: false, address: undefined, chainId: undefined }),
}))

import PoolsTab from '../PoolsTab'
import { buildEarnBroadcastDetails } from '../mainnet/EarnActionModal'
import { BroadcastCard } from '../../BroadcastNotification'
import { formatBroadcastErrorMessage, normalizeAppError } from '../../../utils/errorNormalizer'
import { NetworkModeProvider } from '../../../context/NetworkModeContext'
import { fetchEarnVaults, normalizeEarnVaults } from '../../../services/earnService'
import { fetchBorrowMarkets } from '../../../services/borrowService'
import { earnPositionsQueryKey, earnVaultsQueryKey } from '../../../hooks/useEarnVaults'
import { CatalogSourcesNotice } from '../mainnet/CatalogNotice'

describe('Mainnet DeFi Step 1: Circle App Kit Earn & PoolsTab Dual-Mode', () => {
  it('normalizes Morpho and Veda Arc Mainnet vaults and filters out zero-TVL test stubs', () => {
    const normalized = normalizeEarnVaults([
      {
        vaultAddress: '0x8e357432cc12ff425c36432f312968aeb16112af',
        chain: 'Arc',
        name: 'Galaxy USDC',
        protocol: 'MORPHO',
        asset: 'USDC',
        currentApy: 0.042,
        totalDeposits: '105160640.21',
        circleGuarded: true,
        manager: { name: 'Galaxy Curation' },
        apyProfile: { current: 0.042, d7: 0.041, d30: 0.039 },
        fee: { performance: 0.1, management: 0 },
        riskSignals: { circleSentinel: true, warnings: [] },
        collateral: [{ asset: 'cirBTC', assetAddress: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0', lltv: 0.86, supplyUsd: 50000000, allocationPct: 0.48 }],
        liquidityProfile: { totalDeposits: '105160640.21', available: '105160640.21', status: 'active' },
      },
      {
        vaultAddress: '0x090bb43bd8dc8e6e4dc2b5570857614ec1fa3add',
        chain: 'Arc',
        name: 'Test Arc USDC',
        protocol: 'VEDA',
        asset: 'USDC',
        currentApy: 0,
        totalDeposits: '0',
      },
      {
        vaultAddress: '0x99b24641fcde7a1914e801c64306c0a7e9e68117',
        chain: 'Arc',
        name: 'Arc Earn',
        protocol: 'VEDA',
        asset: 'USDC',
        currentApy: 0.051,
        totalDeposits: '12500000',
        liquidityProfile: { totalDeposits: '12500000', available: '5000000', status: 'active' },
      },
    ])

    expect(normalized).toHaveLength(2)
    expect(normalized[0].name).toBe('Galaxy USDC')
    expect(normalized[0].curatorName).toBe('Galaxy Curation')
    expect(normalized[0].circleGuarded).toBe(true)
    expect(normalized[0].collateral[0].asset).toBe('cirBTC')
    expect(normalized[1].name).toBe('Arc Earn')
    expect(normalized[1].protocol).toBe('VEDA')
  })

  it('renders MainnetPoolsHub with Earn | Borrow sub-tabs and live vaults in Mainnet mode', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    queryClient.setQueryData(
      earnVaultsQueryKey('Arc'),
      normalizeEarnVaults([
        {
          vaultAddress: '0x8e357432cc12ff425c36432f312968aeb16112af',
          chain: 'Arc',
          name: 'Galaxy USDC',
          protocol: 'MORPHO',
          asset: 'USDC',
          currentApy: 0.045,
          totalDeposits: '105160640.21',
          circleGuarded: true,
          manager: { name: 'Galaxy Curation' },
          liquidityProfile: { available: '105160640.21', status: 'active' },
        },
        {
          vaultAddress: '0x99b24641fcde7a1914e801c64306c0a7e9e68117',
          chain: 'Arc',
          name: 'Arc Earn',
          protocol: 'VEDA',
          asset: 'USDC',
          currentApy: 0.052,
          totalDeposits: '12500000',
          liquidityProfile: { available: '5000000', status: 'active' },
        },
      ])
    )

    const html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          NetworkModeProvider,
          { initialMode: 'mainnet' },
          React.createElement(PoolsTab, {
            walletAddress: '0xAbCd000000000000000000000000000000001234',
            walletConnected: true,
            authSource: 'evm',
          })
        )
      )
    )

    expect(html).toContain('aria-label="Mainnet DeFi sections"')
    expect(html).toContain('Earn Vaults')
    const controls = [...html.matchAll(/aria-controls="([^"]+)"/g)]
    expect(controls.length).toBeGreaterThanOrEqual(2)
    for (const [, id] of controls.slice(0, 2)) expect(html).toContain('id="' + id + '"')
    expect(html).toContain('role="tabpanel"')
    expect(html).toContain('aria-selected="false" tabindex="-1"')
    expect(html).toContain('Auto · 60s')
    expect(html).toContain('Sync Vaults')
    expect(html).toContain('Galaxy USDC')
    expect(html).toContain('Galaxy Curation')
    expect(html).toContain('Arc Earn')
    expect(html).not.toContain('Share Lock')
  })

  it('scopes Earn React Query keys strictly under mainnet', () => {
    expect(earnVaultsQueryKey('Arc')).toEqual(['earnVaults', 'mainnet', 'Arc'])
    expect(earnPositionsQueryKey('0xAbCd000000000000000000000000000000001234', 'Arc')).toEqual([
      'earnPositions',
      'mainnet',
      'Arc',
      '0xabcd000000000000000000000000000000001234',
    ])
  })

  it('renders Earn vault deposits and withdrawals as pool notifications instead of Circle Gateway', () => {
    const txHash = '0x' + 'a'.repeat(64)
    const vault = { name: 'Galaxy USDC', protocol: 'MORPHO' as const, asset: 'USDC', assetAddress: '0x3600000000000000000000000000000000000000', currentApy: 0.042 }

    const depositHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'earn-deposit',
          type: 'pool',
          title: 'Deposited into Galaxy USDC',
          status: 'success',
          badgeText: 'Confirmed',
          details: buildEarnBroadcastDetails(vault, 'deposit', '100', { txHash }),
        },
        onRemove: vi.fn(),
      })
    )
    expect(depositHtml).toContain('Galaxy USDC (Morpho)')
    expect(depositHtml).toContain('4.20% APY')
    expect(depositHtml).toContain('USDC')
    expect(depositHtml).not.toContain('Circle Gateway')
    expect(depositHtml).toContain(`https://explorer.arc.io/tx/${txHash}`)

    const withdrawHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'earn-withdraw',
          type: 'pool',
          title: 'Withdrawn from Galaxy USDC',
          status: 'pending',
          badgeText: 'Pending',
          details: buildEarnBroadcastDetails(vault, 'withdraw', '50'),
        },
        onRemove: vi.fn(),
      })
    )
    expect(withdrawHtml).toContain('Galaxy USDC (Morpho)')
    expect(withdrawHtml).toContain('50')
    expect(withdrawHtml).toContain('USDC')
    expect(withdrawHtml).not.toContain('af-USDC')

    const failedMsg = formatBroadcastErrorMessage(normalizeAppError({ code: 4001, message: 'User rejected' }))
    const failedHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'earn-canceled',
          type: 'pool',
          title: 'Transaction Canceled',
          status: 'canceled',
          badgeText: 'Canceled',
          message: failedMsg,
          details: buildEarnBroadcastDetails(vault, 'deposit', '100'),
        },
        onRemove: vi.fn(),
      })
    )
    expect(failedHtml).toContain('Transaction canceled by user. Try again whenever you are ready.')
  })

  it('sends refresh=true and cache:no-store only on manual force refresh for Earn and Borrow', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, vaults: [], markets: [] }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      await fetchEarnVaults('Arc', false)
      await fetchEarnVaults('Arc', true)
      await fetchBorrowMarkets('Arc', false)
      await fetchBorrowMarkets('Arc', true)

      const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>
      expect(calls[0][0]).not.toContain('refresh=true')
      expect(calls[0][1].cache).toBeUndefined()
      expect(calls[1][0]).toContain('refresh=true')
      expect(calls[1][1].cache).toBe('no-store')
      expect(calls[2][0]).not.toContain('refresh=true')
      expect(calls[2][1].cache).toBeUndefined()
      expect(calls[3][0]).toContain('refresh=true')
      expect(calls[3][1].cache).toBe('no-store')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows provider outage notice only for real provider loss or cache degradation, not secondary metadata', () => {
    const outageHtml = renderToStaticMarkup(
      React.createElement(CatalogSourcesNotice, {
        noun: 'vaults',
        sources: [
          { name: 'Circle', attemptedAt: 1, fetchedAt: 1, missing: [] },
          { name: 'Aave', attemptedAt: 1, fetchedAt: null, missing: ['Aave'] },
        ],
        onRefresh: vi.fn(),
      })
    )
    expect(outageHtml).toContain('data-testid="catalog-sources-notice"')
    expect(outageHtml).toContain('Aave V4 vaults are temporarily unavailable.')

    const secondaryOnlyHtml = renderToStaticMarkup(
      React.createElement(CatalogSourcesNotice, {
        noun: 'vaults',
        sources: [
          { name: 'Aave', attemptedAt: 1, fetchedAt: 1, missing: ['Aave history'] },
        ],
        onRefresh: vi.fn(),
      })
    )
    expect(secondaryOnlyHtml).toBe('')
  })
})

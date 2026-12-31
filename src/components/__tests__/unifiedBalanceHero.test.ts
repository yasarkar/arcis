// src/components/__tests__/unifiedBalanceHero.test.ts
// The Unified Balance hero must render the loading skeleton on first load, grouped amounts

import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const mocks = vi.hoisted(() => ({
  gateway: {
    balances: [] as Array<{ chainKey: string; name: string; balance: string; domain: number; status: 'success' }>,
    totalBalance: '0.00',
    loading: false,
    hasData: true,
    error: null as string | null,
    refresh: vi.fn(),
    dataUpdatedAt: 0,
    // The hook's pending shape, so each test states the pending amount it exercises.
    pendingDelta: 0,
    pendingByChain: {} as Record<string, number>,
  },
}))

vi.mock('wagmi', () => ({
  useAccount: () => ({ address: undefined }),
}))
vi.mock('../../hooks/useGatewayBalance', () => ({
  useGatewayBalance: () => mocks.gateway,
}))
vi.mock('../../hooks/useWalletTestnetBalances', () => ({
  useWalletTestnetBalances: () => ({
    walletBalances: {},
    loading: false,
    isFetching: false,
    hasData: false,
    refetch: vi.fn(),
    invalidate: vi.fn(),
  }),
}))
vi.mock('../../utils/history', () => ({ addTransaction: vi.fn() }))
vi.mock('../../services/optimisticGatewayTracker', () => ({
  getOptimisticDelta: vi.fn(() => 0),
  recordOptimisticDelta: vi.fn(),
}))
vi.mock('../unified/DepositPanel', () => ({ default: () => null }))
vi.mock('../unified/AssetDistributionList', () => ({ default: () => null }))
vi.mock('../fintech/UnifiedSuccessReceipt', () => ({ UnifiedSuccessReceipt: () => null }))
vi.mock('../../assets/Token-Icon/USDC Token.svg', () => ({ default: 'usdc-token.svg' }))

import UnifiedBalance from '../UnifiedBalance'

const WALLET = '0x0000000000000000000000000000000000000001'

function renderHero() {
  return renderToStaticMarkup(React.createElement(UnifiedBalance, { connectedAddress: WALLET }))
}

describe('Unified Balance hero states', () => {
  it('shows a skeleton (instead of "...") while the first Gateway fetch is in flight', () => {
    mocks.gateway = { ...mocks.gateway, loading: true, hasData: false, dataUpdatedAt: 0 }

    const markup = renderHero()

    expect(markup).toContain('ub-skeleton')
    expect(markup).toContain('Loading unified balance')
    expect(markup).not.toContain('>...<')
  })

  it('renders a grouped total without a freshness label', () => {
    mocks.gateway = {
      ...mocks.gateway,
      loading: false,
      hasData: true,
      totalBalance: '1234.50',
      dataUpdatedAt: Date.now() - 12_500,
    }

    const markup = renderHero()

    expect(markup).toContain('1,234.50')
    expect(markup).not.toContain('ub-freshness')
    expect(markup).not.toContain('Updated')
    expect(markup).not.toContain('Stale')
  })

  it('shows the pending deposit badge even when data is old', () => {
    mocks.gateway = {
      ...mocks.gateway,
      loading: false,
      hasData: true,
      totalBalance: '1234.50',
      dataUpdatedAt: Date.now() - 45_000,
      pendingDelta: 25,
      pendingByChain: { Base_Sepolia: 25 },
    }

    const markup = renderHero()

    expect(markup).not.toContain('ub-freshness')
    expect(markup).not.toContain('Stale')
    expect(markup).toContain('25.00 USDC pending')
  })

  it('falls back to an em dash without a connected wallet', () => {
    mocks.gateway = {
      ...mocks.gateway,
      loading: false,
      hasData: true,
      totalBalance: '10.00',
      dataUpdatedAt: Date.now(),
    }

    const markup = renderToStaticMarkup(React.createElement(UnifiedBalance, {}))

    expect(markup).toContain('—')
    expect(markup).not.toContain('Updated')
  })

  it('uses USDC Liquid Meridian light primitives without legacy dark hero classes or transition-all', () => {
    mocks.gateway = {
      ...mocks.gateway,
      loading: false,
      hasData: true,
      totalBalance: '1234.50',
      dataUpdatedAt: Date.now(),
    }

    const markup = renderHero()

    expect(markup).toContain('meridian-glass')
    expect(markup).toContain('meridian-cta-btn')
    expect(markup).toContain('v2-tabular')
    expect(markup).not.toContain('Unified cross-chain USDC balance')
    expect(markup).not.toContain('Total spendable balance')
    expect(markup).toMatch(/<header class="meridian-glass[^>]*>[\s\S]*Unified Balance[\s\S]*1,234\.50[\s\S]*<\/header>/)
    expect(markup).not.toContain('>USDC<')
    expect(markup).toContain('ub-usdc-coin-body')
    expect(markup).toContain('ub-usdc-coin-rim-facet')
    expect(markup).toContain('aria-label="USDC"')
    expect(markup).not.toContain('ub-hero-card')
    expect(markup).not.toContain('animate-hero-shimmer')
    expect(markup).not.toContain('transition-all')
    expect(markup).not.toMatch(/bg-white\/(80|85|86|88|94)/)
  })
})

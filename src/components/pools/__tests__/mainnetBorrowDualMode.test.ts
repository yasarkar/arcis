import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('wagmi', () => ({
  useAccount: () => ({ isConnected: false, address: undefined, chainId: undefined }),
}))

import MainnetBorrowView from '../mainnet/MainnetBorrowView'
import { buildBorrowBroadcastDetails } from '../mainnet/BorrowActionModal'
import { BroadcastCard } from '../../BroadcastNotification'
import { formatBroadcastErrorMessage, normalizeAppError } from '../../../utils/errorNormalizer'
import {
  classifyHealthFactor,
  normalizeBorrowLoans,
  normalizeBorrowMarkets,
} from '../../../services/borrowService'
import { borrowLoansQueryKey, borrowMarketsQueryKey } from '../../../hooks/useBorrowMarkets'

const TEST_WALLET = '0xAbCd000000000000000000000000000000001234'

describe('Mainnet DeFi Step 2: Circle App Kit Borrow (Arc Mainnet Morpho)', () => {
  it('normalizes Morpho markets, loans, and classifies health factor tiers accurately', () => {
    const markets = normalizeBorrowMarkets([
      {
        marketId: '0xc2db905f00000000000000000000000000000000000000000000000000000001',
        protocol: 'morpho',
        chain: 'Arc',
        collateralAsset: { symbol: 'cirBTC', address: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0', decimals: 8 },
        loanAsset: { symbol: 'USDC', address: '0x3600000000000000000000000000000000000000', decimals: 6 },
        lltv: 0.86,
        borrowApy: 0.0125,
        utilization: 0.3789,
        liquidity: { token: 'USDC', amount: '114172511.12' },
        borrowAssets: { token: 'USDC', amount: '69650000' },
      },
    ])

    expect(markets).toHaveLength(1)
    expect(markets[0].collateralAsset.symbol).toBe('cirBTC')
    expect(markets[0].loanAsset.symbol).toBe('USDC')
    expect(markets[0].lltv).toBe(0.86)
    expect(markets[0].liquidityAmount).toBeCloseTo(114172511.12, 2)

    const loans = normalizeBorrowLoans([
      {
        loanId: 'loan-active-1',
        wallet: TEST_WALLET,
        chain: 'Arc',
        marketId: markets[0].marketId,
        dataStatus: 'READY',
        status: 'active',
        collateral: { token: 'cirBTC', amount: '0.5' },
        borrowed: { token: 'USDC', amount: '15000' },
        ltv: 0.35,
        healthFactor: 2.45,
        healthFactorBand: 'SAFE',
      },
    ])
    expect(loans).toHaveLength(1)
    expect(loans[0].borrowedNumber).toBe(15000)
    expect(loans[0].healthFactor).toBe(2.45)

    expect(classifyHealthFactor(2.45)).toBe('safe')
    expect(classifyHealthFactor(1.3)).toBe('caution')
    expect(classifyHealthFactor(1.08)).toBe('danger')
    expect(classifyHealthFactor(null)).toBe('neutral')
  })

  it('renders MainnetBorrowView with active loans and live Morpho markets', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const markets = normalizeBorrowMarkets([
      {
        marketId: '0xc2db905f00000000000000000000000000000000000000000000000000000001',
        protocol: 'morpho',
        chain: 'Arc',
        collateralAsset: { symbol: 'cirBTC', address: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0', decimals: 8 },
        loanAsset: { symbol: 'USDC', address: '0x3600000000000000000000000000000000000000', decimals: 6 },
        lltv: 0.86,
        borrowApy: 0.0125,
        utilization: 0.3789,
        liquidity: { token: 'USDC', amount: '114172511.12' },
      },
    ])
    const loans = normalizeBorrowLoans([
      {
        loanId: 'loan-active-1',
        wallet: TEST_WALLET,
        chain: 'Arc',
        marketId: markets[0].marketId,
        dataStatus: 'READY',
        status: 'active',
        collateral: { token: 'cirBTC', amount: '0.5' },
        borrowed: { token: 'USDC', amount: '15000' },
        ltv: 0.35,
        healthFactor: 2.45,
      },
    ])

    queryClient.setQueryData(['liveTokenPrices', 'Arc'], [{
      symbol: 'USDC', address: markets[0].loanAsset.address, chainId: 5042,
      price: 1, fresh: true, timestamp: Date.now(), source: 'test oracle',
    }])
    queryClient.setQueryData(borrowMarketsQueryKey('Arc'), markets)
    queryClient.setQueryData(borrowLoansQueryKey(TEST_WALLET, 'Arc'), loans)

    const html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(MainnetBorrowView, {
          walletAddress: TEST_WALLET,
          walletConnected: true,
          authSource: 'evm',
        })
      )
    )

    expect(html).toContain('Borrow Markets')
    expect(html).toContain('data-testid="borrow-positions-table"')
    expect(html).toContain('data-testid="borrow-markets-table"')
    expect(html).toContain('Your Loans')
    expect(html).toContain('2.45')
    expect(html).toContain('cirBTC')
    expect(html).toContain('USDC')
    expect(html).toContain('114.17M')
    expect(html).toContain('86.00%')
  })

  it('scopes Borrow React Query keys strictly under mainnet', () => {
    expect(borrowMarketsQueryKey('Arc')).toEqual(['borrowMarkets', 'mainnet', 'Arc'])
    expect(borrowLoansQueryKey(TEST_WALLET, 'Arc')).toEqual([
      'borrowLoans',
      'mainnet',
      'Arc',
      TEST_WALLET.toLowerCase(),
    ])
  })

  it('renders Morpho borrow notifications with market name and concise error explanation', () => {
    const txHash = '0x' + 'b'.repeat(64)
    const successHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'borrow-success',
          type: 'pool',
          title: 'Borrowing 500 USDC confirmed',
          status: 'success',
          badgeText: 'Confirmed',
          details: buildBorrowBroadcastDetails({
            collateralSymbol: 'cirBTC',
            loanSymbol: 'USDC',
            tokenSymbol: 'USDC',
            amount: '500',
            protocol: 'MORPHO',
            txHash,
          }),
        },
        onRemove: vi.fn(),
      })
    )
    expect(successHtml).toContain('cirBTC / USDC (Morpho)')
    expect(successHtml).toContain('500')
    expect(successHtml).toContain(`https://explorer.arc.io/tx/${txHash}`)

    const failedMsg = formatBroadcastErrorMessage(normalizeAppError(new Error('insufficient balance')))
    const failedHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'borrow-failed',
          type: 'pool',
          title: 'Borrow Failed',
          status: 'failed',
          badgeText: 'Failed',
          message: failedMsg,
          details: buildBorrowBroadcastDetails({
            collateralSymbol: 'cirBTC',
            loanSymbol: 'USDC',
            tokenSymbol: 'USDC',
            amount: '500',
            protocol: 'MORPHO',
          }),
        },
        onRemove: vi.fn(),
      })
    )
    expect(failedHtml).toContain('Amount exceeds available balance. Enter a lower amount or top up your wallet.')
    expect(failedHtml).not.toContain('Liquidity Vault')
  })

  it('uses USD liquidity threshold for Lowest Borrow APY and falls back to tokenPrices & accruedInterestAmount for Morpho loans', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const markets = Object.assign(
      normalizeBorrowMarkets([
        {
          marketId: '0x' + '1'.repeat(64),
          protocol: 'morpho',
          chain: 'Arc',
          collateralAsset: { symbol: 'USDC', address: '0x3600000000000000000000000000000000000000', decimals: 6 },
          loanAsset: { symbol: 'cirBTC', address: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0', decimals: 8, priceUsd: 85_000 },
          lltv: 0.86,
          borrowApy: 0.0111, // 1.11% on 0.5 cirBTC ($42.5K liquidity >= $100)
          utilization: 0.4,
          liquidity: { token: 'cirBTC', amount: '0.5' },
        },
        {
          marketId: '0x' + '2'.repeat(64),
          protocol: 'morpho',
          chain: 'Arc',
          collateralAsset: { symbol: 'cirBTC', address: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0', decimals: 8 },
          loanAsset: { symbol: 'USDC', address: '0x3600000000000000000000000000000000000000', decimals: 6, priceUsd: 1 },
          lltv: 0.86,
          borrowApy: 0.005, // 0.50% on 5 USDC ($5 dust < $100) -> excluded from Lowest Borrow APY
          utilization: 0.2,
          liquidity: { token: 'USDC', amount: '5' },
        },
      ]),
      {
        sources: [
          { name: 'Circle', attemptedAt: 1, fetchedAt: 1, missing: [] },
          { name: 'Aave', attemptedAt: 1, fetchedAt: null, missing: ['Aave'] },
        ],
      }
    )
    const loans = normalizeBorrowLoans([
      {
        loanId: 'loan-fallback-1',
        wallet: TEST_WALLET,
        chain: 'Arc',
        marketId: '0x' + '2'.repeat(64),
        dataStatus: 'READY',
        status: 'active',
        collateral: { token: 'cirBTC', amount: '0.5' },
        borrowed: { token: 'USDC', amount: '500' },
        accruedInterest: { amount: '0' },
        ltv: 0.2,
        healthFactor: 2.5,
      },
    ])

    queryClient.setQueryData(['liveTokenPrices', 'Arc'], [
      { symbol: 'USDC', address: '0x3600000000000000000000000000000000000000', chainId: 5042, price: 1, fresh: true, timestamp: Date.now(), source: 'test' },
      { symbol: 'cirBTC', address: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0', chainId: 5042, price: 85_000, fresh: true, timestamp: Date.now(), source: 'test' },
    ])
    queryClient.setQueryData(borrowMarketsQueryKey('Arc'), markets)
    queryClient.setQueryData(borrowLoansQueryKey(TEST_WALLET, 'Arc'), loans)

    const html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(MainnetBorrowView, {
          walletAddress: TEST_WALLET,
          walletConnected: true,
          authSource: 'evm',
        })
      )
    )

    expect(html).toContain('1.11%')
    expect(html).toContain('Aave V4 markets are temporarily unavailable.')
    expect(html).toContain('$500.00')
    expect(html).toContain('$42.50K')
    expect(html).toContain('$0.00')
  })
})

import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('wagmi', () => ({
  useAccount: () => ({ isConnected: false, address: undefined, chainId: undefined }),
}))

import SwapModal from '../SwapModal'
import { NetworkModeProvider } from '../../context/NetworkModeContext'
import { BroadcastProvider } from '../BroadcastNotification'
import {
  MAINNET_SWAP_CHAIN_KEYS,
  getMainnetSwapTokensForChain,
} from '../../services/mainnetSwapService'
import { GET as swapQuoteGet } from '../../../api/swap-quote'

const TEST_WALLET = '0xAbCd000000000000000000000000000000001234'
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const ZERO_ADDR = '0x0000000000000000000000000000000000000000'

describe('Mainnet DeFi Step 3: Non-Custodial Mainnet Swap', () => {
  it('exposes selectable mainnet tokens (USDC + native gas token) across every supported swap chain', () => {
    expect(MAINNET_SWAP_CHAIN_KEYS).toContain('Base')
    expect(MAINNET_SWAP_CHAIN_KEYS).toContain('Ethereum')
    expect(MAINNET_SWAP_CHAIN_KEYS).toContain('Arbitrum')
    expect(MAINNET_SWAP_CHAIN_KEYS).toContain('Polygon')
    expect(MAINNET_SWAP_CHAIN_KEYS).toContain('Avalanche')

    for (const chainKey of MAINNET_SWAP_CHAIN_KEYS) {
      const tokens = getMainnetSwapTokensForChain(chainKey)
      expect(tokens.length, `${chainKey} should have at least 2 swap tokens`).toBeGreaterThanOrEqual(2)
      expect(tokens.some((t) => t.symbol === 'USDC'), `${chainKey} should include USDC`).toBe(true)
      expect(tokens.some((t) => t.isNative), `${chainKey} should include native gas token`).toBe(true)
    }

    const baseTokens = getMainnetSwapTokensForChain('Base')
    expect(baseTokens.find((t) => t.symbol === 'USDC')?.address.toLowerCase()).toBe(BASE_USDC.toLowerCase())
    expect(baseTokens.find((t) => t.symbol === 'ETH')?.isNative).toBe(true)
  })

  it('rejects testnet chainIds and invalid inputs on GET /api/swap-quote', async () => {
    // Arc Testnet (5042002) must be rejected
    const arcTestnetRes = await swapQuoteGet(
      new Request(
        `http://localhost:3000/api/swap-quote?chainId=5042002&fromToken=${BASE_USDC}&toToken=${ZERO_ADDR}&fromAmount=1000000&fromAddress=${TEST_WALLET}`
      )
    )
    expect(arcTestnetRes.status).toBe(400)
    const arcJson = await arcTestnetRes.json()
    expect(arcJson.code).toBe('UNSUPPORTED_CHAIN')

    // Base Sepolia (84532) must be rejected
    const baseSepoliaRes = await swapQuoteGet(
      new Request(
        `http://localhost:3000/api/swap-quote?chainId=84532&fromToken=${BASE_USDC}&toToken=${ZERO_ADDR}&fromAmount=1000000&fromAddress=${TEST_WALLET}`
      )
    )
    expect(baseSepoliaRes.status).toBe(400)
    expect((await baseSepoliaRes.json()).code).toBe('UNSUPPORTED_CHAIN')

    // Same token must be rejected
    const sameTokenRes = await swapQuoteGet(
      new Request(
        `http://localhost:3000/api/swap-quote?chainId=8453&fromToken=${BASE_USDC}&toToken=${BASE_USDC}&fromAmount=1000000&fromAddress=${TEST_WALLET}`
      )
    )
    expect(sameTokenRes.status).toBe(400)
    expect((await sameTokenRes.json()).code).toBe('SAME_TOKEN')

    // Zero amount must be rejected
    const zeroAmtRes = await swapQuoteGet(
      new Request(
        `http://localhost:3000/api/swap-quote?chainId=8453&fromToken=${BASE_USDC}&toToken=${ZERO_ADDR}&fromAmount=0&fromAddress=${TEST_WALLET}`
      )
    )
    expect(zeroAmtRes.status).toBe(400)
    expect((await zeroAmtRes.json()).code).toBe('INVALID_AMOUNT')

    // Invalid address must be rejected
    const badAddrRes = await swapQuoteGet(
      new Request(
        `http://localhost:3000/api/swap-quote?chainId=8453&fromToken=${BASE_USDC}&toToken=${ZERO_ADDR}&fromAmount=1000000&fromAddress=not-an-address`
      )
    )
    expect(badAddrRes.status).toBe(400)
    expect((await badAddrRes.json()).code).toBe('INVALID_ADDRESS')
  })

  it('renders MainnetSwapView inside SwapModal under mainnet mode with no testnet leaks', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          NetworkModeProvider,
          { initialMode: 'mainnet' },
          React.createElement(
            BroadcastProvider,
            null,
            React.createElement(SwapModal, {
              isOpen: true,
              isInline: true,
              onClose: () => {},
              connectedAddress: TEST_WALLET,
              provider: { request: vi.fn() },
              currentChainId: 8453,
              authSource: 'evm',
              onSuccess: () => {},
            })
          )
        )
      )
    )

    expect(html).toContain('MAINNET SWAP')
    expect(html).toContain('NON-CUSTODIAL')
    expect(html).toContain('Base')
    expect(html).toContain('USDC')
    expect(html).not.toContain('Arc Testnet')
    expect(html).not.toContain('Base Sepolia')
  })

  it('blocks non-EVM signers (passkey/ucw) with a clear browser wallet notice on Mainnet Swap', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          NetworkModeProvider,
          { initialMode: 'mainnet' },
          React.createElement(
            BroadcastProvider,
            null,
            React.createElement(SwapModal, {
              isOpen: true,
              isInline: true,
              onClose: () => {},
              connectedAddress: TEST_WALLET,
              provider: null,
              currentChainId: 5042,
              authSource: 'passkey',
              onSuccess: () => {},
            })
          )
        )
      )
    )

    expect(html).toContain('CONNECT EVM WALLET TO SWAP')
    expect(html).toContain('MetaMask, Rabby, or Coinbase Wallet')
  })

  it('renders nothing when SwapModal is closed and not inline in mainnet mode', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          NetworkModeProvider,
          { initialMode: 'mainnet' },
          React.createElement(
            BroadcastProvider,
            null,
            React.createElement(SwapModal, {
              isOpen: false,
              isInline: false,
              onClose: () => {},
              connectedAddress: TEST_WALLET,
              provider: null,
              currentChainId: 8453,
              authSource: 'evm',
              onSuccess: () => {},
            })
          )
        )
      )
    )

    expect(html).toBe('')
  })
})

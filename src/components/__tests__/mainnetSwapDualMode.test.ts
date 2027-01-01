import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { encodeFunctionData, parseAbi } from 'viem'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('wagmi', () => ({
  useAccount: () => ({ isConnected: false, address: undefined, chainId: undefined }),
}))

import SwapModal from '../SwapModal'
import { AssetInputPanel } from '../fintech/AssetInputPanel'
import { MainnetSwapView, isMainnetSwapDestinationAllowed } from '../swap/MainnetSwapView'
import { pendingSwapKey } from '../../services/swap/pendingMainnetSwap'
import {
  DEFAULT_STARRED_CHAINS,
  toggleStarredChain,
  validateCustomErc20Metadata,
} from '../fintech/TokenSelectorModal'
import { SpeedFeeSelector } from '../common/SpeedFeeSelector'
import { SwapErrorAlert } from '../swap/SwapAlerts'
import { USER_CANCELED_MESSAGE } from '../../config/errorMessages'
import { NetworkModeProvider } from '../../context/NetworkModeContext'
import { BroadcastCard, BroadcastProvider, SWAP_BROADCAST_STATES } from '../BroadcastNotification'
import {
  MAINNET_SWAP_CHAIN_KEYS,
  getMainnetSwapTokensForChain,
} from '../../services/mainnetSwapService'
import { MAINNET_NETWORKS } from '../../config/networks/networkRegistry'
import { ALLOWED_MAINNET_CHAIN_IDS, GET as swapQuoteGet } from '../../../api/_routes/swap-quote'
import { LIFI_SAME_CHAIN_ROUTERS } from '../../config/networks/mainnetSwapRoutes'

vi.mock('../../../api/_utils/rateLimiter.js', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })) }))

const TEST_WALLET = '0xAbCd000000000000000000000000000000001234'
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const ZERO_ADDR = '0x0000000000000000000000000000000000000000'

describe('Mainnet DeFi Step 3: Non-Custodial Mainnet Swap', () => {
  it('keeps a restored swap locked without inline tracking actions or status cards', () => {
    const txHash = '0x' + 'a'.repeat(64)
    const pending = JSON.stringify({
      owner: TEST_WALLET, stage: 'swap', chainKey: 'Base', destination: 'Arc',
      txHash, broadcastId: 'restored', createdAt: Date.now(),
    })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => key === pendingSwapKey(TEST_WALLET) ? pending : null,
    })
    try {
      const html = renderToStaticMarkup(React.createElement(QueryClientProvider, { client: new QueryClient() },
        React.createElement(BroadcastProvider, null, React.createElement(MainnetSwapView, {
          isOpen: true, isInline: true, connectedAddress: TEST_WALLET, provider: { request: vi.fn() }, authSource: 'evm',
          onClose: vi.fn(), onSuccess: vi.fn(),
        }))))
      expect(html).toContain('AWAITING CONFIRMATION')
      expect(html).not.toContain('Stop tracking')
      expect(html).not.toContain('View transaction')
      expect(html).not.toContain('Waiting for source transaction')
      expect(html).not.toContain('Waiting for delivery')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each(['delivering', 'approvalConfirmed', 'verifyDelivery'] as const)('renders %s title and badge without extra guidance message on the swap broadcast', state => {
    const html = renderToStaticMarkup(React.createElement(BroadcastCard, {
      broadcast: { id: 'swap', type: 'swap', ...SWAP_BROADCAST_STATES[state], message: 'Swap guidance' },
      onRemove: vi.fn(),
    }))
    expect(html).toContain(SWAP_BROADCAST_STATES[state].title)
    expect(html).toContain(SWAP_BROADCAST_STATES[state].badgeText)
    expect(html).not.toContain('Swap guidance')
    expect(html).not.toContain(SWAP_BROADCAST_STATES.success.title)
  })

  it('renders the shared wallet cancellation alert in amber', () => {
    const markup = renderToStaticMarkup(React.createElement(SwapErrorAlert, {
      error: USER_CANCELED_MESSAGE,
      isCanceledError: true,
    }))

    expect(markup).toContain(USER_CANCELED_MESSAGE)
    expect(markup).toContain('bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25')
    expect(markup).not.toContain('bg-[var(--v2-danger-soft)]')
  })

  it('renders the same swap confirmation layout with the correct Mainnet or Testnet explorer', () => {
    const txHash = '0x' + 'f'.repeat(64)
    const render = (networkMode: 'mainnet' | 'testnet', fromChain: string, toChain: string) => renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'swap-confirmed',
          type: 'swap',
          ...SWAP_BROADCAST_STATES.success,
          timestamp: Date.now(),
          details: { fromAmount: '10', fromSymbol: 'USDC', fromChain, toAmount: '0.25', toSymbol: 'WETH', toChain,
            network: toChain, networkMode, txHash },
        },
        onRemove: vi.fn(),
      }),
    )

    const mainnet = render('mainnet', 'Arc', 'Base')
    const testnet = render('testnet', 'Arc_Testnet', 'Arc_Testnet')
    for (const markup of [mainnet, testnet]) {
      expect(markup).toContain('Swap Completed Successfully')
      expect(markup).toContain('Confirmed')
      expect(markup).toContain('0.25')
      expect(markup).toContain('WETH')
      expect(markup).toContain('Network:')
    }
    expect(mainnet).toContain(`https://basescan.org/tx/${txHash}`)
    expect(mainnet).not.toContain('Testnet')
    expect(testnet).toContain(`https://testnet.arcscan.app/tx/${txHash}`)
  })

  it('uses the shared speed controls and fee breakdown for both Mainnet wallet types', () => {
    const props = { context: 'swap' as const, selectedTier: 'fast' as const, onSelectTier: vi.fn() }
    const browser = renderToStaticMarkup(React.createElement(SpeedFeeSelector, {
      ...props,
      mainnetPriority: 'evm',
      sourceNetwork: { key: 'Ethereum', name: 'Ethereum' },
      mainnetFeePreview: {
        standard: { maxFeePerGas: 21_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n },
        fast: { maxFeePerGas: 22_000_000_000n, maxPriorityFeePerGas: 2_000_000_000n },
        turbo: { maxFeePerGas: 23_000_000_000n, maxPriorityFeePerGas: 3_000_000_000n },
      },
    }))
    const circle = renderToStaticMarkup(React.createElement(SpeedFeeSelector, { ...props, mainnetPriority: 'circle' }))
    for (const markup of [browser, circle]) {
      expect(markup).toContain('Speed &amp; priority')
    }
    expect(browser).toContain('Ethereum')
    expect(browser).toContain('~0.00252 ETH')
    expect(browser).toContain('~0.00264 ETH')
    expect(browser).not.toContain('Gwei cap')
    expect(browser).toContain('+3 Gwei tip')
    expect(circle).toContain('MEDIUM')
    expect(circle).toContain('HIGH')
    expect(circle).not.toContain('Turbo')
  })

  it('shows the selected network and keeps a zero-tip reference visible when priority is unavailable', () => {
    const markup = renderToStaticMarkup(React.createElement(SpeedFeeSelector, {
      context: 'swap',
      selectedTier: 'standard',
      onSelectTier: vi.fn(),
      mainnetPriority: 'evm',
      sourceNetwork: { key: 'Base', name: 'Base' },
      mainnetFeePreview: {
        standard: { maxFeePerGas: 30_000_000n, maxPriorityFeePerGas: 0n },
        fast: null,
        turbo: null,
      },
    }))

    expect(markup).toMatch(/aria-hidden="true" class="inline-flex shrink-0">.*?width="14".*?<\/span>Base<\/span>/)
    expect(markup).toContain('~0.000004 ETH')
    expect(markup).not.toContain('Gwei cap')
    expect(markup.match(/Unavailable/g)).toHaveLength(2)
    expect(markup.match(/disabled=""/g)).toHaveLength(2)
  })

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
      expect(tokens.some((t) => t.isNative), `${chainKey} native gas token selector`).toBe(chainKey !== 'Arc')
    }

    const baseTokens = getMainnetSwapTokensForChain('Base')
    expect(baseTokens.find((t) => t.symbol === 'USDC')?.address.toLowerCase()).toBe(BASE_USDC.toLowerCase())
    expect(baseTokens.find((t) => t.symbol === 'ETH')?.isNative).toBe(true)
  })

  it('keeps MAINNET_SWAP_CHAIN_KEYS, MAINNET_NETWORKS.capabilities.swap, and ALLOWED_MAINNET_CHAIN_IDS in 1-to-1 parity', () => {
    const serviceChainIds: number[] = []
    for (const chainKey of MAINNET_SWAP_CHAIN_KEYS) {
      const net = MAINNET_NETWORKS[chainKey]
      expect(net, `${chainKey} must exist in MAINNET_NETWORKS`).toBeDefined()
      expect(net.testnet, `${chainKey} must be a mainnet network`).toBe(false)
      expect(net.capabilities.swap, `${chainKey} must have capabilities.swap === true`).toBe(true)
      serviceChainIds.push(net.chainId)
    }

    expect([...serviceChainIds].sort((a, b) => a - b)).toEqual(
      Array.from(ALLOWED_MAINNET_CHAIN_IDS).sort((a, b) => a - b)
    )
    expect(serviceChainIds.length).toBe(ALLOWED_MAINNET_CHAIN_IDS.size)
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

  const wallet = TEST_WALLET.toLowerCase() as `0x${string}`
  const lifiBaseSwap = (minimum: bigint) => encodeFunctionData({
    abi: parseAbi([
      'struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }',
      'function swapTokensSingleV3ERC20ToNative(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData _swapData)',
    ]),
    functionName: 'swapTokensSingleV3ERC20ToNative',
    args: [`0x${'11'.repeat(32)}`, 'arcis-protocol', '', wallet, minimum, {
      callTo: wallet, approveTo: wallet, sendingAssetId: BASE_USDC, receivingAssetId: ZERO_ADDR,
      fromAmount: 1_000_000n, callData: '0x', requiresDeposit: true,
    }],
  })

  it('returns the applied LI.FI slippage and keeps a default duration separate from the provider estimate', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({
      action: {
        fromChainId: 8453, toChainId: 8453, fromToken: { address: BASE_USDC }, toToken: { address: ZERO_ADDR },
        fromAmount: '1000000', fromAddress: TEST_WALLET, toAddress: TEST_WALLET, slippage: 0.05,
      },
      estimate: {
        toAmount: '1000000', toAmountMin: '995000',
        approvalAddress: LIFI_SAME_CHAIN_ROUTERS.get(8453),
        feeCosts: [
          { name: 'Bridge fee', amount: '20', token: { symbol: 'USDC', decimals: 6 }, included: false },
          { name: 'Integrator fee', amount: '1', token: { symbol: 'USDC', decimals: 6 } },
          { name: 'Invalid fee', amount: '10', token: { symbol: 'USDC', decimals: null } },
        ],
        gasCosts: [
          { amount: '120000000000000', amountUSD: '0.30', token: { symbol: 'ETH', decimals: 18 } },
        ],
      },
      transactionRequest: { chainId: 8453, from: TEST_WALLET, to: LIFI_SAME_CHAIN_ROUTERS.get(8453), data: lifiBaseSwap(995_000n), value: '0x0' },
    }))
    vi.stubGlobal('fetch', fetch)
    try {
      const response = await swapQuoteGet(new Request(
        `http://localhost:3000/api/swap-quote?chainId=8453&fromToken=${BASE_USDC}&toToken=${ZERO_ADDR}&fromAmount=1000000&fromAddress=${TEST_WALLET}&slippage=0.5`,
      ))
      expect(fetch.mock.calls[0][0]).toContain('slippage=0.05')
      const body = await response.json()
      expect(body).toMatchObject({ appliedSlippage: 0.05, executionDurationSec: 15, gasCostUsd: 0.3, gasLabel: '0.000120 ETH' })
      expect(body).not.toHaveProperty('estimatedDurationSec')
      expect(body.routeFees).toEqual([
        { name: 'Bridge fee', amount: '0.00002 USDC', included: false },
        { name: 'Integrator fee', amount: '0.000001 USDC' },
      ])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('rejects quotes with a mismatched wallet, router, spender, native value or calldata', async () => {
    const router = LIFI_SAME_CHAIN_ROUTERS.get(8453)
    const action = {
      fromChainId: 8453, toChainId: 8453, fromToken: { address: BASE_USDC }, toToken: { address: ZERO_ADDR },
      fromAmount: '1000000', fromAddress: TEST_WALLET, toAddress: TEST_WALLET, slippage: 0.005,
    }
    const estimate = { toAmount: '1000000', toAmountMin: '995000', approvalAddress: router }
    const tx = { chainId: 8453, from: TEST_WALLET, to: router, data: lifiBaseSwap(900_000n), value: '0x0' }
    const request = new Request(`http://127.0.0.1/api/swap-quote?chainId=8453&fromToken=${BASE_USDC}&toToken=${ZERO_ADDR}&fromAmount=1000000&fromAddress=${TEST_WALLET}`)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    try {
      for (const quote of [
        { action: { ...action, toAddress: router }, estimate, transactionRequest: tx },
        { action, estimate: { ...estimate, approvalAddress: TEST_WALLET }, transactionRequest: tx },
        { action, estimate, transactionRequest: { ...tx, to: TEST_WALLET } },
        { action, estimate, transactionRequest: { ...tx, value: '0x1' } },
        { action, estimate, transactionRequest: { ...tx, data: '0x' } },
        // An unknown function is refused on every network, not only on Arc.
        { action, estimate, transactionRequest: { ...tx, data: '0xabcdef12' } },
        // 10% below the output at a requested 0.5%.
        { action, estimate: { ...estimate, toAmountMin: '900000' }, transactionRequest: tx },
      ]) {
        fetch.mockResolvedValueOnce(Response.json(quote))
        expect(await (await swapQuoteGet(request)).json()).toMatchObject({ code: 'INVALID_PROVIDER_QUOTE' })
      }

      // Arc Mainnet RPC lacks eth_simulateV1, so unrecognized LI.FI selectors must fail closed on Arc
      const arcRouter = LIFI_SAME_CHAIN_ROUTERS.get(5042)
      const arcUsdc = MAINNET_NETWORKS.Arc.tokens.USDC
      const arcEurc = MAINNET_NETWORKS.Arc.tokens.EURC
      fetch.mockResolvedValueOnce(Response.json({
        action: {
          fromChainId: 5042, toChainId: 5042, fromToken: { address: arcUsdc }, toToken: { address: arcEurc },
          fromAmount: '1000000', fromAddress: TEST_WALLET, toAddress: TEST_WALLET, slippage: 0.005,
        },
        estimate: { toAmount: '950000', toAmountMin: '945000', approvalAddress: arcRouter },
        transactionRequest: { chainId: 5042, from: TEST_WALLET, to: arcRouter, data: '0xdeadbeef00000000', value: '0x0' },
      }))
      const arcRes = await swapQuoteGet(new Request(
        `http://127.0.0.1/api/swap-quote?chainId=5042&fromToken=${arcUsdc}&toToken=${arcEurc}&fromAmount=1000000&fromAddress=${TEST_WALLET}`
      ))
      expect(arcRes.status).toBe(502)
      expect(await arcRes.json()).toMatchObject({ code: 'INVALID_PROVIDER_QUOTE' })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each(['false', 'true'])('renders the routes panel for each Mainnet network with comparison=%s', async (comparison) => {
    vi.stubEnv('VITE_CIRCLE_MAINNET_SWAP_ENABLED', 'false')
    vi.stubEnv('VITE_MAINNET_SWAP_COMPARE_ENABLED', comparison)
    vi.resetModules()
    try {
      const [{ MainnetSwapView }, { BroadcastProvider: Provider }] = await Promise.all([
        import('../swap/MainnetSwapView'), import('../BroadcastNotification'),
      ])
      const queryClient = new QueryClient()
      const render = (amount = '', chainKey = 'Arc') => renderToStaticMarkup(React.createElement(QueryClientProvider, { client: queryClient },
        React.createElement(Provider, null, React.createElement(MainnetSwapView, {
          isOpen: true, isInline: true, onClose: () => {}, connectedAddress: '', provider: null, onSuccess: () => {},
          initialSwapPrefill: amount ? { chainKey, amount, nonce: 1 } : undefined,
        }))))
      const html = render()
      expect(html).not.toContain('Select Network. Current:')
      expect(html).not.toContain('Destination ·')
      expect(html).not.toContain('Receive on Arc')
      expect(html).toContain('Select pay token and network. Current: USDC on Arc')
      expect(html).toContain('Select receive token and network. Current:')
      expect(html).toContain('on Arc')
      expect(html).not.toContain('SWAP ROUTES')
      const withAmount = render('5')
      expect(withAmount).not.toMatch(/Show routes|Hide routes|Close SWAP ROUTES/)
      expect(withAmount).not.toMatch(/Recipient and execution settings|Recipient address|Token allowance method|Use price tolerance/)
      expect(withAmount).toContain('flex-row flex-wrap')
      expect(withAmount).toContain('swap-routes-reveal')
      expect(withAmount.indexOf('</form>')).toBeLessThan(withAmount.indexOf('<aside'))
      expect(withAmount.match(/meridian-glass/g)?.length).toBeGreaterThanOrEqual(2)
      expect(render('0')).not.toContain('SWAP ROUTES')
      for (const chainKey of MAINNET_SWAP_CHAIN_KEYS) {
        const markup = render('5', chainKey)
        expect(markup).toContain(`on ${MAINNET_NETWORKS[chainKey].name}"`)
        for (const side of ['pay', 'receive']) {
          const button = markup.split(`aria-label="Select ${side} token and network.`)[1]?.split('</button>')[0]
          expect(button).toContain(`<span>${MAINNET_NETWORKS[chainKey].name}</span>`)
          const sizingLabels = button?.match(/whitespace-pre select-none">([^<]+)</)?.[1].split('\n')
          expect(sizingLabels).toEqual(expect.arrayContaining(MAINNET_SWAP_CHAIN_KEYS.map(key => MAINNET_NETWORKS[key].name)))
          expect(sizingLabels).toContain('Avalanche')
        }
        expect(markup).toContain('Swap routes')
      }
    } finally {
      vi.unstubAllEnvs()
    }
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
              initialChainKey: 'Base',
              authSource: 'evm',
              onSuccess: () => {},
            })
          )
        )
      )
    )

    expect(html).toContain('>Swap<')
    expect(html).toContain('aria-label="Swap Settings"')
    expect(html).not.toContain('LIVE DEX ROUTER')
    expect(html).not.toContain('Select Network. Current:')
    expect(html).toContain('Select pay token and network. Current: USDC on Base')
    expect(html).toContain('USDC')
    expect(html).not.toContain('Arc Testnet')
    expect(html).not.toContain('Base Sepolia')
  })

  it('renders a composite token + chain badge pill only when chainKey is provided and enforces cross-chain destination rules', () => {
    const withChain = renderToStaticMarkup(React.createElement(AssetInputPanel, {
      label: 'YOU PAY',
      amount: '10',
      tokenSymbol: 'USDC',
      chainKey: 'Arc',
      chainName: 'Arc',
      onSelectToken: () => {},
    }))
    const withoutChain = renderToStaticMarkup(React.createElement(AssetInputPanel, {
      label: 'YOU PAY',
      amount: '10',
      tokenSymbol: 'USDC',
      onSelectToken: () => {},
    }))

    expect(withChain).toContain('USDC')
    expect(withChain).toContain('>Arc<')
    expect(withChain).toContain('lucide-chevron-right')
    expect(withoutChain).toContain('lucide-chevron-down')
    expect(withoutChain).not.toContain('lucide-chevron-right')

    expect(isMainnetSwapDestinationAllowed('Arbitrum', 'Arbitrum', { ucwActive: false, circleEnabled: false, crossComparisonEnabled: true })).toBe(true)
    expect(isMainnetSwapDestinationAllowed('Arbitrum', 'Base', { ucwActive: false, circleEnabled: false, crossComparisonEnabled: true })).toBe(false)
    expect(isMainnetSwapDestinationAllowed('Arc', 'Base', { ucwActive: false, circleEnabled: false, crossComparisonEnabled: true })).toBe(true)
    expect(isMainnetSwapDestinationAllowed('Arc', 'Base', { ucwActive: true, circleEnabled: false, crossComparisonEnabled: true })).toBe(false)

    const withOptimism = toggleStarredChain(DEFAULT_STARRED_CHAINS, 'Optimism')
    expect(withOptimism).toContain('Optimism')
    expect(toggleStarredChain(withOptimism, 'Optimism')).toEqual(DEFAULT_STARRED_CHAINS)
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

  it('rejects custom ERC-20 contracts with invalid decimals or empty symbol (MSW-17)', () => {
    expect(validateCustomErc20Metadata('USDC', 6)).toEqual({ symbol: 'USDC', decimals: 6 })
    expect(validateCustomErc20Metadata('  DAI ', 18)).toEqual({ symbol: 'DAI', decimals: 18 })
    expect(validateCustomErc20Metadata('NFT', 0)).toEqual({ symbol: 'NFT', decimals: 0 })
    expect(validateCustomErc20Metadata('USD₮0', 6)).toEqual({ symbol: 'USD₮0', decimals: 6 })
    // Zero-width, bidirectional, Cyrillic, full-width and no-break-space twins of USDC.
    for (const twin of ['US\u200BDC', '\u202ECDSU', 'U\u0405DC', '\uFF35\uFF33\uFF24\uFF23', 'US\u00A0DC']) {
      expect(validateCustomErc20Metadata(twin, 6)).toBeNull()
    }
    expect(validateCustomErc20Metadata('', 18)).toBeNull()
    expect(validateCustomErc20Metadata('   ', 6)).toBeNull()
    expect(validateCustomErc20Metadata('BAD', 19)).toBeNull()
    expect(validateCustomErc20Metadata('BAD', 255)).toBeNull()
    expect(validateCustomErc20Metadata('BAD', -1)).toBeNull()
    expect(validateCustomErc20Metadata('BAD', 6.5)).toBeNull()
    expect(validateCustomErc20Metadata('BAD', Number.NaN)).toBeNull()
  })
})

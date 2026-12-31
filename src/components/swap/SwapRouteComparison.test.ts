import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Blockchain } from '@circle-fin/app-kit'
import { SwapRouteComparison } from './SwapRouteComparison'
import {
  externalQuoteStillApproved, isDuplicateLifiRoute, mainnetRouteSources, orderSwapQuotes,
  pickPreferredDuplicateLifi, type ExternalSwapQuote,
} from '../../services/swap/arcSwapComparison'
import { getMainnetSwapTokensForChain } from '../../services/mainnetSwapService'
import type { CircleQuote } from '../../services/swap/circleSwapClient'

const [usdc, eurc] = getMainnetSwapTokensForChain('Arc')
function offer(source: 'uniswap' | 'de1', amount: string, gasUsdc: string | null): ExternalSwapQuote {
  return {
    chainId: 5042, chainKey: 'Arc', fromToken: usdc, toToken: eurc, fromAmount: '5', fromAmountBaseUnits: '5000000',
    toAmount: amount, toAmountMin: '4580000', toAmountFormatted: String(Number(amount) / 1e6),
    toAmountMinFormatted: '4.58', approvalAddress: usdc.address, toolName: source,
    executionDurationSec: 0, gasCostUsd: 0, fromAmountUsd: 0, toAmountUsd: 0,
    external: {
      quoteId: 'quote', quotedAt: Date.now(), expiresAt: Date.now() + 30_000,
      expected: amount, minimum: '4580000', gasUsdc, steps: [], routeKey: source,
      request: { source, sender: usdc.address, recipient: usdc.address, tokenIn: usdc.address,
        tokenOut: eurc.address, amount: '5000000', slippageBps: 50 },
    },
  }
}

describe('Arc swap comparison', () => {
  it('uses the executable providers for each network and wallet', () => {
    const settings = { chain: 'Base', destination: 'Base', circleRoute: false, compare: true, compareArcBase: false, circleWallet: false }
    expect(mainnetRouteSources(settings)).toEqual(['lifi'])
    expect(mainnetRouteSources({ ...settings, compare: false })).toEqual(['lifi'])
    expect(mainnetRouteSources({ ...settings, chain: 'Arc', destination: 'Arc' })).toEqual(['lifi', 'uniswap', 'de1'])
    expect(mainnetRouteSources({ ...settings, chain: 'XDC', destination: 'XDC' })).toEqual([])
    expect(mainnetRouteSources({ ...settings, destination: 'Arc', compareArcBase: true })).toEqual(['lifi'])
    expect(mainnetRouteSources({ ...settings, circleWallet: true, circleRoute: true })).toEqual(['circle'])
    expect(mainnetRouteSources({ ...settings, circleWallet: true })).toEqual([])
  })

  it('renders the legacy LI.FI quote with its provider and USD gas estimate', () => {
    const { external, ...base } = offer('de1', '4630000', '0.01')
    const html = renderToStaticMarkup(React.createElement(SwapRouteComparison, {
      offers: { lifi: { status: 'ready', quote: {
        ...base, toolName: 'Uniswap', gasCostUsd: 0.01, fromAmountUsd: 5.25, toAmountUsd: 5,
        executionDurationSec: 15, appliedSlippage: 0.0005,
        routeFees: [
          { name: 'Bridge fee', amount: '0.000001 ETH', included: true },
          { name: 'Provider fee', amount: '0.02 USDC', included: false },
          { name: 'Integrator fee', amount: '0.03 USDC' },
        ],
        transactionRequest: { to: external.request.recipient, data: '0x', value: '0' },
      } } },
      selected: 'lifi', disabled: false, onSelect: () => {},
    }))
    expect(html).toContain('LI.FI')
    expect(html).toMatch(/Route fees[\s\S]*?Route steps<\/dt>[\s\S]*?>Uniswap<\/span>/)
    expect(html).toContain('≈ $5.00 USD')
    expect(html).toContain('(-4.76%)')
    expect(html).toContain('1 USDC ≈ 0.926 EURC')
    expect(html).toContain('0.0100 USD')
    expect(html).toContain('checked=""')
    expect(html).toMatch(/Max\. slippage<\/dt><dd[^>]*>0\.05%<\/dd>/)
    expect(html).toContain('Bridge fee · 0.000001 ETH (included)')
    expect(html).toContain('Provider fee · 0.02 USDC (additional)')
    expect(html).toContain('Integrator fee · 0.03 USDC</li>')
    expect(html).not.toContain('Estimated time')
  })

  it('compares each offer against the input USD value and initially collapses its own details', () => {
    const uniswap = offer('uniswap', '4630000', '0.01')
    uniswap.external.deliverySeconds = 7
    const html = renderToStaticMarkup(React.createElement(SwapRouteComparison, {
      selected: 'uniswap', onSelect: () => {}, disabled: false, inputUsd: 1.02, outputUsd: 1.1,
      offers: {
        uniswap: { status: 'ready', quote: uniswap },
        de1: { status: 'ready', quote: offer('de1', '4650000', null) },
      },
    }))
    expect(html).toMatch(/≈ \$5\.09 USD\s*<span[^>]+title="Price Impact"[^>]*><span[^>]+>Price Impact <\/span>\(-0\.14%\)/)
    expect(html).toMatch(/≈ \$5\.12 USD\s*<span[^>]+title="Price Impact"[^>]*><span[^>]+>Price Impact <\/span>\(\+0\.29%\)/)
    const detailIds = [...html.matchAll(/aria-expanded="false" aria-controls="([^"]+)"/g)].map(([, id]) => id)
    expect(new Set(detailIds).size).toBe(2)
    for (const id of detailIds) expect(html).toContain(`id="${id}" hidden=""`)
    expect(html).toMatch(/Minimum received[\s\S]*?4\.58 EURC[\s\S]*?Estimated gas[\s\S]*?0\.0100 USDC/)
    expect(html).not.toMatch(/<dt[^>]*>Price Impact<\/dt>/)
    expect(html).not.toContain('Estimated time')
    expect(html).toMatch(/Route fees<\/dt><dd[^>]*>Unavailable<\/dd>/)
  })
  it('compares net output only when every offer has comparable gas data', () => {
    const uniswap = offer('uniswap', '4640000', '0.08')
    const de1 = offer('de1', '4630000', '0.01')
    expect(orderSwapQuotes([uniswap, de1], 1.1)).toEqual({ useNet: true, quotes: [de1, uniswap] })
    de1.external.gasUsdc = null
    expect(orderSwapQuotes([uniswap, de1], 1.1)).toEqual({ useNet: false, quotes: [uniswap, de1] })
  })

  it('keeps the chosen offer selected when a higher quote or provider error arrives', () => {
    const html = renderToStaticMarkup(React.createElement(SwapRouteComparison, {
      selected: 'uniswap', onSelect: () => {}, disabled: false,
      offers: {
        uniswap: { status: 'ready', quote: { ...offer('uniswap', '4630000', null), toAmountUsd: 5 } },
        de1: { status: 'ready', quote: offer('de1', '4640000', null) },
        circle: { status: 'unavailable', reason: 'Provider rate limit reached.' },
      },
    }))
    expect(html.indexOf('De¹')).toBeLessThan(html.indexOf('Uniswap'))
    expect(html.match(/checked=""/g)).toHaveLength(1)
    expect(html).toMatch(/checked=""[\s\S]*?Uniswap/)
    expect(html).toContain('Provider rate limit reached.')
    expect(html).toContain('USD estimate unavailable')
    expect(html).toContain('≈ $5.00 USD')
    expect(html).not.toContain('title="Price Impact"')
    expect(html).not.toMatch(/<dt[^>]*>Price Impact<\/dt>/)
  })

  it('shows the named router and its route steps with local icons for a Circle quote', () => {
    const { external, ...base } = offer('de1', '4630000', '0.01')
    const quote: CircleQuote = {
      ...base,
      request: {
        chain: 'Arc', destination: 'Arc', from: external.request.sender, recipient: external.request.recipient,
        tokenIn: usdc.address, tokenOut: eurc.address, amount: '5', slippageBps: 50, allowanceStrategy: 'approve',
      },
      estimate: {
        tokenIn: 'USDC', tokenOut: 'EURC', amountIn: '5',
        chain: Blockchain.Arc, chainIn: Blockchain.Arc, chainOut: Blockchain.Arc,
        fromAddress: external.request.sender, toAddress: external.request.recipient,
        stopLimit: { token: 'EURC', amount: '4.58' },
        estimatedOutput: { token: 'EURC', amount: '4.63' },
        fees: [
          { type: 'swap', amount: '0.01', token: 'EURC' },
          { type: 'gas', amount: '0.02', token: 'USDC' },
        ],
        route: { provider: 'lifi', steps: [{
          type: 'swap', tool: 'kyberswap', toolName: 'KyberSwap',
          fromToken: usdc, toToken: eurc, estimate: { fromAmount: '5000000', toAmount: '4630000' },
        }] },
      },
    }
    const html = renderToStaticMarkup(React.createElement(SwapRouteComparison, {
      offers: { circle: { status: 'ready', quote } }, selected: 'circle', disabled: false, onSelect: () => {},
    }))
    expect(html).toContain('LI.FI')
    expect(html).toMatch(/<label[^>]*id="[^"]+-offer"[^>]*>[\s\S]*?LI\.FI[\s\S]*?<\/label>/)
    expect(html).toMatch(/Route steps<\/dt><dd[^>]*><ol[^>]*>[\s\S]*?KyberSwap<span[^>]*>\(Swap\)<\/span>/)
    expect(html).toMatch(/Max\. slippage<\/dt><dd[^>]*>0\.5%<\/dd>/)
    expect(html).toContain('Swap fee · 0.01 EURC')
    expect(html).toMatch(/Estimated gas<\/dt><dd[^>]*>≈ 0\.0200 USDC<\/dd>/)
    expect(html.match(/<img\b/g)).toHaveLength(2)
    expect(html).not.toContain('Circle App Kit')
  })

  it('keeps cross-chain route steps in provider order with no inferred kind', () => {
    const base = offer('de1', '4630000', '0.01')
    const quote: ExternalSwapQuote = {
      ...base,
      external: { ...base.external, steps: ['Fly', 'Across'], request: { ...base.external.request, source: 'lifi' } },
    }
    const html = renderToStaticMarkup(React.createElement(SwapRouteComparison, {
      offers: { lifi: { status: 'ready', quote } }, selected: 'lifi', disabled: false, onSelect: () => {},
    }))
    const summary = html.slice(html.indexOf('<label'), html.indexOf('</label>'))
    expect(summary).toContain('LI.FI')
    expect(summary).not.toMatch(/Fly|Across/)
    expect(html).toMatch(/Route steps<\/dt><dd[^>]*><ol[^>]*>[\s\S]*?>Fly<\/span>[\s\S]*?→[\s\S]*?>Across<\/span>/)
    expect(html).not.toMatch(/\((Swap|Bridge)\)/)
  })

  it('requires renewed confirmation if the route, minimum, recipient, or gas changes adversely', () => {
    const approved = offer('de1', '4630000', '0.01')
    const fresh = (changes: Partial<ExternalSwapQuote['external']>) => ({
      ...approved, external: { ...approved.external, ...changes },
    })
    expect(externalQuoteStillApproved(approved, fresh({ minimum: '4581000' }))).toBe(true)
    expect(externalQuoteStillApproved(approved, fresh({ minimum: '4579000' }))).toBe(false)
    expect(externalQuoteStillApproved(approved, fresh({ routeKey: 'another' }))).toBe(false)
    expect(externalQuoteStillApproved(approved, fresh({ gasUsdc: '0.02' }))).toBe(false)
    expect(externalQuoteStillApproved(approved, fresh({ request: { ...approved.external.request, recipient: eurc.address } }))).toBe(false)
  })

  it('normalizes native gas to USD across Circle and LI.FI cross-chain quotes and displays USD equivalent', () => {
    const base = offer('de1', '4650000', null)
    const lifiCross: ExternalSwapQuote = {
      ...base,
      chainKey: 'Base',
      external: {
        ...base.external,
        gasUsdc: null,
        gasLabel: '0.0002 ETH',
        request: { ...base.external.request, source: 'lifi', chain: 'Base', destination: 'Arc' },
      },
    }
    const { external: _unused, ...circleBaseFields } = offer('de1', '4640000', null)
    const circleBase: CircleQuote = {
      ...circleBaseFields,
      chainKey: 'Base',
      request: {
        chain: 'Base', destination: 'Arc', from: base.external.request.sender, recipient: base.external.request.recipient,
        tokenIn: usdc.address, tokenOut: eurc.address, amount: '5', slippageBps: 50, allowanceStrategy: 'approve',
      },
      estimate: {
        tokenIn: 'USDC', tokenOut: 'EURC', amountIn: '5',
        chain: Blockchain.Base, chainIn: Blockchain.Base, chainOut: Blockchain.Arc,
        fromAddress: base.external.request.sender, toAddress: base.external.request.recipient,
        stopLimit: { token: 'EURC', amount: '4.58' },
        estimatedOutput: { token: 'EURC', amount: '4.64' },
        fees: [{ type: 'gas', amount: '0.0001', token: 'ETH' }],
      },
    }
    // At $2500/ETH: lifiCross gas = $0.50 (net ≈ $4.615), circleBase gas = $0.25 (net ≈ $4.854)
    expect(orderSwapQuotes([lifiCross, circleBase], 1.1, 2500)).toEqual({
      useNet: true,
      quotes: [circleBase, lifiCross],
    })
    const html = renderToStaticMarkup(React.createElement(SwapRouteComparison, {
      offers: {
        lifi: { status: 'ready', quote: lifiCross },
        circle: { status: 'ready', quote: circleBase },
      },
      selected: 'circle', disabled: false, inputUsd: 1, outputUsd: 1.1, nativeGasUsd: 2500, onSelect: () => {},
    }))
    expect(html).toContain('0.0002 ETH ($0.50)')
    expect(html).toContain('0.0001 ETH ($0.25)')
    expect(html).not.toContain('Sorted by estimated output')
    expect(html.match(/Best Offer/g)).toHaveLength(1)
    expect(html).toMatch(/checked=""[\s\S]*?Best Offer/)
  })

  it('excludes LI.FI same-chain quotes with additional fees from net sorting and handles high-precision gas', () => {
    const { external, ...base } = offer('de1', '4630000', null)
    const tinyGasLifi = {
      ...base,
      gasCostUsd: 1e-7,
      transactionRequest: { to: external.request.recipient, data: '0x' as const, value: '0' },
    }
    const highPrecisionDe1 = offer('de1', '4640000', '0.000123456789012345')
    expect(orderSwapQuotes([tinyGasLifi, highPrecisionDe1], 1.1).useNet).toBe(true)

    const additionalFeeLifi = {
      ...tinyGasLifi,
      routeFees: [{ name: 'Provider fee', amount: '0.50 USDC', included: false }],
    }
    expect(orderSwapQuotes([additionalFeeLifi, highPrecisionDe1], 1.1).useNet).toBe(false)
  })

  it('never mixes shared inputUsd with quote-only toAmountUsd when computing Price Impact', () => {
    const quote = { ...offer('uniswap', '4630000', '0.01'), fromAmountUsd: 0, toAmountUsd: 4.5 }
    const html = renderToStaticMarkup(React.createElement(SwapRouteComparison, {
      offers: { uniswap: { status: 'ready', quote } },
      selected: 'uniswap', disabled: false, inputUsd: 1, outputUsd: undefined, onSelect: () => {},
    }))
    expect(html).toContain('≈ $4.50 USD')
    expect(html).not.toContain('title="Price Impact"')
    expect(html).not.toMatch(/<dt[^>]*>Price Impact<\/dt>/)
  })

  it('renders itemized live network fee breakdown on the selected route card', () => {
    const uniswap = offer('uniswap', '4640000', '0.003')
    const de1 = offer('de1', '4630000', '0.005')
    const html = renderToStaticMarkup(React.createElement(SwapRouteComparison, {
      offers: {
        uniswap: { status: 'ready', quote: uniswap },
        de1: { status: 'ready', quote: de1 },
      },
      selected: 'uniswap',
      disabled: false,
      inputUsd: 1,
      outputUsd: 1.08,
      nativeGasUsd: 2500,
      selectedFunding: {
        nativeBalance: 1_000_000_000_000_000_000n,
        nativeDecimals: 18,
        nativeSymbol: 'ETH',
        reserve: 350_000_000_000_000n,
        breakdown: {
          speedTier: 'fast',
          source: 'onchain',
          swapExecutionGas: 100_000_000_000_000n,
          approvalGas: 50_000_000_000_000n,
          l1DataFee: 100_000_000_000_000n,
          operatorFee: 50_000_000_000_000n,
          attachedNativeFee: 50_000_000_000_000n,
        },
      },
      onSelect: () => {},
    }))
    expect(html).toContain('Max. network fee')
    expect(html).toContain('0.000350 ETH ($0.88)')
    expect(html).toMatch(/aria-expanded="false" aria-controls="[^"]+-fee-breakdown"/)
    expect(html).toMatch(/id="[^"]+-fee-breakdown" hidden=""/)
    expect(html).toContain('Swap gas (Fast · live)')
    expect(html).toContain('0.000100 ETH ($0.25)')
    expect(html).toContain('Approval gas (ERC-20)')
    expect(html).toContain('0.0000500 ETH ($0.13)')
    expect(html).toContain('L1 data fee (OP Stack)')
    expect(html).toContain('Operator fee (OP Stack)')
    expect(html).toContain('Attached relayer fee')
    // Only the selected card renders the live breakdown
    expect(html.match(/Max\. network fee/g)).toHaveLength(1)
  })

  it('deduplicates same-chain Circle and direct LI.FI routes and prefers better net output or direct LI.FI on tie', () => {
    const { external, ...base } = offer('de1', '4630000', null)
    const circleSameChain: CircleQuote = {
      ...base,
      request: {
        chain: 'Arc', destination: 'Arc', from: external.request.sender, recipient: external.request.recipient,
        tokenIn: usdc.address, tokenOut: eurc.address, amount: '5', slippageBps: 50, allowanceStrategy: 'approve',
      },
      estimate: {
        tokenIn: 'USDC', tokenOut: 'EURC', amountIn: '5',
        chain: Blockchain.Arc, chainIn: Blockchain.Arc, chainOut: Blockchain.Arc,
        fromAddress: external.request.sender, toAddress: external.request.recipient,
        stopLimit: { token: 'EURC', amount: '4.58' },
        estimatedOutput: { token: 'EURC', amount: '4.63' },
        fees: [{ type: 'gas', amount: '0.01', token: 'USDC' }],
        route: {
          provider: 'lifi',
          steps: [{
            type: 'swap', tool: 'sushiswap', toolName: 'SushiSwap Aggregator',
            fromToken: usdc, toToken: eurc, estimate: { fromAmount: '5000000', toAmount: '4630000' },
          }],
        },
      },
    }
    const directLifi = {
      ...base,
      gasCostUsd: 0.01,
      routeTools: ['sushiswap'],
      routeSteps: ['SushiSwap Aggregator'],
      transactionRequest: { to: external.request.recipient, data: '0x' as const, value: '0' },
    }
    // Same-chain duplicate detected via routeTools and via routeKey fallback
    expect(isDuplicateLifiRoute(circleSameChain, directLifi)).toBe(true)
    expect(isDuplicateLifiRoute(circleSameChain, {
      ...directLifi, routeTools: undefined, routeKey: JSON.stringify(['sushiswap', ['feeCollection', 'sushiswap']]),
    })).toBe(true)
    expect(isDuplicateLifiRoute(circleSameChain, { ...directLifi, routeTools: ['kyberswap'] })).toBe(false)

    // Tie -> prefer direct LI.FI; user selection preserved; higher net output wins
    expect(pickPreferredDuplicateLifi(circleSameChain, directLifi, null, 1.08)).toBe('lifi')
    expect(pickPreferredDuplicateLifi(circleSameChain, directLifi, 'circle', 1.08)).toBe('circle')
    expect(pickPreferredDuplicateLifi({ ...circleSameChain, toAmount: '4660000' }, directLifi, null, 1.08)).toBe('circle')
  })

  it('renders quote countdown, refreshing, and expired states cleanly', () => {
    const uniswap = offer('uniswap', '4640000', '0.003')
    const baseProps = {
      offers: { uniswap: { status: 'ready' as const, quote: uniswap } },
      selected: 'uniswap' as const,
      disabled: false,
      onSelect: () => {},
      onRefresh: () => {},
    }
    const freshHtml = renderToStaticMarkup(React.createElement(SwapRouteComparison, {
      ...baseProps, quoteSecondsLeft: 24, isExpired: false, isRefreshing: false,
    }))
    expect(freshHtml).toContain('Quotes refresh in 24s')
    expect(freshHtml.indexOf('Quotes refresh in 24s')).toBeLessThan(freshHtml.indexOf('<fieldset'))
    expect(freshHtml).not.toContain('Quotes expired')

    const refreshingHtml = renderToStaticMarkup(React.createElement(SwapRouteComparison, {
      ...baseProps, quoteSecondsLeft: 0, isExpired: true, isRefreshing: true,
    }))
    expect(refreshingHtml).toContain('Refreshing quotes…')

    const expiredHtml = renderToStaticMarkup(React.createElement(SwapRouteComparison, {
      ...baseProps, quoteSecondsLeft: 0, isExpired: true, isRefreshing: false,
    }))
    expect(expiredHtml).toContain('Quotes expired')
    expect(expiredHtml).toContain('>Refresh</button>')
  })
})

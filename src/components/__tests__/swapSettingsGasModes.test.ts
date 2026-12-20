import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'
import { parseGwei } from 'viem'
import { SpeedFeeSelector } from '../common/SpeedFeeSelector'
import { buildSwapBreakdown } from '../../services/swap/swapBreakdownService'

describe('Swap Settings gas-fee infrastructure alignment', () => {
  it('renders 3 Circle fee levels (LOW / MEDIUM / HIGH) without Gwei or USDC estimates in circle-testnet mode', () => {
    const markup = renderToStaticMarkup(
      React.createElement(SpeedFeeSelector, {
        selectedTier: 'fast',
        onSelectTier: () => {},
        context: 'swap',
        feeMode: 'circle-testnet',
        sourceNetwork: { key: 'Arc_Testnet', name: 'Arc Testnet' },
      })
    )

    expect(markup).toContain('CIRCLE NETWORK FEE LEVEL')
    expect(markup).toContain('Arc Testnet')
    expect(markup).toContain('LOW')
    expect(markup).toContain('MEDIUM')
    expect(markup).toContain('HIGH')
    expect(markup).toContain('Low fee')
    expect(markup).toContain('Medium fee')
    expect(markup).toContain('High fee')
    expect(markup).toContain('At signing')
    expect(markup).not.toContain('Gwei')
    expect(markup).not.toContain('USDC')
  })

  it('keeps 3 Arc L1 Gwei tiers in default arc-l1 swap mode', () => {
    const markup = renderToStaticMarkup(
      React.createElement(SpeedFeeSelector, {
        selectedTier: 'turbo',
        onSelectTier: () => {},
        context: 'swap',
        feeMode: 'arc-l1',
        sourceNetwork: { key: 'Arc_Testnet', name: 'Arc Testnet' },
      })
    )

    expect(markup).toContain('NETWORK GAS &amp; PRIORITY (GWEI)')
    expect(markup).toContain('20 Gwei (Base)')
    expect(markup).toContain('25 Gwei (+2 Tip)')
    expect(markup).toContain('50 Gwei (+5 Tip)')
    expect(markup).toContain('USDC')
  })

  it('renders live dynamic Arc L1 Gwei, tip, and USDC estimate when arcLiveFeePreview is provided', () => {
    const dynamicRow = (maxGwei: string, tipGwei: string, cost: string) => ({
      maxFeePerGas: parseGwei(maxGwei),
      maxPriorityFeePerGas: parseGwei(tipGwei),
      effectiveBaseFee: parseGwei('20'),
      expectedFeePerGas: parseGwei(maxGwei),
      observedPriorityFee: parseGwei(tipGwei),
      estimatedCostUsdc: cost,
      estimatedBaseFeeUsdc: '0.00240',
      estimatedPriorityUsdc: '0.00200',
      isDynamic: true,
      source: 'header_extra_data' as const,
    })

    const markup = renderToStaticMarkup(
      React.createElement(SpeedFeeSelector, {
        selectedTier: 'fast',
        onSelectTier: () => {},
        context: 'swap',
        feeMode: 'arc-l1',
        sourceNetwork: { key: 'Arc_Testnet', name: 'Arc Testnet' },
        arcLiveFeePreview: {
          standard: dynamicRow('39', '17', '0.00444'),
          fast: dynamicRow('43.5', '17.5', '0.00450'),
          turbo: dynamicRow('53', '18', '0.00456'),
        },
      })
    )

    expect(markup).toContain('39 Gwei (+17 Tip)')
    expect(markup).toContain('43.5 Gwei (+17.5 Tip)')
    expect(markup).toContain('53 Gwei (+18 Tip)')
    expect(markup).toContain('~0.00450 USDC')
    expect(markup).not.toContain('20 Gwei (Base)')
  })

  it('keeps 2 Circle fee levels (MEDIUM / HIGH) in mainnet circle mode', () => {
    const markup = renderToStaticMarkup(
      React.createElement(SpeedFeeSelector, {
        selectedTier: 'standard',
        onSelectTier: () => {},
        context: 'swap',
        mainnetPriority: 'circle',
        sourceNetwork: { key: 'Arc', name: 'Arc Mainnet' },
      })
    )

    expect(markup).toContain('MEDIUM')
    expect(markup).toContain('HIGH')
    expect(markup).not.toContain('>LOW<')
    expect(markup).not.toContain('Turbo')
  })

  it('reports sponsored gas for passkey and Circle feeLevel for UCW in Testnet swap breakdown', () => {
    const baseParams = {
      estimatedOutput: '99.5',
      rate: '0.995000',
      isEstimating: false,
      fromChain: 'Arc_Testnet',
      tokenIn: 'USDC',
      tokenOut: 'EURC',
      stopLimit: '99.0',
      slippageTolerance: 0.005,
      amountIn: '100',
      quoteFees: [],
      rawPlatformFeeNum: 0,
      platformFeeEnabled: false,
      platformFeeAmount: null,
      platformFeePercent: 'Free',
      speedTier: 'turbo' as const,
    }

    const passkeyRows = buildSwapBreakdown({ ...baseParams, authSource: 'passkey' })
    expect(passkeyRows.find((r) => r.label === 'Network Fee')?.value).toBe('0.00 USDC (Sponsored)')
    expect(passkeyRows.find((r) => r.label === 'Execution Time')?.value).toBe('< 500 ms (Gas Station)')

    const ucwRows = buildSwapBreakdown({ ...baseParams, authSource: 'ucw' })
    expect(ucwRows.find((r) => r.label === 'Network Fee')?.value).toBe('Circle (HIGH)')

    const evmRows = buildSwapBreakdown({ ...baseParams, authSource: 'evm' })
    expect(evmRows.find((r) => r.label === 'Network Fee')?.value).toContain('USDC')
    expect(evmRows.find((r) => r.label === 'Network Fee')?.value).not.toContain('Sponsored')
  })

  it('gates SwapSettingsModal speed priority by session capability in both Testnet and Mainnet views', () => {
    const swapModalSource = readFileSync(resolve(__dirname, '../SwapModal.tsx'), 'utf-8')
    const mainnetViewSource = readFileSync(resolve(__dirname, '../swap/MainnetSwapView.tsx'), 'utf-8')

    expect(swapModalSource).toContain("const supportsSpeedPriority = isArcNativeSwap && authSource !== 'passkey'")
    expect(swapModalSource).toContain("const swapFeeMode = authSource === 'ucw' ? 'circle-testnet' : 'arc-l1'")
    expect(swapModalSource).toContain("badge: 'SPONSORED'")
    expect(swapModalSource).toContain("badge: 'WALLET MANAGED'")

    expect(mainnetViewSource).toContain('enabled: isOpen && showSettings && !ucwActive && canConfigureSpeed')
    expect(mainnetViewSource).toContain("badge: 'EVM REQUIRED'")
  })

  it('preserves 2-decimal custom slippage precision in breakdown and shows bounds notice in SwapSettingsModal', () => {
    const rows = buildSwapBreakdown({
      estimatedOutput: '99.5',
      rate: '0.995000',
      isEstimating: false,
      fromChain: 'Arc_Testnet',
      tokenIn: 'USDC',
      tokenOut: 'EURC',
      stopLimit: '98.25',
      slippageTolerance: 0.0125,
      amountIn: '100',
      quoteFees: [],
      rawPlatformFeeNum: 0,
      platformFeeEnabled: false,
      platformFeeAmount: null,
      platformFeePercent: 'Free',
      speedTier: 'fast',
      authSource: 'evm',
    })
    expect(rows.find((r) => r.label === 'Slippage Tolerance')?.value).toBe('1.25%')

    const settingsSource = readFileSync(resolve(__dirname, '../swap/SwapSettingsModal.tsx'), 'utf-8')
    expect(settingsSource).toContain('Clamped to allowed range')
    expect(settingsSource).toContain('{formattedSlippagePct}%')
  })
})

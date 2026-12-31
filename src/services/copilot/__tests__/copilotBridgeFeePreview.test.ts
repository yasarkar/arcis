import { describe, expect, it, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  estimateLiveSourceGasFee: vi.fn(),
  quoteDirectCctpFee: vi.fn(),
}))

vi.mock('../../bridge/bridgeFeeEstimator', () => ({
  estimateLiveSourceGasFee: mocks.estimateLiveSourceGasFee,
  formatSourceGasAmount: (value: number, symbol: string) => (value < 0.0001 ? `< 0.0001 ${symbol}` : `~${value} ${symbol}`),
  quoteDirectCctpFee: mocks.quoteDirectCctpFee,
}))

vi.mock('../../walletSettingsService', () => ({
  walletSettingsService: { getCopilotSpeedTier: () => 'fast' },
}))

import { attachBridgeFeePreview } from '../copilotBridgeFeePreview'
import { summarizeBridgeFees } from '../../../utils/copilotBridgeFeeSummary'

describe('attachBridgeFeePreview', () => {
  beforeEach(() => vi.clearAllMocks())

  it('attaches live native source gas and CCTP forwarding fee', async () => {
    mocks.estimateLiveSourceGasFee.mockResolvedValue(0.00012)
    mocks.quoteDirectCctpFee.mockResolvedValue('0.05')

    const updated = await attachBridgeFeePreview(
      { type: 'interactive_bridge', title: 'Bridge', data: { amount: 10, fromChain: 'Base Sepolia', toChain: 'Arc Testnet' } },
      'testnet'
    )
    expect(updated.data).toMatchObject({ sourceGasAmount: 0.00012, sourceGasLabel: '~0.00012 ETH', forwardingFeeUsdc: '0.05' })
    expect(mocks.estimateLiveSourceGasFee).toHaveBeenCalledWith({ sourceChain: 'Base_Sepolia', speedTier: 'fast' })
    expect(mocks.quoteDirectCctpFee).toHaveBeenCalledWith('fast', 'Base_Sepolia', 'Arc_Testnet', '10', 'USDC')
  })

  it('leaves fees undefined instead of zero when live quotes fail or amount is invalid', async () => {
    mocks.estimateLiveSourceGasFee.mockRejectedValue(new Error('rpc down'))
    mocks.quoteDirectCctpFee.mockResolvedValue('0.05')

    const updated = await attachBridgeFeePreview(
      { type: 'interactive_bridge', title: 'Bridge', data: { amount: 0, fromChain: 'Arc Testnet', toChain: 'Base Sepolia' } },
      'testnet'
    )
    expect(updated.data?.sourceGasLabel).toBeUndefined()
    expect(updated.data?.forwardingFeeUsdc).toBeUndefined()
    expect(mocks.quoteDirectCctpFee).not.toHaveBeenCalled()
  })

  it('sums same-unit Arc USDC fees and keeps mixed units separate with full breakdown rows', () => {
    const arc = summarizeBridgeFees({
      sourceGasAmount: 0.0108,
      sourceGasLabel: '~0.0108 USDC',
      sourceNativeSymbol: 'USDC',
      forwardingFeeUsdc: '0.05',
      protocolFeeUsdc: 0.1,
      protocolFeeCertain: true,
      hasValidAmount: true,
    })
    expect(arc.totalLabel).toBe('~0.1608 USDC')
    expect(arc.rows).toEqual([
      { label: 'Source Network Fee', value: '~0.0108 USDC' },
      { label: 'Forwarding Fee', value: '0.05 USDC' },
      { label: 'Protocol Fee', value: '+0.10 USDC' },
    ])

    const base = summarizeBridgeFees({
      sourceGasLabel: '~0.00012 ETH',
      sourceNativeSymbol: 'ETH',
      forwardingFeeUsdc: '0.05',
      protocolFeeUsdc: 0.1,
      protocolFeeCertain: true,
      hasValidAmount: true,
    })
    expect(base.totalLabel).toBe('~0.00012 ETH + 0.15 USDC')
    expect(base.rows[0].value).toBe('~0.00012 ETH')
  })
})

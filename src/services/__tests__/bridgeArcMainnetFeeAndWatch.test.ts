import { describe, expect, it, vi } from 'vitest'
import { MAINNET_NETWORKS, TESTNET_NETWORKS } from '../../config/networks/networkRegistry'
import { getArcTokenAsset, watchArcToken } from '../tokenAssetService'

const { getResilientPublicClientMock, resolveArcActualFeeUsdcMock } = vi.hoisted(() => ({
  getResilientPublicClientMock: vi.fn(),
  resolveArcActualFeeUsdcMock: vi.fn(),
}))

vi.mock('../rpc', () => ({
  getResilientPublicClient: getResilientPublicClientMock,
}))

vi.mock('../arcGasService', () => ({
  resolveArcActualFeeUsdc: resolveArcActualFeeUsdcMock,
}))

import { resolveBridgeNetworkFee } from '../bridgeService'

describe('P1-5 Arc Mainnet token watch & network fee resolution', () => {
  it('resolves Mainnet Arc token addresses instead of leaking Testnet contracts', async () => {
    const mainnetEurc = getArcTokenAsset('EURC', 'mainnet')
    expect(mainnetEurc?.address).toBe(MAINNET_NETWORKS.Arc.tokens.EURC)
    expect(mainnetEurc?.address).not.toBe(TESTNET_NETWORKS.Arc_Testnet.tokens.EURC)

    // WETH is not deployed on Arc Mainnet — must return null rather than Testnet WETH.
    if (!MAINNET_NETWORKS.Arc.tokens.WETH) {
      expect(getArcTokenAsset('WETH', 'mainnet')).toBeNull()
    }

    const request = vi.fn().mockResolvedValue(true)
    const added = await watchArcToken('EURC', { request }, true, 'mainnet')
    expect(added).toBe(true)
    expect(request).toHaveBeenCalledWith({
      method: 'wallet_watchAsset',
      params: expect.objectContaining({
        type: 'ERC20',
        options: expect.objectContaining({
          address: MAINNET_NETWORKS.Arc.tokens.EURC,
          symbol: 'EURC',
        }),
      }),
    })
  })

  it('resolves Arc Mainnet network fee via getResilientPublicClient("Arc")', async () => {
    const fakeMainnetClient = { tag: 'arc-mainnet-client' }
    getResilientPublicClientMock.mockReturnValue(fakeMainnetClient)
    resolveArcActualFeeUsdcMock.mockResolvedValue({ feeUsdcExact: '0.00042' })

    const txHash = `0x${'a'.repeat(64)}`
    const fee = await resolveBridgeNetworkFee('Arc', txHash)

    expect(getResilientPublicClientMock).toHaveBeenCalledWith('Arc')
    expect(resolveArcActualFeeUsdcMock).toHaveBeenCalledWith(txHash, fakeMainnetClient)
    expect(fee).toBe('0.00042 USDC')
  })
})

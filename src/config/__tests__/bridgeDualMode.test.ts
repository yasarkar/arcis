import { describe, expect, it } from 'vitest'
import {
  getBridgeGatewaySelectableChainsForMode,
  getBridgeSelectableChainsForMode,
  isBridgeSelectableChain,
} from '../bridgeConfig'
import {
  CCTPX_ELIGIBLE_MAINNET_CHAINS,
  USDC_BRIDGE_MAINNET_CHAINS,
  USDC_EXCLUDED_MAINNET_CHAINS,
  getNonUsdcRoutePartners,
  isBridgeRouteSupported,
} from '../bridgeRouteMatrix'
import { getWalletSupportedChains } from '../networks/walletNetworkResolver'

describe('Phase 4A: Bridge Dual-Mode (Testnet / Mainnet)', () => {
  it('exposes 22 EVM mainnet chains for Direct CCTP and 12 EVM mainnet chains for Gateway', () => {
    const directMainnet = getBridgeSelectableChainsForMode('mainnet')
    const gatewayMainnet = getBridgeGatewaySelectableChainsForMode('mainnet')

    expect(directMainnet).toHaveLength(22)
    expect(directMainnet).toEqual(expect.arrayContaining([...USDC_BRIDGE_MAINNET_CHAINS]))
    expect(directMainnet).not.toContain('Solana')
    expect(directMainnet).not.toContain('Arc_Testnet')

    expect(gatewayMainnet).toHaveLength(12)
    expect(gatewayMainnet).toContain('Arc')
    expect(gatewayMainnet).toContain('Ethereum')
    expect(gatewayMainnet).toContain('Base')
    expect(gatewayMainnet).not.toContain('Solana')
    expect(gatewayMainnet).not.toContain('Arc_Testnet')

    expect(isBridgeSelectableChain('Arc', 'mainnet')).toBe(true)
    expect(isBridgeSelectableChain('Arc_Testnet', 'mainnet')).toBe(false)
    expect(isBridgeSelectableChain('Arc_Testnet', 'testnet')).toBe(true)
    expect(isBridgeSelectableChain('Arc', 'testnet')).toBe(false)
    expect(Object.keys(USDC_EXCLUDED_MAINNET_CHAINS)).toEqual(['Solana', 'Injective', 'Morph', 'Pharos'])
  })

  it('strictly isolates USDC and EURC bridge routes between Testnet and Mainnet', () => {
    // Mainnet USDC pairs
    expect(isBridgeRouteSupported('USDC', 'Arc', 'Base')).toBe(true)
    expect(isBridgeRouteSupported('USDC', 'Ethereum', 'Arbitrum')).toBe(true)
    expect(isBridgeRouteSupported('USDC', 'Arc', 'Arc')).toBe(false)
    // Cross-environment routes must ALWAYS be rejected
    expect(isBridgeRouteSupported('USDC', 'Arc_Testnet', 'Base')).toBe(false)
    expect(isBridgeRouteSupported('USDC', 'Arc', 'Base_Sepolia')).toBe(false)
    expect(isBridgeRouteSupported('EURC', 'Arc', 'Base_Sepolia')).toBe(false)

    // Mainnet EURC routes across the 5 CCTP-X eligible EURC domains (0, 1, 6, 14, 26)
    expect(Object.keys(CCTPX_ELIGIBLE_MAINNET_CHAINS)).toHaveLength(10)
    const arcMainnetEurcPartners = getNonUsdcRoutePartners('EURC', 'Arc')
    expect(arcMainnetEurcPartners.sort()).toEqual(['Avalanche', 'Base', 'Ethereum', 'Ink', 'World_Chain'])
    expect(isBridgeRouteSupported('EURC', 'Arc', 'Base')).toBe(true)
    expect(isBridgeRouteSupported('EURC', 'Arc', 'Arbitrum')).toBe(false)
  })

  it('resolves wallet-supported mainnet chains for Bridge direct and gateway modes', () => {
    const evmDirectSource = getWalletSupportedChains({
      surface: 'bridge',
      authSource: 'evm',
      mode: 'direct',
      side: 'source',
      isTestnet: false,
    })
    expect(evmDirectSource[0]).toBe('Arc')
    expect(evmDirectSource).toHaveLength(22)
    expect(evmDirectSource).not.toContain('Arc_Testnet')

    const evmGatewayDest = getWalletSupportedChains({
      surface: 'bridge',
      authSource: 'evm',
      mode: 'gateway',
      side: 'destination',
      pairedChain: 'Arc',
      token: 'USDC',
      isTestnet: false,
    })
    expect(evmGatewayDest).toHaveLength(11)
    expect(evmGatewayDest).toContain('Ethereum')
    expect(evmGatewayDest).toContain('Base')
    expect(evmGatewayDest).not.toContain('Arc')
    expect(evmGatewayDest).not.toContain('Base_Sepolia')
  })
})

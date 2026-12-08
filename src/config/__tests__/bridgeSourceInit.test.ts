import { describe, expect, it } from 'vitest'
import { baseSepolia } from 'viem/chains'
import { ethereumSepolia } from '../../config/networks/testnetNetworks'
import { getBridgeSelectableChainsForMode, resolveInitialBridgeSourceChain } from '../bridgeConfig'

describe('resolveInitialBridgeSourceChain', () => {
  const testnetUniverse = getBridgeSelectableChainsForMode('testnet')

  it('prefers explicit initialSelectableChain prefill over connected EVM chain', () => {
    const resolved = resolveInitialBridgeSourceChain({
      initialSelectableChain: 'Ethereum_Sepolia',
      authSource: 'evm',
      currentChainId: baseSepolia.id,
      networkMode: 'testnet',
      walletSourceUniverse: testnetUniverse,
      fallbackChainKey: 'Arc_Testnet',
    })

    expect(resolved).toBe('Ethereum_Sepolia')
  })

  it('seeds source chain from connected EVM wallet when no prefill is given', () => {
    const resolved = resolveInitialBridgeSourceChain({
      initialSelectableChain: '',
      authSource: 'evm',
      currentChainId: baseSepolia.id,
      networkMode: 'testnet',
      walletSourceUniverse: testnetUniverse,
      fallbackChainKey: 'Arc_Testnet',
    })

    expect(resolved).toBe('Base_Sepolia')
  })

  it('falls back to Arc_Testnet for non-EVM auth sources or unknown chain IDs', () => {
    expect(
      resolveInitialBridgeSourceChain({
        initialSelectableChain: '',
        authSource: 'ucw',
        currentChainId: ethereumSepolia.id,
        networkMode: 'testnet',
        walletSourceUniverse: testnetUniverse,
        fallbackChainKey: 'Arc_Testnet',
      })
    ).toBe('Arc_Testnet')

    expect(
      resolveInitialBridgeSourceChain({
        initialSelectableChain: '',
        authSource: 'evm',
        currentChainId: 999999999,
        networkMode: 'testnet',
        walletSourceUniverse: testnetUniverse,
        fallbackChainKey: 'Arc_Testnet',
      })
    ).toBe('Arc_Testnet')
  })
})

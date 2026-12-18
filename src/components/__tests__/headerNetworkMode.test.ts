import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('wagmi', () => ({
  useAccount: () => ({ isConnected: false, address: undefined }),
  useSwitchChain: () => ({ switchChain: vi.fn(), chains: [] }),
}))

vi.mock('../../hooks/useMultiChainWallet', () => ({
  useMultiChainWallet: () => ({
    solana: { isConnected: false, address: '', balance: { sol: '0.0000', usdc: '0.00', isLoading: false } },
    disconnectSolana: vi.fn(),
    refreshSolanaBalance: vi.fn(),
    injective: { isConnected: false, address: '' },
    disconnectInjective: vi.fn(),
  }),
}))

vi.mock('../../config/walletConfigStore', () => ({
  requestFullWalletConnect: vi.fn(),
}))

import Header from '../Header'
import { NetworkModeProvider } from '../../context/NetworkModeContext'
import {
  arcMainnet,
  arcTestnet,
  getActiveArcChain,
  getActiveArcKey,
  getArcExplorerUrl,
  getEvmChainIdsForMode,
  getNetworksForMode,
} from '../../config/networks/networkRegistry'

function renderHeader(
  initialMode: 'testnet' | 'mainnet',
  overrides: { isPasskeyConnected?: boolean; activeAuthSource?: 'passkey' | 'ucw' | 'evm' | null } = {}
) {
  return renderToStaticMarkup(
    React.createElement(
      NetworkModeProvider,
      { initialMode },
      React.createElement(Header, {
        activeTab: 'home',
        setActiveTab: vi.fn(),
        walletConnected: Boolean(overrides.isPasskeyConnected),
        walletAddress: overrides.isPasskeyConnected ? '0x0000000000000000000000000000000000001234' : '',
        isUcwConnected: false,
        isPasskeyConnected: Boolean(overrides.isPasskeyConnected),
        mscaAddress: overrides.isPasskeyConnected ? '0x0000000000000000000000000000000000001234' : '',
        activeAuthSource: overrides.activeAuthSource ?? null,
      })
    )
  )
}

describe('Header NetworkMode Switcher', () => {
  it('shows Testnet active, Faucet button, and testnet ArcScan in testnet mode', () => {
    const html = renderHeader('testnet')
    expect(html).toContain('aria-label="Network environment"')
    expect(html).toContain('Testnet')
    expect(html).toContain('Mainnet')
    expect(html).toContain('aria-label="Arc Testnet Faucet"')
    expect(html).toContain('https://testnet.arcscan.app')
  })

  it('hides the Testnet / Mainnet switcher while a Passkey session is active', () => {
    const html = renderHeader('testnet', { isPasskeyConnected: true, activeAuthSource: 'passkey' })
    expect(html).not.toContain('aria-label="Network environment"')
    expect(html).not.toContain('>Mainnet<')
  })

  it('shows Mainnet active, hides Faucet button, and points Explorer to mainnet Arc Explorer in mainnet mode', () => {
    const html = renderHeader('mainnet')
    expect(html).toContain('aria-label="Network environment"')
    expect(html).not.toContain('aria-label="Arc Testnet Faucet"')
    expect(html).toContain('https://explorer.arc.io')
    expect(html).not.toContain('https://testnet.arcscan.app')
  })

  it('resolves mode-specific Arc chain, key, explorer, and EVM chain IDs', () => {
    expect(getActiveArcChain('testnet').id).toBe(arcTestnet.id)
    expect(getActiveArcChain('mainnet').id).toBe(arcMainnet.id)
    expect(getActiveArcKey('testnet')).toBe('Arc_Testnet')
    expect(getActiveArcKey('mainnet')).toBe('Arc')
    expect(getArcExplorerUrl('testnet')).toBe('https://testnet.arcscan.app')
    expect(getArcExplorerUrl('mainnet')).toBe('https://explorer.arc.io')
    expect(getNetworksForMode('testnet').Arc_Testnet).toBeDefined()
    expect(getNetworksForMode('mainnet').Arc).toBeDefined()
    expect(getEvmChainIdsForMode('testnet')).toContain(arcTestnet.id)
    expect(getEvmChainIdsForMode('testnet')).not.toContain(arcMainnet.id)
    expect(getEvmChainIdsForMode('mainnet')).toContain(arcMainnet.id)
    expect(getEvmChainIdsForMode('mainnet')).not.toContain(arcTestnet.id)
  })
})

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

import Header, { WalletNetworkModeOption } from '../Header'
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
  overrides: { isPasskeyConnected?: boolean; activeAuthSource?: 'passkey' | 'ucw' | 'evm' | null; surface?: 'light' | 'dark' } = {}
) {
  return renderToStaticMarkup(
    React.createElement(
      NetworkModeProvider,
      { initialMode },
      React.createElement(Header, {
        surface: overrides.surface,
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
  it('omits top-bar Testnet/Mainnet switcher while showing Faucet and testnet ArcScan in testnet mode', () => {
    const html = renderHeader('testnet')
    expect(html).not.toContain('aria-label="Network environment"')
    expect(html).not.toContain('>Testnet<')
    expect(html).not.toContain('>Mainnet<')
    expect(html).toContain('aria-label="Faucet — Arc Testnet"')
    expect(html).toContain('https://testnet.arcscan.app')
  })

  it('keeps Testnet/Mainnet switcher hidden while a Passkey session is active', () => {
    const html = renderHeader('testnet', { isPasskeyConnected: true, activeAuthSource: 'passkey' })
    expect(html).not.toContain('aria-label="Network environment"')
    expect(html).not.toContain('>Mainnet<')
  })

  it('hides Faucet button and points Explorer to mainnet Arc Explorer in mainnet mode without top-bar mode labels', () => {
    const html = renderHeader('mainnet')
    expect(html).not.toContain('aria-label="Network environment"')
    expect(html).not.toContain('>Mainnet<')
    expect(html).not.toContain('aria-label="Faucet — Arc Testnet"')
    expect(html).toContain('https://explorer.arc.io')
    expect(html).not.toContain('https://testnet.arcscan.app')
  })

  it('renders WalletNetworkModeOption action label without toggle switch for Testnet and Mainnet states', () => {
    const testnetHtml = renderToStaticMarkup(
      React.createElement(WalletNetworkModeOption, { isTestnet: true, onToggle: vi.fn() })
    )
    expect(testnetHtml).not.toContain('role="switch"')
    expect(testnetHtml).not.toContain('aria-checked')
    expect(testnetHtml).toContain('Switch to Mainnet')
    expect(testnetHtml).not.toContain('Testnet Mode')

    const mainnetHtml = renderToStaticMarkup(
      React.createElement(WalletNetworkModeOption, { isTestnet: false, onToggle: vi.fn() })
    )
    expect(mainnetHtml).not.toContain('role="switch"')
    expect(mainnetHtml).not.toContain('aria-checked')
    expect(mainnetHtml).toContain('Switch to Testnet')
    expect(mainnetHtml).not.toContain('Testnet Mode')
  })

  it('uses a non-overlapping 3-column grid, symmetric icon-only quick links, and safe mobile nav centering on light surface', () => {
    const testnetHtml = renderHeader('testnet', { surface: 'light' })
    expect(testnetHtml).toContain('grid-cols-[auto_1fr_auto]')
    expect(testnetHtml).toContain('col-start-3 justify-self-end')
    expect(testnetHtml).not.toContain('left-1/2')
    expect(testnetHtml).toContain('title="Faucet — Arc Testnet"')
    expect(testnetHtml).toContain('title="Explorer — ArcScan"')
    expect(testnetHtml).not.toContain('>Faucet<')
    expect(testnetHtml).not.toContain('>Explorer<')
    expect(testnetHtml).toContain('w-max mx-auto items-center gap-1')
    expect(testnetHtml).not.toContain('sm:justify-center')

    const mainnetHtml = renderHeader('mainnet', { surface: 'light' })
    expect(mainnetHtml).toContain('title="Explorer — Arc Explorer"')
    expect(mainnetHtml).not.toContain('title="Faucet — Arc Testnet"')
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

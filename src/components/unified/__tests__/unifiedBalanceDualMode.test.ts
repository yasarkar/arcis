import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('wagmi', () => ({
  useAccount: () => ({ isConnected: false, address: undefined, chainId: undefined }),
}))

import UnifiedBalance from '../../UnifiedBalance'
import { NetworkModeProvider } from '../../../context/NetworkModeContext'
import { gatewayBalancesQueryKey, gatewayPoolIdForMode } from '../../../hooks/useGatewayBalance'
import { walletTestnetBalancesQueryKey } from '../../../hooks/useWalletTestnetBalances'
import { getWalletSupportedChains } from '../../../config/networks/walletNetworkResolver'
import { getGatewayDomainsForMode, getGatewaySupportedNetworks } from '../../../config/gatewayConfig'

const TEST_WALLET = '0xAbCd000000000000000000000000000000001234'

function renderUnifiedBalance(initialMode: 'testnet' | 'mainnet') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  queryClient.setQueryData(gatewayBalancesQueryKey(TEST_WALLET, initialMode), {
    balances: [],
    totalBalance: '0.00',
    pendingDelta: 0,
    pendingByChain: {},
  })
  return renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(
        NetworkModeProvider,
        { initialMode },
        React.createElement(UnifiedBalance, {
          walletConnected: true,
          connectedAddress: TEST_WALLET,
          activeAuthSource: 'evm',
        })
      )
    )
  )
}

describe('UnifiedBalance Dual-Mode (Testnet / Mainnet) Integration', () => {
  it('renders Testnet mode badge, 13 testnet networks, and testnet chain rows', () => {
    const html = renderUnifiedBalance('testnet')
    expect(html).toContain('Testnet')
    expect(html).toContain('13 testnet networks via Circle Gateway')
    expect(html).toContain('Arc Testnet')
    expect(html).toContain('Ethereum Sepolia')
    expect(html).toContain('Base Sepolia')
  })

  it('renders Mainnet mode badge, 13 mainnet networks, and mainnet chain rows without testnet leakage', () => {
    const html = renderUnifiedBalance('mainnet')
    expect(html).toContain('Mainnet')
    expect(html).toContain('13 mainnet networks via Circle Gateway')
    expect(html).toContain('Ethereum')
    expect(html).toContain('Arbitrum One')
    expect(html).not.toContain('Ethereum Sepolia')
    expect(html).not.toContain('Base Sepolia')
  })

  it('isolates query keys, optimistic delta pools, Gateway domains, and deposit chains by mode', () => {
    const addr = '0xAbCd000000000000000000000000000000001234'
    expect(gatewayBalancesQueryKey(addr, 'testnet')).toEqual(['gatewayBalances', addr.toLowerCase()])
    expect(gatewayBalancesQueryKey(addr, 'mainnet')).toEqual(['gatewayBalances', 'mainnet', addr.toLowerCase()])
    expect(walletTestnetBalancesQueryKey(addr, ['USDC'], 'testnet')).toEqual([
      'walletTestnetBalances',
      addr.toLowerCase(),
      'USDC',
    ])
    expect(walletTestnetBalancesQueryKey(addr, ['USDC'], 'mainnet')).toEqual([
      'walletTestnetBalances',
      'mainnet',
      addr.toLowerCase(),
      'USDC',
    ])
    expect(gatewayPoolIdForMode('testnet')).not.toBe(gatewayPoolIdForMode('mainnet'))

    expect(getGatewaySupportedNetworks('testnet')).toHaveLength(13)
    expect(getGatewaySupportedNetworks('mainnet')).toHaveLength(13)
    expect(getGatewayDomainsForMode('mainnet').Arc).toBe(26)
    expect(getGatewayDomainsForMode('mainnet').Ethereum).toBe(0)

    const mainnetDepositChains = getWalletSupportedChains({
      surface: 'deposit',
      authSource: 'evm',
      mode: 'gateway',
      isTestnet: false,
    })
    expect(mainnetDepositChains[0]).toBe('Arc')
    expect(mainnetDepositChains).toHaveLength(12)
    expect(mainnetDepositChains).not.toContain('Solana')
    expect(mainnetDepositChains).not.toContain('Arc_Testnet')
  })
})

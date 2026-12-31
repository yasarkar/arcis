import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('wagmi', () => ({
  useAccount: () => ({ isConnected: false, address: undefined, chainId: undefined }),
}))

import UnifiedBalance, { buildSolanaRecoveryBroadcastDetails } from '../../UnifiedBalance'
import { BroadcastCard } from '../../BroadcastNotification'
import { NetworkModeProvider } from '../../../context/NetworkModeContext'
import { gatewayBalancesQueryKey, gatewayPoolIdForMode } from '../../../hooks/useGatewayBalance'
import { walletTestnetBalancesQueryKey } from '../../../hooks/useWalletTestnetBalances'
import { getWalletSupportedChains } from '../../../config/networks/walletNetworkResolver'
import { getGatewayDomainsForMode, getGatewaySupportedChainsForMode, getGatewaySupportedNetworks } from '../../../config/gatewayConfig'
import { isSolanaChain } from '../../../config/chainMeta'
import { MAINNET_NETWORKS } from '../../../config/networks/networkRegistry'
import { prefetchEssentialWalletData } from '../../../services/prefetchCoordinator'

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
  it('renders 13 testnet networks and testnet chain rows without a cosmetic mode badge', () => {
    const html = renderUnifiedBalance('testnet')
    expect(html).not.toContain('>Testnet<')
    expect(html).toContain('>13<')
    expect(html).not.toContain('13 networks via Circle Gateway')
    expect(html).not.toContain('Total spendable balance')
    expect(html).toContain('Arc Testnet')
    expect(html).toContain('Ethereum Sepolia')
    expect(html).toContain('Base Sepolia')
  })

  it('renders 13 mainnet networks and mainnet chain rows without a cosmetic mode badge or testnet leakage', () => {
    const html = renderUnifiedBalance('mainnet')
    expect(html).not.toContain('>Mainnet<')
    expect(html).toContain('>13<')
    expect(html).not.toContain('13 networks via Circle Gateway')
    expect(html).not.toContain('Total spendable balance')
    expect(html).toContain('Ethereum')
    expect(html).toContain('Arbitrum One')
    expect(html).not.toContain('Ethereum Sepolia')
    expect(html).not.toContain('Base Sepolia')
    // Arc Mainnet must be prioritized ahead of Arbitrum One when all balances are 0
    expect(html.indexOf('>Arc<')).toBeGreaterThan(-1)
    expect(html.indexOf('>Arc<')).toBeLessThan(html.indexOf('>Arbitrum One<'))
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

    // Chain-scoped wallet balance query keys stay deterministic regardless of input order
    expect(walletTestnetBalancesQueryKey(addr, ['USDC'], 'mainnet', ['Base', 'Arc'])).toEqual(
      walletTestnetBalancesQueryKey(addr, ['USDC'], 'mainnet', ['Arc', 'Base', 'Arc'])
    )
  })

  it('prefetches mainnet Gateway and Gateway-EVM-scoped wallet balance keys when mode is mainnet', async () => {
    const prefetchedKeys: unknown[] = []
    const stubQueryClient = {
      prefetchQuery: vi.fn(async (opts: { queryKey: unknown }) => {
        prefetchedKeys.push(opts.queryKey)
      }),
    } as any

    await prefetchEssentialWalletData(stubQueryClient, TEST_WALLET, 'mainnet')

    const expectedGatewayEvm = getGatewaySupportedChainsForMode('mainnet').filter((c) => !isSolanaChain(c))
    expect(prefetchedKeys).toContainEqual(gatewayBalancesQueryKey(TEST_WALLET, 'mainnet'))
    expect(prefetchedKeys).toContainEqual(
      walletTestnetBalancesQueryKey(TEST_WALLET, ['USDC'], 'mainnet', expectedGatewayEvm)
    )
    expect(prefetchedKeys).not.toContainEqual(gatewayBalancesQueryKey(TEST_WALLET, 'testnet'))
  })

  it('uses verified live Arc Mainnet RPC fallbacks without dead rpc.arc.io URLs', () => {
    const arcRpcUrls = [
      MAINNET_NETWORKS.Arc.rpcUrls.primary,
      ...MAINNET_NETWORKS.Arc.rpcUrls.fallbacks,
    ]
    expect(arcRpcUrls).toContain('https://rpc.mainnet.arc.io')
    expect(arcRpcUrls).toContain('https://rpc.blockdaemon.mainnet.arc.io')
    expect(arcRpcUrls).toContain('https://rpc.drpc.mainnet.arc.io')
    expect(arcRpcUrls).toContain('https://rpc.quicknode.mainnet.arc.io')
    expect(arcRpcUrls).not.toContain('https://rpc.arc.io')
    expect(arcRpcUrls).not.toContain('https://rpc.arc.network')
  })

  it('shows a Passkey Testnet-only notice on Mainnet when Passkey is paused', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          NetworkModeProvider,
          { initialMode: 'mainnet' },
          React.createElement(UnifiedBalance, {
            walletConnected: false,
            connectedAddress: '',
            activeAuthSource: null,
            hasPausedTestnetWallet: true,
          })
        )
      )
    )
    expect(html).toContain('Passkey wallets are currently Testnet-only')
    expect(html).toContain('Circle Email wallet')
    expect(html).toContain('Solflare')
  })

  it('renders active Mainnet Unified Balance for a connected Circle UCW wallet without Testnet-only warnings', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    queryClient.setQueryData(gatewayBalancesQueryKey(TEST_WALLET, 'mainnet'), {
      balances: [],
      totalBalance: '0.00',
      pendingDelta: 0,
      pendingByChain: {},
    })
    const html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          NetworkModeProvider,
          { initialMode: 'mainnet' },
          React.createElement(UnifiedBalance, {
            walletConnected: true,
            connectedAddress: TEST_WALLET,
            activeAuthSource: 'ucw',
            hasPausedTestnetWallet: false,
          })
        )
      )
    )
    expect(html).not.toContain('>Mainnet<')
    expect(html).toContain('>13<')
    expect(html).not.toContain('13 networks via Circle Gateway')
    expect(html).toContain('Deposit')
    expect(html).not.toContain('Testnet-only')
  })

  it('builds Solana trustless recovery broadcast details and renders Solana explorer links per mode', () => {
    const solAddress = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
    const solSig = '5J7X8n4vZ1q2W3e4R5t6Y7u8I9o0P1a2S3d4F5g6H7j8K9L1m2N3p4Q5r6S7t8U9v'

    const mainnetDetails = buildSolanaRecoveryBroadcastDetails({
      mode: 'mainnet',
      recipient: solAddress,
      amount: '42.50',
      memo: 'Activation slot: 318004120',
      txHash: solSig,
      explorerUrl: `https://explorer.solana.com/tx/${solSig}`,
    })
    expect(mainnetDetails.network).toBe('Solana')
    expect(mainnetDetails.networkMode).toBe('mainnet')

    const testnetDetails = buildSolanaRecoveryBroadcastDetails({
      mode: 'testnet',
      recipient: solAddress,
      amount: '15.00',
    })
    expect(testnetDetails.network).toBe('Solana_Devnet')

    const html = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'mainnet' },
        React.createElement(BroadcastCard, {
          broadcast: {
            id: 'sol-recovery',
            type: 'send',
            title: 'Solana Recovery Initiated',
            status: 'success',
            badgeText: 'Confirmed',
            details: mainnetDetails,
          },
          onRemove: () => {},
        })
      )
    )
    expect(html).toContain('Solana')
    expect(html).toContain('42.5')
    expect(html).toContain(`https://explorer.solana.com/address/${solAddress}`)
    expect(html).toContain(`https://explorer.solana.com/tx/${solSig}`)
    expect(html).toContain('Activation slot: 318004120')
  })
})

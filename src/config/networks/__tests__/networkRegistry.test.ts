import { describe, it, expect, vi } from 'vitest'
import { AppKit } from '@circle-fin/app-kit'
import { isAddress } from 'viem'
import {
  TESTNET_NETWORKS,
  MAINNET_NETWORKS,
  ALL_NETWORKS,
  getNetwork,
  getNetworkByChainId,
  getNetworkByCircleBlockchain,
  getNetworksByCapability,
  supportsCapability,
  getNetworksByAdapter,
  supportsAdapter,
  getNetworkAdapters,
  getNetworkShortName,
  getNetworkCapabilities,
  getExplorerTxUrl,
  getExplorerAddressUrl,
  getExplorerName,
  resolveNetworkKey,
  createNetworkTransport,
  CIRCLE_ENDPOINTS,
  CCTP_CONTRACTS,
  getCctpContractsForChain,
  GATEWAY_CONTRACTS,
  CIRCLE_FAUCET_CHAIN_KEYS,
} from '../networkRegistry'
import { SUPPORTED_SEND_CHAINS } from '../../sendConfig'
import { X402_NETWORKS } from '../../x402/schemes'
import { resolveChainAndFallbacks } from '../../../services/rpc/resilientRpcService'

describe('Centralized Master Network Registry', () => {
  describe('Data Integrity & Schema Completeness', () => {
    it('defines shortName, capabilities, adapters, and ui for every testnet network', () => {
      for (const [key, net] of Object.entries(TESTNET_NETWORKS)) {
        expect(net.key).toBe(key)
        expect(net.name).toBeTruthy()
        expect(net.shortName).toBeTruthy()
        expect(typeof net.shortName).toBe('string')
        expect(net.shortName.length).toBeGreaterThanOrEqual(2)
        expect(net.chainId).toBeGreaterThan(0)
        expect(net.testnet).toBe(true)
        expect(net.capabilities).toBeDefined()
        expect(typeof net.capabilities.send).toBe('boolean')
        expect(typeof net.capabilities.bridge).toBe('boolean')
        expect(typeof net.capabilities.swap).toBe('boolean')
        expect(typeof net.capabilities.gateway).toBe('boolean')
        expect(typeof net.capabilities.ucw).toBe('boolean')
        expect(net.adapters).toBeDefined()
        expect(typeof net.adapters.viem).toBe('boolean')
        expect(typeof net.adapters.ethers).toBe('boolean')
        expect(typeof net.adapters.circleWallets).toBe('boolean')
        expect(typeof net.adapters.solana).toBe('boolean')
        expect(net.ui).toBeDefined()
        expect(net.ui.iconId).toBeTruthy()
        expect(net.rpcUrls?.primary).toBeTruthy()
        expect(net.viemChain?.id).toBe(net.chainId)
      }
    })

    it('defines shortName, capabilities, adapters, and ui for every mainnet network', () => {
      for (const [key, net] of Object.entries(MAINNET_NETWORKS)) {
        expect(net.key).toBe(key)
        expect(net.name).toBeTruthy()
        expect(net.shortName).toBeTruthy()
        expect(net.chainId).toBeGreaterThan(0)
        expect(net.testnet).toBe(false)
        expect(net.capabilities).toBeDefined()
        expect(typeof net.capabilities.send).toBe('boolean')
        expect(typeof net.capabilities.swap).toBe('boolean')
        expect(net.adapters).toBeDefined()
        expect(typeof net.adapters.viem).toBe('boolean')
        expect(typeof net.adapters.ethers).toBe('boolean')
        expect(typeof net.adapters.circleWallets).toBe('boolean')
        expect(typeof net.adapters.solana).toBe('boolean')
        expect(net.ui).toBeDefined()
        expect(net.ui.iconId).toBeTruthy()
        expect(net.viemChain?.id).toBe(net.chainId)
      }
    })

    it('provides at least 2 fallback RPCs for every Gateway EVM mainnet network', () => {
      const gatewayMainnetEvm = getNetworksByCapability('unifiedBalance', false).filter(
        (net) => !net.ui.isSolana
      )
      expect(gatewayMainnetEvm).toHaveLength(12)
      for (const net of gatewayMainnetEvm) {
        expect(net.rpcUrls.primary).toBeTruthy()
        expect(net.rpcUrls.fallbacks.length).toBeGreaterThanOrEqual(2)
      }
    })

    it('contains all 26 testnet networks matching official Arc documentation', () => {
      const expectedKeys = [
        'Arc_Testnet',
        'Ethereum_Sepolia',
        'Base_Sepolia',
        'Arbitrum_Sepolia',
        'Optimism_Sepolia',
        'Polygon_Amoy_Testnet',
        'Avalanche_Fuji',
        'HyperEVM_Testnet',
        'Sei_Testnet',
        'Sonic_Testnet',
        'Unichain_Sepolia',
        'World_Chain_Sepolia',
        'Solana_Devnet',
        'Monad_Testnet',
        'Ink_Testnet',
        'Linea_Sepolia',
        'Plume_Testnet',
        'Injective_Testnet',
        'XDC_Apothem',
        'Codex_Testnet',
        'Cronos_Testnet',
        'Edge_Testnet',
        'Morph_Testnet',
        'Pharos_Testnet',
        'Plasma_Testnet',
        'X_Layer_Testnet',
      ]

      expect(Object.keys(TESTNET_NETWORKS).length).toBe(26)
      for (const key of expectedKeys) {
        expect(TESTNET_NETWORKS[key]).toBeDefined()
        expect(TESTNET_NETWORKS[key].key).toBe(key)
      }
    })
  })

  describe('Capabilities Matrix', () => {
    it('correctly isolates swap capability on testnet to Arc Testnet', () => {
      const testnetSwapChains = getNetworksByCapability('swap', true)
      expect(testnetSwapChains.map((n) => n.key)).toEqual(['Arc_Testnet'])

      expect(supportsCapability('Arc_Testnet', 'swap')).toBe(true)
      expect(supportsCapability('Ethereum_Sepolia', 'swap')).toBe(false)
      expect(supportsCapability('Base_Sepolia', 'swap')).toBe(false)
      expect(supportsCapability('Monad_Testnet', 'swap')).toBe(false)
    })

    it('marks onramp, earn, and borrow on Arc network', () => {
      expect(supportsCapability('Arc_Testnet', 'onramp')).toBe(true)
      expect(supportsCapability('Arc_Testnet', 'earn')).toBe(true)
      expect(supportsCapability('Arc_Testnet', 'borrow')).toBe(true)
      expect(supportsCapability('Ethereum_Sepolia', 'onramp')).toBe(false)
    })

    it('filters send-capable networks', () => {
      const sendNetworks = getNetworksByCapability('send', true)
      expect(sendNetworks.length).toBe(26)
      expect(sendNetworks.some((n) => n.key === 'Solana_Devnet')).toBe(true)
      expect(supportsCapability('Arc_Testnet', 'send')).toBe(true)
      expect(supportsCapability('Monad_Testnet', 'send')).toBe(true)
      expect(supportsCapability('Codex_Testnet', 'send')).toBe(true)
      expect(supportsCapability('Plasma_Testnet', 'send')).toBe(true)
      expect(supportsCapability('Solana_Devnet', 'send')).toBe(true)
    })

    it('filters gateway and unifiedBalance capable networks (13 chains)', () => {
      const gatewayNetworks = getNetworksByCapability('gateway', true)
      const unifiedNetworks = getNetworksByCapability('unifiedBalance', true)
      // Gateway & Unified Balance are strictly available on the 13 official gateway testnet domains
      expect(gatewayNetworks.length).toBe(13)
      expect(unifiedNetworks.length).toBe(13)
      expect(gatewayNetworks.some((n) => n.key === 'Arc_Testnet')).toBe(true)
      expect(gatewayNetworks.some((n) => n.key === 'Ethereum_Sepolia')).toBe(true)
      expect(gatewayNetworks.some((n) => n.key === 'Solana_Devnet')).toBe(true)
      expect(gatewayNetworks.some((n) => n.key === 'Codex_Testnet')).toBe(false)
      expect(gatewayNetworks.some((n) => n.key === 'Plasma_Testnet')).toBe(false)
    })

    it('filters ucw-capable networks aligned with Circle UCW SDK', () => {
      const ucwNetworks = getNetworksByCapability('ucw', true)
      expect(ucwNetworks.some((n) => n.key === 'Arc_Testnet')).toBe(true)
      expect(ucwNetworks.some((n) => n.key === 'Base_Sepolia')).toBe(true)
      expect(ucwNetworks.some((n) => n.key === 'Unichain_Sepolia')).toBe(true)
      expect(ucwNetworks.some((n) => n.key === 'Monad_Testnet')).toBe(true)
      expect(ucwNetworks.some((n) => n.key === 'Cronos_Testnet')).toBe(false)
      expect(ucwNetworks.some((n) => n.key === 'Plasma_Testnet')).toBe(false)
      expect(ucwNetworks.some((n) => n.key === 'Ink_Testnet')).toBe(false)
    })
  })

  describe('Adapters Matrix', () => {
    it('accurately resolves Circle Wallets adapter support', () => {
      const circleWalletChains = getNetworksByAdapter('circleWallets', true)
      const expectedCircleWalletChains = [
        'Arc_Testnet',
        'Ethereum_Sepolia',
        'Base_Sepolia',
        'Arbitrum_Sepolia',
        'Optimism_Sepolia',
        'Polygon_Amoy_Testnet',
        'Avalanche_Fuji',
        'Unichain_Sepolia',
        'Solana_Devnet',
        'Monad_Testnet',
      ]

      expect(circleWalletChains.length).toBe(10)
      for (const k of expectedCircleWalletChains) {
        expect(supportsAdapter(k, 'circleWallets')).toBe(true)
      }
      expect(supportsAdapter('Codex_Testnet', 'circleWallets')).toBe(false)
      expect(supportsAdapter('Cronos_Testnet', 'circleWallets')).toBe(false)
      expect(supportsAdapter('Plasma_Testnet', 'circleWallets')).toBe(false)
    })

    it('accurately resolves Viem and Ethers adapter support across all EVM chains', () => {
      const viemChains = getNetworksByAdapter('viem', true)
      const ethersChains = getNetworksByAdapter('ethers', true)
      expect(viemChains.length).toBe(25)
      expect(ethersChains.length).toBe(25)
      expect(supportsAdapter('Solana_Devnet', 'viem')).toBe(false)
      expect(supportsAdapter('Solana_Devnet', 'ethers')).toBe(false)
      expect(supportsAdapter('Codex_Testnet', 'viem')).toBe(true)
      expect(supportsAdapter('X_Layer_Testnet', 'ethers')).toBe(true)
    })

    it('accurately isolates Solana adapter to Solana networks', () => {
      const solanaChains = getNetworksByAdapter('solana', true)
      expect(solanaChains.map((c) => c.key)).toEqual(['Solana_Devnet'])
      expect(supportsAdapter('Solana_Devnet', 'solana')).toBe(true)
      expect(supportsAdapter('Arc_Testnet', 'solana')).toBe(false)
    })

    it('retrieves full adapters configuration object', () => {
      const arcAdapters = getNetworkAdapters('Arc_Testnet')
      expect(arcAdapters).toEqual({
        viem: true,
        ethers: true,
        circleWallets: true,
        solana: false,
      })
    })
  })

  describe('Runtime Helpers', () => {
    it('retrieves shortName accurately', () => {
      expect(getNetworkShortName('Arc_Testnet')).toBe('ARC')
      expect(getNetworkShortName('Ethereum_Sepolia')).toBe('ETH')
      expect(getNetworkShortName('Base_Sepolia')).toBe('BASE')
      expect(getNetworkShortName('Monad_Testnet')).toBe('MON')
      expect(getNetworkShortName('Ink_Testnet')).toBe('INK')
      expect(getNetworkShortName('Linea_Sepolia')).toBe('LINEA')
      expect(getNetworkShortName('Plume_Testnet')).toBe('PLUME')
      expect(getNetworkShortName('Injective_Testnet')).toBe('INJ')
      expect(getNetworkShortName('XDC_Apothem')).toBe('XDC')
      expect(getNetworkShortName('Codex_Testnet')).toBe('CDX')
      expect(getNetworkShortName('Cronos_Testnet')).toBe('CRO')
      expect(getNetworkShortName('Edge_Testnet')).toBe('EDGE')
      expect(getNetworkShortName('Morph_Testnet')).toBe('MORPH')
      expect(getNetworkShortName('Pharos_Testnet')).toBe('PHAROS')
      expect(getNetworkShortName('Plasma_Testnet')).toBe('PLASM')
      expect(getNetworkShortName('X_Layer_Testnet')).toBe('XLAYER')
    })

    it('retrieves network by numeric chain ID', () => {
      expect(getNetworkByChainId(5042002)?.key).toBe('Arc_Testnet')
      expect(getNetworkByChainId(11155111)?.key).toBe('Ethereum_Sepolia')
      expect(getNetworkByChainId(84532)?.key).toBe('Base_Sepolia')
      expect(getNetworkByChainId(812242)?.key).toBe('Codex_Testnet')
      expect(getNetworkByChainId(338)?.key).toBe('Cronos_Testnet')
      expect(getNetworkByChainId(33431)?.key).toBe('Edge_Testnet')
      expect(getNetworkByChainId(2910)?.key).toBe('Morph_Testnet')
      expect(getNetworkByChainId(688689)?.key).toBe('Pharos_Testnet')
      expect(getNetworkByChainId(9746)?.key).toBe('Plasma_Testnet')
      expect(getNetworkByChainId(1952)?.key).toBe('X_Layer_Testnet')
    })

    it('safely handles non-existent or undefined chain queries', () => {
      expect(getNetwork('')).toBeUndefined()
      expect(getNetwork(undefined)).toBeUndefined()
      expect(getNetwork('Unknown_Chain_12345')).toBeUndefined()
      expect(supportsCapability(undefined, 'send')).toBe(false)
      expect(supportsCapability('NonExistent', 'send')).toBe(false)
      expect(supportsAdapter(undefined, 'viem')).toBe(false)
      expect(supportsAdapter('NonExistent', 'viem')).toBe(false)
      expect(getNetworkShortName(undefined)).toBe('')
      expect(getNetworkCapabilities(undefined)).toBeUndefined()
      expect(getNetworkAdapters(undefined)).toBeUndefined()
    })

    it('resolves networks by Circle blockchain identifier', () => {
      expect(getNetworkByCircleBlockchain('ARC-TESTNET')?.key).toBe('Arc_Testnet')
      expect(getNetworkByCircleBlockchain('base-sepolia')?.key).toBe('Base_Sepolia')
      expect(getNetworkByCircleBlockchain('MATIC-AMOY')?.tokens.USDC).toBe(
        TESTNET_NETWORKS.Polygon_Amoy_Testnet.tokens.USDC
      )
      expect(getNetworkByCircleBlockchain('UNKNOWN')).toBeUndefined()
    })

    it('formats explorer tx and address URLs cleanly across EVM, Solana, Sei, and Injective', () => {
      expect(getExplorerTxUrl('Arc_Testnet', '0xabc')).toBe('https://testnet.arcscan.app/tx/0xabc')
      expect(getExplorerTxUrl('op-sepolia', '0xabc')).toBe(
        'https://sepolia-optimism.etherscan.io/tx/0xabc'
      )
      // Preserves query params instead of appending `/tx/...` after `?cluster=devnet`
      expect(getExplorerTxUrl('Solana_Devnet', 'sig123')).toBe(
        'https://explorer.solana.com/tx/sig123?cluster=devnet'
      )
      expect(getExplorerAddressUrl('solana', 'SolAddr')).toBe(
        'https://explorer.solana.com/address/SolAddr?cluster=devnet'
      )
      expect(getExplorerTxUrl('Sei_Testnet', '0xsei')).toBe(
        'https://testnet.seiscan.io/tx/0xsei'
      )
      expect(getExplorerTxUrl('Injective_Testnet', '0xinj')).toBe(
        'https://testnet.blockscout.injective.network/tx/0xinj'
      )
      expect(getExplorerAddressUrl('injective', '0xinjaddr')).toBe(
        'https://testnet.blockscout.injective.network/address/0xinjaddr'
      )
      expect(getExplorerAddressUrl('injective', 'inj1abc')).toBe(
        'https://testnet.injscan.com/account/inj1abc'
      )
      expect(getExplorerName('Arc_Testnet')).toBe('ArcScan')
      expect(getExplorerTxUrl('Arc_Testnet', '')).toBe('#')
    })

    it('exposes single-source Circle contracts, endpoints, faucet keys, and aligned CAIP-2 IDs', () => {
      expect(CCTP_CONTRACTS.testnet.tokenMessenger).toMatch(/^0x[a-fA-F0-9]{40}$/)
      expect(GATEWAY_CONTRACTS.testnet.gatewayWallet).toBe(
        TESTNET_NETWORKS.Arc_Testnet.gatewayContracts?.gatewayWallet
      )
      expect(CIRCLE_ENDPOINTS.iris.testnet).toBe('https://iris-api-sandbox.circle.com')
      expect(CIRCLE_FAUCET_CHAIN_KEYS.length).toBe(9)
      expect(X402_NETWORKS.CAIP2_ARC_TESTNET).toBe('eip155:5042002')
      expect(X402_NETWORKS.CAIP2_ARC_MAINNET).toBe('eip155:5042')
      expect(typeof createNetworkTransport('Arc_Testnet')).toBe('function')
    })

    it('pins CCTP_CONTRACTS (testnet and mainnet) to official @circle-fin/app-kit V2 addresses', () => {
      const chains = new AppKit().getSupportedChains('bridge') as any[]
      const arcMainnetSdk = chains.find((c) => c.chain === 'Arc')
      const arcTestnetSdk = chains.find((c) => c.chain === 'Arc_Testnet')

      expect(arcMainnetSdk?.cctp?.contracts?.v2).toBeDefined()
      expect(arcTestnetSdk?.cctp?.contracts?.v2).toBeDefined()

      expect(isAddress(CCTP_CONTRACTS.mainnet.tokenMessenger, { strict: true })).toBe(true)
      expect(isAddress(CCTP_CONTRACTS.mainnet.messageTransmitter, { strict: true })).toBe(true)
      expect(CCTP_CONTRACTS.mainnet.tokenMessenger).toBe(arcMainnetSdk.cctp.contracts.v2.tokenMessenger)
      expect(CCTP_CONTRACTS.mainnet.messageTransmitter).toBe(arcMainnetSdk.cctp.contracts.v2.messageTransmitter)

      expect(isAddress(CCTP_CONTRACTS.testnet.tokenMessenger, { strict: true })).toBe(true)
      expect(isAddress(CCTP_CONTRACTS.testnet.messageTransmitter, { strict: true })).toBe(true)
      expect(CCTP_CONTRACTS.testnet.tokenMessenger).toBe(arcTestnetSdk.cctp.contracts.v2.tokenMessenger)
      expect(CCTP_CONTRACTS.testnet.messageTransmitter).toBe(arcTestnetSdk.cctp.contracts.v2.messageTransmitter)

      // Every EVM chain in MAINNET_NETWORKS and TESTNET_NETWORKS must match SDK v2 contracts
      // (catches non-CREATE2 deployments like Edge Mainnet automatically).
      for (const sdkChain of chains) {
        if (!sdkChain?.chainId || !sdkChain?.cctp?.contracts?.v2) continue
        if (!ALL_NETWORKS[sdkChain.chain]) continue
        const resolved = getCctpContractsForChain(sdkChain.chain)
        expect(isAddress(resolved.tokenMessenger, { strict: true })).toBe(true)
        expect(isAddress(resolved.messageTransmitter, { strict: true })).toBe(true)
        expect(resolved.tokenMessenger.toLowerCase()).toBe(
          String(sdkChain.cctp.contracts.v2.tokenMessenger).toLowerCase()
        )
        expect(resolved.messageTransmitter.toLowerCase()).toBe(
          String(sdkChain.cctp.contracts.v2.messageTransmitter).toLowerCase()
        )
      }

      // Explicit guard on Edge Mainnet's custom non-CREATE2 contracts
      expect(getCctpContractsForChain('Edge')).toEqual({
        tokenMessenger: '0x98706A006bc632Df31CAdFCBD43F38887ce2ca5c',
        messageTransmitter: '0x5b61381Fc9e58E70EfC13a4A97516997019198ee',
      })
    })

    it('resolves newer testnet shorthands and avoids word-boundary false positives', () => {
      expect(resolveNetworkKey('codex')).toBe('Codex_Testnet')
      expect(resolveNetworkKey('cronos')).toBe('Cronos_Testnet')
      expect(resolveNetworkKey('morph')).toBe('Morph_Testnet')
      expect(resolveNetworkKey('pharos')).toBe('Pharos_Testnet')
      expect(resolveNetworkKey('plasma')).toBe('Plasma_Testnet')
      expect(resolveNetworkKey('xlayer')).toBe('X_Layer_Testnet')
      // Substring false positives must not misroute to Ink or Base
      expect(resolveNetworkKey('chainlink')).toBe('Arc_Testnet')
      expect(resolveNetworkKey('coinbase')).toBe('Arc_Testnet')
    })

    it('formats SUPPORTED_SEND_CHAINS explorer templates without breaking query strings', () => {
      const sol = SUPPORTED_SEND_CHAINS.find((c) => c.chain === 'Solana_Devnet')
      const sei = SUPPORTED_SEND_CHAINS.find((c) => c.chain === 'Sei_Testnet')
      expect(sol?.explorerUrl).toBe('https://explorer.solana.com/tx/{hash}?cluster=devnet')
      expect(sei?.explorerUrl).toBe('https://testnet.seiscan.io/tx/{hash}')
    })

    it('contains all 26 Circle/Arc mainnet networks with 13 Gateway chains and mode-aware resolution', () => {
      expect(Object.keys(MAINNET_NETWORKS).length).toBe(26)
      expect(getNetworksByCapability('gateway', false).length).toBe(13)
      expect(getNetworksByCapability('unifiedBalance', false).length).toBe(13)
      expect(getNetworksByCapability('send', false).length).toBe(26)
      expect(getNetworksByAdapter('viem', false).length).toBe(25)
      expect(getNetworksByAdapter('solana', false).map((n) => n.key)).toEqual(['Solana'])
      expect(getNetworksByAdapter('circleWallets', false).length).toBe(10)
      expect(MAINNET_NETWORKS.Arc.chainId).toBe(5042)
      expect(MAINNET_NETWORKS.Arc.gatewayContracts).toEqual(GATEWAY_CONTRACTS.mainnet)
      expect(resolveNetworkKey('base', 'mainnet')).toBe('Base')
      expect(resolveNetworkKey('monad', 'mainnet')).toBe('Monad')
      expect(resolveNetworkKey('xlayer', 'mainnet')).toBe('X_Layer')
      expect(getExplorerTxUrl('arc', '0xabc', 'mainnet')).toBe('https://explorer.arc.io/tx/0xabc')
      expect(getExplorerTxUrl('solana', 'sig123', 'mainnet')).toBe('https://explorer.solana.com/tx/sig123')
      expect(getExplorerAddressUrl('Arbitrum One', '0xaddr', 'mainnet')).toBe('https://arbiscan.io/address/0xaddr')
      expect(getExplorerAddressUrl('OP Mainnet', '0xaddr', 'mainnet')).toBe('https://optimistic.etherscan.io/address/0xaddr')
      expect(getExplorerTxUrl('injective', '0xinj', 'mainnet')).toBe('https://blockscout.injective.network/tx/0xinj')
      expect(getExplorerAddressUrl('injective', 'inj1abc', 'mainnet')).toBe('https://injscan.com/account/inj1abc')

      // Arc Mainnet RPC resolution must stay strictly isolated from Arc Testnet RPCs
      const arcMainResolved = resolveChainAndFallbacks('Arc')
      const arcTestResolved = resolveChainAndFallbacks('Arc_Testnet')
      expect(arcMainResolved.chain.id).toBe(5042)
      expect(arcMainResolved.poolKey).toBe(5042)
      expect(arcMainResolved.rpcUrls.every((u) => !u.includes('testnet'))).toBe(true)
      expect(arcTestResolved.chain.id).toBe(5042002)
      expect(arcTestResolved.poolKey).toBe(5042002)
      expect(arcTestResolved.rpcUrls.some((u) => u.includes('testnet'))).toBe(true)
    })

    it('attaches OP-Stack receipt formatters to custom OP-Stack mainnets so l1Fee parses as bigint', () => {
      for (const key of ['Unichain', 'World_Chain', 'Ink'] as const) {
        const receiptFormatter = MAINNET_NETWORKS[key].viemChain.formatters?.transactionReceipt?.format
        expect(receiptFormatter, `${key} receipt formatter`).toBeTypeOf('function')
        const formatted = receiptFormatter!({ l1Fee: '0x3e8' } as any) as { l1Fee?: bigint | null }
        expect(formatted.l1Fee, `${key} l1Fee`).toBe(1000n)
      }
    })

    it('matches all 26 MAINNET_NETWORKS (chainId, cctpDomain, USDC & EURC addresses) against @circle-fin/app-kit', async () => {
      const { AppKit } = await import('@circle-fin/app-kit')
      const { isAddress } = await import('viem')
      const sdkChains = new AppKit().getSupportedChains('bridge') as any[]
      const sdkByKey = new Map<string, any>(sdkChains.filter((c) => !c.isTestnet).map((c) => [c.chain, c]))

      for (const [key, cfg] of Object.entries(MAINNET_NETWORKS)) {
        const sdk = sdkByKey.get(key)
        expect(sdk, `SDK missing mainnet chain ${key}`).toBeTruthy()
        expect(cfg.cctpDomain, `${key} cctpDomain`).toBe(sdk.cctp?.domain)
        if (sdk.type === 'evm') {
          expect(cfg.chainId, `${key} chainId`).toBe(sdk.chainId)
          const usdcAddr = cfg.tokens.USDC ?? ''
          expect(isAddress(usdcAddr, { strict: true }), `${key} USDC EIP-55`).toBe(true)
          expect(usdcAddr.toLowerCase(), `${key} USDC`).toBe(String(sdk.usdcAddress).toLowerCase())
          if (sdk.eurcAddress && cfg.tokens.EURC) {
            expect(isAddress(cfg.tokens.EURC, { strict: true }), `${key} EURC EIP-55`).toBe(true)
            expect(cfg.tokens.EURC.toLowerCase(), `${key} EURC`).toBe(String(sdk.eurcAddress).toLowerCase())
          }
        }
      }
    })

    it('orders custom Arc Mainnet primary and comma-separated fallback RPCs ahead of public mirrors without duplicates', async () => {
      vi.stubEnv('VITE_ARC_MAINNET_RPC_URL', 'https://arc-mainnet.g.alchemy.com/v2/test-key')
      vi.stubEnv(
        'VITE_ARC_MAINNET_RPC_FALLBACK_URLS',
        'https://my-quicknode.example.com, https://lb.drpc.org/ogrpc?network=arc, https://arc-mainnet.g.alchemy.com/v2/test-key, https://rpc.mainnet.arc.io'
      )
      vi.stubEnv('VITE_SOLANA_MAINNET_RPC_URL', 'https://solana-mainnet.g.alchemy.com/v2/test-key')
      vi.stubEnv(
        'VITE_SOLANA_MAINNET_RPC_FALLBACK_URLS',
        'https://mainnet.helius-rpc.com/?api-key=test, https://solana-rpc.publicnode.com'
      )
      vi.resetModules()
      try {
        const { MAINNET_NETWORKS: freshMainnet } = await import('../mainnetNetworks.js')
        expect(freshMainnet.Arc.rpcUrls.primary).toBe('https://arc-mainnet.g.alchemy.com/v2/test-key')
        expect(freshMainnet.Arc.rpcUrls.fallbacks.slice(0, 3)).toEqual([
          'https://my-quicknode.example.com',
          'https://lb.drpc.org/ogrpc?network=arc',
          'https://rpc.mainnet.arc.io',
        ])
        // Deduplicated: neither Alchemy nor rpc.mainnet.arc.io appears twice
        const all = [freshMainnet.Arc.rpcUrls.primary, ...freshMainnet.Arc.rpcUrls.fallbacks]
        expect(new Set(all).size).toBe(all.length)

        expect(freshMainnet.Solana.rpcUrls.primary).toBe('https://solana-mainnet.g.alchemy.com/v2/test-key')
        expect(freshMainnet.Solana.rpcUrls.fallbacks.slice(0, 2)).toEqual([
          'https://mainnet.helius-rpc.com/?api-key=test',
          'https://solana-rpc.publicnode.com',
        ])
        const allSol = [freshMainnet.Solana.rpcUrls.primary, ...freshMainnet.Solana.rpcUrls.fallbacks]
        expect(new Set(allSol).size).toBe(allSol.length)
      } finally {
        vi.unstubAllEnvs()
        vi.resetModules()
      }
    })
  })
})

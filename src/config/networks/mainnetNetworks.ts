// src/config/networks/mainnetNetworks.ts
// Isolated Mainnet Viem Chain Definitions & Master Mainnet Registry (26 Circle/Arc chains).
// Contract addresses, chain IDs, and CCTP/Gateway domains aligned with @circle-fin/app-kit.
import { defineChain } from 'viem'
import {
  arbitrum,
  avalanche,
  base,
  mainnet,
  optimism,
  polygon,
} from 'viem/chains'
import type { NetworkConfig } from './types.js'
import { customArcMainnetRpc, GATEWAY_CONTRACTS, MULTICALL3_CONTRACTS } from './shared.js'

// ─────────────────────────────────────────────────────────────
// 1. CUSTOM MAINNET VIEM CHAIN DEFINITIONS
// ─────────────────────────────────────────────────────────────

export const arcMainnet = defineChain({
  id: 5042,
  name: 'Arc',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: {
    default: {
      http: customArcMainnetRpc
        ? [customArcMainnetRpc, 'https://rpc.mainnet.arc.io', 'https://rpc.arc.io']
        : ['https://rpc.mainnet.arc.io', 'https://rpc.arc.io'],
      webSocket: ['wss://rpc.arc.io'],
    },
    public: {
      http: customArcMainnetRpc
        ? [customArcMainnetRpc, 'https://rpc.mainnet.arc.io', 'https://rpc.arc.io']
        : ['https://rpc.mainnet.arc.io', 'https://rpc.arc.io'],
      webSocket: ['wss://rpc.arc.io'],
    },
  },
  blockExplorers: {
    default: { name: 'ArcScan', url: 'https://arcscan.app' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const hyperEVMMainnet = defineChain({
  id: 999,
  name: 'HyperEVM',
  nativeCurrency: { name: 'Hype', symbol: 'HYPE', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.hyperliquid.xyz/evm'] },
    public: { http: ['https://rpc.hyperliquid.xyz/evm'] },
  },
  blockExplorers: {
    default: { name: 'HyperEVMScan', url: 'https://hyperevmscan.io' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const seiMainnet = defineChain({
  id: 1329,
  name: 'Sei',
  nativeCurrency: { name: 'Sei', symbol: 'SEI', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://evm-rpc.sei-apis.com'] },
    public: { http: ['https://evm-rpc.sei-apis.com'] },
  },
  blockExplorers: {
    default: { name: 'SeiScan', url: 'https://seiscan.io' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const sonicMainnet = defineChain({
  id: 146,
  name: 'Sonic',
  nativeCurrency: { name: 'Sonic', symbol: 'S', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.soniclabs.com'] },
    public: { http: ['https://rpc.soniclabs.com'] },
  },
  blockExplorers: {
    default: { name: 'SonicScan', url: 'https://sonicscan.org' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const unichainMainnet = defineChain({
  id: 130,
  name: 'Unichain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://mainnet.unichain.org'] },
    public: { http: ['https://mainnet.unichain.org'] },
  },
  blockExplorers: {
    default: { name: 'Uniscan', url: 'https://unichain.blockscout.com' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const worldChainMainnet = defineChain({
  id: 480,
  name: 'World Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://worldchain-mainnet.g.alchemy.com/public'] },
    public: { http: ['https://worldchain-mainnet.g.alchemy.com/public'] },
  },
  blockExplorers: {
    default: { name: 'Worldscan', url: 'https://worldscan.org' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const monadMainnet = defineChain({
  id: 143,
  name: 'Monad',
  nativeCurrency: { name: 'Monad', symbol: 'MON', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.monad.xyz'] },
    public: { http: ['https://rpc.monad.xyz'] },
  },
  blockExplorers: {
    default: { name: 'MonadScan', url: 'https://monadscan.com' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const inkMainnet = defineChain({
  id: 57073,
  name: 'Ink',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc-gel.inkonchain.com', 'https://rpc-qnd.inkonchain.com'] },
    public: { http: ['https://rpc-gel.inkonchain.com', 'https://rpc-qnd.inkonchain.com'] },
  },
  blockExplorers: {
    default: { name: 'Ink Explorer', url: 'https://explorer.inkonchain.com' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const lineaMainnet = defineChain({
  id: 59144,
  name: 'Linea',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.linea.build'] },
    public: { http: ['https://rpc.linea.build'] },
  },
  blockExplorers: {
    default: { name: 'LineaScan', url: 'https://lineascan.build' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const plumeMainnet = defineChain({
  id: 98866,
  name: 'Plume',
  nativeCurrency: { name: 'Plume', symbol: 'PLUME', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.plume.org'] },
    public: { http: ['https://rpc.plume.org'] },
  },
  blockExplorers: {
    default: { name: 'Plume Explorer', url: 'https://explorer.plume.org' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const injectiveMainnet = defineChain({
  id: 1776,
  name: 'Injective',
  nativeCurrency: { name: 'Injective', symbol: 'INJ', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://sentry.evm-rpc.injective.network'] },
    public: { http: ['https://sentry.evm-rpc.injective.network'] },
  },
  blockExplorers: {
    default: { name: 'InjScan', url: 'https://injscan.com' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const xdcMainnet = defineChain({
  id: 50,
  name: 'XDC',
  nativeCurrency: { name: 'XDC', symbol: 'XDC', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://erpc.xdcrpc.com', 'https://erpc.xinfin.network'] },
    public: { http: ['https://erpc.xdcrpc.com', 'https://erpc.xinfin.network'] },
  },
  blockExplorers: {
    default: { name: 'XDCScan', url: 'https://xdcscan.io' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const codexMainnet = defineChain({
  id: 81224,
  name: 'Codex',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.codex.xyz'] },
    public: { http: ['https://rpc.codex.xyz'] },
  },
  blockExplorers: {
    default: { name: 'Codex Explorer', url: 'https://explorer.codex.xyz' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const cronosMainnet = defineChain({
  id: 25,
  name: 'Cronos',
  nativeCurrency: { name: 'Cronos', symbol: 'CRO', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://evm.cronos.org'] },
    public: { http: ['https://evm.cronos.org'] },
  },
  blockExplorers: {
    default: { name: 'CronoScan', url: 'https://cronoscan.com' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const edgeMainnet = defineChain({
  id: 3343,
  name: 'Edge',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://edge-mainnet.g.alchemy.com/public'] },
    public: { http: ['https://edge-mainnet.g.alchemy.com/public'] },
  },
  blockExplorers: {
    default: { name: 'Edge Explorer', url: 'https://pro.edgex.exchange/en-US/explorer' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const morphMainnet = defineChain({
  id: 2818,
  name: 'Morph',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.morphl2.io'] },
    public: { http: ['https://rpc.morphl2.io'] },
  },
  blockExplorers: {
    default: { name: 'Morph Explorer', url: 'https://explorer.morph.network' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const pharosMainnet = defineChain({
  id: 1672,
  name: 'Pharos',
  nativeCurrency: { name: 'Pharos', symbol: 'PHAROS', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.pharos.xyz'] },
    public: { http: ['https://rpc.pharos.xyz'] },
  },
  blockExplorers: {
    default: { name: 'Pharos Scan', url: 'https://pharos.socialscan.io' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const plasmaMainnet = defineChain({
  id: 9745,
  name: 'Plasma',
  nativeCurrency: { name: 'Plasma', symbol: 'XPL', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.plasma.to'] },
    public: { http: ['https://rpc.plasma.to'] },
  },
  blockExplorers: {
    default: { name: 'Plasma Scan', url: 'https://plasmascan.to' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const xLayerMainnet = defineChain({
  id: 196,
  name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://xlayerrpc.okx.com'] },
    public: { http: ['https://xlayerrpc.okx.com'] },
  },
  blockExplorers: {
    default: { name: 'OKLink Explorer', url: 'https://www.oklink.com/xlayer' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

const solanaMainnetChain = defineChain({
  id: 999000,
  name: 'Solana',
  nativeCurrency: { name: 'SOL', symbol: 'SOL', decimals: 9 },
  rpcUrls: {
    default: { http: ['https://api.mainnet-beta.solana.com'] },
    public: { http: ['https://api.mainnet-beta.solana.com'] },
  },
  blockExplorers: {
    default: { name: 'Solana Explorer', url: 'https://explorer.solana.com' },
  },
  testnet: false,
})

// ─────────────────────────────────────────────────────────────
// 2. MASTER MAINNET REGISTRY (26 Circle & Arc Mainnet Chains)
// ─────────────────────────────────────────────────────────────

export const MAINNET_NETWORKS: Record<string, NetworkConfig> = {
  // ── 13 Gateway & Unified Balance Mainnet Chains ─────────────
  Arc: {
    key: 'Arc',
    name: 'Arc',
    shortName: 'ARC',
    chainId: arcMainnet.id,
    testnet: false,
    cctpDomain: 26,
    circleBlockchain: 'ARC',
    capabilities: {
      send: true,
      bridge: true,
      swap: true,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      modular: true,
      onramp: true,
      earn: true,
      borrow: true,
      faucet: false,
      privacy: true,
    },
    adapters: { viem: true, ethers: true, circleWallets: true, solana: false },
    nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
    rpcUrls: {
      primary: customArcMainnetRpc || 'https://rpc.mainnet.arc.io',
      fallbacks: ['https://rpc.arc.io', 'https://rpc.arc.network'],
      ws: 'wss://rpc.arc.io',
    },
    blockExplorers: { name: 'ArcScan', url: 'https://arcscan.app' },
    tokens: {
      USDC: '0x3600000000000000000000000000000000000000',
      EURC: '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'arc',
      name: 'Arc',
      color: '#4f7de8',
      gradient: 'linear-gradient(135deg, #9896ff 0%, #6366f1 50%, #3b82f6 100%)',
    },
    viemChain: arcMainnet,
  },

  Ethereum: {
    key: 'Ethereum',
    name: 'Ethereum',
    shortName: 'ETH',
    chainId: mainnet.id,
    testnet: false,
    cctpDomain: 0,
    circleBlockchain: 'ETH',
    capabilities: {
      send: true,
      bridge: true,
      swap: true,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: true, solana: false },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://ethereum-rpc.publicnode.com',
      fallbacks: ['https://eth.llamarpc.com', 'https://1rpc.io/eth'],
    },
    blockExplorers: { name: 'Etherscan', url: 'https://etherscan.io' },
    tokens: {
      USDC: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
      EURC: '0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c',
      WETH: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    },
    tokenDecimals: { USDC: 6, EURC: 6, WETH: 18 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'ethereum',
      name: 'Ethereum',
      color: '#8b5cf6',
      gradient: 'linear-gradient(135deg, #8b5cf6, #7c3aed)',
    },
    viemChain: mainnet,
  },

  Base: {
    key: 'Base',
    name: 'Base',
    shortName: 'BASE',
    chainId: base.id,
    testnet: false,
    cctpDomain: 6,
    circleBlockchain: 'BASE',
    capabilities: {
      send: true,
      bridge: true,
      swap: true,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: true, solana: false },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://mainnet.base.org',
      fallbacks: ['https://base.publicnode.com', 'https://1rpc.io/base'],
    },
    blockExplorers: { name: 'BaseScan', url: 'https://basescan.org' },
    tokens: {
      USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      EURC: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42',
      WETH: '0x4200000000000000000000000000000000000006',
    },
    tokenDecimals: { USDC: 6, EURC: 6, WETH: 18 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'base-sepolia',
      name: 'Base',
      color: '#3b82f6',
      gradient: 'linear-gradient(135deg, #3b82f6, #2563eb)',
    },
    viemChain: base,
  },

  Arbitrum: {
    key: 'Arbitrum',
    name: 'Arbitrum One',
    shortName: 'ARB',
    chainId: arbitrum.id,
    testnet: false,
    cctpDomain: 3,
    circleBlockchain: 'ARB',
    capabilities: {
      send: true,
      bridge: true,
      swap: true,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: true, solana: false },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://arb1.arbitrum.io/rpc',
      fallbacks: ['https://arbitrum.llamarpc.com', 'https://1rpc.io/arb'],
    },
    blockExplorers: { name: 'Arbiscan', url: 'https://arbiscan.io' },
    tokens: {
      USDC: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
      WETH: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    },
    tokenDecimals: { USDC: 6, WETH: 18 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'arbitrum-sepolia',
      name: 'Arbitrum One',
      color: '#22d3ee',
      gradient: 'linear-gradient(135deg, #22d3ee, #06b6d4)',
    },
    viemChain: arbitrum,
  },

  Optimism: {
    key: 'Optimism',
    name: 'OP Mainnet',
    shortName: 'OP',
    chainId: optimism.id,
    testnet: false,
    cctpDomain: 2,
    circleBlockchain: 'OP',
    capabilities: {
      send: true,
      bridge: true,
      swap: true,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: true, solana: false },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://mainnet.optimism.io',
      fallbacks: ['https://optimism.llamarpc.com', 'https://1rpc.io/op'],
    },
    blockExplorers: { name: 'Optimism Explorer', url: 'https://optimistic.etherscan.io' },
    tokens: {
      USDC: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85',
      WETH: '0x4200000000000000000000000000000000000006',
    },
    tokenDecimals: { USDC: 6, WETH: 18 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'optimism-sepolia',
      name: 'OP Mainnet',
      color: '#ef4444',
      gradient: 'linear-gradient(135deg, #ef4444, #dc2626)',
    },
    viemChain: optimism,
  },

  Polygon: {
    key: 'Polygon',
    name: 'Polygon PoS',
    shortName: 'POL',
    chainId: polygon.id,
    testnet: false,
    cctpDomain: 7,
    circleBlockchain: 'MATIC',
    capabilities: {
      send: true,
      bridge: true,
      swap: true,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: true, solana: false },
    nativeCurrency: { name: 'POL', symbol: 'POL', decimals: 18 },
    rpcUrls: {
      primary: 'https://polygon.publicnode.com',
      fallbacks: ['https://polygon-rpc.com', 'https://polygon.drpc.org'],
    },
    blockExplorers: { name: 'PolygonScan', url: 'https://polygonscan.com' },
    tokens: {
      USDC: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
    },
    tokenDecimals: { USDC: 6 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'polygon-amoy',
      name: 'Polygon PoS',
      color: '#a855f7',
      gradient: 'linear-gradient(135deg, #a855f7, #9333ea)',
    },
    viemChain: polygon,
  },

  Avalanche: {
    key: 'Avalanche',
    name: 'Avalanche C-Chain',
    shortName: 'AVAX',
    chainId: avalanche.id,
    testnet: false,
    cctpDomain: 1,
    circleBlockchain: 'AVAX',
    capabilities: {
      send: true,
      bridge: true,
      swap: true,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: true, solana: false },
    nativeCurrency: { name: 'AVAX', symbol: 'AVAX', decimals: 18 },
    rpcUrls: {
      primary: 'https://api.avax.network/ext/bc/C/rpc',
      fallbacks: ['https://avalanche.public-rpc.com', 'https://1rpc.io/avax/c'],
    },
    blockExplorers: { name: 'SnowTrace', url: 'https://snowtrace.io' },
    tokens: {
      USDC: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E',
      EURC: '0xC891EB4cbdEFf6e073e859e987815Ed1505c2ACD',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'avalanche-fuji',
      name: 'Avalanche C-Chain',
      color: '#ef4444',
      gradient: 'linear-gradient(135deg, #ef4444, #dc2626)',
    },
    viemChain: avalanche,
  },

  HyperEVM: {
    key: 'HyperEVM',
    name: 'HyperEVM',
    shortName: 'HYPER',
    chainId: hyperEVMMainnet.id,
    testnet: false,
    cctpDomain: 19,
    circleBlockchain: 'HYPEREVM',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Hype', symbol: 'HYPE', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.hyperliquid.xyz/evm',
      fallbacks: [],
    },
    blockExplorers: { name: 'HyperEVMScan', url: 'https://hyperevmscan.io' },
    tokens: {
      USDC: '0xb88339CB7199b77E23DB6E890353E22632Ba630f',
    },
    tokenDecimals: { USDC: 6 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'hyper-evm',
      name: 'HyperEVM',
      color: '#10b981',
      gradient: 'linear-gradient(135deg, #10b981, #059669)',
    },
    viemChain: hyperEVMMainnet,
  },

  Sei: {
    key: 'Sei',
    name: 'Sei',
    shortName: 'SEI',
    chainId: seiMainnet.id,
    testnet: false,
    cctpDomain: 16,
    circleBlockchain: 'SEI',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Sei', symbol: 'SEI', decimals: 18 },
    rpcUrls: {
      primary: 'https://evm-rpc.sei-apis.com',
      fallbacks: [],
    },
    blockExplorers: { name: 'SeiScan', url: 'https://seiscan.io' },
    tokens: {
      USDC: '0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392',
    },
    tokenDecimals: { USDC: 6 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'sei-network',
      name: 'Sei',
      color: '#eab308',
      gradient: 'linear-gradient(135deg, #eab308, #ca8a04)',
    },
    viemChain: seiMainnet,
  },

  Sonic: {
    key: 'Sonic',
    name: 'Sonic',
    shortName: 'SONIC',
    chainId: sonicMainnet.id,
    testnet: false,
    cctpDomain: 13,
    circleBlockchain: 'SONIC',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Sonic', symbol: 'S', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.soniclabs.com',
      fallbacks: [],
    },
    blockExplorers: { name: 'SonicScan', url: 'https://sonicscan.org' },
    tokens: {
      USDC: '0x29219dd400f2Bf60E5a23d13Be72B486D4038894',
    },
    tokenDecimals: { USDC: 6 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'sonic',
      name: 'Sonic',
      color: '#84cc16',
      gradient: 'linear-gradient(135deg, #84cc16, #65a30d)',
    },
    viemChain: sonicMainnet,
  },

  Unichain: {
    key: 'Unichain',
    name: 'Unichain',
    shortName: 'UNI',
    chainId: unichainMainnet.id,
    testnet: false,
    cctpDomain: 10,
    circleBlockchain: 'UNI',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: true, solana: false },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://mainnet.unichain.org',
      fallbacks: [],
    },
    blockExplorers: { name: 'Uniscan', url: 'https://unichain.blockscout.com' },
    tokens: {
      USDC: '0x078D782b760474a361dDA0AF3839290b0EF57AD6',
    },
    tokenDecimals: { USDC: 6 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'unichain',
      name: 'Unichain',
      color: '#f472b6',
      gradient: 'linear-gradient(135deg, #f472b6, #db2777)',
    },
    viemChain: unichainMainnet,
  },

  World_Chain: {
    key: 'World_Chain',
    name: 'World Chain',
    shortName: 'WLD',
    chainId: worldChainMainnet.id,
    testnet: false,
    cctpDomain: 14,
    circleBlockchain: 'WORLDCHAIN',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://worldchain-mainnet.g.alchemy.com/public',
      fallbacks: [],
    },
    blockExplorers: { name: 'Worldscan', url: 'https://worldscan.org' },
    tokens: {
      USDC: '0x79A02482A880bCE3F13e09Da970dC34db4CD24d1',
      EURC: '0x1C60ba0A0eD1019e8Eb035E6daF4155A5cE2380B',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'world',
      name: 'World Chain',
      color: '#0ea5e9',
      gradient: 'linear-gradient(135deg, #0ea5e9, #0284c7)',
    },
    viemChain: worldChainMainnet,
  },

  Solana: {
    key: 'Solana',
    name: 'Solana',
    shortName: 'SOL',
    chainId: 999000,
    testnet: false,
    cctpDomain: 5,
    circleBlockchain: 'SOL',
    capabilities: {
      send: true,
      bridge: true,
      swap: true,
      gateway: true,
      unifiedBalance: true,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: false, ethers: false, circleWallets: true, solana: true },
    nativeCurrency: { name: 'SOL', symbol: 'SOL', decimals: 9 },
    rpcUrls: {
      primary: 'https://api.mainnet-beta.solana.com',
      fallbacks: ['https://solana-mainnet.rpc.extrnode.com'],
    },
    blockExplorers: { name: 'Solana Explorer', url: 'https://explorer.solana.com' },
    tokens: {
      USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      EURC: 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
    ui: {
      iconId: 'solana',
      name: 'Solana',
      color: '#14b8a6',
      gradient: 'linear-gradient(135deg, #14b8a6, #0d9488)',
      isSolana: true,
    },
    viemChain: solanaMainnetChain,
  },

  // ── 13 Additional CCTP v2 Mainnet Chains ────────────────────
  Monad: {
    key: 'Monad',
    name: 'Monad',
    shortName: 'MON',
    chainId: monadMainnet.id,
    testnet: false,
    cctpDomain: 15,
    circleBlockchain: 'MONAD',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: true,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: true, solana: false },
    nativeCurrency: { name: 'Monad', symbol: 'MON', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.monad.xyz',
      fallbacks: [],
    },
    blockExplorers: { name: 'MonadScan', url: 'https://monadscan.com' },
    tokens: {
      USDC: '0x754704Bc059F8C67012fEd69BC8A327a5aafb603',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'monad-testnet',
      name: 'Monad',
      color: '#8b5cf6',
      gradient: 'linear-gradient(135deg, #8b5cf6, #6d28d9)',
    },
    viemChain: monadMainnet,
  },

  Ink: {
    key: 'Ink',
    name: 'Ink',
    shortName: 'INK',
    chainId: inkMainnet.id,
    testnet: false,
    cctpDomain: 21,
    circleBlockchain: 'INK',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc-gel.inkonchain.com',
      fallbacks: ['https://rpc-qnd.inkonchain.com'],
    },
    blockExplorers: { name: 'Ink Explorer', url: 'https://explorer.inkonchain.com' },
    tokens: {
      USDC: '0x2D270e6886d130D724215A266106e6832161EAEd',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'ink',
      name: 'Ink',
      color: '#a855f7',
      gradient: 'linear-gradient(135deg, #a855f7, #7e22ce)',
    },
    viemChain: inkMainnet,
  },

  Linea: {
    key: 'Linea',
    name: 'Linea',
    shortName: 'LINEA',
    chainId: lineaMainnet.id,
    testnet: false,
    cctpDomain: 11,
    circleBlockchain: 'LINEA',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.linea.build',
      fallbacks: [],
    },
    blockExplorers: { name: 'LineaScan', url: 'https://lineascan.build' },
    tokens: {
      USDC: '0x176211869ca2b568f2a7d4ee941e073a821ee1ff',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'linea-sepolia',
      name: 'Linea',
      color: '#6366f1',
      gradient: 'linear-gradient(135deg, #6366f1, #4338ca)',
    },
    viemChain: lineaMainnet,
  },

  Plume: {
    key: 'Plume',
    name: 'Plume',
    shortName: 'PLUME',
    chainId: plumeMainnet.id,
    testnet: false,
    cctpDomain: 22,
    circleBlockchain: 'PLUME',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Plume', symbol: 'PLUME', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.plume.org',
      fallbacks: [],
    },
    blockExplorers: { name: 'Plume Explorer', url: 'https://explorer.plume.org' },
    tokens: {
      USDC: '0x222365EF19F7947e5484218551B56bb3965Aa7aF',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'plume',
      name: 'Plume',
      color: '#ec4899',
      gradient: 'linear-gradient(135deg, #ec4899, #be185d)',
    },
    viemChain: plumeMainnet,
  },

  Injective: {
    key: 'Injective',
    name: 'Injective',
    shortName: 'INJ',
    chainId: injectiveMainnet.id,
    testnet: false,
    cctpDomain: 29,
    circleBlockchain: 'INJECTIVE',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Injective', symbol: 'INJ', decimals: 18 },
    rpcUrls: {
      primary: 'https://sentry.evm-rpc.injective.network',
      fallbacks: [],
    },
    blockExplorers: { name: 'InjScan', url: 'https://injscan.com' },
    tokens: {
      USDC: '0xa00C59fF5a080D2b954d0c75e46E22a0c371235a',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'injective',
      name: 'Injective',
      color: '#06b6d4',
      gradient: 'linear-gradient(135deg, #06b6d4, #0891b2)',
    },
    viemChain: injectiveMainnet,
  },

  XDC: {
    key: 'XDC',
    name: 'XDC Network',
    shortName: 'XDC',
    chainId: xdcMainnet.id,
    testnet: false,
    cctpDomain: 18,
    circleBlockchain: 'XDC',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'XDC', symbol: 'XDC', decimals: 18 },
    rpcUrls: {
      primary: 'https://erpc.xdcrpc.com',
      fallbacks: ['https://erpc.xinfin.network'],
    },
    blockExplorers: { name: 'XDCScan', url: 'https://xdcscan.io' },
    tokens: {
      USDC: '0xfA2958CB79b0491CC627c1557F441eF849Ca8eb1',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'xdc',
      name: 'XDC Network',
      color: '#0284c7',
      gradient: 'linear-gradient(135deg, #0284c7, #0369a1)',
    },
    viemChain: xdcMainnet,
  },

  Codex: {
    key: 'Codex',
    name: 'Codex',
    shortName: 'CDX',
    chainId: codexMainnet.id,
    testnet: false,
    cctpDomain: 12,
    circleBlockchain: 'CODEX',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.codex.xyz',
      fallbacks: [],
    },
    blockExplorers: { name: 'Codex Explorer', url: 'https://explorer.codex.xyz' },
    tokens: {
      USDC: '0xd996633a415985DBd7D6D12f4A4343E31f5037cf',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'codex',
      name: 'Codex',
      color: '#00d1ff',
      gradient: 'linear-gradient(135deg, #00d1ff, #0077fe)',
    },
    viemChain: codexMainnet,
  },

  Cronos: {
    key: 'Cronos',
    name: 'Cronos',
    shortName: 'CRO',
    chainId: cronosMainnet.id,
    testnet: false,
    cctpDomain: 32,
    circleBlockchain: 'CRONOS',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Cronos', symbol: 'CRO', decimals: 18 },
    rpcUrls: {
      primary: 'https://evm.cronos.org',
      fallbacks: [],
    },
    blockExplorers: { name: 'CronoScan', url: 'https://cronoscan.com' },
    tokens: {
      USDC: '0x3D7F2C478aAfdB65542BCB44bCeeC05849999d2D',
      EURC: '0xA6dE01a2d62C6B5f3525d768f34d276652C554c8',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
    ui: {
      iconId: 'cronos',
      name: 'Cronos',
      color: '#002d74',
      gradient: 'linear-gradient(135deg, #002d74, #0056b3)',
    },
    viemChain: cronosMainnet,
  },

  Edge: {
    key: 'Edge',
    name: 'Edge',
    shortName: 'EDGE',
    chainId: edgeMainnet.id,
    testnet: false,
    cctpDomain: 28,
    circleBlockchain: 'EDGE',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://edge-mainnet.g.alchemy.com/public',
      fallbacks: [],
    },
    blockExplorers: { name: 'Edge Explorer', url: 'https://pro.edgex.exchange/en-US/explorer' },
    tokens: {
      USDC: '0x98d2919b9A214E6Fa5384AC81E6864bA686Ad74c',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'edgeless',
      name: 'Edge',
      color: '#10b981',
      gradient: 'linear-gradient(135deg, #10b981, #059669)',
    },
    viemChain: edgeMainnet,
  },

  Morph: {
    key: 'Morph',
    name: 'Morph',
    shortName: 'MORPH',
    chainId: morphMainnet.id,
    testnet: false,
    cctpDomain: 30,
    circleBlockchain: 'MORPH',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.morphl2.io',
      fallbacks: [],
    },
    blockExplorers: { name: 'Morph Explorer', url: 'https://explorer.morph.network' },
    tokens: {
      USDC: '0xCfb1186F4e93D60E60a8bDd997427D1F33bc372B',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'morph',
      name: 'Morph',
      color: '#38d68b',
      gradient: 'linear-gradient(135deg, #38d68b, #10b981)',
    },
    viemChain: morphMainnet,
  },

  Pharos: {
    key: 'Pharos',
    name: 'Pharos',
    shortName: 'PHAROS',
    chainId: pharosMainnet.id,
    testnet: false,
    cctpDomain: 31,
    circleBlockchain: 'PHAROS',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Pharos', symbol: 'PHAROS', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.pharos.xyz',
      fallbacks: [],
    },
    blockExplorers: { name: 'Pharos Scan', url: 'https://pharos.socialscan.io' },
    tokens: {
      USDC: '0xC879C018dB60520F4355C26eD1a6D572cdAC1815',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'pharos',
      name: 'Pharos',
      color: '#6366f1',
      gradient: 'linear-gradient(135deg, #6366f1, #4f46e5)',
    },
    viemChain: pharosMainnet,
  },

  Plasma: {
    key: 'Plasma',
    name: 'Plasma',
    shortName: 'PLASM',
    chainId: plasmaMainnet.id,
    testnet: false,
    cctpDomain: 33,
    circleBlockchain: 'PLASMA',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'Plasma', symbol: 'XPL', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.plasma.to',
      fallbacks: [],
    },
    blockExplorers: { name: 'Plasma Scan', url: 'https://plasmascan.to' },
    tokens: {
      USDC: '0x2d661C89D812261039AF9764eceaAee884f5F67F',
      EURC: '0x3EE196E78d4d4248b849B8E1C7F44C5457FAFD2C',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
    ui: {
      iconId: 'plasma',
      name: 'Plasma',
      color: '#f59e0b',
      gradient: 'linear-gradient(135deg, #f59e0b, #d97706)',
    },
    viemChain: plasmaMainnet,
  },

  X_Layer: {
    key: 'X_Layer',
    name: 'X Layer',
    shortName: 'XLAYER',
    chainId: xLayerMainnet.id,
    testnet: false,
    cctpDomain: 37,
    circleBlockchain: 'XLAYER',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
    rpcUrls: {
      primary: 'https://xlayerrpc.okx.com',
      fallbacks: [],
    },
    blockExplorers: { name: 'OKLink Explorer', url: 'https://www.oklink.com/xlayer' },
    tokens: {
      USDC: '0xB6CEceAB302E2E4948951eE7843FC24E92933061',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'x-layer',
      name: 'X Layer',
      color: '#000000',
      gradient: 'linear-gradient(135deg, #1e293b, #0f172a)',
    },
    viemChain: xLayerMainnet,
  },
}

// src/config/networks/testnetNetworks.ts
// Isolated Testnet Viem Chain Definitions & Master Testnet Registry (26 Circle/Arc chains).
import { defineChain } from 'viem'
import {
  arbitrumSepolia,
  avalancheFuji,
  baseSepolia,
  optimismSepolia,
  polygonAmoy,
  sepolia,
} from 'viem/chains'
import type { NetworkConfig } from './types.js'
import { customArcRpc, GATEWAY_CONTRACTS, MULTICALL3_CONTRACTS } from './shared.js'

export const arcTestnet = defineChain({
  id: 5042002,
  name: 'Arc Testnet',
  nativeCurrency: {
    name: 'USDC',
    symbol: 'USDC',
    decimals: 18, // Arc native gas uses 18 decimals
  },
  rpcUrls: {
    default: {
      http: customArcRpc
        ? [customArcRpc, 'https://rpc.testnet.arc.io', 'https://rpc.testnet.arc.network']
        : ['https://rpc.testnet.arc.io', 'https://rpc.testnet.arc.network'],
      webSocket: ['wss://rpc.testnet.arc.network'],
    },
    public: {
      http: customArcRpc
        ? [customArcRpc, 'https://rpc.testnet.arc.io', 'https://rpc.testnet.arc.network']
        : ['https://rpc.testnet.arc.io', 'https://rpc.testnet.arc.network'],
      webSocket: ['wss://rpc.testnet.arc.network'],
    },
  },
  blockExplorers: {
    default: {
      name: 'ArcScan',
      url: 'https://testnet.arcscan.app',
    },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const hyperEVMTestnet = defineChain({
  id: 998,
  name: 'HyperEVM Testnet',
  nativeCurrency: {
    name: 'HIP',
    symbol: 'HIP',
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: [
        'https://rpc.hyperliquid-testnet.xyz/evm',
      ],
    },
    public: {
      http: [
        'https://rpc.hyperliquid-testnet.xyz/evm',
      ],
    },
  },
  blockExplorers: {
    default: {
      name: 'HyperEVM Explorer',
      url: 'https://app.hyperliquid-testnet.xyz/explorer',
    },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const seiTestnet = defineChain({
  id: 1328,
  name: 'Sei Testnet',
  nativeCurrency: { name: 'SEI', symbol: 'SEI', decimals: 18 },
  rpcUrls: {
    default: {
      http: [
        'https://evm-rpc-testnet.sei-apis.com',
        'https://1328.rpc.thirdweb.com',
      ],
    },
    public: {
      http: [
        'https://evm-rpc-testnet.sei-apis.com',
        'https://1328.rpc.thirdweb.com',
      ],
    },
  },
  blockExplorers: {
    default: { name: 'SeiScan', url: 'https://testnet.seiscan.io' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const sonicTestnet = defineChain({
  id: 14601,
  name: 'Sonic Testnet',
  nativeCurrency: { name: 'S', symbol: 'S', decimals: 18 },
  rpcUrls: {
    default: {
      http: [
        'https://rpc.testnet.soniclabs.com',
      ],
    },
    public: {
      http: [
        'https://rpc.testnet.soniclabs.com',
      ],
    },
  },
  blockExplorers: {
    default: { name: 'SonicScan', url: 'https://testnet.sonicscan.org' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const unichainSepolia = defineChain({
  id: 1301,
  name: 'Unichain Sepolia',
  nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: {
      http: ['https://sepolia.unichain.org', 'https://unichain-sepolia.drpc.org'],
    },
    public: {
      http: ['https://sepolia.unichain.org', 'https://unichain-sepolia.drpc.org'],
    },
  },
  blockExplorers: {
    default: { name: 'Uniscan', url: 'https://sepolia.uniscan.xyz' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const worldChainSepolia = defineChain({
  id: 4801,
  name: 'World Chain Sepolia',
  nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: {
      http: [
        'https://worldchain-sepolia.g.alchemy.com/public',
        'https://4801.rpc.thirdweb.com',
      ],
    },
    public: {
      http: [
        'https://worldchain-sepolia.g.alchemy.com/public',
        'https://4801.rpc.thirdweb.com',
      ],
    },
  },
  blockExplorers: {
    default: { name: 'Worldscan', url: 'https://sepolia.worldscan.org' },
    alchemy: { name: 'Alchemy Explorer', url: 'https://worldchain-sepolia.explorer.alchemy.com' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const ethereumSepolia = defineChain({
  ...sepolia,
  rpcUrls: {
    ...sepolia.rpcUrls,
    default: {
      http: [
        'https://ethereum-sepolia.publicnode.com',
        'https://1rpc.io/sepolia',
        'https://gateway.tenderly.co/public/sepolia',
        'https://11155111.rpc.thirdweb.com',
      ],
    },
    public: {
      http: [
        'https://ethereum-sepolia.publicnode.com',
        'https://1rpc.io/sepolia',
        'https://gateway.tenderly.co/public/sepolia',
        'https://11155111.rpc.thirdweb.com',
      ],
    },
  },
})

export const monadTestnet = defineChain({
  id: 10143,
  name: 'Monad Testnet',
  nativeCurrency: { name: 'Monad', symbol: 'MON', decimals: 18 },
  rpcUrls: {
    default: {
      http: ['https://testnet-rpc.monad.xyz', 'https://monad-testnet.drpc.org'],
    },
    public: {
      http: ['https://testnet-rpc.monad.xyz', 'https://monad-testnet.drpc.org'],
    },
  },
  blockExplorers: {
    default: { name: 'MonadScan', url: 'https://testnet.monadscan.com' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const inkTestnet = defineChain({
  id: 763373,
  name: 'Ink Sepolia',
  nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: {
      http: ['https://rpc-gel-sepolia.inkonchain.com', 'https://ink-sepolia.drpc.org'],
    },
    public: {
      http: ['https://rpc-gel-sepolia.inkonchain.com', 'https://ink-sepolia.drpc.org'],
    },
  },
  blockExplorers: {
    default: { name: 'Ink Explorer', url: 'https://explorer-sepolia.inkonchain.com' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const lineaSepolia = defineChain({
  id: 59141,
  name: 'Linea Sepolia',
  nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: {
      http: ['https://rpc.sepolia.linea.build', 'https://linea-sepolia.drpc.org'],
    },
    public: {
      http: ['https://rpc.sepolia.linea.build', 'https://linea-sepolia.drpc.org'],
    },
  },
  blockExplorers: {
    default: { name: 'LineaScan', url: 'https://sepolia.lineascan.build' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const plumeTestnet = defineChain({
  id: 98867,
  name: 'Plume Testnet',
  nativeCurrency: { name: 'Plume ETH', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: {
      http: ['https://testnet-rpc.plume.org', 'https://plume-testnet.drpc.org'],
    },
    public: {
      http: ['https://testnet-rpc.plume.org', 'https://plume-testnet.drpc.org'],
    },
  },
  blockExplorers: {
    default: { name: 'Plume Explorer', url: 'https://testnet-explorer.plume.org' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const injectiveTestnet = defineChain({
  id: 1439,
  name: 'Injective Testnet',
  nativeCurrency: { name: 'Injective', symbol: 'INJ', decimals: 18 },
  rpcUrls: {
    default: {
      http: ['https://k8s.testnet.json-rpc.injective.network'],
    },
    public: {
      http: ['https://k8s.testnet.json-rpc.injective.network'],
    },
  },
  blockExplorers: {
    default: { name: 'Injective Explorer', url: 'https://testnet.blockscout.injective.network' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const xdcApothem = defineChain({
  id: 51,
  name: 'XDC Apothem',
  nativeCurrency: { name: 'XDC', symbol: 'XDC', decimals: 18 },
  rpcUrls: {
    default: {
      http: ['https://erpc.apothem.network', 'https://rpc.apothem.network'],
    },
    public: {
      http: ['https://erpc.apothem.network', 'https://rpc.apothem.network'],
    },
  },
  blockExplorers: {
    default: { name: 'XDCScan', url: 'https://testnet.xdcscan.com' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const codexTestnet = defineChain({
  id: 812242,
  name: 'Codex Testnet',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.codex-stg.xyz'] },
    public: { http: ['https://rpc.codex-stg.xyz'] },
  },
  blockExplorers: {
    default: { name: 'Codex Explorer', url: 'https://explorer.codex-stg.xyz' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const cronosTestnet = defineChain({
  id: 338,
  name: 'Cronos Testnet',
  nativeCurrency: { name: 'Cronos', symbol: 'tCRO', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://evm-t3.cronos.org', 'https://cronos-testnet.drpc.org', 'https://338.rpc.thirdweb.com'] },
    public: { http: ['https://evm-t3.cronos.org', 'https://cronos-testnet.drpc.org', 'https://338.rpc.thirdweb.com'] },
  },
  blockExplorers: {
    default: { name: 'Cronos Explorer', url: 'https://explorer.cronos.com/testnet' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const edgeTestnet = defineChain({
  id: 33431,
  name: 'Edge Testnet',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://edge-testnet.g.alchemy.com/public'] },
    public: { http: ['https://edge-testnet.g.alchemy.com/public'] },
  },
  blockExplorers: {
    default: { name: 'Edge Explorer', url: 'https://edge-testnet.explorer.alchemy.com' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const morphTestnet = defineChain({
  id: 2910,
  name: 'Morph Hoodi Testnet',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc-hoodi.morphl2.io'] },
    public: { http: ['https://rpc-hoodi.morphl2.io'] },
  },
  blockExplorers: {
    default: { name: 'Morph Explorer', url: 'https://explorer-hoodi.morph.network' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const pharosTestnet = defineChain({
  id: 688689,
  name: 'Pharos Atlantic Testnet',
  nativeCurrency: { name: 'Pharos', symbol: 'PHRS', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://atlantic.dplabs-internal.com'] },
    public: { http: ['https://atlantic.dplabs-internal.com'] },
  },
  blockExplorers: {
    default: { name: 'Pharos Scan', url: 'https://atlantic.pharosscan.xyz' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const plasmaTestnet = defineChain({
  id: 9746,
  name: 'Plasma Testnet',
  nativeCurrency: { name: 'Plasma', symbol: 'XPL', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://testnet-rpc.plasma.to'] },
    public: { http: ['https://testnet-rpc.plasma.to'] },
  },
  blockExplorers: {
    default: { name: 'Plasma Scan', url: 'https://testnet.plasmascan.to' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

export const xLayerTestnet = defineChain({
  id: 1952,
  name: 'X Layer Testnet',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://testrpc.xlayer.tech', 'https://xlayertestrpc.okx.com'] },
    public: { http: ['https://testrpc.xlayer.tech', 'https://xlayertestrpc.okx.com'] },
  },
  blockExplorers: {
    default: { name: 'OKX Explorer', url: 'https://web3.okx.com/explorer/x-layer-testnet' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: true,
})

// Simulated chain for Solana (for UI & address book purposes)
const solanaDevnetChain = defineChain({
  id: 999001,
  name: 'Solana Devnet',
  nativeCurrency: { name: 'SOL', symbol: 'SOL', decimals: 9 },
  rpcUrls: {
    default: { http: ['https://api.devnet.solana.com'] },
    public: { http: ['https://api.devnet.solana.com'] },
  },
  blockExplorers: {
    default: { name: 'Solana Explorer', url: 'https://explorer.solana.com/?cluster=devnet' },
  },
  testnet: true,
})

export const TESTNET_NETWORKS: Record<string, NetworkConfig> = {
  Arc_Testnet: {
    key: 'Arc_Testnet',
    name: 'Arc Testnet',
    shortName: 'ARC',
    chainId: arcTestnet.id,
    testnet: true,
    cctpDomain: 26,
    circleBlockchain: 'ARC-TESTNET',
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
      faucet: true,
      privacy: true,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: true,
      solana: false,
    },
    nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
    rpcUrls: {
      primary: customArcRpc || 'https://rpc.testnet.arc.io',
      fallbacks: [
        'https://rpc.testnet.arc.network',
        'https://rpc.quicknode.testnet.arc.io',
      ],
      ws: 'wss://rpc.testnet.arc.network',
    },
    blockExplorers: { name: 'ArcScan', url: 'https://testnet.arcscan.app' },
    tokens: {
      USDC: '0x3600000000000000000000000000000000000000',
      EURC: '0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a',
      cirBTC: '0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF',
      WETH: '0x2c4047028a72803939b6fb674D01bC059B5C4961',
    },
    tokenDecimals: { USDC: 6, EURC: 6, cirBTC: 8, WETH: 18 },
    gatewayContracts: GATEWAY_CONTRACTS.testnet,
    ui: {
      iconId: 'arc',
      name: 'Arc Testnet',
      color: '#182680',
      gradient: 'linear-gradient(90deg, #182680 0%, #4E2A70 50%, #842D56 100%)',
    },
    viemChain: arcTestnet,
  },

  Ethereum_Sepolia: {
    key: 'Ethereum_Sepolia',
    name: 'Ethereum Sepolia',
    shortName: 'ETH',
    chainId: sepolia.id,
    testnet: true,
    cctpDomain: 0,
    circleBlockchain: 'ETH-SEPOLIA',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: true,
      solana: false,
    },
    nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://ethereum-sepolia.publicnode.com',
      fallbacks: [
        'https://1rpc.io/sepolia',
        'https://gateway.tenderly.co/public/sepolia',
        'https://11155111.rpc.thirdweb.com',
      ],
    },
    blockExplorers: { name: 'Etherscan', url: 'https://sepolia.etherscan.io' },
    tokens: {
      USDC: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
      EURC: '0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4',
      WETH: '0xfff9976782d46cc05630d1f6ebab18b2324d6b14',
      cirBTC: '0x3a3fe695f684bf9b9e43cf43c2b895ea5e392bb3',
    },
    tokenDecimals: { USDC: 6, EURC: 6, WETH: 18, cirBTC: 8 },
    ui: {
      iconId: 'ethereum',
      name: 'Ethereum Sepolia',
      color: '#74A0F3',
      gradient: 'linear-gradient(90deg, #202699 0%, #74A0F3 38%, #8FFCF3 68%, #CBA7F5 100%)',
    },
    viemChain: ethereumSepolia,
  },

  Base_Sepolia: {
    key: 'Base_Sepolia',
    name: 'Base Sepolia',
    shortName: 'BASE',
    chainId: baseSepolia.id,
    testnet: true,
    cctpDomain: 6,
    circleBlockchain: 'BASE-SEPOLIA',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: true,
      solana: false,
    },
    nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://sepolia.base.org',
      fallbacks: [
        'https://base-sepolia-rpc.publicnode.com',
        'https://base-sepolia.gateway.tenderly.co',
        'https://base-sepolia.drpc.org',
        'https://84532.rpc.thirdweb.com',
      ],
    },
    blockExplorers: { name: 'BaseScan', url: 'https://sepolia.basescan.org' },
    tokens: {
      USDC: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
      EURC: '0x808456652fdb597867f38412077A9182bf77359F',
      WETH: '0x4200000000000000000000000000000000000006',
    },
    tokenDecimals: { USDC: 6, EURC: 6, WETH: 18 },
    ui: {
      iconId: 'base-sepolia',
      name: 'Base Sepolia',
      color: '#0000FF',
      gradient: 'linear-gradient(90deg, #0000CC 0%, #0000FF 55%, #4D6BFF 100%)',
    },
    viemChain: baseSepolia,
  },

  Arbitrum_Sepolia: {
    key: 'Arbitrum_Sepolia',
    name: 'Arbitrum Sepolia',
    shortName: 'ARB',
    chainId: arbitrumSepolia.id,
    testnet: true,
    cctpDomain: 3,
    circleBlockchain: 'ARB-SEPOLIA',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: true,
      solana: false,
    },
    nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://sepolia-rollup.arbitrum.io/rpc',
      fallbacks: [
        'https://arbitrum-sepolia.publicnode.com',
        'https://arbitrum-sepolia.drpc.org',
        'https://421614.rpc.thirdweb.com',
      ],
    },
    blockExplorers: { name: 'Arbiscan', url: 'https://sepolia.arbiscan.io' },
    tokens: {
      USDC: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d',
      EURC: '0xA8c865719483955250774276726980B0D0008d68',
      WETH: '0x980B62Da83eFf3D4576C647993b0c1D7faf17c73',
    },
    tokenDecimals: { USDC: 6, EURC: 6, WETH: 18 },
    ui: {
      iconId: 'arbitrum-sepolia',
      name: 'Arbitrum Sepolia',
      color: '#12AAFF',
      gradient: 'linear-gradient(90deg, #213147 0%, #12AAFF 62%, #9DCCED 100%)',
    },
    viemChain: arbitrumSepolia,
  },

  Optimism_Sepolia: {
    key: 'Optimism_Sepolia',
    name: 'Optimism Sepolia',
    shortName: 'OP',
    chainId: optimismSepolia.id,
    testnet: true,
    cctpDomain: 2,
    circleBlockchain: 'OP-SEPOLIA',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: true,
      solana: false,
    },
    nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://sepolia.optimism.io',
      fallbacks: [
        'https://optimism-sepolia.publicnode.com',
        'https://optimism-sepolia.drpc.org',
        'https://11155420.rpc.thirdweb.com',
      ],
    },
    blockExplorers: { name: 'Optimism Explorer', url: 'https://sepolia-optimism.etherscan.io' },
    tokens: {
      USDC: '0x5fd84259d66Cd46123540766Be93DFE6D43130D7',
      EURC: '0xA50ECd01f4AE5F83fB3ff4122F41EBA14cb24e32',
      WETH: '0x4200000000000000000000000000000000000006',
    },
    tokenDecimals: { USDC: 6, EURC: 6, WETH: 18 },
    ui: {
      iconId: 'optimism-sepolia',
      name: 'Optimism Sepolia',
      color: '#FE0420',
      gradient: 'linear-gradient(90deg, #C80219 0%, #FE0420 58%, #FF5C6C 100%)',
    },
    viemChain: optimismSepolia,
  },

  Polygon_Amoy_Testnet: {
    key: 'Polygon_Amoy_Testnet',
    name: 'Polygon PoS Amoy',
    shortName: 'POL',
    chainId: polygonAmoy.id,
    testnet: true,
    cctpDomain: 7,
    circleBlockchain: 'MATIC-AMOY',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: true,
      solana: false,
    },
    nativeCurrency: { name: 'POL', symbol: 'POL', decimals: 18 },
    rpcUrls: {
      primary: 'https://polygon-amoy-bor-rpc.publicnode.com',
      fallbacks: [
        'https://polygon-amoy.drpc.org',
        'https://80002.rpc.thirdweb.com',
      ],
    },
    blockExplorers: { name: 'PolygonScan', url: 'https://amoy.polygonscan.com' },
    tokens: {
      USDC: '0x41e94eb019c0762f9bfcf9fb1e58725bfb0e7582',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'polygon-amoy',
      name: 'Polygon PoS Amoy',
      color: '#7B3FE4',
      gradient: 'linear-gradient(90deg, #7B3FE4 0%, #803BDF 45%, #A726C1 100%)',
    },
    viemChain: polygonAmoy,
  },

  Avalanche_Fuji: {
    key: 'Avalanche_Fuji',
    name: 'Avalanche Fuji',
    shortName: 'AVAX',
    chainId: avalancheFuji.id,
    testnet: true,
    cctpDomain: 1,
    circleBlockchain: 'AVAX-FUJI',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: true,
      solana: false,
    },
    nativeCurrency: { name: 'AVAX', symbol: 'AVAX', decimals: 18 },
    rpcUrls: {
      primary: 'https://api.avax-test.network/ext/bc/C/rpc',
      fallbacks: [
        'https://avalanche-fuji-c-chain-rpc.publicnode.com',
        'https://avalanche-fuji.drpc.org',
        'https://43113.rpc.thirdweb.com',
      ],
    },
    blockExplorers: { name: 'SnowTrace', url: 'https://testnet.snowtrace.io' },
    tokens: {
      USDC: '0x5425890298aed601595a70ab815c96711a31bc65',
      EURC: '0x5E44db7996c682E92a960b65AC713a54AD815c6B',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
    ui: {
      iconId: 'avalanche-fuji',
      name: 'Avalanche Fuji',
      color: '#E84142',
      gradient: 'linear-gradient(90deg, #B82526 0%, #E84142 58%, #F87171 100%)',
    },
    viemChain: avalancheFuji,
  },

  HyperEVM_Testnet: {
    key: 'HyperEVM_Testnet',
    name: 'HyperEVM Testnet',
    shortName: 'HYPER',
    chainId: hyperEVMTestnet.id,
    testnet: true,
    cctpDomain: 19,
    circleBlockchain: 'HYPEREVM-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'HIP', symbol: 'HIP', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.hyperliquid-testnet.xyz/evm',
      fallbacks: [],
    },
    blockExplorers: { name: 'HyperEVM Explorer', url: 'https://app.hyperliquid-testnet.xyz/explorer' },
    tokens: {
      USDC: '0x2B3370eE501B4a559b57D449569354196457D8Ab',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'hyper-evm',
      name: 'HyperEVM Testnet',
      color: '#50D2C1',
      gradient: 'linear-gradient(90deg, #072723 0%, #17786B 48%, #50D2C1 100%)',
    },
    viemChain: hyperEVMTestnet,
  },

  Sei_Testnet: {
    key: 'Sei_Testnet',
    name: 'Sei Testnet',
    shortName: 'SEI',
    chainId: seiTestnet.id,
    testnet: true,
    cctpDomain: 16,
    circleBlockchain: 'SEI-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'SEI', symbol: 'SEI', decimals: 18 },
    rpcUrls: {
      primary: 'https://evm-rpc-testnet.sei-apis.com',
      fallbacks: [
        'https://1328.rpc.thirdweb.com',
      ],
    },
    blockExplorers: { name: 'SeiScan', url: 'https://testnet.seiscan.io' },
    tokens: {
      USDC: '0x4fCF1784B31630811181f670Aea7A7bEF803eaED',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'sei-network',
      name: 'Sei Testnet',
      color: '#DF3C41',
      gradient: 'linear-gradient(90deg, #90305C 0%, #C0354D 52%, #DF3C41 100%)',
    },
    viemChain: seiTestnet,
  },

  Sonic_Testnet: {
    key: 'Sonic_Testnet',
    name: 'Sonic Testnet',
    shortName: 'SONIC',
    chainId: sonicTestnet.id,
    testnet: true,
    cctpDomain: 13,
    circleBlockchain: 'SONIC-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'S', symbol: 'S', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.testnet.soniclabs.com',
      fallbacks: [],
    },
    blockExplorers: { name: 'SonicScan', url: 'https://testnet.sonicscan.org' },
    tokens: {
      USDC: '0x0BA304580ee7c9a980CF72e55f5Ed2E9fd30Bc51',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'sonic',
      name: 'Sonic Testnet',
      color: '#111827',
      gradient: 'linear-gradient(90deg, #000000 0%, #273244 62%, #64748B 100%)',
    },
    viemChain: sonicTestnet,
  },

  Unichain_Sepolia: {
    key: 'Unichain_Sepolia',
    name: 'Unichain Sepolia',
    shortName: 'UNI',
    chainId: unichainSepolia.id,
    testnet: true,
    cctpDomain: 10,
    circleBlockchain: 'UNI-SEPOLIA',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: true,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: true,
      solana: false,
    },
    nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://sepolia.unichain.org',
      fallbacks: ['https://unichain-sepolia.drpc.org'],
    },
    blockExplorers: { name: 'Uniscan', url: 'https://sepolia.uniscan.xyz' },
    tokens: {
      USDC: '0x31d0220469e10c4E71834a79b1f276d740d3768F',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'unichain',
      name: 'Unichain Sepolia',
      color: '#F50DB4',
      gradient: 'linear-gradient(90deg, #B80886 0%, #F50DB4 58%, #FF6CD4 100%)',
    },
    viemChain: unichainSepolia,
  },

  World_Chain_Sepolia: {
    key: 'World_Chain_Sepolia',
    name: 'World Chain Sepolia',
    shortName: 'WLD',
    chainId: worldChainSepolia.id,
    testnet: true,
    cctpDomain: 14,
    circleBlockchain: 'WORLDCHAIN-SEPOLIA',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://worldchain-sepolia.g.alchemy.com/public',
      fallbacks: ['https://4801.rpc.thirdweb.com'],
    },
    blockExplorers: { name: 'Worldscan', url: 'https://sepolia.worldscan.org' },
    tokens: {
      USDC: '0x66145f38cBAC35Ca6F1Dfb4914dF98F1614aeA88',
      EURC: '0xe479EcA5740Ac65d6E1823bea2f1C08Bc14e954F',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
    ui: {
      iconId: 'world',
      name: 'World Chain Sepolia',
      color: '#0F172A',
      gradient: 'linear-gradient(90deg, #000000 0%, #1E293B 58%, #475569 100%)',
    },
    viemChain: worldChainSepolia,
  },

  Solana_Devnet: {
    key: 'Solana_Devnet',
    name: 'Solana Devnet',
    shortName: 'SOL',
    chainId: 999001,
    testnet: true,
    cctpDomain: 5,
    circleBlockchain: 'SOL-DEVNET',
    capabilities: {
      send: true,
      bridge: false,
      swap: false,
      gateway: true,
      unifiedBalance: true,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: false,
      ethers: false,
      circleWallets: true,
      solana: true,
    },
    nativeCurrency: { name: 'SOL', symbol: 'SOL', decimals: 9 },
    rpcUrls: {
      primary: 'https://api.devnet.solana.com',
      fallbacks: ['https://devnet.helius-rpc.com'],
    },
    blockExplorers: { name: 'Solana Explorer', url: 'https://explorer.solana.com/?cluster=devnet' },
    tokens: {
      USDC: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
      EURC: 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
    ui: {
      iconId: 'solana',
      name: 'Solana Devnet',
      color: '#5DCDC9',
      gradient: 'linear-gradient(90deg, #C44FE2 0%, #73B0D0 42%, #599DB0 68%, #47F8C3 100%)',
      isSolana: true,
    },
    viemChain: solanaDevnetChain,
  },

  Monad_Testnet: {
    key: 'Monad_Testnet',
    name: 'Monad Testnet',
    shortName: 'MON',
    chainId: monadTestnet.id,
    testnet: true,
    cctpDomain: 15,
    circleBlockchain: 'MONAD-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: true,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: true,
      solana: false,
    },
    nativeCurrency: { name: 'Monad', symbol: 'MON', decimals: 18 },
    rpcUrls: {
      primary: 'https://testnet-rpc.monad.xyz',
      fallbacks: ['https://monad-testnet.drpc.org'],
    },
    blockExplorers: { name: 'MonadScan', url: 'https://testnet.monadscan.com' },
    tokens: {
      USDC: '0x534b2f3A21130d7a60830c2Df862319e593943A3',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'monad-testnet',
      name: 'Monad Testnet',
      color: '#8b5cf6',
      gradient: 'linear-gradient(135deg, #8b5cf6, #6d28d9)',
    },
    viemChain: monadTestnet,
  },

  Ink_Testnet: {
    key: 'Ink_Testnet',
    name: 'Ink Sepolia',
    shortName: 'INK',
    chainId: inkTestnet.id,
    testnet: true,
    cctpDomain: 21,
    circleBlockchain: 'INK-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc-gel-sepolia.inkonchain.com',
      fallbacks: ['https://ink-sepolia.drpc.org'],
    },
    blockExplorers: { name: 'Ink Explorer', url: 'https://explorer-sepolia.inkonchain.com' },
    tokens: {
      USDC: '0xFabab97dCE620294D2B0b0e46C68964e326300Ac',
      EURC: '0x14e4Ae1e59676865C8C76362E2D13156880315D6',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
    ui: {
      iconId: 'ink',
      name: 'Ink Sepolia',
      color: '#a855f7',
      gradient: 'linear-gradient(135deg, #a855f7, #7e22ce)',
    },
    viemChain: inkTestnet,
  },

  Linea_Sepolia: {
    key: 'Linea_Sepolia',
    name: 'Linea Sepolia',
    shortName: 'LINEA',
    chainId: lineaSepolia.id,
    testnet: true,
    cctpDomain: 11,
    circleBlockchain: 'LINEA-SEPOLIA',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.sepolia.linea.build',
      fallbacks: ['https://linea-sepolia.drpc.org'],
    },
    blockExplorers: { name: 'LineaScan', url: 'https://sepolia.lineascan.build' },
    tokens: {
      USDC: '0xfece4462d57bd51a6a552365a011b95f0e16d9b7',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'linea-sepolia',
      name: 'Linea Sepolia',
      color: '#6366f1',
      gradient: 'linear-gradient(135deg, #6366f1, #4338ca)',
    },
    viemChain: lineaSepolia,
  },

  Plume_Testnet: {
    key: 'Plume_Testnet',
    name: 'Plume Testnet',
    shortName: 'PLUME',
    chainId: plumeTestnet.id,
    testnet: true,
    cctpDomain: 22,
    circleBlockchain: 'PLUME-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'Plume ETH', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://testnet-rpc.plume.org',
      fallbacks: ['https://plume-testnet.drpc.org'],
    },
    blockExplorers: { name: 'Plume Explorer', url: 'https://testnet-explorer.plume.org' },
    tokens: {
      USDC: '0xcB5f30e335672893c7eb944B374c196392C19D18',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'plume',
      name: 'Plume Testnet',
      color: '#ec4899',
      gradient: 'linear-gradient(135deg, #ec4899, #be185d)',
    },
    viemChain: plumeTestnet,
  },

  Injective_Testnet: {
    key: 'Injective_Testnet',
    name: 'Injective Testnet',
    shortName: 'INJ',
    chainId: injectiveTestnet.id,
    testnet: true,
    cctpDomain: 29,
    circleBlockchain: 'INJECTIVE-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'Injective', symbol: 'INJ', decimals: 18 },
    rpcUrls: {
      primary: 'https://k8s.testnet.json-rpc.injective.network',
      fallbacks: [],
    },
    blockExplorers: { name: 'Injective Explorer', url: 'https://testnet.blockscout.injective.network' },
    tokens: {
      USDC: '0x0C382e685bbeeFE5d3d9C29e29E341fEE8E84C5d',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'injective',
      name: 'Injective Testnet',
      color: '#06b6d4',
      gradient: 'linear-gradient(135deg, #06b6d4, #0891b2)',
    },
    viemChain: injectiveTestnet,
  },

  XDC_Apothem: {
    key: 'XDC_Apothem',
    name: 'Apothem Network',
    shortName: 'XDC',
    chainId: xdcApothem.id,
    testnet: true,
    cctpDomain: 18,
    circleBlockchain: 'XDC-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'XDC', symbol: 'XDC', decimals: 18 },
    rpcUrls: {
      primary: 'https://erpc.apothem.network',
      fallbacks: ['https://rpc.apothem.network'],
    },
    blockExplorers: { name: 'XDCScan', url: 'https://testnet.xdcscan.com' },
    tokens: {
      USDC: '0xb5AB69F7bBada22B28e79C8FFAECe55eF1c771D4',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'xdc',
      name: 'Apothem Network',
      color: '#0284c7',
      gradient: 'linear-gradient(135deg, #0284c7, #0369a1)',
    },
    viemChain: xdcApothem,
  },

  Codex_Testnet: {
    key: 'Codex_Testnet',
    name: 'Codex Testnet',
    shortName: 'CDX',
    chainId: codexTestnet.id,
    testnet: true,
    cctpDomain: 12,
    circleBlockchain: 'CODEX-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc.codex-stg.xyz',
      fallbacks: [],
    },
    blockExplorers: { name: 'Codex Explorer', url: 'https://explorer.codex-stg.xyz' },
    tokens: {
      USDC: '0x6d7f141b6819C2c9CC2f818e6ad549E7Ca090F8f',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'codex',
      name: 'Codex Testnet',
      color: '#00d1ff',
      gradient: 'linear-gradient(135deg, #00d1ff, #0077fe)',
    },
    viemChain: codexTestnet,
  },

  Cronos_Testnet: {
    key: 'Cronos_Testnet',
    name: 'Cronos Testnet',
    shortName: 'CRO',
    chainId: cronosTestnet.id,
    testnet: true,
    cctpDomain: 32,
    circleBlockchain: 'CRONOS-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'Cronos', symbol: 'tCRO', decimals: 18 },
    rpcUrls: {
      primary: 'https://evm-t3.cronos.org',
      fallbacks: [
        'https://cronos-testnet.drpc.org',
        'https://338.rpc.thirdweb.com',
      ],
    },
    blockExplorers: { name: 'Cronos Explorer', url: 'https://explorer.cronos.com/testnet' },
    tokens: {
      USDC: '0xEb33dc5fac03833e132593659e1dE7256aB59794',
      EURC: '0x31f7538adb53cF16350e6B0c89d03D91b7D12c46',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
    ui: {
      iconId: 'cronos',
      name: 'Cronos Testnet',
      color: '#002d74',
      gradient: 'linear-gradient(135deg, #002d74, #0056b3)',
    },
    viemChain: cronosTestnet,
  },

  Edge_Testnet: {
    key: 'Edge_Testnet',
    name: 'Edge Testnet',
    shortName: 'EDGE',
    chainId: edgeTestnet.id,
    testnet: true,
    cctpDomain: 28,
    circleBlockchain: 'EDGE-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://edge-testnet.g.alchemy.com/public',
      fallbacks: [],
    },
    blockExplorers: { name: 'Edge Explorer', url: 'https://edge-testnet.explorer.alchemy.com' },
    tokens: {
      USDC: '0x2d9F7CAD728051AA35Ecdc472a14cf8cDF5CFD6B',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'edgeless',
      name: 'Edge Testnet',
      color: '#10b981',
      gradient: 'linear-gradient(135deg, #10b981, #059669)',
    },
    viemChain: edgeTestnet,
  },

  Morph_Testnet: {
    key: 'Morph_Testnet',
    name: 'Morph Hoodi Testnet',
    shortName: 'MORPH',
    chainId: morphTestnet.id,
    testnet: true,
    cctpDomain: 30,
    circleBlockchain: 'MORPH-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      primary: 'https://rpc-hoodi.morphl2.io',
      fallbacks: [],
    },
    blockExplorers: { name: 'Morph Explorer', url: 'https://explorer-hoodi.morph.network' },
    tokens: {
      USDC: '0x7433b41C6c5e1d58D4Da99483609520255ab661B',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'morph',
      name: 'Morph Hoodi Testnet',
      color: '#38d68b',
      gradient: 'linear-gradient(135deg, #38d68b, #10b981)',
    },
    viemChain: morphTestnet,
  },

  Pharos_Testnet: {
    key: 'Pharos_Testnet',
    name: 'Pharos Atlantic Testnet',
    shortName: 'PHAROS',
    chainId: pharosTestnet.id,
    testnet: true,
    cctpDomain: 31,
    circleBlockchain: 'PHAROS-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'Pharos', symbol: 'PHRS', decimals: 18 },
    rpcUrls: {
      primary: 'https://atlantic.dplabs-internal.com',
      fallbacks: [],
    },
    blockExplorers: { name: 'Pharos Scan', url: 'https://atlantic.pharosscan.xyz' },
    tokens: {
      USDC: '0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'pharos',
      name: 'Pharos Atlantic Testnet',
      color: '#6366f1',
      gradient: 'linear-gradient(135deg, #6366f1, #4f46e5)',
    },
    viemChain: pharosTestnet,
  },

  Plasma_Testnet: {
    key: 'Plasma_Testnet',
    name: 'Plasma Testnet',
    shortName: 'PLASM',
    chainId: plasmaTestnet.id,
    testnet: true,
    cctpDomain: 33,
    circleBlockchain: 'PLASMA-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'Plasma', symbol: 'XPL', decimals: 18 },
    rpcUrls: {
      primary: 'https://testnet-rpc.plasma.to',
      fallbacks: [],
    },
    blockExplorers: { name: 'Plasma Scan', url: 'https://testnet.plasmascan.to' },
    tokens: {
      USDC: '0xE67Fb267022cBA8064Dd388CC2FED724F3120D9D',
      EURC: '0x98AfA0F93Dd993B736399f9074eDcEBD1985A330',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
    ui: {
      iconId: 'plasma',
      name: 'Plasma Testnet',
      color: '#f59e0b',
      gradient: 'linear-gradient(135deg, #f59e0b, #d97706)',
    },
    viemChain: plasmaTestnet,
  },

  X_Layer_Testnet: {
    key: 'X_Layer_Testnet',
    name: 'X Layer Testnet',
    shortName: 'XLAYER',
    chainId: xLayerTestnet.id,
    testnet: true,
    cctpDomain: 37,
    circleBlockchain: 'XLAYER-TESTNET',
    capabilities: {
      send: true,
      bridge: true,
      swap: false,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: true,
      privacy: false,
    },
    adapters: {
      viem: true,
      ethers: true,
      circleWallets: false,
      solana: false,
    },
    nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
    rpcUrls: {
      primary: 'https://testrpc.xlayer.tech',
      fallbacks: ['https://xlayertestrpc.okx.com'],
    },
    blockExplorers: { name: 'OKX Explorer', url: 'https://web3.okx.com/explorer/x-layer-testnet' },
    tokens: {
      USDC: '0xDec90b78111Ba2fc6FC6d84d8B9ec159A2d4b9B3',
    },
    tokenDecimals: { USDC: 6 },
    ui: {
      iconId: 'x-layer',
      name: 'X Layer Testnet',
      color: '#000000',
      gradient: 'linear-gradient(135deg, #1e293b, #0f172a)',
    },
    viemChain: xLayerTestnet,
  },
}

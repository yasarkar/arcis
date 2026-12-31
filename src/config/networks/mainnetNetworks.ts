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
import { chainConfig as opStackChainConfig } from 'viem/op-stack'
import { customArcMainnetRpcs, customSolanaMainnetRpcs, GATEWAY_CONTRACTS, MULTICALL3_CONTRACTS } from './shared.js'
import type { NetworkConfig } from './types.js'

// ─────────────────────────────────────────────────────────────
// 1. CUSTOM MAINNET VIEM CHAIN DEFINITIONS
// ─────────────────────────────────────────────────────────────

const ARC_MAINNET_PUBLIC_RPCS = [
  'https://rpc.mainnet.arc.io',
  'https://rpc.blockdaemon.mainnet.arc.io',
  'https://rpc.drpc.mainnet.arc.io',
  'https://rpc.quicknode.mainnet.arc.io',
] as const

const ARC_MAINNET_HTTP_RPCS: readonly string[] = Array.from(
  new Set([...customArcMainnetRpcs, ...ARC_MAINNET_PUBLIC_RPCS])
)

export const arcMainnet = defineChain({
  id: 5042,
  name: 'Arc',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: {
    default: {
      http: ARC_MAINNET_HTTP_RPCS,
      webSocket: [] as readonly string[],
    },
    public: {
      http: ARC_MAINNET_HTTP_RPCS,
      webSocket: [] as readonly string[],
    },
  },
  blockExplorers: {
    default: { name: 'Arc Explorer', url: 'https://explorer.arc.io' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const hyperEVMMainnet = defineChain({
  id: 999,
  name: 'HyperEVM',
  nativeCurrency: { name: 'Hype', symbol: 'HYPE', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.hyperliquid.xyz/evm', 'https://hyperliquid.drpc.org', 'https://rpc.hyperlend.finance', 'https://rpc.purroofgroup.com'] },
    public: { http: ['https://rpc.hyperliquid.xyz/evm', 'https://hyperliquid.drpc.org', 'https://rpc.hyperlend.finance', 'https://rpc.purroofgroup.com'] },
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
    default: { http: ['https://evm-rpc.sei-apis.com', 'https://sei-evm-rpc.publicnode.com', 'https://sei.drpc.org'] },
    public: { http: ['https://evm-rpc.sei-apis.com', 'https://sei-evm-rpc.publicnode.com', 'https://sei.drpc.org'] },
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
    default: { http: ['https://rpc.soniclabs.com', 'https://sonic-rpc.publicnode.com', 'https://sonic.drpc.org'] },
    public: { http: ['https://rpc.soniclabs.com', 'https://sonic-rpc.publicnode.com', 'https://sonic.drpc.org'] },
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
    default: { http: ['https://mainnet.unichain.org', 'https://unichain-rpc.publicnode.com', 'https://unichain.drpc.org'] },
    public: { http: ['https://mainnet.unichain.org', 'https://unichain-rpc.publicnode.com', 'https://unichain.drpc.org'] },
  },
  blockExplorers: {
    default: { name: 'Uniscan', url: 'https://uniscan.xyz' },
  },
  contracts: MULTICALL3_CONTRACTS,
  formatters: opStackChainConfig.formatters,
  testnet: false,
})

export const worldChainMainnet = defineChain({
  id: 480,
  name: 'World Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://worldchain-mainnet.g.alchemy.com/public', 'https://worldchain.drpc.org', 'https://480.rpc.thirdweb.com'] },
    public: { http: ['https://worldchain-mainnet.g.alchemy.com/public', 'https://worldchain.drpc.org', 'https://480.rpc.thirdweb.com'] },
  },
  blockExplorers: {
    default: { name: 'Worldscan', url: 'https://worldscan.org' },
  },
  contracts: MULTICALL3_CONTRACTS,
  formatters: opStackChainConfig.formatters,
  testnet: false,
})

export const monadMainnet = defineChain({
  id: 143,
  name: 'Monad',
  nativeCurrency: { name: 'Monad', symbol: 'MON', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.monad.xyz', 'https://rpc1.monad.xyz', 'https://rpc3.monad.xyz', 'https://monad-mainnet.drpc.org'] },
    public: { http: ['https://rpc.monad.xyz', 'https://rpc1.monad.xyz', 'https://rpc3.monad.xyz', 'https://monad-mainnet.drpc.org'] },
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
    default: { http: ['https://rpc-gel.inkonchain.com', 'https://rpc-qnd.inkonchain.com', 'https://ink.drpc.org'] },
    public: { http: ['https://rpc-gel.inkonchain.com', 'https://rpc-qnd.inkonchain.com', 'https://ink.drpc.org'] },
  },
  blockExplorers: {
    default: { name: 'Ink Explorer', url: 'https://explorer.inkonchain.com' },
  },
  contracts: MULTICALL3_CONTRACTS,
  formatters: opStackChainConfig.formatters,
  testnet: false,
})

export const lineaMainnet = defineChain({
  id: 59144,
  name: 'Linea',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.linea.build', 'https://linea-rpc.publicnode.com', 'https://1rpc.io/linea', 'https://linea.drpc.org'] },
    public: { http: ['https://rpc.linea.build', 'https://linea-rpc.publicnode.com', 'https://1rpc.io/linea', 'https://linea.drpc.org'] },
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
    default: { http: ['https://rpc.plume.org', 'https://plume.drpc.org'] },
    public: { http: ['https://rpc.plume.org', 'https://plume.drpc.org'] },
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
    default: { name: 'Injective Explorer', url: 'https://blockscout.injective.network' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

export const xdcMainnet = defineChain({
  id: 50,
  name: 'XDC',
  nativeCurrency: { name: 'XDC', symbol: 'XDC', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://xdc.drpc.org', 'https://rpc.ankr.com/xdc', 'https://xdc.public-rpc.com'] },
    public: { http: ['https://xdc.drpc.org', 'https://rpc.ankr.com/xdc', 'https://xdc.public-rpc.com'] },
  },
  blockExplorers: {
    default: { name: 'XDCScan', url: 'https://xdcscan.io' },
  },
  // XDC Mainnet does not deploy Multicall3 at 0xcA11...CA11; omit so viem uses direct eth_call.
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
    default: { http: ['https://evm.cronos.org', 'https://cronos-evm-rpc.publicnode.com', 'https://1rpc.io/cro', 'https://cronos.drpc.org'] },
    public: { http: ['https://evm.cronos.org', 'https://cronos-evm-rpc.publicnode.com', 'https://1rpc.io/cro', 'https://cronos.drpc.org'] },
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
    default: { http: ['https://rpc.morphl2.io', 'https://rpc-quicknode.morphl2.io', 'https://morph.drpc.org'] },
    public: { http: ['https://rpc.morphl2.io', 'https://rpc-quicknode.morphl2.io', 'https://morph.drpc.org'] },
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
    default: { name: 'Pharos Scan', url: 'https://www.pharosscan.xyz' },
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
    default: { http: ['https://xlayerrpc.okx.com', 'https://xlayer.drpc.org', 'https://rpc.xlayer.tech'] },
    public: { http: ['https://xlayerrpc.okx.com', 'https://xlayer.drpc.org', 'https://rpc.xlayer.tech'] },
  },
  blockExplorers: {
    default: { name: 'OKLink Explorer', url: 'https://www.oklink.com/xlayer' },
  },
  contracts: MULTICALL3_CONTRACTS,
  testnet: false,
})

const SOLANA_MAINNET_PUBLIC_RPCS = [
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
  'https://solana-mainnet.rpc.extrnode.com',
] as const

const SOLANA_MAINNET_HTTP_RPCS: readonly string[] = Array.from(
  new Set([...customSolanaMainnetRpcs, ...SOLANA_MAINNET_PUBLIC_RPCS])
)

const solanaMainnetChain = defineChain({
  id: 999000,
  name: 'Solana',
  nativeCurrency: { name: 'SOL', symbol: 'SOL', decimals: 9 },
  rpcUrls: {
    default: { http: SOLANA_MAINNET_HTTP_RPCS },
    public: { http: SOLANA_MAINNET_HTTP_RPCS },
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
      modular: false,
      onramp: true,
      earn: true,
      borrow: true,
      faucet: false,
      privacy: true,
    },
    adapters: { viem: true, ethers: true, circleWallets: true, solana: false },
    nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
    rpcUrls: {
      primary: ARC_MAINNET_HTTP_RPCS[0],
      fallbacks: ARC_MAINNET_HTTP_RPCS.slice(1),
    },
    blockExplorers: { name: 'Arc Explorer', url: 'https://explorer.arc.io' },
    tokens: {
      USDC: '0x3600000000000000000000000000000000000000',
      EURC: '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1',
      WETH: '0x128cC466B61f542da60c70e3aA11c10e19B84EDB',
      cirBTC: '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0',
    },
    tokenDecimals: { USDC: 6, EURC: 6, WETH: 18, cirBTC: 8 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'arc',
      name: 'Arc',
      color: '#182680',
      gradient: 'linear-gradient(90deg, #182680 0%, #4E2A70 50%, #842D56 100%)',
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
      fallbacks: ['https://eth.drpc.org', 'https://1rpc.io/eth'],
    },
    blockExplorers: { name: 'Etherscan', url: 'https://etherscan.io' },
    tokens: {
      USDC: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
      USDT: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
      EURC: '0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c',
      WETH: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
      cirBTC: '0x72DFB2E44f59C5AD2bAFE84314E5b99a7cd5075E',
      WBTC: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599',
      DAI: '0x6B175474E89094C44Da98b954EedeAC495271d0F',
    },
    tokenDecimals: { USDC: 6, USDT: 6, EURC: 6, WETH: 18, cirBTC: 8, WBTC: 8, DAI: 18 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'ethereum',
      name: 'Ethereum',
      color: '#74A0F3',
      gradient: 'linear-gradient(90deg, #202699 0%, #74A0F3 38%, #8FFCF3 68%, #CBA7F5 100%)',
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
      USDT: '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2',
      EURC: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42',
      WETH: '0x4200000000000000000000000000000000000006',
      cbBTC: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
      DAI: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb',
    },
    tokenDecimals: { USDC: 6, USDT: 6, EURC: 6, WETH: 18, cbBTC: 8, DAI: 18 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'base-sepolia',
      name: 'Base',
      color: '#0000FF',
      gradient: 'linear-gradient(90deg, #0000CC 0%, #0000FF 55%, #4D6BFF 100%)',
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
      fallbacks: ['https://arbitrum-one-rpc.publicnode.com', 'https://1rpc.io/arb'],
    },
    blockExplorers: { name: 'Arbiscan', url: 'https://arbiscan.io' },
    tokens: {
      USDC: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
      USDT: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9',
      WETH: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
      WBTC: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f',
      DAI: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1',
    },
    tokenDecimals: { USDC: 6, USDT: 6, WETH: 18, WBTC: 8, DAI: 18 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'arbitrum-sepolia',
      name: 'Arbitrum One',
      color: '#12AAFF',
      gradient: 'linear-gradient(90deg, #213147 0%, #12AAFF 62%, #9DCCED 100%)',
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
      fallbacks: ['https://optimism-rpc.publicnode.com', 'https://optimism.drpc.org'],
    },
    blockExplorers: { name: 'Optimism Explorer', url: 'https://optimistic.etherscan.io' },
    tokens: {
      USDC: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85',
      USDT: '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58',
      WETH: '0x4200000000000000000000000000000000000006',
      WBTC: '0x68f180fcCe6836688e9084f035309E29Bf0A2095',
      DAI: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1',
    },
    tokenDecimals: { USDC: 6, USDT: 6, WETH: 18, WBTC: 8, DAI: 18 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'optimism-sepolia',
      name: 'OP Mainnet',
      color: '#FE0420',
      gradient: 'linear-gradient(90deg, #C80219 0%, #FE0420 58%, #FF5C6C 100%)',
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
      fallbacks: ['https://polygon.drpc.org', 'https://1rpc.io/matic'],
    },
    blockExplorers: { name: 'PolygonScan', url: 'https://polygonscan.com' },
    tokens: {
      USDC: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
      USDT: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F',
      WETH: '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619',
      WBTC: '0x1BFD67037B42Cf73acF2047067bd4F2C47D9BfD6',
      DAI: '0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063',
    },
    tokenDecimals: { USDC: 6, USDT: 6, WETH: 18, WBTC: 8, DAI: 18 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'polygon-amoy',
      name: 'Polygon PoS',
      color: '#7B3FE4',
      gradient: 'linear-gradient(90deg, #7B3FE4 0%, #803BDF 45%, #A726C1 100%)',
    },
    viemChain: polygon,
  },

  Avalanche: {
    key: 'Avalanche',
    name: 'Avalanche',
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
      fallbacks: ['https://avalanche-c-chain-rpc.publicnode.com', 'https://1rpc.io/avax/c'],
    },
    blockExplorers: { name: 'SnowTrace', url: 'https://snowtrace.io' },
    tokens: {
      USDC: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E',
      USDT: '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7',
      EURC: '0xC891EB4cbdEFf6e073e859e987815Ed1505c2ACD',
      WETH: '0x49D5c2BdFfac6CE2BFdB6640F4F80f226bc10bAB',
      WBTC: '0x50b7545627a5162F82A992c33b87aDc75187B218',
    },
    tokenDecimals: { USDC: 6, USDT: 6, EURC: 6, WETH: 18, WBTC: 8 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'avalanche-fuji',
      name: 'Avalanche',
      color: '#E84142',
      gradient: 'linear-gradient(90deg, #B82526 0%, #E84142 58%, #F87171 100%)',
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
      swap: true,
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
      fallbacks: ['https://hyperliquid.drpc.org', 'https://rpc.hyperlend.finance', 'https://rpc.purroofgroup.com'],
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
      color: '#50D2C1',
      gradient: 'linear-gradient(90deg, #072723 0%, #17786B 48%, #50D2C1 100%)',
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
      swap: true,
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
      fallbacks: ['https://sei-evm-rpc.publicnode.com', 'https://sei.drpc.org'],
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
      color: '#DF3C41',
      gradient: 'linear-gradient(90deg, #90305C 0%, #C0354D 52%, #DF3C41 100%)',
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
      swap: true,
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
      fallbacks: ['https://sonic-rpc.publicnode.com', 'https://sonic.drpc.org'],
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
      color: '#111827',
      gradient: 'linear-gradient(90deg, #000000 0%, #273244 62%, #64748B 100%)',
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
      primary: 'https://mainnet.unichain.org',
      fallbacks: ['https://unichain-rpc.publicnode.com', 'https://unichain.drpc.org'],
    },
    blockExplorers: { name: 'Uniscan', url: 'https://uniscan.xyz' },
    tokens: {
      USDC: '0x078D782b760474a361dDA0AF3839290b0EF57AD6',
    },
    tokenDecimals: { USDC: 6 },
    gatewayContracts: GATEWAY_CONTRACTS.mainnet,
    ui: {
      iconId: 'unichain',
      name: 'Unichain',
      color: '#F50DB4',
      gradient: 'linear-gradient(90deg, #B80886 0%, #F50DB4 58%, #FF6CD4 100%)',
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
      swap: true,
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
      fallbacks: ['https://worldchain.drpc.org', 'https://480.rpc.thirdweb.com'],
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
      color: '#0F172A',
      gradient: 'linear-gradient(90deg, #000000 0%, #1E293B 58%, #475569 100%)',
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
      ucw: true,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: false, ethers: false, circleWallets: true, solana: true },
    nativeCurrency: { name: 'SOL', symbol: 'SOL', decimals: 9 },
    rpcUrls: {
      primary: SOLANA_MAINNET_HTTP_RPCS[0],
      fallbacks: SOLANA_MAINNET_HTTP_RPCS.slice(1),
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
      color: '#5DCDC9',
      gradient: 'linear-gradient(90deg, #C44FE2 0%, #73B0D0 42%, #599DB0 68%, #47F8C3 100%)',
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
      swap: true,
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
      fallbacks: ['https://rpc1.monad.xyz', 'https://rpc3.monad.xyz', 'https://monad-mainnet.drpc.org'],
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
      swap: true,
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
      fallbacks: ['https://rpc-qnd.inkonchain.com', 'https://ink.drpc.org'],
    },
    blockExplorers: { name: 'Ink Explorer', url: 'https://explorer.inkonchain.com' },
    tokens: {
      USDC: '0x2D270e6886d130D724215A266106e6832161EAEd',
      EURC: '0x7956dB5b0e49d12CF9f1216BBb8f60e2D719A63f',
    },
    tokenDecimals: { USDC: 6, EURC: 6 },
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
      swap: true,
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
      fallbacks: ['https://linea-rpc.publicnode.com', 'https://1rpc.io/linea', 'https://linea.drpc.org'],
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
      swap: true,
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
      fallbacks: ['https://plume.drpc.org'],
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
    blockExplorers: { name: 'Injective Explorer', url: 'https://blockscout.injective.network' },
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
      swap: true,
      gateway: false,
      unifiedBalance: false,
      ucw: false,
      faucet: false,
      privacy: false,
    },
    adapters: { viem: true, ethers: true, circleWallets: false, solana: false },
    nativeCurrency: { name: 'XDC', symbol: 'XDC', decimals: 18 },
    rpcUrls: {
      primary: 'https://xdc.drpc.org',
      fallbacks: ['https://rpc.ankr.com/xdc', 'https://xdc.public-rpc.com'],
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
      swap: true,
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
      fallbacks: ['https://cronos-evm-rpc.publicnode.com', 'https://1rpc.io/cro', 'https://cronos.drpc.org'],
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
    cctpContracts: {
      tokenMessenger: '0x98706A006bc632Df31CAdFCBD43F38887ce2ca5c',
      messageTransmitter: '0x5b61381Fc9e58E70EfC13a4A97516997019198ee',
    },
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
      swap: true,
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
      fallbacks: ['https://rpc-quicknode.morphl2.io', 'https://morph.drpc.org'],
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
    blockExplorers: { name: 'Pharos Scan', url: 'https://www.pharosscan.xyz' },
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
      fallbacks: ['https://xlayer.drpc.org', 'https://rpc.xlayer.tech'],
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

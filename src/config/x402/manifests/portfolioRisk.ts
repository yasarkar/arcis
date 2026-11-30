// src/config/x402/manifests/portfolioRisk.ts
import type { ServiceManifest } from '../../../types/x402.js'
import { ARC_TESTNET_TOKENS } from '../../arcChain.js'
import {
  DEFAULT_X402_DOMAIN,
  GATEWAY_CONTRACTS,
  CIRCLE_BATCHING_METADATA,
  X402_NETWORKS,
  X402_SCHEMES,
} from '../schemes.js'

const PROVIDER_ADDRESS = '0x360049f5E86E2070f80B0F3Ac9443Bf38e78fC3A'

export const portfolioRiskManifest: ServiceManifest = {
  id: 'arc-portfolio-risk-exposure',
  version: '1.1.0',
  name: 'Full Portfolio & DeFi Health Auditor',
  tagline: 'Wallet, 6 LP Pools, Yield Vault, Multi-Chain Gas & Gateway Exposure in One Audit',
  category: 'Risk & Compliance',
  engine: 'native',
  description:
    'Audits your full on-chain portfolio across Arc wallet tokens, ERC-4626 Yield Vault shares, all 6 Arc V4 AMM LP positions, multi-chain native gas, and Circle Gateway unified USDC.',
  listing: {
    kind: 'official',
    ownerAddress: PROVIDER_ADDRESS,
    createdAt: 1760000000000,
  },
  provider: {
    name: 'Arcis Risk Desk',
    address: PROVIDER_ADDRESS,
    isVerified: true,
    reputationScore: 98,
  },
  pricing: {
    model: 'per_call',
    priceUsdc: 0.004,
    maxAmountUsdc: 0.004,
    protocolFeeBps: 50,
  },
  accepts: [
    {
      scheme: X402_SCHEMES.EXACT,
      network: X402_NETWORKS.CAIP2_ARC_TESTNET,
      asset: ARC_TESTNET_TOKENS.USDC,
      payTo: PROVIDER_ADDRESS,
      amount: '4000',
      maxTimeoutSeconds: CIRCLE_BATCHING_METADATA.MAX_TIMEOUT_SECONDS,
      extra: {
        name: CIRCLE_BATCHING_METADATA.NAME,
        version: CIRCLE_BATCHING_METADATA.VERSION,
        verifyingContract: GATEWAY_CONTRACTS.testnet.gatewayWallet,
      },
      domain: DEFAULT_X402_DOMAIN,
    },
  ],
  serve: {
    method: 'POST',
    path: '/api/x402/arc-portfolio-risk-exposure',
  },
  requestSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['address'],
    properties: {
      address: { type: 'string', pattern: '^0x[a-fA-F0-9]{40}$' },
      includeGatewayBalance: { type: 'boolean' },
    },
  },
  ui: {
    form: [
      {
        name: 'address',
        label: 'Wallet Address',
        type: 'string',
        defaultValue: '0x0000000000000000000000000000000000000000',
        description:
          'Public EVM address to inspect across Arc tokens, Yield Vault, 6 LP pools, and multi-chain gas. No signature is needed from the inspected address.',
        required: true,
      },
      {
        name: 'includeGatewayBalance',
        label: 'Include Gateway Balance',
        type: 'boolean',
        defaultValue: false,
        description: 'Adds the Circle Gateway unified USDC balance read from Circle’s balance API.',
      },
    ],
  },
  examples: {
    request: {
      address: '0x0000000000000000000000000000000000000000',
      includeGatewayBalance: false,
    },
    response: {
      status: 'PORTFOLIO_ANALYZED',
      address: '0x0000000000000000000000000000000000000000',
      totalUsd: 2000,
      concentrationPct: 60,
      stablecoinSharePct: 60,
      holdings: [
        { symbol: 'USDC', balance: 1200, valueUsd: 1200, stablecoin: true },
        { symbol: 'WETH', balance: 0.24, valueUsd: 600, stablecoin: false },
        { symbol: 'ETH', balance: 0.08, valueUsd: 200, stablecoin: false },
        { symbol: 'EURC', balance: 0, valueUsd: 0, stablecoin: true },
        { symbol: 'cirBTC', balance: 0, valueUsd: 0, stablecoin: false },
        { symbol: 'POL', balance: 0, valueUsd: 0, stablecoin: false },
        { symbol: 'AVAX', balance: 0, valueUsd: 0, stablecoin: false },
        { symbol: 'SEI', balance: 0, valueUsd: 0, stablecoin: false },
        { symbol: 'S', balance: 0, valueUsd: 0, stablecoin: false },
      ],
      gatewayBalanceUsdc: null,
      chainExposure: [
        { chain: 'Arc_Testnet', valueUsd: 1800 },
        { chain: 'Ethereum_Sepolia', valueUsd: 200 },
      ],
      defiPositions: {
        vault: {
          vaultAddress: '0x3600000000000000000000000000000000000000',
          shares: '295.50',
          shareDecimals: 6,
          currentValueUsdc: 300,
          pendingYieldUsdc: 4.5,
          hasPosition: true,
          readOk: true,
        },
        lpPools: [
          {
            poolId: 'usdc-weth',
            poolName: 'USDC / WETH',
            contractAddress: '0x0000000000000000000000000000000000000001',
            lpShares: '24.5000',
            poolSharePct: 0.25,
            tokenA: 'USDC',
            tokenB: 'WETH',
            amountA: 400,
            amountB: 0.24,
            valueUsd: 1000,
            pendingFeeA: 1.5,
            pendingFeeB: 0.0006,
            pendingFeesUsd: 3,
            impermanentLossRisk: 'Medium',
            isVolatile: true,
          },
        ],
        totalVaultUsd: 300,
        totalLpUsd: 1000,
        totalPendingFeesUsd: 3,
        totalDefiUsd: 1300,
      },
      allocationBreakdown: {
        walletTokensUsd: 700,
        gatewayUsdc: null,
        vaultUsd: 300,
        lpPoolsUsd: 1000,
      },
      riskFlags: ['HIGH_CONCENTRATION', 'LP_IMPERMANENT_LOSS_EXPOSURE', 'UNCLAIMED_DEFI_REWARDS'],
      report: {
        schema: 'arcis.institutional-report/v1',
        reportId: 'arcis-rep-example-portfolio-0001',
        kind: 'PORTFOLIO_EXPOSURE',
        serviceId: 'arc-portfolio-risk-exposure',
        title: 'Portfolio Risk & Exposure Report',
        subject: { type: 'WALLET', identifier: '0x0000000000000000000000000000000000000000' },
        issuedAt: '2026-10-14T12:00:00.000Z',
        asOf: '2026-10-14T12:00:00.000Z',
        freshness: { state: 'CURRENT', ageSeconds: 0 },
        coverage: { measuredReads: 21, expectedReads: 21, coveragePct: 100, state: 'COMPLETE' },
        dataQuality: { grade: 'A', rationale: 'All 21 expected reads succeeded.' },
        riskRegister: [
          {
            id: 'HIGH_CONCENTRATION',
            category: 'CONCENTRATION',
            severity: 'MEDIUM',
            title: 'Single-asset concentration above 50%',
            finding: 'USDC represents 60.0% of the measured $2,000.00 portfolio.',
            evidence: { dominantAsset: 'USDC', concentrationPct: 60, totalUsd: 2000 },
            threshold: 'MEDIUM >= 50%, HIGH >= 75%',
            remediation:
              'Review single-asset exposure against your mandate; moving USDC across chains or into a USDC vault does not change USDC asset concentration.',
            advisoryOnly: true,
          },
          {
            id: 'LP_IMPERMANENT_LOSS_EXPOSURE',
            category: 'MARKET_STRUCTURE',
            severity: 'MEDIUM',
            title: 'Volatile AMM LP impermanent loss exposure',
            finding: '1 volatile Arc V4 AMM LP pool accounts for $1,000.00 (50.0% of measured portfolio).',
            evidence: { volatilePoolCount: 1, totalVolatileLpUsd: 1000, portfolioSharePct: 50 },
            threshold: 'MEDIUM > $100 in volatile LP pools',
            remediation:
              'Monitor pool price divergence against earned swap fees; adjust or withdraw LP liquidity if impermanent loss exceeds fee accrual.',
            advisoryOnly: true,
          },
          {
            id: 'UNCLAIMED_DEFI_REWARDS',
            category: 'DISCLOSURE',
            severity: 'INFO',
            title: 'Unclaimed Arc DeFi yield & swap fees',
            finding: 'Measured unclaimed DeFi rewards total $7.50 ($4.50 vault yield + $3.00 LP fees).',
            evidence: { vaultPendingYieldUsdc: 4.5, lpPendingFeesUsd: 3, totalPendingRewardsUsd: 7.5 },
            threshold: 'INFO when pending vault yield or LP swap fees > 0',
            remediation: 'Claim accrued LP swap fees or harvest/compound vault yield when economical.',
            advisoryOnly: true,
          },
        ],
        riskSummary: {
          highestSeverity: 'MEDIUM',
          counts: { CRITICAL: 0, HIGH: 0, MEDIUM: 2, LOW: 0, INFO: 1 },
        },
        methodology: [
          'Wallet token balances are read with eth_call balanceOf() against the Arc Testnet ERC-20 contracts (USDC, EURC, WETH, cirBTC).',
          'Active Arc DeFi positions are read live from the ERC-4626 USDC Yield Vault and all 6 Arc V4 AMM pools (LP shares, pro-rata underlying reserves and pending fees).',
          'Native gas balances are read from the configured Sepolia, Amoy, Fuji, Sei and Sonic RPC endpoints.',
          'Concentration is the largest single holding over the measured total and stablecoin share is the stablecoin value over that same total; neither is a modelled risk score.',
        ],
        limitations: [
          'Held assets cover Arc Testnet ERC-20 wallet balances, ERC-4626 USDC Yield Vault shares, all 6 Arc V4 AMM LP positions, native gas across supported testnets, and optional Circle Gateway unified USDC; unlisted tokens are outside the measurement.',
          'USD values come from the application price service and are indicative feed values, not executable quotes.',
          'No historical series is read, so no drawdown, volatility or time-weighted exposure is computed.',
          'Every finding is an observation about measured exposure. The service submits no transaction and recommends no trade.',
        ],
        disclosure: {
          readOnly: true,
          advisoryOnly: true,
          notInvestmentAdvice: true,
          disclaimer:
            'Illustrative example matching the v1.1 output shape. Live calls read on-chain state and emit advisory-only exposure observations, not investment advice or a risk score.',
        },
      },
      readAt: 1760443200000,
      unavailable: [],
      limitations: [
        'Held assets cover Arc Testnet ERC-20 wallet balances, ERC-4626 USDC Yield Vault shares, all 6 Arc V4 AMM LP positions, native gas across supported testnets, and optional Circle Gateway unified USDC; unlisted tokens are outside the measurement.',
        'USD values come from the application price service and are indicative feed values, not executable quotes.',
        'No historical series is read, so no drawdown, volatility or time-weighted exposure is computed.',
        'Every finding is an observation about measured exposure. The service submits no transaction and recommends no trade.',
      ],
      note: 'Illustrative v1.1 example — balances are read live at call time. Concentration and stablecoin share are arithmetic on the measured total, not a risk score.',
    },
  },
  sla: {
    p95LatencyMs: 2500,
    uptimePct: 99.6,
    successRate: 99.6,
  },
  healthcheckUrl: '/api/x402/health/arc-portfolio-risk-exposure',
  agentPrompts: [
    'Audit this Arc wallet across tokens, Yield Vault, 6 LP pools, and multi-chain gas',
    'How concentrated is this Arc wallet’s stablecoin exposure?',
    'Include the Gateway balance in this portfolio exposure report',
  ],
  tags: ['DeFi-Audit', 'Risk-Register', 'LP-Vaults', 'Multi-Chain'],
}

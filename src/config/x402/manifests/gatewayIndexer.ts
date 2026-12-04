// src/config/x402/manifests/gatewayIndexer.ts
import type { ServiceManifest } from '../../../types/x402.js'
import { ARC_TESTNET_TOKENS } from '../../arcChain.js'
import {
  DEFAULT_X402_DOMAIN,
  GATEWAY_CONTRACTS,
  CIRCLE_BATCHING_METADATA,
  X402_NETWORKS,
  X402_SCHEMES,
} from '../schemes.js'

export const gatewayIndexerManifest: ServiceManifest = {
  id: 'arc-cross-chain-gateway-flow-indexer',
  version: '1.0.0',
  name: 'Cross-Chain Gateway Flow Monitor',
  tagline: 'Live On-Chain USDC Inflows & Outflows Between Arc and Connected Chains',
  category: 'Cross-Chain Gateway',
  engine: 'native',
  description:
    'Reads Circle Gateway contract events on Arc L1 to track live USDC inflows, outflows, top source chains, and whale transfers with institutional report grading.',
  listing: {
    kind: 'official',
    ownerAddress: '0x5407d034bf3ed112646252AfA7A76c5E3d18CE4B',
    createdAt: 1760000000000,
  },
  provider: {
    name: 'Circle Gateway Analytics Collective',
    address: '0x5407d034bf3ed112646252AfA7A76c5E3d18CE4B',
  },
  pricing: {
    model: 'per_call',
    priceUsdc: 0.003,
    maxAmountUsdc: 0.003,
    protocolFeeBps: 50,
  },
  accepts: [
    {
      scheme: X402_SCHEMES.EXACT,
      network: X402_NETWORKS.CAIP2_ARC_TESTNET,
      asset: ARC_TESTNET_TOKENS.USDC,
      payTo: '0x5407d034bf3ed112646252AfA7A76c5E3d18CE4B',
      amount: '3000',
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
    method: 'GET',
    path: '/api/x402/arc-cross-chain-gateway-flow-indexer',
  },
  requestSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['timeWindow'],
    properties: {
      timeWindow: {
        type: 'string',
        enum: ['1h', '24h', '7d'],
      },
    },
  },
  ui: {
    form: [
      {
        name: 'timeWindow',
        label: 'Time Window',
        type: 'select',
        defaultValue: '1h',
        options: [
          { label: 'Past 1 Hour', value: '1h' },
          { label: 'Past 24 Hours', value: '24h' },
          { label: 'Past 7 Days', value: '7d' },
        ],
        description: 'Timeframe window to analyze.',
        required: true,
      },
    ],
  },
  examples: {
    request: {
      timeWindow: '1h',
    },
    // Shape only, and it says so: `status` is 'EXAMPLE' and every measured field is null.
    // A real response reads the Circle Gateway contracts on Arc L1 (GatewayMinter.AttestationUsed
    // for inflow, GatewayWallet.GatewayBurned for outflow) and reports `status` as LIVE / STALE /
    // UNAVAILABLE together with the `readAt` time it was read; when the read yields nothing the
    // service says so with its read time instead of substituting a number.
    response: {
      report: {
        schema: 'arcis.institutional-report/v1',
        reportId: null,
        kind: 'GATEWAY_FLOW',
        serviceId: 'arc-cross-chain-gateway-flow-indexer',
        title: 'Cross-Chain Gateway Flow Report',
        subject: { type: 'NETWORK', identifier: 'Arc Testnet (1h)' },
        issuedAt: null,
        asOf: null,
        freshness: { state: 'UNKNOWN', ageSeconds: null },
        coverage: { measuredReads: 0, expectedReads: 2, coveragePct: 0, state: 'INSUFFICIENT' },
        dataQuality: { grade: 'UNRATED', rationale: 'Illustrative shape only — no measurement was taken.' },
        riskRegister: [],
        riskSummary: { highestSeverity: null, counts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 } },
        methodology: [
          'GatewayMinter.AttestationUsed logs are the mint side (USDC arriving on Arc) and GatewayWallet.GatewayBurned logs are the burn side (USDC leaving Arc), summed in exact micro-USDC BigInt units.',
        ],
        limitations: [
          'Only Circle Gateway contract activity is measured; USDC moved by other rails (direct CCTP v2 burns, exchange transfers) is outside this report.',
        ],
        disclosure: {
          readOnly: true,
          advisoryOnly: true,
          notInvestmentAdvice: true,
          disclaimer:
            'Read-only measurement. No transaction was signed, submitted or advised, and this report is not investment, legal or tax advice.',
        },
      },
      limitations: [
        'Only Circle Gateway contract activity is measured; USDC moved by other rails (direct CCTP v2 burns, exchange transfers) is outside this report.',
      ],
      unavailable: [],
      status: 'EXAMPLE',
      source:
        'Circle Gateway contracts on Arc L1: GatewayMinter.AttestationUsed + GatewayWallet.GatewayBurned logs',
      readAt: null,
      ageSeconds: null,
      timeWindow: '1h',
      requestedWindowSeconds: 3600,
      grossInflowUsdc: null,
      grossOutflowUsdc: null,
      netUsdcInflowUsdc: null,
      transferCount: null,
      inflowTransferCount: null,
      outflowTransferCount: null,
      whaleTransferCount: null,
      topSourceChains: [{ chain: '<resolved from AttestationUsed.sourceDomain>', domain: null, inflowUsdc: null, sharePct: null }],
      flowDirection: null,
      window: {
        fromBlock: null,
        toBlock: null,
        scannedBlocks: null,
        requestedSeconds: 3600,
        secondsPerBlock: null,
        coveredSeconds: null,
        partialWindow: null,
      },
      note: 'Illustrative shape only — no measurement was taken. A real response carries status LIVE (or STALE / UNAVAILABLE) and the readAt time of the on-chain read.',
    },
  },
  healthcheckUrl: '/api/x402/health/arc-cross-chain-gateway-flow-indexer',
  agentPrompts: [
    'Track live USDC inflows and outflows on Arc over the last 24 hours',
    'Which connected chains are sending the most USDC liquidity to Arc right now?',
  ],
  tags: ['USDC-Flows', 'Whale-Monitor', 'On-Chain-Logs', 'Net-Inflow'],
}

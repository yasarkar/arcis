// src/services/x402/portfolioRisk.ts
// Portfolio exposure for the priced AI service `arc-portfolio-risk-exposure`.
//
// Holdings are read from Arc Testnet ERC-20 contracts; the optional Gateway leg is read from
// Circle's Gateway balance API. A failed read never becomes a zero: the field is null, the
// total is withheld, and the reason is listed. Concentration and stablecoin share are arithmetic
// on the measured total, not a risk score.
//
// The response also carries the shared institutional envelope (`institutionalReport.ts`) under
// `report`: identity, freshness, read coverage, a data-quality grade and a graded risk register
// with evidence, threshold and remediation per finding. `riskFlags` is kept for older callers.

import { formatUnits, getAddress, type Address } from 'viem'
import { ARC_TOKENS, IS_TESTNET } from '../../config/arcChain.js'
import { DOMAIN_TO_CHAIN } from '../../config/gatewayConfig.js'
import { ARCIS_POOLS, ERC20_ABI } from '../../config/poolsConfig.js'
import { getGatewayBalances } from '../gatewayService.js'
import { getArcPublicClient, getResilientPublicClient, resilientGetBalance, resilientReadContract } from '../rpc/index.js'
import { getVerifiedLiveTokenPrices, normalizeTokenSymbol } from '../tokenPriceService.js'
import {
  buildInstitutionalReport,
  institutionalRisk,
  type InstitutionalReport,
  type InstitutionalRisk,
} from './institutionalReport.js'
import {
  readArcDefiPositions,
  type ArcLpPosition,
  type ArcVaultPositionSummary,
} from './arcDefiPositions.js'

export const PORTFOLIO_RISK_SERVICE_ID = 'arc-portfolio-risk-exposure'

const REPORT_TITLE = 'Portfolio Risk & Exposure Report'

const REPORT_LIMITATIONS = [
  'Held assets cover Arc Testnet ERC-20 wallet balances, ERC-4626 USDC Yield Vault shares, all 6 Arc V4 AMM LP positions, native gas across supported testnets, and optional Circle Gateway unified USDC; unlisted tokens are outside the measurement.',
  'USD values come from the application price service and are indicative feed values, not executable quotes.',
  'No historical series is read, so no drawdown, volatility or time-weighted exposure is computed.',
  'Every finding is an observation about measured exposure. The service submits no transaction and recommends no trade.',
]

export const PORTFOLIO_TOKENS = [
  { symbol: 'USDC', address: ARC_TOKENS.USDC as Address, decimals: 6, stablecoin: true },
  { symbol: 'EURC', address: ARC_TOKENS.EURC as Address, decimals: 6, stablecoin: true },
  { symbol: 'WETH', address: ARC_TOKENS.WETH as Address, decimals: 18, stablecoin: false },
  { symbol: 'cirBTC', address: ARC_TOKENS.cirBTC as Address, decimals: 8, stablecoin: false },
] as const

export interface NativeChainSpec {
  chainKey: string
  symbol: string
  name: string
  decimals: number
}

export const PORTFOLIO_NATIVE_SPECS = [
  {
    symbol: 'ETH',
    chains: [
      'Ethereum_Sepolia',
      'Base_Sepolia',
      'Arbitrum_Sepolia',
      'Optimism_Sepolia',
      'Unichain_Sepolia',
      'World_Chain_Sepolia',
    ] as const,
    decimals: 18,
    stablecoin: false,
  },
  {
    symbol: 'POL',
    chains: ['Polygon_Amoy_Testnet'] as const,
    decimals: 18,
    stablecoin: false,
  },
  {
    symbol: 'AVAX',
    chains: ['Avalanche_Fuji'] as const,
    decimals: 18,
    stablecoin: false,
  },
  {
    symbol: 'SEI',
    chains: ['Sei_Testnet'] as const,
    decimals: 18,
    stablecoin: false,
  },
  {
    symbol: 'S',
    chains: ['Sonic_Testnet'] as const,
    decimals: 18,
    stablecoin: false,
  },
] as const

export const NATIVE_SYMBOLS = ['ETH', 'POL', 'AVAX', 'SEI', 'S'] as const

export interface TokenHolding {
  symbol: string
  balance: number | null
  valueUsd: number | null
  stablecoin: boolean
}

export interface ChainExposure {
  chain: string
  valueUsd: number | null
}

export interface PortfolioRiskResult {
  status: 'PORTFOLIO_ANALYZED' | 'PARTIAL' | 'UNAVAILABLE' | 'INVALID_ADDRESS'
  address: string
  totalUsd: number | null
  concentrationPct: number | null
  stablecoinSharePct: number | null
  holdings: TokenHolding[]
  gatewayBalanceUsdc: number | null
  chainExposure: ChainExposure[]
  defiPositions?: {
    vault: ArcVaultPositionSummary
    lpPools: ArcLpPosition[]
    totalVaultUsd: number | null
    totalLpUsd: number | null
    totalPendingFeesUsd: number | null
    totalDefiUsd: number | null
  }
  allocationBreakdown?: {
    walletTokensUsd: number | null
    gatewayUsdc: number | null
    vaultUsd: number | null
    lpPoolsUsd: number | null
  }
  riskFlags: string[]
  /** Institutional envelope: identity, freshness, coverage, grade, graded risk register. */
  report: InstitutionalReport
  readAt: number
  unavailable: string[]
  limitations: string[]
  reason?: string
  note: string
}

const round6 = (value: number): number => Number(value.toFixed(6))
const roundTokenAmount = (value: number, decimals: number): number => {
  if (value === 0) return 0
  if (decimals >= 8 && Math.abs(value) < 0.001) return Number(value.toFixed(8))
  return round6(value)
}

export function isValidPortfolioAddress(address: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(address)
}

/**
 * Canonical checksummed form of an address, or null when it is not 20 bytes.
 * Casing is normalised before checksumming so a pasted address with a wrong mixed-case
 * checksum is still read as the same account instead of failing the RPC call.
 */
function normalizeAddress(address: string): string | null {
  if (!isValidPortfolioAddress(address)) return null
  try {
    return getAddress(address.toLowerCase())
  } catch {
    return null
  }
}

function priceFor(prices: Record<string, number>, symbol: string): number | null {
  const normalized = normalizeTokenSymbol(symbol)
  const candidates = [prices[symbol], prices[symbol.toUpperCase()], prices[normalized]]
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
      return candidate
    }
  }
  return null
}

/**
 * Reads the address's Arc token balances, multi-chain native gas balances, and Circle Gateway unified balance.
 * Read-only: the address is public data and no other caller data is touched.
 */
export async function readPortfolioRisk(input: {
  address: string
  includeGatewayBalance?: boolean
}): Promise<PortfolioRiskResult> {
  const readAt = Date.now()
  const requestedAddress = String(input.address || '').trim()
  const address = normalizeAddress(requestedAddress)
  const includeGatewayBalance = input.includeGatewayBalance === true
  const note = includeGatewayBalance
    ? 'Balances are read from Arc Testnet token contracts, multi-chain native gas balances, and Circle Gateway at call time; USD values use the app price service. Concentration and stablecoin share reflect unified asset exposure across Arc wallet, connected testnets, and Gateway balances.'
    : 'Balances are read from Arc Testnet token contracts and multi-chain native gas balances at call time; USD values use the app price service. Concentration and stablecoin share are arithmetic on the measured total, not a risk score.'

  const totalNativeChainReads = PORTFOLIO_NATIVE_SPECS.reduce((sum, spec) => sum + spec.chains.length, 0)
  const defaultDefiReadsCount = 1 + ARCIS_POOLS.filter((p) => p.isLpPool && p.isLiveOnChain).length
  let expectedReads =
    PORTFOLIO_TOKENS.length + totalNativeChainReads + defaultDefiReadsCount + (includeGatewayBalance ? 1 : 0)

  const reportFor = (args: {
    subject: string
    measuredReads: number
    risks: InstitutionalRisk[]
    issuedAt: number
  }): InstitutionalReport =>
    buildInstitutionalReport({
      kind: 'PORTFOLIO_EXPOSURE',
      serviceId: PORTFOLIO_RISK_SERVICE_ID,
      title: REPORT_TITLE,
      subject: { type: 'WALLET', identifier: args.subject },
      issuedAt: args.issuedAt,
      asOf: args.issuedAt,
      coverage: { measuredReads: args.measuredReads, expectedReads },
      risks: args.risks,
      methodology: [
        'Wallet token balances are read with eth_call balanceOf() against the Arc Testnet ERC-20 contracts (USDC, EURC, WETH, cirBTC).',
        'Active Arc DeFi positions are read live from the ERC-4626 USDC Yield Vault and all 6 Arc V4 AMM pools (LP shares, pro-rata underlying reserves and pending fees).',
        'Native gas balances are read from the configured Sepolia, Amoy, Fuji, Sei and Sonic RPC endpoints.',
        'USD values apply the application price service; an unpriced nonzero balance withholds the total instead of contributing zero.',
        includeGatewayBalance
          ? 'The Circle Gateway unified USDC balance is read from Circle’s balance API and folded into the USDC leg.'
          : 'The Circle Gateway unified balance is excluded because includeGatewayBalance is false.',
        'Concentration is the largest single holding over the measured total and stablecoin share is the stablecoin value over that same total; neither is a modelled risk score.',
      ],
      limitations: REPORT_LIMITATIONS,
    })

  if (address === null) {
    return {
      status: 'INVALID_ADDRESS',
      address: requestedAddress,
      totalUsd: null,
      concentrationPct: null,
      stablecoinSharePct: null,
      holdings: [],
      gatewayBalanceUsdc: null,
      chainExposure: [],
      riskFlags: ['INVALID_ADDRESS'],
      report: reportFor({
        subject: requestedAddress,
        measuredReads: 0,
        issuedAt: readAt,
        risks: [
          institutionalRisk({
            id: 'INVALID_ADDRESS',
            category: 'DATA_QUALITY',
            severity: 'HIGH',
            title: 'Subject address is not a 20-byte hex account',
            finding: 'No read was attempted because the supplied subject is not a 20-byte hex address.',
            evidence: { address: requestedAddress },
            threshold: 'Subject must match ^0x[a-fA-F0-9]{40}$.',
            remediation: 'Re-issue the call with a checksummed or lowercase 20-byte address.',
          }),
        ],
      }),
      readAt,
      unavailable: [
        ...PORTFOLIO_TOKENS.map((token) => `${token.symbol} wallet balance`),
        'Arc USDC Yield Vault',
        ...ARCIS_POOLS.filter((p) => p.isLpPool && p.isLiveOnChain).map((p) => `${p.name} LP`),
        ...PORTFOLIO_NATIVE_SPECS.flatMap((spec) =>
          spec.chains.map((chain) => `${spec.symbol} (${chain}) balance`)
        ),
        ...(includeGatewayBalance ? ['Circle Gateway unified balance'] : []),
      ],
      limitations: REPORT_LIMITATIONS,
      reason: 'A 20-byte hex address is required to read a portfolio.',
      note,
    }
  }

  let prices: Record<string, number> = {}
  try {
    prices = await getVerifiedLiveTokenPrices()
  } catch {
    prices = {}
  }

  // 1. Read Arc token contracts
  const client = getArcPublicClient()
  const reads = await Promise.all(
    PORTFOLIO_TOKENS.map((token) =>
      resilientReadContract(client, {
        address: token.address,
        abi: ERC20_ABI,
        functionName: 'balanceOf',
        args: [address as Address],
      })
        .then((raw) => ({ symbol: token.symbol, raw: raw as bigint }))
        .catch(() => ({ symbol: token.symbol, raw: null }))
    )
  )

  // 2. Read Multi-Chain Native Gas Balances (ETH, POL, AVAX, SEI, S)
  const nativeChainExposure: Array<{ chain: string; valueUsd: number | null }> = []
  const nativeResults = await Promise.all(
    PORTFOLIO_NATIVE_SPECS.map(async (spec) => {
      const chainReads = await Promise.all(
        spec.chains.map(async (chainKey) => {
          try {
            const chainClient = typeof getResilientPublicClient === 'function' ? getResilientPublicClient(chainKey) : null
            if (!chainClient || typeof resilientGetBalance !== 'function') {
              return { chainKey, raw: null }
            }
            const raw = await resilientGetBalance(chainClient, { address: address as Address })
            return { chainKey, raw }
          } catch {
            return { chainKey, raw: null }
          }
        })
      )

      const failedChains = chainReads.filter((r) => r.raw === null).map((r) => r.chainKey)
      const succeededCount = chainReads.length - failedChains.length
      const price = priceFor(prices, spec.symbol)

      let rawTotalBal = 0
      for (const r of chainReads) {
        if (r.raw !== null && r.raw > 0n) {
          const bal = Number(formatUnits(r.raw, spec.decimals))
          if (Number.isFinite(bal) && bal > 0) {
            rawTotalBal += bal
            nativeChainExposure.push({
              chain: r.chainKey,
              valueUsd: price !== null ? round6(bal * price) : null,
            })
          }
        }
      }

      if (failedChains.length > 0) {
        return {
          symbol: spec.symbol,
          decimals: spec.decimals,
          rawBalance: null as number | null,
          stablecoin: spec.stablecoin,
          succeededCount,
          failedChains,
          totalChains: spec.chains.length,
        }
      }

      return {
        symbol: spec.symbol,
        decimals: spec.decimals,
        rawBalance: rawTotalBal,
        stablecoin: spec.stablecoin,
        succeededCount,
        failedChains,
        totalChains: spec.chains.length,
      }
    })
  )

  const unavailable: string[] = []
  const addUnavailable = (label: string) => {
    if (!unavailable.includes(label)) unavailable.push(label)
  }

  interface HoldingEntry {
    symbol: string
    decimals: number
    rawBalance: number | null
    valueUsd: number | null
    stablecoin: boolean
  }

  const holdingEntries: HoldingEntry[] = PORTFOLIO_TOKENS.map((token) => {
    const read = reads.find((item) => item.symbol === token.symbol)
    if (!read || read.raw === null) {
      addUnavailable(`${token.symbol} wallet balance`)
      return { symbol: token.symbol, decimals: token.decimals, rawBalance: null, valueUsd: null, stablecoin: token.stablecoin }
    }
    const rawBalance = Number(formatUnits(read.raw, token.decimals))
    const price = priceFor(prices, token.symbol)
    if (price === null && rawBalance > 0) addUnavailable(`${token.symbol} USD price`)
    return {
      symbol: token.symbol,
      decimals: token.decimals,
      rawBalance,
      valueUsd: rawBalance === 0 ? 0 : price === null ? null : round6(rawBalance * price),
      stablecoin: token.stablecoin,
    }
  })

  // Append native multi-chain holdings (ETH, POL, AVAX, SEI, S)
  for (const n of nativeResults) {
    if (n.rawBalance === null) {
      const label =
        n.totalChains > 1 && n.failedChains.length < n.totalChains
          ? `${n.symbol} wallet balance (${n.failedChains.join(', ')})`
          : `${n.symbol} wallet balance`
      addUnavailable(label)
      holdingEntries.push({ symbol: n.symbol, decimals: n.decimals, rawBalance: null, valueUsd: null, stablecoin: n.stablecoin })
    } else {
      const price = priceFor(prices, n.symbol)
      if (price === null && n.rawBalance > 0) addUnavailable(`${n.symbol} USD price`)
      holdingEntries.push({
        symbol: n.symbol,
        decimals: n.decimals,
        rawBalance: n.rawBalance,
        valueUsd: n.rawBalance === 0 ? 0 : price === null ? null : round6(n.rawBalance * price),
        stablecoin: n.stablecoin,
      })
    }
  }

  const usdcPrice = priceFor(prices, 'USDC')
  let gatewayBalanceUsdc: number | null = null
  let gatewayExposure: ChainExposure[] = []
  const [gatewayOutcome, defiPositions] = await Promise.all([
    includeGatewayBalance
      ? getGatewayBalances(address, IS_TESTNET ? 'testnet' : 'mainnet')
          .then((response) => {
            if (!Array.isArray(response?.balances)) {
              throw new Error('Gateway returned a malformed balances payload')
            }
            const parsed = response.balances.map((item) => {
              const rawVal = item?.balance
              const validRaw =
                typeof rawVal === 'number'
                  ? Number.isFinite(rawVal)
                  : typeof rawVal === 'string' && rawVal.trim() !== ''
              const balance = validRaw ? Number(rawVal) : Number.NaN
              return {
                chain: DOMAIN_TO_CHAIN[Number(item.domain)] || `domain:${item.domain}`,
                balance,
              }
            })
            if (parsed.some((item) => !Number.isFinite(item.balance) || item.balance < 0)) {
              throw new Error('Gateway returned an unparseable balance')
            }
            return {
              ok: true as const,
              total: round6(parsed.reduce((sum, item) => sum + item.balance, 0)),
              exposure: parsed
                .filter((item) => item.balance > 0)
                .map((item) => ({
                  chain: item.chain,
                  valueUsd: usdcPrice !== null ? round6(item.balance * usdcPrice) : null,
                })),
            }
          })
          .catch(() => ({ ok: false as const, total: null, exposure: [] as ChainExposure[] }))
      : Promise.resolve({ ok: true as const, total: null, exposure: [] as ChainExposure[] }),
    readArcDefiPositions(address as Address, prices),
  ])

  // Sync expectedReads with the live DeFi reader count (1 Vault + live LP pools).
  expectedReads =
    PORTFOLIO_TOKENS.length + totalNativeChainReads + defiPositions.expectedReads + (includeGatewayBalance ? 1 : 0)

  if (includeGatewayBalance) {
    if (gatewayOutcome.ok) {
      gatewayBalanceUsdc = gatewayOutcome.total
      gatewayExposure = gatewayOutcome.exposure
      if (gatewayBalanceUsdc !== null && gatewayBalanceUsdc > 0 && usdcPrice === null) {
        addUnavailable('USDC USD price')
      }
    } else {
      addUnavailable('Circle Gateway unified balance')
    }
  }
  for (const item of defiPositions.unavailable) {
    addUnavailable(item)
  }

  // Snapshot liquid wallet totals BEFORE folding Vault, LP, and Gateway legs into unified holdings.
  const arcWalletEntries = holdingEntries.filter((h) => PORTFOLIO_TOKENS.some((t) => t.symbol === h.symbol))
  const arcWalletTokensComplete = arcWalletEntries.every(
    (entry) => entry.rawBalance !== null && (entry.valueUsd !== null || entry.rawBalance === 0)
  )
  const arcWalletTotal = arcWalletEntries.reduce((sum, entry) => sum + (entry.valueUsd ?? 0), 0)

  const nativeWalletEntries = holdingEntries.filter((h) => NATIVE_SYMBOLS.includes(h.symbol as any))
  const nativeWalletTokensComplete = nativeWalletEntries.every(
    (entry) => entry.rawBalance !== null && (entry.valueUsd !== null || entry.rawBalance === 0)
  )
  const nativeWalletTotal = nativeWalletEntries.reduce((sum, entry) => sum + (entry.valueUsd ?? 0), 0)

  const walletTokensComplete = arcWalletTokensComplete && nativeWalletTokensComplete
  const defiValued = defiPositions.totalDefiUsd !== null
  const arcChainComplete = arcWalletTokensComplete && defiPositions.allReadsOk && defiValued

  const walletTotal = round6(arcWalletTotal + nativeWalletTotal)
  const defiTotalUsd = defiPositions.totalDefiUsd ?? 0

  // Fold underlying Vault + LP tokens into asset-level holdings so concentration & stablecoin share
  // reflect the wallet's complete on-chain DeFi exposure.
  for (const underlying of defiPositions.underlyingAssets) {
    const idx = holdingEntries.findIndex((h) => h.symbol.toUpperCase() === underlying.symbol.toUpperCase())
    if (idx !== -1) {
      if (holdingEntries[idx].rawBalance !== null) {
        const existing = holdingEntries[idx]
        const mergedRawBal = (existing.rawBalance ?? 0) + underlying.amount
        const price = priceFor(prices, existing.symbol)
        if (mergedRawBal > 0 && price === null) addUnavailable(`${existing.symbol} USD price`)
        holdingEntries[idx] = {
          ...existing,
          rawBalance: mergedRawBal,
          valueUsd: mergedRawBal === 0 ? 0 : price !== null ? round6(mergedRawBal * price) : null,
        }
      }
    } else {
      const price = priceFor(prices, underlying.symbol)
      if (underlying.amount > 0 && price === null) addUnavailable(`${underlying.symbol} USD price`)
      holdingEntries.push({
        symbol: underlying.symbol,
        decimals: 6,
        rawBalance: underlying.amount,
        valueUsd: underlying.amount === 0 ? 0 : price !== null ? round6(underlying.amount * price) : null,
        stablecoin: underlying.stablecoin,
      })
    }
  }

  // When Gateway is included and available, unify Gateway USDC into the USDC holding using the
  // exact same live USDC price so asset totals, chain exposure, and percentages stay algebraically identical.
  const gatewayComplete = !includeGatewayBalance || gatewayBalanceUsdc !== null
  const gatewayUsd =
    gatewayBalanceUsdc === null
      ? null
      : gatewayBalanceUsdc === 0
        ? 0
        : usdcPrice !== null
          ? round6(gatewayBalanceUsdc * usdcPrice)
          : null

  const usdcHoldingIndex = holdingEntries.findIndex((h) => h.symbol === 'USDC')
  if (
    includeGatewayBalance &&
    gatewayComplete &&
    gatewayBalanceUsdc !== null &&
    usdcHoldingIndex !== -1 &&
    holdingEntries[usdcHoldingIndex].rawBalance !== null
  ) {
    const usdcEntry = holdingEntries[usdcHoldingIndex]
    const unifiedRawBal = (usdcEntry.rawBalance ?? 0) + gatewayBalanceUsdc
    if (unifiedRawBal > 0 && usdcPrice === null) addUnavailable('USDC USD price')
    holdingEntries[usdcHoldingIndex] = {
      ...usdcEntry,
      rawBalance: unifiedRawBal,
      valueUsd: unifiedRawBal === 0 ? 0 : usdcPrice !== null ? round6(unifiedRawBal * usdcPrice) : null,
    }
  }

  const holdings: TokenHolding[] = holdingEntries.map((entry) => ({
    symbol: entry.symbol,
    balance: entry.rawBalance === null ? null : roundTokenAmount(entry.rawBalance, entry.decimals),
    valueUsd: entry.valueUsd,
    stablecoin: entry.stablecoin,
  }))

  // Evaluate completeness AFTER DeFi & Gateway folding so unpriced underlying/Gateway assets
  // always fail closed and never produce 0% stablecoin share or >100% concentration.
  const balancesComplete = holdingEntries.every((entry) => entry.rawBalance !== null) && defiPositions.allReadsOk
  const unpricedPositions = holdingEntries.filter(
    (entry) => entry.valueUsd === null && (entry.rawBalance ?? 0) > 0
  ).length
  const gatewayValued = !includeGatewayBalance || !gatewayComplete || gatewayUsd !== null
  const pricesComplete =
    unpricedPositions === 0 && (defiPositions.allReadsOk ? defiValued : true) && gatewayValued

  const complete = balancesComplete && pricesComplete && gatewayComplete
  // Derive totalUsd directly from the unified holdings sum so sum(holdings.valueUsd) === totalUsd
  // and concentrationPct / stablecoinSharePct stay strictly bounded in [0, 100].
  const totalUsd = complete
    ? round6(holdings.reduce((sum, holding) => sum + (holding.valueUsd ?? 0), 0))
    : null

  // True asset-level concentration across all holdings (wallet + DeFi + Gateway)
  const measuredValues = holdings
    .filter((holding) => holding.valueUsd !== null)
    .map((holding) => holding.valueUsd as number)

  const concentrationPct =
    totalUsd !== null && totalUsd > 0 && measuredValues.length > 0
      ? round6((Math.max(...measuredValues) / totalUsd) * 100)
      : null

  const stablecoinUsd = holdings
    .filter((holding) => holding.stablecoin)
    .reduce((sum, holding) => sum + (holding.valueUsd ?? 0), 0)
  const stablecoinSharePct =
    totalUsd !== null && totalUsd > 0 ? round6((stablecoinUsd / totalUsd) * 100) : null

  // One row per chain: Arc_Testnet receives Arc wallet tokens + Arc Vault & LP positions.
  const exposureByChain = new Map<string, number | null>()
  exposureByChain.set(
    IS_TESTNET ? 'Arc_Testnet' : 'Arc',
    arcChainComplete ? round6(arcWalletTotal + defiTotalUsd) : null
  )
  for (const entry of gatewayExposure) {
    const current = exposureByChain.get(entry.chain)
    if (current === undefined) {
      exposureByChain.set(entry.chain, entry.valueUsd)
    } else {
      exposureByChain.set(
        entry.chain,
        current === null || entry.valueUsd === null ? null : round6(current + entry.valueUsd)
      )
    }
  }
  for (const entry of nativeChainExposure) {
    const current = exposureByChain.get(entry.chain)
    if (current === undefined) {
      exposureByChain.set(entry.chain, entry.valueUsd)
    } else {
      exposureByChain.set(
        entry.chain,
        current === null || entry.valueUsd === null ? null : round6(current + entry.valueUsd)
      )
    }
  }

  const chainExposure: ChainExposure[] = Array.from(exposureByChain, ([chain, valueUsd]) => ({
    chain,
    valueUsd,
  })).sort((a, b) => {
    const valA = typeof a.valueUsd === 'number' ? a.valueUsd : -1
    const valB = typeof b.valueUsd === 'number' ? b.valueUsd : -1
    return valB - valA
  })

  // Priority order matching the portfolio drawer
  const priority = ['USDC', 'EURC', 'ETH', 'cirBTC', 'WETH', 'POL', 'AVAX', 'SEI', 'S']
  const sortedHoldings = [...holdings].sort((a, b) => {
    const valA = typeof a.valueUsd === 'number' ? a.valueUsd : -1
    const valB = typeof b.valueUsd === 'number' ? b.valueUsd : -1
    if (Math.abs(valB - valA) > 0.001) {
      return valB - valA
    }
    const balA = typeof a.balance === 'number' ? a.balance : -1
    const balB = typeof b.balance === 'number' ? b.balance : -1
    if (Math.abs(balB - balA) > 0.00001) {
      return balB - balA
    }
    const idxA = priority.indexOf(a.symbol)
    const idxB = priority.indexOf(b.symbol)
    return (idxA !== -1 ? idxA : 99) - (idxB !== -1 ? idxB : 99)
  })

  const tokenReadsReturned = reads.filter((read) => read.raw !== null).length
  const nativeReadsReturned = nativeResults.reduce((sum, entry) => sum + entry.succeededCount, 0)
  const measuredReads =
    tokenReadsReturned +
    nativeReadsReturned +
    defiPositions.measuredReads +
    (includeGatewayBalance && gatewayBalanceUsdc !== null ? 1 : 0)

  // Always pick the true highest-USD holding (never the display tie-broken sortedHoldings[0]).
  let dominantHolding: TokenHolding | null = null
  if (concentrationPct !== null) {
    for (const holding of holdings) {
      if (holding.valueUsd === null) continue
      if (dominantHolding === null || holding.valueUsd > (dominantHolding.valueUsd ?? -1)) {
        dominantHolding = holding
      }
    }
  }

  const risks: InstitutionalRisk[] = []

  if (!balancesComplete) {
    risks.push(
      institutionalRisk({
        id: 'BALANCE_READ_FAILED',
        category: 'DATA_QUALITY',
        severity: 'HIGH',
        title: 'One or more balance reads returned nothing',
        finding: `${measuredReads} of ${expectedReads} planned reads returned; the portfolio total is withheld rather than published on partial balances.`,
        evidence: {
          measuredReads,
          expectedReads,
          totalWithheld: totalUsd === null,
        },
        threshold: 'Every planned balance read must return before a total is published.',
        remediation:
          'Re-run the call once the RPC reads recover. A failed read is never treated as a zero balance.',
      })
    )
  }

  if (!pricesComplete) {
    risks.push(
      institutionalRisk({
        id: 'PRICE_UNAVAILABLE',
        category: 'DATA_QUALITY',
        severity: 'HIGH',
        title: 'A nonzero holding could not be priced',
        finding: `${unpricedPositions} position(s) with a nonzero balance have no USD price, so a full valuation is not available.`,
        evidence: { unpricedPositions, totalWithheld: totalUsd === null },
        threshold: 'Every nonzero holding must carry a price before a USD total is published.',
        remediation:
          'Re-run once the price service answers for those symbols; an unpriced position is never valued at zero.',
      })
    )
  }

  if (!gatewayComplete) {
    risks.push(
      institutionalRisk({
        id: 'GATEWAY_BALANCE_UNAVAILABLE',
        category: 'DATA_QUALITY',
        severity: 'MEDIUM',
        title: 'Circle Gateway balance was requested but not read',
        finding:
          'The Circle Gateway unified balance could not be read, so the unified total excludes whatever USDC is held there.',
        evidence: { gatewayRequested: true, gatewayBalanceUsdc },
        threshold: 'A unified total requires a successful Gateway balance read.',
        remediation:
          'Retry the Gateway read, or call with includeGatewayBalance=false for an Arc-only total that states its scope.',
      })
    )
  }

  const totalPendingRewardsUsd = round6(
    (defiPositions.vault.pendingYieldUsdc ?? 0) + (defiPositions.totalPendingLpFeesUsd ?? 0)
  )
  const hasAnyPendingRewards =
    totalPendingRewardsUsd > 0 ||
    defiPositions.lpPositions.some((p) => p.pendingFeeA > 0 || p.pendingFeeB > 0)

  if (totalUsd !== null && totalUsd === 0 && !hasAnyPendingRewards) {
    risks.push(
      institutionalRisk({
        id: 'NO_BALANCES',
        category: 'COMPOSITION',
        severity: 'INFO',
        title: 'No measured balance is held',
        finding:
          'Every readable balance on the measured chains and the Gateway leg is zero, so concentration and stablecoin share carry no information.',
        evidence: { totalUsd: 0 },
        threshold: null,
        remediation: 'Fund the address before an exposure assessment becomes meaningful.',
      })
    )
  }

  if (concentrationPct !== null && concentrationPct > 50) {
    risks.push(
      institutionalRisk({
        id: 'HIGH_CONCENTRATION',
        category: 'CONCENTRATION',
        severity: concentrationPct >= 75 ? 'HIGH' : 'MEDIUM',
        title: 'Single-asset concentration above the review threshold',
        finding: `${dominantHolding?.symbol ?? 'The largest holding'} accounts for ${concentrationPct}% of the measured ${totalUsd ?? 0} USD total.`,
        evidence: {
          dominantAsset: dominantHolding?.symbol ?? null,
          concentrationPct,
          totalUsd,
        },
        threshold: 'Largest single-asset share > 50% of the measured total (>= 75% is graded HIGH).',
        remediation:
          'The report states the measured share; it does not instruct a trade. Diversification decisions belong to the reader’s own mandate.',
      })
    )
  }

  if (stablecoinSharePct !== null && stablecoinSharePct < 50) {
    risks.push(
      institutionalRisk({
        id: 'LOW_STABLECOIN_SHARE',
        category: 'COMPOSITION',
        severity: stablecoinSharePct < 25 ? 'MEDIUM' : 'LOW',
        title: 'Stablecoin share below the review threshold',
        finding: `${stablecoinSharePct}% of the measured total is held in stablecoins; the remainder is exposed to non-stablecoin price movement.`,
        evidence: { stablecoinSharePct, totalUsd },
        threshold: 'Stablecoin share < 50% of the measured total (< 25% is graded MEDIUM).',
        remediation:
          'The report states the measured composition; it does not recommend an allocation change.',
      })
    )
  }

  const volatileLpUsd = defiPositions.lpPositions
    .filter((p) => p.isVolatile && p.valueUsd !== null)
    .reduce((sum, p) => sum + (p.valueUsd ?? 0), 0)
  if (volatileLpUsd > 0 && totalUsd !== null && totalUsd > 0) {
    const volatileLpSharePct = round6((volatileLpUsd / totalUsd) * 100)
    const volatileLpDisplay = volatileLpUsd < 0.01 ? volatileLpUsd.toFixed(4) : volatileLpUsd.toFixed(2)
    risks.push(
      institutionalRisk({
        id: 'LP_IMPERMANENT_LOSS_EXPOSURE',
        category: 'MARKET_STRUCTURE',
        severity: volatileLpSharePct >= 30 ? 'MEDIUM' : 'LOW',
        title: 'Capital exposed to volatile AMM LP impermanent loss',
        finding: `$${volatileLpDisplay} (${volatileLpSharePct}% of total portfolio) sits in volatile constant-product LP pools subject to impermanent loss.`,
        evidence: { volatileLpUsd, volatileLpSharePct, totalUsd },
        threshold: 'Volatile LP allocation > 0% (>= 30% graded MEDIUM).',
        remediation:
          'Monitor pair divergence and harvest accumulated LP swap fees in the Pools tab to offset potential IL.',
      })
    )
  }

  if (totalPendingRewardsUsd > 0) {
    risks.push(
      institutionalRisk({
        id: 'UNCLAIMED_DEFI_REWARDS',
        category: 'COMPOSITION',
        severity: 'INFO',
        title: 'Unclaimed yield and LP swap fees available to harvest',
        finding: `$${totalPendingRewardsUsd.toFixed(4)} in accrued vault yield and AMM LP fees is ready to harvest on Arc Testnet.`,
        evidence: {
          vaultPendingYieldUsdc: defiPositions.vault.pendingYieldUsdc ?? 0,
          lpPendingFeesUsd: defiPositions.totalPendingLpFeesUsd ?? 0,
          totalPendingRewardsUsd,
        },
        threshold: 'Accrued pendingYield + pendingFees > 0.',
        remediation: 'Open the Pools tab to harvest your accrued USDC yield and LP swap fees.',
      })
    )
  }

  const riskFlags = risks.map((entry) => entry.id)

  const allHoldingsFailed = holdings.every((holding) => holding.balance === null)
  const coreArcReadsFailed =
    reads.every((read) => read.raw === null) && defiPositions.measuredReads === 0
  const everyBalanceFailed =
    (allHoldingsFailed || coreArcReadsFailed) && gatewayBalanceUsdc === null
  const status: PortfolioRiskResult['status'] = everyBalanceFailed
    ? 'UNAVAILABLE'
    : complete
      ? 'PORTFOLIO_ANALYZED'
      : 'PARTIAL'

  return {
    status,
    address,
    totalUsd,
    concentrationPct,
    stablecoinSharePct,
    holdings: sortedHoldings,
    gatewayBalanceUsdc,
    chainExposure,
    defiPositions: {
      vault: defiPositions.vault,
      lpPools: defiPositions.lpPositions,
      totalVaultUsd: defiPositions.totalVaultUsd,
      totalLpUsd: defiPositions.totalLpUsd,
      totalPendingFeesUsd: defiPositions.totalPendingLpFeesUsd,
      totalDefiUsd: defiPositions.totalDefiUsd,
    },
    allocationBreakdown: {
      walletTokensUsd: walletTokensComplete ? walletTotal : null,
      gatewayUsdc: gatewayBalanceUsdc,
      vaultUsd: defiPositions.totalVaultUsd,
      lpPoolsUsd: defiPositions.totalLpUsd,
    },
    riskFlags,
    report: reportFor({ subject: address, measuredReads, risks, issuedAt: readAt }),
    readAt,
    unavailable,
    limitations: REPORT_LIMITATIONS,
    ...(status === 'UNAVAILABLE'
      ? {
          reason: allHoldingsFailed
            ? 'Portfolio not computed: no holding could be read.'
            : 'Portfolio not computed: all Arc Testnet token and DeFi reads failed.',
        }
      : status === 'PARTIAL'
        ? { reason: `Portfolio total withheld: ${unavailable.join(', ')} could not be read.` }
        : {}),
    note,
  }
}

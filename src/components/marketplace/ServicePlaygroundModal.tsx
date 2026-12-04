// Corporate & Institutional AI Agent Playground & Specification Suite for Arcis x402 Services
// Redesigned under Konsept B: "Linear Command / Step-by-Step Focus"
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Ban,
  BarChart3,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Coins,
  Compass,
  Copy,
  Download,
  FileJson,
  FileSpreadsheet,
  GitBranch,
  Info,
  Layers,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wallet,
  X,
  Zap,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import UsdcIcon from '../../assets/Token-Icon/USDC Token.svg'
import { getChainDisplayName, getChainIconId, isKnownChain } from '../../config/chainMeta'
import { POOL_MAX_SLIPPAGE_BPS, POOL_MIN_SLIPPAGE_BPS } from '../../config/poolsConfig'
import { getCategoryLabel } from '../../config/x402/categories'
import {
  resolveArcSwapTokenBalance,
  useArcSwapTokenBalances,
} from '../../hooks/useArcSwapTokenBalances'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { useChainSwitch } from '../../hooks/useChainSwitch'
import { useClearOnWalletDisconnect } from '../../hooks/useClearOnWalletDisconnect'
import { useGatewayBalance } from '../../hooks/useGatewayBalance'
import { useX402Config } from '../../hooks/useX402Config'
import type { CopilotUcwHandlers } from '../../services/copilot/copilotCommon'
import {
  serviceTelemetryService,
  type ServiceTelemetryData,
} from '../../services/serviceTelemetryService'
import {
  getSessionKeyConfig,
  MARKETPLACE_SESSION_UPDATED_EVENT,
  SESSION_KEY_UPDATED_EVENT,
} from '../../services/sessionKeyService'
import { soundService } from '../../services/soundService'
import type { SessionBudgetState } from '../../services/x402Client'
import type { TabNavigationOptions, x402ExecutionResult, x402Service } from '../../types/marketplace'
import type { SessionKeyConfig } from '../../types/sessionKey'
import { buildReportCsv, triggerFileDownload } from '../../utils/reportExport'
import { diagnoseX402Failure } from '../../utils/x402FailureDiagnosis'
import { evaluateX402Readiness } from '../../utils/x402Readiness'
import { ChainIcon } from '../common/ChainIcon'
import { PortfolioAssetIcon } from '../portfolio/PortfolioAssetIcon'
import {
  extractTokenSymbols,
  getServiceTokenSymbols,
  getStatusToneStyle,
  inferMetricAccentTone,
  inferMetricTokenSymbol,
  isUserCanceledMessage,
  pickHighestSeverityEntry,
  resolveFailurePresentation,
  resolveGatewayFlowRating,
  resolvePortfolioHealthRating,
  resolveRiskSeverityTone,
  resolveServiceStatusMeta,
  STATUS_TONES,
} from './marketplaceDesign'
import MarketplaceSelect from './MarketplaceSelect'
import {
  ChainPill,
  ExecutionStarRating,
  InlineTokenChip,
  RouteTokenFlow,
  SectionHeader,
  StatusBadge,
  TokenIconBadge,
  TokenPairIcons,
} from './MarketplaceVisualPrimitives'
import ServiceActionCard from './ServiceActionCard'
import SpreadScannerTicketReport from './SpreadScannerTicketReport'
import TradeExecutionTicketReport from './TradeExecutionTicketReport'
import { classifyPriceImpact } from '../../services/x402/tradeExecutionThresholds'

interface ServicePlaygroundModalProps {
  isOpen: boolean
  onClose: () => void
  service: x402Service | null
  /** Inputs to pre-fill instead of the service defaults (a re-run proposed by the shelf). */
  initialPayload?: Record<string, unknown>
  isExecuting: boolean
  executionResult: x402ExecutionResult | null
  onExecute: (service: x402Service, payload: Record<string, any>) => Promise<any>
  sessionBudget: SessionBudgetState
  walletAddress?: string
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  /** True when the active Circle Wallet can sign its typed-data challenge. */
  ucwSignerAvailable?: boolean
  /** UCW executors for the action card, so post-call execution matches the payer's wallet. */
  ucwHandlers?: CopilotUcwHandlers
  onNavigateTab?: (tab: string, options?: TabNavigationOptions) => void
}

const DEFAULT_GATEWAY_NETWORKS = [
  { id: 'arc', name: 'Arc', fullName: 'Arc Testnet', iconId: 'arc', isArc: true, isNative: true, role: 'Settlement Network' },
  { id: 'base', name: 'Base', fullName: 'Base Sepolia', iconId: 'base-sepolia', isArc: false, isNative: false, role: 'Circle Gateway Rail' },
  { id: 'ethereum', name: 'Ethereum', fullName: 'Ethereum Sepolia', iconId: 'ethereum', isArc: false, isNative: false, role: 'Circle Gateway Rail' },
  { id: 'arbitrum', name: 'Arbitrum', fullName: 'Arbitrum Sepolia', iconId: 'arbitrum-sepolia', isArc: false, isNative: false, role: 'Circle Gateway Rail' },
  { id: 'polygon', name: 'Polygon', fullName: 'Polygon Amoy', iconId: 'polygon-amoy', isArc: false, isNative: false, role: 'Circle Gateway Rail' },
  { id: 'solana', name: 'Solana', fullName: 'Solana Devnet', iconId: 'solana', isArc: false, isNative: false, role: 'Circle Gateway Rail' },
]

interface HumanDiagnosis {
  humanTitle: string
  titlePrefix?: string
  pctStr?: string
  assetSymbol?: string
  problemText: string
  riskText?: string
  solutionText?: string
  actionLabel?: string
  actionTab?: string
}

function getHumanDiagnosis(entry: any): HumanDiagnosis {
  const id = String(entry?.id ?? '')
  const evidence = entry?.evidence && typeof entry.evidence === 'object' ? entry.evidence : {}
  const concentration = typeof evidence.concentrationPct === 'number' ? evidence.concentrationPct : null
  const stablecoinShare = typeof evidence.stablecoinSharePct === 'number' ? evidence.stablecoinSharePct : null
  const dominant = typeof evidence.dominantAsset === 'string' ? evidence.dominantAsset : null
  const totalUsd = typeof evidence.totalUsd === 'number' ? evidence.totalUsd : null

  const formattedTotal = totalUsd !== null
    ? `$${totalUsd.toLocaleString('en-US', {
        minimumFractionDigits: totalUsd > 0 && totalUsd < 10 ? 2 : 0,
        maximumFractionDigits: totalUsd > 0 && totalUsd < 10 ? 2 : 0,
      })}`
    : ''

  if (id === 'HIGH_CONCENTRATION') {
    const pctStr = concentration !== null ? `${concentration.toFixed(1)}%` : 'a large share'
    const assetStr = dominant ?? 'a single asset'
    const isStablecoinDominant =
      dominant !== null && (dominant.toUpperCase() === 'USDC' || dominant.toUpperCase() === 'EURC')
    return {
      humanTitle: `High Asset Concentration (${pctStr} ${assetStr})`,
      titlePrefix: 'High Asset Concentration',
      pctStr,
      assetSymbol: dominant ?? undefined,
      problemText: `${pctStr} of your${formattedTotal ? ` ${formattedTotal}` : ''} portfolio is currently held in ${assetStr}.`,
      riskText: isStablecoinDominant
        ? `Most of your balance depends on one stablecoin (${assetStr}). Any peg slip or issuer issue affecting ${assetStr} would impact nearly your entire portfolio.`
        : `Your total balance depends heavily on ${assetStr}, so sharp price swings in ${assetStr} will move your portfolio value significantly.`,
      solutionText: isStablecoinDominant
        ? `Moving ${assetStr} across chains via Circle Gateway or into a ${assetStr} vault keeps your exposure in ${assetStr}. If you want lower single-asset exposure, inspect Arc swap pairs to diversify.`
        : `If you want less single-asset risk, review Arc swap pairs or multi-asset pools to spread your holdings.`,
      actionLabel: 'Inspect Swap Pairs',
      actionTab: 'swap',
    }
  }

  if (id === 'LOW_STABLECOIN_SHARE') {
    const pctStr = stablecoinShare !== null ? `${stablecoinShare.toFixed(1)}%` : 'a low share'
    const isMedium = stablecoinShare !== null && stablecoinShare < 25
    return {
      humanTitle: `Low Stablecoin Share (${pctStr} stablecoins)`,
      problemText: `Only ${pctStr} of your portfolio is held in stablecoins (USDC and EURC). The rest is in assets whose prices move with the market.`,
      riskText: isMedium
        ? `With less than 25% in stablecoins, you have a smaller cash-like cushion if volatile asset prices drop.`
        : `With less than 50% in stablecoins, most of your portfolio fluctuates with market price moves.`,
      solutionText: `This check clears once stablecoins (USDC + EURC) make up 50% or more of your portfolio. Inspect Arc swap pairs if you want a larger stablecoin buffer.`,
      actionLabel: 'Inspect Stablecoin Swaps',
      actionTab: 'swap',
    }
  }

  if (id === 'PRICE_UNAVAILABLE') {
    return {
      humanTitle: 'Unpriced Asset Detected',
      problemText: 'One or more assets with a balance could not be matched to a live USD price.',
      riskText: 'Your total portfolio value is withheld (null) until live prices recover, so holdings are never wrongly valued at $0.',
      solutionText: 'Run the check again in a moment once live price feeds refresh.',
    }
  }

  if (id === 'BALANCE_READ_FAILED') {
    const measuredReads = typeof evidence.measuredReads === 'number' ? evidence.measuredReads : null
    const expectedReads = typeof evidence.expectedReads === 'number' ? evidence.expectedReads : null
    const progressNote =
      measuredReads !== null && expectedReads !== null
        ? ` (${measuredReads} of ${expectedReads} checks responded)`
        : ''
    return {
      humanTitle: 'On-Chain Balance Read Delay',
      problemText: `Some balances could not be verified across Arc ERC-20 tokens, ERC-4626 Yield Vault, 6 Arc V4 LP pools, or multi-chain native gas RPCs${progressNote}.`,
      riskText: 'Your total portfolio value is withheld (null) instead of guessing, because a failed read is never treated as a zero balance.',
      solutionText: 'Retry the check once all network endpoints respond normally.',
    }
  }

  if (id === 'PRINCIPAL_IMPAIRMENT') {
    return {
      humanTitle: 'Vault Principal Impairment',
      problemText: 'Current redeemable vault assets have dipped below the deposited principal amount.',
      riskText: 'The position is experiencing unrealized negative yield or temporary vault impairment.',
      solutionText: 'Review your vault allocation, lockup parameters, and current pool performance.',
      actionLabel: 'Inspect Yield Vault',
      actionTab: 'pools',
    }
  }

  if (id === 'UNREALIZED_YIELD_UNSETTLED') {
    return {
      humanTitle: 'Accrued Redeemable Yield',
      problemText: 'Current redeemable balance exceeds deposited principal; net yield is available for withdrawal.',
      solutionText: 'You can claim or compound your earned yield anytime via the Arc USDC yield vault.',
      actionLabel: 'Open Yield Vault',
      actionTab: 'pools',
    }
  }

  const formatFlowAmount = (amount: number): string => {
    const abs = Math.abs(amount)
    if (abs === 0) return '0.00'
    if (abs < 0.01) {
      return abs.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 })
    }
    return abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  }

  if (id === 'NET_LIQUIDITY_OUTFLOW') {
    const rawNet = typeof evidence.netUsdcInflowUsdc === 'number' && Number.isFinite(evidence.netUsdcInflowUsdc)
      ? evidence.netUsdcInflowUsdc
      : null
    const netLabel = rawNet !== null ? `-${formatFlowAmount(rawNet)} USDC` : 'net negative'
    return {
      humanTitle: rawNet !== null ? `Net Liquidity Outflow (${netLabel})` : 'Net Liquidity Outflow',
      problemText:
        rawNet !== null
          ? `Outbound Circle Gateway burns exceeded inbound mints by ${formatFlowAmount(rawNet)} USDC during the observation window.`
          : 'Outbound Circle Gateway burns exceeded inbound mints during the observation window.',
      riskText: 'Sustained net outflows reduce USDC settling onto Arc via Circle Gateway during the measured timeframe.',
      solutionText: 'This network-wide measurement reports observed Gateway flow direction only; inspect local DEX quotes before submitting large swaps.',
      actionLabel: 'Open Unified Balance',
      actionTab: 'unified',
    }
  }

  if (id === 'GATEWAY_NET_INFLOW') {
    const rawNet = typeof evidence.netUsdcInflowUsdc === 'number' && Number.isFinite(evidence.netUsdcInflowUsdc)
      ? evidence.netUsdcInflowUsdc
      : null
    const netUsdc = rawNet !== null ? `+${formatFlowAmount(rawNet)}` : 'positive'
    return {
      humanTitle: `Net Gateway Inflow (${netUsdc} USDC)`,
      problemText: `Inbound Circle Gateway mints exceeded outbound burns by ${netUsdc} USDC during the observation window.`,
      solutionText: 'This observation quantifies net USDC minted onto Arc via Circle Gateway; it does not verify DEX pool depth or advise a trade.',
      actionLabel: 'Open Unified Balance',
      actionTab: 'unified',
    }
  }

  if (id === 'NO_GATEWAY_ACTIVITY') {
    return {
      humanTitle: 'No Gateway Activity in Window',
      problemText: 'No Circle Gateway AttestationUsed or GatewayBurned event matched the scanned block range, so all totals are true zeros.',
      solutionText: 'Widen the observation window (24h or 7d) or re-run after further block production.',
      actionLabel: 'Open Unified Balance',
      actionTab: 'unified',
    }
  }

  if (id === 'SINGLE_SOURCE_CONCENTRATION') {
    const chain = typeof evidence.sourceChain === 'string' && evidence.sourceChain ? evidence.sourceChain : 'a single source chain'
    const sharePct =
      typeof evidence.sharePct === 'number' && Number.isFinite(evidence.sharePct)
        ? `${evidence.sharePct.toFixed(1)}%`
        : '80% or more'
    const isSameDomain = evidence.sameDomain === true
    return {
      humanTitle: isSameDomain
        ? `Same-Domain Arc Concentration (${sharePct})`
        : `Single-Source Inflow Concentration (${chain} · ${sharePct})`,
      problemText: isSameDomain
        ? `${chain} same-domain settlements accounted for ${sharePct} of all USDC minted via Circle Gateway in this window.`
        : `${chain} accounted for ${sharePct} of inbound Circle Gateway USDC mints onto Arc (threshold: 80% or more across >= 2 mints).`,
      riskText: isSameDomain
        ? 'Same-domain transfers reflect internal Arc Gateway settlement activity rather than fresh capital arriving from external chains.'
        : 'High reliance on a single external origin chain means congestion or fee spikes on that network can slow inbound Gateway flows.',
      solutionText: 'This is a network-wide observation for the selected timeframe only and not a routing recommendation.',
      actionLabel: 'Open Unified Balance',
      actionTab: 'unified',
    }
  }

  if (id === 'OUTFLOW_SCAN_FAILED') {
    return {
      humanTitle: 'Outbound Burn Scan Unavailable',
      problemText: 'Inbound GatewayMinter mints were read, but the outbound GatewayWallet.GatewayBurned log scan failed.',
      riskText: 'Gross outflow, net USDC flow, and flow direction are withheld (—) so failed burn reads are never presented as 0 USDC.',
      solutionText: 'Re-run the query once Arc RPC and explorer indexing stabilize to verify net flow.',
    }
  }

  if (id === 'WINDOW_COVERAGE_PARTIAL') {
    const coveredSec = typeof evidence.coveredSeconds === 'number' ? evidence.coveredSeconds : null
    const reqSec = typeof evidence.requestedSeconds === 'number' ? evidence.requestedSeconds : null
    const gapBlocks = typeof evidence.gapBlocks === 'number' && evidence.gapBlocks > 0 ? evidence.gapBlocks : 0
    const pct =
      coveredSec !== null && reqSec !== null && reqSec > 0
        ? `${Math.min(100, (coveredSec / reqSec) * 100).toFixed(1)}%`
        : null
    return {
      humanTitle: pct ? `Partial Window Coverage (${pct})` : 'Partial Window Coverage',
      problemText:
        gapBlocks > 0
          ? `The explorer index lagged behind the live RPC tail cap, leaving ${gapBlocks.toLocaleString('en-US')} unscanned blocks in the middle of the window.`
          : String(entry?.finding || 'The scanned block range covered less than the full requested timeframe.'),
      riskText: 'Reported inflow, outflow, and transfer counts reflect only the scanned portion and undercount the full requested window.',
      solutionText: 'Use a shorter window (e.g., 1h) or re-run once the explorer index catches up for complete 100% coverage.',
    }
  }

  if (id === 'GATEWAY_FLOW_STALE') {
    const age = typeof evidence.ageSeconds === 'number' && Number.isFinite(evidence.ageSeconds)
      ? `${evidence.ageSeconds.toLocaleString('en-US')}s`
      : 'cached'
    return {
      humanTitle: `Stale Replay Snapshot (${age} old)`,
      problemText: 'The live on-chain refresh failed, so this report replays the last successful verified read within the 30-minute replay window.',
      riskText: 'Recent transfers submitted after the original read timestamp are not reflected in these figures.',
      solutionText: 'Treat figures as historical and re-run once Arc RPC availability recovers.',
    }
  }

  if (id === 'GATEWAY_FLOW_READ_FAILED') {
    return {
      humanTitle: 'Gateway Flow Scan Failed',
      problemText: String(entry?.finding || 'The Arc L1 Gateway log read failed, so no inflow, outflow, or per-chain metric is published.'),
      riskText: 'No cached or estimated figure is substituted once the stale replay window expires.',
      solutionText: 'Retry once Arc L1 RPC endpoints respond normally.',
    }
  }

  if (id === 'VAULT_ACTIVE_RESERVES') {
    const sharePrice = evidence.sharePriceUsdc !== null && evidence.sharePriceUsdc !== undefined
      ? `${evidence.sharePriceUsdc} USDC`
      : 'active'
    const tvl = typeof evidence.totalAssetsUsdc === 'number'
      ? `${evidence.totalAssetsUsdc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`
      : 'verified'
    return {
      humanTitle: `Active Yield Vault Reserves (${sharePrice} / share)`,
      problemText: `The ERC-4626 vault holds ${tvl} in verified on-chain assets, establishing an active exchange rate of 1 share = ${sharePrice}.`,
      solutionText: `You can deposit USDC into this automated yield vault to earn on-chain returns or inspect existing allocations.`,
      actionLabel: 'Open USDC Yield Vault',
      actionTab: 'pools',
    }
  }

  if (id === 'VAULT_NO_SHARES') {
    return {
      humanTitle: 'Vault Awaiting Initial Liquidity',
      problemText: 'The ERC-4626 yield vault is active on Arc Testnet but currently reports zero shares outstanding.',
      solutionText: 'Deposit initial USDC liquidity to bootstrap share minting and activate vault yield generation.',
      actionLabel: 'Initialize Vault Liquidity',
      actionTab: 'pools',
    }
  }

  if (id === 'VAULT_ASSETS_WITHOUT_SHARES') {
    return {
      humanTitle: 'Vault Accounting Discrepancy',
      problemText: 'The vault reports assets held while zero shares are outstanding.',
      riskText: 'Share redemption value cannot be mathematically derived without active share supply.',
      solutionText: 'Review vault contract state before committing new deposits.',
      actionLabel: 'Inspect Vault State',
      actionTab: 'pools',
    }
  }

  if (id === 'VAULT_READ_FAILED') {
    return {
      humanTitle: 'Vault RPC Accounting Query Interrupted',
      problemText: 'Unable to query totalAssets or totalSupply from the Arc ERC-4626 smart contract.',
      riskText: 'Share price and TVL figures are temporarily withheld to prevent inaccurate metrics.',
      solutionText: 'Re-run the scan once Arc Testnet RPC node connectivity normalizes.',
    }
  }

  if (id === 'NO_HISTORICAL_SERIES') {
    return {
      humanTitle: 'Real-Time State Read (No Historical Series)',
      problemText: 'The requested observation window is recorded for correlation; ERC-4626 contracts expose instantaneous balances.',
      solutionText: 'Successive independent scans can be compared to establish historical return trajectories.',
    }
  }

  if (id === 'NO_VAULT_POSITION') {
    return {
      humanTitle: 'No Active Vault Position',
      problemText: 'The scanned address currently holds zero shares in the Arc USDC yield vault.',
      solutionText: 'Deposit USDC into the automated yield vault to begin earning verified on-chain yields.',
      actionLabel: 'Deposit into USDC Vault',
      actionTab: 'pools',
    }
  }

  if (id === 'ROUTE_RECOMMENDATION') {
    const railName = evidence.recommendedRail === 'gateway' ? 'Circle Gateway' : 'CCTP Bridge'
    const savings =
      typeof evidence.savingsUsdc === 'number' && evidence.savingsUsdc > 0
        ? `saves ${evidence.savingsUsdc.toFixed(2)} USDC`
        : 'lowest fee'
    const dest = String(evidence.destinationChain || 'destination').replace(/_/g, ' ')
    return {
      humanTitle: `${railName} Optimal Bridge Rail (${savings})`,
      problemText: `${railName} delivers the lowest verified cost for transferring ${evidence.amountUsdc || ''} USDC to ${dest}.`,
      solutionText: `Proceed with bridging via ${railName} to minimize fees and guarantee reliable settlement.`,
      actionLabel: `Bridge via ${railName}`,
      actionTab: 'bridge',
    }
  }

  if (id === 'ROUTE_UNAVAILABLE') {
    return {
      humanTitle: 'Bridge Route Unavailable',
      problemText: 'The requested destination chain or transfer amount could not be quoted on live bridge rails.',
      solutionText: 'Select a verified destination chain supported by Circle Gateway or CCTP on testnet.',
      actionLabel: 'Open Bridge',
      actionTab: 'bridge',
    }
  }

  if (id === 'ROUTE_PARTIAL') {
    return {
      humanTitle: 'Partial Route Pricing',
      problemText: 'Only one bridge rail returned pricing; direct comparative savings are held back.',
      solutionText: 'Review individual rail fee breakdown before initiating the cross-chain transfer.',
      actionLabel: 'Open Bridge',
      actionTab: 'bridge',
    }
  }

  if (id === 'ARBITRAGE_OPPORTUNITY') {
    const edge =
      typeof evidence.quotedNetEdgeUsdc === 'number'
        ? evidence.quotedNetEdgeUsdc
        : typeof evidence.netProfitUsdc === 'number'
          ? evidence.netProfitUsdc
          : null
    const profit = edge !== null ? `${edge > 0 ? '+' : ''}${edge.toFixed(2)} USDC` : 'Net Spread'
    const spread = typeof evidence.spreadPct === 'number' ? `${evidence.spreadPct.toFixed(2)}%` : 'spread'
    return {
      humanTitle: `Pool Spread Detected (${profit})`,
      problemText: `Verified ${spread} price divergence between the Arc V4 pool and the external oracle reference.`,
      solutionText: `Review the live single-leg Arc swap quote to capture favorable pricing after AMM impact, LP fees, and gas.`,
      actionLabel: 'Open Pair in Swap',
      actionTab: 'swap',
    }
  }

  if (id === 'SLIPPAGE_ABSORBS_SPREAD') {
    const edgePct = typeof evidence.quotedNetEdgePct === 'number' ? `${evidence.quotedNetEdgePct.toFixed(2)}%` : 'negative'
    return {
      humanTitle: `AMM Slippage Absorbs Spread (${edgePct} net)`,
      problemText: `Live AMM curve impact, LP fees, and Arc gas exceed the spot spread at the requested trade size.`,
      solutionText: 'Lower the trade size or inspect a deeper Arc pool before executing.',
      actionLabel: 'Inspect Pair in Swap',
      actionTab: 'swap',
    }
  }

  if (id === 'SPREAD_BELOW_THRESHOLD') {
    const spread = typeof evidence.spreadPct === 'number' ? `${evidence.spreadPct.toFixed(2)}%` : 'measured spread'
    const hurdle =
      typeof evidence.minNetProfitPct === 'number' ? `${evidence.minNetProfitPct}%` : 'configured'
    return {
      humanTitle: 'Tight DEX Spread (Below Target)',
      problemText: `The net spread (from a ${spread} spot divergence) is below the ${hurdle} minNetProfitPct threshold.`,
      solutionText: 'Monitor the pair until divergence widens or adjust your target spread threshold.',
      actionLabel: 'Inspect Pair Pool',
      actionTab: 'swap',
    }
  }

  if (id === 'PARTIAL_POOL_COVERAGE') {
    const skipped = typeof evidence.skippedPools === 'number' ? evidence.skippedPools : 'some'
    return {
      humanTitle: `Partial Pool Coverage (${skipped} skipped)`,
      problemText: 'One or more Arc pools could not be measured because on-chain reserves or verified live oracle feeds did not return.',
      solutionText: 'Measured pools remain usable; re-run once Arc RPC and oracle feeds recover for full 6-pool coverage.',
      actionLabel: 'Open DEX Swaps',
      actionTab: 'swap',
    }
  }

  if (id === 'ARBITRAGE_READ_UNAVAILABLE') {
    return {
      humanTitle: 'Pool Spread Scanner Unavailable',
      problemText: 'On-chain pool reserves, verified live oracle prices, Arc L1 gas, or valid pair/size inputs could not be resolved.',
      solutionText: 'Verify the requested pair and trade size on Arc Testnet, then retry once RPC and oracle feeds respond.',
      actionLabel: 'Open DEX Swaps',
      actionTab: 'swap',
    }
  }

  if (id === 'HIGH_SLIPPAGE_RISK') {
    const ammImpact = typeof evidence.ammPriceImpactPct === 'number' ? evidence.ammPriceImpactPct : null
    const oracleImpact = typeof evidence.priceImpactPct === 'number' ? evidence.priceImpactPct : null
    const primaryImpact = ammImpact !== null && oracleImpact !== null
      ? Math.max(ammImpact, oracleImpact)
      : (ammImpact ?? oracleImpact)
    const impact = primaryImpact !== null ? `${primaryImpact.toFixed(2)}%` : 'elevated'
    const isSevere = String(entry?.severity ?? '').toUpperCase() === 'HIGH'
    return {
      humanTitle: isSevere
        ? `Severe Slippage Warning (${impact} impact)`
        : `Elevated Price Impact (${impact} impact)`,
      problemText:
        ammImpact !== null && typeof evidence.signedPriceImpactPct === 'number' && evidence.signedPriceImpactPct < 0
          ? `Order moves the AMM pool curve by ${ammImpact.toFixed(2)}% even though the pool quotes ${Math.abs(evidence.signedPriceImpactPct).toFixed(2)}% better than the external oracle.`
          : `Trade size causes ${impact} price impact against live pool depth.`,
      riskText: isSevere
        ? 'Large single-block orders in shallow pools incur severe AMM curve slippage and unfavorable execution.'
        : 'This order incurs moderate AMM curve movement or pool-vs-oracle spread above the 1.0% caution threshold.',
      solutionText: isSevere
        ? 'Space the order across smaller batches over time (TWAP) or reduce total trade size.'
        : 'Confirm your minimum guaranteed output before submitting, or split into smaller swaps if needed.',
      actionLabel: 'Inspect Swap Route',
      actionTab: 'swap',
    }
  }

  if (id === 'OPTIMAL_SLIPPAGE_ROUTE') {
    const ammImpact = typeof evidence.ammPriceImpactPct === 'number' ? evidence.ammPriceImpactPct : null
    const oracleImpact = typeof evidence.priceImpactPct === 'number' ? evidence.priceImpactPct : null
    const impactVal = ammImpact ?? oracleImpact
    const impact = impactVal !== null ? `${impactVal.toFixed(2)}%` : 'low'
    return {
      humanTitle: `Deep Liquidity Route Verified (${impact} impact)`,
      problemText: `Verified tight execution price with only ${impact} AMM price impact on Arc Testnet DEX.`,
      solutionText: 'The pool depth accommodates this trade size efficiently with minimal slippage.',
      actionLabel: 'Execute Swap',
      actionTab: 'swap',
    }
  }

  if (id === 'TWO_HOP_ROUTE_ADVANTAGE') {
    const gain = typeof evidence.twoHopOutputGainPct === 'number' ? `+${evidence.twoHopOutputGainPct.toFixed(2)}%` : 'higher'
    const path = typeof evidence.recommendedPath === 'string' ? evidence.recommendedPath : '2-hop route'
    return {
      humanTitle: `2-Hop Route Advantage (${gain} vs Direct)`,
      problemText: `Routing through ${path} produces ${gain} more output than the direct pool even after deducting extra Arc gas.`,
      solutionText: 'Use the guided 2-step execution card below — Step 2 quotes automatically from your confirmed Step 1 output.',
      actionLabel: 'Open Swap Terminal',
      actionTab: 'swap',
    }
  }

  if (id === 'SLIPPAGE_QUOTE_UNAVAILABLE') {
    return {
      humanTitle: 'Swap Quote Unavailable',
      problemText: 'Could not obtain a live on-chain swap quote from any Arc DEX pool for this token pair.',
      solutionText: 'Verify network connectivity, ensure pool liquidity is active on Arc Testnet, and retry.',
      actionLabel: 'Open DEX Swaps',
      actionTab: 'swap',
    }
  }

  if (id === 'MEV_SANDWICH_EXPOSURE' || id === 'HIGH_RESERVE_SANDWICH_EXPOSURE') {
    const exp = typeof evidence.tradeReserveExposurePct === 'number' ? `${evidence.tradeReserveExposurePct.toFixed(1)}%` : 'elevated'
    return {
      humanTitle: `High Pool Depth Pressure (${exp} of pool)`,
      problemText: `Trade size consumes ${exp} of the pool's available liquidity reserve.`,
      riskText: 'Large single-block orders in shallow pools cause steep AMM curve slippage and unfavorable execution.',
      solutionText: 'Split the order into smaller batches and keep max slippage tight on Arc L1 FIFO execution.',
      actionLabel: 'Adjust Slippage on Swap',
      actionTab: 'swap',
    }
  }

  if (id === 'MODERATE_RESERVE_EXPOSURE') {
    const exp = typeof evidence.tradeReserveExposurePct === 'number' ? `${evidence.tradeReserveExposurePct.toFixed(2)}%` : 'moderate'
    return {
      humanTitle: `Moderate Pool Depth Pressure (${exp} of pool)`,
      problemText: `Trade size uses ${exp} of the pool's available liquidity reserve (between 2% and 5%).`,
      riskText: 'Approaching the 5% single-swap reserve caution line increases curve sensitivity.',
      solutionText: 'Single-order execution fits within the 5% cap, but confirm your minimum guaranteed output before submitting.',
      actionLabel: 'Open Swap Terminal',
      actionTab: 'swap',
    }
  }

  if (id === 'LOW_MEV_RISK' || id === 'LOW_RESERVE_EXPOSURE') {
    const exp = typeof evidence.tradeReserveExposurePct === 'number' ? `${evidence.tradeReserveExposurePct.toFixed(2)}%` : 'minimal'
    return {
      humanTitle: `Healthy Pool Depth Profile (${exp} of pool)`,
      problemText: `Trade size is modest (${exp} of pool depth) and well within safe AMM reserve thresholds (<= 2%).`,
      solutionText: 'Single-order execution fits comfortably on Arc L1 deterministic FIFO ordering.',
      actionLabel: 'Open Swap Terminal',
      actionTab: 'swap',
    }
  }

  if (id === 'HIGH_GAS_RATIO') {
    const ratio = typeof evidence.gasCostPct === 'number' ? `${evidence.gasCostPct.toFixed(1)}%` : 'elevated'
    return {
      humanTitle: `High Gas-to-Trade Ratio (${ratio} of order)`,
      problemText: `Estimated Arc network gas consumes ${ratio} of this swap's value.`,
      riskText: 'Very small orders lose a disproportionate share of net output to fixed network gas.',
      solutionText: 'Increase your swap size before submitting so gas cost stays a small fraction of the trade.',
      actionLabel: 'Open Swap Terminal',
      actionTab: 'swap',
    }
  }

  if (id === 'MEV_ANALYSIS_UNAVAILABLE') {
    return {
      humanTitle: 'MEV Shield Query Interrupted',
      problemText: 'On-chain reserve depth or token valuation could not be verified for this trade.',
      solutionText: 'Select an active Arc DEX pair with positive pool depth.',
      actionLabel: 'Open DEX Swaps',
      actionTab: 'swap',
    }
  }

  if (id === 'FLASH_LOAN_UNAVAILABLE') {
    return {
      humanTitle: 'Liquidation Feed Unavailable',
      problemText: 'No on-chain liquidation engine is currently deployed on Arc Testnet.',
      solutionText: 'Arcis monitors verified contract state only and does not synthesize liquidation signals.',
      actionLabel: 'Explore Services',
      actionTab: 'ai-services',
    }
  }

  if (id === 'UNCLAIMED_DEFI_REWARDS') {
    const totalRewards =
      typeof evidence.totalPendingRewardsUsd === 'number' ? evidence.totalPendingRewardsUsd : null
    const rewardsStr =
      totalRewards !== null
        ? totalRewards > 0 && totalRewards < 0.01
          ? `$${totalRewards.toFixed(4)}`
          : `$${totalRewards.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
        : 'accrued rewards'
    const vaultYield = typeof evidence.vaultPendingYieldUsdc === 'number' ? evidence.vaultPendingYieldUsdc : 0
    const lpFees = typeof evidence.lpPendingFeesUsd === 'number' ? evidence.lpPendingFeesUsd : 0
    const sourceParts: string[] = []
    if (vaultYield > 0) sourceParts.push(`${vaultYield < 0.01 ? vaultYield.toFixed(4) : vaultYield.toFixed(2)} USDC vault yield`)
    if (lpFees > 0) sourceParts.push(`$${lpFees < 0.01 ? lpFees.toFixed(4) : lpFees.toFixed(2)} LP swap fees`)
    return {
      humanTitle: `Unclaimed DeFi Rewards (${rewardsStr})`,
      problemText:
        sourceParts.length > 0
          ? `You have ${rewardsStr} in earned rewards (${sourceParts.join(' + ')}) ready to claim on Arc Testnet.`
          : `You have ${rewardsStr} in earned vault yield and LP swap fees ready to claim on Arc Testnet.`,
      solutionText: 'Open the Pools tab to harvest your USDC yield and LP swap fees without closing your positions.',
      actionLabel: 'Open Pools & Harvest',
      actionTab: 'pools',
    }
  }

  if (id === 'LP_IMPERMANENT_LOSS_EXPOSURE') {
    const volatileUsd =
      typeof evidence.volatileLpUsd === 'number'
        ? evidence.volatileLpUsd
        : typeof evidence.totalVolatileLpUsd === 'number'
          ? evidence.totalVolatileLpUsd
          : null
    const sharePct =
      typeof evidence.volatileLpSharePct === 'number'
        ? evidence.volatileLpSharePct
        : typeof evidence.portfolioSharePct === 'number'
          ? evidence.portfolioSharePct
          : null
    const usdStr =
      volatileUsd !== null
        ? volatileUsd > 0 && volatileUsd < 0.01
          ? `$${volatileUsd.toFixed(4)}`
          : `$${volatileUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        : 'active capital'
    const pctStr = sharePct !== null ? `${sharePct.toFixed(1)}%` : 'a share'
    const isMedium = sharePct !== null && sharePct >= 30
    return {
      humanTitle: `Volatile LP Impermanent Loss Exposure (${pctStr})`,
      problemText: `${usdStr} (${pctStr} of measured portfolio) is currently in volatile liquidity pools.`,
      riskText: isMedium
        ? 'At 30% or more of your portfolio, sharp price moves between the paired tokens can cause impermanent loss, leaving your pool position worth less than holding the tokens separately.'
        : 'When paired token prices move apart, your pool position can experience impermanent loss compared to simply holding those tokens in your wallet.',
      solutionText: 'Watch price divergence in your active pools and harvest earned swap fees in the Pools tab to help offset potential impermanent loss.',
      actionLabel: 'Inspect LP Pools',
      actionTab: 'pools',
    }
  }

  if (id === 'GATEWAY_BALANCE_UNAVAILABLE') {
    return {
      humanTitle: 'Circle Gateway Balance Unavailable',
      problemText: 'You asked to include your Circle Gateway USDC balance, but Circle’s Gateway API did not respond.',
      riskText: 'Your unified total is withheld so any USDC held in Gateway is never silently counted as $0.',
      solutionText: 'Try again in a moment, or turn off Include Gateway Balance to view an Arc-only portfolio report.',
      actionLabel: 'Open Unified Balance',
      actionTab: 'unified',
    }
  }

  if (id === 'NO_BALANCES') {
    return {
      humanTitle: 'No Measured Portfolio Balances',
      problemText: 'Every wallet token, DeFi position, multi-chain gas, and Gateway balance for this address is currently $0.',
      solutionText: 'Fund this address on Arc Testnet or deposit USDC via Circle Gateway, then re-run to inspect your portfolio breakdown.',
      actionLabel: 'Open Unified Balance',
      actionTab: 'unified',
    }
  }

  const rawFinding = String(entry?.finding ?? '')
  const cleanFinding = rawFinding.replace(/(\d+\.\d{3,})/g, (match) => {
    const num = parseFloat(match)
    if (isNaN(num)) return match
    return Math.abs(num) > 0 && Math.abs(num) < 0.01 ? num.toFixed(4) : num.toFixed(2)
  })

  return {
    humanTitle: String(entry?.title ?? 'Risk Finding'),
    problemText: cleanFinding,
    solutionText:
      typeof entry?.remediation === 'string' && entry.remediation.trim()
        ? entry.remediation.trim()
        : undefined,
  }
}

function getTechnicalExplanation(entry: any): string {
  const id = String(entry?.id ?? '')
  const evidence = entry?.evidence && typeof entry.evidence === 'object' ? entry.evidence : {}
  const concentration = typeof evidence.concentrationPct === 'number' ? `${evidence.concentrationPct.toFixed(1)}%` : 'an elevated percentage'
  const dominant = typeof evidence.dominantAsset === 'string' ? evidence.dominantAsset : 'a single token'

  switch (id) {
    case 'HIGH_CONCENTRATION':
      return `This automated risk audit continuously tracks portfolio allocation across all connected token contracts on Arc, ERC-4626 Yield Vault shares, all 6 Arc V4 LP pools, multi-chain native gas, and optional Circle Gateway USDC. It triggered because ${dominant} reached ${concentration} of your portfolio, which is above the 50% MEDIUM review line (and flagged HIGH at 75% or above).`

    case 'LOW_STABLECOIN_SHARE':
      return `Sums your USDC and EURC value across wallet tokens, the USDC Yield Vault, Arc V4 LP pools, and optional Circle Gateway, then divides by total portfolio value. Flags LOW under 50% and MEDIUM under 25%.`

    case 'PRICE_UNAVAILABLE':
      return `Checks that every nonzero asset in your wallet, DeFi positions, multi-chain gas, and optional Gateway USDC has a live USD price feed. If any price is missing, totalUsd is withheld instead of using a static fallback or $0.`

    case 'BALANCE_READ_FAILED':
      return `Checks that every planned read succeeds across Arc ERC-20 tokens, the ERC-4626 USDC Yield Vault, all 6 Arc V4 LP pools, and multi-chain native gas RPCs. If any read fails, totalUsd is withheld so missing data is never counted as $0.`

    case 'PRINCIPAL_IMPAIRMENT':
      return `This yield surveillance rule compares current redeemable vault position value against the original deposited capital. The alert engaged because net position value fell below initial principal, indicating unrealized negative yield or temporary vault impairment. It highlights positions that warrant careful review before adding further capital or extending lockup terms.`

    case 'UNREALIZED_YIELD_UNSETTLED':
      return `This reward tracking rule inspects automated yield accrual and redeemable profit balances within Arc smart vaults. It confirms that the current position has generated positive surplus beyond the initial deposited principal. Accrued yield remains safely secured within the vault contract and is immediately available to redeem or compound.`

    case 'NET_LIQUIDITY_OUTFLOW':
      return `Measures exact micro-USDC differentials between Circle Gateway GatewayMinter.AttestationUsed (mints onto Arc) and GatewayWallet.GatewayBurned (burns off Arc). Direct CCTP v2 burns and CEX transfers are excluded. Triggered because total Gateway burns exceeded mints over the scanned block window.`

    case 'SINGLE_SOURCE_CONCENTRATION':
      return `Audits origin-domain diversity across AttestationUsed.sourceDomain events. Triggered when a single source domain accounts for 80% or more of measured minted USDC across at least 2 mint transfers. Same-domain Arc settlements (domain 26) are distinguished from external chains.`

    case 'GATEWAY_NET_INFLOW':
      return `Computes exact signed net flow (AttestationUsed mints minus GatewayBurned burns, principal only) in micro-USDC BigInt units. A positive differential confirms net USDC settlement onto Arc via Circle Gateway during the scanned window without asserting DEX pool depth.`

    case 'NO_GATEWAY_ACTIVITY':
      return `Audits both GatewayMinter.AttestationUsed and GatewayWallet.GatewayBurned logs across the scanned range. Triggered only when both scans succeed and return zero transfers, distinguishing genuine dormancy from RPC failures.`

    case 'OUTFLOW_SCAN_FAILED':
      return `The GatewayWallet.GatewayBurned log query failed while GatewayMinter.AttestationUsed succeeded. To preserve fail-closed accounting, gross outflow, net flow, and flow direction are withheld as null instead of substituting 0.`

    case 'WINDOW_COVERAGE_PARTIAL':
      return `Compares actually scanned blocks (excluding any explorer-to-RPC lag gap) and verified block timestamps against the requested timeframe. Whenever coverage falls short due to RPC caps, explorer lag, page limits, or block-time drift, data quality is downgraded proportionally.`

    case 'GATEWAY_FLOW_STALE':
      return `When a live Arc L1 refresh fails, the service may replay the last complete on-chain snapshot for up to 30 minutes labelled STALE with its original read timestamp (asOf/readAt).`

    case 'GATEWAY_FLOW_READ_FAILED':
      return `Both the Arc L1 block-time probe and GatewayMinter log scan must succeed before any flow metric is published. Failed reads return UNAVAILABLE and void payment authorization.`

    case 'VAULT_ACTIVE_RESERVES':
      return `This automated surveillance audit inspects live accounting state from the Arc ERC-4626 USDC Yield Vault. It confirms that totalAssets() and totalSupply() are positive and reconcilable, establishing a deterministic share exchange rate. Findings are advisory-only reads derived directly from on-chain RPC calls.`

    case 'VAULT_NO_SHARES':
      return `This heuristic audits vault share minting state. When totalSupply() is 0, ERC-4626 accounting mathematics cannot compute a share price ratio (totalAssets / totalSupply). The vault is fully functional and ready for initial liquidity provision.`

    case 'VAULT_ASSETS_WITHOUT_SHARES':
      return `This consistency check flags when totalAssets() > 0 but totalSupply() == 0. Such states can occur during migration or unbacked donation transfers. Per-share economics cannot be computed until shares are minted against the balance.`

    case 'VAULT_READ_FAILED':
      return `This protocol health monitor requires complete responses for both totalAssets() and totalSupply() before calculating TVL or share price. Partial reads are safely rejected to prevent fabricated zero-value states.`

    case 'NO_HISTORICAL_SERIES':
      return `Standard ERC-4626 vault smart contracts do not store historical time-series data on-chain. Real-time reserves and exchange rates are read via eth_call, and window parameters are logged for client correlation without projecting unverified past APY.`

    case 'NO_VAULT_POSITION':
      return `This surveillance check inspects the ERC-4626 balanceOf balance for the requested address. With zero shares held, no principal or accrued yield is attributed to the account. Depositing USDC activates share issuance and yield compounding.`

    case 'ROUTE_RECOMMENDATION':
      return `This cross-chain routing algorithm evaluates live quotes between Circle Gateway (unified balance burn-intents) and CCTP v2 forwarders. The selected rail delivers the lowest net cost (protocol fee + source gas) to the destination network.`

    case 'ROUTE_UNAVAILABLE':
      return `This check confirms whether the target destination network is supported by Circle Gateway domains and CCTP token messagers on Arc Testnet. Unregistered networks are rejected to prevent unfulfillable transfers.`

    case 'ROUTE_PARTIAL':
      return `When one rail query times out or is unsupported on the destination, single-rail pricing is preserved without computing synthetic comparative savings.`

    case 'ARBITRAGE_OPPORTUNITY':
      return `This scanner compares live Arc V4 Curve StableSwap and constant-product pool rates against verified external oracle benchmarks, then quotes single-leg Arc DEX execution after AMM impact, LP fees, and Arc L1 gas. External oracles serve as price references, not an automated second execution venue.`

    case 'SLIPPAGE_ABSORBS_SPREAD':
      return `Even when spot pool rates diverge from the external oracle, executing the requested trade size moves the AMM curve and incurs LP fees plus Arc L1 gas that result in a negative live-quoted net edge.`

    case 'SPREAD_BELOW_THRESHOLD':
      return `When the net spread after Arc L1 gas (and live AMM quote impact when available) falls below the user's minNetProfitPct threshold, no opportunity is flagged.`

    case 'PARTIAL_POOL_COVERAGE':
      return `Each requested Arc V4 pool requires live non-zero reserves, verified live oracle prices for both tokens, and an Arc L1 gas estimate. Pools missing any input are excluded rather than filled with static fallbacks.`

    case 'ARBITRAGE_READ_UNAVAILABLE':
      return `Requires a deployed Arc Testnet pool, positive trade size, live non-zero reserves, verified live oracle feeds, and Arc L1 gas pricing. Synthesized or static fallback quotes are rejected.`

    case 'HIGH_SLIPPAGE_RISK':
      return `This liquidity rule audits marginal price impact against constant-product or StableSwap invariants. Price impacts exceeding 1.0% indicate order sizes disproportionate to local pool reserves.`

    case 'OPTIMAL_SLIPPAGE_ROUTE':
      return `This optimizer models pool invariant curve slope against current reserves. The trade volume executes within the linear, low-slippage region of the pool.`

    case 'SLIPPAGE_QUOTE_UNAVAILABLE':
      return `Routing requires at least one live on-chain swap quote from the Arc DEX pools. External oracle pricing is optional and does not block on-chain route optimization.`

    case 'MEV_SANDWICH_EXPOSURE':
    case 'HIGH_RESERVE_SANDWICH_EXPOSURE':
      return `This surveillance monitor compares trade size against live sold-side pool reserve depth across direct and 2-hop bottleneck pools. Orders exceeding 5% of pool reserves move the AMM curve steeply and create significant execution pressure.`

    case 'MODERATE_RESERVE_EXPOSURE':
      return `Trade-to-reserve exposure sits in the moderate 2%–5% caution band. Single-transaction execution remains within the 5% pool-depth cap, though curve sensitivity is noticeable.`

    case 'LOW_MEV_RISK':
    case 'LOW_RESERVE_EXPOSURE':
      return `When trade-to-reserve exposure stays within healthy bounds (<= 2% of pool depth), single-transaction execution on Arc L1 deterministic FIFO ordering incurs low curve pressure.`

    case 'HIGH_GAS_RATIO':
      return `This cost-efficiency check compares measured Arc network gas against trade value. Orders where gas consumes 5% or more of trade value experience material net-output erosion.`

    case 'TWO_HOP_ROUTE_ADVANTAGE':
      return `The router simulates every direct and 2-hop pool combination across Arc V4 pools, deducts measured Arc gas per hop, and recommends a 2-hop path only when gas-adjusted net output strictly beats the direct pool.`

    case 'MEV_ANALYSIS_UNAVAILABLE':
      return `MEV risk evaluation requires verifying both on-chain pool reserves and oracle exchange rates to compute real trade-to-liquidity ratios without guessing.`

    case 'FLASH_LOAN_UNAVAILABLE':
      return `Arcis interfaces exclusively with verified smart contract accounting. In the absence of an on-chain liquidation protocol on Arc Testnet, liquidation metrics are withheld.`

    case 'UNCLAIMED_DEFI_REWARDS':
      return `Reads your claimable yield from the Arc ERC-4626 USDC Yield Vault and uncollected swap fees across all 6 Arc V4 AMM pools. These rewards stay safely in the pool contracts until you harvest them.`

    case 'LP_IMPERMANENT_LOSS_EXPOSURE':
      return `Sums your share of capital in non-stable Arc V4 AMM pools where token prices can move relative to each other. Any volatile LP exposure above 0% is flagged LOW, and 30% or more of your portfolio is flagged MEDIUM.`

    case 'GATEWAY_BALANCE_UNAVAILABLE':
      return `When Include Gateway Balance is turned on, Circle’s Gateway API must return your unified USDC balance before a combined total is shown. If Gateway does not respond, totalUsd is withheld instead of assuming $0.`

    case 'NO_BALANCES':
      return `All planned balance checks across Arc tokens, Yield Vault, LP pools, connected testnet gas, and optional Gateway returned $0. Ratios like concentration and stablecoin share cannot be computed on a zero balance.`

    default: {
      const category = String(entry?.category ?? 'RISK').replace(/_/g, ' ').toLowerCase()
      const thresholdNote = entry?.threshold ? ` Evaluated against rule threshold: "${entry.threshold}".` : ''
      return `This institutional heuristic assesses live on-chain parameters for ${category} management.${thresholdNote} Findings are verified server-side observations designed to guide risk mitigation without taking custody or executing trades.`
    }
  }
}

function RiskRegisterCard({
  entry,
  index,
  onNavigateTab,
}: {
  entry: any
  index: number
  onNavigateTab?: (tab: string, options?: TabNavigationOptions) => void
}) {
  const [isTechOpen, setIsTechOpen] = useState(false)
  const diagnosis = getHumanDiagnosis(entry)
  const severity = String(entry?.severity ?? 'INFO').toUpperCase()
  const severityTone = resolveRiskSeverityTone(severity)
  const toneStyle = getStatusToneStyle(severityTone)

  const inferredSymbols = diagnosis.assetSymbol
    ? [diagnosis.assetSymbol]
    : extractTokenSymbols(`${diagnosis.humanTitle} ${diagnosis.problemText}`, 2)

  return (
    <div
      key={`${String(entry?.id ?? 'risk')}-${index}`}
      className="p-4 sm:p-5 rounded-2xl border transition-all duration-200 hover:border-[rgba(152,150,255,0.28)] relative overflow-hidden"
      style={{
        backgroundColor: '#161926',
        borderColor: 'rgba(152, 150, 255, 0.16)',
      }}
    >
      {/* Heading-First Top Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {inferredSymbols.length > 0 && (
            <TokenPairIcons symbols={inferredSymbols} size={18} />
          )}
          <h5
            className="text-sm sm:text-base font-semibold text-white tracking-tight leading-snug inline-flex items-center gap-1.5 flex-wrap"
            style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
          >
            {diagnosis.titlePrefix && diagnosis.assetSymbol ? (
              <>
                <span>{diagnosis.titlePrefix}</span>
                <span
                  className="text-xs sm:text-sm font-semibold inline-flex items-center gap-1 tabular-nums"
                  style={{
                    color: toneStyle.fg,
                    fontFamily: 'var(--fonts--space-grotesk)',
                  }}
                >
                  <span>({diagnosis.pctStr}</span>
                  <span>{diagnosis.assetSymbol})</span>
                </span>
              </>
            ) : (
              <span>{diagnosis.humanTitle}</span>
            )}
          </h5>
        </div>

        <StatusBadge tone={severityTone} label={severity} size="xs" />
      </div>

      {/* Narrative: Problem / Trade-off Note / Strategist Guidance */}
      <div className="mt-3 space-y-2 text-xs leading-relaxed">
        <p style={{ color: 'var(--fp-2, rgba(255, 255, 255, 0.88))' }}>{diagnosis.problemText}</p>

        {diagnosis.riskText && (
          <p
            className="px-3 py-2 rounded-xl border text-[11px] leading-relaxed"
            style={{
              backgroundColor: '#0f111a',
              borderColor: 'rgba(152, 150, 255, 0.14)',
              color: toneStyle.fg,
            }}
          >
            {diagnosis.riskText}
          </p>
        )}

        {diagnosis.solutionText && (
          <div
            className="flex items-start gap-2 pt-1 text-xs"
            style={{ color: 'var(--secondary-colors--static-ether)' }}
          >
            <ArrowRight
              className="w-3.5 h-3.5 shrink-0 mt-0.5"
              style={{ color: 'var(--purple-1, #9896ff)' }}
            />
            <p className="flex-1 leading-relaxed">{diagnosis.solutionText}</p>
          </div>
        )}
      </div>

      {/* Actionable Button + Technical Specifications Button Row */}
      <div className="mt-3.5 pt-3 border-t border-[rgba(152,150,255,0.10)] flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          {diagnosis.actionLabel && diagnosis.actionTab && onNavigateTab && (
            <button
              type="button"
              onClick={() => {
                if (diagnosis.actionTab === 'swap') {
                  if (
                    typeof entry?.evidence?.fromToken === 'string' &&
                    typeof entry?.evidence?.toToken === 'string' &&
                    entry.evidence.fromToken &&
                    entry.evidence.toToken
                  ) {
                    onNavigateTab('swap', {
                      chainKey: 'Arc_Testnet',
                      swapPrefill: {
                        fromToken: entry.evidence.fromToken,
                        toToken: entry.evidence.toToken,
                        chainKey: 'Arc_Testnet',
                      },
                    })
                    return
                  }
                  if (typeof entry?.evidence?.pair === 'string') {
                    const [tokA, tokB] = String(entry.evidence.pair).split('/')
                    if (tokA && tokB) {
                      onNavigateTab('swap', {
                        chainKey: 'Arc_Testnet',
                        swapPrefill: { fromToken: tokA, toToken: tokB, chainKey: 'Arc_Testnet' },
                      })
                      return
                    }
                  }
                }
                onNavigateTab(diagnosis.actionTab!)
              }}
              className="ai-focus-ring inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-white text-xs font-semibold transition-all duration-200 cursor-pointer group shrink-0 hover:scale-[1.01] hover:brightness-110 active:scale-[0.98]"
              style={{
                background: 'linear-gradient(135deg, rgba(99, 102, 241, 0.28) 0%, rgba(152, 150, 255, 0.18) 100%)',
                borderColor: 'rgba(152, 150, 255, 0.34)',
                fontFamily: 'var(--font-app)',
              }}
            >
              <span>{diagnosis.actionLabel}</span>
              <ArrowRight className="w-3.5 h-3.5 text-white/80 group-hover:translate-x-0.5 transition-transform" />
            </button>
          )}

          {/* Info Icon Button - expands Technical Specifications */}
          <button
            type="button"
            onClick={() => setIsTechOpen(!isTechOpen)}
            className="ai-focus-ring group/specs inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border border-transparent hover:border-[rgba(152,150,255,0.18)] hover:bg-[#0f111a] transition-all duration-200 cursor-pointer select-none"
            style={{ color: isTechOpen ? 'var(--purple-1, #9896ff)' : 'var(--fp-3)' }}
            aria-expanded={isTechOpen}
          >
            <Info
              className="w-3.5 h-3.5 shrink-0 transition-colors duration-200"
              style={{ color: isTechOpen ? 'var(--purple-1, #9896ff)' : 'var(--secondary-colors--sky-sync)' }}
            />
            <span
              className="text-[11px] font-mono font-medium tracking-wide"
              style={{ fontFamily: 'var(--fonts--space-mono)' }}
            >
              Technical Specifications
            </span>
            <ChevronRight
              className={`w-3 h-3 shrink-0 transition-transform duration-200 ${isTechOpen ? 'rotate-90' : ''}`}
            />
          </button>
        </div>
      </div>

      {/* Expanded Technical Specifications Panel */}
      <div
        className={`mt-2.5 p-3.5 rounded-xl border transition-all space-y-2 ${isTechOpen ? 'block' : 'hidden'}`}
        style={{
          backgroundColor: '#0f111a',
          borderColor: 'rgba(152, 150, 255, 0.16)',
        }}
      >
        <p className="text-xs leading-relaxed font-sans" style={{ color: 'var(--fp-2)' }}>
          {getTechnicalExplanation(entry)}
        </p>
        {typeof entry?.threshold === 'string' && entry.threshold.trim() !== '' && (
          <div
            className="pt-2 border-t border-[rgba(152,150,255,0.10)] text-[11px] font-mono leading-relaxed flex flex-wrap items-baseline gap-1.5"
            style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
          >
            <span
              className="uppercase tracking-[0.08em] font-semibold"
              style={{ color: 'var(--secondary-colors--sky-sync)' }}
            >
              Rule:
            </span>
            <span>{entry.threshold.trim()}</span>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Universal Visual Data Dashboard for AI Services
 * Extracts key metrics, holdings, risk flags, routes, and recommendations cleanly
 */
export function VisualDataDashboard({
  data,
  serviceId,
  outputViewMode = 'visual',
  onToggleViewMode,
  onCopy,
  isCopied,
  onNavigateTab,
  onBackToConfigure,
  actionablePayload,
  walletAddress,
  walletConnected,
  ucwHandlers,
  generatedAt,
  includeGatewayBalance,
}: {
  data: any
  serviceId?: string
  outputViewMode?: 'visual' | 'raw'
  onToggleViewMode?: () => void
  onCopy?: () => void
  isCopied?: boolean
  onNavigateTab?: (tab: string, options?: TabNavigationOptions) => void
  onBackToConfigure?: () => void
  actionablePayload?: x402ExecutionResult['actionablePayload']
  walletAddress?: string
  walletConnected?: boolean
  ucwHandlers?: CopilotUcwHandlers
  generatedAt?: number | string | null
  includeGatewayBalance?: boolean
}) {
  const [riskRegisterOpen, setRiskRegisterOpen] = useState(false)

  if (!data || typeof data !== 'object') {
    return <div className="text-white/40 text-xs font-mono">No structured data available</div>
  }

  const status = typeof data.status === 'string' ? data.status : null
  const note = typeof data.note === 'string' ? data.note : typeof data.summary === 'string' ? data.summary : null

  // `llm` services keep every measured figure under `measured` and their prose under
  // `narrative`. Flatten the measured block so the visual report shows the numbers the
  // caller paid for, while the top-level fields keep precedence.
  const measured: Record<string, any> =
    data.measured && typeof data.measured === 'object' && !Array.isArray(data.measured)
      ? (data.measured as Record<string, any>)
      : {}
  const view: Record<string, any> = Object.keys(measured).length > 0 ? { ...measured, ...data } : data

  const unavailableList: string[] = Array.isArray(data.unavailable)
    ? data.unavailable.filter((item: unknown): item is string => typeof item === 'string')
    : []
  const reason = typeof data.reason === 'string' ? data.reason : null
  // Institutional envelope or direct riskRegister/register on service results.
  const report: Record<string, any> | null =
    data.report && typeof data.report === 'object' && !Array.isArray(data.report)
      ? (data.report as Record<string, any>)
      : null
  const rawRegister: any[] = Array.isArray(report?.riskRegister)
    ? report!.riskRegister
    : Array.isArray(data?.riskRegister)
      ? data.riskRegister
      : Array.isArray(data?.register)
        ? data.register
        : []
  const riskRegister: any[] = rawRegister
  const reportSummary =
    report?.riskSummary ??
    (rawRegister.length > 0
      ? {
        highestSeverity: pickHighestSeverityEntry(rawRegister)?.severity ?? 'INFO',
        counts: rawRegister.reduce(
          (acc: Record<string, number>, r: any) => {
            const sev = String(r?.severity ?? 'INFO')
            acc[sev] = (acc[sev] || 0) + 1
            return acc
          },
          {} as Record<string, number>
        ),
      }
      : null)

  const rawStatusMeta = resolveServiceStatusMeta(status)
  const isPortfolioAuditReport = Boolean(
    serviceId === 'arc-portfolio-risk-exposure' ||
      status === 'PORTFOLIO_ANALYZED' ||
      report?.kind === 'PORTFOLIO_EXPOSURE' ||
      (Array.isArray(data.holdings) && Array.isArray(data.chainExposure))
  )
  const isGatewayFlowReport = Boolean(
    serviceId === 'arc-cross-chain-gateway-flow-indexer' ||
      report?.kind === 'GATEWAY_FLOW' ||
      Array.isArray(data.topSourceChains) ||
      (data.window && typeof data.window === 'object' && 'scannedBlocks' in data.window)
  )
  const statusMeta = isPortfolioAuditReport
    ? rawStatusMeta
      ? { ...rawStatusMeta, heading: 'PORTFOLIO ANALYSIS REPORT' }
      : { tone: 'info' as const, heading: 'PORTFOLIO ANALYSIS REPORT', badgeLabel: 'Portfolio Audit' }
    : isGatewayFlowReport && rawStatusMeta
      ? { ...rawStatusMeta, heading: 'GATEWAY FLOW REPORT' }
      : rawStatusMeta
  const statusTone = statusMeta ? getStatusToneStyle(statusMeta.tone) : null
  const portfolioHealthRating = isPortfolioAuditReport
    ? resolvePortfolioHealthRating(view, riskRegister)
    : null
  const gatewayFlowRating = isGatewayFlowReport
    ? resolveGatewayFlowRating(view, riskRegister)
    : null
  const hasHighDataQualityIssue = riskRegister.some(
    (entry) =>
      String(entry?.category ?? '').toUpperCase() === 'DATA_QUALITY' &&
      ['CRITICAL', 'HIGH'].includes(String(entry?.severity ?? '').toUpperCase())
  )
  const portfolioStatusUpper = status ? status.trim().toUpperCase() : ''
  const gatewayOutflowUnavailable =
    isGatewayFlowReport &&
    portfolioStatusUpper !== 'UNAVAILABLE' &&
    portfolioStatusUpper !== 'EXAMPLE' &&
    data.grossOutflowUsdc === null
  const gatewayPartialWindow = Boolean(isGatewayFlowReport && data.window?.partialWindow === true)
  const gatewayWarningNotice = !isGatewayFlowReport
    ? null
    : portfolioStatusUpper === 'STALE'
      ? {
          tone: 'cancelled' as const,
          label: 'Stale Read',
          text: `Live refresh failed; showing last verified snapshot from ${typeof data.readAt === 'string' ? data.readAt : 'earlier'}${typeof data.ageSeconds === 'number' ? ` (${data.ageSeconds.toLocaleString('en-US')}s old)` : ''}.`,
        }
      : gatewayOutflowUnavailable
        ? {
            tone: 'error' as const,
            label: 'Outflow Withheld',
            text: 'Outbound GatewayBurned log scan failed — gross outflow, net USDC flow, and direction are withheld rather than assumed zero.',
          }
        : gatewayPartialWindow
          ? {
              tone: 'cancelled' as const,
              label: 'Partial Window',
              text:
                typeof data.window?.gapBlocks === 'number' && data.window.gapBlocks > 0
                  ? `Explorer lag left ${data.window.gapBlocks.toLocaleString('en-US')} unscanned blocks in this window; reported totals reflect the scanned span only.`
                  : 'Scanned blocks cover less than the full requested timeframe; totals reflect the covered span only.',
            }
          : null
  const portfolioWarningNotice = !isPortfolioAuditReport
    ? null
    : portfolioStatusUpper === 'PARTIAL'
      ? {
          tone: hasHighDataQualityIssue ? ('error' as const) : ('cancelled' as const),
          label: 'Partial Data',
          text: 'Some on-chain or Gateway balance reads could not be completed; affected totals may be withheld.',
        }
      : portfolioStatusUpper === 'STALE'
        ? {
            tone: 'cancelled' as const,
            label: 'Stale Read',
            text: 'Snapshot data may be outdated; re-run for live on-chain state.',
          }
        : null
  const activeWarningNotice = portfolioWarningNotice ?? gatewayWarningNotice

  const bestRoute: Record<string, any> | null =
    data.bestRoute && typeof data.bestRoute === 'object' && !Array.isArray(data.bestRoute)
      ? (data.bestRoute as Record<string, any>)
      : null
  const shieldAction: Record<string, any> | null =
    data.recommendedShieldAction &&
      typeof data.recommendedShieldAction === 'object' &&
      !Array.isArray(data.recommendedShieldAction)
      ? (data.recommendedShieldAction as Record<string, any>)
      : null

  const riskFlags: string[] = Array.isArray(view.riskFlags)
    ? view.riskFlags
    : Array.isArray(view.flags)
      ? view.flags
      : []

  // Extract numeric headline metrics
  const numericMetrics: {
    key: string
    label: string
    value: string
    rawValue: number
    tokenSymbol: string | null
    accentTone: ReturnType<typeof inferMetricAccentTone>
    isCurrency?: boolean
    isPct?: boolean
  }[] = []

  const knownMetrics: Record<
    string,
    { label: string; unit?: 'usd' | 'usdc' | 'pct'; smallCurrency?: boolean }
  > = {
    totalUsd: { label: 'Total Value', unit: 'usd' },
    totalValueUsd: { label: 'Total Portfolio', unit: 'usd' },
    totalProtocolTvlUsd: { label: 'Total Protocol TVL', unit: 'usd' },
    concentrationPct: { label: 'Asset Concentration', unit: 'pct' },
    stablecoinSharePct: { label: 'Stablecoin Share', unit: 'pct' },
    apy: { label: 'Annual Yield (APY)', unit: 'pct' },
    yieldApy: { label: 'Vault APY', unit: 'pct' },
    spreadPct: { label: 'Spot Spread', unit: 'pct' },
    priceImpactPct: { label: 'Price Impact', unit: 'pct' },
    ammPriceImpactPct: { label: 'AMM Price Impact', unit: 'pct' },
    poolFeePct: { label: 'Pool LP Fee', unit: 'pct' },
    estimatedProfitUsdc: { label: 'Est. Profit', unit: 'usdc' },
    savingsUsdc: { label: 'Rail Fee Savings', unit: 'usdc', smallCurrency: true },
    latencyMs: { label: 'Execution Ping' },
    // `llm` services report their measured block under these keys.
    currentValueUsdc: { label: 'Redeemable Value', unit: 'usdc' },
    principalUsdc: { label: 'Principal', unit: 'usdc' },
    pendingYieldUsdc: { label: 'Pending Yield', unit: 'usdc' },
    unrealizedYieldUsdc: { label: 'Unrealized Yield', unit: 'usdc' },
    vaultTotalAssetsUsdc: { label: 'Vault Total Assets', unit: 'usdc' },
    tvlUsdc: { label: 'Vault TVL', unit: 'usdc' },
    sharePriceUsdc: { label: 'Share Price', unit: 'usdc', smallCurrency: true },
    totalLpValueUsd: { label: 'Active LP Value', unit: 'usd' },
    totalPendingLpFeesUsd: { label: 'Pending LP Fees', unit: 'usd' },
    totalHarvestableYieldAndFeesUsd: { label: 'Harvestable Total', unit: 'usd' },
    gasCostUsdc: { label: 'Gas Cost', unit: 'usdc', smallCurrency: true },
    estimatedGasCostUsdc: { label: 'Est. Gas Cost', unit: 'usdc', smallCurrency: true },
    netProfitUsdc: { label: 'Net Profit', unit: 'usdc' },
    grossSpreadPct: { label: 'Gross Spread', unit: 'pct' },
    netProfitPct: { label: 'Net Profit Margin', unit: 'pct' },
    tradeReserveExposurePct: { label: 'Reserve Exposure', unit: 'pct' },
    overallPriceImpactPct: { label: 'vs. Oracle Impact', unit: 'pct' },
    poolReserveUsdc: { label: 'Pool Reserve Depth', unit: 'usdc' },
    grossInflowUsdc: { label: 'Gross Inflow', unit: 'usdc', smallCurrency: true },
    grossOutflowUsdc: { label: 'Gross Outflow', unit: 'usdc', smallCurrency: true },
    netUsdcInflowUsdc: { label: 'Net USDC Flow', unit: 'usdc', smallCurrency: true },
    transferCount: { label: 'Transfers' },
    whaleTransferCount: { label: 'Whale Transfers' },
  }

  const hasTradeExecutionSummary =
    status === 'ROUTE_OPTIMIZED' &&
    typeof data.inputAmount === 'string' &&
    typeof data.expectedOutput === 'string'

  const TRADE_SUMMARY_HANDLED_KEYS = new Set([
    'recommendedHops',
    'effectiveExecutionPrice',
    'ammPriceImpactPct',
    'poolFeePct',
    'overallPriceImpactPct',
    'signedPriceImpactPct',
    'twoHopOutputGainPct',
    'tradeReserveExposurePct',
    'poolReserveUsdc',
    'flashReserveDepthUsdc',
    'estimatedGasCostUsdc',
  ])

  for (const [k, v] of Object.entries(view)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      if (k === 'readAt' || k === 'timestamp' || k === 'shareDecimals' || k === 'decimals' || k === 'gatewayBalanceUsdc') continue
      if (
        isGatewayFlowReport &&
        (k === 'ageSeconds' ||
          k === 'requestedWindowSeconds' ||
          k === 'inflowTransferCount' ||
          k === 'outflowTransferCount')
      ) {
        continue
      }
      if (hasTradeExecutionSummary && TRADE_SUMMARY_HANDLED_KEYS.has(k)) continue
      const meta = knownMetrics[k] || { label: k.replace(/([A-Z])/g, ' $1').replace(/^./, (str) => str.toUpperCase()) }
      const inferredSymbol = inferMetricTokenSymbol(k)
      const effectiveUnit = meta.unit ?? (inferredSymbol === 'USDC' ? 'usdc' : undefined)
      let formatted =
        Math.abs(v) > 0 && Math.abs(v) < 0.01
          ? v.toLocaleString('en-US', { maximumFractionDigits: 6 })
          : v.toLocaleString('en-US', { maximumFractionDigits: 4 })
      if (effectiveUnit === 'usd') {
        if (meta.smallCurrency && Math.abs(v) > 0 && Math.abs(v) < 0.01) {
          formatted = `$${v.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 })}`
        } else {
          formatted = `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        }
      } else if (effectiveUnit === 'usdc') {
        const displayVal = k === 'grossOutflowUsdc' && v > 0 ? -Math.abs(v) : v
        const absVal = Math.abs(displayVal)
        const absStr =
          meta.smallCurrency && absVal > 0 && absVal < 0.01
            ? absVal.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 })
            : absVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        const signPrefix =
          k === 'netUsdcInflowUsdc'
            ? displayVal > 0
              ? '+'
              : displayVal < 0
                ? '-'
                : ''
            : k === 'grossOutflowUsdc'
              ? displayVal < 0
                ? '-'
                : ''
              : displayVal < 0
                ? '-'
                : ''
        formatted = `${signPrefix}${absStr} USDC`
      } else if (effectiveUnit === 'pct') {
        formatted = `${v.toFixed(2)}%`
      }
      numericMetrics.push({
        key: k,
        label: meta.label,
        value: formatted,
        rawValue: v,
        tokenSymbol: inferredSymbol,
        accentTone: inferMetricAccentTone(k, v),
        isCurrency: effectiveUnit === 'usd' || effectiveUnit === 'usdc',
        isPct: effectiveUnit === 'pct',
      })
    }
  }

  // Preserve withheld Gateway Flow KPIs as explicit "—" placeholders rather than letting them vanish.
  if (isGatewayFlowReport && portfolioStatusUpper !== 'UNAVAILABLE' && portfolioStatusUpper !== 'EXAMPLE') {
    const gatewayKpiOrder = [
      'grossInflowUsdc',
      'grossOutflowUsdc',
      'netUsdcInflowUsdc',
      'transferCount',
      'whaleTransferCount',
    ] as const
    const existingByKey = new Map(numericMetrics.map((m) => [m.key, m]))
    const orderedGatewayMetrics: typeof numericMetrics = []
    for (const key of gatewayKpiOrder) {
      const existing = existingByKey.get(key)
      if (existing) {
        orderedGatewayMetrics.push(existing)
      } else if (key in view && view[key] === null) {
        const meta = knownMetrics[key]
        orderedGatewayMetrics.push({
          key,
          label: meta.label,
          value: '—',
          rawValue: Number.NaN,
          tokenSymbol: inferMetricTokenSymbol(key),
          accentTone: 'cancelled',
          isCurrency: meta.unit === 'usdc' || meta.unit === 'usd',
          isPct: false,
        })
      }
    }
    if (orderedGatewayMetrics.length > 0) {
      const extraMetrics = numericMetrics.filter((m) => !gatewayKpiOrder.includes(m.key as any))
      numericMetrics.length = 0
      numericMetrics.push(...orderedGatewayMetrics, ...extraMetrics)
    }
  }

  const sortByValue = (list: any[]): any[] =>
    [...list].sort((a, b) => {
      const valA = typeof a?.valueUsd === 'number' ? a.valueUsd : -1
      const valB = typeof b?.valueUsd === 'number' ? b.valueUsd : -1
      if (valB !== valA) return valB - valA
      const balA = typeof a?.balance === 'number' ? a.balance : -1
      const balB = typeof b?.balance === 'number' ? b.balance : -1
      return balB - balA
    })

  const holdings: any[] = sortByValue(Array.isArray(view.holdings) ? view.holdings : [])
  const chainExposure: any[] = sortByValue(Array.isArray(view.chainExposure) ? view.chainExposure : [])
  const routes: any[] = Array.isArray(view.routes) ? view.routes : []
  const routeComparison: any[] = Array.isArray(data.routeComparison) ? data.routeComparison : []
  const scannedPools: any[] = Array.isArray(data.scannedPools) ? data.scannedPools : []
  const hasSpreadScannerSummary =
    (status === 'OPPORTUNITY_DETECTED' || status === 'SPREAD_BELOW_THRESHOLD') &&
    scannedPools.length > 0 &&
    Boolean(bestRoute)
  const defiLpPositions: any[] = Array.isArray(data.lpPositions)
    ? data.lpPositions
    : Array.isArray(data.defiPositions?.lpPools)
      ? data.defiPositions.lpPools
      : []
  const defiVaultSummary: Record<string, any> | null =
    data.defiPositions?.vault && typeof data.defiPositions.vault === 'object'
      ? (data.defiPositions.vault as Record<string, any>)
      : null
  const allocationBreakdown: Record<string, number | null> | null =
    data.allocationBreakdown &&
    typeof data.allocationBreakdown === 'object' &&
    !Array.isArray(data.allocationBreakdown)
      ? (data.allocationBreakdown as Record<string, number | null>)
      : null
  const bridgeRailQuote: {
    token: string
    destinationChain: string
    recommendedRail: string | null
    gateway: Record<string, any>
    cctp: Record<string, any>
    supportedDestinations: string[]
  } | null =
    data.gateway && typeof data.gateway === 'object' && data.cctp && typeof data.cctp === 'object'
      ? {
        token: typeof data.token === 'string' ? data.token : 'USDC',
        destinationChain: typeof data.destinationChain === 'string' ? data.destinationChain : '',
        recommendedRail: typeof data.recommendedRail === 'string' ? data.recommendedRail : null,
        gateway: data.gateway as Record<string, any>,
        cctp: data.cctp as Record<string, any>,
        supportedDestinations: Array.isArray(data.supportedDestinations) ? data.supportedDestinations : [],
      }
      : null
  const executionSizing: Record<string, any> | null =
    data.executionSizing && typeof data.executionSizing === 'object' && !Array.isArray(data.executionSizing)
      ? (data.executionSizing as Record<string, any>)
      : null
  const gatewaySourceChains: any[] | null = Array.isArray(data.topSourceChains)
    ? data.topSourceChains
    : null
  const gatewayWindow: Record<string, any> | null =
    data.window && typeof data.window === 'object' && !Array.isArray(data.window)
      ? (data.window as Record<string, any>)
      : null
  const gatewayDirection = typeof data.flowDirection === 'string' ? data.flowDirection : null
  const recommendations: string[] = Array.isArray(view.recommendations) ? view.recommendations : []

  const [copiedAddress, setCopiedAddress] = useState(false)
  const [isExportOpen, setIsExportOpen] = useState(false)
  const exportMenuRef = useRef<HTMLDivElement>(null)

  const reportUtcStamp = (() => {
    // Prefer the underlying measurement timestamp (`asOf` / `readAt`) over envelope assembly time
    // (`issuedAt`) so a STALE replay always stamps when the chain was actually read, never "now".
    const raw =
      data?.report?.asOf ??
      data?.readAt ??
      data?.generatedAt ??
      data?.report?.issuedAt ??
      data?.timestamp ??
      generatedAt
    if (raw === null || raw === undefined || raw === '') return null
    const d = typeof raw === 'number' ? new Date(raw) : new Date(String(raw))
    if (Number.isNaN(d.getTime())) return null
    const yyyy = d.getUTCFullYear()
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0')
    const dd = String(d.getUTCDate()).padStart(2, '0')
    const hh = String(d.getUTCHours()).padStart(2, '0')
    const min = String(d.getUTCMinutes()).padStart(2, '0')
    const ss = String(d.getUTCSeconds()).padStart(2, '0')
    return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss} UTC`
  })()

  useEffect(() => {
    if (!isExportOpen) return
    const handlePointerDown = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setIsExportOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsExportOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isExportOpen])

  const handleCopyAddress = async () => {
    if (!data?.address) return
    try {
      await navigator.clipboard.writeText(String(data.address))
      soundService.play('pop')
      setCopiedAddress(true)
      setTimeout(() => setCopiedAddress(false), 2000)
    } catch (err) {
      console.error('Failed to copy address', err)
    }
  }

  return (
    <div className="space-y-4 text-xs font-sans">
      {/* Unified Single-Row Top Command Bar: Back to Configure (left) + Muted UTC & Compact Export/JSON group (right) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {onBackToConfigure && (
            <button
              type="button"
              onClick={onBackToConfigure}
              className="ai-focus-ring ub-action-btn group inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-mono font-semibold text-white/80 hover:text-white cursor-pointer"
              style={{ fontFamily: 'var(--fonts--space-mono)' }}
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[var(--secondary-colors--sky-sync)] group-hover:-translate-x-0.5 transition-transform" />
              <span>Back to Configure</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 flex-wrap ml-auto">
          {reportUtcStamp && (
            <span
              className="inline-flex items-center gap-1.5 text-[11px] font-mono tabular-nums tracking-[0.3px] select-none"
              style={{
                fontFamily: 'var(--fonts--space-mono)',
                color: 'var(--fp-4)',
              }}
            >
              <Clock className="w-3.5 h-3.5 shrink-0 text-[var(--secondary-colors--sky-sync)]/75" />
              <span>{reportUtcStamp}</span>
            </span>
          )}

          {/* Compact Utility Group: Export Dropdown + Raw JSON Toggle */}
          <div
            className="inline-flex items-center rounded-full border p-0.5"
            style={{
              backgroundColor: '#0f111a',
              borderColor: 'rgba(152, 150, 255, 0.16)',
            }}
          >
            <div className="relative inline-block" ref={exportMenuRef}>
              <button
                type="button"
                onClick={() => {
                  soundService.play('pop')
                  setIsExportOpen((prev) => !prev)
                }}
                aria-label="Export report"
                aria-haspopup="menu"
                aria-expanded={isExportOpen}
                className="ai-focus-ring inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-mono uppercase tracking-[0.8px] text-white/80 hover:text-white hover:bg-[#161926] transition-colors cursor-pointer"
                style={{ fontFamily: 'var(--fonts--space-mono)' }}
              >
                <Download className="w-3 h-3 text-[var(--secondary-colors--sky-sync)]" />
                <span>Export</span>
                <ChevronDown
                  className={`w-3 h-3 transition-transform duration-200 ${
                    isExportOpen ? 'rotate-180 text-[var(--purple-1)]' : 'text-white/50'
                  }`}
                />
              </button>

              {isExportOpen && (
                <div
                  role="menu"
                  aria-label="Export options"
                  className="absolute right-0 top-full mt-2 z-50 min-w-[100px] rounded-xl p-1.5 shadow-2xl backdrop-blur-2xl border animate-fade-in"
                  style={{
                    background: 'rgba(15, 17, 26, 0.98)',
                    borderColor: 'rgba(152, 150, 255, 0.20)',
                    boxShadow: '0 12px 32px -4px rgba(0, 0, 0, 0.7)',
                  }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      soundService.play('pop')
                      const slug = String(data?.report?.serviceId || data?.serviceId || 'arcis-report')
                      const csv = buildReportCsv(slug, data)
                      triggerFileDownload(`${slug}-${Date.now()}.csv`, csv, 'text/csv;charset=utf-8;')
                      setIsExportOpen(false)
                    }}
                    className="ai-focus-ring w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-left text-white/80 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-2">
                      <FileSpreadsheet
                        className="w-4 h-4 group-hover:scale-110 transition-transform"
                        style={{ color: 'var(--earned-green, #01d062)' }}
                      />
                      <span
                        className="font-mono text-[11px] font-medium tracking-wide"
                        style={{ fontFamily: 'var(--fonts--space-mono)' }}
                      >
                        CSV
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      soundService.play('pop')
                      const slug = String(data?.report?.serviceId || data?.serviceId || 'arcis-report')
                      triggerFileDownload(`${slug}-${Date.now()}.json`, JSON.stringify(data, null, 2), 'application/json')
                      setIsExportOpen(false)
                    }}
                    className="ai-focus-ring w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-left text-white/80 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-2">
                      <FileJson
                        className="w-4 h-4 group-hover:scale-110 transition-transform"
                        style={{ color: 'var(--secondary-colors--blockstream-gold, #e9a13f)' }}
                      />
                      <span
                        className="font-mono text-[11px] font-medium tracking-wide"
                        style={{ fontFamily: 'var(--fonts--space-mono)' }}
                      >
                        JSON
                      </span>
                    </div>
                  </button>
                </div>
              )}
            </div>

            {onToggleViewMode && (
              <>
                <span className="w-px h-3.5 bg-[rgba(152,150,255,0.16)] mx-0.5" aria-hidden="true" />
                <button
                  type="button"
                  onClick={onToggleViewMode}
                  className="ai-focus-ring inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-mono uppercase tracking-[0.8px] transition cursor-pointer"
                  style={
                    outputViewMode === 'raw'
                      ? {
                          fontFamily: 'var(--fonts--space-mono)',
                          backgroundColor: STATUS_TONES.pending.pillBg,
                          color: '#ffffff',
                        }
                      : {
                          fontFamily: 'var(--fonts--space-mono)',
                          color: 'rgba(255, 255, 255, 0.72)',
                        }
                  }
                  aria-label={outputViewMode === 'raw' ? 'Switch to Visual Report' : 'View Raw JSON Payload'}
                >
                  <FileJson className="w-3.5 h-3.5 flex-shrink-0 hover:text-white hover:bg-[#161926] transition-colors cursor-pointer" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {(() => {
        const isTicket = hasTradeExecutionSummary || hasSpreadScannerSummary
        const reportBody = (
          <>
            {/* Report Masthead — only for non-Trade/Spread-Ticket services */}
            {!isTicket && (statusMeta || (!isPortfolioAuditReport && note)) && (
        <div className="space-y-2 min-w-0 pb-4 border-b border-[rgba(152,150,255,0.12)]">
          <div className="flex items-center gap-2.5 flex-wrap">
            {statusMeta && (
              <>
                <h3
                  className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-none"
                  style={{
                    fontFamily: 'var(--font-display, Outfit, sans-serif)',
                    color: statusMeta.tone === 'error' ? STATUS_TONES.error.fg : '#ffffff',
                  }}
                >
                  {statusMeta.heading}
                </h3>
                {portfolioHealthRating && (
                  <ExecutionStarRating
                    rating={portfolioHealthRating.rating}
                    maxRating={portfolioHealthRating.maxRating}
                    size={18}
                    scoreTitle="Portfolio Health Score"
                    tooltip={portfolioHealthRating.tooltip}
                    ariaLabel={`Portfolio health rating: ${portfolioHealthRating.rating.toFixed(1)} out of ${portfolioHealthRating.maxRating} stars`}
                  />
                )}
                {gatewayFlowRating && (
                  <ExecutionStarRating
                    rating={gatewayFlowRating.rating}
                    maxRating={gatewayFlowRating.maxRating}
                    size={18}
                    scoreTitle="Flow Data Quality"
                    tooltip={gatewayFlowRating.tooltip}
                    ariaLabel={`Gateway flow quality rating: ${gatewayFlowRating.rating.toFixed(1)} out of ${gatewayFlowRating.maxRating} stars`}
                  />
                )}
                {!isPortfolioAuditReport && !isGatewayFlowReport && (
                  <StatusBadge tone={statusMeta.tone} label={statusMeta.badgeLabel} size="sm" />
                )}
              </>
            )}

            {!isPortfolioAuditReport && !isGatewayFlowReport && note && (
              <div className="relative group/note inline-flex">
                <button
                  type="button"
                  aria-label="Protocol verification note"
                  className="ai-focus-ring inline-flex items-center justify-center p-1.5 rounded-xl border text-[11px] font-mono font-bold tracking-tight transition cursor-help select-none hover:brightness-125"
                  style={{
                    color: STATUS_TONES.info.accent,
                    backgroundColor: STATUS_TONES.info.bg,
                    borderColor: STATUS_TONES.info.border,
                    fontFamily: 'var(--fonts--space-mono)',
                  }}
                >
                  <Info className="w-3.5 h-3.5 flex-shrink-0" />
                </button>

                {/* Note Content Tooltip (accessible via hover & keyboard focus) */}
                <div
                  role="tooltip"
                  className="absolute left-0 top-full mt-2 hidden group-hover/note:flex group-focus-within/note:flex flex-col z-50 w-80 sm:w-96 p-3.5 rounded-2xl shadow-2xl backdrop-blur-2xl animate-fade-in pointer-events-none border"
                  style={{
                    backgroundColor: 'rgba(9, 12, 24, 0.98)',
                    borderColor: STATUS_TONES.info.border,
                  }}
                >
                  <div
                    className="flex items-center gap-1.5 mb-1.5 text-[11px] font-mono font-bold uppercase tracking-wider"
                    style={{
                      color: STATUS_TONES.info.accent,
                      fontFamily: 'var(--fonts--space-mono)',
                    }}
                  >
                    <Info className="w-3.5 h-3.5 flex-shrink-0" />
                    <span>Protocol Verification Note</span>
                  </div>
                  <p
                    className="text-xs leading-relaxed text-white/90"
                    style={{ fontFamily: 'var(--font-app)' }}
                  >
                    {note}
                  </p>
                </div>
              </div>
            )}
          </div>

          {data.address && (
            <div
              className="text-xs font-mono text-white/55 flex items-center gap-2 pt-0.5 flex-wrap"
              style={{ fontFamily: 'var(--fonts--space-mono)' }}
            >
              <span className="inline-flex items-center gap-1.5 text-[var(--fp-4)]">
                <Wallet className="w-3.5 h-3.5 text-[var(--secondary-colors--sky-sync)]" />
                <span>Target:</span>
              </span>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-white/[0.04] border border-white/10 hover:border-white/20 transition group">
                <button
                  type="button"
                  onClick={handleCopyAddress}
                  className="ai-focus-ring p-0.5 rounded hover:bg-white/10 text-white/55 hover:text-white transition cursor-pointer"
                  aria-label="Copy target wallet address"
                >
                  {copiedAddress ? (
                    <Check className="w-3.5 h-3.5 text-[var(--purple-1)]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-white/60 group-hover:text-white" />
                  )}
                </button>
                <span className="text-white/90 font-medium select-all">
                  {String(data.address).slice(0, 8)}…{String(data.address).slice(-6)}
                </span>
                {copiedAddress && (
                  <span
                    className="text-[10px] font-semibold animate-fade-in"
                    style={{ color: 'var(--purple-1, #9896ff)' }}
                  >
                    Copied
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {outputViewMode === 'raw' ? (
        <div className="relative pt-1 animate-fade-in group">
          {/* Floating Copy Button in Top-Right of JSON Container */}
          {onCopy && (
            <div className="absolute top-3 right-3 z-10">
              <button
                type="button"
                onClick={onCopy}
                className="ai-focus-ring inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/15 hover:border-white/30 bg-black/75 hover:bg-black/90 backdrop-blur-md text-white/80 hover:text-white text-xs font-mono transition cursor-pointer shadow-lg"
              >
                {isCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[var(--purple-1)]" />
                    <span className="text-[var(--purple-1)] font-semibold">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-white/70" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          )}

          <pre
            className="whitespace-pre-wrap selection:bg-[var(--purple-1)] selection:text-white font-mono text-xs leading-relaxed max-h-[500px] overflow-y-auto p-4 pt-5 rounded-xl bg-[#07080d] border border-[rgba(152,150,255,0.16)]"
            style={{ color: 'var(--secondary-colors--static-ether, #d5e0e7)' }}
          >
            {JSON.stringify(data, null, 2)}
          </pre>
        </div>
      ) : hasTradeExecutionSummary ? (
        <TradeExecutionTicketReport
          data={data}
          actionablePayload={actionablePayload}
          walletAddress={walletAddress}
          walletConnected={walletConnected}
          ucwHandlers={ucwHandlers}
          onNavigateTab={onNavigateTab}
        />
      ) : hasSpreadScannerSummary ? (
        <SpreadScannerTicketReport
          data={data}
          actionablePayload={actionablePayload}
          walletAddress={walletAddress}
          walletConnected={walletConnected}
          ucwHandlers={ucwHandlers}
          onNavigateTab={onNavigateTab}
        />
      ) : (
        <>

          {/* Degraded/incomplete read notice — shown for Portfolio (PARTIAL/STALE) and Gateway Flow (STALE/Outflow Withheld/Partial Window) */}
          {activeWarningNotice && (() => {
            const warnTone = STATUS_TONES[activeWarningNotice.tone]
            return (
              <div
                role="status"
                className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border text-xs"
                style={{
                  backgroundColor: warnTone.bg,
                  borderColor: warnTone.border,
                  color: warnTone.fg,
                }}
              >
                <AlertCircle className="w-4 h-4 shrink-0" style={{ color: warnTone.accent }} />
                <p className="leading-snug">
                  <span
                    className="font-mono font-bold uppercase tracking-wider mr-2"
                    style={{ fontFamily: 'var(--fonts--space-mono)', color: warnTone.accent }}
                  >
                    {activeWarningNotice.label}
                  </span>
                  <span>{activeWarningNotice.text}</span>
                </p>
              </div>
            )
          })()}

          {/* Headline Metric Cards Grid — Stitch Obsidian KPIs with Inline Coin Icons */}
          {numericMetrics.length > 0 && (() => {
            const renderMetricCard = (m: (typeof numericMetrics)[number]) => {
              const accentStyle = m.accentTone ? getStatusToneStyle(m.accentTone) : null
              const subCaption =
                isGatewayFlowReport &&
                m.key === 'transferCount' &&
                typeof data.inflowTransferCount === 'number'
                  ? data.outflowTransferCount !== null && typeof data.outflowTransferCount === 'number'
                    ? `${data.inflowTransferCount.toLocaleString('en-US')} mint · ${data.outflowTransferCount.toLocaleString('en-US')} burn`
                    : `${data.inflowTransferCount.toLocaleString('en-US')} mint · burn withheld`
                  : isGatewayFlowReport && m.key === 'whaleTransferCount'
                    ? 'Transfers >= 100,000 USDC'
                    : null
              return (
                <div
                  key={m.key}
                  className="relative p-4 rounded-2xl border transition-all duration-200 group overflow-hidden hover:border-[rgba(152,150,255,0.28)]"
                  style={{
                    backgroundColor: '#0f111a',
                    borderColor: 'rgba(152, 150, 255, 0.16)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-[10px] font-mono uppercase tracking-[1.4px] truncate inline-flex items-center gap-1.5"
                      style={{
                        fontFamily: 'var(--fonts--space-mono, monospace)',
                        color: 'var(--secondary-colors--sky-sync)',
                      }}
                    >
                      {accentStyle && (
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: accentStyle.dot }}
                          aria-hidden="true"
                        />
                      )}
                      <span className="truncate">{m.label}</span>
                    </span>
                  </div>
                  <div
                    className="text-xl sm:text-2xl font-bold tabular-nums tracking-tight mt-2 inline-flex items-center gap-2 max-w-full"
                    style={{
                      fontFamily: 'var(--fonts--space-grotesk, sans-serif)',
                      color: accentStyle ? accentStyle.fg : '#ffffff',
                    }}
                  >
                    {m.tokenSymbol && (
                      <span className="shrink-0 inline-flex items-center" title={m.tokenSymbol}>
                        <PortfolioAssetIcon
                          symbol={m.tokenSymbol}
                          size={18}
                          className="w-4.5 h-4.5 object-contain"
                        />
                      </span>
                    )}
                    <span className="truncate">{m.value}</span>
                  </div>
                  {subCaption && (
                    <span
                      className="block text-[10px] font-mono tabular-nums mt-1.5 truncate"
                      style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}
                    >
                      {subCaption}
                    </span>
                  )}
                </div>
              )
            }

            // Gateway Flow presents 5 KPIs: group 3 monetary flow figures on row 1 and 2 count
            // cards on row 2 instead of an awkward 4+1 orphan grid.
            if (isGatewayFlowReport && numericMetrics.length === 5) {
              return (
                <div className="space-y-3.5">
                  <div className="grid gap-3.5 grid-cols-1 sm:grid-cols-3">
                    {numericMetrics.slice(0, 3).map(renderMetricCard)}
                  </div>
                  <div className="grid gap-3.5 grid-cols-1 sm:grid-cols-2">
                    {numericMetrics.slice(3, 5).map(renderMetricCard)}
                  </div>
                </div>
              )
            }

            return (
              <div
                className={`grid gap-3.5 ${
                  numericMetrics.length === 1
                    ? 'grid-cols-1'
                    : numericMetrics.length === 2
                      ? 'grid-cols-1 sm:grid-cols-2'
                      : numericMetrics.length === 3
                        ? 'grid-cols-1 sm:grid-cols-3'
                        : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4'
                }`}
              >
                {numericMetrics.map(renderMetricCard)}
              </div>
            )
          })()}

          {/* Source Chain Breakdown & Window Coverage (Cross-Chain Gateway Flow Monitor) */}
          {isGatewayFlowReport && (gatewaySourceChains !== null || data.topSourceChains === null || gatewayWindow !== null) && (() => {
            const directionMeta =
              gatewayDirection === 'INFLOW'
                ? { tone: 'success' as const, label: 'Net Inflow' }
                : gatewayDirection === 'OUTFLOW'
                  ? { tone: 'cancelled' as const, label: 'Net Outflow' }
                  : gatewayDirection === 'BALANCED'
                    ? { tone: 'info' as const, label: 'Balanced' }
                    : null
            const windowLabel = typeof data.timeWindow === 'string'
              ? `Window: ${data.timeWindow.toUpperCase()}`
              : 'Cross-Chain Liquidity'
            const formatDurationShort = (sec: number): string => {
              if (sec >= 86_400) {
                const days = sec / 86_400
                return `${Number.isInteger(days) ? days : days.toFixed(1)}d`
              }
              if (sec >= 3_600) {
                const hours = sec / 3_600
                return `${Number.isInteger(hours) ? hours : hours.toFixed(1)}h`
              }
              if (sec >= 60) {
                return `${Math.round(sec / 60)}m`
              }
              return `${sec}s`
            }
            const formatSourceInflow = (val: number): string => {
              const abs = Math.abs(val)
              if (abs > 0 && abs < 0.01) {
                return `${val.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 })} USDC`
              }
              return `${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`
            }

            return (
              <div className="ai-section-card">
                <SectionHeader
                  title="Source Chain Breakdown"
                  eyebrow={windowLabel}
                  icon={Compass}
                  tone={directionMeta?.tone ?? 'info'}
                  count={gatewaySourceChains ? gatewaySourceChains.length : undefined}
                  rightSlot={
                    directionMeta ? (
                      <StatusBadge tone={directionMeta.tone} label={directionMeta.label} size="xs" />
                    ) : undefined
                  }
                />
                <div className="p-4 space-y-3">
                  {data.topSourceChains === null ? (
                    <p
                      className="text-xs font-mono"
                      style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-3)' }}
                    >
                      Source-chain breakdown unavailable — the on-chain log read failed.
                    </p>
                  ) : gatewaySourceChains && gatewaySourceChains.length === 0 ? (
                    <p
                      className="text-xs font-mono"
                      style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-3)' }}
                    >
                      No Gateway attestation was observed on Arc L1 in this window.
                    </p>
                  ) : gatewaySourceChains ? (
                    <div className="space-y-2.5">
                      {gatewaySourceChains.map((entry: any, idx: number) => {
                        const chainName = typeof entry?.chain === 'string' ? entry.chain : `Domain ${entry?.domain ?? idx}`
                        const inflowVal =
                          typeof entry?.inflowUsdc === 'number' && Number.isFinite(entry.inflowUsdc)
                            ? entry.inflowUsdc
                            : null
                        const sharePct =
                          typeof entry?.sharePct === 'number' && Number.isFinite(entry.sharePct)
                            ? entry.sharePct
                            : null
                        const clampedShare = sharePct !== null ? Math.max(0, Math.min(100, sharePct)) : null
                        return (
                          <div
                            key={`${chainName}-${entry?.domain ?? idx}`}
                            className="p-3 rounded-xl bg-white/[0.025] border border-white/[0.07] space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <ChainPill chainKey={chainName} label={chainName} />
                              <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                                <span
                                  className="inline-flex items-center gap-1.5 text-white font-semibold"
                                  style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                                >
                                  <PortfolioAssetIcon symbol="USDC" size={13} className="w-3.5 h-3.5 object-contain shrink-0" />
                                  <span>
                                    {inflowVal !== null ? formatSourceInflow(inflowVal) : '—'}
                                  </span>
                                </span>
                                <span
                                  style={{
                                    fontFamily: 'var(--fonts--space-mono)',
                                    color: 'var(--secondary-colors--sky-sync)',
                                  }}
                                >
                                  {sharePct !== null ? `${sharePct.toFixed(2)}%` : '—'}
                                </span>
                              </div>
                            </div>
                            {clampedShare !== null && (
                              <div
                                role="progressbar"
                                aria-label={`${chainName} share of Gateway inflows`}
                                aria-valuenow={Number(clampedShare.toFixed(2))}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden"
                              >
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{
                                    width: `${clampedShare}%`,
                                    backgroundColor: 'var(--purple-1, #9896ff)',
                                  }}
                                />
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  ) : null}

                  {gatewayWindow && (() => {
                    const covSec =
                      typeof gatewayWindow.coveredSeconds === 'number' && Number.isFinite(gatewayWindow.coveredSeconds)
                        ? gatewayWindow.coveredSeconds
                        : null
                    const reqSec =
                      typeof gatewayWindow.requestedSeconds === 'number' && gatewayWindow.requestedSeconds > 0
                        ? gatewayWindow.requestedSeconds
                        : null
                    const covPct =
                      covSec !== null && reqSec !== null
                        ? Math.min(100, (covSec / reqSec) * 100)
                        : null
                    const grade = typeof report?.dataQuality?.grade === 'string' ? report.dataQuality.grade : null
                    return (
                      <div
                        className="pt-2.5 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums"
                        style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-3)' }}
                      >
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                          {typeof gatewayWindow.fromBlock === 'number' && typeof gatewayWindow.toBlock === 'number' && (
                            <span>
                              Blocks:{' '}
                              <strong className="text-white/90">
                                #{gatewayWindow.fromBlock.toLocaleString('en-US')} → #{gatewayWindow.toBlock.toLocaleString('en-US')}
                              </strong>
                              {typeof gatewayWindow.scannedBlocks === 'number' && (
                                <span className="ml-1" style={{ color: 'var(--fp-4)' }}>
                                  ({gatewayWindow.scannedBlocks.toLocaleString('en-US')} blocks)
                                </span>
                              )}
                            </span>
                          )}
                          {covSec !== null && reqSec !== null && (
                            <span>
                              Coverage:{' '}
                              <strong className="text-white/90">
                                ~{formatDurationShort(covSec)}
                              </strong>
                              <span style={{ color: 'var(--fp-4)' }}>
                                {' '}/ {formatDurationShort(reqSec)}
                                {covPct !== null ? ` (${covPct.toFixed(1)}%)` : ''}
                              </span>
                            </span>
                          )}
                          {grade && grade !== 'UNRATED' && (
                            <span>
                              Quality:{' '}
                              <strong className="text-white/90">Grade {grade}</strong>
                            </span>
                          )}
                        </div>
                        {gatewayWindow.partialWindow === true && (
                          <StatusBadge tone="cancelled" label="Partial Window" size="xs" />
                        )}
                      </div>
                    )
                  })()}
                </div>
              </div>
            )
          })()}

          {/* Route comparison & execution sizing (Smart Trade & Execution Advisor) */}
          {(routeComparison.length > 0 || executionSizing) && (
            <div className="ai-section-card">
              <SectionHeader
                title="Route Comparison & Execution Sizing"
                icon={GitBranch}
                tone="info"
                count={routeComparison.length > 0 ? routeComparison.length : undefined}
              />
              <div className="p-4 space-y-3">
                {routeComparison.length > 0 && (
                  <div className="space-y-2.5">
                    {routeComparison.map((route: any, idx: number) => {
                      const impactPct = typeof route.priceImpactPct === 'number' ? route.priceImpactPct : null
                      const ammPct = typeof route.ammPriceImpactPct === 'number' ? route.ammPriceImpactPct : null
                      const feePct = typeof route.poolFeePct === 'number' ? route.poolFeePct : null
                      const ammBand = ammPct === null ? null : classifyPriceImpact(ammPct)
                      const impactBand = impactPct === null ? null : classifyPriceImpact(impactPct)
                      const ammColor =
                        ammBand === null
                          ? 'var(--fp-2)'
                          : ammBand === 'SEVERE'
                            ? STATUS_TONES.error.fg
                            : ammBand === 'ELEVATED'
                              ? STATUS_TONES.cancelled.fg
                              : STATUS_TONES.success.fg
                      const impactColor =
                        impactBand === null
                          ? 'var(--fp-2)'
                          : impactBand === 'SEVERE'
                            ? STATUS_TONES.error.fg
                            : impactBand === 'ELEVATED'
                              ? STATUS_TONES.cancelled.fg
                              : STATUS_TONES.success.fg
                      return (
                        <div
                          key={route.path || idx}
                          className="p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 transition-colors"
                          style={
                            route.recommended
                              ? {
                                backgroundColor: STATUS_TONES.success.bg,
                                borderColor: STATUS_TONES.success.border,
                              }
                              : {
                                backgroundColor: 'rgba(255, 255, 255, 0.02)',
                                borderColor: 'rgba(255, 255, 255, 0.07)',
                              }
                          }
                        >
                          <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                            <RouteTokenFlow path={route.path} size={15} />
                            <StatusBadge
                              tone="info"
                              label={route.hops === 2 ? '2-Hop' : 'Direct'}
                              size="xs"
                              showIcon={false}
                            />
                            {route.recommended && (
                              <StatusBadge tone="success" label="Best Output" size="xs" />
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-3.5 text-[11px] font-mono text-white/75 tabular-nums">
                            {(() => {
                              const pathTokens = extractTokenSymbols(String(route.path || ''), 4)
                              const outToken = pathTokens.length > 0 ? pathTokens[pathTokens.length - 1] : null
                              return (
                                <span className="inline-flex items-center gap-1">
                                  Out:
                                  {outToken && (
                                    <PortfolioAssetIcon symbol={outToken} size={12} className="w-3 h-3 object-contain" />
                                  )}
                                  <strong
                                    className="text-white"
                                    style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                                  >
                                    {Number(route.expectedOutput).toLocaleString(undefined, {
                                      maximumFractionDigits: Number(route.expectedOutput) < 0.1 ? 6 : 4,
                                    })}
                                    {outToken ? ` ${outToken}` : ''}
                                  </strong>
                                </span>
                              )
                            })()}
                            {ammPct !== null && (
                              <span>
                                AMM: <strong style={{ color: ammColor }}>{ammPct.toFixed(2)}%</strong>
                              </span>
                            )}
                            {feePct !== null && (
                              <span>
                                Fee: <strong className="text-white/90">{feePct.toFixed(2)}%</strong>
                              </span>
                            )}
                            {typeof route.signedPriceImpactPct === 'number' && route.signedPriceImpactPct < 0 ? (
                              <span>
                                Oracle:{' '}
                                <strong style={{ color: STATUS_TONES.success.fg }}>
                                  +{Math.abs(route.signedPriceImpactPct).toFixed(2)}% better
                                </strong>
                              </span>
                            ) : impactPct !== null ? (
                              <span>
                                Oracle: <strong style={{ color: impactColor }}>-{impactPct.toFixed(2)}%</strong>
                              </span>
                            ) : null}
                            {typeof route.estimatedGasUsdc === 'number' && (
                              <span className="inline-flex items-center gap-1">
                                Gas:
                                <PortfolioAssetIcon symbol="USDC" size={12} className="w-3 h-3 object-contain" />
                                <strong className="text-white/90">
                                  {route.estimatedGasUsdc < 0.01 ? route.estimatedGasUsdc.toFixed(4) : route.estimatedGasUsdc.toFixed(2)} USDC
                                </strong>
                              </span>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
                {executionSizing && (
                  <div
                    className="p-3.5 rounded-xl border space-y-2"
                    style={{
                      backgroundColor: '#161926',
                      borderColor: 'rgba(152, 150, 255, 0.16)',
                    }}
                  >
                    <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-[11px] font-mono text-white/75 tabular-nums">
                      <span>
                        Batches:{' '}
                        <strong className="text-white">{executionSizing.recommendedBatchCount}×</strong>
                      </span>
                      <span>
                        Per batch:{' '}
                        <strong className="text-white">
                          {Number(executionSizing.perBatchInputAmount).toLocaleString(undefined, { maximumFractionDigits: 4 })}
                        </strong>
                      </span>
                      {executionSizing.recommendedBatchCount > 1 &&
                        typeof executionSizing.perBatchExpectedOutput === 'number' && (
                          <span>
                            Batch 1 Out:{' '}
                            <strong style={{ color: STATUS_TONES.success.fg }}>
                              {executionSizing.perBatchExpectedOutput.toLocaleString(undefined, {
                                maximumFractionDigits: executionSizing.perBatchExpectedOutput < 0.1 ? 6 : 4,
                              })}
                            </strong>
                          </span>
                        )}
                      {executionSizing.recommendedBatchCount > 1 &&
                        typeof executionSizing.singleSwapAmmPriceImpactPct === 'number' &&
                        typeof executionSizing.perBatchAmmPriceImpactPct === 'number' && (
                          <span>
                            Batch 1 AMM Impact:{' '}
                            <strong style={{ color: STATUS_TONES.success.fg }}>
                              {executionSizing.singleSwapAmmPriceImpactPct.toFixed(2)}% → {executionSizing.perBatchAmmPriceImpactPct.toFixed(2)}%
                            </strong>
                          </span>
                        )}
                      <span>
                        Max slippage:{' '}
                        <strong style={{ color: STATUS_TONES.info.accent }}>
                          {executionSizing.suggestedMaxSlippagePct}%
                        </strong>
                        {typeof executionSizing.slippageClampedFromPct === 'number' && (
                          <span className="text-white/45 ml-1">
                            (clamped from {executionSizing.slippageClampedFromPct}%)
                          </span>
                        )}
                      </span>
                      {typeof executionSizing.estimatedTotalGasUsdc === 'number' && (
                        <span className="inline-flex items-center gap-1">
                          Est. gas:
                          <PortfolioAssetIcon symbol="USDC" size={12} className="w-3 h-3 object-contain" />
                          <strong className="text-white">
                            {executionSizing.estimatedTotalGasUsdc < 0.01 ? executionSizing.estimatedTotalGasUsdc.toFixed(4) : executionSizing.estimatedTotalGasUsdc.toFixed(2)} USDC
                          </strong>
                        </span>
                      )}
                    </div>
                    {typeof executionSizing.note === 'string' && (
                      <p className="text-[11px] font-mono text-white/60 leading-relaxed">
                        {executionSizing.note}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Scanned Pools Table (Arc Pool Spread Scanner) */}
          {scannedPools.length > 0 && (
            <div className="ai-section-card">
              <SectionHeader
                title="Scanned Arc Pools"
                icon={BarChart3}
                tone="info"
              />
              <div className="p-3.5 space-y-2.5 max-h-80 overflow-y-auto">
                {scannedPools.map((pool: any) => {
                  const pairSymbols = extractTokenSymbols(pool.pair, 2)
                  return (
                    <div
                      key={pool.pair}
                      className="p-3.5 rounded-xl border space-y-2.5 transition-colors"
                      style={
                        pool.meetsThreshold
                          ? {
                            backgroundColor: STATUS_TONES.success.bg,
                            borderColor: STATUS_TONES.success.border,
                          }
                          : {
                            backgroundColor: 'rgba(255, 255, 255, 0.02)',
                            borderColor: 'rgba(255, 255, 255, 0.07)',
                          }
                      }
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <TokenPairIcons symbols={pairSymbols} size={18} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className="text-sm font-bold text-white tracking-tight"
                              style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                            >
                              {pool.pair}
                            </span>
                            {pool.meetsThreshold ? (
                              <StatusBadge tone="success" label="Target Met" size="xs" />
                            ) : (
                              <StatusBadge tone="info" label="Below Target" size="xs" showIcon={false} />
                            )}
                          </div>
                          <span className="text-[10px] font-mono text-white/50 block mt-0.5 tabular-nums">
                            Pool: {pool.poolRate} · Oracle: {pool.oracleRate} ({pool.quoteUnit})
                          </span>
                        </div>
                      </div>
                      <div className="pt-2.5 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono tabular-nums">
                        <span className="text-white/70">
                          Spread: <strong className="text-white">{pool.grossSpreadPct}%</strong>
                        </span>
                        <span
                          className="inline-flex items-center gap-1.5 font-bold"
                          style={{
                            color: pool.meetsThreshold ? STATUS_TONES.success.fg : 'var(--fp-3)',
                          }}
                        >
                          <span className="text-white/70">Net:</span>
                          <PortfolioAssetIcon symbol="USDC" size={12} className="w-3 h-3 object-contain shrink-0" />
                          <span className="text-white">
                            {pool.netProfitUsdc} USDC ({pool.netProfitPct}%)
                          </span>
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Bridge & Gateway Rail Comparison (USDC, EURC, wETH, cirBTC) */}
          {bridgeRailQuote && (
            <div className="ai-section-card">
              <SectionHeader
                title="Bridge & Gateway Rail Comparison"
                eyebrow="Cross-Chain Quote"
                icon={Compass}
                tone="info"
                rightSlot={
                  onNavigateTab && bridgeRailQuote.recommendedRail ? (
                    <button
                      type="button"
                      onClick={() => {
                        soundService.play('pop')
                        onNavigateTab(bridgeRailQuote.recommendedRail === 'gateway' ? 'unified' : 'bridge')
                      }}
                      className="ai-focus-ring inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11px] font-semibold text-white cursor-pointer transition hover:brightness-110"
                      style={{
                        background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
                        boxShadow: '0 4px 16px rgba(152, 150, 255, 0.25)',
                      }}
                    >
                      <span>
                        {bridgeRailQuote.recommendedRail === 'gateway' ? 'Open Unified Balance' : 'Open Bridge'}
                      </span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  ) : undefined
                }
              />

              <div className="p-4 space-y-3.5">
                {/* Asset & Route Visual Bar */}
                <div
                  className="flex flex-wrap items-center gap-2.5 p-2.5 rounded-xl border border-white/[0.06]"
                  style={{ backgroundColor: 'rgba(8, 10, 18, 0.65)' }}
                >
                  <InlineTokenChip symbol={bridgeRailQuote.token} />
                  <span className="text-white/30 text-xs">·</span>
                  <ChainPill chainKey="Arc_Testnet" label="Arc Testnet" />
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--secondary-colors--sky-sync)] shrink-0" />
                  <ChainPill chainKey={bridgeRailQuote.destinationChain} />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Circle Gateway Rail */}
                  <div
                    className="p-3.5 rounded-xl border space-y-2"
                    style={
                      bridgeRailQuote.recommendedRail === 'gateway'
                        ? {
                          backgroundColor: STATUS_TONES.success.bg,
                          borderColor: STATUS_TONES.success.border,
                        }
                        : !bridgeRailQuote.gateway.available
                          ? {
                            backgroundColor: STATUS_TONES.info.bg,
                            borderColor: STATUS_TONES.info.border,
                          }
                          : {
                            backgroundColor: 'rgba(255, 255, 255, 0.02)',
                            borderColor: 'rgba(255, 255, 255, 0.07)',
                          }
                    }
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-sm font-bold text-white"
                        style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                      >
                        Circle Gateway
                      </span>
                      {bridgeRailQuote.recommendedRail === 'gateway' ? (
                        <StatusBadge tone="success" label="Recommended" size="xs" />
                      ) : !bridgeRailQuote.gateway.available ? (
                        <StatusBadge tone="info" label="Not Eligible" size="xs" showIcon={false} />
                      ) : null}
                    </div>
                    {bridgeRailQuote.gateway.available ? (
                      <div className="text-[11px] font-mono text-white/75 space-y-1 tabular-nums">
                        <div className="inline-flex items-center gap-1.5">
                          <span>Total Cost:</span>
                          <PortfolioAssetIcon symbol="USDC" size={13} className="w-3.5 h-3.5 object-contain" />
                          <strong className="text-white">{bridgeRailQuote.gateway.totalCostUsdc} USDC</strong>
                        </div>
                        <div className="text-white/50">
                          Transfer fee: {bridgeRailQuote.gateway.feeBps} bps · Source gas: 0 USDC
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] font-mono text-white/55">{bridgeRailQuote.gateway.feeSource}</p>
                    )}
                  </div>

                  {/* CCTP v2 / CCTP-X Rail */}
                  <div
                    className="p-3.5 rounded-xl border space-y-2"
                    style={
                      bridgeRailQuote.recommendedRail === 'cctp' ||
                        bridgeRailQuote.recommendedRail === 'cctpx'
                        ? {
                          backgroundColor: STATUS_TONES.success.bg,
                          borderColor: STATUS_TONES.success.border,
                        }
                        : !bridgeRailQuote.cctp.available
                          ? {
                            backgroundColor: STATUS_TONES.cancelled.bg,
                            borderColor: STATUS_TONES.cancelled.border,
                          }
                          : {
                            backgroundColor: 'rgba(255, 255, 255, 0.02)',
                            borderColor: 'rgba(255, 255, 255, 0.07)',
                          }
                    }
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-sm font-bold text-white"
                        style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                      >
                        {bridgeRailQuote.cctp.mechanism === 'cctpx' ? 'Circle CCTP-X' : 'Circle CCTP v2'}
                      </span>
                      {bridgeRailQuote.recommendedRail === 'cctp' ||
                        bridgeRailQuote.recommendedRail === 'cctpx' ? (
                        <StatusBadge tone="success" label="Recommended" size="xs" />
                      ) : !bridgeRailQuote.cctp.available ? (
                        <StatusBadge tone="cancelled" label="Unavailable" size="xs" showIcon={false} />
                      ) : null}
                    </div>
                    {bridgeRailQuote.cctp.available ? (
                      <div className="text-[11px] font-mono text-white/75 space-y-1 tabular-nums">
                        <div className="inline-flex items-center gap-1.5">
                          <span>Total Cost:</span>
                          <PortfolioAssetIcon symbol="USDC" size={13} className="w-3.5 h-3.5 object-contain" />
                          <strong className="text-white">
                            {typeof bridgeRailQuote.cctp.totalCostUsdc === 'number'
                              ? `${bridgeRailQuote.cctp.totalCostUsdc} USDC`
                              : `${bridgeRailQuote.cctp.feeUsdc} USDC + gas`}
                          </strong>
                        </div>
                        <div className="text-white/50">
                          {bridgeRailQuote.cctp.recipientReceivesFullAmount
                            ? `Relayer fee: ${bridgeRailQuote.cctp.feeUsdc} USDC (0 token haircut — recipient receives 100%)`
                            : `Protocol + Forward: ${bridgeRailQuote.cctp.feeUsdc} USDC · Arc gas: ${bridgeRailQuote.cctp.sourceGasUsdc ?? '—'} USDC`}
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] font-mono text-white/55">{bridgeRailQuote.cctp.feeSource}</p>
                    )}
                  </div>
                </div>

                {bridgeRailQuote.supportedDestinations.length > 0 && !bridgeRailQuote.recommendedRail && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] font-mono text-white/60">
                    <span>Supported destinations for {bridgeRailQuote.token}:</span>
                    {bridgeRailQuote.supportedDestinations.map((dest) => (
                      <ChainPill key={dest} chainKey={dest} size={13} className="py-0.5 px-2 text-[10px]" />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Best route (arbitrage sentinel) */}
          {bestRoute && (() => {
            const bestRouteQuoteSym =
              extractTokenSymbols(
                typeof bestRoute.quoteUnit === 'string' && bestRoute.quoteUnit
                  ? bestRoute.quoteUnit
                  : typeof bestRoute.pair === 'string'
                    ? bestRoute.pair
                    : '',
                1
              )[0] || 'USDC'
            const buyRateVal =
              typeof bestRoute.buyPrice === 'number'
                ? bestRoute.buyPrice
                : typeof bestRoute.buyPriceUsdc === 'number'
                  ? bestRoute.buyPriceUsdc
                  : null
            const sellRateVal =
              typeof bestRoute.sellPrice === 'number'
                ? bestRoute.sellPrice
                : typeof bestRoute.sellPriceUsdc === 'number'
                  ? bestRoute.sellPriceUsdc
                  : null
            return (
            <div className="ai-section-card">
              <SectionHeader
                title="Best Spread Route"
                icon={Zap}
                tone="success"
                rightSlot={
                  typeof bestRoute.pair === 'string' ? (
                    <div className="inline-flex items-center gap-2">
                      <TokenPairIcons symbols={extractTokenSymbols(bestRoute.pair, 2)} size={24} />
                    </div>
                  ) : undefined
                }
              />
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.07] space-y-1">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--secondary-colors--sky-sync)] block">
                      Buy Venue
                    </span>
                    <div
                      className="text-sm font-bold text-white"
                      style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                    >
                      {typeof bestRoute.buyDex === 'string' ? bestRoute.buyDex : 'Unavailable'}
                    </div>
                    <div className="text-xs font-mono text-white/80 tabular-nums inline-flex items-center gap-1.5">
                      <PortfolioAssetIcon symbol={bestRouteQuoteSym} size={13} className="w-3.5 h-3.5 object-contain" />
                      <span>{buyRateVal !== null ? `${buyRateVal} ${bestRouteQuoteSym}` : '—'}</span>
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.07] space-y-1">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--secondary-colors--sky-sync)] block">
                      Sell Reference
                    </span>
                    <div
                      className="text-sm font-bold text-white"
                      style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                    >
                      {typeof bestRoute.sellDex === 'string' ? bestRoute.sellDex : 'Unavailable'}
                    </div>
                    <div className="text-xs font-mono text-white/80 tabular-nums inline-flex items-center gap-1.5">
                      <PortfolioAssetIcon symbol={bestRouteQuoteSym} size={13} className="w-3.5 h-3.5 object-contain" />
                      <span>{sellRateVal !== null ? `${sellRateVal} ${bestRouteQuoteSym}` : '—'}</span>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-[11px] font-mono text-white/65">
                  {typeof bestRoute.grossSpreadPct === 'number' && (
                    <span>
                      Spread: <strong className="text-white tabular-nums">{bestRoute.grossSpreadPct}%</strong>
                    </span>
                  )}
                  {typeof bestRoute.netProfitUsdc === 'number' && (
                    <span className="text-white/70 inline-flex items-center gap-1">
                      Net:
                      <PortfolioAssetIcon symbol="USDC" size={12} className="w-3 h-3 object-contain" />
                      <strong className="tabular-nums text-white">
                        {bestRoute.netProfitUsdc} USDC
                      </strong>
                    </span>
                  )}
                  {typeof bestRoute.estimatedGasCostUsdc === 'number' && (
                    <span className="inline-flex items-center gap-1">
                      Gas:
                      <PortfolioAssetIcon symbol="USDC" size={12} className="w-3 h-3 object-contain" />
                      <strong className="text-white tabular-nums">{bestRoute.estimatedGasCostUsdc} USDC</strong>
                    </span>
                  )}
                </div>
                <p className="text-[10px] font-mono text-white/45 leading-relaxed">
                  Analysis only. The sell side is an external price reference, not a second DEX venue, and no trade is executed.
                </p>
              </div>
            </div>
            )
          })()}

          {/* Recommended MEV shield action (advisory only) */}
          {shieldAction && (
            <div className="ai-section-card">
              <SectionHeader
                title="Recommended Shield Action"
                eyebrow="Advisory Only"
                icon={Shield}
                tone="info"
                compact
              />
              <div className="p-4 space-y-2">
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] font-mono text-white/70">
                  {typeof shieldAction.adjustedMaxSlippagePct === 'number' && (
                    <span>
                      Max slippage: <strong className="text-white tabular-nums">{shieldAction.adjustedMaxSlippagePct}%</strong>
                    </span>
                  )}
                  {typeof shieldAction.estimatedGasCostUsdc === 'number' && (
                    <span className="inline-flex items-center gap-1">
                      Est. gas:
                      <PortfolioAssetIcon symbol="USDC" size={12} className="w-3 h-3 object-contain" />
                      <strong className="text-white tabular-nums">{shieldAction.estimatedGasCostUsdc} USDC</strong>
                    </span>
                  )}
                  {typeof shieldAction.bundleType === 'string' && <span>{shieldAction.bundleType}</span>}
                </div>
                <p className="text-[10px] font-mono text-white/45 leading-relaxed">
                  No private relay, bundle or transaction protection is submitted by this service.
                </p>
              </div>
            </div>
          )}

          {/* Unavailable measurements and the reason they are missing */}
          {(unavailableList.length > 0 || reason) && (() => {
            const unavailToneKey = hasHighDataQualityIssue ? 'error' : 'cancelled'
            const unavailTone = STATUS_TONES[unavailToneKey]
            return (
              <div
                className="rounded-2xl border overflow-hidden"
                style={{
                  backgroundColor: unavailTone.bg,
                  borderColor: unavailTone.border,
                }}
              >
                <SectionHeader
                  title="Unavailable Measurements"
                  eyebrow="Coverage Notice"
                  icon={AlertCircle}
                  tone={unavailToneKey}
                  compact
                />
                <div className="p-4 space-y-2.5">
                  {unavailableList.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {unavailableList.map((item) => (
                        <span
                          key={item}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-mono border"
                          style={{
                            borderColor: unavailTone.pillBorder,
                            color: unavailTone.fg,
                            backgroundColor: unavailTone.pillBg,
                          }}
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  )}
                  {reason && (
                    <p
                      className="text-[11px] font-mono leading-relaxed"
                      style={{ color: unavailTone.fg }}
                    >
                      {reason}
                    </p>
                  )}
                </div>
              </div>
            )
          })()}

          {/* Capital Allocation Breakdown (Wallet vs Vault vs LP Pools vs optional Gateway) */}
          {allocationBreakdown &&
            ['walletTokensUsd', 'vaultUsd', 'lpPoolsUsd', 'gatewayUsdc'].some(
              (k) => typeof allocationBreakdown[k] === 'number' && Number.isFinite(allocationBreakdown[k])
            ) && (() => {
              const gatewayEnabledByUser = includeGatewayBalance !== false
              const showGatewayBucket =
                gatewayEnabledByUser &&
                (includeGatewayBalance === true ||
                  (typeof allocationBreakdown.gatewayUsdc === 'number' &&
                    Number.isFinite(allocationBreakdown.gatewayUsdc)) ||
                  riskRegister.some((r) => r.id === 'GATEWAY_BALANCE_UNAVAILABLE'))
              const buckets = [
                { key: 'walletTokensUsd', label: 'Wallet Tokens', unit: 'usd' as const },
                { key: 'vaultUsd', label: 'Yield Vault', unit: 'usd' as const },
                { key: 'lpPoolsUsd', label: 'AMM LP Pools', unit: 'usd' as const },
                ...(showGatewayBucket
                  ? [{ key: 'gatewayUsdc', label: 'Circle Gateway', unit: 'usdc' as const }]
                  : []),
              ]
              return (
              <div
                className={`grid gap-2.5 p-3 rounded-2xl border ${
                  showGatewayBucket ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-1 sm:grid-cols-3'
                }`}
                style={{
                  backgroundColor: '#0f111a',
                  borderColor: 'rgba(152, 150, 255, 0.14)',
                }}
              >
                {buckets.map((bucket) => {
                  const val = allocationBreakdown[bucket.key]
                  const display =
                    typeof val === 'number' && Number.isFinite(val)
                      ? bucket.unit === 'usdc'
                        ? `${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`
                        : `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                      : '—'
                  return (
                    <div
                      key={bucket.key}
                      className="px-3 py-2 rounded-xl bg-white/[0.02] border border-white/[0.05] min-w-0"
                    >
                      <span
                        className="block text-[9.5px] mb-1.5 font-mono uppercase tracking-[1.2px] truncate"
                        style={{
                          fontFamily: 'var(--fonts--space-mono)',
                          color: 'var(--fp-4)',
                        }}
                      >
                        {bucket.label}
                      </span>
                      <span
                        className="block text-sm font-bold text-white tabular-nums mt-0.5 truncate"
                        style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                      >
                        {display}
                      </span>
                    </div>
                  )
                })}
              </div>
              )
            })()}

          {/* Active Arc DeFi Positions (Vault & LP Pools) */}
          {(defiLpPositions.length > 0 || defiVaultSummary?.hasPosition) && (() => {
            const formatCompactAmount = (val: unknown): string => {
              if (typeof val === 'string' && val.trim() !== '') {
                const parsed = Number(val)
                if (Number.isFinite(parsed)) {
                  if (parsed === 0) return '0'
                  if (Math.abs(parsed) < 0.000001) return '<0.000001'
                  return parsed.toLocaleString('en-US', {
                    maximumFractionDigits: Math.abs(parsed) < 0.01 ? 6 : 4,
                  })
                }
                return val
              }
              if (typeof val !== 'number' || !Number.isFinite(val)) return '—'
              if (val === 0) return '0'
              if (Math.abs(val) < 0.000001) return '<0.000001'
              return val.toLocaleString('en-US', {
                maximumFractionDigits: Math.abs(val) < 0.01 ? 6 : 4,
              })
            }
            const formatSmallReward = (val: number): string =>
              val > 0 && val < 0.0001 ? '<0.0001' : val.toFixed(4)
            return (
            <div className="ai-section-card">
              <SectionHeader
                title="Arc DeFi Positions"
                icon={Layers}
                tone="pending"
              />
              <div className="p-3.5 space-y-2.5 max-h-72 overflow-y-auto">
                {defiVaultSummary?.hasPosition && (
                  <div
                    className="p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3"
                    style={{
                      backgroundColor: STATUS_TONES.pending.bg,
                      borderColor: STATUS_TONES.pending.border,
                    }}
                  >
                    <div className="flex items-center gap-3">
                      <TokenIconBadge symbol="USDC" size={20} />
                      <div>
                        <span
                          className="text-sm font-bold text-white block"
                          style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                        >
                          USDC Yield Vault (ERC-4626)
                        </span>
                      </div>
                    </div>
                    <div className="text-right space-y-0.5 tabular-nums">
                      <span className="inline-flex items-center justify-end gap-1.5 text-sm text-white/75">
                        <PortfolioAssetIcon symbol="USDC" size={14} className="w-3.5 h-3.5 object-contain shrink-0" />
                        <strong
                          className="text-white font-bold"
                          style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                        >
                          {typeof defiVaultSummary.currentValueUsdc === 'number'
                            ? `${defiVaultSummary.currentValueUsdc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`
                            : '—'}
                        </strong>
                      </span>
                      <span
                        className="text-[10px] font-mono text-white/50 block tabular-nums"
                        style={{ fontFamily: 'var(--fonts--space-mono)' }}
                      >
                        Shares: {formatCompactAmount(defiVaultSummary.shares)}
                      </span>
                      {typeof defiVaultSummary.pendingYieldUsdc === 'number' && defiVaultSummary.pendingYieldUsdc > 0 && (
                        <div
                          className="flex items-center justify-end gap-1 text-[11px] font-mono font-semibold"
                          style={{
                            color: STATUS_TONES.success.fg,
                            fontFamily: 'var(--fonts--space-mono)',
                          }}
                        >
                          <PortfolioAssetIcon symbol="USDC" size={12} className="w-3 h-3 object-contain shrink-0" />
                          <span>Pending Yield: +{formatSmallReward(defiVaultSummary.pendingYieldUsdc)} USDC</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
                {defiLpPositions.map((lp: any) => {
                  const lpSymbols = [lp.tokenA, lp.tokenB].filter(Boolean)
                  return (
                    <div
                      key={lp.poolId || lp.poolName}
                      className="p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.07] flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3">
                        <TokenPairIcons
                          symbols={lpSymbols.length > 0 ? lpSymbols : extractTokenSymbols(lp.poolName, 2)}
                          size={18}
                        />
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className="text-sm font-bold text-white"
                              style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                            >
                              {lp.poolName}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="text-right space-y-0.5 tabular-nums">
                        <div className="text-sm text-white/75">
                          <strong
                            className="text-white font-bold"
                            style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                          >
                            {typeof lp.valueUsd === 'number'
                              ? `$${lp.valueUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                              : '—'}
                          </strong>
                        </div>
                        <span
                          className="text-[10px] font-mono text-white/50 block tabular-nums"
                          style={{ fontFamily: 'var(--fonts--space-mono)' }}
                        >
                          {formatCompactAmount(lp.amountA)} {lp.tokenA} + {formatCompactAmount(lp.amountB)} {lp.tokenB}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
            )
          })()}

          {/* Side-by-Side: Portfolio Assets & Chain Exposure */}
          {(holdings.length > 0 || chainExposure.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
              {/* Left Column: Holdings Breakdown Table */}
              {holdings.length > 0 && (
                <div className="ai-section-card flex flex-col h-full">
                  <SectionHeader
                    title="Portfolio Assets"
                    icon={Coins}
                    tone="info"
                    compact
                  />
                  <div className="p-3 max-h-72 overflow-y-auto flex-1 flex flex-col gap-2">
                    {holdings.map((h, i) => {
                      const symbol = h.symbol || 'ASSET'
                      const formattedBalance =
                        typeof h.balance === 'number' && Number.isFinite(h.balance)
                          ? h.balance === 0
                            ? '0'
                            : Math.abs(h.balance) < 0.000001
                              ? '<0.000001'
                              : h.balance.toLocaleString('en-US', {
                                  maximumFractionDigits: Math.abs(h.balance) < 0.001 ? 6 : 4,
                                })
                          : h.balance === null || h.balance === undefined
                            ? '—'
                            : String(h.balance)
                      const formattedUsd = typeof h.valueUsd === 'number'
                        ? `≈ $${h.valueUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        : h.valueUsd !== null && h.valueUsd !== undefined
                          ? `≈ $${h.valueUsd}`
                          : null

                      return (
                        <div
                          key={i}
                          className="p-2.5 rounded-xl bg-white/[0.025] hover:bg-white/[0.05] border border-white/[0.06] hover:border-white/15 transition-all flex items-center justify-between gap-3 group"
                        >
                          {/* Left: Token Icon & Symbol */}
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl p-1 bg-white/[0.04] border border-white/[0.08] group-hover:scale-105 transition-transform overflow-hidden shadow-inner">
                              <PortfolioAssetIcon symbol={symbol} size={24} />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="text-sm font-bold text-white tracking-tight"
                                  style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                                >
                                  {symbol}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Right: Balance & USD Value */}
                          <div className="text-right shrink-0 pl-2">
                            <div
                              className="text-sm font-bold text-white tracking-tight tabular-nums"
                              style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                            >
                              {formattedBalance}{' '}
                              <span className="text-[11px] font-mono text-white/45">{symbol}</span>
                            </div>
                            {formattedUsd && (
                              <div
                                className="text-[11px] font-mono mt-0.5 tabular-nums"
                                style={{ color: 'var(--fp-4)' }}
                              >
                                {formattedUsd}
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Right Column: Chain Exposure Matrix */}
              {chainExposure.length > 0 && (
                <div className="ai-section-card flex flex-col h-full">
                  <SectionHeader
                    title="Chain Exposure"
                    icon={Compass}
                    tone="info"
                    compact
                  />
                  <div className="p-3 max-h-72 overflow-y-auto flex-1 flex flex-col gap-2">
                    {chainExposure.map((c, i) => {
                      const chainKey = String(c.chain || 'Network')
                      const displayName = getChainDisplayName(chainKey) || chainKey.replace(/_/g, ' ')
                      return (
                        <div
                          key={i}
                          className="p-2.5 rounded-xl bg-white/[0.025] hover:bg-white/[0.05] border border-white/[0.06] hover:border-white/15 transition-all flex items-center justify-between gap-2.5 group"
                        >
                          {/* Left: Chain Icon & Name */}
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="shrink-0 flex items-center justify-center w-9 h-9 rounded-xl bg-white/[0.04] border border-white/[0.08] overflow-hidden group-hover:scale-105 transition-transform shadow-inner">
                              <ChainIcon chainKeyOrIconId={chainKey} size={24} />
                            </div>
                            <div className="min-w-0">
                              <div
                                className="text-sm font-semibold text-white truncate"
                                style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                                title={displayName}
                              >
                                {displayName}
                              </div>
                            </div>
                          </div>

                          {/* Right: Value in USD */}
                          <div className="text-right shrink-0">
                            <div
                              className="text-sm font-bold text-white tabular-nums"
                              style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                            >
                              {typeof c.valueUsd === 'number'
                                ? `$${c.valueUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                : c.valueUsd !== null && c.valueUsd !== undefined
                                  ? `$${c.valueUsd}`
                                  : '—'}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Available Routes */}
          {routes.length > 0 && (
            <div className="ai-section-card">
              <SectionHeader
                title="Gateway Routes"
                eyebrow="Cross-Chain Rails"
                icon={Compass}
                tone="info"
                count={routes.length}
                compact
              />
              <div className="p-3.5 space-y-2">
                {routes.map((r, i) => (
                  <div
                    key={i}
                    className="p-3 rounded-xl bg-white/[0.025] border border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <ChainPill chainKey={String(r.sourceChain || 'Arc_Testnet')} />
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--secondary-colors--sky-sync)]" />
                      <ChainPill chainKey={String(r.targetChain || 'Base_Sepolia')} />
                    </div>
                    {r.estimatedFee && (
                      <span
                        className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold tabular-nums"
                        style={{ color: STATUS_TONES.success.fg }}
                      >
                        <PortfolioAssetIcon symbol="USDC" size={12} className="w-3 h-3 object-contain" />
                        <span>Fee: {r.estimatedFee} USDC</span>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Narrative Recommendations */}
          {recommendations.length > 0 && (
            <div className="ai-section-card">
              <SectionHeader
                title="AI Recommendations"
                eyebrow="Advisory Guidance"
                icon={Sparkles}
                tone="info"
                count={recommendations.length}
                compact
              />
              <ul className="p-4 space-y-2 text-xs text-white/85">
                {recommendations.map((rec, i) => (
                  <li key={i} className="leading-relaxed flex items-start gap-2">
                    <ArrowRight
                      className="w-3.5 h-3.5 mt-0.5 shrink-0"
                      style={{ color: STATUS_TONES.info.accent }}
                    />
                    <span>{rec}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Healthy Portfolio State: shown instead of Risk Register when all checks pass */}
          {isPortfolioAuditReport &&
            riskRegister.length === 0 &&
            riskFlags.length === 0 &&
            portfolioStatusUpper === 'PORTFOLIO_ANALYZED' && (
              <div
                className="rounded-2xl border p-4 sm:p-5 space-y-2.5"
                style={{
                  backgroundColor: STATUS_TONES.success.bg,
                  borderColor: STATUS_TONES.success.border,
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-8 h-8 rounded-xl border flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'rgba(22, 25, 38, 0.9)',
                        borderColor: STATUS_TONES.success.pillBorder,
                        color: STATUS_TONES.success.accent,
                      }}
                      aria-hidden="true"
                    >
                      <ShieldCheck className="w-4 h-4" />
                    </span>
                    <span
                      className="text-sm sm:text-base font-semibold text-white tracking-tight"
                      style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                    >
                      All Checks Passed
                    </span>
                  </div>
                  <StatusBadge tone="success" label="Healthy" size="xs" />
                </div>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: 'var(--fp-2, rgba(255, 255, 255, 0.88))' }}
                >
                  Your asset distribution is well-balanced: no single asset dominates your portfolio, your stablecoin reserve is healthy, and all on-chain balances and live prices verified cleanly.
                </p>
              </div>
            )}

          {/* Graded risk register: Progressive Disclosure Obsidian Drawer */}
          {riskRegister.length > 0 && (() => {
            const registerTone = resolveRiskSeverityTone(reportSummary?.highestSeverity)
            const toneStyle = getStatusToneStyle(registerTone)
            return (
              <div
                className="rounded-2xl border overflow-hidden transition-colors"
                style={{
                  backgroundColor: '#0f111a',
                  borderColor: 'rgba(152, 150, 255, 0.16)',
                }}
              >
                <button
                  type="button"
                  aria-expanded={riskRegisterOpen}
                  onClick={() => {
                    soundService.play('pop')
                    setRiskRegisterOpen((prev) => !prev)
                  }}
                  className="ai-focus-ring w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-[#161926]/80 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-8 h-8 rounded-xl border flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'rgba(22, 25, 38, 0.9)',
                        borderColor: 'rgba(152, 150, 255, 0.18)',
                        color: toneStyle.accent,
                      }}
                      aria-hidden="true"
                    >
                      <ShieldAlert className="w-4 h-4" />
                    </span>
                    <span
                      className="text-xs sm:text-[16px] font-semibold text-white tracking-tight truncate"
                      style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                    >
                      Risk Register
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center justify-end gap-1.5 flex-wrap">
                      {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'] as const)
                        .filter((severity) => (reportSummary?.counts?.[severity] ?? 0) > 0)
                        .map((severity) => (
                          <StatusBadge
                            key={severity}
                            tone={resolveRiskSeverityTone(severity)}
                            label={`${severity} ${reportSummary.counts[severity]}`}
                            size="xs"
                          />
                        ))}
                    </div>
                    <ChevronDown
                      className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                        riskRegisterOpen ? 'rotate-180' : ''
                      }`}
                      style={{ color: 'var(--secondary-colors--sky-sync)' }}
                      aria-hidden="true"
                    />
                  </div>
                </button>

                <div
                  className={
                    riskRegisterOpen
                      ? 'p-4 space-y-3 border-t animate-fade-in'
                      : 'hidden'
                  }
                  style={{ borderColor: 'rgba(152, 150, 255, 0.10)' }}
                >
                  {riskRegister.map((entry, index) => (
                    <RiskRegisterCard
                      key={`${String(entry?.id ?? 'risk')}-${index}`}
                      entry={entry}
                      index={index}
                      onNavigateTab={onNavigateTab}
                    />
                  ))}
                </div>
              </div>
            )
          })()}

          {/* Protocol Risk Warnings — only for services without a graded register */}
          {riskFlags.length > 0 && riskRegister.length === 0 && (
            <div
              className="p-4 rounded-2xl border flex items-start gap-3 transition-all"
              style={{
                backgroundColor: '#0f111a',
                borderColor: 'rgba(152, 150, 255, 0.18)',
              }}
            >
              <div
                className="shrink-0 w-9 h-9 rounded-xl border flex items-center justify-center"
                style={{
                  backgroundColor: '#161926',
                  borderColor: 'rgba(152, 150, 255, 0.20)',
                  color: STATUS_TONES.cancelled.accent,
                }}
              >
                <AlertCircle className="w-4 h-4 stroke-[2]" />
              </div>
              <div className="space-y-2 min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: STATUS_TONES.cancelled.dot }}
                    aria-hidden="true"
                  />
                  <span
                    className="text-sm font-semibold tracking-tight text-white"
                    style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                  >
                    Protocol Risk Flags
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {riskFlags.map((flag) => (
                    <StatusBadge
                      key={flag}
                      tone="cancelled"
                      label={flag.replace(/_/g, ' ')}
                      size="sm"
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      )}
          </>
        )

        if (isTicket) return reportBody

        return (
          <div
            className="p-5 sm:p-6 rounded-2xl border border-white/10 shadow-lg min-h-[300px] space-y-4"
            style={{ background: 'rgba(8, 10, 18, 0.75)' }}
          >
            {reportBody}
          </div>
        )
      })()}
    </div>
  )
}

/**
 * A voided paid call is not one failure: user cancellations and uncharged voids use Blockstream Gold
 * (Cancelled), wallet scope messages use Sky Sync (Info), and hard failures use Obsidian Crimson (Error).
 */
function ServiceFailureBanner({ result }: { result: x402ExecutionResult }) {
  const diagnosis = diagnoseX402Failure(result)
  const presentation = resolveFailurePresentation(diagnosis, result)
  const toneStyle = getStatusToneStyle(presentation.tone)
  const HeadingIcon =
    presentation.tone === 'cancelled'
      ? Ban
      : presentation.tone === 'info'
        ? Info
        : AlertCircle

  return (
    <div
      className="p-4 sm:p-5 rounded-2xl border text-xs flex items-start gap-3.5 animate-fade-in"
      style={{
        backgroundColor: toneStyle.bg,
        borderColor: toneStyle.border,
        borderLeftWidth: '3px',
        borderLeftColor: toneStyle.accent,
        boxShadow: `0 8px 24px -8px ${toneStyle.glow}`,
      }}
    >
      <div
        className="w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5"
        style={{
          backgroundColor: toneStyle.pillBg,
          borderColor: toneStyle.pillBorder,
          color: toneStyle.accent,
        }}
      >
        <HeadingIcon className="w-4 h-4" />
      </div>
      <div className="space-y-2 min-w-0 flex-1">
        <h4
          className="text-sm sm:text-base font-bold text-white tracking-tight"
          style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
        >
          {diagnosis?.title ?? presentation.defaultTitle}
        </h4>
        {diagnosis?.detail && (
          <p className="text-xs leading-relaxed" style={{ color: toneStyle.fg }}>
            {diagnosis.detail}
          </p>
        )}
        {diagnosis && diagnosis.reasons.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {diagnosis.reasons.map((item) => (
              <span
                key={item}
                className="px-2.5 py-0.5 rounded-lg text-[10px] font-mono border"
                style={{
                  borderColor: toneStyle.pillBorder,
                  color: toneStyle.fg,
                  backgroundColor: toneStyle.pillBg,
                }}
              >
                {item}
              </span>
            ))}
          </div>
        )}
        {diagnosis?.action && (
          <p
            className="font-mono text-[11px] leading-relaxed"
            style={{ color: 'var(--fp-3)' }}
          >
            {diagnosis.action}
          </p>
        )}
        {result.error && result.error !== diagnosis?.detail && (
          <p
            className="font-mono text-[10px] leading-relaxed break-words opacity-75"
            style={{ color: toneStyle.fg }}
          >
            {result.error}
          </p>
        )}
      </div>
    </div>
  )
}

const PLAYGROUND_MIN_SLIPPAGE_PCT = POOL_MIN_SLIPPAGE_BPS / 100
const PLAYGROUND_MAX_SLIPPAGE_PCT = POOL_MAX_SLIPPAGE_BPS / 100

/**
 * Schema-driven client-side form validator for every x402 service in the Playground.
 * Blocks invalid inputs (required, minimum, maximum, enum, pattern, plus Trade Advisor pair/slippage rules)
 * before paymentOrchestrator opens an EIP-712 / Circle UCW signature prompt.
 */
export function validatePlaygroundForm(
  service: x402Service,
  formData: Record<string, any>
): string | null {
  const isTradeAdvisor = service.id === 'arc-deep-liquidity-slippage-optimizer'
  const schemaProps = (service.requestSchema?.properties ?? {}) as Record<
    string,
    { type?: string; minimum?: number; maximum?: number; enum?: unknown[]; pattern?: string }
  >
  const schemaRequired = new Set<string>(
    Array.isArray(service.requestSchema?.required) ? service.requestSchema.required : []
  )

  if (isTradeAdvisor) {
    const fromT = String(formData.fromToken || '').toUpperCase()
    const toT = String(formData.toToken || '').toUpperCase()
    if (fromT && toT && fromT === toT) {
      return `Sell Token and Buy Token must differ — you cannot swap ${formData.fromToken} for itself.`
    }
    const amt = formData.amount === '' || formData.amount === undefined ? Number.NaN : Number(formData.amount)
    if (!Number.isFinite(amt) || amt <= 0) {
      return 'Enter a trade amount greater than 0 before running the advisor.'
    }
    const schemaAmountMin = schemaProps.amount?.minimum
    if (typeof schemaAmountMin === 'number' && Number.isFinite(schemaAmountMin) && amt < schemaAmountMin) {
      return `Minimum trade amount is ${schemaAmountMin} ${formData.fromToken || 'tokens'}.`
    }
    if (formData.slippageTolerancePct !== '' && formData.slippageTolerancePct !== undefined) {
      const slip = Number(formData.slippageTolerancePct)
      if (!Number.isFinite(slip) || slip < PLAYGROUND_MIN_SLIPPAGE_PCT || slip > PLAYGROUND_MAX_SLIPPAGE_PCT) {
        return `Max Slippage Tolerance must be between ${PLAYGROUND_MIN_SLIPPAGE_PCT}% and ${PLAYGROUND_MAX_SLIPPAGE_PCT}% (Arc DEX bounds).`
      }
    }
  }

  for (const param of service.ui?.form ?? []) {
    const propSchema = schemaProps[param.name]
    const isRequired = Boolean(param.required || schemaRequired.has(param.name))
    const raw = formData[param.name]
    const isEmpty = raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')

    if (isEmpty) {
      if (isRequired) {
        return `${param.label} is required.`
      }
      continue
    }

    if (param.type === 'number' || propSchema?.type === 'number') {
      const num = Number(raw)
      if (!Number.isFinite(num)) {
        return `${param.label} must be a valid number.`
      }
      if (typeof propSchema?.minimum === 'number' && Number.isFinite(propSchema.minimum) && num < propSchema.minimum) {
        return `${param.label} must be at least ${propSchema.minimum}.`
      }
      if (typeof propSchema?.maximum === 'number' && Number.isFinite(propSchema.maximum) && num > propSchema.maximum) {
        return `${param.label} must be at most ${propSchema.maximum}.`
      }
    }

    if (Array.isArray(propSchema?.enum) && !propSchema.enum.includes(raw)) {
      return `${param.label} must be one of the supported options.`
    }

    const isEvmAddressField =
      param.name === 'address' ||
      param.name === 'walletAddress' ||
      param.label?.toLowerCase().includes('wallet address') ||
      propSchema?.pattern === '^0x[a-fA-F0-9]{40}$'

    if (isEvmAddressField) {
      if (typeof raw !== 'string' || !/^0x[a-fA-F0-9]{40}$/.test(raw.trim())) {
        return `${param.label} is invalid — enter a valid 20-byte EVM address (0x followed by 40 hex characters).`
      }
    }

    if (typeof propSchema?.pattern === 'string' && typeof raw === 'string') {
      try {
        if (!new RegExp(propSchema.pattern).test(raw.trim())) {
          return `${param.label} has an invalid format.`
        }
      } catch {
        // Ignore malformed schema regex
      }
    }
  }

  return null
}

/**
 * Normalizes Playground form inputs right before execution so validated string fields
 * (e.g. pasted wallet addresses with leading/trailing spaces) match `api/x402.ts` schema checks
 * instead of failing with HTTP 400 after a wallet signature prompt.
 */
export function sanitizePlaygroundPayload(
  service: x402Service,
  formData: Record<string, any>
): Record<string, any> {
  const sanitizedPayload: Record<string, any> = { ...formData }
  for (const param of service.ui?.form ?? []) {
    const raw = sanitizedPayload[param.name]
    if (param.type === 'number') {
      if (raw === '' || raw === undefined || raw === null) {
        if (param.required) {
          sanitizedPayload[param.name] = Number(param.defaultValue)
        } else {
          delete sanitizedPayload[param.name]
        }
      } else {
        sanitizedPayload[param.name] = Number(raw)
      }
    } else if (param.type === 'string' && typeof raw === 'string') {
      const trimmed = raw.trim()
      if (!trimmed && !param.required) {
        delete sanitizedPayload[param.name]
      } else {
        sanitizedPayload[param.name] = trimmed
      }
    }
  }
  return sanitizedPayload
}

function buildInitialPlaygroundFormData(
  service: ServicePlaygroundModalProps['service'],
  walletAddress: string | undefined,
  initialPayload: Record<string, any> | null | undefined,
  prev: Record<string, any>,
  serviceChanged: boolean,
  walletChanged: boolean
): Record<string, any> {
  if (!service) return {}
  const next: Record<string, any> = {}
  const ZERO_ADDR = '0x0000000000000000000000000000000000000000'
  service.ui.form.forEach((param) => {
    const isAddressParam =
      param.name === 'address' ||
      param.name === 'walletAddress' ||
      param.label?.toLowerCase().includes('wallet address')

    if (isAddressParam) {
      const currentVal = serviceChanged ? undefined : prev[param.name]
      if (walletAddress) {
        if (
          walletChanged ||
          !currentVal ||
          currentVal === ZERO_ADDR ||
          currentVal === param.defaultValue
        ) {
          next[param.name] = walletAddress
          return
        }
        next[param.name] = currentVal
        return
      }
      // Disconnected: avoid showing the dead zero address as a prefilled input
      const fallback = param.defaultValue === ZERO_ADDR ? '' : param.defaultValue
      next[param.name] = currentVal !== undefined && currentVal !== ZERO_ADDR ? currentVal : fallback
      return
    }

    next[param.name] =
      !serviceChanged && prev[param.name] !== undefined ? prev[param.name] : param.defaultValue
  })

  // A shelf recommendation supplies the inputs it was derived for (the parameter a re-run
  // must change, for example). Only declared form fields are accepted, so an unknown key can
  // never reach a paid request.
  if (initialPayload) {
    for (const [key, value] of Object.entries(initialPayload)) {
      if (Object.prototype.hasOwnProperty.call(next, key)) next[key] = value
    }
  }

  return next
}

export default function ServicePlaygroundModal({
  isOpen,
  onClose,
  service,
  initialPayload,
  isExecuting,
  executionResult,
  onExecute,
  walletAddress,
  authSource,
  ucwSignerAvailable,
  ucwHandlers,
  onNavigateTab,
}: ServicePlaygroundModalProps) {
  // Step state for Linear Command flow: 'configure' | 'executing' | 'result'
  const [userWantsConfigure, setUserWantsConfigure] = useState<boolean>(false)
  const [outputViewMode, setOutputViewMode] = useState<'visual' | 'raw'>('visual')
  const [formData, setFormData] = useState<Record<string, any>>(() =>
    buildInitialPlaygroundFormData(service, walletAddress, initialPayload, {}, true, false)
  )
  const [touchedFields, setTouchedFields] = useState<Record<string, boolean>>({})
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  // Session key authority for autonomous agent spending limits (scoped to 'marketplace')
  const [sessionConfig, setSessionConfig] = useState<SessionKeyConfig>(() =>
    getSessionKeyConfig(walletAddress, 'marketplace')
  )

  // Standard body scroll lock
  useBodyScrollLock(isOpen)
  useEffect(() => {
    const syncSessionConfig = (e?: any) => {
      if (e?.detail && e.detail.scope && e.detail.scope !== 'marketplace') return
      setSessionConfig(getSessionKeyConfig(walletAddress, 'marketplace'))
    }
    syncSessionConfig()
    window.addEventListener(MARKETPLACE_SESSION_UPDATED_EVENT, syncSessionConfig)
    window.addEventListener(SESSION_KEY_UPDATED_EVENT, syncSessionConfig)
    return () => {
      window.removeEventListener(MARKETPLACE_SESSION_UPDATED_EVENT, syncSessionConfig)
      window.removeEventListener(SESSION_KEY_UPDATED_EVENT, syncSessionConfig)
    }
  }, [walletAddress])

  const sessionIsActive = sessionConfig.isActive && Date.now() <= sessionConfig.expiresAt
  const remainingSessionUsdc = Math.max(0, sessionConfig.maxSpendUsdc - (sessionConfig.spentUsdc || 0))

  // Detect wallet-cancelled x402 settlement so we stay in the compact Settlement screen
  // instead of opening an empty Report screen.
  const isWalletCanceledSettlement = Boolean(
    !isExecuting &&
    executionResult &&
    !executionResult.success &&
    !userWantsConfigure &&
    (isUserCanceledMessage(executionResult.error) ||
      isUserCanceledMessage(diagnoseX402Failure(executionResult)?.detail))
  )

  // Derive current step
  const currentStep = isExecuting
    ? 'executing'
    : isWalletCanceledSettlement
      ? 'canceled'
      : executionResult && !userWantsConfigure
        ? 'result'
        : 'configure'

  const supportedNetworks = useMemo(() => {
    const list = [...DEFAULT_GATEWAY_NETWORKS]
    if (service?.accepts) {
      for (const acc of service.accepts) {
        const net = acc.network
        if (!net) continue
        const cleanNet = net.toLowerCase().replace(/[\s_-]+/g, '')
        const alreadyExists = list.some((item) => {
          const cleanId = item.id.toLowerCase().replace(/[\s_-]+/g, '')
          const cleanName = item.name.toLowerCase().replace(/[\s_-]+/g, '')
          const cleanFull = item.fullName.toLowerCase().replace(/[\s_-]+/g, '')
          return (
            cleanNet === cleanId ||
            cleanNet === cleanName ||
            cleanNet === cleanFull ||
            (cleanNet.includes('arc') && (cleanId.includes('arc') || cleanName.includes('arc'))) ||
            (cleanNet.includes('5042002') && cleanId.includes('arc')) ||
            (cleanNet.includes('base') && (cleanId.includes('base') || cleanName.includes('base'))) ||
            (cleanNet.includes('84532') && cleanId.includes('base')) ||
            (cleanNet.includes('eth') && (cleanId.includes('eth') || cleanName.includes('eth'))) ||
            (cleanNet.includes('11155111') && cleanId.includes('eth')) ||
            (cleanNet.includes('arbitrum') && (cleanId.includes('arbitrum') || cleanName.includes('arbitrum'))) ||
            (cleanNet.includes('polygon') && (cleanId.includes('polygon') || cleanName.includes('polygon'))) ||
            (cleanNet.includes('solana') && (cleanId.includes('solana') || cleanName.includes('solana')))
          )
        })
        if (!alreadyExists) {
          const iconId = getChainIconId(net)
          const fullName = getChainDisplayName(net) || net
          list.push({
            id: net,
            name: fullName.split(' ')[0] || net,
            fullName,
            iconId,
            isArc: iconId === 'arc' || cleanNet.includes('arc'),
            isNative: false,
            role: 'Accepted Network',
          })
        }
      }
    }
    return list
  }, [service?.accepts])

  // Clear inputs on wallet disconnect
  useClearOnWalletDisconnect(() => {
    setFormData({})
    setTouchedFields({})
  })

  // Keyboard accessibility: ESC key handling
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose()
      }
    }
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown)
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, onClose])

  // Initialize form data cleanly whenever the service, active wallet, or recommendation payload changes.
  // Never leaks field values across different services and never leaves the zero-address placeholder when a wallet is connected.
  const lastServiceIdRef = useRef<string | null>(service?.id ?? null)
  const lastWalletRef = useRef<string | undefined>(walletAddress)
  useEffect(() => {
    if (service) {
      const serviceChanged = lastServiceIdRef.current !== service.id
      const walletChanged = lastWalletRef.current !== walletAddress
      lastServiceIdRef.current = service.id
      lastWalletRef.current = walletAddress

      setFormData((prev) =>
        buildInitialPlaygroundFormData(
          service,
          walletAddress,
          initialPayload,
          prev,
          serviceChanged,
          walletChanged
        )
      )
      if (serviceChanged) setTouchedFields({})
      setUserWantsConfigure(false)
    }
  }, [service, walletAddress, initialPayload])

  // Live telemetry
  const [liveTelemetry, setLiveTelemetry] = useState<ServiceTelemetryData | null>(null)

  useEffect(() => {
    if (!service) {
      setLiveTelemetry(null)
      return
    }

    setLiveTelemetry(
      serviceTelemetryService.getOrCreateServiceTelemetry(service.id)
    )

    const unsubscribe = serviceTelemetryService.subscribe((map) => {
      if (service && map[service.id]) {
        setLiveTelemetry(map[service.id])
      }
    })

    return () => unsubscribe()
  }, [service])

  const telemetry: ServiceTelemetryData | null =
    liveTelemetry ??
    (service
      ? serviceTelemetryService.getOrCreateServiceTelemetry(service.id)
      : null)

  // Readiness signals
  const { currentChainId, switchToArc, isSwitching } = useChainSwitch()
  const gateway = useGatewayBalance(isOpen && service ? walletAddress || '' : '')
  const isTradeAdvisorService = service?.id === 'arc-deep-liquidity-slippage-optimizer'
  const { balances: arcSwapBalances } = useArcSwapTokenBalances(
    walletAddress,
    Boolean(isOpen && isTradeAdvisorService && walletAddress)
  )
  const {
    config: x402Config,
    loading: x402ConfigLoading,
    error: x402ConfigError,
  } = useX402Config(isOpen)

  const [faucetState, setFaucetState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [faucetMessage, setFaucetMessage] = useState<string | null>(null)

  const arcGatewayBalance = useMemo(() => {
    const row = gateway.balances.find((balance) => balance.chainKey === 'Arc_Testnet')
    if (row?.balance !== undefined) {
      const parsed = Number.parseFloat(row.balance)
      return Number.isFinite(parsed) ? parsed : null
    }
    return gateway.hasData ? 0 : null
  }, [gateway.balances, gateway.hasData])

  const readiness = useMemo(
    () =>
      evaluateX402Readiness({
        walletAddress,
        authSource,
        ucwSignerAvailable,
        chainId: currentChainId,
        gatewayBalanceUsdc: arcGatewayBalance,
        gatewayBalanceLoading: gateway.loading || gateway.isFetching,
        priceUsdc: service?.pricing.priceUsdc ?? 0,
        serviceId: service?.id,
        config: x402Config,
        configLoading: x402ConfigLoading,
        configError: Boolean(x402ConfigError),
      }),
    [
      walletAddress,
      authSource,
      ucwSignerAvailable,
      currentChainId,
      arcGatewayBalance,
      gateway.loading,
      gateway.isFetching,
      service?.pricing.priceUsdc,
      service?.id,
      x402Config,
      x402ConfigLoading,
      x402ConfigError,
    ]
  )

  const handleSwitchNetwork = async () => {
    soundService.play('pop')
    await switchToArc()
  }

  const handleRequestFaucet = async () => {
    if (!walletAddress) return
    soundService.play('pop')
    setFaucetState('sending')
    setFaucetMessage(null)
    try {
      const response = await fetch('/api/faucet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: walletAddress, blockchain: 'ARC-TESTNET', usdc: true, native: true }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.success === false) {
        throw new Error(body?.error || `Faucet request failed (HTTP ${response.status}).`)
      }
      setFaucetState('sent')
      setFaucetMessage('Faucet sent! Next, deposit USDC into Circle Gateway.')
      void gateway.refresh()
    } catch (err: any) {
      setFaucetState('error')
      setFaucetMessage(err?.message || 'Faucet request failed.')
    }
  }

  const handleOpenGatewayDeposit = () => {
    soundService.play('pop')
    onClose()
    onNavigateTab?.('unified')
  }

  if (!isOpen || !service || !telemetry) return null

  const handleInputChange = (name: string, value: any) => {
    setTouchedFields((prev) => (prev[name] ? prev : { ...prev, [name]: true }))
    setFormData((prev) => {
      if (isTradeAdvisorService) {
        if (name === 'fromToken' && typeof value === 'string' && value === prev.toToken) {
          const fallbackTo =
            typeof prev.fromToken === 'string' && prev.fromToken !== value
              ? prev.fromToken
              : value === 'USDC'
                ? 'WETH'
                : 'USDC'
          return { ...prev, fromToken: value, toToken: fallbackTo }
        }
        if (name === 'toToken' && typeof value === 'string' && value === prev.fromToken) {
          const fallbackFrom =
            typeof prev.toToken === 'string' && prev.toToken !== value
              ? prev.toToken
              : value === 'USDC'
                ? 'WETH'
                : 'USDC'
          return { ...prev, fromToken: fallbackFrom, toToken: value }
        }
      }
      return { ...prev, [name]: value }
    })
  }

  const selectedSellToken = isTradeAdvisorService
    ? String(formData.fromToken || 'USDC')
    : undefined
  const selectedSellBalance = isTradeAdvisorService
    ? resolveArcSwapTokenBalance(arcSwapBalances, selectedSellToken)
    : null
  const parsedTradeAmount = isTradeAdvisorService ? Number(formData.amount) : Number.NaN
  const exceedsArcWalletBalance =
    isTradeAdvisorService &&
    selectedSellBalance !== null &&
    Number.isFinite(parsedTradeAmount) &&
    parsedTradeAmount > 0 &&
    parsedTradeAmount > selectedSellBalance + 1e-9

  const formValidationError: string | null = validatePlaygroundForm(service, formData)

  const handleRun = async () => {
    if (formValidationError) return
    soundService.play('pop')
    setUserWantsConfigure(false)
    setOutputViewMode('visual')
    const sanitizedPayload = sanitizePlaygroundPayload(service, formData)
    try {
      await onExecute(service, sanitizedPayload)
    } catch {
      // Execution errors handled in parent
    }
  }

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text)
    soundService.play('pop')
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 2000)
  }

  // Active displayed JSON in console
  const displayedJson = executionResult?.data || null

  const renderSelectOptionIcon = (paramName: string, optValue: string): React.ReactNode => {
    if (paramName.toLowerCase().includes('chain') || isKnownChain(optValue)) {
      return (
        <span className="w-5 h-5 rounded-full overflow-hidden inline-flex items-center justify-center shrink-0">
          <ChainIcon chainKeyOrIconId={optValue} size={20} />
        </span>
      )
    }
    const symbols = extractTokenSymbols(optValue, 2)
    if (symbols.length >= 2) {
      return <TokenPairIcons symbols={symbols} size={18} />
    }
    if (symbols.length === 1) {
      return <TokenIconBadge symbol={symbols[0]} size={20} />
    }
    return undefined
  }

  const serviceSymbols = getServiceTokenSymbols(service)

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 md:p-6 overflow-y-auto">
      {/* Dark Luxury Ambient Backdrop (Modal can only be closed via top-right 'X' button) */}
      <div className="fixed inset-0 bg-[#060810]/85 backdrop-blur-[28px] transition-all duration-300 animate-fade-in" />

      {/* Main Container: Linear Command Box */}
      <div
        className={`relative w-full rounded-[28px] overflow-hidden transition-all duration-300 my-auto flex flex-col max-h-[92vh] z-10 ${currentStep === 'result' ? 'max-w-4xl' : 'max-w-2xl'
          }`}
        style={{
          background: 'linear-gradient(145deg, rgba(16, 20, 36, 0.98) 0%, rgba(10, 13, 24, 0.99) 100%)',
          backdropFilter: 'blur(28px)',
          WebkitBackdropFilter: 'blur(28px)',
          border: '1px solid rgba(255, 255, 255, 0.08)',
          boxShadow: '0 32px 80px -16px rgba(0, 0, 0, 0.95), 0 0 0 1px rgba(255, 255, 255, 0.04), 0 0 40px rgba(152, 150, 255, 0.12)',
        }}
      >
        {/* Top Gradient Hairline */}
        <div
          className="h-[2px] w-full"
          style={{
            background: 'linear-gradient(90deg, transparent 0%, var(--purple-1) 35%, var(--secondary-colors--sky-sync) 70%, transparent 100%)',
          }}
        />

        {/* ── PERSISTENT COMMAND HEADER & LINEAR STEPPER ── */}
        <div
          className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4"
          style={{ background: 'rgba(15, 18, 32, 0.72)' }}
        >
          {/* Service Identity & Asset Icons */}
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="hidden sm:flex items-center shrink-0">
              <TokenPairIcons symbols={serviceSymbols} size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="arc-eyebrow text-[10px] text-[var(--secondary-colors--sky-sync)] font-semibold">
                  ARCIS AI // {getCategoryLabel(service.category)}
                </span>
              </div>
              <h2
                className="text-lg sm:text-xl font-bold text-white tracking-tight truncate mt-0.5"
                style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
              >
                {service.name}
              </h2>
            </div>
          </div>

          {/* Right Controls: Price Per Call & Close */}
          <div className="flex items-center gap-2.5 flex-shrink-0">
            {/* Price Per Call Capsule */}
            <div
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-white/10 bg-white/[0.04] select-none shadow-sm"
            >
              <img src={UsdcIcon} alt="USDC" className="w-4 h-4 rounded-full flex-shrink-0" />
              <div className="flex items-baseline gap-1 font-mono">
                <span
                  className="text-xs sm:text-sm font-bold text-white tabular-nums"
                  style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                >
                  {service.pricing.priceUsdc}
                </span>
                <span className="text-[10px] text-[var(--secondary-colors--sky-sync)] font-semibold">
                  USDC
                </span>
                <span className="text-[10px] text-white/40 font-normal">/ call</span>
              </div>
            </div>

            <button
              onClick={() => {
                soundService.play('pop')
                onClose()
              }}
              aria-label="Close service playground"
              className="ai-focus-ring p-2 rounded-xl text-white/50 hover:text-white border border-white/10 hover:border-white/25 transition cursor-pointer flex items-center gap-1 group shadow-sm text-xs font-mono"
            >
              <X className="w-4 h-4 text-white/65 group-hover:text-white transition" />
            </button>
          </div>
        </div>

        {/* ── STEP 1: CONFIGURE PAYLOAD (FOCUSED & UNCLUTTERED) ── */}
        {currentStep === 'configure' && (
          <div className="flex-1 overflow-y-auto p-6 sm:p-8 space-y-6 animate-fade-in w-full">
            <div className="space-y-1.5 text-left">
              <span className="arc-eyebrow text-[10px] block">Step 01 · Parameters</span>
              <h3
                className="text-xl sm:text-2xl font-bold text-white tracking-tight"
                style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
              >
                Configure Analysis Parameters
              </h3>
              <p className="text-xs sm:text-sm font-sans leading-relaxed" style={{ color: 'var(--fp-3)' }}>
                {service.description}
              </p>
            </div>

            {/* Inputs Card */}
            <div
              className="p-5 sm:p-6 rounded-2xl border border-white/[0.08] space-y-4 shadow-sm"
              style={{ background: 'rgba(13, 16, 28, 0.65)' }}
            >
              {/* Form Parameter Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {service.ui.form.map((param) => {
                  const hasTokenPairFields =
                    service.ui.form.some((p) => p.name === 'fromToken') &&
                    service.ui.form.some((p) => p.name === 'toToken')
                  const isSideBySideTokenField =
                    hasTokenPairFields && (param.name === 'fromToken' || param.name === 'toToken')
                  const isAddressParam =
                    param.name === 'address' ||
                    param.name === 'walletAddress' ||
                    param.label?.toLowerCase().includes('wallet address')
                  const effectiveDefault = isAddressParam && walletAddress ? walletAddress : param.defaultValue
                  const currentValue = formData[param.name] ?? effectiveDefault
                  const numberTokenSymbol =
                    param.type === 'number'
                      ? /usdc/i.test(param.name) || /usdc/i.test(param.label || '')
                        ? 'USDC'
                        : param.name === 'amount' && typeof formData.fromToken === 'string'
                          ? formData.fromToken
                          : param.name === 'amountUsdc' && typeof formData.token === 'string'
                            ? formData.token
                            : null
                      : null

                  const fieldId = `playground-field-${param.name}`
                  const isFormSyncedForService = lastServiceIdRef.current === service.id
                  const rawFieldVal = formData[param.name]
                  const hasEnteredValue =
                    rawFieldVal !== undefined && rawFieldVal !== null && String(rawFieldVal).trim() !== ''
                  const isFieldInvalid = Boolean(
                    isFormSyncedForService &&
                      formValidationError &&
                      param.label &&
                      formValidationError.toLowerCase().includes(param.label.toLowerCase()) &&
                      (hasEnteredValue || touchedFields[param.name])
                  )

                  return (
                    <div
                      key={param.name}
                      className={`space-y-1.5 ${isSideBySideTokenField ? 'sm:col-span-1' : 'sm:col-span-2'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label
                          id={`${fieldId}-label`}
                          htmlFor={param.type === 'select' || param.type === 'boolean' ? undefined : fieldId}
                          className="text-xs font-semibold text-white/95 block"
                          style={{ fontFamily: 'var(--font-app)' }}
                        >
                          {param.label}
                        </label>
                        {isAddressParam && walletAddress && formData[param.name] !== walletAddress && (
                          <button
                            type="button"
                            onClick={() => handleInputChange(param.name, walletAddress)}
                            className="ai-focus-ring text-[10px] text-indigo-300 bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 px-2 py-0.5 rounded-full flex items-center gap-1 cursor-pointer transition select-none"
                          >
                            <span>Use Connected Wallet</span>
                          </button>
                        )}
                        {isTradeAdvisorService && param.name === 'amount' && selectedSellBalance !== null && selectedSellToken && (
                          <div className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums">
                            <span style={{ color: 'var(--fp-4)' }}>
                              Balance:{' '}
                              <strong className="text-white/85">
                                {selectedSellBalance.toLocaleString('en-US', {
                                  maximumFractionDigits: selectedSellBalance < 1 ? 6 : 4,
                                })}{' '}
                                {selectedSellToken}
                              </strong>
                            </span>
                            {selectedSellBalance > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  soundService.play('pop')
                                  const floored = Math.floor(selectedSellBalance * 1e6) / 1e6
                                  handleInputChange('amount', floored)
                                }}
                                className="px-1.5 py-0.5 rounded-md border text-[9px] font-bold uppercase tracking-wider cursor-pointer transition hover:brightness-125"
                                style={{
                                  backgroundColor: STATUS_TONES.pending.pillBg,
                                  borderColor: STATUS_TONES.pending.pillBorder,
                                  color: STATUS_TONES.pending.fg,
                                }}
                              >
                                Max
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {param.type === 'select' ? (
                        <MarketplaceSelect
                          id={fieldId}
                          ariaLabelledBy={`${fieldId}-label`}
                          value={String(currentValue)}
                          onChange={(val) => handleInputChange(param.name, val)}
                          options={(param.options || []).map((opt) => ({
                            value: String(opt.value),
                            label: opt.label,
                            leadingNode: renderSelectOptionIcon(param.name, String(opt.value)),
                          }))}
                        />
                      ) : param.type === 'boolean' ? (
                        <MarketplaceSelect
                          id={fieldId}
                          ariaLabelledBy={`${fieldId}-label`}
                          value={currentValue === true ? 'true' : currentValue === false ? 'false' : String(param.defaultValue)}
                          onChange={(val) => handleInputChange(param.name, val === 'true')}
                          options={[
                            { value: 'true', label: 'Enabled' },
                            { value: 'false', label: 'Disabled' },
                          ]}
                        />
                      ) : param.type === 'number' ? (() => {
                        const schemaProp = (service.requestSchema?.properties as Record<string, any> | undefined)?.[param.name]
                        const minVal = typeof schemaProp?.minimum === 'number' ? schemaProp.minimum : undefined
                        const maxVal = typeof schemaProp?.maximum === 'number' ? schemaProp.maximum : undefined
                        const stepVal = param.name === 'slippageTolerancePct' ? 0.1 : 'any'
                        return (
                          <div className="relative flex items-center">
                            {numberTokenSymbol && (
                              <span className="absolute left-3 inline-flex items-center pointer-events-none">
                                <PortfolioAssetIcon
                                  symbol={numberTokenSymbol}
                                  size={22}
                                  className="w-[22px] h-[22px] object-contain"
                                />
                              </span>
                            )}
                            <input
                              id={fieldId}
                              type="number"
                              min={minVal}
                              max={maxVal}
                              step={stepVal}
                              value={currentValue}
                              aria-invalid={isFieldInvalid}
                              onChange={(e) => {
                                const raw = e.target.value
                                handleInputChange(param.name, raw === '' ? '' : Number(raw))
                              }}
                              className={`w-full ${numberTokenSymbol ? 'pl-11' : 'pl-3.5'} pr-3.5 py-2.5 rounded-xl border text-sm text-white focus:outline-none transition tabular-nums ${
                                isFieldInvalid
                                  ? 'border-[#ef4444] focus:border-[#ef4444] focus:ring-1 focus:ring-[#ef4444]/30'
                                  : 'border-white/10 focus:border-[var(--purple-1)] focus:ring-1 focus:ring-[var(--purple-1)]/30'
                              }`}
                              style={{
                                background: 'rgba(9, 11, 20, 0.85)',
                                fontFamily: 'var(--fonts--space-grotesk)',
                              }}
                            />
                          </div>
                        )
                      })() : (
                        <input
                          id={fieldId}
                          type="text"
                          value={currentValue}
                          aria-invalid={isFieldInvalid}
                          onChange={(e) => handleInputChange(param.name, e.target.value)}
                          placeholder={isAddressParam && walletAddress ? walletAddress : undefined}
                          className={`w-full px-3.5 py-2.5 rounded-xl border text-xs text-white focus:outline-none transition font-mono ${
                            isFieldInvalid
                              ? 'border-[#ef4444] focus:border-[#ef4444] focus:ring-1 focus:ring-[#ef4444]/30'
                              : 'border-white/10 focus:border-[var(--purple-1)] focus:ring-1 focus:ring-[var(--purple-1)]/30'
                          }`}
                          style={{
                            background: 'rgba(9, 11, 20, 0.85)',
                            fontFamily: 'var(--fonts--space-mono)',
                          }}
                        />
                      )}

                      <p className="text-[11px] leading-normal" style={{ color: 'var(--fp-4)' }}>
                        {param.description}
                      </p>

                      {isTradeAdvisorService && param.name === 'amount' && exceedsArcWalletBalance && selectedSellBalance !== null && selectedSellToken && (
                        <div
                          className="px-3 py-2 rounded-xl border text-[11px] flex items-center gap-2"
                          style={{
                            backgroundColor: STATUS_TONES.info.bg,
                            borderColor: STATUS_TONES.info.border,
                            color: STATUS_TONES.info.fg,
                          }}
                        >
                          <Info className="w-3.5 h-3.5 shrink-0" style={{ color: STATUS_TONES.info.accent }} />
                          <span>
                            Order exceeds your Arc wallet balance ({selectedSellBalance.toLocaleString('en-US', { maximumFractionDigits: 4 })} {selectedSellToken}). You can still run this trade simulation, or fund before executing.
                          </span>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Progressive Readiness / Warning Alert (DESIGN.md Cancelled/Warning or Error tone) */}
            {!readiness.ready && (() => {
              const blockedCheck = readiness.checks.find((c) => c.status === 'blocked')
              const isHardBlock = blockedCheck?.id === 'settlement'
              const alertTone = isHardBlock ? STATUS_TONES.error : STATUS_TONES.cancelled
              return (
                <div
                  className="p-3.5 rounded-xl border text-xs flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 animate-fade-in"
                  style={{
                    backgroundColor: alertTone.bg,
                    borderColor: alertTone.border,
                    color: alertTone.fg,
                  }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <AlertCircle
                      className="w-4 h-4 flex-shrink-0"
                      style={{ color: alertTone.accent }}
                    />
                    <span className="leading-relaxed">
                      {blockedCheck?.detail || 'Settlement gate action required.'}
                    </span>
                  </div>

                  {readiness.checks.some((c) => c.id === 'network' && c.status === 'blocked') && (
                    <button
                      onClick={() => void handleSwitchNetwork()}
                      disabled={isSwitching}
                      className="ai-focus-ring px-3 py-1.5 rounded-full border text-[11px] font-bold text-white cursor-pointer transition hover:brightness-110 flex-shrink-0"
                      style={{
                        backgroundColor: alertTone.pillBg,
                        borderColor: alertTone.pillBorder,
                      }}
                    >
                      {isSwitching ? 'Switching…' : 'Switch Network'}
                    </button>
                  )}

                  {readiness.checks.some((c) => c.id === 'gateway-balance' && c.status === 'blocked') && (
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        onClick={() => void handleRequestFaucet()}
                        disabled={faucetState === 'sending'}
                        className="ai-focus-ring px-3 py-1.5 rounded-full border border-white/20 text-[11px] font-semibold text-white hover:bg-white/10 cursor-pointer transition"
                      >
                        {faucetState === 'sending' ? 'Requesting…' : 'Faucet'}
                      </button>
                      <button
                        onClick={handleOpenGatewayDeposit}
                        className="ai-focus-ring px-3 py-1.5 rounded-full border text-[11px] font-bold text-white hover:brightness-110 cursor-pointer transition"
                        style={{
                          backgroundColor: STATUS_TONES.pending.pillBg,
                          borderColor: STATUS_TONES.pending.pillBorder,
                        }}
                      >
                        Deposit Gateway
                      </button>
                    </div>
                  )}
                </div>
              )
            })()}

            {faucetMessage && (
              <p
                className="text-[11px] text-center font-mono"
                style={{
                  color:
                    faucetState === 'error'
                      ? STATUS_TONES.error.fg
                      : STATUS_TONES.success.fg,
                }}
              >
                {faucetMessage}
              </p>
            )}

            {/* Client-Side Input Validation Banner (prevents wasted x402 signatures) */}
            {lastServiceIdRef.current === service.id &&
              formValidationError &&
              (Object.keys(touchedFields).length > 0 ||
                service.ui.form.some((p) => {
                  if (p.type === 'boolean') return false
                  const v = formData[p.name]
                  return v !== undefined && v !== null && String(v).trim() !== ''
                })) && (
              <div
                className="p-3.5 rounded-xl border text-xs flex items-center gap-2.5 animate-fade-in"
                style={{
                  backgroundColor: STATUS_TONES.cancelled.bg,
                  borderColor: STATUS_TONES.cancelled.border,
                  color: STATUS_TONES.cancelled.fg,
                }}
              >
                <AlertCircle
                  className="w-4 h-4 flex-shrink-0"
                  style={{ color: STATUS_TONES.cancelled.accent }}
                />
                <span className="leading-relaxed">{formValidationError}</span>
              </div>
            )}

            {/* Execution CTA Action */}
            <div className="space-y-3">
              <button
                onClick={handleRun}
                disabled={isExecuting || !readiness.ready || Boolean(formValidationError)}
                className={`ai-focus-ring w-full py-3 px-6 rounded-full font-semibold text-sm sm:text-base tracking-wide transition-all duration-200 flex items-center justify-center gap-2.5 select-none ${readiness.ready && !isExecuting && !formValidationError
                    ? 'text-white hover:scale-[1.01] hover:brightness-110 active:scale-[0.98] cursor-pointer'
                    : 'bg-white/[0.04] text-white/40 border border-white/[0.08] cursor-not-allowed opacity-80'
                  }`}
                style={{
                  fontFamily: 'var(--font-app)',
                  ...(readiness.ready && !isExecuting && !formValidationError
                    ? {
                      background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
                      boxShadow: '0 6px 24px rgba(152, 150, 255, 0.3)',
                    }
                    : {}),
                }}
              >
                <span>
                  {!readiness.ready
                    ? 'SETTLEMENT GATE BLOCKED'
                    : formValidationError
                      ? 'FIX PARAMETERS TO CONTINUE'
                      : `EXECUTE`}
                </span>
                <ArrowRight className={`w-4 h-4 ml-0.5 ${readiness.ready && !isExecuting && !formValidationError ? 'text-white' : 'text-white/40'}`} />
              </button>
            </div>
          </div>
        )}

        {/* ── STEP 2: EXECUTING STATE (VIOLET COMET CHRONOMETER) ── */}
        {currentStep === 'executing' && (
          <div className="flex-1 flex flex-col items-center justify-center p-6 sm:p-8 space-y-6 text-center animate-fade-in my-auto w-full">
            {/* Violet-Heavy Comet Trail Spinner */}
            <div className="relative w-36 h-36 flex items-center justify-center">
              {/* Deep ambient violet bloom */}
              <div
                className="absolute inset-0 rounded-full animate-pulse"
                style={{
                  background:
                    'radial-gradient(circle, rgba(152, 150, 255, 0.28) 0%, rgba(124, 58, 237, 0.14) 45%, transparent 72%)',
                }}
              />

              {/* Subtle base track */}
              <div
                className="absolute inset-1 rounded-full"
                style={{ border: '5px solid rgba(152, 150, 255, 0.08)' }}
              />

              {/* Soft blurred comet-tail glow layer */}
              <div
                className="absolute inset-1 rounded-full animate-spin blur-[7px] opacity-75"
                style={{
                  animationDuration: '1.65s',
                  willChange: 'transform',
                  background:
                    'conic-gradient(from 0deg, transparent 0deg, transparent 60deg, rgba(124, 58, 237, 0.25) 160deg, rgba(124, 58, 237, 0.85) 275deg, #9896ff 345deg, #e5e5ff 360deg)',
                  maskImage: 'radial-gradient(farthest-side, transparent calc(100% - 8px), #000 calc(100% - 7px))',
                  WebkitMaskImage: 'radial-gradient(farthest-side, transparent calc(100% - 8px), #000 calc(100% - 7px))',
                }}
              />

              {/* Primary razor-sharp violet comet arc with long fading trail */}
              <div
                className="absolute inset-1 rounded-full animate-spin"
                style={{
                  animationDuration: '1.65s',
                  willChange: 'transform',
                  background:
                    'conic-gradient(from 0deg, transparent 0deg, transparent 55deg, rgba(124, 58, 237, 0.18) 140deg, #7c3aed 260deg, #9896ff 342deg, #ffffff 360deg)',
                  maskImage: 'radial-gradient(farthest-side, transparent calc(100% - 6px), #000 calc(100% - 5px))',
                  WebkitMaskImage: 'radial-gradient(farthest-side, transparent calc(100% - 6px), #000 calc(100% - 5px))',
                }}
              />

              {/* Center Aave Luxury Violet Emblem */}
              <div
                className="relative w-14 h-14 rounded-2xl flex items-center justify-center border border-white/20"
                style={{
                  background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
                  boxShadow: '0 0 28px rgba(152, 150, 255, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.3)',
                }}
              >
                <Zap className="w-7 h-7 text-white animate-pulse" />
              </div>
            </div>

            <div className="space-y-2 max-w-sm">
              <h4
                className="text-xl font-bold text-white tracking-tight"
                style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
              >
                Settling via Circle Gateway x402
              </h4>
              <p className="text-xs font-mono leading-relaxed" style={{ color: 'var(--fp-3)' }}>
                Authenticating EIP-712 intent and retrieving real-time intelligence from Arc Testnet...
              </p>
            </div>
          </div>
        )}

        {/* ── STEP 2B: WALLET-CANCELLED SETTLEMENT (NO EMPTY REPORT SCREEN) ── */}
        {currentStep === 'canceled' && (
          <div className="flex-1 flex flex-col items-center justify-center p-6 sm:p-10 space-y-4 text-center animate-fade-in my-auto w-full">
            {/* Cancelled Settlement Emblem (Obsidian Crimson) */}
            <div className="relative w-28 h-28 flex items-center justify-center">
              <div
                className="absolute inset-0 rounded-full"
                style={{
                  background:
                    'radial-gradient(circle, rgba(239, 68, 68, 0.34) 0%, rgba(220, 38, 38, 0.14) 46%, transparent 75%)',
                }}
              />
              <div
                className="absolute inset-2 rounded-full border"
                style={{
                  borderColor: 'var(--status-error-border, rgba(248, 113, 113, 0.38))',
                  boxShadow: '0 0 36px rgba(239, 68, 68, 0.22), inset 0 0 18px rgba(239, 68, 68, 0.12)',
                }}
              />
                <Ban
                  className="w-14 h-14"
                  style={{
                    color: 'var(--status-error-accent, #f87171)',
                    filter: 'drop-shadow(0 0 15px rgba(239, 68, 68, 0.55))',
                  }}
                />
            </div>

            <div className="space-y-2.5 max-w-md flex flex-col items-center">
              <h4
                className="text-xl font-bold text-white tracking-tight"
                style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
              >
                Transaction Cancelled in Wallet
              </h4>
              <p className="text-xs font-mono leading-relaxed" style={{ color: 'var(--fp-3)' }}>
                Signature request was declined in your wallet. No USDC was charged via Circle Gateway x402.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  soundService.play('pop')
                  setUserWantsConfigure(true)
                }}
                className="ai-focus-ring ub-action-btn group inline-flex items-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-mono font-semibold text-white/85 hover:text-white cursor-pointer"
                style={{ fontFamily: 'var(--fonts--space-mono)' }}
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[var(--secondary-colors--sky-sync)] group-hover:-translate-x-0.5 transition-transform" />
                <span>Back to Configure</span>
              </button>

              <button
                type="button"
                onClick={() => void handleRun()}
                disabled={!readiness.ready || Boolean(formValidationError)}
                className="ai-focus-ring inline-flex items-center gap-1.5 rounded-full px-6 py-2 text-xs font-semibold text-white transition-all duration-200 hover:scale-[1.01] hover:brightness-110 active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                style={{
                  fontFamily: 'var(--font-app)',
                  background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
                  boxShadow: '0 6px 22px rgba(152, 150, 255, 0.28)',
                }}
              >
                <span>Try Again</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* ── STEP 3: INTELLIGENCE REPORT (CLEAN, FULL-WIDTH, EXECUTIVE) ── */}
        {currentStep === 'result' && (() => {
          const ticketObj =
            displayedJson && typeof displayedJson === 'object'
              ? (displayedJson as Record<string, unknown>)
              : null
          const isTradeTicketResult = Boolean(
            ticketObj &&
            ticketObj.status === 'ROUTE_OPTIMIZED' &&
            typeof ticketObj.inputAmount === 'string' &&
            typeof ticketObj.expectedOutput === 'string'
          )
          const isSpreadTicketResult = Boolean(
            ticketObj &&
            (ticketObj.status === 'OPPORTUNITY_DETECTED' || ticketObj.status === 'SPREAD_BELOW_THRESHOLD') &&
            Array.isArray(ticketObj.scannedPools) &&
            ticketObj.scannedPools.length > 0 &&
            ticketObj.bestRoute &&
            typeof ticketObj.bestRoute === 'object'
          )
          const isTicketResult = isTradeTicketResult || isSpreadTicketResult
          const embedActionInTicket = Boolean(
            isTicketResult &&
            outputViewMode === 'visual' &&
            executionResult?.success &&
            (executionResult.actionablePayload || isSpreadTicketResult)
          )

          return (
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 animate-fade-in">
            {/* Content Display: VisualDataDashboard with unified single-row top command bar */}
            {displayedJson && (
            <div className="space-y-3">
              <VisualDataDashboard
                data={displayedJson}
                serviceId={service.id}
                outputViewMode={outputViewMode}
                onBackToConfigure={() => {
                  soundService.play('pop')
                  setUserWantsConfigure(true)
                }}
                onToggleViewMode={() => {
                  soundService.play('pop')
                  setOutputViewMode((prev) => (prev === 'visual' ? 'raw' : 'visual'))
                }}
                onCopy={() => {
                  if (displayedJson) {
                    copyToClipboard(JSON.stringify(displayedJson, null, 2), 'response')
                  }
                }}
                isCopied={copiedKey === 'response'}
                onNavigateTab={(tab, options) => {
                  onClose()
                  if (onNavigateTab) onNavigateTab(tab, options)
                }}
                actionablePayload={embedActionInTicket ? executionResult?.actionablePayload : undefined}
                walletAddress={walletAddress}
                walletConnected={Boolean(walletAddress)}
                ucwHandlers={ucwHandlers}
                generatedAt={executionResult?.authProof?.timestamp}
                includeGatewayBalance={
                  service.id === 'arc-portfolio-risk-exposure'
                    ? Boolean(formData.includeGatewayBalance)
                    : undefined
                }
              />
            </div>
            )}

            {/* Actionable Signal Card (external card for non-ticket services or raw JSON view) */}
            {!embedActionInTicket && executionResult?.success && executionResult.actionablePayload && (
              <div className="animate-fade-in pt-1">
                <ServiceActionCard
                  payload={executionResult.actionablePayload}
                  walletAddress={walletAddress}
                  walletConnected={Boolean(walletAddress)}
                  ucwHandlers={ucwHandlers}
                  onNavigateTab={(tab, options) => {
                    onClose()
                    if (onNavigateTab) onNavigateTab(tab, options)
                  }}
                />
              </div>
            )}

            {/* Error Banner — names the cause and whether anything was charged */}
            {executionResult && !executionResult.success && executionResult.error && (
              <ServiceFailureBanner result={executionResult} />
            )}
          </div>
          )
        })()}
      </div>
    </div>,
    document.body
  )
}

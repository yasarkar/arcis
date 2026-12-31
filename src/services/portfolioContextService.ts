// src/services/portfolioContextService.ts
// Live Portfolio Context & DeFi Strategist Engine for Arcis and Ask Arcis Copilot
// Gathers real-time multi-chain balances, Vault positions, Gateway liquidity, and Session limits

import { erc20Abi, formatUnits, type Hex } from 'viem'
import { ARC_TOKENS } from '../config/arcChain.js'
import { getActiveArcKey, getNetworksForMode, type NetworkMode } from '../config/networks/networkRegistry.js'
import { POOL_CONTRACTS, YIELD_VAULT_ABI } from '../config/poolsConfig.js'
import { getArcPublicClient, getResilientPublicClient, resilientGetBalance, resilientReadContract } from './rpc/index.js'
import { getGatewayBalances } from './gatewayService.js'
import { getSessionKeyConfig } from './sessionKeyService.js'
import { getLiveTokenPrices, type TokenPriceMap } from './tokenPriceService.js'
import { redisCache } from './redisCacheService.js'

import { getStoredMscaAddress } from './modularWalletService.js'

export interface GatewayChainBreakdown {
  domain: number
  chainName: string
  balanceUsdc: number
}

export interface PortfolioSnapshot {
  walletAddress: string
  networkMode?: NetworkMode
  liquidUsdc: number
  liquidEurc: number
  liquidWeth: number
  liquidCirBtc: number
  vaultStakedUsdc: number
  gatewayTotalUsdc: number
  gatewayBreakdown: GatewayChainBreakdown[]
  totalNetWorthUsd: number
  idleCapitalUsdc: number
  healthScore: number // 0 - 100
  sessionBudgetLeftUsdc: number
  hasActiveSession: boolean
  recommendedVaultDeposit: number
  mainnetEarnTotalUsd?: number
  mainnetEarnPositionCount?: number
  mainnetBorrowTotalUsd?: number
  mainnetBorrowLoanCount?: number
  mainnetLowestHealthFactor?: number | null
  /** Fields that could not be read; their 0 is a placeholder (see src/utils/portfolioPrompt.ts). */
  unreadable?: string[]
  timestamp: number
}

const CACHE_TTL_MS = 15_000 // 15 seconds fresh cache
const memorySnapshotCache = new Map<string, { snapshot: PortfolioSnapshot; timestamp: number }>()

export function invalidatePortfolioCache(): void {
  memorySnapshotCache.clear()
}

if (typeof window !== 'undefined') {
  window.addEventListener('arcis_session_key_updated', invalidatePortfolioCache)
  window.addEventListener('arcis_portfolio_updated', invalidatePortfolioCache)
}

/**
 * Fetches and computes a complete live portfolio snapshot for the connected wallet
 */
export async function getLivePortfolioSnapshot(
  walletAddress?: string,
  networkMode: NetworkMode = 'testnet'
): Promise<PortfolioSnapshot> {
  const now = Date.now()
  const isMainnet = networkMode === 'mainnet'
  const activeAddr = (walletAddress || (!isMainnet ? getStoredMscaAddress() : '') || '').trim()

  if (!activeAddr || !activeAddr.startsWith('0x')) {
    return createEmptyPortfolioSnapshot('0xDemo...Wallet', networkMode)
  }

  // 1. In-Memory Cache Check (<1ms), isolated per networkMode + wallet
  const cacheKey = `${networkMode}:${activeAddr.toLowerCase()}`
  const cached = memorySnapshotCache.get(cacheKey)
  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.snapshot
  }

  // 2. Fetch Live Prices and Session Config concurrently (Session Key is Testnet-only)
  const [tokenPrices, sessionConfig] = await Promise.all([
    getLiveTokenPrices(),
    Promise.resolve(isMainnet ? null : getSessionKeyConfig(activeAddr)),
  ])

  // 3. Query Arc Balances for the active networkMode (& Testnet Yield Vault when on Testnet)
  let liquidUsdc = 0
  let liquidEurc = 0
  let liquidWeth = 0
  let liquidCirBtc = 0
  let vaultStakedUsdc = 0
  const unreadable = new Set<string>()

  const target = activeAddr as Hex
  const arcKey = getActiveArcKey(networkMode)
  const client = isMainnet ? getResilientPublicClient(arcKey) : getArcPublicClient()
  const modeTokens = getNetworksForMode(networkMode)?.[arcKey]?.tokens || {}
  const usdcAddr = (isMainnet ? modeTokens.USDC : POOL_CONTRACTS.USDC) as Hex | undefined
  const eurcAddr = (isMainnet ? modeTokens.EURC : POOL_CONTRACTS.EURC) as Hex | undefined
  const wethAddr = (isMainnet ? modeTokens.WETH : ARC_TOKENS.WETH) as Hex | undefined
  const cirBtcAddr = (isMainnet ? modeTokens.cirBTC : POOL_CONTRACTS.cirBTC) as Hex | undefined
  const readErc20 = (addr: Hex | undefined, onFail: () => void) =>
    addr
      ? resilientReadContract(client, {
          address: addr,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [target],
        }).catch(() => {
          onFail()
          return BigInt(0)
        })
      : Promise.resolve(BigInt(0))
  const failed = (field: string) => () => void unreadable.add(field)
  // Native and ERC-20 USDC are the same balance on Arc, so it is unknown only when both reads fail.
  let usdcReadFailures = 0
  const usdcReadFailed = () => {
    usdcReadFailures += 1
    if (usdcReadFailures === 2 || !usdcAddr) unreadable.add('liquidUsdc')
  }

  try {
    const [nativeBal, erc20UsdcBal, eurcBal, wethBal, cirBtcBal, vaultShares] = await Promise.all([
      resilientGetBalance(client, { address: target }).catch(() => {
        usdcReadFailed()
        return BigInt(0)
      }),
      readErc20(usdcAddr, usdcReadFailed),
      readErc20(eurcAddr, failed('liquidEurc')),
      readErc20(wethAddr, failed('liquidWeth')),
      readErc20(cirBtcAddr, failed('liquidCirBtc')),
      isMainnet ? Promise.resolve(BigInt(0)) : readErc20(POOL_CONTRACTS.YIELD_VAULT, failed('vaultStakedUsdc')),
    ])

    // Format native USDC (fixed 18 decimals on Arc L1)
    const nativeFormatted = parseFloat(formatUnits(nativeBal, 18))
    const erc20Formatted = parseFloat(formatUnits(erc20UsdcBal, 6))
    liquidUsdc = Number(Math.max(nativeFormatted, erc20Formatted).toFixed(2))
    liquidEurc = Number(parseFloat(formatUnits(eurcBal, 6)).toFixed(2))
    liquidWeth = Number(parseFloat(formatUnits(wethBal, 18)).toFixed(4))
    liquidCirBtc = Number(parseFloat(formatUnits(cirBtcBal, 8)).toFixed(6))

    // The vault position is valued by the contract itself (ERC-4626 previewRedeem) rather than a
    // hard-coded share ratio. A failed read yields 0 instead of a fabricated estimate.
    const vaultAssets =
      !isMainnet && vaultShares > BigInt(0)
        ? await resilientReadContract(client, {
            address: POOL_CONTRACTS.YIELD_VAULT,
            abi: YIELD_VAULT_ABI,
            functionName: 'previewRedeem',
            args: [vaultShares],
          }).catch(() => {
            unreadable.add('vaultStakedUsdc')
            return BigInt(0)
          })
        : BigInt(0)
    vaultStakedUsdc = Number(parseFloat(formatUnits(vaultAssets, 6)).toFixed(2))
  } catch (err) {
    console.warn(`[portfolioContextService] Error reading ${arcKey} balances:`, err)
    for (const field of ['liquidUsdc', 'liquidEurc', 'liquidWeth', 'liquidCirBtc']) unreadable.add(field)
    if (!isMainnet) unreadable.add('vaultStakedUsdc')
  }

  // 4. Query Circle Gateway Cross-Chain Balances for the active networkMode
  let gatewayTotalUsdc = 0
  const gatewayBreakdown: GatewayChainBreakdown[] = []

  try {
    const gwRes = await getGatewayBalances(activeAddr, networkMode)
    if (gwRes && gwRes.balances) {
      gwRes.balances.forEach((item) => {
        const bal = parseFloat(item.balance) || 0
        if (bal > 0) {
          gatewayTotalUsdc += bal
          gatewayBreakdown.push({
            domain: item.domain,
            chainName: `Domain ${item.domain}`,
            balanceUsdc: Number(bal.toFixed(2)),
          })
        }
      })
      gatewayTotalUsdc = Number(gatewayTotalUsdc.toFixed(2))
    } else {
      unreadable.add('gatewayTotalUsdc')
    }
  } catch (err) {
    console.warn('[portfolioContextService] Error reading Gateway balances:', err)
    unreadable.add('gatewayTotalUsdc')
  }

  // 5. Total Net Worth & Yield Analytics — every held asset is priced into the total, so the
  // reported net worth stays consistent with the balances listed above it.
  const eurcUsdPrice = tokenPrices.EURC || 1.08
  const wethUsdPrice = tokenPrices.WETH || 0
  const cirBtcUsdPrice = tokenPrices.CIRBTC || tokenPrices.WBTC || 0
  const eurcValUsd = liquidEurc * eurcUsdPrice
  const wethValUsd = liquidWeth * wethUsdPrice
  const cirBtcValUsd = liquidCirBtc * cirBtcUsdPrice
  const totalNetWorthUsd = Number(
    (liquidUsdc + eurcValUsd + wethValUsd + cirBtcValUsd + vaultStakedUsdc + gatewayTotalUsdc).toFixed(2)
  )
  const idleCapitalUsdc = liquidUsdc

  // 6. Portfolio Health Score Calculation (0 - 100)
  let healthScore = 75
  if (totalNetWorthUsd > 0) {
    const productiveRatio = (vaultStakedUsdc) / totalNetWorthUsd
    if (productiveRatio >= 0.5) healthScore = 98
    else if (productiveRatio >= 0.25) healthScore = 90
    else if (productiveRatio > 0) healthScore = 80
    else healthScore = 65 // All idle
  }

  // 7. Recommended Allocation (Testnet Yield Vault only; Mainnet uses Pools -> Earn/Borrow)
  const recommendedVaultDeposit = !isMainnet && idleCapitalUsdc > 50
    ? Math.floor((idleCapitalUsdc - 50) * 0.7)
    : 0

  const sessionBudgetLeftUsdc = sessionConfig?.isActive
    ? Math.max(0, sessionConfig.maxSpendUsdc - sessionConfig.spentUsdc - (sessionConfig.reservedUsdc || 0))
    : 0

  const snapshot: PortfolioSnapshot = {
    walletAddress: activeAddr,
    networkMode,
    liquidUsdc,
    liquidEurc,
    liquidWeth,
    liquidCirBtc,
    vaultStakedUsdc,
    gatewayTotalUsdc,
    gatewayBreakdown,
    totalNetWorthUsd,
    idleCapitalUsdc,
    healthScore,
    sessionBudgetLeftUsdc,
    hasActiveSession: Boolean(sessionConfig?.isActive),
    recommendedVaultDeposit,
    ...(unreadable.size > 0 ? { unreadable: [...unreadable] } : {}),
    timestamp: now,
  }

  memorySnapshotCache.set(cacheKey, { snapshot, timestamp: now })
  return snapshot
}

function createEmptyPortfolioSnapshot(addr: string, networkMode: NetworkMode = 'testnet'): PortfolioSnapshot {
  return {
    walletAddress: addr,
    networkMode,
    liquidUsdc: 0,
    liquidEurc: 0,
    liquidWeth: 0,
    liquidCirBtc: 0,
    vaultStakedUsdc: 0,
    gatewayTotalUsdc: 0,
    gatewayBreakdown: [],
    totalNetWorthUsd: 0,
    idleCapitalUsdc: 0,
    healthScore: 60,
    sessionBudgetLeftUsdc: 100,
    hasActiveSession: false,
    recommendedVaultDeposit: 0,
    timestamp: Date.now(),
  }
}

/**
 * The portfolio → LLM prompt contract has exactly one owner: src/utils/portfolioPrompt.ts.
 * Re-exported here so existing importers keep using this service as their entry point while both
 * the browser and api/copilot.ts serialize through the same implementation.
 */
export {
  formatPortfolioForPrompt,
  EMPTY_PORTFOLIO_PROMPT,
  type PortfolioPromptInput,
} from '../utils/portfolioPrompt.js'

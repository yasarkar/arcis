import { AppKit, getErrorCode, type ChainDefinition } from '@circle-fin/app-kit'
import {
  createWalletClient,
  custom,
  encodeFunctionData,
  formatUnits,
  parseUnits,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem'
import { arcTestnet, IS_TESTNET } from '../config/arcChain.js'
import { ARC_GAS_LIMITS, getDynamicArcGasOptions } from '../config/feeTiers.js'
import { getNetwork } from '../config/networks/networkRegistry.js'
import {
  ARCIS_SWAP_ROUTER_ABI,
  CIRBTC_WETH_CONSTANT_PRODUCT_LP_FEE_BPS,
  CONSTANT_PRODUCT_LP_FEE_BPS,
  ERC20_ABI,
  EURC_CIRBTC_CONSTANT_PRODUCT_LP_FEE_BPS,
  EURC_WETH_CONSTANT_PRODUCT_LP_FEE_BPS,
  POOL_CONTRACTS,
  POOL_DEFAULT_SLIPPAGE_BPS,
  STABLE_SWAP_ABI,
  STABLE_SWAP_AMP,
  STABLE_SWAP_ANN_MULTIPLIER,
  STABLE_SWAP_LP_FEE_BPS,
  WETH_CONSTANT_PRODUCT_LP_FEE_BPS,
} from '../config/poolsConfig.js'
import type { SwapExecuteParams, SwapExecutionStatus, SwapQuoteResult } from '../types/swap.js'
import { formatCopilotError, isUserCanceled } from '../utils/errorUtils.js'
import { recordClientSwapVolumeForPair } from '../utils/poolVolumeUtils.js'
import { ensureHealthyWalletRpc, ensureNetwork } from './chainSwitchService.js'
import { getActiveSmartAccount, restoreSmartAccount, sendModularUserOperation } from './modularWalletService.js'
import { buildPoolSwapCall, buildRouterSwapCall, buildRouterSwapUcwCall } from './pools/poolDeadline.js'
import { getArcPublicClient, getResilientPublicClient, resilientGetBalance, resilientReadContract, resilientWaitForReceipt } from './rpc/index.js'
import { assertSwapFunding, SWAP_GAS_UNAVAILABLE, type SwapFunding } from './swap/swapFunding.js'
import { setSpendingCeiling } from './spendingCeilingService.js'

import { exactApprovalAmount } from '../utils/approvalUtils.js'
import { exactSwapOutputUnits, swapFractionToBps, swapMinimumUnits, validateSwapSlippageBps } from '../utils/swapSlippage.js'

const kit = new AppKit()

/** Legacy fractions normalize once; explicit invalid inputs never get a wider fallback. */
function resolveSwapSlippageBps(params: SwapExecuteParams): number {
  const legacy = params.slippageTolerance === undefined ? undefined : swapFractionToBps(params.slippageTolerance)
  const bps = params.slippageBps === undefined ? legacy ?? POOL_DEFAULT_SLIPPAGE_BPS : validateSwapSlippageBps(params.slippageBps)
  if (legacy !== undefined && legacy !== bps) throw new Error('Conflicting slippage values; no swap was signed.')
  return bps
}

/**
 * True only for the kit's refusal of a token name, which comes before any signature. Every other
 * error may follow a broadcast, and a second `kit.swap` would then spend the input twice.
 */
function isTokenAliasError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return !isUserCanceled(err) && !/0x[0-9a-f]{64}/i.test(message) &&
    /(unsupported|unknown|invalid|unrecognized) token|token\b.{0,80}\b(not supported|not found|unsupported|not recognized)/i.test(message)
}

function executionMinimum(params: SwapExecuteParams, output: bigint, decimals: number): bigint {
  const minimum = exactSwapOutputUnits(params.minimumOutput, decimals)
  if (minimum <= 0n || output < minimum) throw new Error('Quote moved below the approved minimum; prepare and confirm a new quote.')
  return minimum
}

/**
 * Records the exact amount a route just authorized, for the wallet's approval history.
 * Approvals are transaction-sized (audit #6/#11), so this is a record of what was spent —
 * never a reusable ceiling to display as if it were still available.
 */
function recordApprovedAmount(
  walletAddress: string,
  tokenSymbol: string,
  approvedUnits: bigint,
  decimals: number,
  txHash?: string
): void {
  try {
    setSpendingCeiling(walletAddress, tokenSymbol, Number(formatUnits(approvedUnits, decimals)), txHash)
  } catch (recordErr) {
    console.warn('[swapService] Could not record the approved amount:', recordErr)
  }
}

// ─────────────────────────────────────────────────────────────
// ARC NATIVE DEX ROUTING & CURVE ENGINE
// ─────────────────────────────────────────────────────────────

interface ArcRoute {
  poolAddress: Address
  isStable: boolean
  isTokenAIn: boolean
  tokenInAddr: Address
  tokenOutAddr: Address
  decIn: number
  decOut: number
  feeBps: bigint
}

function getCurveD(x: bigint, y: bigint, A: bigint = STABLE_SWAP_AMP): bigint {
  const s = x + y
  if (s === 0n) return 0n
  let d = s
  const Ann = A * STABLE_SWAP_ANN_MULTIPLIER
  for (let i = 0; i < 255; i++) {
    let dP = d
    dP = (dP * d) / (x * 2n)
    dP = (dP * d) / (y * 2n)
    const dPrev = d
    const num = (Ann * s + dP * 2n) * d
    const den = (Ann - 1n) * d + dP * 3n
    d = num / den
    if (d > dPrev ? d - dPrev <= 1n : dPrev - d <= 1n) return d
  }
  return d
}

function getCurveY(x: bigint, d: bigint, A: bigint = STABLE_SWAP_AMP): bigint {
  const Ann = A * STABLE_SWAP_ANN_MULTIPLIER
  let c = d
  c = (c * d) / (x * 2n)
  c = (c * d) / (Ann * 2n)
  const b = x + d / Ann
  let y = d
  for (let i = 0; i < 255; i++) {
    const yPrev = y
    y = (y * y + c) / (2n * y + b - d)
    if (y > yPrev ? y - yPrev <= 1n : yPrev - y <= 1n) return y
  }
  return y
}

export function resolveArcNativeRoute(tokenIn: string, tokenOut: string): ArcRoute | null {
  const tIn = tokenIn.toUpperCase()
  const tOut = tokenOut.toUpperCase()

  if ((tIn === 'USDC' && tOut === 'EURC') || (tIn === 'EURC' && tOut === 'USDC')) {
    const isUsdcIn = tIn === 'USDC'
    return {
      poolAddress: POOL_CONTRACTS.STABLE_SWAP_POOL as Address,
      isStable: true,
      isTokenAIn: isUsdcIn,
      tokenInAddr: (isUsdcIn ? POOL_CONTRACTS.USDC : POOL_CONTRACTS.EURC) as Address,
      tokenOutAddr: (isUsdcIn ? POOL_CONTRACTS.EURC : POOL_CONTRACTS.USDC) as Address,
      decIn: 6,
      decOut: 6,
      feeBps: STABLE_SWAP_LP_FEE_BPS, // 0.12%
    }
  }

  const isCirBtcIn = tIn === 'CIRBTC' || tIn === 'BTC'
  const isCirBtcOut = tOut === 'CIRBTC' || tOut === 'BTC'
  if (
    (tIn === 'USDC' && isCirBtcOut) ||
    (isCirBtcIn && tOut === 'USDC')
  ) {
    const isUsdcIn = tIn === 'USDC'
    return {
      poolAddress: POOL_CONTRACTS.CONSTANT_PRODUCT_POOL as Address,
      isStable: false,
      isTokenAIn: isUsdcIn,
      tokenInAddr: (isUsdcIn ? POOL_CONTRACTS.USDC : POOL_CONTRACTS.cirBTC) as Address,
      tokenOutAddr: (isUsdcIn ? POOL_CONTRACTS.cirBTC : POOL_CONTRACTS.USDC) as Address,
      decIn: isUsdcIn ? 6 : 8,
      decOut: isUsdcIn ? 8 : 6,
      feeBps: CONSTANT_PRODUCT_LP_FEE_BPS, // 0.25%
    }
  }

  const isWethIn = tIn === 'WETH' || tIn === 'ETH'
  const isWethOut = tOut === 'WETH' || tOut === 'ETH'
  if (
    (tIn === 'USDC' && isWethOut) ||
    (isWethIn && tOut === 'USDC')
  ) {
    const wethPoolAddress = POOL_CONTRACTS.WETH_POOL
    if (!wethPoolAddress || wethPoolAddress === '0x0000000000000000000000000000000000000000') {
      return null
    }
    const isUsdcIn = tIn === 'USDC'
    return {
      poolAddress: wethPoolAddress as Address,
      isStable: false,
      isTokenAIn: isUsdcIn,
      tokenInAddr: (isUsdcIn ? POOL_CONTRACTS.USDC : POOL_CONTRACTS.WETH) as Address,
      tokenOutAddr: (isUsdcIn ? POOL_CONTRACTS.WETH : POOL_CONTRACTS.USDC) as Address,
      decIn: isUsdcIn ? 6 : 18,
      decOut: isUsdcIn ? 18 : 6,
      feeBps: WETH_CONSTANT_PRODUCT_LP_FEE_BPS, // 0.30%
    }
  }

  if (
    (tIn === 'EURC' && isWethOut) ||
    (isWethIn && tOut === 'EURC')
  ) {
    const eurcWethPoolAddress = POOL_CONTRACTS.EURC_WETH_POOL
    if (!eurcWethPoolAddress || eurcWethPoolAddress === '0x0000000000000000000000000000000000000000') {
      return null
    }
    const isEurcIn = tIn === 'EURC'
    return {
      poolAddress: eurcWethPoolAddress as Address,
      isStable: false,
      isTokenAIn: isEurcIn,
      tokenInAddr: (isEurcIn ? POOL_CONTRACTS.EURC : POOL_CONTRACTS.WETH) as Address,
      tokenOutAddr: (isEurcIn ? POOL_CONTRACTS.WETH : POOL_CONTRACTS.EURC) as Address,
      decIn: isEurcIn ? 6 : 18,
      decOut: isEurcIn ? 18 : 6,
      feeBps: EURC_WETH_CONSTANT_PRODUCT_LP_FEE_BPS, // 0.30%
    }
  }

  if (
    (tIn === 'EURC' && isCirBtcOut) ||
    (isCirBtcIn && tOut === 'EURC')
  ) {
    const eurcCirBtcPoolAddress = POOL_CONTRACTS.EURC_CIRBTC_POOL
    if (!eurcCirBtcPoolAddress || eurcCirBtcPoolAddress === '0x0000000000000000000000000000000000000000') {
      return null
    }
    const isEurcIn = tIn === 'EURC'
    return {
      poolAddress: eurcCirBtcPoolAddress as Address,
      isStable: false,
      isTokenAIn: isEurcIn,
      tokenInAddr: (isEurcIn ? POOL_CONTRACTS.EURC : POOL_CONTRACTS.cirBTC) as Address,
      tokenOutAddr: (isEurcIn ? POOL_CONTRACTS.cirBTC : POOL_CONTRACTS.EURC) as Address,
      decIn: isEurcIn ? 6 : 8,
      decOut: isEurcIn ? 8 : 6,
      feeBps: EURC_CIRBTC_CONSTANT_PRODUCT_LP_FEE_BPS, // 0.25%
    }
  }

  if (
    (isCirBtcIn && isWethOut) ||
    (isWethIn && isCirBtcOut)
  ) {
    const cirBtcWethPoolAddress = POOL_CONTRACTS.CIRBTC_WETH_POOL
    if (!cirBtcWethPoolAddress || cirBtcWethPoolAddress === '0x0000000000000000000000000000000000000000') {
      return null
    }
    return {
      poolAddress: cirBtcWethPoolAddress as Address,
      isStable: false,
      isTokenAIn: isCirBtcIn,
      tokenInAddr: (isCirBtcIn ? POOL_CONTRACTS.cirBTC : POOL_CONTRACTS.WETH) as Address,
      tokenOutAddr: (isCirBtcIn ? POOL_CONTRACTS.WETH : POOL_CONTRACTS.cirBTC) as Address,
      decIn: isCirBtcIn ? 8 : 18,
      decOut: isCirBtcIn ? 18 : 8,
      feeBps: CIRBTC_WETH_CONSTANT_PRODUCT_LP_FEE_BPS, // 0.30%
    }
  }

  return null
}

/**
 * Resolves a token symbol to its on-chain address for AppKit's address-based retry (audit #10).
 * The old stub returned the symbol itself, which made `tokenInAddr !== params.tokenIn` always
 * false and the address retry dead code. Unknown tokens (and NATIVE) keep the symbol.
 */
function resolveTokenAddr(chain: string, symbol: string): string {
  const key = String(symbol || '').trim()
  if (!key || key.toUpperCase() === 'NATIVE') return symbol

  const network = getNetwork(chain)
  const tokens = (network?.tokens || {}) as Record<string, string | undefined>
  const exact = tokens[key]
  if (exact) return exact

  const match = Object.keys(tokens).find((k) => k.toUpperCase() === key.toUpperCase())
  return match ? tokens[match]! : symbol
}

/**
 * Mainnet chains must never be swapped from this build (audit #10): the old `!IS_TESTNET`
 * guard only protected a mainnet-configured build from *everything*, while a testnet build
 * happily routed a mainnet chain through AppKit with real funds.
 */
function isMainnetSwapChain(chain?: string): boolean {
  if (!chain) return false
  const network = getNetwork(chain)
  if (network) return network.testnet === false
  const sdkChain = kit.getSupportedChains('swap').find((c) => c.chain === chain)
  return Boolean(sdkChain && sdkChain.isTestnet === false)
}

/**
 * Resolves the effective `to` parameter for a swap.
 */
async function buildSwapTo(
  params: Pick<SwapExecuteParams, 'fromChain' | 'toChain' | 'recipientAddress' | 'sourceAdapter'>,
  from: any
): Promise<any> {
  const isCrossChain = params.toChain && params.fromChain !== params.toChain

  if (!isCrossChain && !params.recipientAddress) {
    return undefined
  }

  let recipientAddress = params.recipientAddress
  if (!recipientAddress) {
    recipientAddress = from.address || params.sourceAdapter?.address || (typeof params.sourceAdapter?.getAddress === 'function' ? await params.sourceAdapter.getAddress() : undefined)
  }

  if (!recipientAddress) {
    return undefined
  }

  if (isCrossChain) {
    return {
      chain: params.toChain as any,
      recipientAddress
    }
  }

  return {
    recipientAddress
  }
}

/**
 * Dynamic Chain Loading — defaults to the active app environment (IS_TESTNET)
 * so testnet builds never expose swap chains in the UI.
 */
export function getSupportedSwapChains(isTestnet: boolean = IS_TESTNET): ChainDefinition[] {
  const chains = kit.getSupportedChains('swap')
  return chains.filter((c) => c.isTestnet === isTestnet)
}

/**
 * Returns true if the given chain key is supported for swaps in the active environment.
 */
export function isSwapChainSupported(chainKey?: string, isTestnet: boolean = IS_TESTNET): boolean {
  if (!chainKey) return false
  return getSupportedSwapChains(isTestnet).some((c) => c.chain === chainKey)
}

/**
 * Resolves a requested chain key (e.g. from portfolio deep-links) to a supported swap chain,
 * falling back to Arc_Testnet in testnet mode so unsupported or mainnet chains are never selected.
 */
export function resolveSupportedSwapChain(chainKey?: string, isTestnet: boolean = IS_TESTNET): string {
  const supported = getSupportedSwapChains(isTestnet)
  if (chainKey && supported.some((c) => c.chain === chainKey)) {
    return chainKey
  }
  const defaultChain = isTestnet ? 'Arc_Testnet' : 'Arc'
  return supported.find((c) => c.chain === defaultChain)?.chain || supported[0]?.chain || defaultChain
}

/**
 * Estimates the output, slippage stop-limit, and fees for a swap transaction.
 */
export async function getSwapEstimate(params: SwapExecuteParams): Promise<SwapQuoteResult> {
  const slippageBps = resolveSwapSlippageBps(params)
  // Audit #10: a testnet build must refuse mainnet chains explicitly (IS_TESTNET only protects
  // a mainnet-configured build, it does not stop someone quoting a mainnet pool here).
  if (isMainnetSwapChain(params.fromChain) || isMainnetSwapChain(params.toChain)) {
    throw new Error('Mainnet swaps are disabled in the Testnet swap service. Open Swap in Mainnet mode.')
  }

  // Check if this is an internal Arc Testnet swap
  const isArcNative = params.fromChain === 'Arc_Testnet' && (!params.toChain || params.toChain === 'Arc_Testnet')
  const arcRoute = isArcNative ? resolveArcNativeRoute(params.tokenIn, params.tokenOut) : null

  if (arcRoute) {
    try {
      const amountInUnits = parseUnits(params.amountIn, arcRoute.decIn)
      const arcPublicClient = getArcPublicClient()

      let reserveA: bigint
      let reserveB: bigint
      if (
        params.prefetchedReserves &&
        params.prefetchedReserves.reserveA > 0n &&
        params.prefetchedReserves.reserveB > 0n
      ) {
        reserveA = params.prefetchedReserves.reserveA
        reserveB = params.prefetchedReserves.reserveB
      } else {
        try {
          ;[reserveA, reserveB] = await Promise.all([
            resilientReadContract(arcPublicClient, {
              address: arcRoute.poolAddress,
              abi: STABLE_SWAP_ABI,
              functionName: 'reserveA',
            }),
            resilientReadContract(arcPublicClient, {
              address: arcRoute.poolAddress,
              abi: STABLE_SWAP_ABI,
              functionName: 'reserveB',
            }),
          ])
        } catch (error) {
          throw new Error(`Unable to read live ${params.tokenIn}/${params.tokenOut} pool reserves on Arc Testnet: ${String(error)}`)
        }
      }

      if (reserveA <= 0n || reserveB <= 0n) {
        throw new Error(`The ${params.tokenIn}/${params.tokenOut} liquidity pool on Arc Testnet has no live reserves.`)
      }

      // 1. Calculate platform protocol fee (customFee) if configured
      const customFeeBps = params.customFee?.percentageBps ? BigInt(params.customFee.percentageBps) : 0n
      const customFeeUnits = customFeeBps > 0n ? (amountInUnits * customFeeBps) / 10000n : 0n
      const netSwapAmountIn = amountInUnits - customFeeUnits

      // 2. Calculate pool LP fee on net amount
      const feeUnits = (netSwapAmountIn * arcRoute.feeBps) / 10000n
      const amountInAfterFee = netSwapAmountIn - feeUnits
      let amountOutUnits = 0n

      if (arcRoute.isStable) {
        if (arcRoute.isTokenAIn) {
          const d = getCurveD(reserveA, reserveB)
          const y = getCurveY(reserveA + amountInAfterFee, d)
          amountOutUnits = reserveB > y ? reserveB - y : 0n
        } else {
          const d = getCurveD(reserveB, reserveA)
          const y = getCurveY(reserveB + amountInAfterFee, d)
          amountOutUnits = reserveA > y ? reserveA - y : 0n
        }
      } else {
        if (arcRoute.isTokenAIn) {
          amountOutUnits = (reserveB * amountInAfterFee) / (reserveA + amountInAfterFee)
        } else {
          amountOutUnits = (reserveA * amountInAfterFee) / (reserveB + amountInAfterFee)
        }
      }

      const estimatedOutput = formatUnits(amountOutUnits, arcRoute.decOut)
      const minOutUnits = swapMinimumUnits(amountOutUnits, slippageBps)
      const stopLimit = formatUnits(minOutUnits, arcRoute.decOut)
      const amountInNum = parseFloat(params.amountIn)
      const amountOutNum = parseFloat(estimatedOutput)
      const rate = amountInNum > 0 ? (amountOutNum / amountInNum).toFixed(6) : '0'

      const fees: SwapQuoteResult['fees'] = [
        {
          token: params.tokenIn,
          amount: formatUnits(feeUnits, arcRoute.decIn),
          type: 'swap',
        },
      ]

      if (customFeeUnits > 0n) {
        fees.push({
          token: params.tokenIn,
          amount: formatUnits(customFeeUnits, arcRoute.decIn),
          type: 'developer',
        })
      }

      return {
        estimatedOutput,
        stopLimit,
        fees,
        rate,
      }
    } catch (arcErr) {
      console.warn('[swapService] Native Arc live quote unavailable:', arcErr)
      throw arcErr
    }
  }

  // Cross-chain or external AppKit fallback
  const from = {
    adapter: params.sourceAdapter,
    chain: params.fromChain as any
  }

  const to = await buildSwapTo(params, from)

  const config: any = {
    allowanceStrategy: params.allowanceStrategy || 'permit'
  }

  config.slippageBps = slippageBps
  if (params.minimumOutput !== undefined) config.stopLimit = params.minimumOutput

  if (params.customFee && params.customFee.percentageBps > 0 && params.customFee.recipientAddress) {
    config.customFee = {
      percentageBps: Number(params.customFee.percentageBps),
      recipientAddress: params.customFee.recipientAddress
    }
  }

  const swapParams = {
    from,
    tokenIn: params.tokenIn as any,
    tokenOut: params.tokenOut as any,
    amountIn: params.amountIn,
    ...(to && { to }),
    config
  }

  let estimate: any
  try {
    estimate = await kit.estimateSwap(swapParams)
  } catch (err: any) {
    const tokenInAddr = resolveTokenAddr(params.fromChain, params.tokenIn)
    const tokenOutAddr = resolveTokenAddr(params.fromChain, params.tokenOut)
    if (tokenInAddr !== params.tokenIn || tokenOutAddr !== params.tokenOut) {
      try {
        estimate = await kit.estimateSwap({
          ...swapParams,
          tokenIn: tokenInAddr as any,
          tokenOut: tokenOutAddr as any
        })
      } catch (retryErr) {
        const errMsg = err?.message || String(err || '')
        const code = getErrorCode(err)
        if (code === 1013 || err.name === 'INPUT_AMOUNT_OUT_OF_RANGE' || err.code === 'INPUT_AMOUNT_OUT_OF_RANGE') {
          throw new Error('The input amount is outside the supported liquidity limits of the swap route.')
        }
        if (errMsg.includes('No route available') || errMsg.includes('Route or resource not found') || errMsg.includes('createSwap failed')) {
          throw new Error(`No active swap route or testnet liquidity available for ${params.tokenIn} → ${params.tokenOut} on ${params.fromChain.replace(/_/g, ' ')}. Try swapping USDC ↔ EURC on Arc Testnet.`)
        }
        throw err
      }
    } else {
      const errMsg = err?.message || String(err || '')
      const code = getErrorCode(err)
      if (code === 1013 || err.name === 'INPUT_AMOUNT_OUT_OF_RANGE' || err.code === 'INPUT_AMOUNT_OUT_OF_RANGE') {
        throw new Error('The input amount is outside the supported liquidity limits of the swap route.')
      }
      if (errMsg.includes('No route available') || errMsg.includes('Route or resource not found') || errMsg.includes('createSwap failed')) {
        throw new Error(`No active swap route or testnet liquidity available for ${params.tokenIn} → ${params.tokenOut} on ${params.fromChain.replace(/_/g, ' ')}. Try swapping USDC ↔ EURC on Arc Testnet.`)
      }
      throw err
    }
  }

  // Calculate rates: 1 tokenIn = X tokenOut
  const amountInFloat = parseFloat(estimate.amountIn)
  const amountOutFloat = parseFloat(estimate.estimatedOutput.amount)
  const rate = amountInFloat > 0 ? (amountOutFloat / amountInFloat).toFixed(6) : '0'

  const fees = (estimate.fees || []).map((f: any) => ({
    token: f.token,
    amount: f.amount || '0',
    type: f.type as 'provider' | 'gas' | 'swap' | 'developer',
    ...(f.recipientAddress && { recipientAddress: f.recipientAddress })
  }))

  return {
    estimatedOutput: estimate.estimatedOutput.amount,
    stopLimit: estimate.stopLimit.amount,
    fees,
    rate
  }
}

export async function estimateArcTestnetSwapFunding(params: Pick<SwapExecuteParams,
  'tokenIn' | 'tokenOut' | 'amountIn' | 'customFee' | 'minimumOutput' | 'senderAddress' | 'speedTier'>): Promise<SwapFunding> {
  const route = resolveArcNativeRoute(params.tokenIn, params.tokenOut)
  const account = params.senderAddress as Address | undefined
  if (!route || !account || !/^0x[\da-f]{40}$/i.test(account)) throw new Error(SWAP_GAS_UNAVAILABLE)

  const client = getResilientPublicClient('Arc_Testnet')
  const router = POOL_CONTRACTS.ARCIS_SWAP_ROUTER
  const amount = parseUnits(params.amountIn, route.decIn)
  const [nativeBalance, allowance, fees] = await Promise.all([
    resilientGetBalance(client, { address: account }),
    resilientReadContract(client, { address: route.tokenInAddr, abi: ERC20_ABI, functionName: 'allowance', args: [account, router] }) as Promise<bigint>,
    getDynamicArcGasOptions(client, params.speedTier ?? 'fast', ARC_GAS_LIMITS.contractInteraction),
  ])
  if (!fees.isDynamic) throw new Error(SWAP_GAS_UNAVAILABLE)

  const needsApproval = allowance < amount
  const approvalGas = needsApproval ? await client.estimateContractGas({
    address: route.tokenInAddr, abi: ERC20_ABI, functionName: 'approve', args: [router, exactApprovalAmount(amount)], account,
  }) : 0n
  const routerCall = buildRouterSwapCall({
    pool: route.poolAddress, tokenIn: route.tokenInAddr, tokenOut: route.tokenOutAddr, amountIn: amount,
    minOut: params.minimumOutput ? exactSwapOutputUnits(params.minimumOutput, route.decOut) : 0n,
    treasury: (params.customFee?.recipientAddress || zeroAddress) as Address,
    feeBps: BigInt(params.customFee?.percentageBps ?? 0),
  })
  // With no allowance, use the execution path's gas limit until the contract can be simulated.
  const swapData = routerCall.functionName === 'swapWithFeeAndDeadline'
    ? encodeFunctionData({ abi: ARCIS_SWAP_ROUTER_ABI, ...routerCall })
    : encodeFunctionData({ abi: ARCIS_SWAP_ROUTER_ABI, ...routerCall })
  const measuredSwapGas = needsApproval ? undefined : await client.estimateGas({
    to: router, data: swapData, account,
  }).catch(() => undefined)
  const swapGas = measuredSwapGas ?? ARC_GAS_LIMITS.contractInteraction
  const limit = (approvalGas * 125n + 99n) / 100n +
    (measuredSwapGas ? (measuredSwapGas * 125n + 99n) / 100n : swapGas)
  return {
    nativeBalance,
    nativeSymbol: 'USDC',
    nativeDecimals: 18,
    reserve: limit * fees.maxFeePerGas,
  }
}

/** A swap is signed only with the minimum output that the user saw and approved. */
export type ApprovedSwapParams = SwapExecuteParams & { minimumOutput: string }

/**
 * Executes a same-chain or cross-chain swap transaction.
 * For Arc Testnet internal swaps, executes directly against Arcis liquidity pools.
 * For cross-chain swaps, it polls with kit.waitForSwap() until done or failed.
 */
export async function executeSwap(params: ApprovedSwapParams): Promise<SwapExecutionStatus> {
  if (!IS_TESTNET) {
    return {
      status: 'FAILED',
      errorMessage: 'Mainnet execution is disabled until deployments and signing routes are verified.',
    }
  }
  // Audit #10: same protection for a testnet build selecting a mainnet chain.
  if (isMainnetSwapChain(params.fromChain) || isMainnetSwapChain(params.toChain)) {
    return {
      status: 'FAILED',
      errorMessage: 'Mainnet swaps are disabled in the Testnet swap service. Open Swap in Mainnet mode.',
    }
  }
  let submittedTxHash: string | undefined = undefined
  try {
    if (!params.minimumOutput) {
      throw new Error('The approved minimum output is missing. Prepare and confirm a new quote; no swap was signed.')
    }
    const isArcNative = params.fromChain === 'Arc_Testnet' && (!params.toChain || params.toChain === 'Arc_Testnet')
    const arcRoute = isArcNative ? resolveArcNativeRoute(params.tokenIn, params.tokenOut) : null

    // ─────────────────────────────────────────────────────────────
    // 1. ARC TESTNET ON-CHAIN DEX EXECUTION
    // ─────────────────────────────────────────────────────────────
    if (arcRoute) {
      const amountInUnits = parseUnits(params.amountIn, arcRoute.decIn)
      const slippageBps = resolveSwapSlippageBps(params)

      const arcPublicClient = getArcPublicClient()

      let reserveA = 0n
      let reserveB = 0n
      try {
        const [rA, rB] = await Promise.all([
          resilientReadContract(arcPublicClient, {
            address: arcRoute.poolAddress,
            abi: STABLE_SWAP_ABI,
            functionName: 'reserveA',
          }),
          resilientReadContract(arcPublicClient, {
            address: arcRoute.poolAddress,
            abi: STABLE_SWAP_ABI,
            functionName: 'reserveB',
          }),
        ])
        reserveA = rA
        reserveB = rB
      } catch {
        reserveA = 0n
        reserveB = 0n
      }

      if (reserveA === 0n || reserveB === 0n) {
        throw new Error(
          `The ${params.tokenIn}/${params.tokenOut} liquidity pool on Arc Testnet currently has zero reserves. Please provide liquidity first before swapping.`
        )
      }

      // 1. Calculate platform protocol fee (customFee) if configured
      const customFeeBps = params.customFee?.percentageBps ? BigInt(params.customFee.percentageBps) : 0n
      const customFeeUnits = customFeeBps > 0n ? (amountInUnits * customFeeBps) / 10000n : 0n
      const swapAmountInUnits = amountInUnits - customFeeUnits

      // 2. Calculate pool LP fee on net amount
      const feeUnits = (swapAmountInUnits * arcRoute.feeBps) / 10000n
      const amountInAfterFee = swapAmountInUnits - feeUnits
      let amountOutUnits = 0n

      if (arcRoute.isStable) {
        if (arcRoute.isTokenAIn) {
          const d = getCurveD(reserveA, reserveB)
          const y = getCurveY(reserveA + amountInAfterFee, d)
          amountOutUnits = reserveB > y ? reserveB - y : 0n
        } else {
          const d = getCurveD(reserveB, reserveA)
          const y = getCurveY(reserveB + amountInAfterFee, d)
          amountOutUnits = reserveA > y ? reserveA - y : 0n
        }
      } else {
        if (arcRoute.isTokenAIn) {
          amountOutUnits = (reserveB * amountInAfterFee) / (reserveA + amountInAfterFee)
        } else {
          amountOutUnits = (reserveA * amountInAfterFee) / (reserveB + amountInAfterFee)
        }
      }

      const minOutUnits = executionMinimum(params, amountOutUnits, arcRoute.decOut)

      // A. Modular Smart Account (Passkey / MSCA) Execution
      // Explicit signer routing by authSource (fix #3): a passkey user MUST execute through the
      // MSCA. When the module cache is cold (page reload) we rebuild it from the stored credential
      // instead of silently falling into the UCW challenge flow or window.ethereum. ucw/evm auth
      // never signs through a stale MSCA cache.
      let mscaAccount = getActiveSmartAccount()
      if (params.authSource === 'passkey') {
        if (!mscaAccount) {
          mscaAccount = await restoreSmartAccount()
        }
        if (!mscaAccount) {
          throw new Error(
            'Passkey smart account could not be loaded. Please sign in with your passkey again and retry the swap.'
          )
        }
      } else if (params.authSource === 'ucw' || params.authSource === 'evm') {
        mscaAccount = null
      }
      const smartAccount = mscaAccount
      if (smartAccount) {
        const calls: Array<{ to: Hex; data: Hex }> = []
        let mscaAllowance = 0n
        try {
          mscaAllowance = await resilientReadContract(arcPublicClient, {
            address: arcRoute.tokenInAddr,
            abi: ERC20_ABI,
            functionName: 'allowance',
            args: [smartAccount.address as Address, arcRoute.poolAddress],
          })
        } catch (e) {
          console.warn('[swapService] MSCA allowance read error:', e)
        }

        // Check on-chain allowance against user input amount
        const requiresMscaApprove = mscaAllowance < amountInUnits

        // Only include approve call if on-chain allowance is insufficient. The pool pulls
        // exactly `swapAmountInUnits` (the protocol fee is transferred separately), so that
        // is what gets approved — an exact, one-shot allowance.
        if (requiresMscaApprove) {
          calls.push({
            to: arcRoute.tokenInAddr as Hex,
            data: encodeFunctionData({
              abi: ERC20_ABI,
              functionName: 'approve',
              args: [arcRoute.poolAddress, exactApprovalAmount(swapAmountInUnits)],
            }),
          })
        }

        const swapCall = {
          to: arcRoute.poolAddress as Hex,
          data: encodeFunctionData({
            abi: STABLE_SWAP_ABI,
            ...buildPoolSwapCall(arcRoute.poolAddress, arcRoute.tokenInAddr, arcRoute.tokenOutAddr, swapAmountInUnits, minOutUnits),
          }),
        }
        calls.push(swapCall)

        // Atomically transfer protocol fee to Treasury in the same UserOp
        if (customFeeUnits > 0n && params.customFee?.recipientAddress) {
          calls.push({
            to: arcRoute.tokenInAddr as Hex,
            data: encodeFunctionData({
              abi: ERC20_ABI,
              functionName: 'transfer',
              args: [params.customFee.recipientAddress as Address, customFeeUnits],
            }),
          })
        }

        const userOpRes = await sendModularUserOperation({
          calls,
          paymaster: true,
        })

        if (!userOpRes.success || !userOpRes.txHash) {
          throw new Error(userOpRes.error || 'The Modular UserOperation swap could not be confirmed on Arc Testnet.')
        }

        // Record what this route actually authorized (no ceiling to elevate).
        if (requiresMscaApprove) {
          recordApprovedAmount(smartAccount.address, params.tokenIn, swapAmountInUnits, arcRoute.decIn, userOpRes.txHash)
        }

        // Track 24h pool volume and dispatch reactive event (single FX source: DEFAULT_TOKEN_PRICES)
        try {
          recordClientSwapVolumeForPair(params.tokenIn, params.tokenOut, params.amountIn, userOpRes.txHash)
        } catch (volErr) {
          console.warn('[swapService] Volume tracking error:', volErr)
        }

        return {
          status: 'DONE',
          sourceTxHash: userOpRes.txHash,
          destinationTxHash: userOpRes.txHash,
        }
      }

      // B. Circle User-Controlled Wallet (UCW) Execution
      // evm-authenticated users are never routed into the UCW challenge flow just because their
      // EOA adapter is missing; that fallback only applies when auth is ucw or unspecified.
      const wantsUcw =
        params.authSource === 'ucw' ||
        (params.authSource !== 'evm' && !params.sourceAdapter && Boolean(params.executeUcwContract))
      const executeUcwContract = wantsUcw ? params.executeUcwContract : undefined
      if (wantsUcw && !executeUcwContract) {
        throw new Error('Circle UCW execution handler is missing. Please refresh the app or re-authenticate.')
      }
      if (executeUcwContract) {
        // Fix #2: allowance/ceiling checks are scoped to the SENDER. recipientAddress only decides
        // where the output lands (and ArcisSwapRouter always delivers to msg.sender), so reading it
        // as the token owner would check/approve the wrong wallet.
        const userAddress = (params.senderAddress || params.recipientAddress || '') as Address
        if (!userAddress || !userAddress.startsWith('0x')) {
          throw new Error('Circle UCW wallet address could not be resolved.')
        }

        const routerAddress = POOL_CONTRACTS.ARCIS_SWAP_ROUTER
        const feeLevel = ({ standard: 'LOW', fast: 'MEDIUM', turbo: 'HIGH' } as const)[params.speedTier ?? 'fast']

        // 1. Check on-chain allowance against ArcisSwapRouter
        let currentAllowance = 0n
        try {
          currentAllowance = await resilientReadContract(arcPublicClient, {
            address: arcRoute.tokenInAddr,
            abi: ERC20_ABI,
            functionName: 'allowance',
            args: [userAddress, routerAddress],
          })
        } catch (readErr) {
          console.warn('[swapService UCW] Allowance read warning:', readErr)
        }

        const requiresApprove = currentAllowance < amountInUnits

        // 2. Request ERC-20 approval via Circle UCW challenge if allowance is insufficient.
        // The router pulls exactly `amountInUnits` (it forwards the protocol fee itself), so
        // the challenge authorizes exactly that amount — never a reusable ceiling.
        if (requiresApprove) {
          console.log('[swapService UCW] Insufficient allowance. Initiating approve challenge on ARC-TESTNET...')
          const approveRes = await executeUcwContract({
            contractAddress: arcRoute.tokenInAddr,
            abiFunctionSignature: 'approve(address,uint256)',
            abiParameters: [routerAddress, exactApprovalAmount(amountInUnits).toString()],
            blockchain: 'ARC-TESTNET',
            feeLevel,
          })

          if (!approveRes.success) {
            const isCanceled =
              approveRes.error?.toLowerCase().includes('cancel') ||
              approveRes.error?.toLowerCase().includes('iptal') ||
              approveRes.error?.toLowerCase().includes('closed')
            const err: any = new Error(approveRes.error || 'Token approval canceled by user.')
            if (isCanceled) err.isCanceled = true
            throw err
          }

          if (!approveRes.txHash || !/^0x[0-9a-fA-F]{64}$/.test(approveRes.txHash)) {
            return { status: 'PENDING', pendingStage: 'approve', errorMessage: 'Token approval was submitted but its transaction hash is not available yet.' }
          }
          const approvalReceipt = await resilientWaitForReceipt(arcPublicClient, approveRes.txHash as Hex, 'UCW Token approval')
          if (
            approvalReceipt.status === 'success' &&
            (!approvalReceipt.receipt || approvalReceipt.receipt.transactionHash.toLowerCase() !== approveRes.txHash.toLowerCase())
          ) {
            throw new Error('Token approval receipt did not match the submitted transaction.')
          }
          if (approvalReceipt.status === 'unknown') {
            return { status: 'PENDING', pendingStage: 'approve', sourceTxHash: approveRes.txHash, errorMessage: 'Token approval is awaiting on-chain confirmation.' }
          }
          if (approvalReceipt.status === 'reverted') throw new Error('Token approval reverted on Arc Testnet.')
          recordApprovedAmount(userAddress, params.tokenIn, amountInUnits, arcRoute.decIn, approveRes.txHash)
        }

        const refreshed = await getSwapEstimate(params)
        if (exactSwapOutputUnits(refreshed.estimatedOutput, arcRoute.decOut) < minOutUnits) {
          throw new Error('Quote moved below the approved minimum after approval; prepare and confirm a new quote.')
        }
        // 3. Request swapWithFee challenge on ArcisSwapRouter via Circle UCW
        const treasuryRecipient = (params.customFee?.recipientAddress || zeroAddress) as Address
        const feeBps = BigInt(params.customFee?.percentageBps || 0)
        if (params.validateFunding) {
          const funding = await estimateArcTestnetSwapFunding({ ...params, senderAddress: userAddress })
          assertSwapFunding(funding, amountInUnits, arcRoute.decIn, params.tokenIn.toUpperCase() === 'USDC')
        }

        console.log('[swapService UCW] Requesting swapWithFee challenge on ARC-TESTNET...')
        const swapRes = await executeUcwContract({
          contractAddress: routerAddress,
          ...buildRouterSwapUcwCall({
            pool: arcRoute.poolAddress,
            tokenIn: arcRoute.tokenInAddr,
            tokenOut: arcRoute.tokenOutAddr,
            amountIn: amountInUnits,
            minOut: minOutUnits,
            treasury: treasuryRecipient,
            feeBps,
          }),
          blockchain: 'ARC-TESTNET',
          feeLevel,
        })

        if (!swapRes.success) {
          const isCanceled =
            swapRes.error?.toLowerCase().includes('cancel') ||
            swapRes.error?.toLowerCase().includes('iptal') ||
            swapRes.error?.toLowerCase().includes('closed')
          const err: any = new Error(swapRes.error || 'Swap canceled by user.')
          if (isCanceled) err.isCanceled = true
          throw err
        }

        const realTxHash = swapRes.txHash || ''
        if (!/^0x[0-9a-fA-F]{64}$/.test(realTxHash)) {
          return { status: 'PENDING', errorMessage: 'Swap was submitted but its transaction hash is not available yet.' }
        }
        const swapReceipt = await resilientWaitForReceipt(arcPublicClient, realTxHash as Hex, 'UCW Swap')
        if (swapReceipt.status === 'unknown') {
          return { status: 'PENDING', sourceTxHash: realTxHash, errorMessage: 'Swap is awaiting on-chain confirmation.' }
        }
        if (swapReceipt.status === 'reverted') throw new Error('Swap transaction reverted on Arc Testnet.')
        if (!swapReceipt.receipt || swapReceipt.receipt.transactionHash.toLowerCase() !== realTxHash.toLowerCase()) {
          throw new Error('Swap receipt did not match the submitted transaction.')
        }

        // 4. Track 24h pool volume and dispatch reactive event (single FX source: DEFAULT_TOKEN_PRICES)
        try {
          recordClientSwapVolumeForPair(params.tokenIn, params.tokenOut, params.amountIn, realTxHash)
        } catch (volErr) {
          console.warn('[swapService UCW] Volume tracking error:', volErr)
        }

        return {
          status: 'DONE',
          sourceTxHash: realTxHash || undefined,
          destinationTxHash: realTxHash || undefined,
        }
      }

      // C. EOA Wallet Execution (MetaMask, Rainbow, Viem)
      // No window.ethereum fallback (fix #3): signing must come from the adapter the caller
      // explicitly connected — never from whatever injected wallet happens to be present.
      const provider = params.sourceAdapter?.provider || null

      if (!provider) {
        throw new Error(
          'No active Web3 wallet signer is available for this swap. Please reconnect your wallet and try again.'
        )
      }

      if (provider) {
        let account: Address | undefined
        if (params.sourceAdapter?.address) {
          account = params.sourceAdapter.address as Address
        } else {
          const accounts = await provider.request({ method: 'eth_requestAccounts' })
          account = accounts[0] as Address
        }

        if (!account) throw new Error('Wallet account could not be found.')

        const switchRes = await ensureNetwork(arcTestnet, provider)
        if (!switchRes.success) {
          throw new Error(
            switchRes.error || 'Please switch your wallet to Arc Testnet (Chain ID: 5042002) to execute this swap.'
          )
        }

        // Proactively verify the wallet's Arc Testnet RPC is alive before sending transactions;
        // stale or broken wallet RPCs trigger MetaMask -32603 Internal JSON-RPC errors.
        const rpcHealth = await ensureHealthyWalletRpc(arcTestnet, provider)
        if (!rpcHealth.success && rpcHealth.isCanceled) {
          throw new Error(rpcHealth.error || 'Wallet RPC update was cancelled.')
        }

        const walletClient = createWalletClient({
          account,
          chain: arcTestnet,
          transport: custom(provider),
        })

        // Check on-chain allowance against ArcisSwapRouter (audit #12: a failed read must not
        // abort the swap — fall back to 0 so the approval flow runs instead).
        const routerAddress = POOL_CONTRACTS.ARCIS_SWAP_ROUTER
        let currentAllowance = 0n
        try {
          currentAllowance = await resilientReadContract(arcPublicClient, {
            address: arcRoute.tokenInAddr,
            abi: ERC20_ABI,
            functionName: 'allowance',
            args: [account, routerAddress],
          })
        } catch (readErr) {
          console.warn('[swapService EOA] Allowance read error:', readErr)
        }

        // Dynamically resolve Arc L1 gas parameters enforcing 20 Gwei floor & EWMA base fee
        const gasOptions = await getDynamicArcGasOptions(
          arcPublicClient,
          params.speedTier || 'fast',
          ARC_GAS_LIMITS.contractInteraction
        )

        // Check on-chain allowance against user input amount
        const requiresApprove = currentAllowance < amountInUnits

        // 1. Only prompt for approve if current on-chain allowance is insufficient. The router
        // pulls exactly `amountInUnits`, so the approval authorizes exactly that amount — the
        // next swap asks for its own approval instead of reusing a standing ceiling.
        if (requiresApprove) {
          let approveGas = 100_000n
          try {
            const estApproveGas = await arcPublicClient.estimateContractGas({
              address: arcRoute.tokenInAddr,
              abi: ERC20_ABI,
              functionName: 'approve',
              args: [routerAddress, exactApprovalAmount(amountInUnits)],
              account,
            })
            approveGas = (estApproveGas * 125n) / 100n
          } catch {
            approveGas = 100_000n
          }
          if (params.validateFunding) {
            if (!gasOptions.isDynamic) throw new Error(SWAP_GAS_UNAVAILABLE)
            assertSwapFunding({
              nativeBalance: await resilientGetBalance(arcPublicClient, { address: account }),
              nativeDecimals: 18, nativeSymbol: 'USDC',
              reserve: approveGas * gasOptions.maxFeePerGas,
            }, amountInUnits, arcRoute.decIn, params.tokenIn.toUpperCase() === 'USDC')
          }

          const approveTx = await walletClient.writeContract({
            address: arcRoute.tokenInAddr,
            abi: ERC20_ABI,
            functionName: 'approve',
            args: [routerAddress, exactApprovalAmount(amountInUnits)],
            chain: arcTestnet,
            account,
            gas: approveGas,
            maxFeePerGas: gasOptions.maxFeePerGas,
            maxPriorityFeePerGas: gasOptions.maxPriorityFeePerGas,
          })
          const approveRes = await resilientWaitForReceipt(arcPublicClient, approveTx, 'Token approval')
          if (approveRes.status === 'reverted') {
            throw new Error('Token approval reverted on Arc Testnet.')
          }
          if (approveRes.status === 'unknown') {
            return { status: 'PENDING', pendingStage: 'approve', sourceTxHash: approveTx, errorMessage: 'Token approval is awaiting on-chain confirmation.' }
          }
          if (!approveRes.receipt || approveRes.receipt.transactionHash.toLowerCase() !== approveTx.toLowerCase()) {
            throw new Error('Token approval is not confirmed with a matching receipt; swap was not submitted.')
          }
          // Record what this route actually authorized (no ceiling to elevate).
          recordApprovedAmount(account, params.tokenIn, amountInUnits, arcRoute.decIn, approveTx)

          // Wait briefly for the wallet's own RPC node to observe the approval receipt so
          // MetaMask's internal nonce & state queue does not throw -32603 on the immediate swap tx.
          if (typeof provider.request === 'function') {
            for (let attempt = 0; attempt < 8; attempt++) {
              try {
                const walletReceipt = await provider.request({
                  method: 'eth_getTransactionReceipt',
                  params: [approveTx],
                })
                if (walletReceipt) break
              } catch {
                // ignore transient wallet RPC poll errors
              }
              await new Promise((r) => setTimeout(r, 300))
            }
          }
        }

        const refreshed = await getSwapEstimate(params)
        if (exactSwapOutputUnits(refreshed.estimatedOutput, arcRoute.decOut) < minOutUnits) {
          throw new Error('Quote moved below the approved minimum after approval; prepare and confirm a new quote.')
        }
        // 2. Execute atomic swapWithFee on ArcisSwapRouter in a single transaction
        const treasuryRecipient = (params.customFee?.recipientAddress || zeroAddress) as Address
        const feeBps = BigInt(params.customFee?.percentageBps || 0)

        // Deadline variant only for pools that require one (EURC/cirBTC V4); built after the approval.
        const routerCall = buildRouterSwapCall({
          pool: arcRoute.poolAddress,
          tokenIn: arcRoute.tokenInAddr,
          tokenOut: arcRoute.tokenOutAddr,
          amountIn: amountInUnits,
          minOut: minOutUnits,
          treasury: treasuryRecipient,
          feeBps,
        })
        // Pre-estimate swap gas on our synchronized Arc public RPC with 25% headroom so
        // the browser wallet skips its own potentially stale eth_estimateGas (-32603).
        let swapGas = BigInt(ARC_GAS_LIMITS.contractInteraction)
        try {
          const estSwapGas = await arcPublicClient.estimateContractGas({
            address: routerAddress,
            abi: ARCIS_SWAP_ROUTER_ABI,
            ...routerCall,
            account,
          } as any)
          swapGas = (estSwapGas * 125n) / 100n
        } catch {
          swapGas = BigInt(ARC_GAS_LIMITS.contractInteraction)
        }
        const swapFees = params.validateFunding
          ? await getDynamicArcGasOptions(arcPublicClient, params.speedTier ?? 'fast', swapGas)
          : gasOptions
        if (params.validateFunding) {
          if (!swapFees.isDynamic) throw new Error(SWAP_GAS_UNAVAILABLE)
          assertSwapFunding({
            nativeBalance: await resilientGetBalance(arcPublicClient, { address: account }),
            nativeDecimals: 18, nativeSymbol: 'USDC',
            reserve: swapGas * swapFees.maxFeePerGas,
          }, amountInUnits, arcRoute.decIn, params.tokenIn.toUpperCase() === 'USDC')
        }
        const routerTxOptions = {
          address: routerAddress,
          abi: ARCIS_SWAP_ROUTER_ABI,
          chain: arcTestnet,
          account,
          gas: swapGas,
          maxFeePerGas: swapFees.maxFeePerGas,
          maxPriorityFeePerGas: swapFees.maxPriorityFeePerGas,
        } as const
        const swapTx =
          routerCall.functionName === 'swapWithFeeAndDeadline'
            ? await walletClient.writeContract({ ...routerTxOptions, ...routerCall })
            : await walletClient.writeContract({ ...routerTxOptions, ...routerCall })
        // From here on the swap exists on-chain: an error must never read as "not submitted".
        submittedTxHash = swapTx
        const swapRes = await resilientWaitForReceipt(arcPublicClient, swapTx, 'Swap')
        if (swapRes.status === 'unknown') {
          return { status: 'PENDING', sourceTxHash: swapTx, errorMessage: 'Swap is awaiting on-chain confirmation.' }
        }
        if (swapRes.status === 'reverted') {
          throw new Error('Swap transaction reverted on Arc Testnet. Liquidity may be insufficient or slippage tolerance was exceeded.')
        }
        if (!swapRes.receipt || swapRes.receipt.transactionHash.toLowerCase() !== swapTx.toLowerCase()) {
          throw new Error('Swap is not confirmed with a matching receipt.')
        }

        // Track 24h pool volume and dispatch reactive event (single FX source: DEFAULT_TOKEN_PRICES)
        try {
          recordClientSwapVolumeForPair(params.tokenIn, params.tokenOut, params.amountIn, swapTx)
        } catch (volErr) {
          console.warn('[swapService] Volume tracking error:', volErr)
        }

        return {
          status: 'DONE',
          sourceTxHash: swapTx,
          destinationTxHash: swapTx,
        }
      }
    }

    // ─────────────────────────────────────────────────────────────
    // 2. CROSS-CHAIN APP-KIT SWAP FALLBACK
    // ─────────────────────────────────────────────────────────────
    if (params.authSource === 'ucw') {
      throw new Error(
        'Circle UCW wallets currently support Arc Testnet swaps only. For cross-chain swaps, connect MetaMask or a Circle Modular Wallet (Passkey).'
      )
    }

    if (!params.sourceAdapter) {
      throw new Error('An active Web3 wallet connection is required for cross-chain swaps.')
    }

    const from = {
      adapter: params.sourceAdapter,
      chain: params.fromChain as any
    }

    const to = await buildSwapTo(params, from)

    const config: any = {
      allowanceStrategy: params.allowanceStrategy || 'permit'
    }

    config.slippageBps = resolveSwapSlippageBps(params)
    config.stopLimit = params.minimumOutput

    if (params.customFee && params.customFee.percentageBps > 0 && params.customFee.recipientAddress) {
      config.customFee = {
        percentageBps: Number(params.customFee.percentageBps),
        recipientAddress: params.customFee.recipientAddress
      }
    }

    const swapParams = {
      from,
      tokenIn: params.tokenIn as any,
      tokenOut: params.tokenOut as any,
      amountIn: params.amountIn,
      ...(to && { to }),
      config
    }

    let result: any
    try {
      result = await kit.swap(swapParams)
      submittedTxHash = result?.txHash
    } catch (err: any) {
      const tokenInAddr = resolveTokenAddr(params.fromChain, params.tokenIn)
      const tokenOutAddr = resolveTokenAddr(params.fromChain, params.tokenOut)
      if (isTokenAliasError(err) && (tokenInAddr !== params.tokenIn || tokenOutAddr !== params.tokenOut)) {
        // Its own error must surface: it may follow a broadcast, unlike the alias refusal before it.
        result = await kit.swap({
          ...swapParams,
          tokenIn: tokenInAddr as any,
          tokenOut: tokenOutAddr as any
        })
        submittedTxHash = result?.txHash
      } else {
        throw err
      }
    }

    // If it's a same-chain swap, it is finalized immediately
    if (!params.toChain) {
      const sourceTxHash = result?.txHash
      if (!sourceTxHash || !/^0x[0-9a-fA-F]{64}$/.test(sourceTxHash)) {
        return { status: 'PENDING', errorMessage: 'Swap was submitted but its transaction hash is not available yet.' }
      }
      submittedTxHash = sourceTxHash
      const sourceClient = getResilientPublicClient(params.fromChain)
      const receipt = await resilientWaitForReceipt(sourceClient, sourceTxHash as Hex, 'Swap')
      if (receipt.status === 'unknown') {
        return { status: 'PENDING', sourceTxHash, errorMessage: 'Swap is awaiting on-chain confirmation.' }
      }
      if (receipt.status === 'reverted') {
        return {
          status: 'FAILED',
          sourceTxHash,
          errorMessage: `Swap transaction reverted on ${params.fromChain || 'source chain'}.`,
        }
      }
      return { status: 'DONE', sourceTxHash, destinationTxHash: sourceTxHash }
    }

    // If it's a cross-chain swap, we poll using kit.waitForSwap()
    const final = await kit.waitForSwap({
      result
    })

    const statusMap: Record<string, 'PENDING' | 'DONE' | 'FAILED' | 'NOT_FOUND'> = {
      PENDING: 'PENDING',
      DONE: 'DONE',
      FAILED: 'FAILED',
      NOT_FOUND: 'NOT_FOUND'
    }

    const resolvedStatus = statusMap[final.progress.status.toUpperCase()] || 'PENDING'

    return {
      status: resolvedStatus,
      sourceTxHash: final.source?.txHash || result.txHash,
      destinationTxHash: final.destination?.txHash,
      errorMessage: final.progress.substatusMessage || undefined
    }
  } catch (err: any) {
    console.error('[swapService] executeSwap failed:', err)
    const errStr = (err?.message || '').toLowerCase()
    const isReverted = errStr.includes('revert') || err?.receipt?.status === 'reverted'
    if (isReverted) {
      return {
        status: 'FAILED',
        sourceTxHash: submittedTxHash,
        errorMessage: err.message || 'Swap transaction reverted on-chain.',
      }
    }
    if (submittedTxHash && !isUserCanceled(err)) {
      return {
        status: 'PENDING',
        sourceTxHash: submittedTxHash,
        errorMessage: 'Submitted; confirmation is temporarily unavailable. Do not resubmit.',
      }
    }
    const clean = formatCopilotError(err)
    const isCanceled = clean.isCanceled || isUserCanceled(err) || err?.isCanceled === true
    return {
      status: 'FAILED',
      errorMessage: clean.message,
      isCanceled,
    }
  }
}


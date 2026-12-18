import { encodeFunctionData, erc20Abi, formatUnits, parseAbi, parseUnits, type Address, type Hex } from 'viem'
import { estimateL1Fee } from 'viem/op-stack'
import type { SpeedTier } from '../../config/feeTiers'
import { MAINNET_NETWORKS } from '../../config/networks/networkRegistry'
import { isZeroResetApprovalToken, type MainnetSwapQuote, type MainnetSwapToken } from '../mainnetSwapService'
import { getResilientPublicClient, resilientGetBalance, resilientReadContract } from '../rpc'
import type { SwapTabQuote } from './arcSwapComparison'
import { getCircleSwapChainDefinition, isCircleSwapChain } from './circleSwap'
import { estimateMainnetSwapPriorityTiers } from './mainnetSwapPriority'
import { SWAP_GAS_UNAVAILABLE, rescaleSwapUnits, type SwapFunding } from './swapFunding'

const operatorFeeAbi = parseAbi(['function getOperatorFee(uint256 gasUsed) view returns (uint256)'])
const opStack = new Set(['Base', 'Optimism', 'Unichain', 'World_Chain', 'Ink'])

type Transaction = { to: Address; data: Hex; value: bigint; gas?: bigint }
type FeeCap = { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }
type FundingOptions = {
  chain: string
  owner: Address
  tier: SpeedTier
  circleWallet?: boolean
  feeCap?: FeeCap
  extraNativeSpend?: bigint
}

/** On Arc Mainnet, ERC-20 USDC (6 dec) shares the 18-dec native gas balance without using msg.value. */
export function arcErc20GasInputNativeUnits(
  chain: string,
  token: Pick<MainnetSwapToken, 'symbol' | 'isNative' | 'decimals'>,
  amountBaseUnits: bigint,
): bigint {
  if (chain !== 'Arc' || token.isNative || token.symbol !== 'USDC' || amountBaseUnits <= 0n) return 0n
  return rescaleSwapUnits(amountBaseUnits, token.decimals, MAINNET_NETWORKS.Arc.nativeCurrency.decimals)
}

async function readFundingContext({ chain, owner, tier, circleWallet, feeCap }: FundingOptions) {
  const network = MAINNET_NETWORKS[chain]
  if (!network) throw new Error(SWAP_GAS_UNAVAILABLE)
  const client = getResilientPublicClient(network.viemChain)
  const [block, nativeBalance] = await Promise.all([
    client.getBlock(),
    resilientGetBalance(client, { address: owner }),
  ])
  const baseFee = block.baseFeePerGas
  if (baseFee == null) {
    if (tier !== 'standard') throw new Error(SWAP_GAS_UNAVAILABLE)
    const gasPrice = await client.getGasPrice()
    return { client, network, nativeBalance, referenceFee: gasPrice, cap: gasPrice }
  }
  const feeTiers = await estimateMainnetSwapPriorityTiers(client, chain)
  const fees = feeCap ?? feeTiers[tier] ?? (tier !== 'standard' ? feeTiers.standard : null)
  if (!fees || fees.maxFeePerGas < baseFee) throw new Error(SWAP_GAS_UNAVAILABLE)
  const referenceFee = baseFee + feeTiers.standard.maxPriorityFeePerGas
  // Circle signs with its own fee level and final fee fields appear in the challenge.
  const cap = circleWallet ? addMargin(fees.maxFeePerGas) : fees.maxFeePerGas
  return { client, network, nativeBalance, referenceFee, cap, fees }
}

function addMargin(amount: bigint) {
  return (amount * 125n + 99n) / 100n
}

async function estimateTransactionReserveParts(
  ctx: Awaited<ReturnType<typeof readFundingContext>>,
  options: FundingOptions,
  tx: Transaction,
) {
  const args = { account: options.owner, to: tx.to, data: tx.data, value: tx.value }
  const liveGas = await ctx.client.estimateGas(args).catch(() => undefined)
  if (!liveGas && !tx.gas) throw new Error(SWAP_GAS_UNAVAILABLE)
  const measuredGas = liveGas ?? tx.gas!
  const gasLimit = tx.gas && tx.gas >= measuredGas ? tx.gas : addMargin(measuredGas)
  let l1Fee = 0n
  let operatorFeeCap = 0n
  if (opStack.has(options.chain)) {
    const oracle = ctx.network.viemChain.contracts?.gasPriceOracle
    const address = oracle && 'address' in oracle ? oracle.address : '0x420000000000000000000000000000000000000F'
    const [l1, operator] = await Promise.all([
      estimateL1Fee(ctx.client, { chain: undefined, ...args, ...ctx.fees, gas: gasLimit }),
      resilientReadContract(ctx.client, {
        address, abi: operatorFeeAbi, functionName: 'getOperatorFee', args: [gasLimit],
      }) as Promise<bigint>,
    ])
    l1Fee = addMargin(l1)
    operatorFeeCap = operator
  }
  const executionFee = gasLimit * ctx.cap
  return {
    executionFee,
    l1Fee,
    operatorFee: operatorFeeCap,
    total: executionFee + l1Fee + operatorFeeCap,
  }
}

async function estimateTransactionReserve(
  ctx: Awaited<ReturnType<typeof readFundingContext>>,
  options: FundingOptions,
  tx: Transaction,
) {
  return (await estimateTransactionReserveParts(ctx, options, tx)).total
}

function parseFeeAmount(amount: string, decimals: number): bigint {
  const clean = amount.trim()
  if (/^\d+(?:\.\d+)?$/.test(clean)) return parseUnits(clean, decimals)
  const num = Number(clean)
  return Number.isFinite(num) && num > 0 ? parseUnits(num.toFixed(decimals), decimals) : 0n
}

function quotedNativeFee(quote: SwapTabQuote, chain: string, decimals: number, symbol: string): bigint {
  if ('request' in quote) {
    return (quote.estimate.fees ?? []).reduce((total, fee) => {
      const native = ['NATIVE', symbol.toUpperCase(), MAINNET_NETWORKS[chain].tokens[symbol]?.toUpperCase()]
      return fee.type === 'gas' && fee.amount && native.includes(fee.token.toUpperCase())
        ? total + parseFeeAmount(fee.amount, decimals) : total
    }, 0n)
  }
  if ('external' in quote) {
    if (chain === 'Arc' && quote.external.gasUsdc) return parseUnits(quote.external.gasUsdc, decimals)
    const label = quote.external.gasLabel?.split(' ')
    if (label?.[1] === symbol && /^\d+(\.\d+)?$/.test(label[0])) return parseUnits(label[0], decimals)
  }
  if (quote.fromToken.isNative && quote.fromAmountUsd > 0 && quote.gasCostUsd > 0) {
    const value = quote.gasCostUsd * Number(quote.fromAmount) / quote.fromAmountUsd
    return parseUnits(value.toFixed(decimals), decimals)
  }
  return 0n
}

async function estimateApprovalReserve(
  ctx: Awaited<ReturnType<typeof readFundingContext>>,
  options: FundingOptions,
  quote: SwapTabQuote,
): Promise<bigint> {
  if (quote.fromToken.isNative) return 0n
  if ('request' in quote && quote.request.allowanceStrategy !== 'approve') return 0n
  const spender = ('request' in quote
    ? (isCircleSwapChain(quote.chainKey) ? getCircleSwapChainDefinition(quote.chainKey).kitContracts?.adapter : undefined)
    : quote.approvalAddress) as Address | undefined
  if (!spender) return 0n
  const amount = BigInt(quote.fromAmountBaseUnits)
  const token = quote.fromToken.address
  const allowance = await resilientReadContract(ctx.client, {
    address: token, abi: erc20Abi, functionName: 'allowance', args: [options.owner, spender],
  }) as bigint
  if (allowance >= amount) return 0n
  const resetTx: Transaction = {
    to: token,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, 0n] }),
    value: 0n,
  }
  const directTx: Transaction = {
    to: token,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] }),
    value: 0n,
  }
  if (allowance > 0n && isZeroResetApprovalToken(ctx.network.chainId, token)) {
    return 2n * await estimateTransactionReserve(ctx, options, resetTx)
  }
  try {
    return await estimateTransactionReserve(ctx, options, directTx)
  } catch (err) {
    if (allowance > 0n) {
      return 2n * await estimateTransactionReserve(ctx, options, resetTx)
    }
    throw err
  }
}

export async function estimateMainnetSwapFunding(quote: SwapTabQuote, options: FundingOptions): Promise<SwapFunding> {
  if (quote.chainKey !== options.chain) throw new Error(SWAP_GAS_UNAVAILABLE)
  const ctx = await readFundingContext(options)
  const { symbol, decimals } = ctx.network.nativeCurrency
  const funding = { nativeBalance: ctx.nativeBalance, nativeSymbol: symbol, nativeDecimals: decimals }
  const tx: MainnetSwapQuote['transactionRequest'] | undefined = 'request' in quote
    ? undefined : 'external' in quote ? quote.external.transaction : quote.transactionRequest
  const approvalReserve = await estimateApprovalReserve(ctx, options, quote)
  let attachedFee = 0n
  let swapParts: Awaited<ReturnType<typeof estimateTransactionReserveParts>> | undefined
  if (tx) {
    const value = BigInt(tx.value || '0')
    const input = quote.fromToken.isNative ? rescaleSwapUnits(BigInt(quote.fromAmountBaseUnits), quote.fromToken.decimals, decimals) : 0n
    attachedFee = value > input ? value - input : 0n
    swapParts = await estimateTransactionReserveParts(ctx, options, {
      to: tx.to, data: tx.data, value, gas: tx.gasLimit ? BigInt(tx.gasLimit) : undefined,
    }).catch(() => undefined)
  }
  let source: 'onchain' | 'quoted_fallback' = 'onchain'
  let swapExecutionGas: bigint
  let l1DataFee = 0n
  let operatorFee = 0n
  if (swapParts) {
    swapExecutionGas = swapParts.executionFee
    l1DataFee = swapParts.l1Fee
    operatorFee = swapParts.operatorFee
  } else {
    source = 'quoted_fallback'
    const quoted = quotedNativeFee(quote, options.chain, decimals, symbol)
    if (quoted <= 0n) throw new Error(SWAP_GAS_UNAVAILABLE)
    const { referenceFee } = ctx
    const scaled = referenceFee > 0n && ctx.cap > referenceFee
      ? (quoted * ctx.cap + referenceFee - 1n) / referenceFee : quoted
    swapExecutionGas = addMargin(scaled)
  }
  const reserve = swapExecutionGas + l1DataFee + operatorFee + approvalReserve + attachedFee
  return {
    ...funding,
    reserve,
    breakdown: {
      speedTier: options.tier,
      source,
      swapExecutionGas,
      l1DataFee,
      operatorFee,
      approvalGas: approvalReserve,
      attachedNativeFee: attachedFee,
    },
  }
}

export async function verifyMainnetSwapTransactionFunding(options: FundingOptions, tx: Transaction) {
  const ctx = await readFundingContext(options)
  const reserve = await estimateTransactionReserve(ctx, options, tx)
  const extra = options.extraNativeSpend && options.extraNativeSpend > 0n ? options.extraNativeSpend : 0n
  if (ctx.nativeBalance < reserve + tx.value + extra) {
    throw new Error(`Not enough ${ctx.network.nativeCurrency.symbol} for the updated network fee. Review the amount or select Max again.`)
  }
}

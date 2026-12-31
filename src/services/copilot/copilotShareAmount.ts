// Turns "all my USDC" or "USDC'min yarısı" into an exact amount from a fresh on-chain balance.
// Read-only. An unreadable balance is refused, never treated as zero, and the network fee stays in the
// wallet when the spent token also pays for gas.
import { erc20Abi, parseUnits, type Address } from 'viem'
import { getNetwork, getNetworksForMode, type NetworkMode } from '../../config/networks/networkRegistry.js'
import { COPILOT_SEND_DECIMALS } from '../../config/copilotTokens.js'
import { ARC_GAS_LIMITS } from '../../config/feeTiers.js'
import { CHAIN_NATIVE_MAP } from '../../utils/tokenUtils.js'
import { parseCopilotAmount, type CopilotPromptAmount } from '../../utils/copilotAmount.js'
import {
  computeGasReserveBarrier,
  estimateNativeGasReserveWei,
  formatBarrierUnits,
  GAS_RESERVE_POLICIES,
  parseFlooredUnits,
} from '../gasReserve.js'
import { getResilientPublicClient } from '../rpc/index.js'

export type ShareAmountResult =
  | { ok: true; amount: Extract<CopilotPromptAmount, { status: 'valid' }>; balance: number }
  | { ok: false; message: string }

const refuse = (title: string, detail: string): ShareAmountResult => ({
  ok: false,
  message: `<strong>${title}</strong><br/><br/>${detail} No transaction was prepared.`,
})

/** An approval plus the action itself; the action is counted twice to leave room for a larger route. */
const shareGasLimit = () => ARC_GAS_LIMITS.contractInteraction * 3n

export async function resolveShareAmount(input: {
  walletAddress?: string
  symbol: string
  percent: number
  chainKey: string
  networkMode: NetworkMode
  /** A fee in the same token charged on top of the amount (the bridge's `customFee`); it must not fall as the amount grows. */
  feeFor?: (amount: number) => number
}): Promise<ShareAmountResult> {
  const { walletAddress, symbol, percent, chainKey, networkMode, feeFor } = input
  if (!walletAddress || !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) {
    return refuse('Connect your wallet first / Önce cüzdanınızı bağlayın.', `I need your wallet to read your ${symbol} balance.`)
  }
  const unavailable = refuse(
    `${symbol} balance unavailable / ${symbol} bakiyesi okunamadı.`,
    'I could not read your balance on-chain. Please try again, or write the amount yourself.'
  )
  const network = getNetworksForMode(networkMode)[chainKey]
  if (!network) return unavailable
  const native = CHAIN_NATIVE_MAP[chainKey] || { symbol: network.nativeCurrency.symbol, decimals: network.nativeCurrency.decimals }
  const tokenAddress = network.tokens[symbol]
  const isNative = !tokenAddress && native.symbol.toUpperCase() === symbol.toUpperCase()
  const decimals = isNative ? native.decimals : network.tokenDecimals?.[symbol] ?? COPILOT_SEND_DECIMALS[symbol]
  if (decimals === undefined || (!isNative && !tokenAddress)) return unavailable

  try {
    const client = getResilientPublicClient(chainKey)
    const owner = walletAddress as Address
    const [nativeBalance, balance, estimate] = await Promise.all([
      client.getBalance({ address: owner }),
      isNative
        ? client.getBalance({ address: owner })
        : (client.readContract({ address: tokenAddress as Address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }) as Promise<bigint>),
      estimateNativeGasReserveWei({ chainKey, speedTier: 'fast', gasLimit: shareGasLimit() }),
    ])
    if (balance <= 0n) {
      return refuse(`No ${symbol} balance / ${symbol} bakiyesi yok.`, `This wallet holds 0 ${symbol} on ${getNetwork(chainKey)?.name || chainKey}.`)
    }
    // On Arc, USDC is both the ERC-20 token and the gas token.
    const paysGasFromAsset = isNative || native.symbol.toUpperCase() === symbol.toUpperCase()
    if (paysGasFromAsset && !estimate && native.symbol !== 'USDC') return unavailable
    const barrier = computeGasReserveBarrier({
      balanceUnits: balance,
      decimals,
      nativeBalanceUnits: nativeBalance,
      nativeDecimals: native.decimals,
      paysGasFromAsset,
      gasReserveUnits: paysGasFromAsset ? estimate?.reserveWei ?? parseFlooredUnits('0.05', native.decimals) : 0n,
      marginBps: GAS_RESERVE_POLICIES.poolAction.marginBps,
    })
    const wanted = (balance * parseUnits(String(percent), 6)) / parseUnits('100', 6)
    const fee = feeFor ? parseUnits(feeFor(Number(formatBarrierUnits(barrier.maxSpendableUnits, decimals))).toFixed(decimals), decimals) : 0n
    const spendable = barrier.maxSpendableUnits > fee ? barrier.maxSpendableUnits - fee : 0n
    const units = wanted < spendable ? wanted : spendable
    // Card amounts are JS numbers, so keep as many digits as survive that exactly, always rounding down.
    for (let places = Math.min(decimals, 12); units > 0n && places >= 2; places--) {
      const amount = parseCopilotAmount(plainAmount(formatBarrierUnits(units, decimals, places)))
      if (amount.status === 'valid') return { ok: true, amount, balance: Number(formatBarrierUnits(balance, decimals)) }
    }
    return refuse(`${symbol} balance too small / ${symbol} bakiyesi çok düşük.`, 'Nothing is left after keeping the fees.')
  } catch (error) {
    console.warn('[copilotShareAmount] Balance read failed:', error)
    return unavailable
  }
}

/** "1.234" is ambiguous when a person types it, but not here; a fourth decimal says so to the parser. */
function plainAmount(decimal: string): string {
  return /^[1-9]\d{0,2}\.\d{3}$/.test(decimal) ? `${decimal}0` : decimal
}

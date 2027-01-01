// Checks a Testnet draft against the balance it would really spend: the token on the source chain it names.
// Bridges are checked in both modes with their fees (checkBridgeDraft); other Mainnet drafts are checked by the
// card (readMainnetCardBalance). Each executor checks again before signing.
// Read-only. An unreadable balance is reported as unknown, never as zero and never as enough.
import { erc20Abi, parseUnits, type Address } from 'viem'
import { COPILOT_SEND_DECIMALS, hasNativeEth } from '../../config/copilotTokens.js'
import { ARC_GAS_LIMITS } from '../../config/feeTiers.js'
import { findNetworkKey, getActiveArcKey, getNetwork, type NetworkMode } from '../../config/networks/networkRegistry.js'
import type { CopilotActionPayload } from '../../types/marketplace.js'
import type { SessionActionType } from '../../types/sessionKey.js'
import { numberToExactDecimal } from '../../utils/copilotAmount.js'
import { availableTokenBalance, type PortfolioPromptInput } from '../../utils/portfolioPrompt.js'
import { estimateNativeGasReserveWei, formatBarrierUnits } from '../gasReserve.js'
import { getResilientPublicClient } from '../rpc/index.js'
import { autonomousSessionAccount } from '../autonomousSession.js'
import { fetchEnclaveUsdcBalance } from '../sessionEnclaveService.js'
import { getSessionKeyConfig, verifySessionLimits } from '../sessionKeyService.js'
import { readCopilotBridgeCosts, walletBridgeFees } from './copilotBridgeCosts.js'

const READ_TIMEOUT_MS = 6_000
const ARC_KEY = 'Arc_Testnet'

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Balance read timed out.')), READ_TIMEOUT_MS)
  })
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

/** Which balance a draft spends; undefined for drafts that carry their own check or move no wallet funds. */
function spendOf(payload: CopilotActionPayload) {
  const data = payload.data || {}
  const keyOf = (raw: unknown) => (raw ? findNetworkKey(String(raw), 'testnet') : ARC_KEY)
  switch (payload.type) {
    case 'interactive_send':
    case 'send':
      return { action: 'send' as SessionActionType, token: String(data.tokenSymbol || data.token || 'USDC'), chainKey: keyOf(data.chain || data.network) }
    case 'interactive_bridge':
    case 'bridge':
      return { action: 'bridge' as SessionActionType, token: 'USDC', chainKey: keyOf(data.fromChain) }
    case 'interactive_deposit':
      return { action: 'deposit' as SessionActionType, token: 'USDC', chainKey: ARC_KEY }
    default:
      return undefined
  }
}

/** Ask Arco spends from a funded session account before it asks the wallet, so that balance counts too. */
async function sessionAccountCovers(action: SessionActionType, amount: number, wallet: string, total = amount): Promise<boolean> {
  const account = autonomousSessionAccount(getSessionKeyConfig(wallet, 'copilot'), wallet)
  if (!account || !verifySessionLimits(action, amount, wallet, 'copilot').allowed) return false
  try {
    return (await fetchEnclaveUsdcBalance(account.address)) >= total
  } catch (error) {
    console.warn('[copilotSpendCheck] The session balance is unavailable:', error)
    return false
  }
}

/**
 * Refuses a draft that costs more than its source chain holds. When the balance cannot be read the draft
 * stays, and its message says the balance was not checked.
 */
export async function checkDraftSpend<T extends { message: string; actionPayload?: CopilotActionPayload }>(
  result: T,
  walletAddress: string | undefined,
  portfolio: PortfolioPromptInput | null | undefined
): Promise<T> {
  const payload = result.actionPayload
  const spend = payload && spendOf(payload)
  const amount = Number(payload?.data?.amount)
  const network = spend?.chainKey ? getNetwork(spend.chainKey) : undefined
  if (!spend?.chainKey || !network || !walletAddress || !Number.isFinite(amount) || amount <= 0) return result
  const { action, token, chainKey } = spend

  // The portfolio snapshot describes Arc only. It is rounded, and a failed read leaves 0 in it, so it may
  // show that there is enough but never, on its own, that there is not.
  const isArc = chainKey === ARC_KEY
  const snapshot = isArc ? availableTokenBalance(portfolio, token) : null
  if (snapshot !== null && snapshot >= amount) return result

  const address = network.tokens?.[token] as Address | undefined
  const decimals = network.tokenDecimals?.[token] ?? COPILOT_SEND_DECIMALS[token] ?? 6
  // Native ETH also pays the network fee; a fee that cannot be read is left to the executor and the wallet.
  const isNativeEth = token === 'ETH' && hasNativeEth(chainKey)
  let available: string | undefined
  try {
    if (!address && !isNativeEth) throw new Error(`No ${token} address is configured on ${chainKey}.`)
    const client = getResilientPublicClient(chainKey)
    const [units, fee] = await withTimeout(Promise.all([
      isNativeEth
        ? client.getBalance({ address: walletAddress as Address })
        : (client.readContract({ address: address!, abi: erc20Abi, functionName: 'balanceOf', args: [walletAddress as Address] }) as Promise<bigint>),
      isNativeEth ? estimateNativeGasReserveWei({ chainKey, speedTier: 'fast', gasLimit: ARC_GAS_LIMITS.nativeTransfer }) : null,
    ]))
    if (typeof units !== 'bigint') throw new Error('Unexpected balance response.')
    if (units >= parseUnits(numberToExactDecimal(amount)!, decimals) + (fee?.reserveWei ?? 0n)) return result
    available = formatBarrierUnits(units, decimals, 6)
  } catch (error) {
    console.warn(`[copilotSpendCheck] ${token} balance on ${chainKey} is unavailable:`, error)
    if (snapshot) available = String(snapshot)
  }

  if (isArc && token === 'USDC' && (await sessionAccountCovers(action, amount, walletAddress))) return result

  if (available === undefined) {
    return {
      ...result,
      message: `${result.message}${notChecked(token, network.name)}`,
    }
  }
  return {
    ...result,
    message: `<strong>Insufficient balance / Yetersiz bakiye.</strong><br/><br/>You have ${available} ${token} available on ${network.name}, but this needs ${numberToExactDecimal(amount)} ${token}. No transaction was prepared. / İşlem hazırlanmadı.${isNativeEth ? '<br/><br/>The network fee is paid in ETH too.' : ''}`,
    actionPayload: undefined,
  }
}

const notChecked = (token: string, chain: string) =>
  `<br/><br/><strong>Balance not checked / Bakiye denetlenemedi.</strong> I could not read your ${token} balance on ${chain}. Check it before you confirm. / Onaylamadan önce bakiyenizi kontrol edin.`

/**
 * Refuses a bridge draft whose amount and fees nobody can pay, with the costs the executor uses. A route or
 * amount the executor refuses for another reason passes; an unreadable balance keeps the draft and says so.
 */
export async function checkBridgeDraft<T extends { message: string; actionPayload?: CopilotActionPayload }>(
  result: T,
  walletAddress: string | undefined,
  networkMode: NetworkMode,
  authSource?: 'passkey' | 'ucw' | 'evm' | null
): Promise<T> {
  const payload = result.actionPayload
  if (!walletAddress || !payload || (payload.type !== 'interactive_bridge' && payload.type !== 'bridge')) return result
  const arcKey = getActiveArcKey(networkMode)
  const chainKey = payload.data?.fromChain ? findNetworkKey(String(payload.data.fromChain), networkMode) : arcKey
  const network = chainKey ? getNetwork(chainKey) : undefined
  const amount = Number(payload.data?.amount)
  if (!chainKey || !network?.tokens?.USDC || !numberToExactDecimal(amount) || amount <= 0) return result

  try {
    const [costs, balance] = await withTimeout(Promise.all([
      readCopilotBridgeCosts(amount, chainKey, networkMode),
      getResilientPublicClient(chainKey).readContract({
        address: network.tokens.USDC as Address, abi: erc20Abi, functionName: 'balanceOf', args: [walletAddress as Address],
      }) as Promise<bigint>,
    ]))
    if (typeof balance !== 'bigint') throw new Error('Unexpected balance response.')
    const fees = walletBridgeFees(costs, authSource === 'ucw')
    const needed = costs.amountUnits + fees.units
    if (balance >= needed) return result
    const sessionTotal = Number(formatBarrierUnits(costs.amountUnits + costs.platformFeeUnits + costs.gasUnits, costs.decimals))
    if (chainKey === ARC_KEY && (await sessionAccountCovers('bridge', amount, walletAddress, sessionTotal))) return result
    const total = formatBarrierUnits(needed, costs.decimals)
    return {
      ...result,
      message: `<strong>Insufficient balance / Yetersiz bakiye.</strong><br/><br/>You have ${formatBarrierUnits(balance, costs.decimals)} USDC available on ${network.name}, but this bridge needs ${total} USDC${fees.text ? `: ${numberToExactDecimal(amount)} USDC plus the ${fees.text}` : ''}. No transaction was prepared. / Bu köprü ${fees.text ? 'ücretlerle birlikte ' : ''}${total} USDC gerektiriyor; işlem hazırlanmadı.`,
      actionPayload: undefined,
    }
  } catch (error) {
    console.warn(`[copilotSpendCheck] USDC balance on ${chainKey} is unavailable:`, error)
    return result.message.includes('Balance not checked') ? result : { ...result, message: `${result.message}${notChecked('USDC', network.name)}` }
  }
}

/** The network fee of a transfer outside Arc, in that chain's own gas token; undefined when unreadable. */
export async function transferFeeOutsideArc(chainKey: string, token: string): Promise<string | undefined> {
  const estimate = await withTimeout(
    estimateNativeGasReserveWei({ chainKey, speedTier: 'fast', gasLimit: token === 'ETH' ? ARC_GAS_LIMITS.nativeTransfer : ARC_GAS_LIMITS.erc20Transfer })
  ).catch((error) => {
    console.warn(`[copilotSpendCheck] Network fee on ${chainKey} is unavailable:`, error)
    return null
  })
  if (!estimate) return undefined
  const fee = formatBarrierUnits(estimate.reserveWei, estimate.nativeDecimals, 9)
  return fee === '0' ? `<0.000000001 ${estimate.nativeSymbol}` : `~${fee} ${estimate.nativeSymbol}`
}

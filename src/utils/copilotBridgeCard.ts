// The way from an EURC, WETH or cirBTC bridge card to the Bridge tab, and when that form must not be filled.
import { getNetwork, type NetworkMode } from '../config/networks/networkRegistry'
import { getChainSupportedTokens, getWalletSupportedChains, type WalletAuthSource } from '../config/networks/walletNetworkResolver'
import { canAutoWrapEth } from '../services/wethService'
import type { BridgePrefillIntent, CopilotActionPayload } from '../types/marketplace'

/** The form the card opens. The Bridge tab fills it in and starts nothing by itself. */
export function bridgePrefillFor(action: CopilotActionPayload): BridgePrefillIntent {
  const data = action.data || {}
  return {
    networkMode: data.networkMode === 'mainnet' ? 'mainnet' : 'testnet',
    token: data.tokenSymbol as BridgePrefillIntent['token'],
    sourceChain: String(data.fromKey || ''),
    destChain: String(data.toKey || ''),
    ...(typeof data.amountDecimal === 'string' ? { amount: data.amountDecimal } : {}),
    ...(typeof data.recipient === 'string' ? { recipient: data.recipient } : {}),
  }
}

/** Why this wallet cannot bridge as written, or undefined when the form may be filled. */
export function bridgePrefillProblem(
  prefill: BridgePrefillIntent,
  wallet: { networkMode: NetworkMode; authSource?: WalletAuthSource }
): string | undefined {
  const { token, sourceChain, destChain, networkMode } = prefill
  if (networkMode !== wallet.networkMode) {
    return `This card was prepared for Arc ${networkMode === 'mainnet' ? 'Mainnet' : 'Testnet'}. Switch the network or write the request again.`
  }
  const { authSource } = wallet
  const source = getNetwork(sourceChain)?.name || sourceChain
  if (token === 'ETH' && authSource === 'ucw') return 'A Circle Wallet cannot wrap ETH. Write the request with WETH instead.'
  const isTestnet = networkMode === 'testnet'
  const chains = (side: 'source' | 'destination') => getWalletSupportedChains({ surface: 'bridge', authSource, mode: 'direct', side, isTestnet })
  if (!chains('source').includes(sourceChain)) return `Your wallet cannot bridge from ${source}. Choose another network.`
  const tokens = getChainSupportedTokens({
    surface: 'bridge', chainKey: sourceChain, destChainKey: destChain, authSource, mode: 'direct',
    canAutoWrapEth: authSource !== 'ucw' && canAutoWrapEth(sourceChain),
  })
  if (!chains('destination').includes(destChain) || !tokens.some((item) => item.symbol === token)) {
    return `Your wallet cannot bridge ${token} from ${source} to ${getNetwork(destChain)?.name || destChain}.`
  }
  return undefined
}

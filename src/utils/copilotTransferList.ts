// The way from a list of transfers to the Send tab: one form per recipient, and when it must not be filled.
import { isAddress } from 'viem'
import { getNetwork, type NetworkMode } from '../config/networks/networkRegistry'
import { getChainSupportedTokens, getWalletSupportedChains, type WalletAuthSource } from '../config/networks/walletNetworkResolver'
import type { CopilotActionPayload, SendPrefillIntent } from '../types/marketplace'

/** `data.transfers` of a `transfer_list` card, as Send forms. The tab fills one in and starts nothing by itself. */
export function sendPrefillsFor(action: CopilotActionPayload): SendPrefillIntent[] {
  const data = action.data || {}
  const transfers: Array<{ recipient: string; amount: string }> = Array.isArray(data.transfers) ? data.transfers : []
  return transfers.map(({ recipient, amount }) => ({
    networkMode: data.networkMode === 'mainnet' ? 'mainnet' : 'testnet',
    chainKey: String(data.chain || ''),
    token: String(data.tokenSymbol || ''),
    amount,
    recipient,
  }))
}

/** Why this wallet cannot make the transfer as written, or undefined when the form may be filled. */
export function sendPrefillProblem(
  prefill: SendPrefillIntent,
  wallet: { networkMode: NetworkMode; authSource?: WalletAuthSource; walletAddress?: string }
): string | undefined {
  const { chainKey, token, recipient } = prefill
  if (prefill.networkMode !== wallet.networkMode) {
    return `This card was prepared for Arc ${prefill.networkMode === 'mainnet' ? 'Mainnet' : 'Testnet'}. Switch the network or write the request again.`
  }
  if (!wallet.walletAddress) return 'Connect an EVM wallet first, then open the transfer from the card.'
  if (recipient.toLowerCase() === wallet.walletAddress.toLowerCase()) return 'This list pays the wallet you are connected with. Write the request again.'
  if (!isAddress(recipient, { strict: true })) return `The address ${recipient} looks mistyped: its letters do not match its checksum. Copy it again.`
  if (!wallet.authSource) return undefined
  const name = getNetwork(chainKey)?.name || chainKey
  const chains = getWalletSupportedChains({ surface: 'send', authSource: wallet.authSource, mode: 'direct', isTestnet: wallet.networkMode === 'testnet' })
  if (!chains.includes(chainKey)) return `Your wallet cannot send on ${name} here. Choose another network.`
  const tokens = getChainSupportedTokens({ surface: 'send', chainKey, authSource: wallet.authSource, mode: 'direct' })
  if (!tokens.some((entry) => entry.symbol === token)) return `Your wallet cannot send ${token} on ${name} here. Choose another token.`
  return undefined
}

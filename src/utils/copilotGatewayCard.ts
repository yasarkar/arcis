// The way from a Gateway card to the tab that signs: which form it fills, and when it must not.
import { getNetwork, type NetworkMode } from '../config/networks/networkRegistry'
import { getWalletSupportedChains, type WalletAuthSource } from '../config/networks/walletNetworkResolver'
import type { CopilotActionPayload, GatewayPrefillIntent } from '../types/marketplace'

export interface GatewayWalletContext {
  networkMode: NetworkMode
  authSource?: WalletAuthSource
  walletAddress?: string
}

/** The form a Gateway card opens. The tab fills it in and starts nothing by itself. */
export function gatewayPrefillFor(action: CopilotActionPayload): { tab: 'unified' | 'send'; gatewayPrefill: GatewayPrefillIntent } {
  const data = action.data || {}
  const isSpend = data.action === 'spend'
  return {
    tab: isSpend ? 'send' : 'unified',
    gatewayPrefill: {
      action: isSpend ? 'spend' : 'deposit',
      networkMode: data.networkMode === 'mainnet' ? 'mainnet' : 'testnet',
      chainKey: String(data.chain || ''),
      ...(typeof data.amountDecimal === 'string' ? { amount: data.amountDecimal } : {}),
      ...(isSpend && typeof data.recipient === 'string' ? { recipient: data.recipient } : {}),
      ...(isSpend && data.toOwnWallet ? { toOwnWallet: true } : {}),
    },
  }
}

/** Why this wallet cannot carry out the request as written, or undefined when the form may be filled. */
export function gatewayPrefillProblem(prefill: GatewayPrefillIntent, wallet: GatewayWalletContext): string | undefined {
  const { action, chainKey } = prefill
  if (prefill.networkMode !== wallet.networkMode) {
    return `This card was prepared for Arc ${prefill.networkMode === 'mainnet' ? 'Mainnet' : 'Testnet'}. Switch the network or write the request again.`
  }
  if (action === 'spend' && prefill.toOwnWallet && prefill.recipient?.toLowerCase() !== wallet.walletAddress?.toLowerCase()) {
    return 'This card pays the wallet that was connected when it was prepared. Write the request again for the current wallet.'
  }
  if (!wallet.authSource) return undefined
  if (wallet.authSource === 'passkey' && action === 'spend') {
    return 'A passkey wallet cannot spend a Gateway balance. Use a browser wallet or a Circle Wallet.'
  }
  const name = getNetwork(chainKey)?.name || chainKey
  // The deposit form takes a passkey wallet's USDC from Arc only.
  const isPasskeyOffArc = wallet.authSource === 'passkey' && !/^Arc(?:_Testnet)?$/.test(chainKey)
  const chains = getWalletSupportedChains({
    surface: action === 'spend' ? 'send' : 'deposit',
    authSource: wallet.authSource,
    mode: 'gateway',
    isTestnet: wallet.networkMode === 'testnet',
  })
  if (isPasskeyOffArc || !chains.includes(chainKey)) return `Your wallet cannot use ${name} here. Choose another network.`
  return undefined
}

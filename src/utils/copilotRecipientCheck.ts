// Addresses that look valid but must not be paid from a chat sentence.
import { isAddress } from 'viem'
import { isZeroAddress } from '../config/copilotTokens.js'
import { getNetworksForMode } from '../config/networks/networkRegistry.js'
import { isZeroOrDeadAddress } from './recentRecipients.js'

let tokenContracts: Map<string, string> | undefined

/** Address → symbol of every token contract the app knows, on both networks. */
function knownTokenContracts(): Map<string, string> {
  if (!tokenContracts) {
    tokenContracts = new Map()
    for (const mode of ['testnet', 'mainnet'] as const) {
      for (const network of Object.values(getNetworksForMode(mode))) {
        for (const [symbol, address] of Object.entries(network.tokens ?? {})) if (address) tokenContracts.set(String(address).toLowerCase(), symbol)
      }
    }
  }
  return tokenContracts
}

/** Why a whole 0x address may not be paid, as a reply; undefined when nothing speaks against it. */
export function recipientAddressProblem(address: string): string | undefined {
  const symbol = knownTokenContracts().get(address.toLowerCase())
  if (symbol) {
    return `<strong>That is the ${symbol} token contract, not a wallet.</strong>\n\nNothing was prepared. Funds sent to a token contract are usually lost. Write the address of the recipient's wallet.`
  }
  if (isZeroAddress(address)) {
    return '<strong>Invalid recipient.</strong>\n\nThat is the zero address (0x000…000); sending there would permanently burn the funds.'
  }
  if (isZeroOrDeadAddress(address)) {
    return '<strong>Invalid recipient.</strong>\n\nThat is a burn address; anything sent there is lost for good. Nothing was prepared.'
  }
  const digits = address.slice(2)
  // Mixed case carries a checksum; one that does not match means a character was mistyped.
  if (digits !== digits.toLowerCase() && digits !== digits.toUpperCase() && !isAddress(address, { strict: true })) {
    return '<strong>This address looks mistyped.</strong>\n\nNothing was prepared. Its upper and lower case letters do not match its checksum. Copy the full address again.'
  }
  return undefined
}

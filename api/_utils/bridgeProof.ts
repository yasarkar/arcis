// api/_utils/bridgeProof.ts
//
// What the chain says about a bridge. The browser only claims a burn: who sent it, to whom, how much and
// over which networks are read from the source receipt here, and a delivery counts only when its receipt
// carries the same CCTP message. Used by `/api/bridge` and by `workflows/bridgeDeliverySteps.ts`.

import {
  createPublicClient,
  decodeEventLog,
  erc20Abi,
  fallback,
  http,
  parseAbi,
  parseUnits,
  type Address,
  type Hex,
  type TransactionReceipt,
} from 'viem'
import { getGatewayApiUrl, getGatewayContractsForMode, getUsdcAddressesForMode } from '../../src/config/gatewayConfig.js'
import { getNonUsdcTokenDeploymentsForMode, normalizeMatrixToken, type NonUsdcBridgeToken } from '../../src/config/bridgeRouteMatrix.js'
import { getCctpContractsForChain, getNetwork, type NetworkMode } from '../../src/config/networks/networkRegistry.js'

export const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/
export const GATEWAY_TRANSFER_ID_RE = /^[A-Za-z0-9_-]{1,160}$/

/** Circle's CCTP-X proxy: one address per mode on every eligible chain, pinned to the SDK by bridgeProof.test.ts. */
export const CCTPX_SERVICE_ADDRESS: Record<NetworkMode, string> = {
  testnet: '0x63753e722bd2c2a5df6ee19c5106662208b81077',
  mainnet: '0x431871229103b780868f8c6bb820cd16ecf942bc',
}

const MESSAGE_ABI = parseAbi([
  'event MessageSent(bytes message)',
  'event MessageReceived(address indexed caller, uint32 sourceDomain, bytes32 indexed nonce, bytes32 sender, uint32 indexed finalityThresholdExecuted, bytes messageBody)',
])
const MINT_ABI = parseAbi([
  'event MintAndWithdraw(address indexed mintRecipient, uint256 amount, address indexed mintToken, uint256 feeCollected)',
])
const GATEWAY_MINT_ABI = parseAbi([
  'event AttestationUsed(address indexed token, address indexed recipient, bytes32 indexed transferSpecHash, uint32 sourceDomain, bytes32 sourceDepositor, bytes32 sourceSigner, uint256 value)',
])

/** Longest CCTP message that is stored with a delivery, in hex characters. Real ones are below 1,500. */
const MAX_MESSAGE_HEX = 8_192

export interface BridgeMessage {
  kind: 'cctp' | 'cctpx'
  sourceDomain: number
  destDomain: number
  nonce: bigint
  fast: boolean
  body: string
  /** The body without the words that Circle fills in after the burn (fee and expiry). */
  signedBody: string
  /** Token contract for CCTP, registry token id for CCTP-X. */
  token: string
  recipient: string
  sender: string
  amount: bigint
  maxFee: bigint
  feeExecuted: bigint
}

/** The EVM address in a 32-byte word, or null when the word holds anything else (a Solana key, for example). */
function wordAddress(word: string): string | null {
  return /^0{24}[0-9a-f]{40}$/.test(word) ? `0x${word.slice(24)}` : null
}

/**
 * Reads a CCTP v2 message, or null when it is not one that a Circle contract sent. Anyone can send a message
 * through the transmitter, so the sender decides: TokenMessengerV2 of the source chain or the CCTP-X proxy.
 */
export function parseBridgeMessage(message: unknown, sourceChain: string): BridgeMessage | null {
  if (typeof message !== 'string' || !/^0x[0-9a-fA-F]+$/.test(message)) return null
  const hex = message.slice(2).toLowerCase()
  const at = (start: number, length: number) => hex.slice(start * 2, (start + length) * 2)
  const uint = (start: number, length: number) => BigInt(`0x${at(start, length) || '0'}`)
  if (hex.length < 148 * 2 || uint(0, 4) !== 1n) return null

  const body = hex.slice(148 * 2)
  const envelope = {
    sourceDomain: Number(uint(4, 4)),
    destDomain: Number(uint(8, 4)),
    nonce: uint(12, 32),
    fast: uint(140, 4) <= 1000n,
    body: `0x${body}`,
  }
  const sender = wordAddress(at(44, 32))

  if (sender === getCctpContractsForChain(sourceChain).tokenMessenger.toLowerCase()) {
    // version, burnToken, mintRecipient, amount, messageSender, maxFee, feeExecuted, expirationBlock, hookData
    if (body.length < 228 * 2) return null
    const word = (index: number) => at(148 + 4 + index * 32, 32)
    const token = wordAddress(word(0))
    const recipient = wordAddress(word(1))
    const owner = wordAddress(word(3))
    if (!token || !recipient || !owner) return null
    return {
      ...envelope, kind: 'cctp', token, recipient, sender: owner,
      amount: BigInt(`0x${word(2)}`), maxFee: BigInt(`0x${word(4)}`), feeExecuted: BigInt(`0x${word(5)}`),
      signedBody: body.slice(0, 164 * 2) + body.slice(228 * 2),
    }
  }

  if (sender === CCTPX_SERVICE_ADDRESS[getNetwork(sourceChain)?.testnet ? 'testnet' : 'mainnet']) {
    // magic, version, type 2 (transfer), tokenId, amount, two Circle words, auto-execute flag,
    // three lengths, source address, destination address, hookData
    if (body.length < 193 * 2 || uint(148 + 8, 4) !== 2n) return null
    if (uint(148 + 141, 4) !== 20n || uint(148 + 145, 4) !== 20n) return null
    return {
      ...envelope, kind: 'cctpx',
      token: `0x${at(148 + 12, 32)}`, amount: uint(148 + 44, 32), maxFee: 0n,
      // One of the two words is the fee and the other the expiry block; the delivery check reads what arrived.
      feeExecuted: 0n,
      sender: `0x${at(148 + 153, 20)}`, recipient: `0x${at(148 + 173, 20)}`,
      signedBody: body.slice(0, 76 * 2) + body.slice(140 * 2),
    }
  }
  return null
}

export function createServerPublicClient(chainKey: string) {
  const net = getNetwork(chainKey)
  if (!net?.viemChain) return null
  const urls = Array.from(
    new Set([
      ...(net.rpcUrls.primary ? [net.rpcUrls.primary] : []),
      ...net.rpcUrls.fallbacks,
      ...(net.viemChain.rpcUrls?.default?.http ?? []),
    ])
  ).filter((u) => typeof u === 'string' && u.startsWith('http'))
  if (urls.length === 0) return null

  const transports = urls.slice(0, 4).map((url) => http(url, { timeout: 8000, retryCount: 1 }))
  return createPublicClient({
    chain: net.viemChain,
    transport: transports.length > 1 ? fallback(transports) : transports[0],
  })
}

export function getBridgeTokenAddress(chainKey: string, tokenSymbol?: string): Address | undefined {
  const symbol = normalizeMatrixToken(tokenSymbol ?? 'USDC')
  const tokenAddr = getNetwork(chainKey)?.tokens?.[symbol]
  return tokenAddr && tokenAddr.startsWith('0x') ? (tokenAddr as Address) : undefined
}

export function getBridgeTokenDecimals(chainKey: string, tokenSymbol: string | undefined, mode: NetworkMode): number {
  const symbol = normalizeMatrixToken(tokenSymbol ?? 'USDC')
  if (symbol === 'USDC') return 6
  const chainDecimals = getNetwork(chainKey)?.tokenDecimals?.[symbol]
  if (typeof chainDecimals === 'number') return chainDecimals
  return getNonUsdcTokenDeploymentsForMode(mode)[symbol as NonUsdcBridgeToken]?.decimals ?? 6
}

/**
 * A forwarded burn holds the user's amount plus the fee reserved for Circle, and declares that fee itself.
 */
export function burnAmountMatches(message: Pick<BridgeMessage, 'amount' | 'maxFee'>, expectedUnits: bigint): boolean {
  return expectedUnits > 0n && message.amount >= expectedUnits && message.amount - expectedUnits <= message.maxFee
}

function sameAddress(a: string | undefined, b: string | undefined): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase())
}

interface Transfer { from: string; to: string; value: bigint }

function tokenTransfers(receipt: TransactionReceipt, token: string): Transfer[] {
  return receipt.logs.flatMap((log) => {
    if (!sameAddress(log.address, token)) return []
    try {
      const decoded = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics })
      return decoded.eventName === 'Transfer' ? [decoded.args as Transfer] : []
    } catch {
      return [] // Another event of the same token.
    }
  })
}

export interface BurnClaim {
  networkMode: NetworkMode
  sourceChain: string
  destChain: string
  tokenSymbol: string
  amount: string
  recipientAddress: string
  userAddress?: string
  burnTxHash: string
}

export type BurnProof =
  | { status: 'verified'; sourceMessage: string; transferSpeed: 'FAST' | 'SLOW' }
  | { status: 'mismatch' | 'not_found' | 'unavailable' }

/** Compares a claimed burn with the message in its source receipt. Only a full match is `verified`. */
export async function readSourceBurn(claim: BurnClaim): Promise<BurnProof> {
  const client = createServerPublicClient(claim.sourceChain)
  const sourceToken = getBridgeTokenAddress(claim.sourceChain, claim.tokenSymbol)
  if (!client || !sourceToken) return { status: 'unavailable' }

  let receipt: TransactionReceipt
  try {
    receipt = await client.getTransactionReceipt({ hash: claim.burnTxHash as Hex })
  } catch (err) {
    const missing = err instanceof Error && err.name === 'TransactionReceiptNotFoundError'
    return { status: missing ? 'not_found' : 'unavailable' }
  }
  if (receipt.status !== 'success') return { status: 'mismatch' }

  const tokenId = getNonUsdcTokenDeploymentsForMode(claim.networkMode)[
    normalizeMatrixToken(claim.tokenSymbol) as NonUsdcBridgeToken
  ]?.tokenId
  const expectedUnits = parseUnits(claim.amount, getBridgeTokenDecimals(claim.sourceChain, claim.tokenSymbol, claim.networkMode))
  const transmitter = getCctpContractsForChain(claim.sourceChain).messageTransmitter

  for (const log of receipt.logs) {
    if (!sameAddress(log.address, transmitter)) continue
    let raw: string
    try {
      const decoded = decodeEventLog({ abi: MESSAGE_ABI, data: log.data, topics: log.topics })
      if (decoded.eventName !== 'MessageSent') continue
      raw = decoded.args.message
    } catch {
      continue // Another transmitter event.
    }
    const message = raw.length <= MAX_MESSAGE_HEX ? parseBridgeMessage(raw, claim.sourceChain) : null
    if (
      !message ||
      message.sourceDomain !== getNetwork(claim.sourceChain)?.cctpDomain ||
      message.destDomain !== getNetwork(claim.destChain)?.cctpDomain ||
      !sameAddress(message.token, message.kind === 'cctp' ? sourceToken : tokenId) ||
      !sameAddress(message.recipient, claim.recipientAddress) ||
      !burnAmountMatches(message, expectedUnits)
    ) continue

    // A bridge contract may burn for the wallet, so the sender of the transaction and the wallet that paid
    // the burned amount count too. Any token accepts an empty transferFrom for any wallet: compare the value.
    const user = claim.userAddress
    const owned = !user || sameAddress(user, message.sender) || sameAddress(user, receipt.from) ||
      tokenTransfers(receipt, sourceToken).some((t) => sameAddress(t.from, user) && t.value >= message.amount)
    if (!owned) continue
    return { status: 'verified', sourceMessage: raw, transferSpeed: message.fast ? 'FAST' : 'SLOW' }
  }
  return { status: 'mismatch' }
}

/**
 * Checks that a destination transaction received exactly this message and paid the recipient. `delivered` is
 * the message as Circle attested it, with its nonce.
 */
export function readCctpDelivery(
  receipt: TransactionReceipt,
  delivered: BridgeMessage,
  destChain: string,
  destToken: Address
): bigint | null {
  if (receipt.status !== 'success') return null
  const contracts = getCctpContractsForChain(destChain)
  const received = receipt.logs.some((log) => {
    if (!sameAddress(log.address, contracts.messageTransmitter)) return false
    try {
      const decoded = decodeEventLog({ abi: MESSAGE_ABI, data: log.data, topics: log.topics })
      return decoded.eventName === 'MessageReceived' &&
        decoded.args.sourceDomain === delivered.sourceDomain &&
        BigInt(decoded.args.nonce) === delivered.nonce &&
        decoded.args.messageBody.toLowerCase() === delivered.body
    } catch {
      return false // Another transmitter event.
    }
  })
  if (!received) return null

  if (delivered.kind === 'cctpx') {
    // Circle deducts nothing from a CCTP-X transfer: its fee is paid on the source chain.
    return tokenTransfers(receipt, destToken).some((t) => sameAddress(t.to, delivered.recipient) && t.value === delivered.amount)
      ? delivered.amount
      : null
  }
  for (const log of receipt.logs) {
    if (!sameAddress(log.address, contracts.tokenMessenger)) continue
    try {
      const { args } = decodeEventLog({ abi: MINT_ABI, data: log.data, topics: log.topics })
      if (
        sameAddress(args.mintRecipient, delivered.recipient) &&
        sameAddress(args.mintToken, destToken) &&
        args.amount + args.feeCollected === delivered.amount
      ) return args.amount
    } catch {
      continue // Another TokenMessenger event.
    }
  }
  return null
}

export type GatewayTransferRead =
  | { status: 'found'; details: Record<string, any> }
  | { status: 'not_found' | 'unavailable' }

/** Reads one transfer from Circle Gateway. The response names no wallet: only its mint receipt does. */
export async function readGatewayTransfer(transferId: string, mode: NetworkMode): Promise<GatewayTransferRead> {
  if (!GATEWAY_TRANSFER_ID_RE.test(transferId)) return { status: 'not_found' }
  try {
    const res = await fetch(`${getGatewayApiUrl(mode)}/transfer/${encodeURIComponent(transferId)}`, {
      signal: AbortSignal.timeout(8000),
    })
    if (res.status === 404 || res.status === 400) return { status: 'not_found' }
    if (!res.ok) return { status: 'unavailable' }
    const details: unknown = await res.json()
    return details && typeof details === 'object'
      ? { status: 'found', details: details as Record<string, any> }
      : { status: 'unavailable' }
  } catch (err) {
    console.warn('[bridgeProof] Gateway transfer read failed:', err instanceof Error ? err.message : err)
    return { status: 'unavailable' }
  }
}

/** Sum of the mints to the recipient in a Gateway receipt, and the wallets whose balance paid for them. */
export function readGatewayDelivery(
  receipt: TransactionReceipt,
  details: Record<string, any>,
  claim: { destChain: string; recipientAddress: string; amount: string },
  mode: NetworkMode
): { units: bigint; owners: string[] } | null {
  const usdc = getUsdcAddressesForMode(mode)[claim.destChain]
  if (receipt.status !== 'success' || !usdc) return null
  const specHashes: string[] = (Array.isArray(details.burnIntents) ? details.burnIntents : [])
    .map((intent: any) => String(intent?.transferSpecHash || '').toLowerCase())
    .filter(Boolean)

  let units = 0n
  const owners = new Set<string>()
  for (const log of receipt.logs) {
    if (!sameAddress(log.address, getGatewayContractsForMode(mode).gatewayMinter)) continue
    try {
      const { args } = decodeEventLog({ abi: GATEWAY_MINT_ABI, data: log.data, topics: log.topics })
      if (!sameAddress(args.token, usdc) || !sameAddress(args.recipient, claim.recipientAddress)) continue
      // Circle may put several transfers in one transaction.
      if (specHashes.length > 0 && !specHashes.includes(args.transferSpecHash.toLowerCase())) continue
      units += args.value
      for (const word of [args.sourceDepositor, args.sourceSigner]) {
        const owner = wordAddress(word.slice(2).toLowerCase())
        if (owner) owners.add(owner)
      }
    } catch {
      continue // Another minter event.
    }
  }
  const expected = parseUnits(claim.amount, 6)
  // Circle's transfer fee is at most 0.005% and may be taken from the delivered amount.
  return units > 0n && units >= expected - (expected * 5n + 99_999n) / 100_000n ? { units, owners: [...owners] } : null
}

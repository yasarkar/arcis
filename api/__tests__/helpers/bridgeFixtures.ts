// Receipts and messages in the layout that Circle's contracts emit (checked against real ones on 2027-01-01).
import { encodeAbiParameters, encodeEventTopics, parseAbi, zeroAddress, type Hex } from 'viem'
import { getCctpContractsForChain, getNetwork } from '../../../src/config/networks/networkRegistry.js'
import { getGatewayContractsForMode } from '../../../src/config/gatewayConfig.js'
import { CCTPX_SERVICE_ADDRESS, getBridgeTokenAddress } from '../../_utils/bridgeProof.js'

const ABI = parseAbi([
  'event MessageSent(bytes message)',
  'event MessageReceived(address indexed caller, uint32 sourceDomain, bytes32 indexed nonce, bytes32 sender, uint32 indexed finalityThresholdExecuted, bytes messageBody)',
  'event MintAndWithdraw(address indexed mintRecipient, uint256 amount, address indexed mintToken, uint256 feeCollected)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event AttestationUsed(address indexed token, address indexed recipient, bytes32 indexed transferSpecHash, uint32 sourceDomain, bytes32 sourceDepositor, bytes32 sourceSigner, uint256 value)',
])

const hex = (value: bigint | number, bytes: number) => BigInt(value).toString(16).padStart(bytes * 2, '0')
const word = (address: string) => address.slice(2).toLowerCase().padStart(64, '0')

export interface BurnSpec {
  from: string
  to: string
  amount: bigint
  recipient: string
  sender: string
  token?: string
  maxFee?: bigint
  fast?: boolean
  /** Filled in by Circle: zero in the source receipt. */
  nonce?: bigint
  feeExecuted?: bigint
  /** The contract that handed the message to the transmitter. */
  envelopeSender?: string
  tokenId?: string
}

export function bridgeMessage(spec: BurnSpec): Hex {
  const body = spec.tokenId
    ? `8b99e90a${hex(0, 4)}${hex(2, 4)}${spec.tokenId.slice(2)}${hex(spec.amount, 32)}${hex(0, 32)}${hex(0, 32)}` +
      `00${hex(20, 4)}${hex(20, 4)}${hex(0, 4)}${spec.sender.slice(2)}${spec.recipient.slice(2)}`
    : `${hex(1, 4)}${word(spec.token ?? getBridgeTokenAddress(spec.from, 'USDC')!)}${word(spec.recipient)}${hex(spec.amount, 32)}` +
      `${word(spec.sender)}${hex(spec.maxFee ?? 0n, 32)}${hex(spec.feeExecuted ?? 0n, 32)}${hex(spec.nonce ? 999 : 0, 32)}`
  const sender = spec.envelopeSender ?? (spec.tokenId ? CCTPX_SERVICE_ADDRESS[getNetwork(spec.from)!.testnet ? 'testnet' : 'mainnet'] : getCctpContractsForChain(spec.from).tokenMessenger)
  return (
    `0x${hex(1, 4)}${hex(getNetwork(spec.from)!.cctpDomain!, 4)}${hex(getNetwork(spec.to)!.cctpDomain!, 4)}${hex(spec.nonce ?? 0n, 32)}` +
    `${word(sender)}${word(sender)}${word(zeroAddress)}${hex(spec.fast ? 1000 : 2000, 4)}${hex(spec.nonce ? 2000 : 0, 4)}${body}`
  ).toLowerCase() as Hex
}

export function transferLog(token: string, from: string, to: string, value: bigint) {
  return {
    address: token,
    topics: encodeEventTopics({ abi: ABI, eventName: 'Transfer', args: { from: from as Hex, to: to as Hex } }),
    data: encodeAbiParameters([{ type: 'uint256' }], [value]),
  }
}

export function receipt(hash: string, from: string, logs: unknown[], status = 'success') {
  return { status, transactionHash: hash, from, blockNumber: 1n, gasUsed: 100_000n, effectiveGasPrice: 1_000_000_000n, logs }
}

export function burnReceipt(hash: string, spec: BurnSpec, txFrom = spec.sender, extraLogs: unknown[] = []) {
  return receipt(hash, txFrom, [
    ...extraLogs,
    {
      address: getCctpContractsForChain(spec.from).messageTransmitter,
      topics: encodeEventTopics({ abi: ABI, eventName: 'MessageSent' }),
      data: encodeAbiParameters([{ type: 'bytes' }], [bridgeMessage(spec)]),
    },
  ])
}

/** What Circle's message API answers once the burn is attested. */
export function irisMessage(spec: BurnSpec, extra: Record<string, unknown> = {}) {
  return { status: 'complete', message: bridgeMessage(spec), ...extra }
}

export function mintReceipt(hash: string, spec: BurnSpec, symbol = 'USDC', paid = spec.amount - (spec.feeExecuted ?? 0n)) {
  const contracts = getCctpContractsForChain(spec.to)
  const token = getBridgeTokenAddress(spec.to, symbol)!
  const message = bridgeMessage(spec)
  return receipt(hash, zeroAddress, [
    {
      address: contracts.messageTransmitter,
      topics: encodeEventTopics({
        abi: ABI, eventName: 'MessageReceived',
        args: { caller: zeroAddress, nonce: `0x${hex(spec.nonce!, 32)}`, finalityThresholdExecuted: 2000 },
      }),
      data: encodeAbiParameters(
        [{ type: 'uint32' }, { type: 'bytes32' }, { type: 'bytes' }],
        [getNetwork(spec.from)!.cctpDomain!, `0x${word(contracts.tokenMessenger)}`, `0x${message.slice(2 + 148 * 2)}`]
      ),
    },
    transferLog(token, zeroAddress, spec.recipient, paid),
    ...(spec.tokenId ? [] : [{
      address: contracts.tokenMessenger,
      topics: encodeEventTopics({ abi: ABI, eventName: 'MintAndWithdraw', args: { mintRecipient: spec.recipient as Hex, mintToken: token } }),
      data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [paid, spec.amount - paid]),
    }]),
  ])
}

export const SPEC_HASH = `0x${'5e'.repeat(32)}`

export function gatewayMintReceipt(hash: string, p: { to: string; mode: 'mainnet' | 'testnet'; recipient: string; depositor: string; amount: bigint; specHash?: string }) {
  const depositor = `0x${word(p.depositor)}` as Hex
  return receipt(hash, zeroAddress, [{
    address: getGatewayContractsForMode(p.mode).gatewayMinter,
    topics: encodeEventTopics({
      abi: ABI, eventName: 'AttestationUsed',
      args: { token: getBridgeTokenAddress(p.to, 'USDC')!, recipient: p.recipient as Hex, transferSpecHash: (p.specHash ?? SPEC_HASH) as Hex },
    }),
    data: encodeAbiParameters(
      [{ type: 'uint32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }], [26, depositor, depositor, p.amount]
    ),
  }])
}

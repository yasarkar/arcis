// Official Arc (Mainnet & Testnet) Transaction Memo Service.
// Enables sending USDC / ERC-20 on Arc with on-chain metadata (memos, invoice refs)
// via the pre-deployed Memo contract (0x5294E9927c3306DcBaDb03fe70b92e01cCede505).
import {
  createWalletClient,
  custom,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  hexToString,
  isHex,
  keccak256,
  parseAbiItem,
  parseEventLogs,
  parseUnits,
  stringToHex,
  type Address,
  type PublicClient,
} from 'viem'
import {
  getActiveArcChain,
  getActiveArcKey,
  getTokenAddress,
  type NetworkMode,
} from '../config/networks/networkRegistry'
import {
  getArcPublicClient as getCentralArcPublicClient,
  getResilientPublicClient,
  resilientWaitForReceipt,
} from './rpc'
import { getMainnetSwapPriorityFees } from './swap/mainnetSwapPriority'
import {
  MEMO_ABI,
  MEMO_CONTRACT_ADDRESS,
  ARC_USDC_CONTRACT_ADDRESS,
  type MemoSendResult,
} from '../config/memoConfig'
import {
  getDynamicArcGasOptions,
  ARC_GAS_LIMITS,
  type SpeedTier,
} from '../config/feeTiers'

/**
 * Returns the shared singleton Resilient PublicClient for Arc (Mainnet or Testnet).
 */
export function getArcPublicClient(mode?: NetworkMode): PublicClient {
  return mode ? getResilientPublicClient(getActiveArcKey(mode)) : getCentralArcPublicClient()
}

/**
 * Generates a 32-byte memoId from custom text or random entropy.
 */
export function generateMemoId(text?: string): `0x${string}` {
  if (text && isHex(text) && text.length === 66) {
    return text as `0x${string}`
  }
  if (text && text.trim().length > 0) {
    return keccak256(stringToHex(text.trim()))
  }
  const entropy = `arcis-memo-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`
  return keccak256(stringToHex(entropy))
}

/**
 * Encodes human-readable text into hex bytes for Memo.memo(...)
 */
export function encodeMemoData(memoText: string): `0x${string}` {
  if (!memoText || memoText.trim() === '') {
    return '0x' as `0x${string}`
  }
  return stringToHex(memoText)
}

/**
 * Decodes hex bytes from Memo event back to readable UTF-8 string.
 */
export function decodeMemoData(memoHex: string): string {
  if (!memoHex || memoHex === '0x') return ''
  try {
    return hexToString(memoHex as `0x${string}`)
  } catch {
    return memoHex
  }
}

import { assertNetwork } from './chainSwitchService'

/**
 * Ensures the wallet is switched to the active Arc network (5042 Mainnet or 5042002 Testnet).
 */
async function ensureArcChain(provider: any, mode: NetworkMode = 'testnet') {
  await assertNetwork(getActiveArcChain(mode), provider)
}

/**
 * Sends USDC on Arc (Mainnet or Testnet) with an attached on-chain Memo metadata.
 *
 * Flow:
 * 1. Checks that Memo contract is active on the target Arc chain.
 * 2. Encodes the inner ERC-20 transfer(recipient, amount) calldata.
 * 3. Builds memoId (32-byte hash) and memoData (UTF-8 hex).
 * 4. Calls Memo.memo(target, data, memoId, memoData) from the user's EOA.
 * 5. Waits for transaction receipt and parses emitted Memo / BeforeMemo events.
 */
export async function sendUsdcWithMemo(
  provider: any,
  recipient: string,
  amount: string,
  memoText: string,
  customMemoId?: string,
  tier: SpeedTier = 'fast',
  mode: NetworkMode = 'testnet'
): Promise<MemoSendResult> {
  if (!provider) {
    throw new Error('No browser wallet provider found. Please connect your wallet.')
  }

  const accounts = (await provider.request({
    method: 'eth_requestAccounts',
  })) as string[]

  if (!accounts?.[0]) {
    throw new Error('No active wallet account returned.')
  }

  const senderAddress = getAddress(accounts[0] as Address)
  const recipientAddress = getAddress(recipient as Address)
  const arcChain = getActiveArcChain(mode)
  const arcKey = getActiveArcKey(mode)
  const usdcAddress = (getTokenAddress(arcKey, 'USDC') || ARC_USDC_CONTRACT_ADDRESS) as Address

  await ensureArcChain(provider, mode)

  const publicClient = getArcPublicClient(mode)
  const walletClient = createWalletClient({
    account: senderAddress,
    chain: arcChain,
    transport: custom(provider),
  })

  // 1. Verify Memo Contract deployment
  const memoCode = await publicClient.getCode({ address: MEMO_CONTRACT_ADDRESS })
  if (!memoCode || memoCode === '0x') {
    throw new Error(`Arc Memo contract is not found at ${MEMO_CONTRACT_ADDRESS}`)
  }

  // 2. Encode inner ERC-20 transfer calldata (USDC has 6 decimals)
  const amountBaseUnits = parseUnits(amount, 6)
  const transferCalldata = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [recipientAddress, amountBaseUnits],
  })
  const callDataHash = keccak256(transferCalldata)

  // 3. Prepare Memo ID and Memo Payload
  const memoId = generateMemoId(customMemoId || memoText)
  const memoBytes = encodeMemoData(memoText)

  console.log('[Arc Memo Service] Executing Memo Transfer...')
  console.log(`[Arc Memo Service] Sender: ${senderAddress}`)
  console.log(`[Arc Memo Service] Recipient: ${recipientAddress}`)
  console.log(`[Arc Memo Service] Amount: ${amount} USDC`)
  console.log(`[Arc Memo Service] Memo Text: "${memoText}"`)
  console.log(`[Arc Memo Service] Memo ID: ${memoId}`)
  console.log(`[Arc Memo Service] Speed Tier: ${tier}`)

  let gasFeeOverrides: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | undefined
  if (mode === 'mainnet') {
    gasFeeOverrides = await getMainnetSwapPriorityFees(publicClient, arcKey, tier, 'Transaction Settings')
  } else {
    // Dynamically resolve Arc L1 gas parameters from RPC (EWMA base fee, 20 Gwei floor, speed tier)
    const gasOptions = await getDynamicArcGasOptions(publicClient, tier, ARC_GAS_LIMITS.memoTransfer)
    gasFeeOverrides = {
      maxFeePerGas: gasOptions.maxFeePerGas,
      maxPriorityFeePerGas: gasOptions.maxPriorityFeePerGas,
    }
    console.log(
      `[Arc Memo Service] Dynamic Gas: maxFee=${gasOptions.maxFeePerGas.toString()} wei (source: ${gasOptions.source}), estCost=${gasOptions.estimatedCostUsdc} USDC`
    )
  }

  // 4. Send transaction to Memo contract with EIP-1559 gas parameters (wallet default on Mainnet Standard)
  const txHash = await walletClient.writeContract({
    address: MEMO_CONTRACT_ADDRESS,
    abi: MEMO_ABI,
    functionName: 'memo',
    args: [usdcAddress, transferCalldata, memoId, memoBytes],
    account: senderAddress,
    ...(gasFeeOverrides ?? {}),
  })

  console.log(`[Arc Memo Service] Tx submitted: ${txHash}. Waiting for confirmation...`)

  // 5. Wait for transaction receipt with resilient fallback
  const receiptResult = await resilientWaitForReceipt(publicClient, txHash, 'Memo transaction', 60_000)

  if (receiptResult.status === 'reverted') {
    throw new Error(`Memo transaction reverted on ${arcChain.name} (tx: ${txHash})`)
  }

  const receipt = receiptResult.receipt
  if (!receipt) {
    throw new Error(`Transaction submitted (hash: ${txHash}) but receipt polling timed out on Arc node. Please verify on ArcScan.`)
  }

  // Calculate actual gas fee paid on Arc L1 (18 decimals native USDC accounting)
  const effectiveGasPrice = receipt.effectiveGasPrice ?? gasFeeOverrides?.maxFeePerGas ?? 0n
  const actualGasCostWei = receipt.gasUsed * effectiveGasPrice
  const gasFeeUsdc = effectiveGasPrice > 0n ? (Number(actualGasCostWei) / 1e18).toFixed(5) : ''

  console.log(
    `[Arc Memo Service] Confirmed in block ${receipt.blockNumber} (Gas Used: ${receipt.gasUsed.toString()}, Cost: ${gasFeeUsdc} USDC)`
  )

  // 6. Parse and verify emitted logs
  const parsedLogs = parseEventLogs({
    abi: MEMO_ABI,
    logs: receipt.logs,
  })

  const memoEvent = parsedLogs.find((l) => l.eventName === 'Memo')
  const memoArgs = memoEvent?.args as
    | {
        sender: Address
        target: Address
        callDataHash: `0x${string}`
        memoId: `0x${string}`
        memo: `0x${string}`
        memoIndex: bigint
      }
    | undefined

  return {
    txHash,
    blockNumber: receipt.blockNumber,
    memoIndex: memoArgs?.memoIndex,
    memoId: memoArgs?.memoId || memoId,
    memoText,
    callDataHash: memoArgs?.callDataHash || callDataHash,
    sender: senderAddress,
    target: usdcAddress,
    gasFeeUsdc,
  }
}

/** Parameters for an on-chain memo-wrapped ERC-20 transfer. */
export interface TokenMemoTransferParams {
  tokenAddress: `0x${string}`
  decimals: number
  recipient: string
  amount: string
  memoText: string
  customMemoId?: string
  tier?: SpeedTier
  mode?: NetworkMode
}

/**
 * Builds the Memo.memo(target, transferCalldata, memoId, memoData) call for ANY Arc ERC-20 token.
 * The Memo contract wraps an arbitrary target call (here: an ERC-20 transfer), so it is not USDC-only.
 * Returning plain `{ to, data }` lets every signing path (provider, session key, modular UserOp)
 * submit the exact same memoized transfer instead of silently dropping the memo.
 */
export function buildMemoCall(params: {
  tokenAddress: `0x${string}`
  decimals: number
  recipient: string
  amount: string
  memoText: string
  customMemoId?: string
}): { to: `0x${string}`; data: `0x${string}`; memoId: `0x${string}`; callDataHash: `0x${string}` } {
  const recipientAddress = getAddress(params.recipient as Address)
  const amountBaseUnits = parseUnits(params.amount, params.decimals)
  const transferCalldata = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [recipientAddress, amountBaseUnits],
  })
  const memoId = generateMemoId(params.customMemoId || params.memoText)
  const memoBytes = encodeMemoData(params.memoText)
  const data = encodeFunctionData({
    abi: MEMO_ABI,
    functionName: 'memo',
    args: [params.tokenAddress, transferCalldata, memoId, memoBytes],
  })
  return {
    to: MEMO_CONTRACT_ADDRESS,
    data,
    memoId,
    callDataHash: keccak256(transferCalldata),
  }
}

/**
 * Sends ANY Arc Testnet ERC-20 token with an attached on-chain Memo via the user's browser wallet.
 * This is the generalized form of sendUsdcWithMemo (which remains as a USDC convenience wrapper).
 */
export async function sendTokenWithMemo(
  provider: any,
  params: TokenMemoTransferParams
): Promise<MemoSendResult> {
  if (!provider) {
    throw new Error('No browser wallet provider found. Please connect your wallet.')
  }

  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[]
  if (!accounts?.[0]) {
    throw new Error('No active wallet account returned.')
  }

  const senderAddress = getAddress(accounts[0] as Address)
  const mode: NetworkMode = params.mode ?? 'testnet'
  const arcChain = getActiveArcChain(mode)
  await ensureArcChain(provider, mode)

  const publicClient = getArcPublicClient(mode)
  const walletClient = createWalletClient({
    account: senderAddress,
    chain: arcChain,
    transport: custom(provider),
  })

  // Verify the Memo contract is actually deployed before trying to use it.
  const memoCode = await publicClient.getCode({ address: MEMO_CONTRACT_ADDRESS })
  if (!memoCode || memoCode === '0x') {
    throw new Error(`Arc Memo contract is not found at ${MEMO_CONTRACT_ADDRESS}`)
  }

  const memoCall = buildMemoCall({
    tokenAddress: params.tokenAddress,
    decimals: params.decimals,
    recipient: params.recipient,
    amount: params.amount,
    memoText: params.memoText,
    customMemoId: params.customMemoId,
  })

  const gasOptions = await getDynamicArcGasOptions(
    publicClient,
    params.tier ?? 'fast',
    ARC_GAS_LIMITS.memoTransfer
  )

  const txHash = await walletClient.sendTransaction({
    account: senderAddress,
    to: memoCall.to,
    data: memoCall.data,
    maxFeePerGas: gasOptions.maxFeePerGas,
    maxPriorityFeePerGas: gasOptions.maxPriorityFeePerGas,
  })

  const receiptResult = await resilientWaitForReceipt(publicClient, txHash, 'Memo transaction', 60_000)
  if (receiptResult.status === 'reverted') {
    throw new Error(`Memo transaction reverted on ${arcChain.name} (tx: ${txHash})`)
  }
  const receipt = receiptResult.receipt
  if (!receipt) {
    throw new Error(`Transaction submitted (hash: ${txHash}) but receipt polling timed out on Arc node. Please verify on ArcScan.`)
  }

  const effectiveGasPrice = receipt.effectiveGasPrice || gasOptions.maxFeePerGas
  const gasFeeUsdc = (Number(receipt.gasUsed * effectiveGasPrice) / 1e18).toFixed(5)

  const parsedLogs = parseEventLogs({ abi: MEMO_ABI, logs: receipt.logs })
  const memoEvent = parsedLogs.find((l) => l.eventName === 'Memo')
  const memoArgs = memoEvent?.args as { memoIndex?: bigint; memoId?: `0x${string}` } | undefined

  return {
    txHash,
    blockNumber: receipt.blockNumber,
    memoIndex: memoArgs?.memoIndex,
    memoId: memoArgs?.memoId || memoCall.memoId,
    memoText: params.memoText,
    callDataHash: memoCall.callDataHash,
    sender: senderAddress,
    target: params.tokenAddress,
    gasFeeUsdc,
  }
}

/**
 * Queries on-chain Memo events matching a specific memoId.
 */
export async function getMemoLogsByMemoId(
  memoId: `0x${string}`,
  fromBlock?: bigint,
  toBlock?: bigint,
  mode?: NetworkMode
) {
  const publicClient = getArcPublicClient(mode)
  const memoEvent = parseAbiItem(
    'event Memo(address indexed sender, address indexed target, bytes32 callDataHash, bytes32 indexed memoId, bytes memo, uint256 memoIndex)'
  )

  const logs = await publicClient.getLogs({
    address: MEMO_CONTRACT_ADDRESS,
    event: memoEvent,
    args: { memoId },
    fromBlock: fromBlock || 'earliest',
    toBlock: toBlock || 'latest',
  })

  return logs.map((log) => ({
    sender: log.args.sender,
    target: log.args.target,
    callDataHash: log.args.callDataHash,
    memoId: log.args.memoId,
    memoHex: log.args.memo,
    memoText: decodeMemoData(log.args.memo || '0x'),
    memoIndex: log.args.memoIndex ? Number(log.args.memoIndex) : undefined,
    blockNumber: log.blockNumber,
    transactionHash: log.transactionHash,
  }))
}

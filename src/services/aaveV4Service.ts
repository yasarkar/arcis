// src/services/aaveV4Service.ts
// Client-side execution & user position helpers for Aave V4 on Arc Mainnet (chainId 5042).
// Fetches validated official AaveKit ExecutionPlan calldata from /api/earn and /api/borrow,
// then signs and broadcasts transactions sequentially through the connected EVM wallet.

import { arcReserve, verifyAavePlan, type AaveIntent } from './aavePlan'
import { parseEventLogs, formatUnits, parseAbi, type Log, createWalletClient, custom, type Address, type Hex } from 'viem'
import { arcMainnet, getExplorerTxUrl } from '../config/networks/networkRegistry'
import { getResilientPublicClient } from './rpc'

import type { AaveExecutionAction, AaveExecutionPlan } from './aavePlan'
export type { AaveExecutionAction, AaveExecutionPlan, AaveTxRequest } from './aavePlan'

export interface AaveUserSupply {
  id: string
  reserveId: string
  spokeName: string
  spokeAddress: string
  hubAddress?: string
  symbol: string
  assetAddress: string
  decimals: number
  isCollateral: boolean
  balance: number
  balanceFormatted: string
  balanceUsd: number | null
  canSupply?: boolean
  canWithdraw?: boolean
  withdrawable: number
  withdrawableFormatted: string
}

export interface AaveUserBorrow {
  id: string
  reserveId: string
  marketId: string
  spokeName: string
  spokeAddress: string
  symbol: string
  assetAddress: string
  decimals: number
  canBorrow?: boolean
  canRepay?: boolean
  debt: number
  debtFormatted: string
  debtUsd: number | null
  principal: number | null
  interest: number | null
  borrowApy: number | null
}

export interface AaveUserReserveState {
  borrowable: number
  suppliable: number
  balance: number
}

export interface AaveSpokePosition {
  spokeAddress: string
  spokeName: string
  averageCollateralFactor?: number | null
  healthFactor: number | null
  totalCollateralUsd: number
  totalDebtUsd: number
  maxBorrowingPowerUsd: number
  remainingBorrowingPowerUsd: number
}

export interface AaveExecutionResult {
  txHash: string
  approvalTxHash?: string
  explorerUrl: string
  amount: string
  action: AaveExecutionAction
}

const ARC_MAINNET_CHAIN_ID = 5042
const ARC_MAINNET_HEX_CHAIN_ID = '0x13b2'

export async function fetchAaveUserSupplies(walletAddress: string): Promise<AaveUserSupply[]> {
  return (await fetchAaveUserPositions(walletAddress)).supplies
}

export async function fetchAaveUserPositions(
  walletAddress: string
): Promise<{
  supplies: AaveUserSupply[]
  borrows: AaveUserBorrow[]
  userReserveStates: Record<string, AaveUserReserveState>
  spokePositions: Record<string, AaveSpokePosition>
}> {
  if (!walletAddress || !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) {
    return { supplies: [], borrows: [], userReserveStates: {}, spokePositions: {} }
  }
  const params = new URLSearchParams({ action: 'aave-loans', chain: 'Arc', wallet: walletAddress })
  const res = await fetch(`/api/borrow?${params.toString()}`, {
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  })
  if (!res.ok) throw new Error('Aave positions unavailable.')
  const json = await res.json()
  if (!json?.success || !Array.isArray(json.supplies) || !Array.isArray(json.borrows) ||
      !json.userReserveStates || !json.spokePositions) throw new Error('Incomplete Aave positions.')
  return json
}

export async function previewAaveWithdrawal(params: { sender: string; reserveId: string; amount: string; max: boolean }) {
  const res = await fetch('/api/earn', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...params, action: 'preview-withdraw' }), signal: AbortSignal.timeout(12000),
  })
  const json = await res.json().catch(() => null)
  const preview = json?.preview
  if (!res.ok || !preview || preview.errorReason || !Number.isFinite(preview.premiumBefore) || !Number.isFinite(preview.premiumAfter) ||
      (preview.before !== null && (!Number.isFinite(preview.after) || preview.after <= 1))) {
    throw new Error(preview?.errorReason || json?.error || 'Withdrawal risk preview unavailable or unsafe.')
  }
  return preview as { before: number | null; after: number | null; premiumBefore: number; premiumAfter: number }
}

export async function requestAaveExecutionPlan(params: AaveIntent): Promise<AaveExecutionPlan> {
  const endpoint = params.action === 'supply' || params.action === 'withdraw' ? '/api/earn' : '/api/borrow'
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chain: 'Arc',
      action: params.action,
      reserveId: params.reserveId,
      sender: params.sender,
      ...(params.max ? { max: true, ...(params.amount ? { amount: params.amount } : {}) } : { amount: params.amount }),
      ...(typeof params.useAsCollateral === 'boolean' ? { useAsCollateral: params.useAsCollateral } : {}),
    }),
    signal: AbortSignal.timeout(15_000),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.success || !json?.plan) {
    throw new Error(json?.error || `Could not prepare Aave V4 ${params.action} transaction.`)
  }
  verifyAavePlan(json.plan, params)
  return json.plan
}

async function ensureArcMainnetChain(provider: any): Promise<void> {
  if (typeof provider?.request !== 'function') return
  const currentHex = await provider.request({ method: 'eth_chainId' })
  if (String(currentHex || '').toLowerCase() === ARC_MAINNET_HEX_CHAIN_ID) return
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: ARC_MAINNET_HEX_CHAIN_ID }],
    })
  } catch (err) {
    console.warn('[AaveV4] Chain switch failed:', err)
    throw new Error('Please switch your wallet to Arc Mainnet (chain ID 5042) to continue.')
  }
}

export class PreviousTransaction extends Error {
  constructor(readonly hash: Hex, readonly status: 'success' | 'reverted') {
    super('Previous transaction ' + status + ': ' + hash + '. Review your updated position before continuing.')
  }
}

export class PendingTransaction extends Error {
  constructor(readonly hash: Hex) {
    super('Confirmation pending. Do not resend. Check transaction ' + hash)
  }
}

const spokeEvents = parseAbi([
  'event Withdraw(uint256 indexed reserveId,address indexed caller,address indexed user,uint256 shares,uint256 amount)',
  'event Repay(uint256 indexed reserveId,address indexed caller,address indexed user,uint256 shares,uint256 amount,(int256,int256,uint256) premiumDelta)',
])

export function settledAaveAmount(logs: Log[], intent: AaveIntent) {
  const reserve = arcReserve(intent.reserveId)
  if (!reserve) return null
  const [spoke, id, , decimals] = reserve
  const events = parseEventLogs({ abi: spokeEvents, logs, strict: true }).filter(event =>
    event.address.toLowerCase() === spoke.toLowerCase() && event.args.reserveId === BigInt(id) &&
    event.args.user.toLowerCase() === intent.sender.toLowerCase() &&
    event.eventName === (intent.action === 'withdraw' ? 'Withdraw' : 'Repay'))
  return events.length === 1 ? formatUnits(events[0].args.amount, decimals) : null
}

export async function executeAaveAction(params: {
  provider: any
  sender: string
  action: AaveExecutionAction
  reserveId: string
  amount: string
  max?: boolean
  useAsCollateral?: boolean
  assetAddress?: string
  spokeAddress?: string
  symbol?: string
  onBroadcast?: (hash: Hex) => void
  requiresHealthPreview?: boolean
  targetHf?: number
  onStep?: (label: string) => void
}): Promise<AaveExecutionResult> {
  if (!params.provider) {
    throw new Error('Connect an EVM browser wallet to execute Aave V4 actions.')
  }
  if (!params.reserveId) {
    throw new Error('This Aave V4 market is missing its Spoke reserve identifier.')
  }

  const key = ['arcis:aave:5042', params.sender.toLowerCase(), params.reserveId, params.action].join(':')
  const publicClient = getResilientPublicClient('Arc')
  if (publicClient.chain?.id !== ARC_MAINNET_CHAIN_ID) throw new Error('Arc Mainnet RPC is required.')
  const pending = localStorage.getItem(key) as Hex | null
  if (pending) {
    const receipt = await publicClient.getTransactionReceipt({ hash: pending }).catch(() => null)
    if (!receipt) throw new PendingTransaction(pending)
    localStorage.removeItem(key)
    throw new PreviousTransaction(pending, receipt.status)
  }
  params.onStep?.('Preparing transaction…')
  const plan = await requestAaveExecutionPlan(params)

  if (plan.kind === 'insufficient_balance') {
    throw new Error(plan.reason)
  }

  await ensureArcMainnetChain(params.provider)

  const viemChain = arcMainnet
  const walletClient = createWalletClient({
    account: params.sender as Address,
    chain: viemChain,
    transport: custom(params.provider),
  })
  const totalSteps = plan.transactions.length
  let approvalTxHash: string | undefined
  let finalTxHash = ''
  let settledAmount = params.amount

  for (let i = 0; i < totalSteps; i += 1) {
    const tx = plan.transactions[i]
    const isFinal = i === totalSteps - 1
    if (isFinal && params.action === 'borrow') {
      const response = await fetch('/api/borrow', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'preview', sender: params.sender, reserveId: params.reserveId, amount: params.amount }),
        signal: AbortSignal.timeout(12000),
      })
      const { after } = await response.json()
      if (!response.ok || !Number.isFinite(after) || !params.targetHf || params.targetHf <= 1 || after < params.targetHf) {
        throw new Error('Aave could not verify your target health factor. Refresh and review the amount.')
      }
    }
    if (isFinal && params.action === 'withdraw') {
      const preview = await previewAaveWithdrawal({ ...params, max: Boolean(params.max) })
      if (params.requiresHealthPreview && preview.before === null) throw new Error('Collateral health unavailable.')
    }
    verifyAavePlan(plan, params)
    const amount = params.max ? 'MAX' : params.amount
    params.onStep?.(`${isFinal ? params.action : 'Approve'} ${amount} ${params.symbol ?? ''} · ${tx.to}`)
    const accounts = await walletClient.getAddresses()
    if (accounts[0]?.toLowerCase() !== params.sender.toLowerCase() ||
        await walletClient.getChainId() !== viemChain.id) {
      throw new Error('Wallet changed. Review the transaction again.')
    }
    const hash = await walletClient.sendTransaction({
      account: params.sender as Address,
      chain: viemChain,
      to: tx.to,
      data: tx.data,
      value: BigInt(tx.value || '0'),
    })

    try {
      localStorage.setItem(key, hash)
      if (isFinal) params.onBroadcast?.(hash)
    } catch {
      throw new PendingTransaction(hash)
    }
    params.onStep?.('Confirming on Arc Mainnet…')
    let replaced = false
    const receipt = await publicClient.waitForTransactionReceipt({
      hash, confirmations: 1,
      onReplaced: ({ reason }) => { replaced = reason !== 'repriced' },
    })
      .catch(() => { throw new PendingTransaction(hash) })
    localStorage.removeItem(key)
    if (replaced) throw new Error('Wallet replaced or canceled this transaction. Refresh your position.')
    if (receipt.status !== 'success') throw new Error('Aave transaction reverted: ' + hash)
    if (isFinal) {
      finalTxHash = receipt.transactionHash
      if (params.max) {
        const actual = settledAaveAmount(receipt.logs ?? [], params)
        if (!actual) throw new PreviousTransaction(finalTxHash as Hex, 'success')
        settledAmount = actual
      }
    }
    else approvalTxHash = receipt.transactionHash
  }

  return {
    txHash: finalTxHash,
    ...(approvalTxHash ? { approvalTxHash } : {}),
    explorerUrl: getExplorerTxUrl('Arc', finalTxHash),
    amount: settledAmount,
    action: params.action,
  }
}

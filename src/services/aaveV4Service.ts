// src/services/aaveV4Service.ts
// Client-side execution & user position helpers for Aave V4 on Arc Mainnet (chainId 5042).
// Fetches validated official AaveKit ExecutionPlan calldata from /api/earn and /api/borrow,
// then signs and broadcasts transactions sequentially through the connected EVM wallet.

import { createWalletClient, custom, type Address, type Hex } from 'viem'
import { getExplorerTxUrl } from '../config/networks/networkRegistry'
import { getResilientPublicClient } from './rpc'
import { resolveViemChainAndRpc } from './sendService'

export type AaveExecutionAction = 'supply' | 'withdraw' | 'borrow' | 'repay'

export interface AaveTxRequest {
  to: Address
  from: Address
  data: Hex
  value: string
  chainId: number
}

export type AaveExecutionPlan =
  | { kind: 'ready'; transactions: AaveTxRequest[]; reason?: string }
  | { kind: 'approval_required'; transactions: AaveTxRequest[]; reason: string }
  | { kind: 'pre_action_required'; transactions: AaveTxRequest[]; reason: string }
  | { kind: 'insufficient_balance'; required: string; available: string; reason: string }

export interface AaveUserSupply {
  id: string
  reserveId: string
  spokeName: string
  spokeAddress: string
  symbol: string
  assetAddress: string
  decimals: number
  isCollateral: boolean
  balance: number
  balanceFormatted: string
  balanceUsd: number | null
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
  debt: number
  debtFormatted: string
  debtUsd: number | null
  principal: number
  interest: number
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
  if (!walletAddress || !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) return []
  const params = new URLSearchParams({ action: 'aave-positions', chain: 'Arc', wallet: walletAddress })
  const res = await fetch(`/api/earn?${params.toString()}`, {
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  })
  if (!res.ok) return []
  const json = await res.json()
  return json?.success && Array.isArray(json.supplies) ? (json.supplies as AaveUserSupply[]) : []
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
  if (!res.ok) return { supplies: [], borrows: [], userReserveStates: {}, spokePositions: {} }
  const json = await res.json()
  return {
    supplies: json?.success && Array.isArray(json.supplies) ? (json.supplies as AaveUserSupply[]) : [],
    borrows: json?.success && Array.isArray(json.borrows) ? (json.borrows as AaveUserBorrow[]) : [],
    userReserveStates:
      json?.success && json.userReserveStates && typeof json.userReserveStates === 'object'
        ? (json.userReserveStates as Record<string, AaveUserReserveState>)
        : {},
    spokePositions:
      json?.success && json.spokePositions && typeof json.spokePositions === 'object'
        ? (json.spokePositions as Record<string, AaveSpokePosition>)
        : {},
  }
}

export async function requestAaveExecutionPlan(params: {
  action: AaveExecutionAction
  reserveId: string
  sender: string
  amount?: string
  max?: boolean
  useAsCollateral?: boolean
}): Promise<AaveExecutionPlan> {
  const endpoint = params.action === 'supply' || params.action === 'withdraw' ? '/api/earn' : '/api/borrow'
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chain: 'Arc',
      action: params.action,
      reserveId: params.reserveId,
      sender: params.sender,
      ...(params.max ? { max: true } : { amount: params.amount }),
      ...(typeof params.useAsCollateral === 'boolean' ? { useAsCollateral: params.useAsCollateral } : {}),
    }),
    signal: AbortSignal.timeout(15_000),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.success || !json?.plan) {
    throw new Error(json?.error || `Could not prepare Aave V4 ${params.action} transaction.`)
  }
  return json.plan as AaveExecutionPlan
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

export async function executeAaveAction(params: {
  provider: any
  sender: string
  action: AaveExecutionAction
  reserveId: string
  amount: string
  max?: boolean
  useAsCollateral?: boolean
  onStep?: (label: string) => void
}): Promise<AaveExecutionResult> {
  if (!params.provider) {
    throw new Error('Connect an EVM browser wallet to execute Aave V4 actions.')
  }
  if (!params.reserveId) {
    throw new Error('This Aave V4 market is missing its Spoke reserve identifier.')
  }

  params.onStep?.('Preparing transaction…')
  const plan = await requestAaveExecutionPlan({
    action: params.action,
    reserveId: params.reserveId,
    sender: params.sender,
    amount: params.amount,
    max: params.max,
    useAsCollateral: params.useAsCollateral,
  })

  if (plan.kind === 'insufficient_balance') {
    throw new Error(plan.reason)
  }

  await ensureArcMainnetChain(params.provider)

  const { viemChain } = resolveViemChainAndRpc('Arc')
  const walletClient = createWalletClient({
    account: params.sender as Address,
    chain: viemChain,
    transport: custom(params.provider),
  })
  const publicClient = getResilientPublicClient('Arc')

  const totalSteps = plan.transactions.length
  let approvalTxHash: string | undefined
  let finalTxHash = ''

  for (let i = 0; i < totalSteps; i += 1) {
    const tx = plan.transactions[i]
    if (tx.chainId !== ARC_MAINNET_CHAIN_ID) {
      throw new Error(`Unexpected chainId ${tx.chainId} in Aave V4 transaction payload.`)
    }
    const isFinal = i === totalSteps - 1
    if (!isFinal) {
      params.onStep?.(
        plan.kind === 'approval_required'
          ? `Step ${i + 1}/${totalSteps}: Approve token in wallet…`
          : `Step ${i + 1}/${totalSteps}: Confirm prerequisite transaction…`
      )
    } else {
      const verb =
        params.action === 'supply'
          ? 'Deposit'
          : params.action === 'withdraw'
            ? 'Withdraw'
            : params.action === 'borrow'
              ? 'Borrow'
              : 'Repay'
      params.onStep?.(totalSteps > 1 ? `Step ${i + 1}/${totalSteps}: Confirm ${verb}…` : `Confirm ${verb} in wallet…`)
    }

    const hash = await walletClient.sendTransaction({
      account: params.sender as Address,
      chain: viemChain,
      to: tx.to,
      data: tx.data,
      value: BigInt(tx.value || '0'),
    })

    if (!isFinal) {
      approvalTxHash = hash
      params.onStep?.('Waiting for approval confirmation…')
      await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 })
    } else {
      finalTxHash = hash
      params.onStep?.('Confirming on Arc Mainnet…')
      await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 })
    }
  }

  return {
    txHash: finalTxHash,
    ...(approvalTxHash ? { approvalTxHash } : {}),
    explorerUrl: getExplorerTxUrl('Arc', finalTxHash),
    amount: params.max ? 'MAX' : params.amount,
    action: params.action,
  }
}

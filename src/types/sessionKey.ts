// src/types/sessionKey.ts
// Data structures for Circle Modular Wallets & Autonomous Session Keys in Arcis

export type SessionActionType = 'swap' | 'deposit' | 'bridge' | 'send' | 'faucet' | 'ai_service'

export type SessionScope = 'copilot' | 'marketplace'

export interface SessionKeyConfig {
  sessionId: string
  sessionPublicKey: string
  ephemeralPrivateKey?: string
  walletAddress?: string // The owner wallet address this session is bound to
  scope?: SessionScope // 'copilot' for Ask Arco DeFi, 'marketplace' for AI Services x402
  mscaAddress?: string // Linked Circle Modular Smart Account address if connected
  delegationType?: 'msca' | 'eoa' | 'headless'
  expiresAt: number // Timestamp in ms
  maxSpendUsdc: number // Total budget cap e.g. 100 USDC
  spentUsdc: number // Total spent so far
  reservedUsdc?: number // Durable pending/signing principal held against this wallet budget
  maxPerTxUsdc: number // Single-tx threshold e.g. 25 USDC
  allowedActions: SessionActionType[]
  isActive: boolean
  autoExecute: boolean // When true, commands matching session parameters execute with zero pop-ups
  createdAt: number
}

export interface SessionTimeRemaining {
  hours: number
  minutes: number
  seconds: number
  isExpired: boolean
  formatted: string
}

export type ExecutionProgressState = 
  | 'idle'
  | 'routing'
  | 'signing'
  | 'broadcasting'
  | 'pending'
  | 'confirmed'
  | 'failed'

/** Tokens a session-key action left in the session account because the transfer to the owner did not confirm. */
export interface SessionCustody {
  /** The wallet that opened the session; only it may receive the tokens. Missing on older receipts. */
  ownerAddress?: string
  sessionAddress: string
  tokenAddress: string
  tokenSymbol: string
}

export interface InlineExecutionReceipt {
  id: string
  actionType: 'swap' | 'deposit' | 'withdraw' | 'claim' | 'bridge' | 'send' | 'faucet' | 'ai_service'
  title: string
  subtitle?: string
  status: 'SUCCESS' | 'PENDING' | 'FAILED' | 'CANCELED'
  txHash: string
  /** Set when the pending hash is only a token approval: the spend itself was never submitted. */
  pendingStage?: 'approval'
  /** Tokens still held by the session account; the card offers to move them to the owner. */
  sessionCustody?: SessionCustody
  /** A FAILED action that still spent funds on-chain (an unfinished Zap): never offered as "Try Again". */
  fundsMoved?: true
  /** Bundler operation identifier when an ERC-4337 operation is still awaiting inclusion. */
  userOpHash?: string
  /** Durable wallet-scoped budget reservation; never a signing credential. */
  reservationId?: string
  reservationWallet?: string
  explorerUrl?: string
  /** Source-chain transaction for cross-chain bridge receipts. */
  sourceTxHash?: string
  /** Destination-chain settlement transaction for cross-chain bridge receipts. */
  destTxHash?: string
  fromToken?: string
  toToken?: string
  amountIn?: number
  amountOut?: number
  /** `amountOut` is the quote, not what arrived: it may be shown, never spent by a next step. */
  isAmountOutQuoted?: true
  rate?: number
  apy?: string
  // LP Pool Deposit specific receipt fields
  poolId?: string
  poolName?: string
  lpMode?: 'zap' | 'dual'
  lpTokenSymbol?: string
  lpMinted?: string
  poolSharePct?: number
  tokenB?: string
  amountB?: number
  // LP Remove / Withdraw receipt fields
  lpBurned?: string
  receivedAmountA?: string
  receivedAmountB?: string
  withdrawnUsd?: number
  // Claim Fees / Harvest receipt fields
  claimedPools?: Array<{
    poolId: string
    poolName: string
    summary: string
    usdValue: number
    txHash?: string
  }>
  failedPools?: string[]
  totalClaimedUsd?: number
  txCount?: number
  fromChain?: string
  toChain?: string
  networkMode?: 'testnet' | 'mainnet'
  recipient?: string
  userAddress?: string
  sender?: string
  memo?: string
  gasUsdc: number
  /** Actual Arc receipt gas cost in USDC; null/undefined when it could not be verified. */
  actualGasUsdc?: number | null
  /** Exact Base-fee component of actualGasUsdc (gasUsed × block baseFeePerGas) — ArcScan's split. */
  baseFeeUsdc?: string | null
  /** Exact Priority-tip component of actualGasUsdc (total − base) — ArcScan's split. */
  priorityFeeUsdc?: string | null
  settlementLatencyMs: number
  timestamp: number
  errorMessage?: string
}

// Data structures for x402 AI Services Marketplace & Arcis AI Copilot
import type {
  ServiceCategory,
  ServiceManifest,
  PricingModel,
  X402PaymentRequirements,
  X402PaymentSignaturePayload,
  PaymentReceipt,
  ProviderLedger,
  ServiceHealth,
  X402ExecutionReceipt,
} from './x402.js'
import type { SupportedBridgeToken } from './bridge.js'

export type {
  ServiceCategory,
  ServiceManifest,
  PricingModel,
  X402PaymentRequirements,
  X402PaymentSignaturePayload,
  PaymentReceipt,
  ProviderLedger,
  ServiceHealth,
  X402ExecutionReceipt,
}

// Backward compatibility alias: legacy code referring to x402Service now refers to ServiceManifest
export type x402Service = ServiceManifest

export interface ServiceInputParameter {
  name: string
  label: string
  type: 'string' | 'number' | 'select' | 'boolean'
  defaultValue: string | number | boolean
  options?: { label: string; value: string | number }[]
  description: string
  required?: boolean
}

/** @deprecated Use X402PaymentRequirements instead */
export interface x402PaymentChallenge {
  statusCode: 402
  paymentRequired: true
  token: 'USDC'
  recipient: string
  amountUsdc: number
  amountUnits: string // in 6 decimals wei string
  scheme: string
  chainId: number
  nonce: string
  validUntil: number
}

export interface SwapPrefillIntent {
  fromToken?: string
  toToken?: string
  amount?: string
  chainKey?: string
}

export interface PoolsPrefillIntent {
  subTab: 'earn' | 'borrow'
  targetId?: string
  protocol?: string
  asset?: string
  /** Fills the window's one amount field: a loan is sized by its collateral, so with `borrow` this is collateral. */
  amount?: string
  /** Collateral token of `amount` when the mode is `borrow`. Without it the amount is not filled in. */
  collateral?: string
  mode?: 'deposit' | 'withdraw' | 'borrow' | 'repay'
}

/** A Gateway card's request, filled into the Unified Balance deposit form or the Send form in Gateway mode. */
export interface GatewayPrefillIntent {
  action: 'deposit' | 'spend'
  /** The mode the card was written for; another mode ignores it. */
  networkMode: 'testnet' | 'mainnet'
  /** Deposit: the network the USDC leaves. Spend: the network it arrives on. */
  chainKey: string
  amount?: string
  recipient?: string
  /** The recipient is the wallet that was connected when the card was written; another wallet must not use it. */
  toOwnWallet?: boolean
}

/** One click on a card; the form that applies it reports back, so it is never applied twice. */
export type GatewayPrefill = GatewayPrefillIntent & { nonce: number }

/** An EURC, WETH or cirBTC bridge asked for in Ask Arco, filled into the Bridge form in direct mode. */
export interface BridgePrefillIntent {
  /** The mode the card was written for; another mode ignores it. */
  networkMode: 'testnet' | 'mainnet'
  /** `ETH` is native ETH, which the Bridge tab wraps first; it arrives as WETH. */
  token: Exclude<SupportedBridgeToken, 'USDC'>
  sourceChain: string
  destChain: string
  amount?: string
  /** Left out for the user's own wallet. */
  recipient?: string
}

export type BridgePrefill = BridgePrefillIntent & { nonce: number }

/** One transfer of an Ask Arco list, filled into the Send form in wallet mode. */
export interface SendPrefillIntent {
  /** The mode the card was written for; another mode ignores it. */
  networkMode: 'testnet' | 'mainnet'
  chainKey: string
  token: string
  amount: string
  recipient: string
}

export type SendPrefill = SendPrefillIntent & { nonce: number }

export interface TabNavigationOptions {
  chainKey?: string
  swapPrefill?: SwapPrefillIntent
  poolsPrefill?: PoolsPrefillIntent
  gatewayPrefill?: GatewayPrefillIntent
  bridgePrefill?: BridgePrefillIntent
  sendPrefill?: SendPrefillIntent
}

export interface ActionableSignalPayload {
  type: 'swap' | 'arbitrage' | 'deposit' | 'navigate'
  title: string
  badgeText: string
  details: {
    fromToken?: string
    toToken?: string
    amountIn?: number
    estimatedOut?: number
    poolAddress?: string
    spreadPct?: number
    estimatedProfitUsdc?: number
    priceImpactPct?: number
    targetChain?: string
    navTab?: string
    [key: string]: any
  }
}

// Backward compatibility alias: legacy code referring to x402ExecutionResult
export type x402ExecutionResult = X402ExecutionReceipt & {
  txHash?: string
  blockNumber?: number
  challenge?: x402PaymentChallenge
  authProof?: {
    signature: string
    payerAddress: string
    timestamp: number
  }
  executionMode?: 'onchain_verified' | 'session_autonomous' | 'gateway_batched'
}


export interface ProviderStats {
  totalCallsServed: number
  totalUsdcEarned: number
  unclaimedEarningsUsdc: number
  activeServicesCount: number
}

export interface CopilotStepLog {
  stepNumber: number
  serviceId: string
  serviceName: string
  status: 'pending' | 'executing' | 'completed' | 'failed'
  costUsdc: number
  durationMs: number
  detail: string
  resultSummary?: string
}

export type CopilotActionType =
  | 'trade'
  | 'zap'
  | 'view_pool'
  | 'code'
  | 'faucet'
  | 'bridge'
  | 'send'
  | 'ai-services'
  | 'marketplace'
  | 'interactive_swap'
  | 'interactive_deposit'
  | 'interactive_lp_deposit'
  | 'interactive_lp_remove'
  | 'interactive_vault_withdraw'
  | 'interactive_claim_fees'
  | 'interactive_bridge'
  | 'interactive_send'
  | 'interactive_earn_preview'
  | 'interactive_borrow_preview'
  /** Opens the Unified Balance or Send tab with the form filled in; not `interactive_`, so no session is asked for. */
  | 'gateway_preview'
  /** Opens the Bridge tab filled in, for the tokens the USDC bridge card does not carry. */
  | 'bridge_preview'
  /** Several transfers, one Send form each. It cannot run in the chat, so its name has no "send". */
  | 'transfer_list'
  | 'configure_session'
  | 'unsupported_bridge'
  | 'paid_report'
  /** Only a button: the app changes its network mode, no wallet request is made. */
  | 'switch_network'
  /** The next step of a message with several: its button only prepares that step's own card. */
  | 'next_step'

/** The measurement a paid report buys; it is all the hook needs to run the call after approval. */
export type PaidReportRequest =
  | { kind: 'portfolio'; address: string }
  | { kind: 'arbitrage' }
  | { kind: 'gateway-flow'; timeWindow: '1h' | '24h' | '7d' }

/** `data` of a `paid_report` card. Nothing is requested or charged while `choice` is unset. */
export interface PaidReportOffer {
  request: PaidReportRequest
  serviceName: string
  priceUsdc: number
  payerKind: 'session_eoa' | 'external_eoa' | 'ucw_eoa'
  payerAddress: string
  /** The user's own words, answered for free when they choose the summary. */
  question: string
  freeSummary: boolean
  choice?: 'buy' | 'free' | 'dismiss'
}

/** `data` of a `next_step` card. */
export interface NextStepOffer {
  number: number
  total: number
  /** The user's own words for this step. */
  text: string
  /** What the confirmed step brought, when this step spends it. */
  received?: string
}

export interface CopilotClaimablePoolItem {
  poolId: string
  poolName: string
  poolAddress: string
  isVault: boolean
  tokenA: string
  tokenB?: string
  feeADecimal: string
  feeBDecimal?: string
  feeARaw: string
  feeBRaw?: string
  estimatedUsd: number
}

export interface CopilotActionPayload {
  /** Unsubmitted transaction identity; revisions never inherit a different action's draft. */
  draftId?: string
  revision?: number
  type: CopilotActionType
  title: string
  data?: {
    fromToken?: string
    toToken?: string
    tokenSymbol?: string
    recipient?: string
    memo?: string
    amount?: number
    /** Canonical Ask Arco tolerance, e.g. 10 bps = 0.1%. */
    slippageBps?: number
    /** Legacy chat percentage only; new drafts emit slippageBps. */
    slippage?: number
    estimatedOut?: number | string
    /** New quotes emit an exact decimal string; legacy numeric cards require a new quote. */
    minReceived?: string | number
    rate?: number
    fromChain?: string
    toChain?: string
    apy?: string
    estimatedYieldUsdcYearly?: number
    // LP Pool Deposit specific fields
    poolId?: string
    poolName?: string
    poolAddress?: string
    lpMode?: 'zap' | 'dual'
    tokenA?: string
    tokenB?: string
    amountA?: number
    amountB?: number
    amountADecimal?: string
    amountBDecimal?: string
    autoMatchCounter?: boolean
    anchorSide?: 'A' | 'B'
    lpTokenSymbol?: string
    estimatedLpOut?: string
    minLpShares?: string
    minLpSharesRaw?: string
    poolSharePct?: number
    feeTierPercent?: number
    impermanentLossRisk?: string
    donationPct?: number
    // LP Remove specific fields
    removeMode?: 'percent' | 'lp' | 'usd'
    removePercent?: number
    lpAmount?: number
    lpAmountDecimal?: string
    lpAmountRaw?: string
    userLpBalanceDecimal?: string
    estimatedOutA?: string
    estimatedOutB?: string
    minOutA?: string
    minOutB?: string
    minOutARaw?: string
    minOutBRaw?: string
    estimatedWithdrawUsd?: number
    // Claim Fees / Harvest specific fields
    claimScope?: 'all' | 'single'
    claimPools?: CopilotClaimablePoolItem[]
    totalClaimableUsd?: number
    [key: string]: any
  }
}

import type { InlineExecutionReceipt, ExecutionProgressState } from './sessionKey.js'

export interface CopilotMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  timestamp: number
  steps?: CopilotStepLog[]
  totalCostUsdc?: number
  actionPayload?: CopilotActionPayload
  receipt?: InlineExecutionReceipt
  executionState?: ExecutionProgressState
  isExecutingInline?: boolean
  isStreaming?: boolean
  /** True for non-action validation replies to an invalid correction that leave the prior draft editable. */
  preservesActiveDraft?: boolean
  /** Set when the card heading should be shown in Turkish. */
  language?: 'tr'
}

export interface MarketplaceStats {
  totalCallsProcessed: number
  totalVolumeUsdc: number
  totalYieldGeneratedUsdc: number
  averageResponseTimeMs: number
  activeServicesCount: number
  savedSubscriptionCostUsd: number
}

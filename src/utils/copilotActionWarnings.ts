// src/utils/copilotActionWarnings.ts
// ARC-025: the copilot action card is the only confirmation screen before a session key signs, and
// it used to show nothing about *who* is being paid or *how much of the balance* is leaving. These
// helpers are the single owner of that judgement so the card stays a thin renderer:
//
//   * a recipient that is not in the saved list is called out (adversarially crafted address or a
//     prompt-injected "send to …"),
//   * a transfer of more than half of the available balance is called out,
//   * a swap whose tolerance is wider than the 1% caution line is called out.
//
// They are pure and dependency-light (localStorage helper aside, whose reader is injected) so the
// thresholds can be tested without a DOM.

import { areAddressesEqual } from './recentRecipients'

export type CopilotActionWarningCode =
  | 'new-recipient'
  | 'large-share-of-balance'
  | 'large-share-of-balance-b'
  | 'high-slippage'
  | 'lp-imbalance'
  | 'gateway-blocked'
  | 'bridge-blocked'
  | 'list-blocked'

export interface CopilotActionWarning {
  code: CopilotActionWarningCode
  message: string
}

/** Above this share of the available balance the card warns before signing. */
export const LARGE_SHARE_THRESHOLD = 0.5

/** Above this tolerance (1%) the card warns; the swap cap is 2%, so this is the caution line. */
export const HIGH_SLIPPAGE_BPS = 100

const TOKEN_ALIASES: Record<string, string> = {
  USDC: 'USDC',
  EURC: 'EURC',
  WETH: 'WETH',
  CIRBTC: 'cirBTC',
  BTC: 'cirBTC',
}

/** Maps a chat-supplied symbol onto the balance keys the portfolio snapshot uses. */
export function warningTokenKey(symbol: string | undefined | null): string | null {
  const raw = String(symbol ?? '').trim()
  if (!raw) return null
  return TOKEN_ALIASES[raw.toUpperCase()] ?? raw
}

/** A balance map exactly as the card receives it (portfolio liquid fields). */
export interface CopilotAvailableBalances {
  USDC?: number
  EURC?: number
  WETH?: number
  cirBTC?: number
}

export function availableBalanceFor(
  balances: CopilotAvailableBalances | null | undefined,
  symbol: string | undefined | null
): number | null {
  const key = warningTokenKey(symbol)
  if (!key || !balances) return null
  const value = (balances as Record<string, number | undefined>)[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * True when the recipient has never been used from this browser. An empty saved list means every
 * address is new — which is exactly what the user should be told before signing.
 */
export function isFirstTimeRecipient(
  recipient: string | undefined | null,
  savedAddresses: readonly string[]
): boolean {
  const target = String(recipient ?? '').trim()
  if (!target) return false
  return !savedAddresses.some((address) => areAddressesEqual(address, target))
}

export function newRecipientWarning(
  recipient: string | undefined | null,
  savedAddresses: readonly string[]
): CopilotActionWarning | null {
  if (!isFirstTimeRecipient(recipient, savedAddresses)) return null
  return {
    code: 'new-recipient',
    message:
      'First transfer to this address — it is not one of your recent recipients. Check every character before confirming.',
  }
}

export function largeShareWarning(
  amount: number | undefined | null,
  available: number | null | undefined,
  symbol: string | undefined | null
): CopilotActionWarning | null {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return null
  if (typeof available !== 'number' || !Number.isFinite(available) || available <= 0) return null
  if (amount / available <= LARGE_SHARE_THRESHOLD) return null

  if (amount > available) {
    return {
      code: 'large-share-of-balance',
      message: `This is more than your ${warningTokenKey(symbol) ?? ''} balance.`,
    }
  }

  const percent = Math.round((amount / available) * 100)
  return {
    code: 'large-share-of-balance',
    message: `This moves about ${percent}% of your ${warningTokenKey(symbol) ?? ''} balance.`,
  }
}

export function highSlippageWarning(slippageBps: number | null | undefined): CopilotActionWarning | null {
  if (typeof slippageBps !== 'number' || !Number.isInteger(slippageBps)) return null
  if (slippageBps <= HIGH_SLIPPAGE_BPS) return null
  return {
    code: 'high-slippage',
    message: `Slippage tolerance is ${slippageBps / 100}% — above the ${HIGH_SLIPPAGE_BPS / 100}% caution line. The pool may move against you.`,
  }
}

export interface SendWarningInput {
  amount?: number
  tokenSymbol?: string
  recipient?: string
  savedAddresses?: readonly string[]
  balances?: CopilotAvailableBalances | null
}

export function sendActionWarnings(input: SendWarningInput): CopilotActionWarning[] {
  const warnings: CopilotActionWarning[] = []
  const recipient = newRecipientWarning(input.recipient, input.savedAddresses ?? [])
  if (recipient) warnings.push(recipient)
  const large = largeShareWarning(
    input.amount,
    availableBalanceFor(input.balances, input.tokenSymbol || 'USDC'),
    input.tokenSymbol || 'USDC'
  )
  if (large) warnings.push(large)
  return warnings
}

/** A bridge that pays someone else needs the same first-time-recipient check as a transfer. */
export function bridgeActionWarnings(input: {
  recipient?: string
  savedAddresses?: readonly string[]
  amount?: number
  balances?: CopilotAvailableBalances | null
}): CopilotActionWarning[] {
  const recipient = newRecipientWarning(input.recipient, input.savedAddresses ?? [])
  const large = largeShareWarning(input.amount, availableBalanceFor(input.balances, 'USDC'), 'USDC')
  return [recipient, large].filter((warning): warning is CopilotActionWarning => warning !== null)
}

export interface SwapWarningInput {
  amount?: number
  fromToken?: string
  slippageBps?: number | null
  balances?: CopilotAvailableBalances | null
}

export function swapActionWarnings(input: SwapWarningInput): CopilotActionWarning[] {
  const warnings: CopilotActionWarning[] = []
  const slippage = highSlippageWarning(input.slippageBps)
  if (slippage) warnings.push(slippage)
  const large = largeShareWarning(
    input.amount,
    availableBalanceFor(input.balances, input.fromToken || 'USDC'),
    input.fromToken || 'USDC'
  )
  if (large) warnings.push(large)
  return warnings
}

export function depositActionWarnings(input: {
  amount?: number
  balances?: CopilotAvailableBalances | null
}): CopilotActionWarning[] {
  const large = largeShareWarning(input.amount, availableBalanceFor(input.balances, 'USDC'), 'USDC')
  return large ? [large] : []
}

export interface LpDepositWarningInput {
  lpMode?: 'zap' | 'dual'
  tokenA?: string
  tokenB?: string
  amountA?: number
  amountB?: number
  slippageBps?: number | null
  donationPct?: number | null
  balances?: CopilotAvailableBalances | null
}

export function lpDepositActionWarnings(input: LpDepositWarningInput): CopilotActionWarning[] {
  const warnings: CopilotActionWarning[] = []
  const slippage = highSlippageWarning(input.slippageBps)
  if (slippage) warnings.push(slippage)

  const tokA = input.tokenA || 'USDC'
  const largeA = largeShareWarning(input.amountA, availableBalanceFor(input.balances, tokA), tokA)
  if (largeA) warnings.push(largeA)

  if (input.lpMode === 'dual' && input.tokenB && typeof input.amountB === 'number' && input.amountB > 0) {
    const largeB = largeShareWarning(input.amountB, availableBalanceFor(input.balances, input.tokenB), input.tokenB)
    if (largeB) {
      warnings.push({ ...largeB, code: 'large-share-of-balance-b' })
    }
  }

  if (typeof input.donationPct === 'number' && Number.isFinite(input.donationPct) && input.donationPct >= 1) {
    warnings.push({
      code: 'lp-imbalance',
      message: `Dual amounts are slightly off the live pool ratio (~${input.donationPct.toFixed(1)}% imbalance). Rebalancing avoids excess value going to existing LPs.`,
    })
  }

  return warnings
}

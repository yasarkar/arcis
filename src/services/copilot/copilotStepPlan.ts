// Checks a message with several steps before its first card opens, and turns the receipt of one step into the
// command of the next. It prepares no card and signs nothing: each step goes through the ordinary command path.
import { COPILOT_SEND_DECIMALS } from '../../config/copilotTokens'
import { findNetworkKey, getActiveArcKey, getNetwork, type NetworkMode } from '../../config/networks/networkRegistry'
import type { CopilotActionPayload } from '../../types/marketplace'
import type { InlineExecutionReceipt } from '../../types/sessionKey'
import { areAddressesEqual } from '../../utils/recentRecipients'
import { numberToExactDecimal } from '../../utils/copilotAmount'
import { copilotInstructionText, refuseMemoForCircleWallet } from '../../utils/copilotIntent'
import { parseBalanceShare, stripBalanceShare } from '../../utils/copilotPhrasing'
import { readRecipientNames } from '../../utils/copilotRecipients'
import { carriedAmount, carriedPercent, fillCopilotStep, MAX_COPILOT_STEPS, namesNetwork, type CopilotStep } from '../../utils/copilotSteps'
import { parseLocalIntentFallback, prepareTransferList } from '../llmService'
import { isCopilotActionAllowedInMode } from './copilotCommon'

/** Cards whose button runs in the chat, so their receipt shows when the next step may follow. */
const RUNS_IN_CHAT = new Set(['interactive_send', 'interactive_swap', 'interactive_deposit', 'interactive_bridge', 'interactive_vault_withdraw', 'interactive_lp_deposit', 'interactive_lp_remove', 'interactive_claim_fees'])

/** What a step leaves in the wallet: the token, and the network that holds it. */
interface StepOutput {
  token: string
  chainKey: string
}

const chainKeyOf = (name: unknown, mode: NetworkMode) => findNetworkKey(String(name || ''), mode) || getActiveArcKey(mode)

function outputOf(payload: CopilotActionPayload, wallet: string | undefined, mode: NetworkMode): StepOutput | undefined {
  const data = payload.data || {}
  if (data.recipient && !(wallet && areAddressesEqual(data.recipient, wallet))) return undefined
  if (payload.type === 'interactive_swap') return { token: String(data.toToken), chainKey: chainKeyOf(data.chain, mode) }
  if (payload.type === 'interactive_bridge') return { token: 'USDC', chainKey: chainKeyOf(data.toChain, mode) }
  if (payload.type === 'interactive_vault_withdraw') return { token: 'USDC', chainKey: getActiveArcKey(mode) }
  return undefined
}

/** The token and the network a card spends from. */
function spentBy(payload: CopilotActionPayload, mode: NetworkMode): { tokens: string[]; chainKey: string } {
  const data = payload.data || {}
  const arc = getActiveArcKey(mode)
  switch (payload.type) {
    case 'interactive_send': return { tokens: [String(data.tokenSymbol || 'USDC')], chainKey: chainKeyOf(data.chain, mode) }
    case 'interactive_swap': return { tokens: [String(data.fromToken)], chainKey: chainKeyOf(data.chain, mode) }
    case 'interactive_bridge': return { tokens: ['USDC'], chainKey: chainKeyOf(data.fromChain, mode) }
    case 'bridge_preview': return { tokens: [String(data.tokenSymbol)], chainKey: String(data.fromKey) }
    case 'gateway_preview': return { tokens: ['USDC'], chainKey: String(data.chainKey || arc) }
    case 'interactive_lp_deposit': return { tokens: [...(data.amountA ? [String(data.tokenA)] : []), ...(data.amountB ? [String(data.tokenB)] : [])], chainKey: arc }
    case 'interactive_earn_preview': return { tokens: [String(data.asset)], chainKey: arc }
    default: return { tokens: ['USDC'], chainKey: arc }
  }
}

const nameOf = (chainKey: string) => getNetwork(chainKey)?.name || chainKey
/** The user's own words inside a reply: they are shown, never read as markup. */
export const quoteStep = (text: string) => text.replace(/[<>&]/g, ' ').replace(/\s+/g, ' ').trim()

/** Every step is read once, with 1 as a stand-in for an amount that is not known yet. A step that fails stops them all. */
export function checkCopilotSteps(steps: CopilotStep[], wallet: string | undefined, mode: NetworkMode, authSource?: 'passkey' | 'ucw' | 'evm' | null): { ok: true } | { ok: false; message: string } {
  const arc = getActiveArcKey(mode)
  if (steps.length > MAX_COPILOT_STEPS) {
    return { ok: false, message: `<strong>This request has too many steps.</strong>\n\nNothing was prepared. Write at most ${MAX_COPILOT_STEPS} steps in one message.` }
  }
  let output: StepOutput | undefined
  /** Where the money is after a bridge; Arc, unless a step moved it. */
  let place: string = arc
  for (const [index, step] of steps.entries()) {
    const number = index + 1
    const carried = index > 0 ? carriedPercent(step) : undefined
    const isElsewhere = place !== arc
    if (isElsewhere && carried === undefined && !namesNetwork(step)) {
      return { ok: false, message: `<strong>On which network is step ${number}?</strong>\n\nNothing was prepared. The step before it moves your funds to ${nameOf(place)}. Write the network in that step too, e.g. "on Base" / "Base ağında".` }
    }
    if (carried !== undefined && !output) {
      return { ok: false, message: `<strong>Step ${number} needs an amount.</strong>\n\nNothing was prepared. The step before it does not bring one token that this step could spend. Write the amount and the token in step ${number}.` }
    }
    const text = carried !== undefined && output ? fillCopilotStep(step, '1', output.token, output.chainKey === arc ? undefined : nameOf(output.chainKey)) : step.text
    const result = refuseMemoForCircleWallet(readStep(text, wallet, mode), authSource)
    const payload = result.actionPayload
    if (!payload || payload.type === 'unsupported_bridge') {
      return { ok: false, message: `<strong>Step ${number} cannot be prepared, so no step was started.</strong>\n\n${result.message}` }
    }
    if (carried !== undefined && output) {
      const spent = spentBy(payload, mode)
      if (payload.type === 'transfer_list' || spent.tokens.length !== 1 || spent.tokens[0] !== output.token || spent.chainKey !== output.chainKey) {
        return { ok: false, message: `<strong>Step ${number} does not fit the step before it.</strong>\n\nNothing was prepared. The step before it brings ${output.token} on ${nameOf(output.chainKey)}. Write step ${number} with its own amount and token.` }
      }
    }
    if (index < steps.length - 1 && !(RUNS_IN_CHAT.has(payload.type) && isCopilotActionAllowedInMode(payload.type, mode))) {
      return { ok: false, message: `<strong>Step ${number} is signed in another tab.</strong>\n\nNothing was prepared, because Ask Arco cannot see there when it is finished. Write that step on its own first, then the next one.` }
    }
    output = outputOf(payload, wallet, mode)
    if (payload.type === 'interactive_bridge') place = chainKeyOf(payload.data?.toChain, mode)
  }
  return { ok: true }
}

function readStep(text: string, wallet: string | undefined, mode: NetworkMode): { message: string; actionPayload?: CopilotActionPayload } {
  const prompt = readRecipientNames(text).text
  const list = prepareTransferList(prompt, wallet, undefined, mode)
  if (list) return list
  const read = parseLocalIntentFallback(prompt, wallet, undefined, undefined, undefined, undefined, mode)
  const instruction = copilotInstructionText(prompt)
  if (read.actionPayload || parseBalanceShare(instruction) === undefined) return read
  // "USDC'min yarısını …": the balance is read when the card opens; here only the rest of the sentence is checked.
  return parseLocalIntentFallback(stripBalanceShare(instruction).text, wallet, undefined, undefined, undefined, undefined, mode, { status: 'valid', decimal: '1', amount: 1 })
}

export type NextCopilotStep =
  | { ok: true; prompt: string; received?: string }
  | { ok: false; message: string }

/** The command of the next step, sized by what the confirmed step really brought. Never by its quote. */
export function nextCopilotStep(step: CopilotStep, number: number, payload: CopilotActionPayload, receipt: InlineExecutionReceipt, wallet: string | undefined, mode: NetworkMode): NextCopilotStep {
  const stopped = (reason: string): NextCopilotStep => ({
    ok: false,
    message: `<strong>Step ${number} was not prepared.</strong>\n\n${reason}\n\nWhen you are ready, write this step again with its amount: "${quoteStep(step.text)}"`,
  })
  if (receipt.sessionCustody) return stopped('The tokens are still in your session account. First move them to your wallet with the button on the receipt.')
  if (receipt.status === 'PENDING') return stopped('The step before it was submitted but is not confirmed yet. Wait until its card shows it as confirmed.')
  const percent = carriedPercent(step)
  if (percent === undefined) return { ok: true, prompt: step.text }
  const output = outputOf(payload, wallet, mode)
  const measured = payload.type === 'interactive_vault_withdraw' ? receipt.receivedAmountA : !receipt.isAmountOutQuoted && receipt.amountOut && numberToExactDecimal(receipt.amountOut)
  const amount = output && measured ? carriedAmount(measured, percent, COPILOT_SEND_DECIMALS[output.token]) : undefined
  if (!output || !amount) return stopped('The amount that arrived could not be read, so it was not guessed.')
  const arc = getActiveArcKey(mode)
  return {
    ok: true,
    prompt: fillCopilotStep(step, amount, output.token, output.chainKey === arc ? undefined : nameOf(output.chainKey)),
    received: `${numberToExactDecimal(Number(amount))} ${output.token}`,
  }
}

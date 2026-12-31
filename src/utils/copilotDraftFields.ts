// What a message may change on an open Ask Arco card. A field the card does not have is refused by name:
// the draft must never come back as "updated" while part of the message was ignored.
import { getActiveArcKey, type NetworkMode } from '../config/networks/networkRegistry.js'
import type { CopilotActionPayload } from '../types/marketplace.js'
import { readSlippage } from './copilotAmount.js'
import { mentionsEnsName } from './copilotChainNames.js'
import { scanCopilotChains } from './copilotChains.js'
import { copilotActionIntent, copilotInstructionText, extractCopilotMemo, foldTurkish, type TransactionIntent } from './copilotIntent.js'
import { isMemoRemoval } from './copilotMemo.js'
import { isSwapReverse, parseBalanceShare } from './copilotPhrasing.js'

export type DraftField = 'amount' | 'share' | 'token' | 'network' | 'recipient' | 'memo' | 'slippage' | 'pool' | 'direction' | 'lpAmount'

const EDITABLE_DRAFT_FIELDS: Record<TransactionIntent, { fields: DraftField[]; examples: string }> = {
  send: { fields: ['amount', 'share', 'token', 'network', 'recipient', 'memo'], examples: '"make it 25" / "25 yap", "make it EURC" / "EURC yap", "change network to Base" / "Base ağı olsun", "memo: rent" / "not: kira"' },
  swap: { fields: ['amount', 'share', 'token', 'network', 'slippage', 'direction'], examples: '"make it 25" / "25 yap", "make it half" / "yarısı olsun", "make it WETH" / "WETH olsun", "change slippage to 1%" / "kayma %1 olsun"' },
  bridge: { fields: ['amount', 'share', 'token', 'network', 'recipient'], examples: '"make it 25" / "25 yap", "make it all" / "hepsi olsun", "make it EURC" / "EURC yap", "make it Arbitrum" / "Arbitrum olsun"' },
  deposit: { fields: ['amount', 'share'], examples: '"make it 25" / "25 yap", "make it all" / "hepsi olsun"' },
  lp_deposit: { fields: ['amount', 'pool', 'slippage'], examples: '"make it 25" / "25 yap", "change slippage to 1%" / "kayma %1 olsun"' },
  lp_remove: { fields: ['amount', 'lpAmount', 'share', 'pool', 'slippage'], examples: '"make it 25%" / "%25 yap", "make it all" / "hepsi olsun", "change slippage to 1%" / "kayma %1 olsun"' },
  vault_withdraw: { fields: ['amount', 'share', 'slippage'], examples: '"make it 30 USDC" / "30 USDC yap", "make it 50%" / "%50 yap", "make it all" / "hepsi olsun"' },
  gateway_deposit: { fields: ['amount', 'network'], examples: '"make it 25" / "25 yap", "change network to Base" / "Base ağı olsun"' },
  gateway_spend: { fields: ['amount', 'network', 'recipient'], examples: '"make it 25" / "25 yap", "change network to Base" / "Base ağı olsun", "change recipient to 0x..." / "alıcı 0x... olsun"' },
  claim_fees: { fields: ['pool'], examples: '"only USDC/EURC" / "sadece USDC/EURC olsun", "make it all" / "hepsi olsun"' },
}

const FIELD_NAMES: Partial<Record<DraftField, string>> = {
  share: 'a share of a balance / bakiye oranı',
  network: 'a network / ağ',
  recipient: 'a recipient / alıcı',
  memo: 'a memo / not',
  slippage: 'slippage / kayma',
  direction: 'a direction / yön',
  lpAmount: 'an LP token amount / LP token tutarı',
}

/** Asks which field to change, with sentences that work for this card. */
export function draftFieldGuidance(draft: CopilotActionPayload): { message: string } {
  const intent = copilotActionIntent(draft)
  const examples = intent ? `<br/><br/>${EDITABLE_DRAFT_FIELDS[intent].examples}` : ''
  return { message: `Please specify the draft field to change / Değiştirilecek alanı açıkça belirtin.${examples}` }
}

/** Refuses a correction that names a field this card does not have, e.g. a memo for a swap. */
export function uneditableFieldGuidance(
  prompt: string,
  networkMode: NetworkMode,
  draft: CopilotActionPayload,
  walletAddress?: string
): { message: string } | undefined {
  const intent = copilotActionIntent(draft)
  if (!intent) return undefined
  const instruction = copilotInstructionText(prompt)
  const addresses = instruction.match(/(?<![\p{L}\d])0x[a-z0-9]+/giu) || []
  const named: DraftField[] = []
  if (extractCopilotMemo(prompt) || isMemoRemoval(prompt)) named.push('memo')
  if (mentionsEnsName(instruction) || addresses.some((address) => address.toLowerCase() !== walletAddress?.toLowerCase())) named.push('recipient')
  if (readSlippage(instruction).status !== 'missing') named.push('slippage')
  // "hepsi" on a claim card means every pool, not a share.
  if (intent !== 'claim_fees' && parseBalanceShare(instruction) !== undefined) named.push('share')
  if (isSwapReverse(foldTurkish(instruction))) named.push('direction')
  if (/\d\s*lp(?![a-z])/.test(foldTurkish(instruction))) named.push('lpAmount')
  if (scanCopilotChains(prompt, networkMode, 'swap').mentions.some((m) => m.role !== 'replaced' && m.key !== getActiveArcKey(networkMode))) {
    named.push('network')
  }
  const { fields, examples } = EDITABLE_DRAFT_FIELDS[intent]
  const missing = named.find((field) => !fields.includes(field))
  if (!missing) return undefined
  return {
    message: `<strong>This card does not have ${FIELD_NAMES[missing]}.</strong><br/><br/>Nothing was changed. You can write / Şunları yazabilirsiniz: ${examples}.`,
  }
}

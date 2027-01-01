import type { CopilotActionPayload, CopilotMessage } from '../types/marketplace.js'
import { findChainNames, foldChainText, mentionsEnsName } from './copilotChainNames.js'
import { readCopilotAppCommand, type CopilotAppCommand } from './copilotAppCommands.js'
import { readContactCommand } from './copilotContacts.js'
import { readGatewayRequest } from './copilotGateway.js'
import { movesBetweenLenders, readLendingRequest } from './copilotLending.js'
import { isMemoOnly, isMemoRemoval, isMemoWithoutText, withoutMemo } from './copilotMemo.js'
import { isDraftResize, isSwapReverse, movesBetweenVaultAndPool, parseBalanceShare, toImperative } from './copilotPhrasing.js'
import { isLpPoolPrompt, resolveCopilotLpPoolFromPrompt } from './copilotPoolParser.js'
import { readUnsupportedTerm, UNSUPPORTED_TERM_REPLIES } from './copilotTerms.js'
import { unreadCommandGuidance } from './copilotUnreadCommand.js'

export { copilotMemoTail, extractCopilotMemo, isMemoOnly } from './copilotMemo.js'

export type TransactionIntent = 'send' | 'swap' | 'deposit' | 'lp_deposit' | 'lp_remove' | 'claim_fees' | 'bridge' | 'vault_withdraw' | 'gateway_deposit' | 'gateway_spend'
export type CopilotIntent =
  | { kind: 'cancel' | 'ambiguous'; message: string }
  /** `question`: nothing to execute, so the assistant may answer it; the message is the offline reply. */
  | { kind: 'read-only'; message: string; question?: true }
  | { kind: 'command'; action: TransactionIntent }
  | { kind: 'correction' }
  /** `question`: asks about the portfolio, so it is answered for free and never offered as a paid report. */
  | { kind: 'other'; question?: true }
  /** Opens a tab, offers a network switch or shows the balance. It moves no funds and leaves an open card alone. */
  | { kind: 'app'; command: CopilotAppCommand }

const NO_ACTION = 'No transaction prepared / İşlem hazırlanmadı.'

/** Single allowlist controlling which Copilot actions may execute in each network mode. */
export function isCopilotActionAllowedInMode(
  actionType: string | undefined,
  networkMode: 'testnet' | 'mainnet'
): boolean {
  if (!actionType) return false
  if (networkMode === 'testnet') return true
  return (
    actionType === 'interactive_bridge' ||
    actionType === 'bridge' ||
    actionType === 'interactive_send' ||
    actionType === 'send' ||
    actionType === 'interactive_swap' ||
    actionType === 'swap' ||
    actionType === 'trade'
  )
}

/** Memo text is data, not a second instruction. Turkish "not" requires an explicit delimiter. */
export function copilotInstructionText(prompt: string): string {
  return toImperative(withoutMemo(prompt))
}

/**
 * True when the instruction asks to claim/harvest accrued pool fees or vault yield
 * (e.g. "claim all fees", "harvest all", "tüm fee'leri topla", "ücretleri topla").
 * Never hijacks faucet claims ("claim faucet", "claim 1000 USDC").
 */
export function isClaimFeesPrompt(instructionText: string): boolean {
  const lower = instructionText
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ç/g, 'c')

  if (/\b(?:faucet|musluk|testnet\s+usdc)\b/.test(lower)) return false

  const hasClaimVerb =
    /\b(?:claim|harvest|collect|topla[a-z]*|hasat|cek[a-z]*|al)\b/.test(lower)
  const hasRewardNoun =
    /\b(?:fee[a-z']*s?|ucret[a-z]*|reward[a-z]*|odul[a-z]*|yield[a-z]*|getiri[a-z]*|kazanc[a-z]*|earning[a-z]*|accrued|birikmis|pending)\b/.test(lower)

  if (hasClaimVerb && hasRewardNoun) return true
  if (/\b(?:claim\s+all|harvest\s+all|collect\s+all|tumunu\s+topla|hepsini\s+topla|butun\s+fee|tum\s+fee)\b/.test(lower)) {
    return true
  }
  return false
}
/**
 * True when the instruction asks to remove / withdraw LP liquidity from an AMM pool
 * (e.g. "remove 50% LP from USDC/EURC", "USDC/EURC havuzundan tüm LP'yi çek", "likidite çek").
 */
export function isLpRemovePrompt(instructionText: string): boolean {
  if (isClaimFeesPrompt(instructionText)) return false
  const lower = instructionText
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ç/g, 'c')

  // Never hijack Yield Vault withdrawals when no LP pool pair or LP keyword is mentioned
  const explicitVaultOnly =
    /\b(?:vault|yield\s*vault|kasa|af-?usdc)\b/.test(lower) &&
    !/\b(?:lp|liquidity|likidite|stableswap)\b/.test(lower) &&
    resolveCopilotLpPoolFromPrompt(instructionText).status !== 'matched'
  if (explicitVaultOnly) return false

  const hasRemoveVerb =
    /\b(?:remove|withdraw|exit|unstake|pull|cek[a-z]*|kaldir[a-z]*|cikar[a-z]*|boz(?!dur)[a-z]*)\b/.test(lower) ||
    /\bgeri\s+al\b/.test(lower)
  if (!hasRemoveVerb) return false

  const hasLpCue =
    /\b(?:lp[a-z']*s?|liquidity|likidite[a-z]*|stableswap|havuz[a-z]*|pool[a-z']*)\b/.test(lower) ||
    resolveCopilotLpPoolFromPrompt(instructionText).status === 'matched'

  return hasLpCue
}

export function foldTurkish(text: string): string {
  return text.replace(/İ/g, 'i').toLowerCase()
    .replace(/ı/g, 'i').replace(/ü/g, 'u').replace(/ö/g, 'o')
    .replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ç/g, 'c')
}

/** True when the instruction takes funds out of the yield vault ("vault'tan 50 USDC çek"). */
export function isVaultWithdrawPrompt(instructionText: string): boolean {
  if (isClaimFeesPrompt(instructionText) || isLpRemovePrompt(instructionText)) return false
  const text = foldTurkish(instructionText)
  return (
    /\b(?:vault|kasa[a-z]*|af-?usdc)\b/.test(text) &&
    (/\b(?:withdraw|redeem|unstake|remove|pull|exit|cek[a-z]*|cikar[a-z]*)\b/.test(text) || /\bgeri\s+al/.test(text))
  )
}

/** True when the instruction is about a loan, so "borç al" / "borç öde" is neither a swap nor a transfer. */
export function isBorrowPrompt(instructionText: string): boolean {
  return /\b(?:borrow|loan|repay|kredi|borc[a-z]*|odunc)\b/.test(foldTurkish(instructionText))
}

export function isRepayPrompt(instructionText: string): boolean {
  const text = foldTurkish(instructionText)
  return /\brepay\b|\bpay\s+back\b/.test(text) || (/\b(?:borc[a-z]*|kredi[a-z]*|loan)\b/.test(text) && /\b(?:ode|kapat|pay)\b/.test(text))
}

// These are both "don't …" and the verb's noun ("para yatırma nasıl yapılır?").
const NEGATION_OR_NOUN = ['gonderme', 'yollama', 'odeme', 'yatirma', 'aktarma', 'cevirme', 'donusturme', 'alma', 'satma',
  'ekleme', 'toplama', 'cekme', 'iletme', 'kaldirma', 'cikarma', 'bozma', 'takaslama', 'swaplama', 'kopruleme', 'tasima']
/** "çekme işlemi" is the noun, so it is never "don't withdraw". `toImperative` already rewrote "çekme işlemi yap". */
const ACTION_NOUN = new RegExp(`\\b(?:${NEGATION_OR_NOUN.join('|')})\\s+islem[a-z]*`)
/** Answers that refuse, as a whole message. "Hayır, 50 olsun" is a correction instead. */
const REFUSAL = /^(?:hayir|yok|istemem|dur|bekle|no|nope|nah|wait|hold on)(?: (?:dur|bekle|hayir|no|wait|thanks|tesekkurler|lutfen|please))*$/
const CONFIRMATION = /^(?:evet|onay|onayla|onayliyorum|onaylandi|tamam|olur|yes|yep|yeah|ok|okay|sure|confirm|confirmed|approve|do it|go ahead|proceed)(?: (?:evet|onayla|yap|et|yes|confirm|do it|go ahead|lutfen|please|tamam|ok))*$/
const HOW_OR_WHY = /\b(?:nasil|nedir|neden|niye|hangi|kac|ne\s+kadar|ne\s+zaman|ne\s+demek|ne\s+ise)\b/
/** Asks what something is or how it works, rather than asking to do it. */
const DEFINITION = /\b(?:what(?:'s|\s+is|\s+are|\s+does)|how\s+(?:does|do\s+(?!i\b|you\b|we\b))|why|which|explain|nedir|ne\s+demek|neden|niye|hangi|nasil\s+calis[a-z]*|ne\s+ise)\b/

/** The Turkish name in "Can'a 5 USDC gönder" or "Can Yılmaz'a gönder", as folded text. "can't" stays English. */
const NAMED_CAN = /\bcan(?:'(?!t\b)[a-z]+| [a-z]+'[ny]?[ae]\b)/g

/** A question may be answered by the assistant but never carries an action, whichever kind it was sorted into. */
export function isCopilotQuestion(intent: CopilotIntent): boolean {
  return (intent.kind === 'read-only' || intent.kind === 'other') && intent.question === true
}

const plainWords = (text: string) => foldTurkish(text).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()

/** "evet", "onayla", "confirm": only the button on the card confirms, so this never starts anything. */
export function isConfirmationReply(prompt: string): boolean {
  return CONFIRMATION.test(plainWords(prompt))
}

/** Names the faucet, which has its own button; "musluktan USDC al" is not a purchase. */
export function mentionsFaucet(instructionText: string): boolean {
  return /\b(?:faucet|musluk|muslug)[a-z]*\b/.test(foldTurkish(instructionText))
}

/** Fail closed: quoted examples, how-to questions and negation never authorize a tool call. */
export function classifyCopilotIntent(prompt: string): CopilotIntent {
  const command = readCopilotAppCommand(plainWords(prompt))
  if (command) return { kind: 'app', command }
  const contact = readContactCommand(prompt)
  if (contact) return { kind: 'app', command: { kind: 'contact', contact } }
  // "notu sil" and "not ekle" edit the card; the "not" in them is no refusal.
  if (isMemoRemoval(prompt)) return { kind: 'correction' }
  if (isMemoWithoutText(prompt)) return { kind: 'ambiguous', message: UNSUPPORTED_TERM_REPLIES.memo }
  const instruction = copilotInstructionText(prompt)
  const text = foldTurkish(instruction).replace(/[’`´]/g, (c) => (c === '’' ? "'" : c))
  // A case ending is part of its word: the "mi" of "USDC'mi" is not the question particle.
  const words = text.replace(/([a-z0-9])'(?!t\b)[a-z]+/g, '$1').split(/[^a-z0-9]+/).filter(Boolean)
  const has = (...terms: string[]) => terms.some(term => words.includes(term))
  const namesActionNoun = ACTION_NOUN.test(text)
  const cancelled =
    REFUSAL.test(plainWords(prompt)) ||
    has('not', 'dont', 'never', 'cancel', 'abort', 'iptal', 'vazgec', 'yapma', 'baslatma') || /\bdon'?t\b/.test(text) ||
    // A stop-loss is an order type, not a request to stop.
    /\bstop\b(?![- ]?loss)/.test(text) ||
    /\b(?:istemiyorum|istemiyoruz|yapmayin|baslatmayin|yapilmasin|baslatilmasin|gerceklestirme|tasimayin|gondermeyin|gondermesin|yollamayin|yatirmayin|aktarmayin|cevirmeyin|eklemeyin|toplamayin|cekmeyin|kaldirmayin|cikarmayin|iletmeyin|etme|etmeyin|durdur|vazgectim)\b/.test(text) ||
    (!namesActionNoun && has(...NEGATION_OR_NOUN) && !HOW_OR_WHY.test(text))
  if (cancelled) {
    return { kind: 'cancel', message: `${NO_ACTION} This message does not authorize execution. Unsubmitted drafts are canceled; already submitted transactions cannot be undone here.` }
  }

  const isExample = /["“”`]/.test(text) || /(?:^|\s)'[^']+'(?:\s|$)/.test(text) ||
    has('example', 'quote', 'quoted', 'hypothetical', 'if', 'ornek', 'alinti') ||
    /(?:read[- ]?only|dry[- ]?run|for example|ornegin|sadece bilgi|ne olur)/.test(text)
  const isQuestion = text.includes('?') || HOW_OR_WHY.test(text) ||
    has('how', 'what', 'whats', 'why', 'which', 'explain', 'nasil', 'nedir', 'neden', 'niye', 'acikla', 'mi', 'mu',
      'misin', 'misiniz', 'miyim', 'miyiz', 'musun', 'musunuz', 'would', 'could', 'should', 'whether') ||
    /\bcan\b/.test(text.replace(NAMED_CAN, ' '))
  const isStrategyOrPortfolio = /portfolio|portfoy|strategy|strateji|bakiye|varliklarim/.test(text)

  const actions = detectActions(instruction, has)
  if (isExample || isQuestion) {
    const withoutAddress = text.replace(/0x[a-f0-9]{40}/g, ' ')
    const namesAmount = /(?:^|\s)\d[\d.,]*\s*(?:usdc|eurc|w?eth|cirbtc|usd|dolar|\$)|\$\s*\d/.test(withoutAddress)
    const namesOrder = namesAmount || withoutAddress !== text || (actions.length > 0 && (/\d/.test(withoutAddress) || !(DEFINITION.test(text) || isStrategyOrPortfolio)))
    if (isExample || namesOrder) {
      return { kind: 'read-only', message: `${NO_ACTION} Questions, examples and quoted commands are read-only. To prepare a transaction, write a separate explicit command / İşlem için ayrı, açık bir komut yazın.` }
    }
    // Portfolio questions keep their own path; every other question may be answered, never executed.
    if (isStrategyOrPortfolio) return { kind: 'other', question: true }
    return { kind: 'read-only', question: true, message: `${NO_ACTION} I could not reach the AI assistant to answer this question. Please try again shortly / Bu soruyu yanıtlayacak yapay zekâ asistanına ulaşılamadı. Lütfen birazdan tekrar deneyin.` }
  }

  if (namesActionNoun) {
    return { kind: 'ambiguous', message: `${NO_ACTION} Write it as a command, e.g. "vault'tan 20 USDC çek" / "withdraw 20 USDC from vault". Your open card was not changed / Açık kartınız değişmedi.` }
  }
  // "30 LP yap" names a new size for an open card, not a pool to fund.
  const isLpResize = /^\s*(?:make it \d[\d.,]* lp|\d[\d.,]* lp (?:yap|olsun))[.!\s]*$/.test(text)
  if (isMemoOnly(prompt) || isSwapReverse(text) || isLpResize) return { kind: 'correction' }
  const isResize = isDraftResize(text)
  const isSized = /\d/.test(text.replace(/0x[a-z0-9]+/g, ' ')) || parseBalanceShare(instruction) !== undefined
  if (isResize || (actions.length > 0 && (isSized || actions.includes('send')))) {
    // "yarın", "2000'e düşerse", "5 USDC hariç hepsi": a card would do something else than what was written.
    const term = readUnsupportedTerm(instruction)
    if (term) return { kind: 'ambiguous', message: UNSUPPORTED_TERM_REPLIES[term] }
  }
  if (isResize && !has('swap', 'send', 'deposit', 'bridge')) {
    // "vault miktarını 200e çıkar" resizes a draft; "çıkar" is a withdrawal only without a new total.
    const onlyResizeVerb = actions.every((action) => action === 'vault_withdraw' || action === 'lp_remove' || action === 'deposit')
    if (onlyResizeVerb && !has('yatir', 'ekle', 'zap', 'stake')) return { kind: 'correction' }
  }

  const gateway = mentionsFaucet(instruction) ? undefined : readGatewayRequest(instruction)
  if (gateway && 'conflict' in gateway && gateway.conflict === 'needs-wallet') {
    return { kind: 'ambiguous', message: `<strong>Your Gateway balance can only be sent to a wallet.</strong><br/><br/>No transaction was prepared, and the USDC in your wallet was not used instead. First bring it to your wallet, e.g. "withdraw 20 USDC from Gateway" / "Gateway'den 20 USDC çek". When it arrives, write the next step.` }
  }
  if (actions.length > 1) {
    return { kind: 'ambiguous', message: `${NO_ACTION} Please specify one transaction at a time / Her mesajda tek işlem belirtin.` }
  }
  if (actions.length === 1) return { kind: 'command', action: actions[0] }
  if (actions.length === 0 && !mentionsFaucet(instruction) && isSized) {
    if (has('aktar')) {
      return { kind: 'ambiguous', message: `<strong>To whom or to which network? / Kime veya hangi ağa?</strong><br/><br/>No transaction was prepared. Write the recipient address, or the network, e.g. "0x... adresine 10 USDC gönder" / "bridge 10 USDC to Base".` }
    }
    if (has('cek', 'cikar', 'withdraw', 'unstake', 'redeem')) {
      return { kind: 'ambiguous', message: `<strong>From the vault or from a pool? / Kasadan mı, havuzdan mı?</strong><br/><br/>No transaction was prepared. Name the source, e.g. "vault'tan 20 USDC çek" / "withdraw 20 USDC from vault", or "USDC/EURC havuzundan %50 çek" / "remove 50% LP from USDC/EURC pool".` }
    }
  }
  // A bare amount or mention of slippage is not permission to revise an old transaction.
  if (has('pardon', 'aslinda', 'degistir', 'guncelle', 'yerine', 'instead', 'actually', 'change', 'update', 'set') || /\bmake it\b/.test(text)) {
    return { kind: 'correction' }
  }
  // The "2" of "Metamask2" is no amount.
  const namesAmount = parseBalanceShare(instruction) !== undefined || /(?<![a-z0-9])\d/.test(text.replace(/0x[a-z0-9]+/g, ' '))
  const unread = actions.length === 0 && !isStrategyOrPortfolio && !mentionsFaucet(instruction) ? unreadCommandGuidance(instruction, namesAmount) : undefined
  if (unread) return { kind: 'ambiguous', message: unread }
  return { kind: 'other' }
}

/**
 * "gönder" and "aktar" name both transfers and bridges, so the content decides: two networks, or a network
 * as the only target, is a bridge; an address on one network is a transfer. "aktar" without a target is asked.
 */
function resolveMove(instruction: string, sends: boolean): 'send' | 'bridge' | undefined {
  const text = foldChainText(instruction)
  const named = findChainNames(text, 'bridge').mentions.filter((mention) => mention.role !== 'replaced')
  const chains = new Set(named.map((mention) => mention.alias.name))
  if (chains.size > 1) return 'bridge'
  if (/(?<![\p{L}\d])0x[a-z0-9]/iu.test(instruction) || mentionsEnsName(instruction)) return 'send'
  if (named.some((mention) => mention.role === 'to')) return 'bridge'
  if (sends) return 'send'
  return chains.size > 0 || /\bto [a-z]|[a-z]'[yn]?[ae](?![a-z])/.test(text) ? 'bridge' : undefined
}

function detectActions(instruction: string, has: (...terms: string[]) => boolean): TransactionIntent[] {
  if (mentionsFaucet(instruction)) return []
  // The Gateway balance is a place of its own: not the vault, not a pool and not the wallet a bridge spends.
  const gateway = readGatewayRequest(instruction)
  if (gateway) return 'action' in gateway ? [`gateway_${gateway.action}`] : ['gateway_spend', 'gateway_deposit']
  if (movesBetweenVaultAndPool(instruction)) return ['vault_withdraw', 'lp_deposit']
  if (movesBetweenLenders(instruction)) return ['vault_withdraw', 'deposit']
  const actions: TransactionIntent[] = []
  // "Aave'den 50 USDC çek" names its own place, so it is neither the Arcis vault, a pool nor a bridge.
  const lending = readLendingRequest(instruction)
  const isClaim = isClaimFeesPrompt(instruction)
  const isLpRemove = !isClaim && isLpRemovePrompt(instruction)
  const isVaultWithdraw = isVaultWithdrawPrompt(instruction)
  const isBorrow = isBorrowPrompt(instruction)
  const sends = has('send', 'transfer', 'gonder', 'yolla') || (!isBorrow && has('pay', 'ode'))
  const move = !lending && (sends || has('aktar')) ? resolveMove(instruction, sends) : undefined
  if (move === 'send') actions.push('send')
  if (
    has('swap', 'swapla', 'takas', 'takasla', 'trade', 'convert', 'cevir', 'donustur', 'buy', 'purchase', 'sell', 'sat', 'satmak', 'bozdur') ||
    (has('exchange') && !has('rate', 'rates')) ||
    (!isClaim && !isLpRemove && !isVaultWithdraw && !isBorrow && lending?.action !== 'withdraw' && has('al', 'almak'))
  ) {
    actions.push('swap')
  }
  if (isClaim) {
    actions.push('claim_fees')
  } else if (lending) {
    actions.push(lending.action === 'withdraw' ? 'vault_withdraw' : 'deposit')
  } else if (isLpRemove) {
    actions.push('lp_remove')
  } else if (isLpPoolPrompt(instruction)) {
    actions.push('lp_deposit')
  } else if (isVaultWithdraw) {
    // The noun "vault" must not turn a withdrawal into a deposit.
    actions.push('vault_withdraw')
    if (has('yatir')) actions.push('deposit')
  } else if (has('deposit', 'yatir', 'stake', 'vault', 'kasa')) {
    actions.push('deposit')
  }
  if (move === 'bridge' || has('bridge', 'bridgele', 'kopru', 'koprule')) actions.push('bridge')

  return actions
}

export function copilotActionIntent(action?: CopilotActionPayload): TransactionIntent | undefined {
  switch (action?.type) {
    case 'interactive_send': case 'send': return 'send'
    case 'interactive_swap': case 'trade': return 'swap'
    case 'interactive_deposit': case 'zap': return 'deposit'
    case 'interactive_lp_deposit': return 'lp_deposit'
    case 'interactive_lp_remove': return 'lp_remove'
    case 'interactive_vault_withdraw': return 'vault_withdraw'
    case 'interactive_claim_fees': return 'claim_fees'
    case 'interactive_bridge': case 'bridge': case 'bridge_preview': return 'bridge'
    case 'gateway_preview': return action.data?.action === 'spend' ? 'gateway_spend' : 'gateway_deposit'
    default: return undefined
  }
}

/** The intent rules take quadratic time on a long run of digits, so an older message is read up to this length. */
const MAX_READ_CHARS = 1_200

/** Only the latest unresolved assistant draft is editable; never search past a cancellation/receipt. */
export function latestEditableCopilotDraft(history: CopilotMessage[] = []): CopilotActionPayload | undefined {
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i]
    if (message.role === 'user') {
      const intent = classifyCopilotIntent((message.content || '').slice(0, MAX_READ_CHARS))
      if (intent.kind === 'cancel' || intent.kind === 'command') return undefined
      continue
    }
    if (message.role !== 'assistant') continue
    if (
      message.preservesActiveDraft &&
      (!message.actionPayload || message.actionPayload.type === 'switch_network') &&
      !message.receipt &&
      !message.isExecutingInline
    ) {
      continue
    }
    if (message.receipt || message.isExecutingInline || (message.executionState && message.executionState !== 'idle')) return undefined
    const action = message.actionPayload?.type === 'configure_session'
      ? message.actionPayload.data?.pendingAction as CopilotActionPayload | undefined
      : message.actionPayload
    const hasDraftMagnitude =
      action?.type === 'gateway_preview' ||
      action?.type === 'bridge_preview' ||
      action?.type === 'interactive_claim_fees' ||
      Number(action?.data?.withdrawValue) > 0 ||
      Number(action?.data?.amount) > 0 ||
      Number(action?.data?.removePercent) > 0 ||
      Number(action?.data?.lpAmount) > 0
    return copilotActionIntent(action) && hasDraftMagnitude ? action : undefined
  }
  return undefined
}

/** A paid report card that still offers its buy button. */
export function isOpenPaidReport(action?: CopilotActionPayload): boolean {
  return action?.type === 'paid_report' && !action.data?.choice
}

/** A list of transfers has no single amount or recipient to correct; it is replaced by a new command. */
export function isTransferList(action?: CopilotActionPayload): boolean {
  return action?.type === 'transfer_list'
}

/** A Circle Wallet transfer cannot carry a memo. The parser does not know the wallet, so its card is checked here. */
export function refuseMemoForCircleWallet<T extends { message: string; actionPayload?: CopilotActionPayload }>(result: T, authSource?: 'passkey' | 'ucw' | 'evm' | null): T {
  const { type, data } = result.actionPayload ?? {}
  if (authSource !== 'ucw' || (type !== 'interactive_send' && type !== 'send') || !String(data?.memo || '').trim()) return result
  return {
    ...result,
    message: '<strong>A Circle Wallet transfer cannot carry a memo.</strong>\n\nNothing was prepared or changed. Write it again without the memo, or connect another wallet and send on Arc.',
    actionPayload: undefined,
  }
}

/** The button that prepares the next step of a message with several. */
export function isNextStep(action?: CopilotActionPayload): boolean {
  return action?.type === 'next_step'
}

/** Retain receipt/in-flight evidence; remove only unsubmitted transaction/session/paid-report cards. */
export function invalidateCopilotDrafts(messages: CopilotMessage[]): CopilotMessage[] {
  return messages.map(message => {
    const pending = message.actionPayload?.type === 'configure_session' && message.actionPayload.data?.pendingAction
    if (!message.receipt && !message.isExecutingInline && (pending || copilotActionIntent(message.actionPayload) || isOpenPaidReport(message.actionPayload) || isTransferList(message.actionPayload) || isNextStep(message.actionPayload))) {
      return { ...message, actionPayload: undefined }
    }
    return message
  })
}

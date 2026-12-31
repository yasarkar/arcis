// "50 USDC'yi EURC'ye çevir ve Ahmet'e gönder": several commands in one message, read as steps in the order they
// were written. It only splits words and fills in an amount; every step is then an ordinary command with its own card.
import { numberToExactDecimal, parseCopilotAmount, parseCopilotPromptAmount, readSlippage } from './copilotAmount.js'
import { findChainNames, foldChainText } from './copilotChainNames.js'
import { classifyCopilotIntent, copilotInstructionText, copilotMemoTail, foldTurkish, type TransactionIntent } from './copilotIntent.js'
import { parseBalanceShare, splitConverbs, stripBalanceShare } from './copilotPhrasing.js'
import { readRecipientNames } from './copilotRecipients.js'

export const MAX_COPILOT_STEPS = 3

export interface CopilotStep {
  /** The user's own words, with contact names as written. */
  text: string
  action: TransactionIntent
}

const CONNECTOR = '(?:(?:daha |ondan |bundan )?sonra(?:s[ıi]nda)?|ard[ıi]ndan|akabinde|son olarak|ayr[ıi]ca|ve|and|&|after that|afterwards|then|next|finally|also)'
const SEPARATOR = new RegExp(`(?:\\s*[,;.]\\s+|\\s+)(?:${CONNECTOR},?\\s+)+|\\s*[,;]\\s+|\\.\\s+|\\s*\\n\\s*`, 'giu')
const LEAD = /^(?:(?:[öo]nce|ilk olarak|first(?:ly)?|l[üu]tfen|please|now|[şs]imdi)[,:]?\s+)+/iu
const EN_VERB = '(?:send|transfer|pay|swap|exchange|convert|trade|buy|purchase|sell|deposit|stake|supply|add|zap|withdraw|redeem|remove|unstake|claim|harvest|collect|bridge)'
const TR_VERB = '(?:gonder|yolla|ode|aktar|cevir|donustur|takasla|swapla|bozdur|sat|al|yatir|ekle|koy|cek|cikar|kaldir|topla|koprule|bridgele)'
const VERB = new RegExp(`(?<![a-z0-9'])(?:${EN_VERB}|${TR_VERB})(?![a-z0-9'])`)
const LEADING_VERB = new RegExp(`^(?:${EN_VERB}|${TR_VERB})(?![a-z0-9'])`)
/** Words that change the order or the time of a step. Reading past them could run the steps backwards. */
const REORDERS = /(?<![a-z])(?:before|after(?! that)|once|until|unless|when|while|olunca|olursa|gelince|bitince)(?![a-z])|\d+\s*(?:dakika|dk|saat|gun|hafta|ay|min|minutes?|hours?|days?|weeks?)(?![a-z])/

const fold = (text: string) => foldTurkish(text).replace(/[’`´]/g, "'")

/** The steps of a message, or nothing when it is one command or cannot be split with certainty. */
export function readCopilotSteps(prompt: string): CopilotStep[] | undefined {
  const whole = classifyCopilotIntent(prompt).kind
  if (whole !== 'ambiguous' && whole !== 'command') return undefined
  const head = splitConverbs(copilotInstructionText(prompt)).replace(LEAD, '').replace(/[.!\s]+$/, '')
  if (REORDERS.test(fold(head))) return undefined

  const parts: Array<{ from: number; to: number }> = []
  let from = 0
  for (const match of head.matchAll(SEPARATOR)) {
    parts.push({ from, to: match.index })
    from = match.index + match[0].length
  }
  parts.push({ from, to: head.length })
  if (parts.length < 2 || parts.length > 12) return undefined

  const groups: Array<{ from: number; to: number }> = []
  let waiting: number | undefined
  for (const part of parts) {
    const text = fold(head.slice(part.from, part.to))
    if (VERB.test(text)) {
      groups.push({ from: waiting ?? part.from, to: part.to })
      waiting = undefined
      continue
    }
    // "send 5 USDC to A and B": after an English verb the words still belong to it. In Turkish the verb is yet to come.
    const last = groups.at(-1)
    if (waiting === undefined && last && LEADING_VERB.test(fold(head.slice(last.from, last.to)))) last.to = part.to
    else waiting ??= part.from
  }
  if (waiting !== undefined) return undefined
  if (groups.length < 2) return undefined

  const memo = copilotMemoTail(prompt)
  const steps: CopilotStep[] = []
  for (const [index, group] of groups.entries()) {
    const text = head.slice(group.from, group.to).replace(LEAD, '').trim()
    const intent = classifyCopilotIntent(readRecipientNames(text).text)
    if (intent.kind !== 'command') return undefined
    steps.push({ text: memo && index === groups.length - 1 ? `${text} ${memo}` : text, action: intent.action })
  }
  // Transfers only: one list card holds them all (copilotTransferList.ts).
  return steps.every((step) => step.action === 'send') ? undefined : steps
}

/** The user speaks of a balance they hold, not of what the step before brought: "USDC'min yarısı", "all my EURC". */
const OWN_BALANCE = /(?<![a-z])(?:my|bakiye[a-z]*|balance)(?![a-z])|[a-z]'[iu]?m[iu]?n?(?![a-z])/

/** The part of the previous step's result this step spends, or nothing when it names its own amount. */
export function carriedPercent(step: CopilotStep): number | undefined {
  if (step.action === 'claim_fees' || step.action === 'lp_remove' || step.action === 'vault_withdraw' || step.action === 'gateway_spend') return undefined
  const instruction = copilotInstructionText(readRecipientNames(step.text).text)
  if (parseCopilotPromptAmount(instruction).status !== 'missing') return undefined
  const share = parseBalanceShare(instruction)
  if (share !== undefined && OWN_BALANCE.test(fold(instruction))) return undefined
  return share ?? 100
}

export function namesNetwork(step: CopilotStep): boolean {
  return findChainNames(foldChainText(copilotInstructionText(step.text)), 'bridge').mentions.length > 0
}

const EDGE = (pattern: string) => new RegExp(`(?<![\\p{L}\\d'’])(?:${pattern})(?![\\p{L}\\d])\\s*`, 'giu')
const SHARE_WORD = EDGE("(?:(?:the\\s+)?(?:all|half|everything|a\\s+quarter|\\d+\\s*(?:%|percent))(?:\\s+of)?|t[üu]m[üu]n[üu]|hepsini|tamam[ıi]n[ıi]|yar[ıi]s[ıi]n[ıi]|[çc]eyre[ğg]ini|(?:%\\s*|y[üu]zde\\s+)\\d+(?:['’]?s?[ıiuü]n[ıiuü])?)")
const REFERENCE = EDGE("onu|bunu|[şs]unu|onlar[ıi]|bunlar[ıi]|onunla|bununla|onun|bunun|paray[ıi]|gelen(?:i|leri)?|sonucu|with\\s+(?:it|them|that)|it|them|that|(?:the\\s+)?(?:result|output|proceeds|money|funds|received|swapped|bridged|withdrawn)(?:\\s+(?:amount|tokens?|funds))?")
const TOKENS = ['USDC', 'EURC', 'WETH', 'cirBTC'] as const
/** On Arc "ETH" is WETH; elsewhere (`isExact`) a transfer must not turn one into the other. */
const tokenPattern = (symbol: string, isExact = false) =>
  `(?<![\\p{L}\\d/-])(?:the\\s+)?${!isExact && /^w?eth$/i.test(symbol) ? 'w?eth' : symbol}(?:['’]\\p{L}+)?(?![\\p{L}\\d/-])(?!\\s*[/-])`

/** Writes the amount into a step that has none, so it reads like a command the user typed. `networkName` is set off Arc. */
export function fillCopilotStep(step: CopilotStep, amount: string, token: string, networkName?: string): string {
  const memo = copilotMemoTail(step.text)
  const instruction = copilotInstructionText(step.text)
  const share = parseBalanceShare(instruction)
  const plain = (share === undefined ? instruction : stripBalanceShare(instruction).text.replace(SHARE_WORD, '')).replace(REFERENCE, '').replace(/\s+/g, ' ').trim()
  const isVerbFirst = LEADING_VERB.test(fold(plain))
  const named = TOKENS.filter((symbol) => new RegExp(tokenPattern(symbol), 'iu').test(plain))
  const others = named.filter((symbol) => symbol !== token)
  let text = plain
  if (step.action === 'swap' && others.length === 1 && readSlippage(plain).status === 'missing') {
    // "ve onunla WETH al" / "and buy WETH": the only other token is what the user wants to receive.
    text = isVerbFirst ? `swap ${amount} ${token} to ${others[0]}` : `${amount} ${token}'yi ${others[0]}'ye çevir`
  } else {
    if (step.action !== 'swap' || others.length > 0) text = text.replace(new RegExp(`${tokenPattern(token, step.action === 'send' && Boolean(networkName))}\\s*`, 'iu'), '').trim()
    const size = `${amount} ${token}`
    text = isVerbFirst ? text.replace(/^(\S+)\s*/, `$1 ${size} `).trim() : `${size}'yi ${text}`
  }
  if (networkName && !namesNetwork(step)) text = isVerbFirst ? `${text} on ${networkName}` : `${networkName} ağında ${text}`
  else if (networkName && step.action === 'bridge') text = isVerbFirst ? `${text} from ${networkName}` : `${networkName} ağından ${text}`
  return memo ? `${text} ${memo}` : text
}

/**
 * A measured amount and a share of it as text the amount reader accepts: rounded down, and never in the
 * "1.234" form that could also mean one thousand.
 */
export function carriedAmount(received: string, percent: number, decimals: number): string | undefined {
  const [whole, fraction = ''] = received.split('.')
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(fraction)) return undefined
  const PLACES = Math.min(decimals, 12)
  const units = (BigInt(`${whole}${fraction.slice(0, PLACES).padEnd(PLACES, '0')}`) * BigInt(Math.round(percent * 10_000))) / 1_000_000n
  for (let places = PLACES; places >= 2; places -= 1) {
    const digits = (units / 10n ** BigInt(PLACES - places)).toString().padStart(places + 1, '0')
    const text = `${digits.slice(0, -places)}.${digits.slice(-places)}`
    // Cards hold numbers, so only as many digits as survive that exactly.
    const exact = numberToExactDecimal(Number(text))
    if (exact === null || Number(exact) <= 0 || exact !== text.replace(/\.?0+$/, '')) continue
    const written = /^\d+\.\d{3}$/.test(exact) ? `${exact}0` : exact
    if (parseCopilotAmount(written).status === 'valid') return written
  }
  return undefined
}

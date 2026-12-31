// What an Ask Arco message says about Aave, Morpho or Veda: the action, the protocol and the tokens.
// It only reads words. The cards built from it are Mainnet previews: signing stays in the Earn and Borrow windows.
import type { CopilotActionPayload, PoolsPrefillIntent } from '../types/marketplace.js'
import { promptAmountUnit } from './copilotAmount.js'

export type LendingProtocol = 'AAVE' | 'MORPHO' | 'VEDA'
export interface LendingRequest {
  action: 'supply' | 'withdraw'
  /** Collateral of a loan, not only a deposit that earns. */
  collateral: boolean
  protocol?: LendingProtocol
}

const fold = (text: string) =>
  text.replace(/İ/g, 'i').toLowerCase()
    .replace(/ı/g, 'i').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ç/g, 'c')
    .replace(/[’`´]/g, "'")

const LENDER = /\b(aave|morpho|veda)(?=\b|'|y[ae]\b|d[ae]n?\b)/
const COLLATERAL = /\b(?:collateral|teminat[a-z]*)\b/
const LOAN = /\b(?:borrow|loan|repay|kredi|borc[a-z]*|odunc)\b/
const WITHDRAW = /\b(?:withdraw|redeem|unstake|remove|pull|exit|cek|cikar|kaldir|geri al)\b/
const SUPPLY = /\b(?:supply|lend|deposit|stake|add|put|provide|invest|yatir|ekle|koy)\b/
/** "aktar" and "move" name no direction of their own. */
const MOVE = /\b(?:aktar|move|transfer|send|gonder|yolla)\b/
const INTO_LENDER = /\b(?:aave|morpho|veda)'?y[ae]\b|\b(?:in)?to (?:aave|morpho|veda)\b/
const OUT_OF_LENDER = /\b(?:aave|morpho|veda)'?d[ae]n\b|\bfrom (?:aave|morpho|veda)\b/

export function namedLender(text: string): LendingProtocol | undefined {
  return LENDER.exec(fold(text))?.[1].toUpperCase() as LendingProtocol | undefined
}

function lendingWords(instruction: string) {
  const text = fold(instruction).replace(/0x[a-f0-9]+/g, ' ')
  const protocol = namedLender(text)
  const collateral = COLLATERAL.test(text)
  if ((!protocol && !collateral) || LOAN.test(text)) return undefined
  const moves = Boolean(protocol) && MOVE.test(text)
  const supplies = SUPPLY.test(text) || (moves && INTO_LENDER.test(text))
  const withdraws = WITHDRAW.test(text) || (moves && OUT_OF_LENDER.test(text))
  return { supplies, withdraws, collateral, protocol }
}

/** `instruction` is the imperative text of the message. A loan request ("Aave'den borç al") is not one of these. */
export function readLendingRequest(instruction: string): LendingRequest | undefined {
  const words = lendingWords(instruction)
  if (!words || words.supplies === words.withdraws) return undefined
  return { action: words.supplies ? 'supply' : 'withdraw', collateral: words.collateral, ...(words.protocol ? { protocol: words.protocol } : {}) }
}

/** "Aave'den 50 USDC çek, Morpho'ya yatır" is a withdrawal and a deposit; read as one of them it could run backwards. */
export function movesBetweenLenders(instruction: string): boolean {
  const words = lendingWords(instruction)
  return Boolean(words?.supplies && words.withdraws)
}

const TOKENS: Array<[string, RegExp]> = [
  ['syrupUSDC', /^syrup-?usdc$/],
  ['cirBTC', /^(?:cirbtc|circle[- ]?(?:wrapped[- ]?)?(?:btc|bitcoin))$/],
  ['WBTC', /^(?:w?btc|bitcoin)$/],
  ['USDC', /^(?:usdc|usd|dolar|dollars?)$/],
  ['EURC', /^(?:eurc|eur|euros?|avro)$/],
  ['WETH', /^(?:weth|eth|ethereum)$/],
]
const TOKEN_WORD = /(?<![a-z0-9-])(syrup-?usdc|cirbtc|circle[- ]?(?:wrapped[- ]?)?(?:btc|bitcoin)|w?btc|bitcoin|usdc|usd|dolar|dollars?|eurc|eur|euros?|avro|weth|eth|ethereum)(?![a-z0-9])/g
const canonical = (word: string) => TOKENS.find(([, rule]) => rule.test(fold(word)))?.[0]

/** Tokens in the order they are written. A ticker after the amount counts even if the app does not know it ("100 USDT"). */
export function lendingTokens(instruction: string): { all: string[]; ofAmount?: string } {
  const text = fold(instruction)
  const all = [...new Set([...text.matchAll(TOKEN_WORD)].map((match) => canonical(match[1])!))]
  const unit = promptAmountUnit(instruction)?.word
  const known = unit && (canonical(unit) ?? (/^circle$/i.test(unit) && all.includes('cirBTC') ? 'cirBTC' : undefined))
  const ofAmount = known || (unit && /[A-Z].*[A-Z]/.test(unit) && !namedLender(unit) ? unit : unit && /^usdt|^dai$/i.test(unit) ? unit : undefined)
  return { all: ofAmount && !all.includes(ofAmount) ? [ofAmount, ...all] : all, ...(ofAmount ? { ofAmount } : {}) }
}

/** The loan token and the collateral token of "500 USDC borç al, WETH teminat" / "borrow USDC against WETH". */
export function loanTokens(instruction: string): { loan?: string; collateral?: string; amountIsCollateral: boolean } {
  const text = fold(instruction)
  const { all, ofAmount } = lendingTokens(instruction)
  const tagged = all.find((token) => {
    const words = [...text.matchAll(TOKEN_WORD)].filter((match) => canonical(match[1]) === token)
    return words.some((match) => {
      const before = text.slice(0, match.index)
      const after = text.slice(match.index! + match[0].length)
      return /^(?:'[a-z]+)?\s+(?:as\s+)?(?:teminat|collateral)/.test(after) || /\b(?:against|with|using)\s+(?:my\s+)?(?:\d[\d.,]*\s*)?$/.test(before)
    })
  })
  const untagged = all.filter((token) => token !== tagged)
  const loan = ofAmount && ofAmount !== tagged ? ofAmount : untagged.find((token) => token === 'USDC' || token === 'EURC') ?? untagged[0]
  const collateral = tagged ?? untagged.find((token) => token !== loan)
  return { ...(loan ? { loan } : {}), ...(collateral ? { collateral } : {}), amountIsCollateral: Boolean(ofAmount && ofAmount === tagged) }
}

/** What a preview card hands to the Earn or Borrow window. The window fills one amount field and signs nothing by itself. */
export function poolsPrefillFor(action: CopilotActionPayload): PoolsPrefillIntent {
  const data = action.data || {}
  const amount = typeof data.amountDecimal === 'string' ? data.amountDecimal : data.amount != null ? String(data.amount) : undefined
  const target = { targetId: typeof data.targetId === 'string' ? data.targetId : undefined, protocol: String(data.protocol || '').toUpperCase() || undefined, asset: String(data.asset || 'USDC') }
  if (action.type === 'interactive_earn_preview') return { subTab: 'earn', ...target, amount, mode: data.mode === 'withdraw' ? 'withdraw' : 'deposit' }
  if (data.mode === 'repay') return { subTab: 'borrow', ...target, amount, mode: 'repay' }
  // The window sizes a loan by its collateral, so the amount of the loan must not land in that field.
  const collateral = data.collateral && (data.addsCollateral || data.namesCollateral) ? String(data.collateral) : undefined
  return { subTab: 'borrow', ...target, mode: 'borrow', ...(collateral ? { collateral, amount: data.collateralAmount } : {}) }
}

/** The catalog writes "CIRBTC"; people read "cirBTC". An unknown symbol stays as it is. */
export const tokenLabel = (symbol: string) => canonical(symbol) ?? symbol

export const sameToken = (a?: string | null, b?: string | null) => {
  const plain = (symbol?: string | null) => (symbol || '').trim().toLowerCase().replace(/^eth$/, 'weth')
  return plain(a) !== '' && plain(a) === plain(b)
}

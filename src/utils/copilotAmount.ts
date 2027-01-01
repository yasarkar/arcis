// Shared by the browser intent parser and API: never guess a financial amount's locale.
// Existing action interfaces use number; only decimals that round-trip losslessly may cross them.
import { withoutMemo } from './copilotMemo.js'

export type CopilotPromptAmount =
  | { status: 'missing' }
  | { status: 'invalid' | 'ambiguous'; message: string }
  | { status: 'valid'; decimal: string; amount: number }

function canonicalDecimal(value: string): string {
  const [whole, fraction = ''] = value.split('.')
  const integer = whole.replace(/^0+(?=\d)/, '') || '0'
  const trimmedFraction = fraction.replace(/0+$/, '')
  return trimmedFraction ? `${integer}.${trimmedFraction}` : integer
}

/** Expands a finite JS number without rounding through toFixed or multiplying by token decimals. */
export function numberToExactDecimal(value: number): string | null {
  if (!Number.isFinite(value) || value < 0) return null
  const text = value.toString()
  const match = /^(\d+)(?:\.(\d+))?e([+-]?\d+)$/.exec(text)
  if (!match) return canonicalDecimal(text)
  const digits = match[1] + (match[2] || '')
  const point = match[1].length + Number(match[3])
  const expanded = point <= 0
    ? `0.${'0'.repeat(-point)}${digits}`
    : point >= digits.length
      ? digits + '0'.repeat(point - digits.length)
      : `${digits.slice(0, point)}.${digits.slice(point)}`
  return canonicalDecimal(expanded)
}

/** An amount text that a draft may carry: a plain decimal of at most 80 characters, as parseCopilotAmount accepts. */
export function isDraftDecimal(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 80 && /^(?:\d+\.?\d*|\.\d+)$/.test(value)
}

const INVALID_AMOUNT_MESSAGE =
  'Invalid amount / Geçersiz tutar. Use a positive amount with an explicit decimal separator, e.g. 1.5 or 1,5; do not use scientific notation or malformed grouping.'
const SPACED_AMOUNT_MESSAGE =
  'Ambiguous amount / Belirsiz tutar. The number has a space in it. Write it without spaces, e.g. 1000. / Sayının içinde boşluk var; 1000 gibi boşluksuz yazın.'
/** "1.500 bin", which normalizeAmountWords marks with a trailing separator. */
const SCALED_AMOUNT_MESSAGE =
  'Ambiguous amount / Belirsiz tutar. Write the whole number in digits, e.g. 1500 or 1500000. / Sayının tamamını rakamla yazın, örneğin 1500 veya 1500000.'
/** "1.234": the last digit is no filler, so a fraction and a thousand are equally likely. */
const ambiguousAmountMessage = (raw: string) => {
  const digits = raw.replace(/[.,]/, '')
  return `Ambiguous amount / Belirsiz tutar. "${raw}" can be a fraction or ${digits}. Write ${digits}, or ${raw}0 for the fraction. / "${raw}" kesirli de okunabilir, ${digits} de. ${digits} yazın; kesirliyse ${raw}0 yazın.`
}

/** "1.200", "12,500": nobody ends a fraction with a zero, so this is a thousand (product decision, 2026-12-26). */
const GROUPED_THOUSAND = /^[1-9]\d{0,2}[.,]\d{2}0$/

export function parseCopilotAmount(raw: string): Exclude<CopilotPromptAmount, { status: 'missing' }> {
  if (!raw || raw.length > 80 || !/^[\d.,]+$/.test(raw)) {
    return { status: 'invalid', message: INVALID_AMOUNT_MESSAGE }
  }

  let normalized: string
  if (raw.includes('.') && raw.includes(',')) {
    // Both separators explicitly identify the locale, but every grouping must still be valid.
    if (/^[1-9]\d{0,2}(?:\.\d{3})+,\d+$/.test(raw)) normalized = raw.replace(/\./g, '').replace(',', '.')
    else if (/^[1-9]\d{0,2}(?:,\d{3})+\.\d+$/.test(raw)) normalized = raw.replace(/,/g, '')
    else return { status: 'invalid', message: INVALID_AMOUNT_MESSAGE }
  } else if (/^[1-9]\d{0,2}(?:[.,]\d{3}){2,}$/.test(raw)) {
    // Two or more same-separator groups cannot be a valid decimal number.
    normalized = raw.replace(/[.,]/g, '')
  } else if (/[.,]$/.test(raw) && GROUPED_THOUSAND.test(raw.slice(0, -1))) {
    return { status: 'ambiguous', message: SCALED_AMOUNT_MESSAGE }
  } else if (GROUPED_THOUSAND.test(raw)) {
    normalized = raw.replace(/[.,]/, '')
  } else if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(raw)) {
    return { status: 'ambiguous', message: ambiguousAmountMessage(raw) }
  } else if (/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(raw)) {
    normalized = raw.replace(',', '.')
  } else {
    return { status: 'invalid', message: INVALID_AMOUNT_MESSAGE }
  }

  return exactAmount(canonicalDecimal(normalized))
}

function exactAmount(decimal: string): Exclude<CopilotPromptAmount, { status: 'missing' }> {
  const amount = Number(decimal)
  if (!Number.isFinite(amount) || amount <= 0) return { status: 'invalid', message: INVALID_AMOUNT_MESSAGE }
  // Prevent loss of integer/fractional digits at the existing number-based payload boundary.
  if ((Number.isInteger(amount) && !Number.isSafeInteger(amount)) || numberToExactDecimal(amount) !== decimal) {
    return { status: 'invalid', message: 'Invalid amount / Geçersiz tutar. This amount cannot be represented exactly by the transaction interface; please use a smaller amount or fewer decimal digits.' }
  }
  return { status: 'valid', decimal, amount }
}

/** Number words that scale the figure before them, as powers of ten. Smaller ones first: "5 bin 500" is read before "1 milyon 5500". */
const MULTIPLIERS: Array<[turkish: string, others: string, power: number]> = [
  ['y[üu]z', 'hundred', 2],
  ['bin', 'k|thousand', 3],
  ['milyon', 'million|mn|m', 6],
  ['milyar', 'billion|bn', 9],
]
const TOKEN_NEXT = '(?=(?:usdc|eurc|weth|eth|cirbtc)(?![a-z]))'

function scaleDecimal(decimal: string, power: number): string {
  const [whole, fraction = ''] = decimal.split('.')
  const digits = fraction.padEnd(power, '0')
  return canonicalDecimal(`${whole}${digits.slice(0, power)}.${digits.slice(power)}`)
}

/**
 * Writes amounts out in digits, so every parser reads the same figure: "5 bin" → "5000",
 * "2.5k" → "2500", "5 bin 500" → "5500", "5 buçuk" → "5.5", "€25" → "25 euro".
 * A figure it cannot scale exactly is left in a form the amount parsers refuse, never shortened.
 */
export function normalizeAmountWords(text: string): string {
  let result = text
    .replace(/(?<![\p{L}\d.,])(\d+)\s*(?:bu[çc]uk|and\s+a\s+half)(?![\p{L}\d])/giu, '$1.5')
  for (const [turkish, others, power] of MULTIPLIERS) {
    // Case endings may be glued to the Turkish words only ("2 bine"): "5 mi" and "5 me" are not millions.
    const pattern = new RegExp(
      `(?<![\\p{L}\\d.,])(\\d[\\d.,]*)\\s*(?:(?:${turkish})(y?[eaıiuü]|l[ıiuü]k|d[ea]n)?|${others})(?:['’](\\p{L}{1,4}))?(?:${TOKEN_NEXT}|(?![\\p{L}\\d]))(?:\\s+(\\d[\\d.,]*)(?![\\d.,]|\\s*%))?`,
      'giu'
    )
    result = result.replace(pattern, (whole, raw: string, gluedEnding?: string, caseEnding?: string, rest?: string) => {
      const parsed = parseCopilotAmount(raw)
      if (parsed.status !== 'valid') return whole
      // "1.500 bin" is 1.5 or 1500 thousand; a trailing separator makes the amount parsers ask again.
      if (GROUPED_THOUSAND.test(raw)) return `${raw}${raw.replace(/\d/g, '')}`
      let scaled = scaleDecimal(parsed.decimal, power)
      if (rest !== undefined) {
        // Only "5 bin 500" adds up; "1,5 bin 500" stays malformed on purpose so it is asked again.
        if (!/^\d+$/.test(raw) || !/^[1-9]\d*$/.test(rest) || rest.length > power) return `${raw},${rest},`
        scaled = String(BigInt(scaled) + BigInt(rest))
      }
      const ending = caseEnding || gluedEnding
      return ending ? `${scaled}'${ending}` : scaled
    })
  }
  return result
    .replace(/€\s*(\d[\d.,]*)/g, '$1 euro')
    .replace(/(\d[\d.,]*)\s*€/g, '$1 euro')
}

/** "slippage", "kayma", "toleransı"… with a Turkish case ending, as a whole word. Needs the `u` flag. */
export const SLIPPAGE_WORD = "(?<!\\p{L})(?:(?:slippage|kayma|tolerance|tolerans)(?:['’]?\\p{L}{1,4})?|slip)(?!\\p{L})"
const SLIPPAGE_LIMIT = '(?:max(?:imum)?\\s+|en\\s+fazla\\s+)?'
// A value starts with a digit or a sign, so "kayma ile" or "kayma yap" is never read as a percentage.
const SLIPPAGE_VALUE = '[+-]?[.,]?\\d[^\\s%]*'
const SLIPPAGE_BEFORE = `(?:%\\s*(${SLIPPAGE_VALUE})|(${SLIPPAGE_VALUE})\\s*%)\\s*${SLIPPAGE_LIMIT}${SLIPPAGE_WORD}`
const SLIPPAGE_AFTER = `${SLIPPAGE_WORD}\\s*(?:of|is|to|at|:|=)?\\s*${SLIPPAGE_LIMIT}(%\\s*)?(${SLIPPAGE_VALUE})(\\s*%)?`
const withPercentSigns = (text: string) =>
  text.replace(/(?<!\p{L})y[üu]zde\s+(?=\d)/giu, '%').replace(/(\d)\s*percent\b/gi, '$1%')

/** The slippage percentage written in the text, on either side of the word. */
export function readSlippage(text: string): { status: 'missing' | 'unclear' } | { status: 'found'; value: string } {
  const source = withPercentSigns(text)
  const before = source.match(new RegExp(SLIPPAGE_BEFORE, 'iu'))
  const after = source.match(new RegExp(SLIPPAGE_AFTER, 'iu'))
  // "50% slippage 1%": two percentages touch the word, so neither may be chosen.
  if (before && after && (after[1] || after[3])) return { status: 'unclear' }
  const value = before ? before[1] || before[2] : after?.[2]
  if (value) return { status: 'found', value: value.replace(/[.,]+$/, '') }
  return { status: new RegExp(SLIPPAGE_WORD, 'iu').test(source) ? 'unclear' : 'missing' }
}

/** The text without its slippage setting, so that percentage is never read as an amount or a share. */
export function stripSlippage(text: string): string {
  if (!new RegExp(SLIPPAGE_WORD, 'iu').test(text)) return text
  return withPercentSigns(text)
    .replace(new RegExp(SLIPPAGE_BEFORE, 'giu'), ' ')
    .replace(new RegExp(SLIPPAGE_AFTER, 'giu'), ' ')
}

/** Removes addresses, explicit memo tails and slippage values before extracting a whole number token. */
function amountText(prompt: string): string {
  const instruction = withoutMemo(prompt).replace(/0x[a-fA-F0-9]{40}/gi, '')
  return stripSlippage(normalizeAmountWords(instruction))
    // A percentage is a share of a balance, never a token amount ("yüzde 50" is not 50 USDC).
    .replace(/(?:%\s*|(?<!\p{L})y[üu]zde\s+)\d[\d.,]*(?:['’]?s?[ıiuü]n?[ıiuü]?)?(?!\p{L})|\d[\d.,]*\s*(?:%|percent\b)/giu, '')
    // "200'e", "200'ü": the case ending is not part of the number.
    .replace(/(\d)['’][yn]?[aeıiuü](?!\p{L})/giu, '$1')
}

// Maximal token capture avoids turning -1, 1.2.3 or 1e3 into a valid positive prefix.
const FIRST_AMOUNT = String.raw`(?:^|[\s$€])([+-]?(?:\d[\d.,]*|[.,]\d+)(?:[eE][+-]?\d+)?)`

/** The word written right after the first amount ("25 TL" → "TL"); `glued` when nothing separates them ("5x"). */
export function promptAmountUnit(prompt: string): { word: string; glued: boolean } | undefined {
  const match = amountText(prompt).match(new RegExp(`${FIRST_AMOUNT}(\\s*)(\\p{L}+)`, 'iu'))
  return match ? { word: match[3], glued: !match[2] } : undefined
}

/** Says how "1.200" was read, for the message above the card; undefined when no amount was written that way. */
export function groupedAmountNote(prompt: string): string | undefined {
  const written = [...new Set(amountText(prompt).match(/(?<![\p{L}\d.,+-])[1-9]\d{0,2}[.,]\d{2}0(?![.,]?\d)/gu) || [])]
  if (written.length === 0) return undefined
  return written.map((raw) => {
    const fraction = raw.replace(/[.,]?0+$/, '')
    return `"${raw}" was read as ${raw.replace(/[.,]/, '')}. If you meant ${fraction}, write "${fraction}".`
  }).join('\n')
}

/** "fatura 42 için 1 USDC", "1 ya da 2 USDC": more than one number stands in the sentence, so the first may not be the amount. */
export function namesSeveralNumbers(prompt: string): boolean {
  return (amountText(prompt).match(/(?<![\p{L}\d.,])\d[\d.,]*/gu) || []).length > 1
}

export function parseCopilotPromptAmount(prompt: string): CopilotPromptAmount {
  const cleaned = amountText(prompt)
  // A spaced amount (1 000 / 1\u202f000) must not silently become its first group, 1.
  if (/\d[\d.,]*[ \u00a0\u202f]+\d/.test(cleaned)) {
    return { status: 'ambiguous', message: SPACED_AMOUNT_MESSAGE }
  }
  const match = cleaned.match(new RegExp(`${FIRST_AMOUNT}(?=$|[\\s$€?!]|[a-zA-Zğüşöçıİ])`, 'i'))
  return match ? parseCopilotAmount(match[1]) : { status: 'missing' }
}

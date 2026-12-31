// Everyday Turkish and English phrasing for Ask Arco commands.
//
// Requests such as "göndermek istiyorum", "gönderir misin" or "can you send" are rewritten to the
// plain imperative ("gönder", "send") before the intent rules run, so there is one set of rules.
// Only a verb form is ever rewritten. Negations ("göndermek istemiyorum", "gönderme"), how-to
// questions ("nasıl gönderilir"), "can I …" and conditions are left alone and stay blocked.

import { normalizeAmountWords, parseCopilotAmount, SLIPPAGE_WORD, stripSlippage } from './copilotAmount.js'
import { findChainNames, foldChainText } from './copilotChainNames.js'

const I = '[iıİIuüUÜ]'
const A = '[aeAE]'
const NOT_IN_WORD = '(?<![\\p{L}\\d])'
const WORD_END = '(?![\\p{L}\\d])'

const TR_STEMS = [
  'g[öo]nder', 'yolla', '[iİ]let', '[öo]de', '[çc]evir', 'd[öo]n[üu][şs]t[üu]r', 'de[ğg]i[şs]tir', 'g[üu]ncelle', 'takasla', 'swapla',
  'bozdur', 'sat', 'al', 'yat[ıi]r', 'ekle', 'koy', '[çc]ek', '[çc][ıi]kar', 'kald[ıi]r', 'topla',
  'k[öo]pr[üu]le', 'bridgele', 'aktar', 'harca', 'kullan', 'doldur', 'y[üu]kle', 'ta[şs][ıi]', 'yap', 'ba[şs]lat', 'payla[şs]t[ıi]r', 'b[öo]l[üu][şs]t[üu]r', 'ger[çc]ekle[şs]tir', 'haz[ıi]rla', 'olu[şs]tur', 'art[ıi]r', 'azalt', 'd[üu][şs][üu]r', 'y[üu]kselt',
].join('|')

const WISH = new RegExp(
  `${NOT_IN_WORD}(${TR_STEMS}|et)(?:m${A}k\\s+ist(?:iyorum|iyoruz|erim|eriz)|m${A}n${I}\\s+(?:istiyorum|isterim))${WORD_END}`,
  'giu'
)
// "satın" is left out: in "satın al" it means buy, not "please sell".
const POLITE_IMPERATIVE = new RegExp(
  `${NOT_IN_WORD}(?!sat[ıi]n)(${TR_STEMS}|ed)(?:y?${I}n(?:${I}z)?|s${A}n${A}|y?${A}l${I}m|y?${A}y${I}m)${WORD_END}`,
  'giu'
)
const TR_REQUEST = new RegExp(
  `${NOT_IN_WORD}(${TR_STEMS}|ed)(?:y?${A}bil${I}r|${A}r|${I}r|r)\\s+m${I}s${I}n(?:${I}z)?${WORD_END}`,
  'giu'
)

const CONVERB = new RegExp(`${NOT_IN_WORD}(${TR_STEMS}|ed)(?:y?${I}p|[dt]${I}kten\\s+sonra|y?${I}nca|y?${A}rak)${WORD_END}`, 'giu')
const LISTED_WISH = new RegExp(`${NOT_IN_WORD}(${TR_STEMS})m${A}k(?=\\s*(?:,|ve\\s|sonra\\s))`, 'giu')

/** "çevirip gönder", "çevirdikten sonra gönder": the first verb is a step of its own, so it is written as "çevir ve gönder". */
export function splitConverbs(text: string): string {
  return text.replace(LISTED_WISH, '$1').replace(CONVERB, (_m, stem: string) => `${/^ed$/i.test(stem) ? 'et' : stem} ve`)
}

const EN_VERBS =
  '(?:send|transfer|pay|swap|exchange|convert|trade|buy|purchase|sell|deposit|stake|supply|lend|add|zap|provide|put|withdraw|redeem|remove|unstake|claim|harvest|collect|bridge|move|invest|spend|fund|top(?=\\s+up\\b)|change|set|increase|decrease|make(?=\\s+it\\b))'
const EN_WISH = new RegExp(
  `\\b(?:i\\s+(?:want|need|wish|would\\s+(?:like|love))\\s+to|i['’]d\\s+(?:like|love)\\s+to|i\\s+wanna|let['’]?s|let\\s+me)\\s+(?=${EN_VERBS}\\b)`,
  'gi'
)
const EN_REQUEST = new RegExp(
  `\\b(?:can|could|would|will)\\s+you\\s+(?:please\\s+|kindly\\s+|just\\s+|also\\s+)*(?=${EN_VERBS}\\b)`,
  'gi'
)

const TR_TOKEN_SUFFIX =
  '(?:lar|ler)?(?:[ıiuü]m)?(?:l[ıiuü]k|y[ıiuü]|[ıiuü]|n[ıiuü]n|[ıiuü]n|n[ıiuü]|m[ıiuü]n?|y?[ae]|[dt][ae]n|[dt][ae]|m[ae]|m[dt][ae]n?)'
/** "usdcyi eurcye" → "usdc'yi eurc'ye", so case endings are read the same with or without an apostrophe. */
const GLUED_TOKEN = new RegExp(`(?<![\\p{L}\\d])(cirbtc|usdc|eurc|weth|eth|euro|avro|dolar)(${TR_TOKEN_SUFFIX})${WORD_END}`, 'giu')

const hasSize = (text: string) =>
  /\d/.test(text.replace(/0x[a-f0-9]{40}/gi, ' ')) || parseBalanceShare(text) !== undefined
const isRewardClaim = (text: string) =>
  /\b(?:claim|harvest|collect)\b.*\b(?:fees?|rewards?|yield)\b/i.test(text) ||
  /(?:[üu]cret|[öo]d[üu]l|getiri|kazan[çc]).*(?:topla|talep)/i.test(text)

const TOKEN = '(?:cirbtc|usdc|eurc|usdt|weth|eth|wbtc|avax|dolar|euro|avro)'
const NUMBER = '\\d[\\d.,]*(?![\\d.,])'
/** "çekme işlemi yap" names the action to start; without such a verb "çekme" stays "don't withdraw". */
const NOUN_PHRASE = new RegExp(
  `${NOT_IN_WORD}(${TR_STEMS})m${A}(?:\\s+[iİ][şs]lem(?:i(?:ni)?|leri(?:ni)?)?)?\\s+(?:yap|ba[şs]lat|ger[çc]ekle[şs]tir|haz[ıi]rla|olu[şs]tur)${WORD_END}`,
  'giu'
)
const NOUN_VERB = new RegExp(`${NOT_IN_WORD}(g[öo]nder|yat[ıi]r|[çc]ek)${I}m\\s+(?:[iİ][şs]lemi(?:ni)?\\s+)?(?:yap|ba[şs]lat)${WORD_END}`, 'giu')
const word = (pattern: string) => new RegExp(`${NOT_IN_WORD}(?:${pattern})${WORD_END}`, 'giu')
const has = (text: string, pattern: string) => word(pattern).test(text)
const INTO_POOL = "vault['’]?a|kasa(?:ya|ma|m[ıi]za|n[ıi]za)|havuz(?:a|una|uma|umuza)|(?:to|into|in)\\s+(?:(?:the|my)\\s+)?(?:[\\p{L}/]+\\s+){0,2}(?:vault|pool)"
const OUT_OF_POOL = "vault['’]?tan|kasa(?:dan|mdan|m[ıi]zdan|n[ıi]zdan)|havuz(?:dan|undan|umdan)|(?:from|out\\s+of)\\s+(?:(?:the|my)\\s+)?(?:[\\p{L}/]+\\s+){0,2}(?:vault|pool)"
const REWARDS = "(?:[üu]cret|[öo]d[üu]l|getiri|kazan[çc]|fee)[\\p{L}'’]*"

/** "vault'tan havuza 50 USDC taşı" is a withdrawal and a deposit; read as one of them it would run backwards. */
export function movesBetweenVaultAndPool(text: string): boolean {
  if (has(text, INTO_POOL) && has(text, OUT_OF_POOL)) return true
  return has(text, 'aktar') && has(text, "vault['’]?\\p{L}*|kasa\\p{L}*") && has(text, "pool|havuz\\p{L}*")
}

/** Everyday synonyms become the verb the intent rules know. The target and the amount are never invented. */
function canonicalVerbs(text: string): string {
  let result = text
    .replace(NOUN_PHRASE, (_m, stem: string) => stem)
    // "$100" is an amount of USDC unless a token follows it.
    .replace(new RegExp(`\\$\\s*(${NUMBER})(?!\\s*${TOKEN})`, 'giu'), '$1 USDC')
    .replace(new RegExp(`(${NUMBER})\\s*\\$(?!\\s*${TOKEN})`, 'giu'), '$1 USDC')
    // "10 USDC'yi EURC ile değiştir" is an exchange; "USDC yerine EURC" and "EURC olarak değiştir" edit a draft.
    .replace(
      new RegExp(`(${NUMBER}\\s*)(${TOKEN})(?:['’]?(?:y?[ıiuü]|m[ıiuü]))?\\s+(${TOKEN})(?:['’]?y?[ea])?(?:\\s+ile)?\\s+de[ğg]i[şs]tir${WORD_END}`, 'giu'),
      "$1$2'yi $3'ye çevir"
    )
    .replace(new RegExp(`\\bchange\\s+(?=${NUMBER}\\s*${TOKEN}\\s+(?:to|into|for)\\s+${TOKEN}\\b)`, 'giu'), 'swap ')
  result = result.replace(word('havale\\s+(?:et|yap)|[iİ]let'), 'gönder')
  // "10 USDC'yi 0x… ve 0x… arasında paylaştır" is a transfer of one total; the word "toplam" keeps that meaning.
  if (/0x[a-f0-9]{40}/i.test(result) && !has(result, 'g[öo]nder|yolla|[öo]de|aktar|send|transfer|pay')) {
    result = result.replace(word('payla[şs]t[ıi]r|b[öo]l[üu][şs]t[üu]r|b[öo]l'), 'toplam gönder').replace(word('split|divide'), 'in total send')
  }
  if (has(result, REWARDS)) result = result.replace(word('talep(?:\\s+et)?'), 'topla')
  result = result.replace(new RegExp(`(${NOT_IN_WORD}(?:${OUT_OF_POOL})\\s+(?:tamamen\\s+)?)[çc][ıi]k(?:mak\\s+ist(?:iyorum|iyoruz)|ay[ıi]m|al[ıi]m)?${WORD_END}`, 'giu'), '$1çek')
  if (!hasSize(result)) return result
  result = result.replace(NOUN_VERB, (_m, stem: string) => stem).replace(word('move|ta[şs][ıi]'), 'aktar')
  // "invest 50 USDC in WETH" is not a deposit into the USDC/WETH pool.
  if (!has(result, 'eurc|w?eth|cirbtc|w?btc') || has(result, "pool|havuz\\p{L}*|lp|liquidity|likidite")) result = result.replace(word('invest'), 'deposit')
  if (has(result, "vault(?:['’]?\\p{L}{1,4})?|kasa\\p{L}*|faiz\\p{L}*|yat[ıi]r[ıi]ma")) result = result.replace(word('koy'), 'yatır')
  if (has(result, 'aktar') && findChainNames(foldChainText(result), 'bridge').mentions.length === 0) {
    const into = has(result, INTO_POOL)
    const outOf = has(result, OUT_OF_POOL)
    if (into !== outOf && !movesBetweenVaultAndPool(result)) result = result.replace(word('aktar'), into ? 'yatır' : 'çek')
  }
  return result
}

/** Rewrites wishes and polite requests to the imperative, and amounts to digits, for the intent rules. */
export function toImperative(text: string): string {
  let result = normalizeAmountWords(text)
    .replace(GLUED_TOKEN, "$1'$2")
    .replace(WISH, (_m, stem: string) => stem)
    .replace(POLITE_IMPERATIVE, (_m, stem: string) => (/^ed$/i.test(stem) ? 'et' : stem))
    .replace(EN_WISH, '')
  // A request is phrased as a question. Without a size, "can you swap USDC?" asks about a capability.
  const request = result
    .replace(TR_REQUEST, (_m, stem: string) => (/^ed$/i.test(stem) ? 'et' : stem))
    .replace(EN_REQUEST, '')
  if (request !== result && (hasSize(request) || isRewardClaim(request))) {
    // Only the request's own question mark goes; a second question keeps the message read-only.
    result = (request.match(/\?/g) || []).length === 1 ? request.replace(/\?\s*$/, '') : request
  }
  return canonicalVerbs(result)
}

const SHARE_WORDS: Array<[RegExp, number]> = [
  [new RegExp(`${NOT_IN_WORD}(?:all|entire|whole|full|max(?:imum)?|everything|t[üu]m(?:[üu](?:n[üu])?)?|hepsi(?:ni)?|tamam[ıi](?:n[ıi])?|b[üu]t[üu]n)${WORD_END}`, 'giu'), 100],
  [new RegExp(`${NOT_IN_WORD}(?:half|yar[ıi]s[ıi](?:n[ıi])?)${WORD_END}`, 'giu'), 50],
  [new RegExp(`${NOT_IN_WORD}(?:a\\s+)?(?:quarter|[çc]eyre[ğg]i(?:ni)?)${WORD_END}`, 'giu'), 25],
]
const PERCENT = new RegExp(
  `(?:%\\s*|y[üu]zde\\s+)(\\d[\\d.,]*)(?:['’]?s?${I}?n?${I})?${WORD_END}|(\\d[\\d.,]*)\\s*(?:%|percent\\b)`,
  'giu'
)
const withoutSlippage = (text: string) =>
  stripSlippage(
    text
      .replace(/0x[a-f0-9]{40}/gi, ' ')
      .replace(new RegExp(`(?:max(?:imum)?|en\\s+fazla|azami)\\s+(?=(?:%?\\s*[\\d.,]+\\s*%?\\s*)?${SLIPPAGE_WORD})`, 'giu'), '')
  ).replace(/[\d.,]+\s*%\s*(?:fee|pool|tier|apy|apr|havuz\p{L}*)/giu, ' ')

/**
 * Share of a balance the user asked to use ("all my USDC", "USDC'min yarısı", "%25"), as a percent.
 * Undefined when there is none, when two disagree, or for "half a USDC", which is an amount.
 */
export function parseBalanceShare(text: string): number | undefined {
  const cleaned = withoutSlippage(text)
  if (/\b(?:half|quarter)\s+an?\s/i.test(cleaned)) return undefined
  const shares = new Set<number>()
  for (const [pattern, percent] of SHARE_WORDS) if (cleaned.search(pattern) >= 0) shares.add(percent)
  for (const m of cleaned.matchAll(PERCENT)) {
    const parsed = parseCopilotAmount(m[1] || m[2])
    if (parsed.status !== 'valid' || parsed.amount > 100) return undefined
    shares.add(parsed.amount)
  }
  return shares.size === 1 ? [...shares][0] : undefined
}

// "%1 kayma" is a slippage setting, not 1% of a token called "kayma".
const SHARE_TOKEN = '(cirbtc|usdc|eurc|weth|eth|(?!kayma|slip|toler)[a-z]{3,6})'
const TR_SHARE = `(?:(?:%\\s*|y[üu]zde\\s+)\\d[\\d.,]*(?:['’]?s?${I}?n?${I})?|t[üu]m[üu](?:n[üu])?|hepsi(?:ni)?|tamam[ıi](?:n[ıi])?|yar[ıi]s[ıi](?:n[ıi])?|[çc]eyre[ğg]i(?:ni)?)`
const TR_SHARE_OF = new RegExp(`${NOT_IN_WORD}${SHARE_TOKEN}['’](?:n|m|${I}m)?${I}n\\s+${TR_SHARE}${WORD_END}`, 'giu')
const EN_SHARE_OF = new RegExp(
  `\\b(?:all|half|a\\s+quarter|quarter|max(?:imum)?|(?:the\\s+)?(?:entire|whole|full)|\\d[\\d.,]*\\s*(?:%|percent))\\s+(?:of\\s+)?(?:the\\s+)?(?:my\\s+)?(?:entire\\s+|whole\\s+)?${SHARE_TOKEN}\\b`,
  'gi'
)
const TR_SHARE_BEFORE = new RegExp(`${NOT_IN_WORD}(?:t[üu]m|b[üu]t[üu]n|%\\s*\\d[\\d.,]*|y[üu]zde\\s+\\d[\\d.,]*)\\s+${SHARE_TOKEN}${WORD_END}`, 'giu')

/** Splits "USDC'min yarısını EURC'ye çevir" into the text without the share and the token it belongs to. */
export function stripBalanceShare(text: string): { text: string; token?: string } {
  let token: string | undefined
  const take = (replacement: (t: string) => string) => (_m: string, t: string) => {
    if (!/^(?:my|the|of|in|into|to|for|usd)$/i.test(t)) token = token || t
    return replacement(t)
  }
  const result = text
    .replace(TR_SHARE_OF, take((t) => `${t}'i`))
    .replace(EN_SHARE_OF, take((t) => t))
    .replace(TR_SHARE_BEFORE, take((t) => t))
  return { text: result.replace(/\bmy\s+/gi, ''), token }
}

const FOLDED_SHARE = "(?:%\\s*\\d[\\d.,]*(?:'?s?[iu]n?[iu]?)?|yuzde \\d[\\d.,]*|tumu(?:nu)?|hepsi(?:ni)?|tamami(?:ni)?|yarisi(?:ni)?|ceyregi(?:ni)?)"
const FOLDED_PAIR = '[a-z]{3,6} ?[/-] ?[a-z]{3,6}'

/** "EURC yap", "Arbitrum olsun", "hepsi olsun", "alıcıyı 0x… yap", "sadece USDC/EURC": one new value for an open draft. */
function namesDraftValue(foldedText: string): boolean {
  const text = foldedText.replace(/\s+/g, ' ').replace(/[.!\s]+$/, '').trim()
  if (new RegExp(`^(?:only|just|sadece|yalnizca) (?:the )?(?:${FOLDED_PAIR}|vault|kasa)(?: (?:pool|havuz)[a-z']*)?(?: (?:olsun|yap))?$`).test(text)) return true
  const value = text.match(/^(.+?)(?: olarak)? (?:olsun|yap)$/)?.[1]
  if (!value || value.split(' ').length > 5) return false
  if (/^(?:(?:yeni|new) )?(?:(?:alici|adres|hedef|recipient)[a-z]* )*(?:0x[a-z0-9]+|(?:[a-z0-9_-]+\.)+eth)(?:'[a-z]+)?(?: (?:adres|cuzdan|hesa[bp])[a-z]*)?$/.test(value)) return true
  if (new RegExp(`(?:^| )(?:usdc|eurc|weth|eth|cirbtc|euro|${FOLDED_SHARE})$`).test(value)) return true
  if (/(?:^| )(?:ag|agi|agini|network|zincir|zinciri|chain)$/.test(value)) return true
  const { mentions, rest } = findChainNames(value, 'bridge')
  return mentions.some((mention) => !mention.alias.weak || mention.env) && rest.trimEnd().endsWith('|')
}

/** "ters çevir", "reverse it": exchanges the two tokens of a swap draft. A new amount may follow. */
export function isSwapReverse(foldedText: string): boolean {
  const text = foldedText
    .replace(/\d[\d.,]*\s*(?:usdc|eurc|weth|eth|cirbtc)?/g, ' ')
    .replace(/[^a-z ]/g, ' ')
    .replace(/\b(?:swapi|takasi|yonu|olsun|yap|ve|and|make|it|the|swap|direction|pair|please|lutfen)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return /^(?:ters(?:ine)?(?: cevir)?|tersi|reverse|flip)$/.test(text)
}

const EDIT_FILLER =
  /\b(?:make|it|change|set|update|to|the|from|and|ve|amount|size|my|of|a|balance|use|only|just|actually|instead|please|lp|pool|vault|remove|withdraw|olsun|yap|olarak|degistir|guncelle|aslinda|pardon|sadece|yalnizca|lutfen|kadar|usdc|eurc|weth|eth|cirbtc|(?:miktar|tutar|oran|bakiye|havuz|kasa|vault|cekim|likidite)[a-z]*)\b/g

/** True when a share is all a correction names, so "set a stop loss at 5%" never resizes the draft to 5%. */
export function isShareEdit(foldedText: string): boolean {
  if (parseBalanceShare(foldedText) === undefined) return false
  return !/[a-z0-9]/.test(
    withoutSlippage(foldedText)
      .replace(/'[a-z]+/g, ' ')
      .replace(new RegExp(`(?<![a-z0-9])${FOLDED_SHARE}(?![a-z0-9])|\\d[\\d.,]*\\s*(?:%|percent\\b)|\\b(?:all|half|quarter|everything|entire|whole|full|max(?:imum)?|tum|butun)\\b`, 'g'), ' ')
      .replace(EDIT_FILLER, ' ')
  )
}

/** "250 yap", "200 olsun", "miktarı 200e çıkar": a new total for an open draft. A bare number is not one. */
export function isDraftResize(foldedText: string): boolean {
  const text = foldedText.replace(/0x[a-f0-9]{40}/g, ' ')
  return (
    /\d[a-z' ]*\s(?:yap|olsun)(?![a-z])/.test(text) ||
    /\d(?: ?(?:usdc|eurc|w?eth|cirbtc))?(?:'?y?[ea])\s+(?:cikar|cikart|yukselt|dusur|indir|artir|azalt|cek|ayarla)(?![a-z])/.test(text) ||
    namesDraftValue(foldedText) ||
    /\b(?:increase|decrease|raise|lower|reduce|bump)\b/.test(text) ||
    /(?:^|\s)(?:%?\s*\d[\d.,]*\s*(?:[a-z]+\s+)?(?:daha\s+)?|miktar[a-z]*\s+|tutar[a-z]*\s+)(?:artir|azalt|dusur|yukselt)(?![a-z])/.test(text)
  )
}

/** Both take text folded to ASCII lowercase. "50 artır" or "increase by 50" changes the amount BY a number, which must not become the new total. */
export function isRelativeResize(foldedText: string): boolean {
  const text = foldedText.replace(/0x[a-f0-9]{40}/g, ' ')
  if (/\b(?:increase|decrease|raise|lower|reduce|bump)\b/.test(text)) return !/\bto\s+\$?\d/.test(text)
  return /(?:artir|azalt|dusur|yukselt|cikar|indir)(?![a-z])/.test(text) && !/\d(?: ?(?:usdc|eurc|w?eth|cirbtc))?'?y?[ea](?![a-z])/.test(text)
}

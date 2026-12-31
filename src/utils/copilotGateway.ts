// What an Ask Arco message says about the Circle Gateway (Unified Balance): put USDC in, or spend it.
// It only reads words. The card built from it opens the Unified Balance or Send tab, where the user signs.
import { findChainNames, foldChainText } from './copilotChainNames.js'

export type GatewayAction = 'deposit' | 'spend'
export type GatewayRequest =
  | { action: GatewayAction }
  /** Names the Gateway together with a second step, so no single card would be what was asked. */
  | { conflict: 'one-step' | 'needs-wallet' }

/**
 * The Gateway balance as one phrase; its last word says whether money goes in or comes out. In "Gateway'den
 * cüzdanıma" the wallet is the destination, not part of the phrase, or the money would run backwards.
 */
const PHRASE =
  /(?<![a-z0-9'])(?:circle )?(?:gateway|unified (?:usdc )?balance|birlesik (?:usdc )?bakiye)(?:(?:'?d[ae]ki)? (?:unified |usdc )*(?:balance|account|wallet|bakiye|hesa[bp]|cuzdan)[a-z]*(?:'[a-z]+)?|(?:'?[a-z]+)?)(?![a-z0-9'])/g
const STEM = /(?:gateway|balance|account|wallet|bakiye|hesa[bp]|cuzdan)([a-z]*(?:'[a-z]+)?)$/
const INTO_ENDING = /^'?(?:i?mi?z|i?n?i?z|i?m|i?n|s?i|leri)?[ny]?[ae]$/
const OUT_ENDING = /(?:[dt][ae]n|[dt][ae](?:ki)?|l[ae])$/
const PUT = /\b(?:deposit|add|put|fund|top ?up|stake|yatir|yukle|ekle|koy|doldur)\b/
const MOVE = /\b(?:send|transfer|move|pay|bridge|gonder|yolla|aktar|tasi|ode|kopru|koprule|bridgele)\b/
const TAKE = /\b(?:spend|withdraw|use|redeem|pull|harca|cek|kullan)\b/
/** Everyday words that mean "take out" only next to "from the Gateway". */
const TAKE_OUT = /\b(?:take|remove|al|cikar)\b/
const TRADE = /\b(?:swap|swapla|takas|takasla|trade|convert|exchange|cevir|donustur|buy|purchase|sell|sat|satin|bozdur|borrow|repay|borc|lp|zap)\b/
/** Places other than a wallet: the Gateway can only pay out to an address. */
const PLACE = /\b(?:vaults?|kasa[a-z]*|af-?usdc|aave|morpho|veda|pools?|havuz[a-z]*|collateral|teminat[a-z]*|likidite|liquidity)\b/
/** A report about the Gateway or a paid service is another subject. */
const OTHER_SUBJECT = /\b(?:rapor[a-z]*|reports?|akis[a-z]*|flows?|inflows?|outflows?|servis[a-z]*|services?|x402|faucet|muslu[kg][a-z]*)\b/

interface GatewayWords {
  /** Folded text with every Gateway phrase replaced by the plain word "gateway". */
  text: string
  into: boolean
  outOf: boolean
  /** "Base'deki Gateway bakiyem": the network named in front is where the balance sits. */
  located: boolean
}

function gatewayWords(instruction: string): GatewayWords | undefined {
  let named = false
  let into = false
  let outOf = false
  let located = false
  const folded = foldChainText(instruction)
  const text = folded.replace(PHRASE, (phrase, offset: number) => {
    named = true
    const before = folded.slice(0, offset)
    const after = folded.slice(offset + phrase.length)
    const ending = STEM.exec(phrase)?.[1] ?? ''
    const isInto = INTO_ENDING.test(ending) || /\b(?:in)?to (?:my |the |our )*$/.test(before)
    const comesFrom = OUT_ENDING.test(ending) || /\b(?:from|out of|in) (?:my |the |our )*$/.test(before)
    const via = /\b(?:using|with|via|through) (?:my |the |our )*$/.test(before) || /^ (?:ile|uzerinden|kullanarak|araciligiyla)\b/.test(after)
    if (isInto && !comesFrom) into = true
    else if (comesFrom || via) outOf = true
    if (comesFrom && !via) {
      const scan = findChainNames(`${before}gateway`, 'bridge')
      const last = scan.mentions.at(-1)
      if (last && last.role !== 'to' && /\| ?gateway$/.test(scan.rest)) located = true
    }
    return 'gateway'
  })
  return named ? { text, into, outOf, located } : undefined
}

/** `instruction` is the imperative text of the message. */
export function readGatewayRequest(instruction: string): GatewayRequest | undefined {
  const words = gatewayWords(instruction)
  if (!words || OTHER_SUBJECT.test(words.text)) return undefined
  const { text, into } = words
  const puts = PUT.test(text)
  const moves = MOVE.test(text)
  const outOf = words.outOf
  const takes = TAKE.test(text) || (outOf && TAKE_OUT.test(text))
  const trades = TRADE.test(text)
  if (!puts && !moves && !takes && !trades) return undefined
  if (into && outOf) return { conflict: 'one-step' }
  if (into) return trades || takes || (puts && moves) || PLACE.test(text) ? { conflict: 'one-step' } : { action: 'deposit' }
  if (outOf || takes || moves) {
    // "in my Gateway" may still be a deposit: "put 50 USDC in my Gateway".
    if (puts && !moves && !takes && !trades && !PLACE.test(text) && !/\bfrom (?:my |the |our )*gateway/.test(text) && /\bin (?:my |the |our )*gateway/.test(text)) return { action: 'deposit' }
    if (trades || puts || PLACE.test(text)) return { conflict: 'needs-wallet' }
    // "withdraw 20 and send 5" names two amounts, and one card carries only one.
    if ((text.replace(/0x[a-f0-9]+/g, ' ').match(/\d[\d.,]*/g) || []).length > 1) return { conflict: 'one-step' }
    return { action: 'spend' }
  }
  if (trades) return undefined
  return PLACE.test(text) ? { conflict: 'one-step' } : { action: 'deposit' }
}

/** The message without the Gateway's own words, for the network scan, and whether it says where the balance sits. */
export function gatewayRouteText(instruction: string): { text: string; located: boolean } {
  const words = gatewayWords(instruction)
  return words ? { text: words.text, located: words.located } : { text: foldChainText(instruction), located: false }
}

/** True when the money clearly goes to the user's own wallet: "çek", "withdraw", "cüzdanıma". */
export function goesToOwnWallet(instruction: string): boolean {
  const text = gatewayRouteText(instruction).text
  return /\b(?:withdraw|redeem|pull|take|remove|cek|cikar|al)\b/.test(text) || /\b(?:cuzdan|hesab)[a-z]*m[ae]\b|\bto (?:my|our) (?:own )?(?:wallet|account|address)\b|\bkendi(?:me|m[ae])\b|\bto myself\b/.test(text)
}

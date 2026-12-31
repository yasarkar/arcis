// Who a transfer sentence pays: saved names become their addresses, an unknown name is refused, and
// several recipients are read into a list with one amount each. It only reads words; no card, no wallet.
import { parseCopilotAmount } from './copilotAmount.js'
import { findChainNames, foldChainText } from './copilotChainNames.js'
import { foldName, getContacts, isKnownWord, type Contact } from './copilotContacts.js'
import { classifyCopilotIntent, copilotInstructionText, copilotMemoTail } from './copilotIntent.js'

type WordKind = 'address' | 'amount' | 'join' | 'ens' | 'known' | 'mark' | 'name'
interface Word {
  text: string
  /** Folded, without the ending that follows an apostrophe. */
  stem: string
  /** The ending after an apostrophe: "e" in "Ahmet'e". */
  ending: string
  kind: WordKind
  start: number
  end: number
}

const WORD = /0x[\p{L}\d]*(?:['’`´]\p{L}+)?|\d+(?:[.,]\d+)*(?:['’`´]?\p{L}+)?|\p{L}[\p{L}\p{M}\d]*(?:[._-][\p{L}\d]+)*(?:['’`´]\p{L}+)?|[^\s]/gu
const DATIVE = /^[yn]?[ae]$/
const GENITIVE = /^n?[iu]n$/
/** "Ahmet'in cüzdanına", "Ahmet adresine": the noun carries the direction, so the name may stand without it. */
const PLACE_NOUN = /^(?:cuzdan|adres|hesa[bp])/
const TRANSFER = /^(?:gonder|yolla|ode|aktar|send|transfer|pay)$/
const SPLITS = /^(?:paylastir|bolustur|bol|split|divide)$/
/** Money that leaves the Gateway can go to someone else; from a vault it cannot, and the intent rules tell them apart. */
const WITHDRAWS = /^(?:cek|cekin|cekip|withdraw|spend|harca)$/
const NAMES_RECIPIENT = /^(?:alici|recipient|kopru|koprule|bridge|bridgele)/

function readWords(instruction: string): Word[] {
  const words = [...instruction.matchAll(WORD)].map((match): Word => {
    const text = match[0]
    const [stem, ending = ''] = foldName(text).split("'")
    const kind: WordKind = /^0x/i.test(text) ? 'address'
      : /^\d/.test(text) ? 'amount'
      : /^(?:ve|and|ile)$/.test(stem) || /^[,;&+]$/.test(text) ? 'join'
      : !/^\p{L}/u.test(text) ? 'mark'
      : /\.eth$/.test(stem) ? 'ens'
      : isKnownWord(stem) ? 'known' : 'name'
    return { text, stem, ending, kind, start: match.index, end: match.index + text.length }
  })
  // "Base'e", "World Chain ağında": a network is no person. The word before it can decide ("on Ink").
  for (let from = 0; from < words.length; from++) {
    if (!/^\p{L}/u.test(words[from].text)) continue
    for (let to = Math.min(words.length, from + 5); to > from; to--) {
      const span = instruction.slice(words[from].start, words[to - 1].end)
      const before = from > 0 && /^\p{L}/u.test(words[from - 1].text) ? words[from - 1].text : ''
      if (!isNetwork(span, before)) continue
      for (let i = from; i < to; i++) if (words[i].kind !== 'address') words[i].kind = 'known'
      from = to - 1
      break
    }
  }
  return words
}

function isNetwork(span: string, before: string): boolean {
  const leftover = (text: string) => {
    const scan = findChainNames(foldChainText(text), 'bridge')
    return scan.mentions.length > 0 ? scan.rest.replace(/[|\s]+/g, ' ').trim() : undefined
  }
  return leftover(span) === '' || (before !== '' && leftover(`${before} ${span}`) === foldChainText(before))
}

/** Consecutive unknown words. "Ahmet'e" closes its own run, so "Ahmet'e yarın" is a name and another word. */
function nameRuns(words: Word[]): Array<{ from: number; to: number }> {
  const runs: Array<{ from: number; to: number }> = []
  words.forEach((word, index) => {
    if (word.kind !== 'name') return
    const last = runs.at(-1)
    if (last && last.to === index - 1 && !DATIVE.test(words[last.to].ending)) last.to = index
    else runs.push({ from: index, to: index })
  })
  return runs
}

/** The spellings a saved name may have here: as written, or without the Turkish ending glued to it. */
function spellings(run: Word[], next: Word | undefined): string[] {
  const last = run[run.length - 1]
  const name = run.map((word) => word.stem).join(' ')
  const owns = next !== undefined && PLACE_NOUN.test(next.stem)
  if (last.ending) return DATIVE.test(last.ending) || (owns && GENITIVE.test(last.ending)) ? [name] : []
  const found = [name]
  // "ahmete", "ayseye": the ending needs its linking letter after a vowel, and none after a consonant.
  // In "cana" and "aliye" only the contact list can tell whether "n" or "y" belongs to the name, so both are tried.
  if (/[^aeiou][ae]$/.test(name)) found.push(name.slice(0, -1))
  if (/[aeiou][yn][ae]$/.test(name)) found.push(name.slice(0, -2))
  // "metamask2ye"
  if (/\d[yn]?[ae]$/.test(name)) found.push(name.replace(/[yn]?[ae]$/, ''))
  if (owns && /[^aeiou][iu]n$/.test(name)) found.push(name.slice(0, -2))
  if (owns && /[aeiou]n[iu]n$/.test(name)) found.push(name.slice(0, -3))
  return found
}

export type NameReading =
  /** `text` is the message with every saved name replaced by its address. */
  | { text: string; named: Contact[]; problem?: undefined }
  | { text: string; named: Contact[]; problem: 'unknown' | 'network-or-contact' | 'ambiguous' | 'ens' | 'for-contact'; name: string }

/**
 * Reads the names in a transfer, a bridge or a recipient correction. An unknown name is a problem only where
 * a recipient stands, so "kira için" is left alone; there it must be refused, or the money would go to the
 * other recipient alone, or a bridge meant for someone else to the user's own wallet.
 */
export function readRecipientNames(prompt: string, contacts: Contact[] = getContacts()): NameReading {
  const untouched: NameReading = { text: prompt, named: [] }
  const instruction = copilotInstructionText(prompt)
  const words = readWords(instruction)
  const verbs = words.filter((word) => TRANSFER.test(word.stem) || SPLITS.test(word.stem) || NAMES_RECIPIENT.test(word.stem) || WITHDRAWS.test(word.stem))
  // "Ayşe'ye olsun" corrects the recipient of an open card without naming the field.
  const redirects = words.at(-1)?.stem === 'olsun' && words.length <= 4 && words.some((word) => DATIVE.test(word.ending))
  if (verbs.length === 0 && !redirects) return untouched

  const named: Contact[] = []
  const unknown: Array<{ from: number; to: number }> = []
  const replaced = new Set<number>()
  let ambiguous: string | undefined
  let beneficiary: string | undefined
  let text = instruction
  const isAbout = (from: number, to: number) =>
    /^(?:for|from|of)$/.test(words[from - 1]?.stem ?? '') || /^(?:icin|adina|yerine)$/.test(words[to + 1]?.stem ?? '')
  for (const run of nameRuns(words).reverse()) {
    const parts = words.slice(run.from, run.to + 1)
    const forms = spellings(parts, words[run.to + 1])
    const matches = contacts.filter((contact) => forms.includes(foldName(contact.name)))
    if (isAbout(run.from, run.to)) {
      if (!/^(?:from|of)$/.test(words[run.from - 1]?.stem ?? '')) beneficiary ??= matches[0]?.name
      continue
    }
    if (matches.length > 1) ambiguous = parts.map((word) => word.text).join(' ')
    if (matches.length === 0) unknown.push(run)
    if (matches.length !== 1) continue
    named.unshift(matches[0])
    for (let i = run.from; i <= run.to; i++) replaced.add(i)
    const ending = DATIVE.test(parts[parts.length - 1].ending) ? "'e" : ''
    text = `${text.slice(0, words[run.from].start)}${matches[0].address}${ending}${text.slice(words[run.to].end)}`
  }
  const memo = copilotMemoTail(prompt)
  const result = named.length > 0 ? { text: memo ? `${text} ${memo}` : text, named } : untouched
  if (ambiguous) return { ...result, problem: 'ambiguous', name: ambiguous }

  const intent = classifyCopilotIntent(result.text)
  // "alıcıyı Zeynep yap" names no address yet, so the intent rules cannot tell that it edits a draft.
  const isCorrection = (intent.kind === 'correction' || intent.kind === 'other') && words.some((word) => /^(?:alici|recipient)/.test(word.stem)) &&
    words.some((word) => /^(?:yap|olsun|degistir|guncelle|change|set|update|make)$/.test(word.stem))
  const pays = intent.kind === 'command' && (intent.action === 'send' || intent.action === 'gateway_spend' || (intent.action === 'bridge' && words.some((word) => TRANSFER.test(word.stem))))
  // "Ahmet için Base'e köprüle" would otherwise go to the user's own wallet without a word about Ahmet.
  if (beneficiary && named.length === 0 && intent.kind === 'command' && (intent.action === 'bridge' || intent.action === 'gateway_spend') &&
    !words.some((word) => word.kind === 'address')) return { ...result, problem: 'for-contact', name: beneficiary }
  if (!isCorrection && !pays) return result

  const isRecipient = (index: number) => words[index]?.kind === 'address' || replaced.has(index)
  const joinsRecipient = (from: number, to: number) =>
    (words[from - 1]?.kind === 'join' && isRecipient(from - 2)) || (words[to + 1]?.kind === 'join' && isRecipient(to + 2))
  const hasRecipient = words.some((_, index) => isRecipient(index))
  // An ENS name next to a full address is that address's name; joined to a recipient, it is one more person.
  if (words.some((word, index) => word.kind === 'ens' && (named.length > 0 || joinsRecipient(index, index)))) {
    return { ...result, problem: 'ens', name: '' }
  }
  const stands = ({ from, to }: { from: number; to: number }) => {
    const last = words[to]
    const before = words[from - 1]?.stem ?? ''
    return words.slice(from, to + 1).some((word) => DATIVE.test(word.ending)) ||
      /^(?:to|send|pay|transfer)$/.test(before) || joinsRecipient(from, to) || (isCorrection && !hasRecipient) ||
      (!hasRecipient && words[to + 1]?.stem === 'adresine') ||
      (GENITIVE.test(last.ending) && PLACE_NOUN.test(words[to + 1]?.stem ?? '')) ||
      (!hasRecipient && !last.ending && /[^aeiou][ae]$/.test(last.stem))
  }
  const strangers = unknown.reverse().filter(stands)
  if (strangers.length === 0) return result
  const [stranger] = strangers
  // "Can'a 0x… adresine 5 USDC gönder": one name beside the one written address says whose address it is.
  const isLabel = strangers.length === 1 && named.length === 0 &&
    words.filter((word) => word.kind === 'address').length === 1 && words.filter((word) => word.kind === 'amount').length <= 1 &&
    words[stranger.from - 1]?.kind !== 'join' && words[stranger.to + 1]?.kind !== 'join'
  if (isLabel && !isCorrection) return result
  const written = words.slice(stranger.from, stranger.to + 1).map((word) => word.text).join(' ')
  // "Tron'a 5 USDC aktar" may name a person or a network that is not supported.
  const mayBeNetwork = intent.kind === 'command' && intent.action === 'bridge' && !hasRecipient
  return { ...result, problem: mayBeNetwork ? 'network-or-contact' : 'unknown', name: written.replace(/['’`´]\p{L}+$/u, '') }
}

export interface ListedTransfer {
  recipient: string
  /** Decimal string, or undefined when one total is split. */
  amount?: string
}
export type RecipientList =
  | { kind: 'per-recipient'; transfers: ListedTransfer[] }
  /** One total for everyone, to be divided evenly. */
  | { kind: 'split'; total: string; transfers: ListedTransfer[] }
  | { kind: 'problem'; problem: 'amount-missing' | 'each-or-total' | 'amounts-unclear' | 'unit-unclear' | 'repeated'; amount?: string }
  | { kind: 'problem'; problem: 'amount-invalid'; message: string }

const EACH = /\b(?:her ?bir[a-z]*|her kisiye|herkes[a-z]*|hepsine|kisi basi(?:na)?|ayri ayri|each|apiece|per person|every(?:one| one)|per recipient)\b/
const TOTAL = /\b(?:toplam(?:da)?|paylastir|bolustur|esit(?:ce)?|aralarinda|in total|total|split|divide|evenly|equally|between|among)\b/
/** "5'er", "20'şer": five to each. */
const EACH_ENDING = /^[sş]?[ea]r$/

/** Reads "A ve B'ye 5'er USDC", "5 to A and 10 to B". Undefined when fewer than two addresses are named. */
export function readRecipientList(instruction: string): RecipientList | undefined {
  const words = readWords(instruction)
  const paid = words.filter((word) => word.kind === 'address').map((word) => word.text.slice(0, 42))
  const different = new Set(paid.map((address) => address.toLowerCase())).size
  const plain = foldName(instruction.replace(/0x[a-f0-9]{40}/gi, ' ')).replace(/[^a-z0-9]+/g, ' ')
  // The same address twice for one transfer ("to Can (0x…) 0x…") is no list; "5'er" makes it one.
  if (different < 2 && !(paid.length > 1 && /\d [sş]?[ea]r\b/.test(plain))) return undefined
  if (different !== paid.length) return { kind: 'problem', problem: 'repeated' }

  const figures = words.filter((word) => word.kind === 'amount').map((word) => {
    const [, raw, suffix] = /^(\d+(?:[.,]\d+)*)['’`´]?(.*)$/u.exec(word.text)!
    const next = words[words.indexOf(word) + 1]
    const isEach = EACH_ENDING.test(suffix.toLowerCase())
    return { raw, isEach, unclear: (Boolean(suffix) && !isEach && !isKnownWord(foldName(suffix))) || ((!suffix || isEach) && next?.kind === 'name') || next?.text === '%' }
  })
  if (figures.length === 0) return { kind: 'problem', problem: 'amount-missing' }
  if (figures.some((figure) => figure.unclear)) return { kind: 'problem', problem: 'unit-unclear' }
  const amounts: string[] = []
  for (const figure of figures) {
    const parsed = parseCopilotAmount(figure.raw)
    if (parsed.status !== 'valid') return { kind: 'problem', problem: 'amount-invalid', message: parsed.message }
    amounts.push(parsed.decimal)
  }

  const each = figures.some((figure) => figure.isEach) || EACH.test(plain)
  const total = TOTAL.test(plain)
  if (amounts.length === 1) {
    if (each === total) return { kind: 'problem', problem: 'each-or-total', amount: amounts[0] }
    return each
      ? { kind: 'per-recipient', transfers: paid.map((recipient) => ({ recipient, amount: amounts[0] })) }
      : { kind: 'split', total: amounts[0], transfers: paid.map((recipient) => ({ recipient })) }
  }
  // One amount per person is only clear when the two strictly take turns: "A'ya 5, B'ye 10", "5 to A and 10 to B".
  const order = words.filter((word) => word.kind === 'address' || word.kind === 'amount').map((word) => word.kind)
  const takesTurns = order.every((kind, index) => index === 0 || kind !== order[index - 1])
  if (amounts.length !== paid.length || !takesTurns || each || total) return { kind: 'problem', problem: 'amounts-unclear' }
  return { kind: 'per-recipient', transfers: paid.map((recipient, index) => ({ recipient, amount: amounts[index] })) }
}

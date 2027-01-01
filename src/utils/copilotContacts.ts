// Names for saved recipients: "0x… adresini Ahmet olarak kaydet", "kişilerim", "Ahmet'i kişilerden sil".
// A contact is a saved recipient with a label, kept in this browser only, in a list of its own for each wallet. Names are compared exactly
// (case and Turkish letters aside), never by similarity: a near match would pay someone else.
import { isAddress } from 'viem'
import { findChainNames, foldChainText } from './copilotChainNames.js'
import { isTypo } from './copilotUnreadCommand.js'
import {
  areAddressesEqual,
  getAllSavedLabels,
  getSavedRecipients,
  isZeroOrDeadAddress,
  removeSavedRecipient,
  saveRecipient,
  type SavedRecipient,
} from './recentRecipients.js'

export interface Contact {
  name: string
  address: string
}

export type ContactCommand =
  | { action: 'save'; name: string; address: string }
  | { action: 'remove'; name: string }
  | { action: 'list' }
  /** "Yasar'ın adresi ne?", "0x… kimin adresi?" */
  | { action: 'find'; name: string }
  | { action: 'find'; address: string }
  /** Something is missing or unclear, so the app asks and changes nothing. */
  | { action: 'ask'; about: keyof typeof QUESTIONS }

export const MAX_CONTACTS = 50
const MAX_NAME_WORDS = 3
const MAX_NAME_CHARS = 30

/** One spelling for comparison: "AYŞE", "Ayşe" and "ayse" are the same name. */
export function foldName(text: string): string {
  return text.replace(/[İI]/g, 'i').toLowerCase().replace(/ı/g, 'i')
    .normalize('NFD').replace(/\p{M}/gu, '').replace(/[’`´]/g, "'").replace(/\s+/g, ' ').trim()
}

/** Words that already mean something in a transfer, so they are neither a name nor a sign of one. */
const KNOWN_WORDS = new Set((
  'gonder yolla ode aktar kopru koprule bridgele cevir cek harca kullan yap et olsun baslat paylastir bolustur bol degistir guncelle yatir ekle sat al sil ' +
  'send transfer pay move bridge withdraw spend use split divide change set update make it instead actually swap buy sell deposit save delete remove ' +
  'usdc eurc weth eth cirbtc btc wbtc bitcoin ethereum dolar dollar dollars euro euros avro usd eur token tokens coin stablecoin worth circle ' +
  've ile de da bir bu su o icin adina yerine olarak kadar tane adet tam sadece yaklasik toplam toplamda her birine kisi basi basina ayri esit esitce arasinda aralarinda ' +
  'lutfen hemen simdi bugun hizli hizlica bana benim kendi kendime sonra once uzerinden once pardon aslinda merhaba selam tesekkurler sagol evet hayir tamam not ' +
  'to from on via the a an my me our your and with for of in at total each per person apiece every everyone one ones both them all half quarter everything evenly equally between among as is ' +
  'please now just only exactly about some amount address wallet account recipient recipients people contact contacts thanks thank you hey hi hello arco yes no ok network chain max'
).split(' '))
const KNOWN_STEMS = /^(?:cuzdan|adres|hesa[bp]|bakiye|balance|gateway|unified|birlesik|vault|kasa(?:$|[dmny])|havuz|alici|kisi(?:$|[lmny])|rehber|herkes|hepsi|tamami|tumu|yarisi|ceyregi|miktar|tutar)/

/** True for a word (folded, without a case ending) the transfer reader understands by itself. */
export function isKnownWord(folded: string): boolean {
  return KNOWN_WORDS.has(folded) || KNOWN_STEMS.test(folded)
}

/** Contacts of the active wallet (or of `owner`): saved EVM recipients that carry a name. The server has none. */
export function getContacts(owner?: string): Contact[] {
  return getSavedRecipients('evm', undefined, owner)
    .filter((entry): entry is SavedRecipient & { label: string } => Boolean(entry.label?.trim()))
    .map((entry) => ({ name: entry.label.trim(), address: entry.address }))
}

export function contactNameFor(address: string | undefined, contacts: Contact[] = getContacts()): string | undefined {
  return address ? contacts.find((contact) => areAddressesEqual(contact.address, address))?.name : undefined
}

/** The ending of a Turkish noun: "Ahmete", "Ahmetin", "Ayşeye", "Ahmetten", "Ayşeyle". */
const NOUN_ENDING = /^(?:[yn]?[aeiu]|n?[iu]n|[dt][ae]n?|y?l[ae])$/

/**
 * The text with every saved name replaced, for requests that leave the browser: the address next to it would
 * otherwise tell whose it is. Names of all wallets count, because the chat outlives a change of wallet.
 */
export function withoutContactNames(text: string, names: string[] = getAllSavedLabels()): string {
  if (names.length === 0) return text
  const toWords = (source: string) => [...source.matchAll(/[\p{L}\d][\p{L}\p{M}\d]*/gu)]
    .map((match) => ({ folded: foldName(match[0]), start: match.index, end: match.index + match[0].length }))
  const words = toWords(text)
  // The longest name first, so "Ahmet Yilmaz" is not left with its surname.
  const saved = names.map((name) => toWords(name).map((word) => word.folded)).filter((name) => name.length > 0).sort((a, b) => b.length - a.length)
  let result = ''
  let copied = 0
  for (let at = 0; at < words.length; at++) {
    const name = saved.find((parts) => parts.every((part, i) => {
      const word = words[at + i]?.folded
      return word === part || (i === parts.length - 1 && word?.startsWith(part) && NOUN_ENDING.test(word.slice(part.length)))
    }))
    // "can you send" is no message about a contact called Can.
    const isQuestionWord = words[at].folded === 'can' && /^(?:you|i|we|it)$/.test(words[at + 1]?.folded ?? '')
    if (!name || isQuestionWord) continue
    const last = words[at + name.length - 1]
    result += `${text.slice(copied, words[at].start)}[contact]`
    copied = last.end
    at += name.length - 1
  }
  return result + text.slice(copied)
}

/** `REMEMBER` words are also said about other things, so they need "as" / "olarak". */
const SAVE = /^(?:kaydet|sakla|adlandir|isimlendir|etiketle|save|store|label|name|bookmark)$/
const ADD = /^(?:ekle|add)$/
const REMEMBER = /^(?:tanimla|hatirla|register|remember)$/
const REMOVE = /^(?:sil|cikar|kaldir|delete|remove|forget)$/
const CONTACT_NOUN = /^(?:kisi(?:ler)?(?:im|m)?(?:e|den|yi|i|ni|sini|sine)?|rehber(?:im)?(?:e|den|i)?|defter(?:im)?(?:e|ine|den|inden)?|contacts?|book)$/
const AS = /^(?:olarak|adiyla|ismiyle|adinda|isminde|adli|isimli|diye|as)$/
/** "adını Yasar yap", "Yasar adını ver": gives a name without a verb for saving. */
const NAME_NOUN = /^(?:adi|adini|ismi|ismini)$/
const GIVE = /^(?:ver|koy|yap|olsun|degistir)$/
const PLACE = /^(?:adres(?:i|ini|inin|ine|in|e)?|cuzdan(?:i|ini|inin|ine|in|a)?|address|wallet)$/
const FILLER = /^(?:bu|su|the|this|my|to|in|from|with|ile|please|lutfen|kayitli|saved|yeni|new|list(?:em|eme|emden|eye|esine|esinden)?)$/
const REFUSED = /^(?:nasil|how|what|why|which|not|dont|don't|never|kaydetm[ae]|ekleme|silme|if|gonder|send|yolla|transfer|pay|swap|bridge|ode|ilet|aktar|cevir|cek|kopru|koprule|yatir|convert|move|withdraw|deposit)$/
const SHOW_TR = '(?:goster(?:ir misin|sene)?|listele(?:r misin)?|sirala(?:r misin)?|getir(?:ir misin)?|soyle(?:r misin)?|say(?:ar misin)?|ver(?:ir misin)?|ac|neler(?:dir)?|kimler(?:dir)?|hangileri|ne|nerede|var mi|hatirliyor musun)'
const SAVED_TR = '(?:kayitli|kay(?:it e|de)ttigim|kaydedilen|kaydedilmis|sakladigim|ekledigim)'
const LIST = new RegExp(`^(?:${[
  '(?:(?:can|could) you )?(?:(?:show|list|see|view|sort|display|get|give|tell)(?: me)? )?(?:(?:my|the) )?(?:(?:saved|stored) )?(?:contacts|contact list|address book)',
  '(?:(?:can|could) you )?(?:(?:show|list|see|view|sort|display|get|give|tell)(?: me)? )?(?:(?:my|the) )?(?:saved|stored) (?:address(?:es)?|address list|wallets?|recipients|people)',
  '(?:what|which|who) (?:are )?(?:my |the )?(?:(?:saved|stored) (?:addresses|wallets|recipients)|contacts)',
  '(?:what|which) (?:addresses|wallets|contacts) (?:did i save|have i saved|do i have saved|are saved)',
  'do you remember (?:my|the) (?:saved )?(?:addresses|contacts)(?: i saved)?',
  `${SAVED_TR} (?:adres|cuzdan|kisi|alici)(?:ler|lar)?(?:im|m)?i?(?: ${SHOW_TR})?`,
  `(?:kisilerim|adreslerim|rehberim|kisiler|rehber)i?(?: ${SHOW_TR})?`,
  `(?:adres|kisi) (?:defter|liste|rehber)(?:im?|si|m|leri)?(?:n?i)?(?: ${SHOW_TR})?`,
  '(?:hangi|kac) (?:adres|kisi|cuzdan)(?:ler|lar)?i? (?:kaydettim|kayitli)', '(?:kimleri|kimi|neleri) kaydettim', '(?:kimler kayitli|kayitli kimler var)',
  `hatirliyor musun ${SAVED_TR} (?:adres|kisi)(?:ler)?i?`,
].join('|')})$`)
const REMOVE_ALL = new RegExp(`^(?:${SAVED_TR} )?(?:adres|kisi|cuzdan)(?:ler|lar)(?:im)?i(?: hepsini)? (?:sil|kaldir)|^(?:delete|remove) (?:my |the )?(?:(?:saved |stored )?(?:contacts|addresses))$`)
/** Words that change nothing in a request to see the list. */
const LIST_FILLER = /\b(?:lutfen|please|bana|benim|simdi|hemen|tum|butun|all|of)\b/g

/** Asks for the address of `name`, a pattern of folded text. */
const findRule = (name: string) => new RegExp(`^(?:${[
  `(${name})(?:'?n?[iu]n)? (?:kayitli |cuzdan )?adresi(?:ni)?(?: (?:ne|nedir|neydi|hangisi|hatirliyor musun|goster(?:ir misin)?|soyle(?:r misin)?|ver(?:ir misin)?))?`,
  `(${name}) (?:kim|kimdir|kimdi|kayitli mi|(?:kisilerimde|rehberimde|listemde) var mi)`,
  `(?:(?:what(?:'s| is| was)|show(?: me)?|tell me|give me) )?(${name})(?:'s|s)? (?:saved |wallet )?address`,
  `(?:what(?:'s| is| was)|show(?: me)?|tell me|give me) the address (?:of|for) (${name})`, `who is (${name})`, `is (${name}) (?:saved|in my contacts)`,
].join('|')})$`)
const ANY_NAME = "[a-z][a-z0-9 -]{1,40}?"
const FIND_ANY = findRule(ANY_NAME)
const IS_SAVED = new RegExp(`^(${ANY_NAME}) (?:kayitli mi|(?:kisilerimde|rehberimde) var mi)$|^is (${ANY_NAME}) (?:saved|in my contacts)$`)
const OWNER_OF = /^(?:bu )?(?:adres )?(0x[a-f0-9]{40})(?:'?[a-z]{1,3})? (?:(?:bu )?kimin(?:di)?(?: (?:adresi|cuzdani)(?:ydi)?)?|kim(?:dir|e ait)?|kayitli mi|(?:adresi|cuzdani) (?:kimin|kime ait|kayitli mi))$|^(?:whose (?:address |wallet )?is|who is|is) (0x[a-f0-9]{40})(?: saved| in my contacts)?$/

const questionText = (prompt: string) => foldName(prompt.replace(/[.!?"“”]+/g, ' ')).replace(LIST_FILLER, ' ').replace(/\s+/g, ' ').trim()

/** "Yasar'ın adresi ne?" is read only for a saved name: "USDC'nin adresi ne?" is a question for the assistant. */
function readContactQuestion(text: string): ContactCommand | undefined {
  const owner = OWNER_OF.exec(text)
  if (owner) return { action: 'find', address: owner[1] ?? owner[2] }
  if (!FIND_ANY.test(text)) return undefined
  const known = getContacts().find((contact) => findRule(foldName(contact.name).replace(/[^a-z0-9 ]/g, '\\$&')).test(text))
  if (known) return { action: 'find', name: known.name }
  const asked = IS_SAVED.exec(text)
  return asked ? { action: 'find', name: asked[1] ?? asked[2] } : undefined
}

/**
 * True when a message may pair a name with an address, also when this wallet has no such contact: after a change of
 * wallet the chat still holds the answer about the other wallet's contact, and it must not reach the server.
 */
export function mayNameContact(prompt: string): boolean {
  return readContactCommand(prompt) !== undefined || FIND_ANY.test(questionText(prompt))
}

/** "kaydeder misin", "kayıt edebilir misin", "ekler misin", "kaydetmek istiyorum" ask for the same thing as "kaydet". */
const POLITE = new RegExp(
  '(?<!\\p{L})(kaydet|ekle|sil|çıkar|cikar|kald[ıi]r|sakla|adland[ıi]r|isimlendir|etiketle|tan[ıi]mla|hat[ıi]rla)' +
  '(?:(?:(?:[eaıi]?r|y?[ea]bilir)\\s+m[ıi]s[ıi]n(?:[ıi]z)?)|y?[ıi]n(?:[ıi]z)?|y?[ea]l[ıi]m|s[ea]n[ea]|m[ea]k\\s+istiyoru[mz]|m[ea]n[ıi](?:z[ıi])?\\s+istiyorum)(?!\\p{L})', 'giu')

const toPlainOrder = (prompt: string) => prompt.trim()
  // "kayıt et", "kayıt yap", "kaydını yap" are "kaydet" in two words; their endings stay for the next steps.
  .replace(/(?<!\p{L})(?:kay[ıi]t\s*(?:et|ed)|(?:kay[ıi]t|kayd[ıi]n[ıi])\s+yap)/giu, 'kaydet')
  .replace(/(?<!\p{L})kayded(?=er\s+m[ıi]s|in|elim|ebilir\s+m[ıi]s)/giu, 'kaydet')
  .replace(POLITE, '$1')
  .replace(/^(?:(?:can|could|would|will)\s+you|i\s+(?:want|need|would\s+like)\s+(?:you\s+)?to)\s+/i, '')
  .replace(/[.!?\s]+$/, '')

/**
 * Reads a contact command, or nothing: a sentence with an amount or a transfer verb never matches.
 * A request to save that lacks something is answered here with a question. The model has no contact list; asked
 * to save, it invented a "Contacts tab" (seen on Mainnet, 2026-12-26).
 */
export function readContactCommand(prompt: string): ContactCommand | undefined {
  if (/^\s*can\s+(?:i|we)\b/i.test(prompt)) return undefined
  const text = toPlainOrder(prompt)
  const plain = questionText(prompt)
  if (LIST.test(plain) || LIST.test(questionText(text))) return { action: 'list' }
  const question = readContactQuestion(plain)
  if (question) return question

  const words = text.split(/[\s,:;="“”()]+/).filter(Boolean)
  const addresses = words.filter((word) => /^0x/i.test(word))
  const folded = words.map((word, index) => ({ word, index, folded: foldName(word) })).filter((entry) => !/^0x/i.test(entry.word))
  if (folded.some((entry) => REFUSED.test(entry.folded))) return undefined
  const isGrammar = (entry: { folded: string }) =>
    [SAVE, ADD, REMEMBER, REMOVE, CONTACT_NOUN, AS, NAME_NOUN, GIVE, PLACE, FILLER].some((pattern) => pattern.test(entry.folded))
  // "Metamask 2 olarak": a number may end a name. Anywhere else it is an amount, and this is no contact command.
  const isPartOfName = (at: number) => at === folded.length - 1
    ? at > 0 && !isGrammar(folded[at - 1])
    : AS.test(folded[at + 1].folded)
  if (folded.some((entry, at) => /^\W*\d/.test(entry.folded) && !isPartOfName(at))) return undefined

  const has = (pattern: RegExp) => folded.some((entry) => pattern.test(entry.folded))
  const isNamed = has(AS) || has(NAME_NOUN)
  // "Ahmet'i", "Ahmet'in adresini": the ending after an apostrophe is grammar, not part of the name.
  const parts = folded.map((entry) => ({ ...entry, word: entry.word.replace(/['’`´]\p{L}{1,4}$/u, ''), folded: entry.folded.replace(/'[a-z]{1,4}$/, '') }))
    .filter((entry) => !isGrammar(entry))
  // Words from two places in the sentence are not one name, and "Yasar olrak" is not a name either.
  const isOneName = parts.every((entry, i) => (i === 0 || entry.index === parts[i - 1].index + 1) && !isTypo(entry.folded, 'olarak'))
  const name = isOneName ? parts.map((entry) => entry.word).join(' ') : ''

  if (addresses.length === 0) {
    if (has(REMOVE) && has(CONTACT_NOUN) && !REMOVE_ALL.test(plain)) return { action: 'remove', name }
    if (has(REMOVE) && REMOVE_ALL.test(plain)) return { action: 'ask', about: 'remove-one' }
    const wantsContact = has(CONTACT_NOUN) || (isNamed && has(PLACE))
    return (has(SAVE) || has(ADD)) && wantsContact ? { action: 'ask', about: 'address' } : undefined
  }
  const saves = has(SAVE) || (has(ADD) && (has(CONTACT_NOUN) || isNamed || parts.length === 0 || !isOneName)) ||
    (has(REMEMBER) && isNamed) || (has(NAME_NOUN) && has(GIVE))
  if (saves && addresses.length > 1) return { action: 'ask', about: 'one-at-a-time' }
  // "0x…'i Ahmet olarak kaydet": the same goes for the address.
  const address = addresses[0].replace(/['’`´]\p{L}{1,4}$/u, '')
  // Without "as" / "olarak" only a single word is surely a name: "save 0x… Yasar", not "save 0x… to history".
  const isSingleWord = parts.length === 1 && !/^(?:to|in|from|with)$/.test(foldName(words[parts[0].index - 1] ?? ''))
  if (saves) return { action: 'save', name: isNamed || has(CONTACT_NOUN) || isSingleWord ? name : '', address }
  if (addresses.length > 1) return undefined
  if (parts.some((entry) => isTypo(entry.folded, 'kaydet') || isTypo(entry.folded, 'save'))) return { action: 'ask', about: 'verb' }
  // "Yasar: 0x…" pairs a name with an address but does not say what for.
  const paired = /^([^:=]+)[:=]\s*0x[a-f0-9]{40}$|^0x[a-f0-9]{40}\s*[:=]([^:=]+)$/i.exec(text)
  return paired && parts.length > 0 && parts.length <= MAX_NAME_WORDS && parts.length === folded.length && !nameProblem(name)
    ? { action: 'ask', about: 'purpose' } : undefined
}

const QUESTIONS = {
  address: '<strong>Which address?</strong>\n\nNothing was saved. Write the address and a name in one message, e.g. "save 0x... as Ahmet" / "0x... adresini Ahmet olarak kaydet".',
  'one-at-a-time': '<strong>One contact at a time.</strong>\n\nNothing was saved. Your message has more than one address. Write a separate message for each, e.g. "save 0x... as Ahmet" / "0x... adresini Ahmet olarak kaydet".',
  'remove-one': '<strong>Contacts are removed one at a time.</strong>\n\nNothing was removed. Write e.g. "remove Ahmet from my contacts" / "Ahmet\'i kişilerden sil". To see the list, write "my contacts" / "kişilerim".',
  verb: '<strong>Did you want to save this address?</strong>\n\nNothing was saved. The command looks mistyped. Write e.g. "save 0x... as Ahmet" / "0x... adresini Ahmet olarak kaydet".',
  purpose: '<strong>What should happen with this address?</strong>\n\nNothing was saved or prepared. To save it, write e.g. "save 0x... as Ahmet" / "0x... adresini Ahmet olarak kaydet". To send, write the amount too, e.g. "send 5 USDC to 0x..." / "0x... adresine 5 USDC gönder".',
} as const

/** Why a name cannot be used, or undefined. A name that means something else would change what a sentence does. */
function nameProblem(name: string): string | undefined {
  if (!name) return '<strong>Which name?</strong>\n\nNothing was saved. Write the address and a name, e.g. "save 0x... as Ahmet" / "0x... adresini Ahmet olarak kaydet".'
  const words = name.split(' ')
  if (words.length > 1 && words.some((word) => /^\d+$/.test(word))) {
    return '<strong>Write the number without a space.</strong>\n\nNothing was saved. A number belongs to the word before it, e.g. "Metamask2".'
  }
  if (name.length < 2 || name.length > MAX_NAME_CHARS || words.length > MAX_NAME_WORDS || !words.every((word) => /^\p{L}[\p{L}\p{M}\d]*(?:-\p{L}[\p{L}\p{M}\d]*)*$/u.test(word))) {
    return '<strong>This name cannot be used.</strong>\n\nNothing was saved. A name has one to three words of letters and digits, and each word starts with a letter.'
  }
  // "USDC2" and "Base2" are as misleading as "USDC" and "Base".
  const isReserved = words.map(foldName).flatMap((word) => [word, word.replace(/\d+/g, '')].filter((form) => form === word || form.length > 2)).some((word) => isKnownWord(word) || findChainNames(foldChainText(`to ${word}`), 'bridge').mentions.length > 0)
  return isReserved
    ? `<strong>"${name}" cannot be used as a name.</strong>\n\nNothing was saved. It contains a word that Ask Arco reads as a token, a network or a command. Choose another name.`
    : undefined
}

/** Saves, removes or lists contacts and says what happened. It moves no funds and leaves an open card alone. */
export function answerContactCommand(command: ContactCommand, walletAddress?: string): string {
  if (command.action === 'ask') return QUESTIONS[command.about]
  if (!walletAddress) return '<strong>Connect a wallet first.</strong>\n\nEach wallet has its own contacts. Nothing was changed.'
  const contacts = getContacts()
  if (command.action === 'find') {
    const found = 'address' in command
      ? contacts.find((contact) => areAddressesEqual(contact.address, command.address))
      : contacts.find((contact) => foldName(contact.name) === foldName(command.name))
    if (found) return `<strong>${found.name}</strong>: <code>${found.address}</code>`
    return 'address' in command && areAddressesEqual(command.address, walletAddress)
      ? '<strong>That is your own wallet.</strong>'
      : '<strong>Not in the contacts of this wallet.</strong>\n\nEach wallet has its own contacts. Write "my contacts" / "kişilerim" to see the list.'
  }
  if (command.action === 'list') {
    if (contacts.length === 0) return '<strong>This wallet has no saved contacts.</strong>\n\nEach wallet has its own contacts. To add one, write e.g. "save 0x... as Ahmet" / "0x... adresini Ahmet olarak kaydet". Names stay in this browser.'
    contacts.sort((a, b) => a.name.localeCompare(b.name, 'tr'))
    return `<strong>Your saved contacts:</strong>\n${contacts.map((contact) => `• <strong>${contact.name}</strong>: <code>${contact.address}</code>`).join('\n')}`
  }
  const named = contacts.find((contact) => foldName(contact.name) === foldName(command.name))
  if (command.action === 'remove') {
    if (!named || !command.name) return '<strong>No saved contact has this name.</strong>\n\nNothing was removed. Write "my contacts" / "kişilerim" to see the list.'
    removeSavedRecipient(named.address)
    return contactNameFor(named.address) ? notStored() : `<strong>${named.name}</strong> was removed from your contacts.`
  }

  const badName = nameProblem(command.name)
  if (badName) return badName
  const { address } = command
  if (!/^0x[a-f0-9]{40}$/i.test(address) || isZeroOrDeadAddress(address)) {
    return '<strong>Invalid address.</strong>\n\nNothing was saved. A wallet address has exactly 40 characters (0-9, a-f) after 0x and is not the zero address.'
  }
  // Mixed case carries a checksum; one that does not match means a character was mistyped.
  if (!isAddress(address, { strict: true })) {
    return '<strong>This address looks mistyped.</strong>\n\nNothing was saved. Its upper and lower case letters do not match its checksum. Copy the full address again.'
  }
  if (walletAddress && areAddressesEqual(address, walletAddress)) {
    return '<strong>That is your own wallet.</strong>\n\nNothing was saved. A contact is someone you send to.'
  }
  if (named && !areAddressesEqual(named.address, address)) {
    return `<strong>${named.name} is already saved with another address.</strong>\n\nNothing was changed. The saved address is <code>${named.address}</code>. Remove that contact first, or choose another name.`
  }
  const isNew = !contactNameFor(address, contacts)
  if (isNew && contacts.length >= MAX_CONTACTS) {
    return `<strong>Your contact list is full.</strong>\n\nNothing was saved. It holds ${MAX_CONTACTS} names; remove one first.`
  }
  saveRecipient({ address, chainFamily: 'evm', label: command.name })
  if (contactNameFor(address) !== command.name) return notStored()
  return `<strong>${command.name}</strong> is saved: <code>${address}</code>\n\nCheck every character of the address. You can now write e.g. "send 5 USDC to ${command.name}". The name is kept for this wallet, in this browser only.`
}

const notStored = () => '<strong>Your contacts could not be changed.</strong>\n\nThis browser did not store the change. Check that it allows site data, then try again.'

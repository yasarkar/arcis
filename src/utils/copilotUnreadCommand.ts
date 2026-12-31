// "0x… adresine 1 USDC gnder" asks for a transaction, but no reader knows the verb. Without this check the model
// answered it like a chat message and announced a card that never opened (seen on Mainnet, 2026-12-26).
import { foldChainText } from './copilotChainNames.js'

/** Command verbs as they are compared (folded) and as they are shown. */
const VERBS: Array<[folded: string, shown: string]> = [
  ['gonder', 'gönder'], ['yolla', 'yolla'], ['aktar', 'aktar'], ['cevir', 'çevir'], ['yatir', 'yatır'], ['koprule', 'köprüle'],
  ['send', 'send'], ['swap', 'swap'], ['transfer', 'transfer'], ['bridge', 'bridge'], ['deposit', 'deposit'], ['withdraw', 'withdraw'], ['convert', 'convert'],
]

/** One letter missing, added or changed, or two neighbors swapped. */
function isOneSlipAway(word: string, verb: string): boolean {
  if (word === verb || Math.abs(word.length - verb.length) > 1) return false
  let start = 0
  while (start < word.length && word[start] === verb[start]) start++
  let end = 0
  while (end < Math.min(word.length, verb.length) - start && word[word.length - 1 - end] === verb[verb.length - 1 - end]) end++
  const left = word.slice(start, word.length - end)
  const right = verb.slice(start, verb.length - end)
  return Math.max(left.length, right.length) <= 1 || (left.length === 2 && left[0] === right[1] && left[1] === right[0])
}

/** "sent", "sen" and "spend" are words of their own, so a short verb is only recognized with its letters swapped. */
export const isTypo = (word: string, verb: string) =>
  isOneSlipAway(word, verb) && (verb.length > 4 || [...word].sort().join('') === [...verb].sort().join(''))

/** The question for an order whose verb is misspelled or missing. Only for a message no other rule could read. */
export function unreadCommandGuidance(instruction: string, namesAmount: boolean): string | undefined {
  const text = foldChainText(instruction)
  const hasAddress = /0x[a-f0-9]{40}/i.test(instruction)
  if (!namesAmount && !hasAddress) return undefined
  const words = text.replace(/([a-z])['’][a-z]+/g, '$1').split(/[^a-z0-9]+/)
  for (const word of words) {
    const verb = VERBS.find(([folded]) => isTypo(word, folded))
    if (verb) {
      return `<strong>Did you mean "${verb[1]}"?</strong>\n\nAsk Arco does not know the word "${word}", so nothing was prepared and no card was opened. Write the whole sentence again with "${verb[1]}".`
    }
  }
  if (!namesAmount || !hasAddress) return undefined
  return '<strong>What should happen with this amount?</strong>\n\nYour message has an address and an amount, but no command Ask Arco knows. Nothing was prepared and no card was opened. To send, write e.g. "send 5 USDC to 0x..." / "0x... adresine 5 USDC gönder".'
}

// "Once the transaction is sent" explains; it does not announce.
const NOT_CLAIMED = '(?<!(?:no|once|after|when|if|until|before) (?:the |your |a )?)'
/** Words with which a reply says that a card is there or a transaction is under way. */
const CLAIMS_CARD = new RegExp([
  'kart[a-z]* (?:aciliyor|acildi|aciyorum|actim|hazirlaniyor|hazirlandi|hazir)(?![a-z]| degil)', '(?:asagidaki|ekrandaki) (?:onay )?kart',
  '(?:gonderim|transfer|swap|takas|kopru|islem)[a-z]* (?:talebi[a-z]*|istegi[a-z]*)? ?(?:alindi|hazirladim|hazirlandi|baslatildi|baslatiyorum|gonderildi|tamamlandi)(?![a-z])',
  '(?:karti|islemi|transferi|gonderimi|swapi|takasi|kopruyu) (?:hazirladim|hazirliyorum|baslattim)',
  `${NOT_CLAIMED}card (?:is|has been|was) (?:open|ready|prepared|shown)`, 'card (?:below|is opening)', '(?:below|opening) (?:the |a |your )?(?:\\w+ )?card',
  "(?:i have|i've|i) (?:prepared|opened|submitted|initiated|started|sent) (?:the|your|a|an)(?! (?:question|summary|answer|list|overview))",
  `${NOT_CLAIMED}(?:transfer|send|swap|bridge|transaction) (?:request )?(?:has been |is |was )?(?:received|prepared|submitted|initiated|sent)(?![a-z])`,
].join('|'))

/** Only the browser stores contacts, and it answers those commands itself, so the model never saved or removed one. */
const CLAIMS_CONTACT = new RegExp([
  '(?:kisi|adres|rehber|cuzdan)[^.!?]{0,80} (?:kaydedildi|kaydettim|kayit edildi|eklendi|ekledim|silindi|sildim)(?![a-z])',
  `${NOT_CLAIMED}(?:contact|address|wallet)[^.!?]{0,60} (?:has been|is now|was) (?:saved|added|removed|stored)(?![a-z])`,
  "(?:i have|i've) (?:saved|added|removed|stored) (?:the|your|this|a|0x)",
].join('|'))

/** The model's text when it announces a card or a contact although the app made none; it is never shown as it is. */
export function withoutFalseCard<T extends { message: string; actionPayload?: unknown }>(result: T): T {
  if (result.actionPayload) return result
  const text = foldChainText(result.message).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  if (CLAIMS_CONTACT.test(text)) {
    return { ...result, message: '<strong>Your contacts were not changed.</strong>\n\nAsk Arco did not read your message as a contact command. Write e.g. "save 0x... as Ahmet" / "0x... adresini Ahmet olarak kaydet". To see the list, write "my contacts" / "kişilerim".' }
  }
  if (!CLAIMS_CARD.test(text)) return result
  return {
    ...result,
    message: '<strong>No card was opened.</strong>\n\nNothing was prepared or sent. Ask Arco did not read your message as a command. Write what to do, how much and where, e.g. "send 5 USDC to 0x..." / "0x... adresine 5 USDC gönder".',
  }
}

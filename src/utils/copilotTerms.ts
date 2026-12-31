// Words of a command that no card can honor: a later time, a condition, a repetition, "all but 5 USDC". Reading
// past them would open a card for something else, so the command is answered and nothing is prepared.
import { foldChainText } from './copilotChainNames.js'

export type UnsupportedTerm = 'time' | 'condition' | 'repeat' | 'rest' | 'memo'

const UNIT = '(?:dakika|dk|saniye|saat|gun|hafta|ay|yil|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)'
const FEW = '(?:bir|iki|uc|dort|bes|alti|on|yarim|birkac|an?|one|two|three|four|five|six|ten|few|half an)'
const WEEKDAY = '(?:pazartesi|sali|carsamba|persembe|cuma|cumartesi|pazar gunu|monday|tuesday|wednesday|thursday|friday|saturday|sunday)'
const PERIOD = `(?:gun|hafta|ay|yil|saat|sabah|aksam|gece|day|week|month|year|hour|morning|evening|night|${WEEKDAY})`

const MONTH = '(?:ocak|subat|mart|nisan|mayis|haziran|temmuz|agustos|eylul|ekim|kasim|aralik|january|february|march|april|may|june|july|august|september|october|november|december)'

const words = (...patterns: string[]) => new RegExp(`(?<![a-z0-9'])(?:${patterns.join('|')})(?![a-z])`)

const TIME = words(
  // "5 dakika sonra 1 USDC": the 5 is no amount either.
  `\\d+ ?${UNIT}(?:'?(?:da|de|ya|ye|a|e)|lik|luk)?`,
  `${FEW} ${UNIT} (?:sonra|icinde|later|from now)`, `in ${FEW} ${UNIT}`,
  // "15 Ocak'ta 1 USDC": the 15 is a day.
  `\\d{1,2} ?${MONTH}(?:'?(?:da|de|ta|te))?`, `${MONTH} \\d{1,2}(?:st|nd|rd|th)?`, 'ayin \\d{1,2}[a-z\']*',
  'saat \\d+', '\\d{1,2}:\\d{2}', '\\d{1,2} ?(?:am|pm)',
  'yarin(?:a|ki)?', '(?:obur|ertesi) gun', 'bu (?:aksam|gece)', 'haftaya', 'ay (?:basi|sonu)[a-z]*',
  `(?:her|gelecek|onumuzdeki|next|every|each) ${PERIOD}`, '(?:gunluk|haftalik|aylik|yillik|duzenli) olarak',
  `${WEEKDAY}(?!')`, 'tomorrow', 'tonight', 'later', 'every ?day', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'scheduled?', 'recurring'
)
// "geçerse", "düşerse", "ulaşırsa"; not the English "reverse" or "universe".
const CONDITION = words(
  'eger', 'ise', 'varsa', 'yoksa', '(?![a-z]*(?:verse|course|burse|merse)(?![a-z]))[a-z]{2,}[aeiu]rs[ae]',
  '(?:ol|gel|in|cik|dus|ulas|gec|bit|art|yuksel)[aeiu]?[iu]nc[ae]', 'when', 'whenever', 'unless', 'until', 'as soon as', 'once (?:it|the|my|usdc|eurc|w?eth|price)'
)
const REPEAT = words(
  '(?:\\d+|iki|uc|dort|bes|alti|yedi|sekiz|dokuz|on|birkac|bir kac) ?(?:kere|kez|defa|sefer)', 'twice', 'thrice',
  '(?:\\d+|two|three|four|five|six|ten|several|multiple|a few) times'
)
const REST = words(
  "haric(?:inde)?", 'disinda', 'kalsin', 'kalacak', 'birak(?:ip|arak)?', '(?:geri )?kalan(?:i|ini|lari|larini)?', 'geris?ini', 'except(?: for)?', 'excluding',
  '(?:all|everything) but', 'leave', 'leaving', 'keep', 'keeping', 'the rest', 'remaining', 'remainder'
)
/** "kira notuyla": without quotation marks nobody can tell where the memo starts. */
const LOOSE_MEMO = words('(?:notuyla|notu ile|mesajiyla|mesaji ile|aciklamasiyla|aciklamasi ile|memosuyla)')

/** The first kind of word a card cannot honor. Takes the instruction without its memo. */
export function readUnsupportedTerm(instruction: string): UnsupportedTerm | undefined {
  const text = foldChainText(instruction)
  if (LOOSE_MEMO.test(text)) return 'memo'
  if (CONDITION.test(text)) return 'condition'
  if (TIME.test(text)) return 'time'
  if (REPEAT.test(text)) return 'repeat'
  if (REST.test(text)) return 'rest'
  return undefined
}

export const UNSUPPORTED_TERM_REPLIES: Record<UnsupportedTerm, string> = {
  time: '<strong>Ask Arco cannot schedule a transaction.</strong>\n\nNothing was prepared. A card is for one transaction that you confirm now. When you want to make it, write the request again without the time.',
  condition: '<strong>Ask Arco cannot wait for a condition.</strong>\n\nNothing was prepared. It does not watch prices or balances. When you want to make the transaction, write the request again without the condition.',
  repeat: '<strong>One card makes one transaction.</strong>\n\nNothing was prepared. Write the request without the number of times. After the transaction is confirmed, you can write it again.',
  rest: '<strong>Write the exact amount to use.</strong>\n\nNothing was prepared. Ask Arco does not work out what is left after an amount you keep. Write "my balance" / "bakiyem" to see it, then write the amount.',
  memo: '<strong>Where does the memo start?</strong>\n\nNothing was prepared or changed. Write the memo at the end, e.g. "send 5 USDC to 0x... memo: rent" / "0x... adresine 5 USDC gönder not: kira". On an open card write only "memo: rent" / "not: kira".',
}

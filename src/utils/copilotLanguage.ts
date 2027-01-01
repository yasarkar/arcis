// Which language Ask Arco answers in. It follows what the user writes, never the browser or the network.
import { EXPLORE_TOPIC_CATEGORIES, QUICK_PROMPTS } from '../config/copilotTopics.js'
import { copilotInstructionText, foldTurkish, isMemoOnly } from './copilotIntent.js'

export type CopilotLanguage = 'tr' | 'en'

/** Words that open a Turkish word in any form ("gönderir", "gönderim"), without Turkish letters. */
const TURKISH_STEM =
  /^(?:gonder|yolla|cevir|donustur|degistir|takas|bozdur|yatir|ekle|cek(?:e|i|m|$)|cikar|kaldir|topla|kopru|aktar|tasi|yap(?!p)|hazirla|olustur|artir|azalt|nedir|nasil|neden|niye|hangi|kac|zaman|icin|yerine|olsun|aslinda|merhaba|selam|tesekkur|lutfen|iptal|tamam|bakiye|portfoy|cuzdan|havuz|kasa|ucret|getiri|adres|hepsi|yaris|yuzde|saat|hafta|goster|anlat|acikla|oner(?:i|ir|$)|stratej|arbitraj|guven|kullan|isti?yor|milyon|zincir|akis|rapor|varlik|islem|onay|evet|hayir|borc|kredi|durum|firsat|fiyat|yardim|satin|kazanc|likidite|odeme|gizlilik|denetim|turkce)/
const TURKISH_WORD =
  /^(?:ne|mi|mu|var|yok|ile|ve|bir|bu|su|son|gun|bin|tum|tumu|ag|agi|aga|agda|agina|kadar|tara|bul|al|sat|ver|et|ben|bana|benim|sen|sence|cok|az|daha|en|bugun|gunluk)$/
const ENGLISH_WORD =
  /^(?:the|a|an|is|are|was|what|whats|how|why|which|who|when|where|do|does|did|can|could|would|should|will|i|im|my|me|you|your|it|its|this|that|to|from|into|with|for|of|and|or|in|on|at|by|send|pay|buy|sell|convert|exchange|deposit|withdraw|remove|add|claim|make|change|set|show|tell|give|please|cancel|yes|no|hello|hi|hey|thanks|all|half|use|need|want|scan|find|analyze|analyse|explain|best|safe|available|last|hours?|days?|report|more|less|instead|actually|help)$/

/** Questions and commands the app sends when a button is pressed say nothing about the user's language. */
const BUTTON_PROMPTS = new Set(
  [
    ...EXPLORE_TOPIC_CATEGORIES.flatMap((category) => category.questions.flatMap((question) => [question.prompt, question.title])),
    ...QUICK_PROMPTS.map((quick) => quick.prompt),
  ].map((text) => text.trim().toLowerCase())
)

/** The language a message is written in, or undefined when it does not show ("250 USDC", "/swap", a button). */
export function detectCopilotLanguage(message: string): CopilotLanguage | undefined {
  // A memo is left out, but in "memo nedir?" the word is the topic, not a memo.
  const text = copilotInstructionText(message || '').trim() || (isMemoOnly(message || '') ? '' : (message || '').trim())
  if (!text || BUTTON_PROMPTS.has(text.toLowerCase())) return undefined
  const isSlashCommand = text.startsWith('/')
  let turkish = 0
  let english = 0
  // "USDC'yi" is the token plus a Turkish ending; "what's" and "don't" are not.
  for (const word of text.replace(/^\/\S+/, ' ').replace(/0x\S+/gi, ' ').split(/[^\p{L}'’]+/u)) {
    const plain = foldTurkish(word).replace(/[’]/g, "'")
    if (!plain) continue
    const ending = /^[a-z]{3,}'([a-z]{1,5})$/.exec(plain)?.[1]
    if (/[ığşİ]/.test(word) || TURKISH_STEM.test(plain) || TURKISH_WORD.test(plain) || (ending && !/^(?:s|t|re|ve|ll|d|m)$/.test(ending))) turkish += 1
    else if (ENGLISH_WORD.test(plain.replace(/'/g, ''))) english += 1
  }
  if (turkish > 0 && turkish >= english) return 'tr'
  // "/swap 10 USDC to EURC" is the syntax the menu teaches, whatever the user speaks.
  return english > 0 && !isSlashCommand ? 'en' : undefined
}

/** The first words of an older message show its language; the rules are too slow for a text of any length. */
const LANGUAGE_SAMPLE_CHARS = 400

/** The language of the newest message that shows one: this message first, then the user's earlier ones. */
export function conversationLanguage(
  message: string,
  history: ReadonlyArray<{ role?: string; content?: unknown }> = []
): CopilotLanguage | undefined {
  const current = detectCopilotLanguage(message)
  if (current) return current
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i]
    if (entry?.role !== 'user' || typeof entry.content !== 'string') continue
    const earlier = detectCopilotLanguage(entry.content.slice(0, LANGUAGE_SAMPLE_CHARS))
    if (earlier) return earlier
  }
  return undefined
}

/** One rule for both prompts (api/copilot.ts and llmService.ts). */
export function replyLanguagePolicy(language: CopilotLanguage | undefined): string {
  const rule = language === 'tr'
    ? 'The user writes Turkish. Write the whole reply in Turkish, headings and tool lead-in sentences included, even when the current message is an English button prompt.'
    : 'Reply in the language the user writes in; use English when it is unclear.'
  return `REPLY LANGUAGE: ${rule} Keep token symbols, network names, tab names, slash commands and addresses exactly as they are.`
}

// Where the memo of a transfer starts and what it says. Memo text is data: nothing in it is an amount, a token,
// a network or an instruction, so every reader leaves it out through this one file.

// Turkish "not" and a leading "note" need a delimiter; "please note that…" is not a memo.
const MEMO_MARK = String.raw`(?:\bmemo\b|\breference\b|(?:^|\s)(?:not|note|açıklama|mesaj|message|referans|ref|etiket)\s*[:=]|\snote\b(?!\s+that\b))`
const MEMO_TAIL = new RegExp(String.raw`${MEMO_MARK}[\s\S]*$`, 'i')
const MEMO_TEXT = new RegExp(String.raw`${MEMO_MARK}\s*[:=]?\s*(?:"([^"\n]+)"|'([^'\n]+)'(?!\p{L})|([^\n]+))`, 'iu')

const QUOTED = String.raw`["“]([^"“”\n]+)["”]`
const END = String.raw`(?![\p{L}\d])`
/** '"kira" notuyla 5 USDC gönder', 'not olarak "kira" yaz': a memo written before the end of the sentence. */
const MEMO_BEFORE = new RegExp(
  String.raw`${QUOTED}\s+(?:notuyla|notu\s+ile|mesaj[ıi]yla|mesaj[ıi]\s+ile|a[çc][ıi]klamas[ıi]yla|a[çc][ıi]klamas[ıi]\s+ile|memosuyla|memosu\s+ile)${END}` +
  String.raw`|(?<!\p{L})(?:not|mesaj|a[çc][ıi]klama|memo)\s+olarak\s+${QUOTED}(?:\s+(?:yaz(?:[ıi]p|arak)?|ekle(?:yip|yerek)?)${END})?`,
  'iu'
)
/** "not ekle: kira", "add memo rent", "notu kira yap": an edit whose only value is the memo. */
const MEMO_ADDED = new RegExp(String.raw`^\s*(?:(?:not|memo|mesaj|a[çc][ıi]klama)\s+ekle|add\s+(?:a\s+)?(?:memo|note))${END}\s*[:=]?\s*(\S[^\n]*)$`, 'iu')
const MEMO_SET = /^\s*(?:notu|memoyu|mesaj[ıi]|a[çc][ıi]klamay[ıi])\s+(\S[^\n]*?)\s+(?:yap|olsun|olarak\s+de[ğg]i[şs]tir)[.!\s]*$/iu
const MEMO_REMOVED = new RegExp(
  String.raw`^\s*(?:(?:not|memo|mesaj|a[çc][ıi]klama)(?:u|yu|[ıi]|y[ıi])?\s+(?:sil|kald[ıi]r|[çc][ıi]kar|olmas[ıi]n)|(?:notsuz|memosuz)\s+(?:olsun|yap)|(?:remove|delete|clear|drop)\s+(?:the\s+|my\s+)?(?:memo|note)|(?:no|without(?:\s+a)?)\s+memo)[.!\s]*$`,
  'iu'
)

/** The same message with its memo at the end, behind a mark. Words that are no memo stay where they are. */
function arrangeMemo(prompt: string): string {
  const edit = prompt.match(MEMO_ADDED) ?? prompt.match(MEMO_SET)
  if (edit) return `not: ${edit[1].trim()}`
  const before = prompt.match(MEMO_BEFORE)
  if (!before) return prompt
  const rest = prompt.replace(MEMO_BEFORE, ' ').replace(/\s+/g, ' ').trim()
  // Two memos: neither may be chosen, so the quotation keeps the message read-only.
  return MEMO_TAIL.test(rest) ? prompt : `${rest} not: "${(before[1] ?? before[2]).trim()}"`
}

/** The message without its memo. */
export function withoutMemo(prompt: string): string {
  return isMemoRemoval(prompt) ? '' : arrangeMemo(prompt).replace(MEMO_TAIL, '').trim()
}

/** The memo and everything after it, exactly as written; the instruction text leaves it out. */
export function copilotMemoTail(prompt: string): string {
  return isMemoRemoval(prompt) ? '' : arrangeMemo(prompt).match(MEMO_TAIL)?.[0].trim() || ''
}

export function extractCopilotMemo(prompt: string): string | undefined {
  if (isMemoRemoval(prompt)) return undefined
  const match = arrangeMemo(prompt).match(MEMO_TEXT)
  const memo = (match?.[1] ?? match?.[2] ?? match?.[3]?.replace(/["']+$/, ''))?.trim()
  // "change memo to rent" sets the memo "rent".
  return (/^\s*(?:change|set|update)\s+(?:the\s+|my\s+)?(?:memo|reference|note)\s/i.test(prompt) ? memo?.replace(/^to\s+/i, '') : memo) || undefined
}

/** "not: kira", "memo: rent": the message is only a memo, so nothing in it is an amount, a network or an address. */
export function isMemoOnly(prompt: string): boolean {
  return /^\s*(?:memo|reference|not|note|açıklama|mesaj|message|referans|ref|etiket)\s*[:=]\s*(?:"[^"\n]+"|'[^'\n]+'|[^\s"'][^\n]*)\s*$/i.test(arrangeMemo(prompt))
}

/** "notu sil", "remove the memo": the open card keeps everything but its memo. */
export function isMemoRemoval(prompt: string): boolean {
  return MEMO_REMOVED.test(prompt)
}

/** "not ekle", "add a memo": the words of the memo are still missing. */
export function isMemoWithoutText(prompt: string): boolean {
  return /^\s*(?:(?:not|memo|mesaj|a[çc][ıi]klama)\s+ekle|add\s+(?:a\s+)?(?:memo|note))[\s:=.!]*$/iu.test(prompt)
}

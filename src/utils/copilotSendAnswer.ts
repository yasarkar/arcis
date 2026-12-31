// "1 USDC gönder" is answered with a question. The next message may be only the missing part: an address, a
// saved name, or an amount with its token. It completes that one command, which is then read as a new sentence.
import { parseCopilotPromptAmount } from './copilotAmount.js'
import { foldName, getContacts } from './copilotContacts.js'
import { classifyCopilotIntent, copilotInstructionText } from './copilotIntent.js'
import { parseBalanceShare } from './copilotPhrasing.js'
import { readRecipientNames } from './copilotRecipients.js'

const ADDRESS = /^(?:to\s+)?(0x[a-f0-9]{40})(?:'?y[ae])?(?:\s+adres(?:i|ine))?[.!]?$/i
/** A bare number stays unread, as it does on an open card. */
const AMOUNT = /^(\d[\d.,]*\s*(?:usdc|eurc|weth|cirbtc))[.!]?$/i

/** The asked command with the answer in it, or undefined when the answer is not exactly the part it lacks. */
export function completeSendCommand(asked: string | undefined, answer: string): string | undefined {
  if (!asked) return undefined
  const intent = classifyCopilotIntent(asked)
  if (intent.kind !== 'command' || intent.action !== 'send') return undefined
  const text = answer.trim()
  const read = readRecipientNames(asked)
  const hasRecipient = read.named.length > 0 || read.problem !== undefined || /0x[a-z0-9]/i.test(copilotInstructionText(asked))
  const isTurkish = !/\b(?:send|transfer|pay)\b/i.test(copilotInstructionText(asked))

  const amount = text.match(AMOUNT)?.[1]
  if (amount) {
    const isMissing = parseCopilotPromptAmount(asked).status === 'missing' && parseBalanceShare(copilotInstructionText(asked)) === undefined
    if (!isMissing) return undefined
    return isTurkish ? `${amount} ${asked}` : asked.replace(/\b(send|transfer|pay)\b/i, `$1 ${amount}`)
  }
  const named = getContacts().filter((contact) => foldName(contact.name) === foldName(text.replace(/[.!]$/, '')))
  const address = text.match(ADDRESS)?.[1] ?? (named.length === 1 ? named[0].address : undefined)
  if (!address || hasRecipient) return undefined
  // In front of the command, so that a memo at its end stays the memo.
  return isTurkish ? `${address} adresine ${asked}` : asked.replace(/\b(send|transfer|pay)\b/i, `$1 to ${address}`)
}

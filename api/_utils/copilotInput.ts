// api/_utils/copilotInput.ts
// Bounds for what a client sends to /api/copilot. The body is untrusted: every list, text and number is
// limited here, once, before a parser, a quote or the system prompt reads it.
import type { CopilotActionPayload, CopilotMessage } from '../../src/types/marketplace.js'
import type { PortfolioPromptInput } from '../../src/utils/portfolioPrompt.js'
import type { TokenPriceMap } from '../../src/services/tokenPriceService.js'

/** Turns the model and the draft reader see. */
export const MAX_HISTORY_TURNS = 6
/** Older turns only tell the language of the conversation: a user can press several buttons in a row. */
export const MAX_LANGUAGE_TURNS = 40
export const MAX_HISTORY_ITEM_CHARS = 1_200
const MAX_DRAFT_STRING_CHARS = 1_000
const MAX_DRAFT_VALUES = 300
const MAX_DRAFT_DEPTH = 6
const MAX_LIST_ENTRIES = 40
const MAX_PRICE_ENTRIES = 40

const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/
const isRecord = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A draft of normal size. An oversized one is dropped as a whole: a shortened one could mean something else. */
function isBoundedDraft(draft: unknown): draft is CopilotActionPayload {
  if (!isRecord(draft)) return false
  let values = 0
  const fits = (value: unknown, depth: number): boolean => {
    values += 1
    if (values > MAX_DRAFT_VALUES || depth > MAX_DRAFT_DEPTH) return false
    if (typeof value === 'string') return value.length <= MAX_DRAFT_STRING_CHARS
    if (typeof value !== 'object' || value === null) return true
    for (const key in value) {
      if (key.length > MAX_DRAFT_STRING_CHARS || !fits((value as Record<string, unknown>)[key], depth + 1)) return false
    }
    return true
  }
  return fits(draft, 0)
}

/** The newest turns of the conversation, each with a bounded text and only the fields the draft reader uses. */
export function sanitizeChatHistory(raw: unknown): CopilotMessage[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(-MAX_LANGUAGE_TURNS).filter(isRecord).map((turn) => ({
    // Client-supplied history may only be a user or assistant turn, never `system`, which would hand it
    // instruction-level authority.
    role: turn.role === 'user' ? 'user' : 'assistant',
    content: typeof turn.content === 'string' ? turn.content.slice(0, MAX_HISTORY_ITEM_CHARS) : '',
    ...(isBoundedDraft(turn.actionPayload) ? { actionPayload: turn.actionPayload } : {}),
    ...(turn.receipt ? { receipt: turn.receipt } : {}),
    ...(turn.isExecutingInline ? { isExecutingInline: true } : {}),
    ...(typeof turn.executionState === 'string' ? { executionState: turn.executionState } : {}),
    ...(turn.preservesActiveDraft ? { preservesActiveDraft: true } : {}),
  })) as CopilotMessage[]
}

/** Prices that are finite positive numbers; text in their place would reach the system prompt. */
export function sanitizeLivePrices(raw: unknown): TokenPriceMap {
  if (!isRecord(raw)) return {}
  const prices: TokenPriceMap = {}
  for (const [symbol, price] of Object.entries(raw).slice(0, MAX_PRICE_ENTRIES)) {
    if (typeof price === 'number' && Number.isFinite(price) && price > 0) prices[symbol] = price
  }
  return prices
}

export function sanitizeWalletAddress(raw: unknown): string | undefined {
  return typeof raw === 'string' && EVM_ADDRESS.test(raw) ? raw : undefined
}

/** The snapshot with lists of the expected shape. Its texts are bounded where the prompt is written. */
export function sanitizePortfolio<T extends PortfolioPromptInput>(raw: unknown): T | null {
  if (!isRecord(raw)) return null
  const portfolio = { ...raw }
  if ('unreadable' in raw) {
    portfolio.unreadable = Array.isArray(raw.unreadable)
      ? raw.unreadable.slice(0, MAX_LIST_ENTRIES).filter((field) => typeof field === 'string')
      : []
  }
  if ('gatewayBreakdown' in raw) {
    portfolio.gatewayBreakdown = Array.isArray(raw.gatewayBreakdown)
      ? raw.gatewayBreakdown.slice(0, MAX_LIST_ENTRIES).filter(isRecord)
      : []
  }
  return portfolio as T
}

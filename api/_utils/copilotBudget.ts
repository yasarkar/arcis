// api/_utils/copilotBudget.ts
// Daily limits on model calls that are paid with the server's OpenRouter key. The limit per minute in
// api/_routes/copilot.ts bounds bursts only; without these, one address could make 28,800 calls a day.
import { checkRateLimit } from './rateLimiter.js'
import { UNRESOLVED_CLIENT_IP } from './trustedIp.js'

export const DEFAULT_DAILY_CALLS_PER_CLIENT = 200
export const DEFAULT_DAILY_CALLS_TOTAL = 2_000
const DAY_MS = 24 * 60 * 60 * 1000

function readLimit(name: string, fallback: number): number {
  const raw = String(process.env[name] ?? '').trim()
  return /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : fallback
}

/** Counts one call. A refused client is not added to the total, so it cannot use up the budget of the others. */
export async function claimCopilotCall(clientIp: string): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const day = new Date().toISOString().slice(0, 10)
  // Without a trusted address every client shares one name, and a limit per client would be a limit for all.
  if (clientIp !== UNRESOLVED_CLIENT_IP) {
    const client = await checkRateLimit(`copilot-day:${day}:${clientIp}`, readLimit('COPILOT_DAILY_LIMIT_PER_CLIENT', DEFAULT_DAILY_CALLS_PER_CLIENT), DAY_MS)
    if (!client.allowed) return client
  }
  return checkRateLimit(`copilot-day:${day}:total`, readLimit('COPILOT_DAILY_LIMIT_TOTAL', DEFAULT_DAILY_CALLS_TOTAL), DAY_MS)
}

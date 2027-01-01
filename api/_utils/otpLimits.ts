// api/_utils/otpLimits.ts
//
// Limits for e-mail login codes. Every code gives three guesses, so the number of codes per mailbox
// bounds both the guessing and the mail a stranger can cause. The tight limits belong to the pair of
// mailbox and IP, and a single IP runs out of them before it reaches a limit that all callers share:
// one address alone cannot lock the owner of a mailbox out.

import { createHash } from 'node:crypto'
import { checkRateLimit } from './rateLimiter.js'
import { UNRESOLVED_CLIENT_IP } from './trustedIp.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export const OTP_LIMITS = {
  ipPerMinute: 5,
  ipPerDay: 100,
  pairPerTwoMinutes: 3,
  pairPerDay: 10,
  mailboxPerHour: 15,
  mailboxPerDay: 50,
} as const

/** One key per mailbox: `name+tag@` reaches `name@`, and Gmail also ignores dots. */
export function mailboxKey(email: string): string {
  const normalized = email.trim().toLowerCase()
  const at = normalized.lastIndexOf('@')
  let local = normalized.slice(0, at).split('+')[0]
  let domain = normalized.slice(at + 1)
  if (domain === 'googlemail.com') domain = 'gmail.com'
  if (domain === 'gmail.com') local = local.replace(/\./g, '')
  return `${local}@${domain}`
}

export type OtpLimitResult =
  | { allowed: true }
  | { allowed: false; scope: 'ip' | 'email'; retryAfterSeconds: number }

export async function checkOtpLimits(email: string, clientIp: string): Promise<OtpLimitResult> {
  // The store keeps a digest, not the address.
  const mailbox = createHash('sha256').update(mailboxKey(email)).digest('hex').slice(0, 32)
  const steps: Array<['ip' | 'email', string, number, number]> = [
    ['ip', `otpIp:${clientIp}`, OTP_LIMITS.ipPerMinute, MINUTE],
    // Without a trusted client IP everyone shares one bucket; a daily cap there would stop all logins.
    ...(clientIp === UNRESOLVED_CLIENT_IP
      ? []
      : [['ip', `otpIpDay:${clientIp}`, OTP_LIMITS.ipPerDay, DAY] as ['ip', string, number, number]]),
    ['email', `otpPair:${mailbox}:${clientIp}`, OTP_LIMITS.pairPerTwoMinutes, 2 * MINUTE],
    ['email', `otpPairDay:${mailbox}:${clientIp}`, OTP_LIMITS.pairPerDay, DAY],
    ['email', `otpEmailHour:${mailbox}`, OTP_LIMITS.mailboxPerHour, HOUR],
    ['email', `otpEmailDay:${mailbox}`, OTP_LIMITS.mailboxPerDay, DAY],
  ]
  // In order, and stopping at the first refusal: a refused request must not use up a shared limit.
  for (const [scope, key, max, windowMs] of steps) {
    const check = await checkRateLimit(key, max, windowMs)
    if (!check.allowed) return { allowed: false, scope, retryAfterSeconds: check.retryAfterSeconds }
  }
  return { allowed: true }
}

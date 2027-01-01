// api/_utils/gatewayBalance.ts
// The payer's spendable USDC in Circle Gateway on Arc Testnet, read before a paid service runs.

import { CIRCLE_ENDPOINTS } from '../../src/config/networks/networkRegistry.js'

/** Arc's CCTP/Gateway domain, the same on both networks. */
const ARC_GATEWAY_DOMAIN = 26

/** Throws when Circle gives no readable balance: an unknown balance is not zero. */
export async function readGatewayAvailableMicros(depositor: string): Promise<bigint> {
  const response = await fetch(`${CIRCLE_ENDPOINTS.gateway.testnet}/v1/balances`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ token: 'USDC', sources: [{ domain: ARC_GATEWAY_DOMAIN, depositor }] }),
    signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) throw new Error(`Gateway balance request failed: HTTP ${response.status}`)
  const body = await response.json()
  const entry = Array.isArray(body?.balances)
    ? body.balances.find(
        (item: any) =>
          item?.domain === ARC_GATEWAY_DOMAIN &&
          typeof item.depositor === 'string' &&
          item.depositor.toLowerCase() === depositor.toLowerCase()
      )
    : undefined
  // Unlike a transfer amount, a balance is a decimal number of whole USDC ("4.671833").
  const match = typeof entry?.balance === 'string' ? entry.balance.match(/^(\d{1,15})(?:\.(\d{1,6}))?$/) : null
  if (!match) throw new Error('Gateway balance response was not recognized')
  return BigInt(match[1]) * 1_000_000n + BigInt((match[2] || '').padEnd(6, '0'))
}

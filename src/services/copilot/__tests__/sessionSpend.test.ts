// The real viem client signs here; only the RPC endpoint is faked. What matters is what happens when the
// answer to a broadcast is lost: the hash must survive, and nothing may look safe to sign again.
import { keccak256 } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSessionSigner } from '../sessionSpend'

const account = privateKeyToAccount(`0x${'1'.repeat(64)}`)
const CALL = { to: '0x2222222222222222222222222222222222222222', data: '0x' } as const
let broadcast: (raw: `0x${string}`) => unknown
let rawTransactions: `0x${string}`[]
let failEstimate = false

beforeEach(() => {
  rawTransactions = []
  failEstimate = false
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: any) => {
    const body = JSON.parse(init.body)
    const answer = (result: unknown) => new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), { headers: { 'Content-Type': 'application/json' } })
    const refuse = (message: string) => new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32000, message } }), { headers: { 'Content-Type': 'application/json' } })
    switch (body.method) {
      case 'eth_chainId': return answer('0x4cef52')
      case 'eth_getTransactionCount': return answer('0x1')
      case 'eth_estimateGas': return failEstimate ? refuse('execution reverted') : answer('0x5208')
      case 'eth_maxPriorityFeePerGas': return answer('0x1')
      case 'eth_gasPrice': return answer('0x10')
      case 'eth_getBlockByNumber': return answer({ number: '0x1', baseFeePerGas: '0x10', gasLimit: '0x1c9c380', gasUsed: '0x0', timestamp: '0x1', transactions: [], difficulty: '0x0', totalDifficulty: '0x0', size: '0x1' })
      case 'eth_sendRawTransaction': {
        rawTransactions.push(body.params[0])
        const outcome = broadcast(body.params[0])
        return typeof outcome === 'string' && !outcome.startsWith('0x') ? refuse(outcome) : answer(outcome)
      }
      default: return refuse(`unexpected ${body.method}`)
    }
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('createSessionSigner', () => {
  it('returns the hash of a broadcast that was accepted', async () => {
    broadcast = (raw) => keccak256(raw)
    const signer = createSessionSigner(account)
    const hash = await signer.spend(CALL)
    expect(hash).toBe(keccak256(rawTransactions[0]))
    expect(signer.spendHash).toBe(hash)
  })

  it.each([
    ['the connection drops', () => { throw new Error('socket hang up') }],
    ['the node already knows it', () => 'already known'],
    ['the node reports a used nonce', () => 'nonce too low'],
  ])('keeps the hash and broadcasts once when %s', async (_name, outcome) => {
    broadcast = outcome
    const signer = createSessionSigner(account)
    const hash = await signer.spend(CALL)
    expect(rawTransactions).toHaveLength(1)
    expect(hash).toBe(keccak256(rawTransactions[0]))
    expect(signer.spendHash).toBe(hash)
  })

  it('reports a failure, not a spend, when the node refuses it or it never left', async () => {
    broadcast = () => 'insufficient funds for gas * price + value'
    const refused = createSessionSigner(account)
    await expect(refused.spend(CALL)).rejects.toThrow()
    expect(refused.spendHash).toBeUndefined()

    failEstimate = true
    const unsent = createSessionSigner(account)
    await expect(unsent.spend(CALL)).rejects.toThrow()
    expect(unsent.spendHash).toBeUndefined()
    expect(rawTransactions).toHaveLength(1)
  })

  it('does not count an approval as a spend', async () => {
    broadcast = () => { throw new Error('socket hang up') }
    const signer = createSessionSigner(account)
    await expect(signer.send(CALL)).rejects.toThrow()
    expect(signer.spendHash).toBeUndefined()
  })
})

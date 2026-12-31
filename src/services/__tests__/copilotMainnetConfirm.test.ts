import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CopilotActionPayload } from '../../types/marketplace'

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  receipt: vi.fn(),
  session: { isActive: false, expiresAt: 0, maxPerTxUsdc: 0, maxSpendUsdc: 0, spentUsdc: 0, allowedActions: [] as string[] } as any,
  admit: vi.fn(),
}))
vi.mock('../copilot/copilotSendAction', () => ({ executeCopilotSendAction: mocks.send }))
vi.mock('../copilot/copilotCommon', async (original) => ({
  ...(await original<typeof import('../copilot/copilotCommon')>()),
  getVerifiedArcReceipt: mocks.receipt,
}))
vi.mock('../sessionKeyService', async (original) => ({
  ...(await original<typeof import('../sessionKeyService')>()),
  getSessionKeyConfig: () => mocks.session,
}))
vi.mock('../sessionSpendLedger', async (original) => ({
  ...(await original<typeof import('../sessionSpendLedger')>()),
  admitSessionSpend: mocks.admit,
}))

import { executeDirectCopilotAction } from '../copilotExecutionService'

const WALLET = '0x1111111111111111111111111111111111111111'
const HASH = `0x${'ab'.repeat(32)}`
const action = {
  type: 'interactive_send', title: '', draftId: 'd', revision: 1,
  data: { recipient: '0x2222222222222222222222222222222222222222', amount: 500, tokenSymbol: 'USDC', chain: 'Base', networkMode: 'mainnet' },
} as CopilotActionPayload
const failed = { id: 'r', actionType: 'send', title: 'Send Failed', status: 'FAILED', txHash: '', gasUsdc: 0, settlementLatencyMs: 0, timestamp: 0, errorMessage: 'x' }

/** Runs one Mainnet action whose executor submits the given calldata and then returns `outcome`. */
async function run(wallet: () => Promise<unknown>, outcome: object = failed, data = '0xa9059cbb') {
  mocks.send.mockImplementation(async (context: any) => {
    await context.provider.request({ method: 'eth_sendTransaction', params: [{ data }] }).catch(() => undefined)
    return outcome
  })
  return executeDirectCopilotAction(action, WALLET, { request: wallet }, undefined, undefined, 'mainnet')
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.receipt.mockResolvedValue(null)
  mocks.session = { isActive: false, expiresAt: 0 }
})

describe('Mainnet confirmation is a wallet decision, not a session one', () => {
  it.each([
    ['no session', { isActive: false, expiresAt: 0 }],
    ['a small active Testnet session', { isActive: true, expiresAt: Date.now() + 1e6, maxPerTxUsdc: 1, maxSpendUsdc: 1, spentUsdc: 1, allowedActions: [] }],
  ])('reaches the wallet with %s and never writes to the session ledger', async (_name, session) => {
    mocks.session = session
    const wallet = vi.fn(async () => HASH)
    const result = await run(wallet, { ...failed, status: 'SUCCESS', txHash: HASH })
    expect(wallet).toHaveBeenCalledTimes(1)
    expect(result.status).toBe('SUCCESS')
    expect(mocks.admit).not.toHaveBeenCalled()
  })

  it('still uses the session ledger on Testnet', async () => {
    mocks.session = { isActive: true, expiresAt: Date.now() + 1e6, allowedActions: ['send'] }
    mocks.admit.mockRejectedValue(new Error('limit'))
    const result = await executeDirectCopilotAction(action, WALLET, { request: vi.fn() }, undefined, undefined, 'testnet')
    expect(mocks.admit).toHaveBeenCalledTimes(1)
    expect(result.status).toBe('FAILED')
    expect(mocks.send).not.toHaveBeenCalled()
  })
})

describe('a Mainnet spend that may be on-chain is never offered for retry', () => {
  it('reports an unverified submitted transfer as pending and keeps its hash', async () => {
    const result = await run(async () => HASH)
    expect(result).toMatchObject({ status: 'PENDING', txHash: HASH, networkMode: 'mainnet' })
    expect(mocks.receipt).toHaveBeenCalledWith(HASH, expect.any(String), 'Base')
    expect(result.explorerUrl).toContain(HASH)
  })
  it('reports an unknown wallet error as pending', async () => {
    expect((await run(async () => { throw new Error('connection lost') })).status).toBe('PENDING')
  })
  it('keeps a confirmed revert as failed', async () => {
    mocks.receipt.mockResolvedValue({ status: 'reverted' })
    expect(await run(async () => HASH)).toMatchObject({ status: 'FAILED', txHash: HASH })
  })
  it('lets the user retry after rejecting in the wallet', async () => {
    const reject = async () => { throw Object.assign(new Error('User rejected the request.'), { code: 4001 }) }
    expect((await run(reject, { ...failed, status: 'CANCELED' })).status).toBe('CANCELED')
  })
  it.each(['0x095ea7b3', '0x39509351'])('lets the user retry when only the token allowance was sent (%s)', async (selector) => {
    expect((await run(async () => HASH, failed, selector)).status).toBe('FAILED')
  })
  it('observes Circle wallet transfers the same way', async () => {
    mocks.send.mockImplementation(async (context: any) => {
      await context.ucwHandlers.executeUcwTransfer({})
      return failed
    })
    const ucw = (result: object) => ({ authSource: 'ucw', executeUcwTransfer: async () => result }) as any
    const execute = (result: object) => executeDirectCopilotAction(action, WALLET, undefined, undefined, ucw(result), 'mainnet')
    expect((await execute({ success: true, txHash: HASH })).status).toBe('PENDING')
    expect((await execute({ success: false, error: 'User rejected the request.' })).status).toBe('FAILED')
  })
})

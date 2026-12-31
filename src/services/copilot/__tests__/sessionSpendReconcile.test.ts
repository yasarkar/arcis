// A transaction sent by the session account names that account as sender. Its "Check status" must still
// prove it, or the card stays pending forever and the budget stays reserved.
import { encodeAbiParameters, encodeEventTopics, erc20Abi, parseUnits } from 'viem'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ record: {} as any, chainReceipt: null as any, update: vi.fn() }))
vi.mock('../../sessionSpendLedger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../sessionSpendLedger')>()),
  readSessionSpendLedger: () => ({ reservations: { r1: mocks.record } }),
  updateSessionSpend: mocks.update,
}))
vi.mock('../copilotCommon', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../copilotCommon')>()),
  getVerifiedArcReceipt: async () => mocks.chainReceipt,
}))

import { ARC_TOKENS } from '../../../config/arcChain'
import { reconcileCopilotReservation } from '../../copilotExecutionService'

const WALLET = '0x1111111111111111111111111111111111111111'
const SESSION = '0x3333333333333333333333333333333333333333'
const STRANGER = '0x4444444444444444444444444444444444444444'
const TO = '0x2222222222222222222222222222222222222222'
const HASH = `0x${'ab'.repeat(32)}`

const minedTransfer = (txFrom: string, tokenFrom: string) => ({
  status: 'success', transactionHash: HASH, from: txFrom,
  logs: [{
    address: ARC_TOKENS.USDC,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: tokenFrom as any, to: TO } }),
    data: encodeAbiParameters([{ type: 'uint256' }], [parseUnits('5', 6)]),
  }],
})

beforeEach(() => {
  mocks.update.mockReset().mockImplementation(async (_wallet: string, _id: string, change: any) => change)
  mocks.record = {
    state: 'pending', actionType: 'send', phase: 'spend', txHash: HASH,
    action: { type: 'interactive_send', title: '', data: { amount: 5, tokenSymbol: 'USDC', recipient: TO, networkMode: 'testnet' } },
    receipt: { id: 'p', actionType: 'send', title: '', status: 'PENDING', txHash: HASH },
  }
})

describe('reconcileCopilotReservation', () => {
  it.each([['the session account', SESSION], ['the connected wallet', WALLET]])('settles a transfer paid by %s', async (_name, sender) => {
    mocks.chainReceipt = minedTransfer(sender, sender)
    expect((await reconcileCopilotReservation(WALLET, 'r1'))?.status).toBe('SUCCESS')
    expect(mocks.update).toHaveBeenCalledWith(WALLET, 'r1', expect.objectContaining({ state: 'committed' }))
  })

  it('reports a reverted transaction as failed, without the pending wording or a custody notice', async () => {
    mocks.record.receipt = { ...mocks.record.receipt, errorMessage: 'could not be confirmed', sessionCustody: { sessionAddress: SESSION, tokenAddress: TO, tokenSymbol: 'EURC' } }
    mocks.chainReceipt = { ...minedTransfer(SESSION, SESSION), status: 'reverted', logs: [] }
    const settled = await reconcileCopilotReservation(WALLET, 'r1')
    expect(settled).toMatchObject({ status: 'FAILED', errorMessage: expect.stringContaining('reverted') })
    expect(settled?.sessionCustody).toBeUndefined()
  })

  it('does not settle it with tokens of an account that did not send it', async () => {
    mocks.chainReceipt = minedTransfer(SESSION, STRANGER)
    expect((await reconcileCopilotReservation(WALLET, 'r1'))?.status).not.toBe('SUCCESS')
  })
})

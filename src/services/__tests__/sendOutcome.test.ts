import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readSendOutcome } from '../sendService'

const HASH = `0x${'ab'.repeat(32)}`

describe('readSendOutcome', () => {
  it('confirms only a successful state with a full hash', () => {
    expect(readSendOutcome({ state: 'success', txHash: HASH })).toEqual({ state: 'confirmed', txHash: HASH })
    expect(readSendOutcome({ state: 'success', txHash: '' }).state).toBe('pending')
    expect(readSendOutcome({ state: 'success', txHash: '0x1234' })).toEqual({ state: 'pending', txHash: '' })
    expect(readSendOutcome({ txHash: HASH }).state).toBe('pending')
    expect(readSendOutcome({ state: 'pending', txHash: HASH }).state).toBe('pending')
    expect(readSendOutcome(undefined)).toEqual({ state: 'pending', txHash: '' })
  })

  it('reports a mined transaction that failed, although it has a hash', () => {
    expect(readSendOutcome({ state: 'error', txHash: HASH })).toEqual({ state: 'reverted', txHash: HASH })
  })

  it('is read before the Send form shows a receipt or writes history', () => {
    const source = readFileSync(new URL('../../components/SendModal.tsx', import.meta.url), 'utf8')
    const branch = source.slice(source.indexOf('const result = await sendToken('))
    const checked = branch.indexOf('readSendOutcome(result)')
    expect(checked).toBeGreaterThan(0)
    for (const effect of ['setSuccessReceipt(', 'recordRecipient()', 'addTransaction(', 'onSuccess?.(']) {
      expect(branch.indexOf(effect)).toBeGreaterThan(checked)
    }
  })
})

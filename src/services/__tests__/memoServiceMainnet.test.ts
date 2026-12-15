import { describe, expect, it } from 'vitest'
import { getArcPublicClient } from '../memoService'

describe('memoService dual-mode Arc client resolution', () => {
  it('returns Arc Mainnet (5042) client for mainnet mode and Arc Testnet (5042002) for testnet mode', () => {
    const mainnetClient = getArcPublicClient('mainnet')
    const testnetClient = getArcPublicClient('testnet')

    expect(mainnetClient.chain?.id).toBe(5042)
    expect(testnetClient.chain?.id).toBe(5042002)
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

const prices = vi.hoisted(() => ({ getLiveTokenPrices: vi.fn() }))
vi.mock('../../tokenPriceService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../tokenPriceService')>()),
  getLiveTokenPrices: prices.getLiveTokenPrices,
}))

import { valueTokenAmountUsd } from '../copilotCommon'

describe('valueTokenAmountUsd', () => {
  beforeEach(() => {
    prices.getLiveTokenPrices.mockResolvedValue({ WETH: 3000, CIRBTC: 90_000, WBTC: 91_000, EURC: 1.1 })
  })

  it.each([['Ethereum', 3000], ['eth', 3000], ['circle btc', 90_000], ['bitcoin', 91_000], ['euro', 1.1], ['USDC', 1]])(
    'values %s as the token the action spends',
    async (symbol, price) => {
      expect(await valueTokenAmountUsd(symbol, 1)).toBe(price)
    }
  )

  it('refuses a token without a price instead of counting it as 1 USD', async () => {
    await expect(valueTokenAmountUsd('MYSTERY', 5)).rejects.toThrow('No price is known for MYSTERY')
  })

  it('falls back to the built-in price when the live one cannot be read', async () => {
    prices.getLiveTokenPrices.mockRejectedValue(new Error('down'))
    expect(await valueTokenAmountUsd('Ethereum', 1)).toBe(2500)
  })
})

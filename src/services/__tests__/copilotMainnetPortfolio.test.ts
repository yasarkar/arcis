import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../tokenPriceService', () => ({ getLiveTokenPrices: async () => ({ USDC: 1, EURC: 1.08 }), tokenAmountToUsd: (_: string, amount: number) => amount }))

import { queryArcisLLM } from '../llmService'
import { asksAboutOwnPortfolio, describeMainnetPortfolio } from '../../utils/portfolioPrompt'

const WALLET = '0x1111111111111111111111111111111111111111'
const SNAPSHOT = {
  walletAddress: WALLET, networkMode: 'mainnet', liquidUsdc: 12.34, liquidEurc: 0, liquidWeth: 0.25, liquidCirBtc: 0,
  gatewayTotalUsdc: 40, totalNetWorthUsd: 677.34, unreadable: ['liquidEurc'],
  mainnetEarnPositionCount: 1, mainnetEarnTotalUsd: 250.5, mainnetBorrowLoanCount: 1, mainnetBorrowTotalUsd: 100, mainnetLowestHealthFactor: 1.85,
} as any

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') })); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('free Mainnet portfolio answer without the model', () => {
  it.each(['portföyümü analiz et', 'portföyümün riski nedir?', 'bakiyemi göster', 'What is my USDC balance?'])('answers %s from the live snapshot', async (prompt) => {
    const result = await queryArcisLLM(prompt, WALLET, [], SNAPSHOT, undefined, 'mainnet')
    expect(result.actionPayload).toBeUndefined()
    for (const figure of ['12.34 USDC', '0.2500 WETH', '40.00 USDC', '$677.34 (incomplete', '$250.50', 'Health Factor 1.85']) expect(result.message).toContain(figure)
    expect(result.message).toContain('<strong>EURC:</strong> could not be read')
  })

  it('says positions are unknown when they could not be read, and never invents a wallet', () => {
    const { mainnetEarnPositionCount: _earn, mainnetBorrowLoanCount: _loans, ...unread } = SNAPSHOT
    expect(describeMainnetPortfolio(unread)).toMatch(/Earn:<\/strong> could not be read[\s\S]*Borç:<\/strong> could not be read/)
    expect(describeMainnetPortfolio({ ...SNAPSHOT, walletAddress: '0xDemo...Wallet' })).toContain('Connect a wallet first')
    const capped = describeMainnetPortfolio({ ...SNAPSHOT, mainnetEarnTotalUsd: undefined, mainnetLowestHealthFactor: 150 })
    expect(capped).toContain('USD value unavailable / USD değeri okunamadı · 1')
    expect(capped).toContain('Health Factor >99')
  })

  it('does not treat another address or an unrelated question as the own portfolio', () => {
    for (const prompt of ['Analyze the portfolio of 0x2222222222222222222222222222222222222222', 'What is a balance sheet?', 'swap 5 USDC to EURC']) {
      expect(asksAboutOwnPortfolio(prompt)).toBe(false)
    }
  })
})

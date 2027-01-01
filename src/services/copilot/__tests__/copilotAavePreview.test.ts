// E3 (ASK-ARCO-INCELEME.md): Aave sentences open a Mainnet preview of what was written, from the wallet's own positions.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ vaults: vi.fn(), held: vi.fn(), markets: vi.fn(), aave: vi.fn() }))
vi.mock('../../earnService', () => ({ fetchEarnVaults: mocks.vaults, fetchEarnPositionsOnchain: mocks.held }))
vi.mock('../../borrowService', () => ({ fetchBorrowMarkets: mocks.markets, fetchBorrowLoans: vi.fn(async () => []) }))
vi.mock('../../aaveV4Service', () => ({ fetchAaveUserPositions: mocks.aave }))
vi.mock('../../tokenPriceService', () => ({ getLiveTokenPrices: async () => ({ USDC: 1 }), tokenAmountToUsd: (_: string, n: number) => n }))

import type { NetworkMode } from '../../../config/networks/networkRegistry'
import { toTurkishReply } from '../../../config/copilotRepliesTr'
import { classifyCopilotIntent } from '../../../utils/copilotIntent'
import { loanTokens, poolsPrefillFor, readLendingRequest } from '../../../utils/copilotLending'
import { parseLocalIntentFallback, queryArcisLLM } from '../../llmService'
import { attachMainnetPoolsPreview } from '../copilotMainnetPoolsPreview'

const WALLET = '0x1111111111111111111111111111111111111111'
const MAIN = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const FOREX = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
// The registered Arc Mainnet contracts: a token with one of these names at another address is refused.
const ADDRESS: Record<string, string> = {
  USDC: '0x3600000000000000000000000000000000000000', EURC: '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1', WETH: '0x128cC466B61f542da60c70e3aA11c10e19B84EDB', cirBTC: '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0',
}
const vault = (asset: string, currentApy: number, protocol = 'AAVE') => ({
  id: `v-${protocol}-${asset}`, vaultAddress: '0x' + (protocol + asset).split('').map((c) => c.charCodeAt(0).toString(16)).join('').padEnd(40, '0').slice(0, 40),
  aaveReserveId: protocol === 'AAVE' ? `r-${asset}` : null, name: `Core ${asset}`, protocol, asset, assetAddress: ADDRESS[asset], currentApy, totalDeposits: 1000, availableLiquidity: 500, status: 'active',
})
const market = (loan: string, collateral: string[], spokeName: string, spokeAddress: string, borrowApy: number) => ({
  marketId: `m-${spokeName}-${loan}`, protocol: 'AAVE', spokeName, spokeAddress, loanAsset: { symbol: loan, address: ADDRESS[loan] }, borrowApy, lltv: 0.8, liquidityFormatted: '1',
  collateralAsset: { symbol: collateral[0], address: ADDRESS[collateral[0]] }, collateralAssets: collateral.map((symbol) => ({ symbol, address: ADDRESS[symbol], reserveId: `r-${symbol}`, canSupply: true })),
})
const supply = (symbol: string, spokeName = 'Main', isCollateral = false) => ({ symbol, spokeName, reserveId: `r-${spokeName}-${symbol}`, balance: 60, balanceFormatted: '60', isCollateral })
const loan = (symbol: string, spokeName: string, spokeAddress: string) => ({ symbol, spokeName, spokeAddress, marketId: `m-${spokeName}-${symbol}`, debt: 5 })

beforeEach(() => {
  mocks.vaults.mockResolvedValue([vault('USDC', 0.01), vault('EURC', 0.09), vault('WETH', 0.001), vault('USDC', 0.2, 'MORPHO')])
  mocks.held.mockResolvedValue({})
  mocks.markets.mockResolvedValue([market('USDC', ['cirBTC', 'WETH'], 'Main', MAIN, 0.02), market('WETH', ['cirBTC', 'WETH'], 'Main', MAIN, 0.004), market('USDC', ['EURC'], 'Forex', FOREX, 0.02)])
  mocks.aave.mockResolvedValue({ supplies: [], borrows: [] })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

const parse = (prompt: string, mode: NetworkMode = 'mainnet') => parseLocalIntentFallback(prompt, WALLET, undefined, undefined, undefined, undefined, mode)
/** The chat's own path: read the sentence, then attach the live data. */
async function preview(prompt: string, wallet: string | undefined = WALLET) {
  const parsed = parse(prompt)
  if (!parsed.actionPayload) return { message: parsed.message, card: undefined }
  const result = await attachMainnetPoolsPreview(parsed.actionPayload, wallet)
  return result.ok ? { message: parsed.message, card: result.actionPayload } : { message: result.message ?? result.error, card: undefined }
}

describe('supply to Aave', () => {
  it.each([
    ["Aave'ye 100 USDC yatır", 'USDC', '100'], ['supply 100 USDC to Aave', 'USDC', '100'], ['lend 100 USDC on Aave', 'USDC', '100'], ["Aave'ye 100 USDC koy", 'USDC', '100'],
    ['move 100 USDC to Aave', 'USDC', '100'], ['can you supply 100 USDC to Aave?', 'USDC', '100'], ['supply 0.5 WETH to Aave', 'WETH', '0.5'], ["Aave'ye 0,5 ETH yatır", 'WETH', '0.5'],
  ])('%s', async (prompt, asset, amountDecimal) => {
    expect((await preview(prompt)).card).toMatchObject({ type: 'interactive_earn_preview', data: { mode: 'deposit', protocol: 'AAVE', asset, amountDecimal, targetId: `r-${asset}` } })
  })

  it('never shows another token, and names what Aave takes', async () => {
    for (const prompt of ["Aave'ye 100 USDT yatır", 'supply 1 WBTC to Aave']) {
      const { card, message } = await preview(prompt)
      expect(card).toBeUndefined()
      expect(message).toContain('It takes: EURC, USDC, WETH.')
    }
    expect((await preview("Aave'ye 100 yatır")).message).toContain('Hangi token?')
    expect((await preview("Aave'ye 100 USDC'yi EURC olarak yatır")).card).toBeUndefined()
  })

  it('leaves a share to the window', async () => {
    const { card, message } = await preview("Aave'ye tüm USDC'mi yatır")
    expect(card?.data?.amount).toBeUndefined()
    expect(message).toContain('The amount is left empty')
  })
})

describe('withdraw from Aave', () => {
  it.each(["Aave'den 50 USDC çek", 'withdraw 50 USDC from Aave', "Aave'den 50 USDC çıkar"])('opens the position the wallet holds: %s', async (prompt) => {
    // The supply sits on a spoke the catalog does not list.
    mocks.aave.mockResolvedValue({ supplies: [supply('USDC', 'Forex'), supply('WETH')], borrows: [] })
    expect((await preview(prompt)).card?.data).toMatchObject({ mode: 'withdraw', targetId: 'r-Forex-USDC', vaultName: 'Forex USDC', amountDecimal: '50', positionFormatted: '60' })
  })

  it('asks, or says why, instead of guessing', async () => {
    mocks.aave.mockResolvedValue({ supplies: [supply('USDC', 'Main'), supply('USDC', 'Forex')], borrows: [] })
    expect((await preview("Aave'den 50 USDC çek")).message).toContain('Main USDC (Aave V4), Forex USDC (Aave V4)')
    mocks.aave.mockResolvedValue({ supplies: [supply('WETH')], borrows: [] })
    expect((await preview("Aave'den 50 USDC çek")).message).toMatch(/No USDC deposit found on Aave V4[\s\S]*You hold there: WETH/)
    mocks.aave.mockRejectedValue(new Error('offline'))
    expect((await preview("Aave'den 50 USDC çek")).message).toContain('could not be read')
    expect((await preview("Aave'den 50 USDC çek", '')).message).toContain('Connect a wallet first')
  })

  it('takes out only collateral when collateral is named', async () => {
    mocks.aave.mockResolvedValue({ supplies: [supply('WETH'), supply('cirBTC', 'Main', true)], borrows: [] })
    expect((await preview('teminatımı çek')).card?.data).toMatchObject({ mode: 'withdraw', asset: 'cirBTC', onlyCollateral: true })
    expect((await preview('withdraw 0.1 WETH collateral')).message).toContain('No WETH collateral found')
  })

  it('finds a Morpho position too, and an unread one is not "nothing"', async () => {
    const morpho = vault('USDC', 0.2, 'MORPHO')
    mocks.held.mockResolvedValue({ [morpho.vaultAddress.toLowerCase()]: { sharesRaw: 5n, assetsNumber: 7, assetsFormatted: '7' } })
    expect((await preview("Morpho'dan 5 USDC çek")).card?.data).toMatchObject({ protocol: 'MORPHO', positionFormatted: '7' })
    mocks.held.mockResolvedValue({ failedVaults: [morpho.vaultAddress] })
    expect((await preview("Morpho'dan 5 USDC çek")).message).toContain('could not be read')
  })
})

describe('add collateral', () => {
  it.each(['0.1 WETH teminat ekle', 'add 0.1 WETH as collateral', "Aave'ye 0.1 WETH teminat yatır"])('%s', async (prompt) => {
    const { card } = await preview(prompt)
    expect(card).toMatchObject({ type: 'interactive_borrow_preview', data: { addsCollateral: true, collateral: 'WETH', collateralAmount: '0.1', protocol: 'AAVE' } })
    expect(card?.data?.amount).toBeUndefined()
  })

  it('goes to the spoke of the open loan, or says that spoke does not take the token', async () => {
    mocks.aave.mockResolvedValue({ supplies: [], borrows: [loan('USDC', 'Forex', FOREX)] })
    expect((await preview('10 EURC teminat ekle')).card?.data?.targetId).toBe('m-Forex-USDC')
    expect((await preview('0.1 WETH teminat ekle')).message).toMatch(/does not take WETH on the Forex spoke[\s\S]*It takes: EURC/)
    mocks.aave.mockResolvedValue({ supplies: [], borrows: [loan('USDC', 'Forex', FOREX), loan('USDC', 'Main', MAIN)] })
    expect((await preview('0.1 WETH teminat ekle')).message).toContain('Which loan?')
    mocks.aave.mockRejectedValue(new Error('offline'))
    expect((await preview('0.1 WETH teminat ekle')).card).toBeUndefined()
  })

  it('does not open a Morpho loan it cannot name', () => expect(parse("Morpho'ya 0.1 WETH teminat ekle").actionPayload).toBeUndefined())
})

describe('a loan preview keeps the tokens that were written', () => {
  it.each([
    ['500 USDC borç al', { loan: 'USDC', amountIsCollateral: false }],
    ['WETH teminatla 500 USDC borç al', { loan: 'USDC', collateral: 'WETH', amountIsCollateral: false }],
    ['borrow USDC against 0.1 WETH', { loan: 'USDC', collateral: 'WETH', amountIsCollateral: true }],
    ['borrow 0.1 WETH', { loan: 'WETH', amountIsCollateral: false }],
    ['cirBTC ile 500 USDC borç al', { loan: 'USDC', collateral: 'cirBTC', amountIsCollateral: false }],
  ])('%s', (prompt, tokens) => expect(loanTokens(prompt)).toEqual(tokens))

  it('shows the named collateral, not the first one of the market', async () => {
    expect((await preview("Aave'den WETH teminatla 500 USDC borç al")).card).toMatchObject({ title: 'Borrow Preview: WETH / USDC', data: { collateral: 'WETH', amount: 500, targetId: 'm-Main-USDC' } })
  })
})

describe('what the card hands to the window', () => {
  const prefill = async (prompt: string) => poolsPrefillFor((await preview(prompt)).card!)

  it('never puts the amount of a loan into the collateral field', async () => {
    expect((await prefill("Aave'den 500 USDC borç al")).amount).toBeUndefined()
    expect(await prefill("Aave'den WETH teminatla 500 USDC borç al")).toMatchObject({ mode: 'borrow', collateral: 'WETH', amount: undefined })
    expect(await prefill("Aave'den 0.1 WETH teminatla USDC borç al")).toMatchObject({ mode: 'borrow', asset: 'USDC', collateral: 'WETH', amount: '0.1' })
    expect(await prefill("Aave'ye 50 USDC borç öde")).toMatchObject({ mode: 'repay', amount: '50' })
  })

  it('fills in the collateral, the deposit and the held position', async () => {
    expect(await prefill('0.1 WETH teminat ekle')).toMatchObject({ subTab: 'borrow', mode: 'borrow', collateral: 'WETH', amount: '0.1' })
    expect(await prefill("Aave'ye 0.000000000000000001 WETH yatır")).toMatchObject({ subTab: 'earn', mode: 'deposit', protocol: 'AAVE', amount: '0.000000000000000001' })
    mocks.aave.mockResolvedValue({ supplies: [supply('USDC', 'Forex')], borrows: [] })
    expect(await prefill("Aave'den 50 USDC çek")).toMatchObject({ mode: 'withdraw', protocol: 'AAVE', targetId: 'r-Forex-USDC', amount: '50' })
  })
})

describe('limits', () => {
  it.each(["Aave'ye 100 USDC yatır", 'supply 100 USDC to Aave', "Aave'den 50 USDC çek", "Morpho'ya 5 USDC yatır", '0.1 WETH teminat ekle', 'teminatımı çek'])('prepares nothing on Testnet: %s', (prompt) => {
    const result = parse(prompt, 'testnet')
    expect(result.actionPayload).toBeUndefined()
    expect(result.message).toContain('only on Arc Mainnet')
  })

  it.each(['Aave nedir?', "Aave'ye 100 USDC yatırsam ne olur?", 'compare Aave and Morpho', "Aave'ye yatırma", "don't supply 100 USDC to Aave", "Aave'den 100 USDC borç al", "vault'a 100 USDC yatır", 'Aave ödüllerimi topla'])(
    'is not a supply or a withdrawal: %s', (prompt) => {
      const intent = classifyCopilotIntent(prompt)
      expect(intent.kind === 'command' && Boolean(readLendingRequest(prompt)) && intent.action !== 'claim_fees').toBe(false)
    })

  it('sizes a loan from the words of the user, not of the model', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { actionPayload } = await queryArcisLLM("Aave'den 0.1 WETH teminatla USDC borç al", WALLET, [], {} as any, undefined, 'mainnet')
    expect(actionPayload?.data).toMatchObject({ asset: 'USDC', collateral: 'WETH', collateralAmount: '0.1' })
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('writes token names the way people read them', async () => {
    mocks.vaults.mockResolvedValue([vault('CIRBTC', 0.01), vault('SYRUPUSDC', 0.01)])
    expect((await preview("Aave'ye 100 USDT yatır")).message).toContain('It takes: cirBTC, syrupUSDC.')
    // The cheapest loan of the spoke is WETH; collateral without a loan opens the USDC market.
    expect((await preview('0.1 WETH teminat ekle')).card?.data?.targetId).toBe('m-Main-USDC')
  })

  it('keeps two actions apart', () => {
    expect(classifyCopilotIntent("Aave'den 50 USDC çek ve EURC'ye çevir").kind).toBe('ambiguous')
    expect(classifyCopilotIntent("Aave'den 50 USDC çek, Morpho'ya yatır").kind).toBe('ambiguous')
  })

  it('answers without the model, and in Turkish', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const result = await queryArcisLLM("Aave'den 50 USDC çek", WALLET, [], {} as any, undefined, 'mainnet')
    expect(result.actionPayload?.data).toMatchObject({ mode: 'withdraw', protocol: 'AAVE' })
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
    const english = /\b(?:the|your|you|does|right now|only|window|here)\b/i
    for (const prompt of ["Aave'ye 100 USDT yatır", "Aave'den 50 USDC çek", '0.1 XAUT teminat ekle', '0.1 WETH teminat ekle', "Aave'ye tüm USDC'mi yatır", "Morpho'ya 0.1 WETH teminat ekle"]) {
      expect(toTurkishReply((await preview(prompt)).message), prompt).not.toMatch(english)
    }
  })
})

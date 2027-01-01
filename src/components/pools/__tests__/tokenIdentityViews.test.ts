// Anyone can deploy a token named USDC and open a Morpho market with it. The pool views must not vouch for it.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('react-dom', async () => ({
  ...(await vi.importActual<typeof import('react-dom')>('react-dom')),
  createPortal: (node: React.ReactNode) => node,
}))
vi.mock('../../BroadcastNotification', () => ({ useBroadcast: () => ({ addBroadcast: vi.fn(), updateBroadcast: vi.fn() }) }))
vi.mock('../../../hooks/useLiveTokenPrices', () => ({ useLiveTokenPrices: () => ({ data: { USDC: 1, cirBTC: 90000 } }) }))
vi.mock('../../../hooks/useWalletTestnetBalances', () => ({ useWalletTestnetBalances: () => ({ arcBalance: {} }) }))

import { getTokenIcon } from '../../../config/tokenIcons'
import { normalizeBorrowMarkets, type BorrowMarket } from '../../../services/borrowService'
import { normalizeEarnVaults } from '../../../services/earnService'
import { marketTrust } from '../../../services/marketTrust'
import { selectBestBorrowMarket, selectBestEarnVault } from '../../../services/copilot/copilotMainnetPoolsPreview'
import BorrowActionModal from '../mainnet/BorrowActionModal'
import BorrowMarketsTable from '../mainnet/BorrowMarketsTable'
import { marketUsd, stableLiquidity } from '../mainnet/borrowTableConfig'
import EarnActionModal from '../mainnet/EarnActionModal'
import { EMPTY_EARN_FILTERS, filterAndSortEarnVaults } from '../mainnet/earnTableConfig'

beforeAll(() => vi.stubGlobal('document', { body: {} }))
afterAll(() => vi.unstubAllGlobals())

const USDC = '0x3600000000000000000000000000000000000000'
const CIRBTC = '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0'
const FAKE = '0x9999999999999999999999999999999999999999'
const LOGO = 'https://cdn.example.com/logo.svg'
const WALLET = '0xAbCd000000000000000000000000000000001234'

function market(over: Record<string, unknown> = {}): BorrowMarket {
  return normalizeBorrowMarkets([{
    marketId: '0x' + 'a'.repeat(64), protocol: 'morpho', chain: 'Arc', listed: true, lltv: 0.86, borrowApy: 0.01, utilization: 0.5,
    loanAsset: { symbol: 'USDC', address: USDC, decimals: 6, priceUsd: 1, priceExpiresAt: Date.now() + 60_000 },
    collateralAsset: { symbol: 'cirBTC', address: CIRBTC, decimals: 8, priceUsd: 90000, priceExpiresAt: Date.now() + 60_000 },
    liquidity: { amount: '1000' }, borrowAssets: { amount: '500' }, ...over,
  }])[0]
}
const fakeLoan = { symbol: 'USDC', address: FAKE, decimals: 6, logoUri: LOGO }

const modal = (m: BorrowMarket, initialAction?: 'borrow' | 'repay') => renderToStaticMarkup(React.createElement(BorrowActionModal, {
  target: { kind: 'market', market: m, initialAction }, walletAddress: WALLET, walletConnected: true, authSource: 'evm', provider: {},
  onClose: vi.fn(), onSuccess: vi.fn(),
}))

describe('borrow markets', () => {
  it('marks a token that is not the one it is named after, in the table and in the window', () => {
    const fake = market({ loanAsset: fakeLoan })
    const table = renderToStaticMarkup(React.createElement(BorrowMarketsTable, {
      markets: [fake], activeLoanMarketIds: new Set<string>(), walletConnected: false, walletAssetBalances: {}, isLoading: false, onSelectMarket: vi.fn(),
    }))
    for (const html of [table, modal(fake)]) {
      expect(html).toContain('Unverified token · 0x9999…9999')
      expect(html).not.toContain(LOGO)
      expect(html).not.toContain(`src="${getTokenIcon('USDC')}"`)
    }
    expect(modal(fake)).toContain('New Loans Blocked')
    expect(marketUsd(fake, { USDC: 1 }).outstandingLoans).toBeNull()
    expect(stableLiquidity([fake], { USDC: 1 }).total).toBeNull()
  })

  it('shows both token addresses, and no warning for a listed market of known tokens', () => {
    const html = modal(market())
    expect(html).toContain('USDC 0x3600…0000')
    expect(html).toContain('cirBTC 0x171A…bAA0')
    expect(html).not.toContain('Unverified token')
    expect(html).not.toContain('I checked both token addresses')
    expect(marketTrust(market())).toEqual({ blocked: null, cautions: [] })
  })

  it('opens no new loan in an unlisted market, and asks when the listing is unknown', () => {
    const unlisted = modal(market({ listed: false }))
    expect(unlisted).toContain('Morpho does not list this market.')
    expect(unlisted).toContain('New Loans Blocked')
    expect(market({ listed: undefined }).listed).toBeNull()
    const unknown = modal(market({ listed: undefined }))
    expect(unknown).toContain('could not be checked')
    expect(unknown).toContain('I checked both token addresses and accept this risk.')
    const unpriced = { loanAsset: { symbol: 'USDC', address: USDC, decimals: 6 } }
    expect(marketTrust(market({ ...unpriced, listed: undefined })).cautions).toContain('No live price source for USDC.')
    expect(marketTrust(market(unpriced)).cautions).toEqual([])
  })

  it('does not ask for the Morpho list in an Aave market, and never gates a repayment', () => {
    expect(marketTrust(market({ protocol: 'AAVE', listed: undefined }))).toEqual({ blocked: null, cautions: [] })
    expect(modal(market({ protocol: 'AAVE', loanAsset: fakeLoan }), 'borrow')).toContain('New Loans Blocked')
    expect(modal(market({ protocol: 'AAVE', loanAsset: fakeLoan }), 'repay')).not.toContain('New Loans Blocked')
  })

  it('is not offered by Ask Arco, except to repay a debt there', () => {
    const cheapFake = market({ loanAsset: fakeLoan, borrowApy: 0.0001, marketId: 'fake' })
    const unlisted = market({ listed: false, borrowApy: 0.0001, marketId: 'unlisted' })
    const good = market({ marketId: 'good' })
    expect(selectBestBorrowMarket([cheapFake, unlisted, good], { asset: 'USDC' })?.marketId).toBe('good')
    expect(selectBestBorrowMarket([unlisted], { asset: 'USDC' })).toBeUndefined()
    expect(selectBestBorrowMarket([unlisted], { targetId: 'unlisted', repay: true })?.marketId).toBe('unlisted')
  })
})

describe('earn vaults', () => {
  const vault = (over: Record<string, unknown> = {}) => normalizeEarnVaults([{
    vaultAddress: '0x' + 'b'.repeat(40), name: 'Test Vault', protocol: 'MORPHO', asset: 'USDC', assetAddress: USDC, assetDecimals: 6,
    totalDeposits: '1000000', liquidity: '500000', currentApy: 0.04, status: 'active', collateral: [], ...over,
  }])[0]
  const window = (v: ReturnType<typeof vault>, initialAction: 'deposit' | 'withdraw' = 'deposit') => renderToStaticMarkup(
    React.createElement(EarnActionModal, {
      vault: v, initialAction, walletAddress: WALLET, walletConnected: true, authSource: 'evm', provider: {}, onClose: vi.fn(), onSuccess: vi.fn(),
    }))

  it('keeps a real collateral named idle among the risks', () => {
    const risky = vault({ collateral: [{ asset: 'idle', assetAddress: FAKE, lltv: 0.9, allocationPct: 0.4 }] })
    const cash = vault({ collateral: [{ asset: 'idle', assetAddress: '', allocationPct: 0.4 }] })
    const found = (v: ReturnType<typeof vault>) =>
      filterAndSortEarnVaults([v], { ...EMPTY_EARN_FILTERS, search: 'idle' }, { field: 'deposits', direction: 'desc' }).length
    expect(found(risky)).toBe(1)
    expect(found(cash)).toBe(0)
  })

  it('takes no deposit of a token that borrows the USDC name, but lets it out', () => {
    const fake = vault({ assetAddress: FAKE, assetLogoUri: LOGO })
    expect(window(fake)).toContain('Deposits are blocked.')
    expect(window(fake)).not.toContain(LOGO)
    expect(window(fake, 'withdraw')).not.toContain('Deposits are blocked.')
    expect(window(vault())).not.toContain('Unverified token')
    expect(selectBestEarnVault([fake], { asset: 'USDC' })).toBeUndefined()
  })
})

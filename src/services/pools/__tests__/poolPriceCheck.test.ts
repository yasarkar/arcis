import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PoolPriceNotice } from '../../../components/pools/PoolPriceNotice'
import { acceptPoolPrice, blocksPoolAction, checkPoolPrice, poolPriceMessage, poolSpotPrice } from '../poolPriceCheck'

const prices = { USDC: 1, EURC: 1.1, WETH: 2_000, CIRBTC: 80_000 }
const check = (poolPrice: number, extra: Partial<Parameters<typeof checkPoolPrice>[0]> = {}) =>
  checkPoolPrice({ symbolA: 'USDC', symbolB: 'WETH', poolPrice, prices, ...extra })!

describe('checkPoolPrice', () => {
  it('grades the distance from the market, equally in both directions', () => {
    expect(check(2_020).level).toBe('ok')
    expect(check(2_060)).toMatchObject({ level: 'notice', reason: 'deviation' })
    expect(check(1_940).level).toBe('notice')
    expect(check(2_200).level).toBe('consent')
    expect(check(2_000 / 1.1).level).toBe('consent')
  })

  it('asks a swap only when the quote costs the user something', () => {
    expect(check(3_000, { worse: 'higher' }).level).toBe('consent')
    expect(check(3_000, { worse: 'lower' }).level).toBe('ok')
    expect(check(1_000, { worse: 'lower' }).level).toBe('consent')
    expect(check(1_000, { worse: 'higher' }).level).toBe('ok')
  })

  it('compares two tokens that are not USDC', () => {
    expect(checkPoolPrice({ symbolA: 'cirBTC', symbolB: 'WETH', poolPrice: 0.025, prices })!.level).toBe('ok')
    expect(checkPoolPrice({ symbolA: 'EURC', symbolB: 'cirBTC', poolPrice: 80_000 / 1.1, prices })!.level).toBe('ok')
  })

  it('waits while prices load and asks when one is missing', () => {
    expect(check(2_000, { prices: undefined }).level).toBe('checking')
    expect(blocksPoolAction(check(2_000, { prices: undefined }), null)).toBe(true)
    expect(check(2_500, { prices: {} })).toMatchObject({ level: 'consent', reason: 'no-market-price', marketPrice: null })
    expect(check(0)).toBeNull()
    expect(check(Number.NaN)).toBeNull()
    expect(blocksPoolAction(null, null)).toBe(false)
  })

  it('asks for a pool that holds almost nothing', () => {
    expect(check(2_000, { reserves: { tokenA: 40, tokenB: 0.02 } })).toMatchObject({ level: 'consent', reason: 'thin-pool' })
    const both = check(3_000, { reserves: { tokenA: 40, tokenB: 0.02 } })
    expect(both).toMatchObject({ level: 'consent', reason: 'deviation', isThin: true })
    expect(poolPriceMessage(both, 'USDC', 'WETH')).toContain('less than $100 of one token')
    expect(check(2_000, { reserves: { tokenA: 400, tokenB: 0.2 } }).level).toBe('ok')
  })
})

describe('accepting a price', () => {
  it('covers that price only', () => {
    const accepted = acceptPoolPrice(check(3_000))
    expect(blocksPoolAction(check(3_000), null)).toBe(true)
    expect(blocksPoolAction(check(3_000), accepted)).toBe(false)
    expect(blocksPoolAction(check(3_020), accepted)).toBe(false)
    expect(blocksPoolAction(check(3_100), accepted)).toBe(true)
    expect(blocksPoolAction(check(3_000, { prices: { ...prices, WETH: 1_900 } }), accepted)).toBe(true)
    expect(blocksPoolAction(check(3_000, { prices: {} }), accepted)).toBe(true)
    expect(acceptPoolPrice(check(2_060))).toBeNull()
  })

  it('ignores values that are no acceptance', () => {
    for (const value of [true, 'yes', {}, { reason: 'deviation' }, { reason: 'deviation', poolPrice: 3_000, marketPrice: null }]) {
      expect(blocksPoolAction(check(3_000), value)).toBe(true)
    }
  })
})

describe('poolSpotPrice', () => {
  it('follows the stable curve instead of the ratio of the balances', () => {
    const price = poolSpotPrice('usdc-eurc-stable-pool', 700, 189)
    expect(price).toBeGreaterThan(1)
    expect(price).toBeLessThan(1.2)
    expect(poolSpotPrice('usdc-weth-pool', 4_000, 2)).toBe(2_000)
    expect(poolSpotPrice('usdc-weth-pool', 0, 2)).toBe(0)
  })
})

describe('on the screen', () => {
  const html = (value: ReturnType<typeof check>) => renderToStaticMarkup(
    createElement(PoolPriceNotice, { check: value, symbolA: 'USDC', symbolB: 'WETH', accepted: null, onAccept: () => {} })
  )

  it('names both prices and asks only for a large difference', () => {
    expect(poolPriceMessage(check(3_000), 'USDC', 'WETH')).toBe(
      'The pool price (1 WETH = 3,000 USDC) is 50% above the live market price (2,000 USDC). You can lose this difference.'
    )
    expect(html(check(3_000))).toContain('type="checkbox"')
    expect(html(check(2_060))).toContain('3.0% above')
    expect(html(check(2_060))).not.toContain('checkbox')
    expect(html(check(2_000))).toBe('')
  })

  it.each(['PoolActionModal', 'ConcentratedLiquidityModal'])('%s uses live prices only and never a simulated deposit', (name) => {
    const source = readFileSync(new URL(`../../../components/pools/${name}.tsx`, import.meta.url), 'utf8')
    expect(source).toMatch(/prices: verifiedPrices,/)
    expect(source).toContain('<PoolPriceNotice')
    expect(source).not.toContain('Fallback simulation')
  })
})

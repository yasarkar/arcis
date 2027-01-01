import { describe, expect, it } from 'vitest'
import { getTokenIcon } from '../tokenIcons'
import {
  impersonatesToken,
  isIdleAllocation,
  isVerifiedToken,
  preferVerifiedToken,
  registeredTokenPrice,
  resolveTokenIcon,
} from '../tokenIdentity'

const USDC = '0x3600000000000000000000000000000000000000'
const OTHER = '0x9999999999999999999999999999999999999999'
const LOGO = 'https://cdn.example.com/logo.svg'

describe('token identity', () => {
  it('draws a known icon only for the registered address', () => {
    expect(resolveTokenIcon({ symbol: 'USDC', address: USDC })).toBe(getTokenIcon('USDC'))
    expect(resolveTokenIcon({ symbol: 'USDC', address: OTHER })).toBeUndefined()
    expect(resolveTokenIcon({ symbol: 'USDC', address: '' })).toBeUndefined()
    expect(resolveTokenIcon({ symbol: 'USDT', address: OTHER })).toBeUndefined()
  })

  it('does not let a provider logo vouch for a borrowed name', () => {
    expect(isVerifiedToken({ symbol: 'syrupUSDC', address: OTHER, logoUri: LOGO })).toBe(true)
    for (const symbol of ['USDC', ' usdc ', 'US\u200BDC', '\uFF35\uFF33\uFF24\uFF23']) {
      expect(impersonatesToken({ symbol, address: OTHER })).toBe(true)
      expect(resolveTokenIcon({ symbol, address: OTHER, logoUri: LOGO })).toBeUndefined()
    }
    expect(preferVerifiedToken({ symbol: 'USDC', address: OTHER }, { symbol: 'USDC', address: USDC }).address).toBe(USDC)
  })

  it('prices by address, never by symbol', () => {
    expect(registeredTokenPrice(USDC.toUpperCase().replace('0X', '0x'), { USDC: 1 })).toBe(1)
    expect(registeredTokenPrice(OTHER, { USDC: 1 })).toBeNull()
    expect(registeredTokenPrice(undefined, { USDC: 1 })).toBeNull()
    expect(registeredTokenPrice(USDC, { USDC: 0 })).toBeNull()
  })

  it('takes an allocation for idle cash only when it has no collateral address', () => {
    expect(isIdleAllocation({ asset: 'Idle', assetAddress: '' })).toBe(true)
    expect(isIdleAllocation({ asset: 'idle', assetAddress: '0x' + '0'.repeat(40) })).toBe(true)
    expect(isIdleAllocation({ asset: 'idle', assetAddress: OTHER })).toBe(false)
    expect(isIdleAllocation({ asset: 'Unknown', assetAddress: '' })).toBe(false)
  })
})

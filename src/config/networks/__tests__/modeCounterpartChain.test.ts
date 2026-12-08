import { describe, expect, it } from 'vitest'
import { base, baseSepolia, mainnet, sepolia } from 'viem/chains'
import { arcMainnet, arcTestnet, resolveModeCounterpartChain } from '../networkRegistry'

describe('resolveModeCounterpartChain', () => {
  it('maps Base Sepolia to Base Mainnet when switching to mainnet mode', () => {
    expect(resolveModeCounterpartChain(baseSepolia.id, 'mainnet').id).toBe(base.id)
  })

  it('maps Ethereum Mainnet to Ethereum Sepolia when switching to testnet mode', () => {
    expect(resolveModeCounterpartChain(mainnet.id, 'testnet').id).toBe(sepolia.id)
  })

  it('maps Arc Testnet to Arc Mainnet and back', () => {
    expect(resolveModeCounterpartChain(arcTestnet.id, 'mainnet').id).toBe(arcMainnet.id)
    expect(resolveModeCounterpartChain(arcMainnet.id, 'testnet').id).toBe(arcTestnet.id)
  })

  it('falls back to the active Arc chain for unknown or undefined chain IDs', () => {
    expect(resolveModeCounterpartChain(undefined, 'mainnet').id).toBe(arcMainnet.id)
    expect(resolveModeCounterpartChain(999999999, 'testnet').id).toBe(arcTestnet.id)
  })
})

import { describe, expect, it } from 'vitest'
import { baseSepolia } from 'viem/chains'
import { arcTestnet, ethereumSepolia } from '../../config/networks/testnetNetworks'
import { evaluateChainMismatch } from '../useChainMismatchGuard'

describe('evaluateChainMismatch', () => {
  it('flags mismatch when an EVM wallet is connected to a different chain', () => {
    const res = evaluateChainMismatch({
      targetChain: arcTestnet,
      currentChainId: baseSepolia.id,
      isConnected: true,
      enabled: true,
    })

    expect(res.targetChain?.id).toBe(arcTestnet.id)
    expect(res.isWrongChain).toBe(true)
  })

  it('clears mismatch when wallet is already on the target chain', () => {
    const res = evaluateChainMismatch({
      targetChain: 'Ethereum_Sepolia',
      currentChainId: ethereumSepolia.id,
      isConnected: true,
      enabled: true,
    })

    expect(res.targetChain?.id).toBe(ethereumSepolia.id)
    expect(res.isWrongChain).toBe(false)
  })

  it('never flags mismatch when disabled (e.g. Circle UCW or Passkey)', () => {
    const res = evaluateChainMismatch({
      targetChain: arcTestnet,
      currentChainId: baseSepolia.id,
      isConnected: true,
      enabled: false,
    })

    expect(res.isWrongChain).toBe(false)
  })

  it('never flags mismatch when disconnected or targeting a non-EVM chain', () => {
    expect(
      evaluateChainMismatch({
        targetChain: arcTestnet,
        currentChainId: baseSepolia.id,
        isConnected: false,
        enabled: true,
      }).isWrongChain
    ).toBe(false)

    expect(
      evaluateChainMismatch({
        targetChain: 'Solana_Devnet',
        currentChainId: baseSepolia.id,
        isConnected: true,
        enabled: true,
      }).isWrongChain
    ).toBe(false)
  })

  it('flags mismatch for Injective EVM (Mainnet 1776) when wallet is on another EVM chain', () => {
    const res = evaluateChainMismatch({
      targetChain: 'Injective',
      currentChainId: 1,
      isConnected: true,
      enabled: true,
    })

    expect(res.targetChain?.id).toBe(1776)
    expect(res.isWrongChain).toBe(true)
  })
})

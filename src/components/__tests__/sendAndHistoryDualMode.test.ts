import { describe, expect, it } from 'vitest'
import { getSupportedSendChainsForMode } from '../../config/sendConfig'
import { getWalletSupportedChains } from '../../config/networks/walletNetworkResolver'
import { resolveUcwTokenAddress } from '../SendModal'
import {
  getDefaultHistoryNetworksForMode,
  isHistoryItemInMode,
} from '../HistoryTable'

describe('Phase 3: Send & History Dual-Mode (Testnet / Mainnet)', () => {
  it('exposes all 26 mainnet chains for Send direct mode and 13 mainnet chains for Gateway mode', () => {
    const mainnetSendChains = getSupportedSendChainsForMode('mainnet')
    const testnetSendChains = getSupportedSendChainsForMode('testnet')
    expect(mainnetSendChains).toHaveLength(26)
    expect(testnetSendChains).toHaveLength(26)
    expect(mainnetSendChains.some((c) => c.chain === 'Arc')).toBe(true)
    expect(mainnetSendChains.some((c) => c.chain === 'Ethereum')).toBe(true)
    expect(mainnetSendChains.some((c) => c.chain === 'Arc_Testnet')).toBe(false)

    const evmDirectMainnet = getWalletSupportedChains({
      surface: 'send',
      authSource: 'evm',
      mode: 'direct',
      isTestnet: false,
    })
    expect(evmDirectMainnet[0]).toBe('Arc')
    expect(evmDirectMainnet).toHaveLength(26)

    const evmGatewayMainnet = getWalletSupportedChains({
      surface: 'send',
      authSource: 'evm',
      mode: 'gateway',
      isTestnet: false,
    })
    expect(evmGatewayMainnet[0]).toBe('Arc')
    expect(evmGatewayMainnet).toHaveLength(13)
    expect(evmGatewayMainnet).toContain('Solana')
    expect(evmGatewayMainnet).not.toContain('Solana_Devnet')

    const ucwDirectMainnet = getWalletSupportedChains({
      surface: 'send',
      authSource: 'ucw',
      mode: 'direct',
      isTestnet: false,
    })
    expect(ucwDirectMainnet).toContain('Solana')
    expect(ucwDirectMainnet).not.toContain('Solana_Devnet')

    const ucwGatewayMainnet = getWalletSupportedChains({
      surface: 'send',
      authSource: 'ucw',
      mode: 'gateway',
      isTestnet: false,
    })
    expect(ucwGatewayMainnet).not.toContain('Solana')
  })

  it('resolves mainnet and testnet token addresses dynamically for Send', () => {
    expect(resolveUcwTokenAddress('Solana', 'USDC', false)).toBe(
      'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
    )
    expect(resolveUcwTokenAddress('Solana', 'SOL', false)).toBe('')
    expect(resolveUcwTokenAddress('Ethereum', 'USDC', false)).toBe(
      '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
    )
    expect(resolveUcwTokenAddress('Base', 'USDC', false)).toBe(
      '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
    )
    expect(resolveUcwTokenAddress('Arc', 'EURC', false)).toBe(
      '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1'
    )
    expect(resolveUcwTokenAddress('Base_Sepolia', 'USDC', false)).toBeTruthy()
  })

  it('isolates History items and default filter networks between Testnet and Mainnet', () => {
    const testnetTx = { sourceChain: 'Base_Sepolia', destChain: 'Arc_Testnet' }
    const mainnetTx = { sourceChain: 'Base', destChain: 'Arc' }
    const legacyTx = { sourceChain: '', destChain: undefined }

    expect(isHistoryItemInMode(testnetTx, 'testnet')).toBe(true)
    expect(isHistoryItemInMode(testnetTx, 'mainnet')).toBe(false)
    expect(isHistoryItemInMode(mainnetTx, 'mainnet')).toBe(true)
    expect(isHistoryItemInMode(mainnetTx, 'testnet')).toBe(false)
    expect(isHistoryItemInMode(legacyTx, 'testnet')).toBe(true)
    expect(isHistoryItemInMode(legacyTx, 'mainnet')).toBe(false)

    const mainnetDefaults = getDefaultHistoryNetworksForMode('mainnet')
    const testnetDefaults = getDefaultHistoryNetworksForMode('testnet')
    expect(mainnetDefaults.map((n) => n.rawKey)).toContain('Arc')
    expect(mainnetDefaults.map((n) => n.rawKey)).toContain('Ethereum')
    expect(mainnetDefaults.map((n) => n.rawKey)).not.toContain('Arc_Testnet')
    expect(testnetDefaults.map((n) => n.rawKey)).toContain('Arc_Testnet')
    expect(testnetDefaults.map((n) => n.rawKey)).not.toContain('Arc')
  })
})

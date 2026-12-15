import { describe, expect, it } from 'vitest'
import { arcMainnet, arcTestnet, MAINNET_NETWORKS } from '../../config/networks/networkRegistry'
import { resolveSendTokenIdentifier, resolveViemChainAndRpc } from '../sendService'

describe('sendService Mainnet routing and token resolution', () => {
  it('routes Arc Mainnet to chain 5042 without hijacking to Arc Testnet', () => {
    const byChain = resolveViemChainAndRpc({ chain: 'Arc', name: 'Arc', chainId: arcMainnet.id })
    expect(byChain.viemChain.id).toBe(5042)
    expect(byChain.rpcUrl).toContain('mainnet.arc.io')

    const byNameOnly = resolveViemChainAndRpc({ name: 'Arc' })
    expect(byNameOnly.viemChain.id).toBe(5042)

    const testnetRes = resolveViemChainAndRpc({ chain: 'Arc_Testnet', chainId: arcTestnet.id })
    expect(testnetRes.viemChain.id).toBe(5042002)
  })

  it('resolves Mainnet ERC-20 and native token identifiers from the Master Network Registry', () => {
    expect(resolveSendTokenIdentifier('Ethereum', 'WETH')).toBe(MAINNET_NETWORKS.Ethereum.tokens.WETH)
    expect(resolveSendTokenIdentifier('Base', 'ETH')).toBe('NATIVE')
    expect(resolveSendTokenIdentifier('Arc', 'USDC')).toBe('USDC')
  })
})

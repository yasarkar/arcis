import { describe, expect, it, vi, afterEach } from 'vitest'
import { numberToHex, parseGwei } from 'viem'
import { arcMainnet, arcTestnet, MAINNET_NETWORKS } from '../../config/networks/networkRegistry'
import * as rpcModule from '../rpc'
import {
  resolveSendTokenIdentifier,
  resolveViemChainAndRpc,
  wrapProviderWithMainnetPriority,
} from '../sendService'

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

describe('wrapProviderWithMainnetPriority', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns the original provider untouched for non-Arc standard tier or undefined tier', () => {
    const provider = { request: vi.fn() }
    expect(wrapProviderWithMainnetPriority(provider, 'Ethereum', 'standard', 'mainnet')).toBe(provider)
    expect(wrapProviderWithMainnetPriority(provider, 'Ethereum_Sepolia', 'standard', 'testnet')).toBe(provider)
    expect(wrapProviderWithMainnetPriority(provider, 'Ethereum', undefined, 'mainnet')).toBe(provider)
    expect(wrapProviderWithMainnetPriority(provider, 'Arc_Testnet', undefined, 'testnet')).toBe(provider)
  })

  it('injects dynamic Arc L1 EIP-1559 fees on Arc_Testnet for standard, fast, and turbo tiers', async () => {
    vi.spyOn(rpcModule, 'getResilientPublicClient').mockReturnValue({
      getBlock: vi.fn().mockResolvedValue({
        extraData: '0x',
        baseFeePerGas: parseGwei('20'),
      }),
      transport: {
        request: vi.fn().mockResolvedValue({ reward: [] }),
      },
    } as any)

    const request = vi.fn().mockResolvedValue('0xarctx')
    const wrapped = wrapProviderWithMainnetPriority({ request }, 'Arc_Testnet', 'turbo', 'testnet')

    const hash = await wrapped.request({
      method: 'eth_sendTransaction',
      params: [{ from: '0x1111', to: '0x2222', value: '0x1', gasPrice: '0x10' }],
    })

    expect(hash).toBe('0xarctx')
    // base = 20 Gwei * 175% = 35 Gwei; fallback turbo tip = 5 Gwei; maxFee = 40 Gwei
    expect(request).toHaveBeenCalledWith({
      method: 'eth_sendTransaction',
      params: [
        {
          from: '0x1111',
          to: '0x2222',
          value: '0x1',
          maxFeePerGas: numberToHex(parseGwei('40')),
          maxPriorityFeePerGas: numberToHex(parseGwei('5')),
        },
      ],
    })
  })

  it('injects live EIP-1559 priority fees on non-Arc EVM Testnet fast/turbo eth_sendTransaction', async () => {
    vi.spyOn(rpcModule, 'getResilientPublicClient').mockReturnValue({
      estimateFeesPerGas: vi.fn().mockResolvedValue({
        maxFeePerGas: parseGwei('12'),
        maxPriorityFeePerGas: parseGwei('2'),
      }),
    } as any)

    const request = vi.fn().mockResolvedValue('0xsepolia')
    const wrapped = wrapProviderWithMainnetPriority({ request }, 'Ethereum_Sepolia', 'fast', 'testnet')

    const hash = await wrapped.request({
      method: 'eth_sendTransaction',
      params: [{ from: '0x1111', to: '0x2222', value: '0x1' }],
    })

    expect(hash).toBe('0xsepolia')
    // base = 10 Gwei; fast tip = 2 * 1.25 = 2.5 Gwei; maxFee = 12.5 Gwei
    expect(request).toHaveBeenCalledWith({
      method: 'eth_sendTransaction',
      params: [
        {
          from: '0x1111',
          to: '0x2222',
          value: '0x1',
          maxFeePerGas: numberToHex(parseGwei('12.5')),
          maxPriorityFeePerGas: numberToHex(parseGwei('2.5')),
        },
      ],
    })
  })

  it('injects live EIP-1559 priority fees and strips gasPrice on Mainnet fast/turbo eth_sendTransaction', async () => {
    vi.spyOn(rpcModule, 'getResilientPublicClient').mockReturnValue({
      estimateFeesPerGas: vi.fn().mockResolvedValue({
        maxFeePerGas: parseGwei('30'),
        maxPriorityFeePerGas: parseGwei('2'),
      }),
    } as any)

    const request = vi.fn().mockResolvedValue('0xtxhash')
    const wrapped = wrapProviderWithMainnetPriority({ request }, 'Ethereum', 'turbo', 'mainnet')

    const hash = await wrapped.request({
      method: 'eth_sendTransaction',
      params: [{ from: '0x1111', to: '0x2222', value: '0x1', gasPrice: '0x10' }],
    })

    expect(hash).toBe('0xtxhash')
    // base = 30 - 2 = 28 Gwei; turbo tip = 2 * 1.50 = 3 Gwei; maxFee = 31 Gwei
    expect(request).toHaveBeenCalledWith({
      method: 'eth_sendTransaction',
      params: [
        {
          from: '0x1111',
          to: '0x2222',
          value: '0x1',
          maxFeePerGas: numberToHex(parseGwei('31')),
          maxPriorityFeePerGas: numberToHex(parseGwei('3')),
        },
      ],
    })
  })

  it('fails closed with Transaction Settings guidance when network returns zero priority fee', async () => {
    vi.spyOn(rpcModule, 'getResilientPublicClient').mockReturnValue({
      estimateFeesPerGas: vi.fn().mockResolvedValue({
        maxFeePerGas: parseGwei('10'),
        maxPriorityFeePerGas: 0n,
      }),
    } as any)

    const request = vi.fn()
    const wrapped = wrapProviderWithMainnetPriority({ request }, 'Base', 'fast', 'mainnet')

    await expect(
      wrapped.request({
        method: 'eth_sendTransaction',
        params: [{ from: '0x1111', to: '0x2222', value: '0x1' }],
      })
    ).rejects.toThrow(/Transaction Settings/)
    expect(request).not.toHaveBeenCalled()
  })

  it('falls back to wallet default gas on non-Arc Testnet when RPC returns zero priority fee', async () => {
    vi.spyOn(rpcModule, 'getResilientPublicClient').mockReturnValue({
      estimateFeesPerGas: vi.fn().mockResolvedValue({
        maxFeePerGas: parseGwei('1'),
        maxPriorityFeePerGas: 0n,
      }),
    } as any)
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const request = vi.fn().mockResolvedValue('0xfallbacktx')
    const wrapped = wrapProviderWithMainnetPriority({ request }, 'Base_Sepolia', 'fast', 'testnet')

    const hash = await wrapped.request({
      method: 'eth_sendTransaction',
      params: [{ from: '0x1111', to: '0x2222', value: '0x1' }],
    })

    expect(hash).toBe('0xfallbacktx')
    expect(warnSpy).toHaveBeenCalled()
    expect(request).toHaveBeenCalledWith({
      method: 'eth_sendTransaction',
      params: [{ from: '0x1111', to: '0x2222', value: '0x1' }],
    })
  })
})

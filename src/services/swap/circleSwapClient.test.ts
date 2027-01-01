import { afterEach, describe, expect, it, vi } from 'vitest'
import { getMainnetSwapTokensForChain } from '../mainnetSwapService'
import { encodeFunctionData, parseAbi, type Address, type Hex } from 'viem'

const mocks = vi.hoisted(() => ({ legacyQuote: vi.fn() }))
vi.mock('../mainnetSwapService', async (actual) => ({
  ...await actual<typeof import('../mainnetSwapService')>(),
  fetchMainnetSwapQuote: mocks.legacyQuote,
}))

const [usdc, eurc] = getMainnetSwapTokensForChain('Base')
const input = {
  chainKey: 'Base', destination: 'Base', fromToken: usdc, toToken: eurc, amount: '10',
  slippageBps: 50, stopLimit: '9', allowanceStrategy: 'approve' as const, allowFallback: true,
}

async function loadClient() {
  vi.resetModules()
  vi.stubEnv('VITE_CIRCLE_MAINNET_SWAP_ENABLED', 'true')
  return import('./circleSwapClient')
}

describe('Circle-first Swap tab quotes', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('uses LI.FI for Arc and Base while the Circle rollout is disabled', async () => {
    vi.stubEnv('VITE_CIRCLE_MAINNET_SWAP_ENABLED', 'false')
    vi.stubEnv('VITE_MAINNET_SWAP_COMPARE_ENABLED', 'false')
    vi.resetModules()
    const { fetchSwapTabQuote } = await import('./circleSwapClient')
    const [fromToken, toToken] = getMainnetSwapTokensForChain('Arc')
    const arc = { ...input, chainKey: 'Arc', destination: 'Arc', fromToken, toToken }
    await fetchSwapTabQuote(arc)
    expect(mocks.legacyQuote).toHaveBeenCalledWith(arc)
    await expect(fetchSwapTabQuote(arc, true)).rejects.toThrow('Circle swap is unavailable')
    await fetchSwapTabQuote(input)
    expect(mocks.legacyQuote).toHaveBeenCalledWith(input)
  })

  it('uses the Circle route, fees and exact minimum returned by App Kit', async () => {
    const { fetchSwapTabQuote } = await loadClient()
    const fetchQuote = vi.fn().mockResolvedValue(Response.json({
      success: true,
      estimate: {
        estimatedOutput: { amount: '9.123456', token: 'EURC' },
        stopLimit: { amount: '9', token: 'EURC' },
        route: { provider: 'lifi', steps: [] },
        fees: [{ type: 'gas', token: 'ETH', amount: '0.001' }],
      },
    }))
    vi.stubGlobal('fetch', fetchQuote)
    const quote = await fetchSwapTabQuote(input)
    expect(quote).toMatchObject({ toAmount: '9123456', toAmountMin: '9000000', toolName: 'lifi' })
    expect(fetchQuote.mock.calls[0][0]).toContain('stopLimit=9')
    expect(mocks.legacyQuote).not.toHaveBeenCalled()
  })

  it('offers LI.FI only for a confirmed no-route response and an eligible same-chain minimum', async () => {
    const { fetchSwapTabQuote } = await loadClient()
    const fetchQuote = vi.fn()
      .mockResolvedValueOnce(Response.json({ success: false, code: 'NO_ROUTE' }, { status: 422 }))
      .mockResolvedValueOnce(Response.json({ success: false, code: 'NO_ROUTE' }, { status: 422 }))
      .mockResolvedValueOnce(Response.json({ success: false, code: 'CIRCLE_UNAVAILABLE' }, { status: 503 }))
    vi.stubGlobal('fetch', fetchQuote)
    mocks.legacyQuote.mockResolvedValue({ toAmountMin: '9000000', toolName: 'LI.FI alternative' })
    await expect(fetchSwapTabQuote(input)).resolves.toMatchObject({ toolName: 'LI.FI alternative' })
    await expect(fetchSwapTabQuote({ ...input, destination: 'Arc' })).rejects.toMatchObject({ code: 'NO_ROUTE' })
    await expect(fetchSwapTabQuote(input)).rejects.toMatchObject({ code: 'CIRCLE_UNAVAILABLE' })
    expect(mocks.legacyQuote).toHaveBeenCalledTimes(1)
  })

  it.each(['canceled', 'broadcast pending'] as const)('handles a Circle wallet challenge that is %s', async (outcome) => {
    const { executeCircleSwap, fetchSwapTabQuote } = await loadClient()
    const sdk = await import('./circleSwap')
    const owner = sdk.SWAP_PREVIEW_ACCOUNT
    const definition = sdk.getCircleSwapChainDefinition('Base')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      success: true,
      estimate: { estimatedOutput: { amount: '9.1' }, stopLimit: { amount: '9' } },
    })))
    const quote = await fetchSwapTabQuote({ ...input, fromAddress: owner }, true)
    if (!('request' in quote)) throw new Error('Expected a Circle quote.')

    vi.spyOn(sdk, 'createCircleSwapAdapter').mockImplementation(async (_chain, _account, provider) => ({
      getAddress: async () => owner,
      prepareAction: async () => ({ execute: () => provider!.request({
        method: 'eth_sendTransaction',
        params: [{ from: owner, to: definition.kitContracts!.adapter as Address, data: '0xabcdef12' as Hex, value: '0x0' }],
      }) }),
    }) as unknown as Awaited<ReturnType<typeof sdk.createCircleSwapAdapter>>)
    vi.spyOn(sdk.circleSwapKit, 'swap').mockImplementation(async ({ from }) => {
      const adapter = from.adapter as unknown as { prepareAction: (action: string) => Promise<{ execute: () => Promise<unknown> }> }
      await (await adapter.prepareAction('swap.execute')).execute()
      throw new Error('Challenge has no published hash.')
    })

    const execute = vi.fn().mockResolvedValue(outcome === 'canceled'
      ? { success: false, error: 'User canceled' }
      : { success: false, hashPending: true, challengeId: 'challenge-1' })
    const onSubmitted = vi.fn()
    const completion = executeCircleSwap({
      quote, onSubmitted, approvedMinimum: outcome === 'canceled' ? undefined : 9_050_000n, ucw: { wallet: { id: 'wallet-1', address: owner, blockchain: 'BASE' }, execute },
    })
    if (outcome === 'canceled') {
      await expect(completion).rejects.toThrow('User canceled')
      expect(onSubmitted).not.toHaveBeenCalled()
    } else {
      await expect(completion).resolves.toBeUndefined()
      expect(onSubmitted).toHaveBeenCalledWith({ stage: 'swap', challengeId: 'challenge-1' })
    }
    expect(execute).toHaveBeenCalledOnce()
    expect(vi.mocked(sdk.circleSwapKit.swap).mock.calls.at(-1)?.[0].config?.stopLimit).toBe(outcome === 'canceled' ? '9' : '9.05')
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ walletId: 'wallet-1', blockchain: 'BASE' }))
  })

  it('accepts usdc.increaseAllowance up to inputAmount and rejects excess amounts', async () => {
    const { executeCircleSwap, fetchSwapTabQuote } = await loadClient()
    const sdk = await import('./circleSwap')
    const owner = sdk.SWAP_PREVIEW_ACCOUNT
    const adapterAddress = sdk.getCircleSwapChainDefinition('Base').kitContracts!.adapter as Address
    const increaseAbi = parseAbi(['function increaseAllowance(address spender, uint256 addedValue) returns (bool)'])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      success: true,
      estimate: { estimatedOutput: { amount: '9.93' }, stopLimit: { amount: '9.93' } },
    })))
    const quote = await fetchSwapTabQuote({ ...input, fromAddress: owner, stopLimit: undefined }, true)
    if (!('request' in quote)) throw new Error('Expected a Circle quote.')

    const runWithAmount = async (amount: bigint) => {
      const data = encodeFunctionData({ abi: increaseAbi, functionName: 'increaseAllowance', args: [adapterAddress, amount] })
      const txHash = ('0x' + 'a'.repeat(64)) as Hex
      const provider = {
        request: vi.fn(async ({ method }: { method: string }) => {
          if (method === 'eth_accounts') return [owner]
          if (method === 'eth_chainId') return '0x2105'
          if (method === 'eth_sendTransaction') return txHash
          return null
        }),
      }
      vi.spyOn(sdk, 'createCircleSwapAdapter').mockImplementation(async (_chain, _account, guarded) => ({
        getAddress: async () => owner,
        prepareAction: async () => ({
          execute: () => guarded!.request({
            method: 'eth_sendTransaction',
            params: [{ from: owner, to: usdc.address, data, value: '0x0' }],
          }),
        }),
      }) as unknown as Awaited<ReturnType<typeof sdk.createCircleSwapAdapter>>)
      vi.spyOn(sdk.circleSwapKit, 'swap').mockImplementation(async ({ from }) => {
        const adapter = from.adapter as unknown as { prepareAction: (action: string) => Promise<{ execute: () => Promise<unknown> }> }
        await (await adapter.prepareAction('usdc.increaseAllowance')).execute()
        return { txHash } as never
      })
      return executeCircleSwap({ quote, provider, onSubmitted: vi.fn() })
    }

    const sentLimits = () => vi.mocked(sdk.circleSwapKit.swap).mock.calls.map(([{ config }]) => config?.stopLimit)
    await expect(runWithAmount(10_000_000n)).resolves.toMatchObject({ txHash: '0x' + 'a'.repeat(64) })
    // The quote has no buffer, so the selected 0.5% gives the minimum that Circle must honor.
    expect(sentLimits()).toEqual(['9.88035'])
    await expect(runWithAmount(10_000_001n)).rejects.toThrow('The Circle token approval does not match')
  })
})

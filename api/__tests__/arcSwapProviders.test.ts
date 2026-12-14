import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodeAbiParameters, encodeFunctionData, getAddress, parseAbi, parseAbiParameters, zeroAddress } from 'viem'
import { getDe1Quote, getLifiCrossQuote, getLifiCrossStatus, getUniswapQuote, buildUniswapTransaction } from '../_utils/arcSwapProviders'
import { ARC_SWAP_CHAIN_ID, DE1_ARC_ROUTER, LIFI_ARC_BASE_ROUTERS, UNISWAP_ARC_ROUTER, UNISWAP_PERMIT2, type ExternalSwapRequest } from '../../src/services/swap/arcSwapComparison'

const de1RouterAbi = parseAbi([
  'struct SwapDescription { address srcToken; address dstToken; address srcReceiver; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 guaranteedAmount; uint256 flags; address referrer; bytes permit; }',
  'struct CallDescription { uint256 target; uint256 gasLimit; uint256 value; bytes data; }',
  'function swap(address caller, SwapDescription desc, CallDescription[] calls)',
])
const uniRouterAbi = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline)'])

const request: ExternalSwapRequest = {
  source: 'de1',
  tokenIn: '0x3600000000000000000000000000000000000000',
  tokenOut: '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1',
  sender: '0x000000000000000000000000000000000000dEaD',
  recipient: '0x000000000000000000000000000000000000dEaD',
  amount: '5000000',
  slippageBps: 50,
}

function encodeDe1Calldata(minReturnAmount = 4612033n, dstReceiver = request.recipient) {
  return encodeFunctionData({
    abi: de1RouterAbi,
    functionName: 'swap',
    args: [
      DE1_ARC_ROUTER,
      {
        srcToken: request.tokenIn, dstToken: request.tokenOut, srcReceiver: DE1_ARC_ROUTER, dstReceiver,
        amount: BigInt(request.amount), minReturnAmount, guaranteedAmount: minReturnAmount,
        flags: 0n, referrer: zeroAddress, permit: '0x',
      },
      [],
    ],
  })
}

function encodeUniCalldata(minOut = 4626750n, recipient = request.recipient) {
  const v3Input = encodeAbiParameters(
    parseAbiParameters('address, uint256, uint256, bytes, bool'),
    [recipient, BigInt(request.amount), minOut, '0x1234', true],
  )
  return encodeFunctionData({
    abi: uniRouterAbi,
    functionName: 'execute',
    args: ['0x00', [v3Input], BigInt(Math.floor(Date.now() / 1000) + 60)],
  })
}

function mockDe1(overrides: object = {}) {
  const network = vi.fn()
    .mockResolvedValueOnce(Response.json({ code: 200, data: { standard: 26325000000 } }))
    .mockResolvedValueOnce(Response.json({
      code: 200,
      data: {
        chainId: ARC_SWAP_CHAIN_ID, from: request.sender, to: DE1_ARC_ROUTER, data: encodeDe1Calldata(), value: '0',
        inToken: { address: request.tokenIn }, outToken: { address: request.tokenOut },
        inAmount: request.amount, outAmount: '4639872', minOutAmount: '4612033', estimatedGas: 500234,
        ...overrides,
      },
    }))
  vi.stubGlobal('fetch', network)
  return network
}

describe('Arc comparison provider contracts', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('quotes De¹ using base units and the actual minimum returned by its Arc router', async () => {
    const network = mockDe1()
    await expect(getDe1Quote(request)).resolves.toMatchObject({
      expected: '4639872', minimum: '4612033', gasUsdc: '0.01316866005',
      transaction: { to: getAddress(DE1_ARC_ROUTER), value: '0' },
    })
    expect(network.mock.calls[1][0]).toContain('amountDecimals=5000000')
    expect(network.mock.calls[1][0]).toContain('slippage=0.5')
  })

  it('rejects a De¹ result for an unexpected router or input token', async () => {
    mockDe1({ to: UNISWAP_ARC_ROUTER })
    await expect(getDe1Quote(request)).rejects.toThrow('does not match')
    mockDe1({ inToken: { address: request.tokenOut } })
    await expect(getDe1Quote(request)).rejects.toThrow('does not match')
    mockDe1({ data: encodeDe1Calldata(0n) })
    await expect(getDe1Quote(request)).rejects.toThrow('does not match')
  })

  it('binds Uniswap Classic calldata preparation to a genuine short-lived quote', async () => {
    const network = vi.fn()
      .mockResolvedValueOnce(Response.json({
        routing: 'CLASSIC',
        quote: {
          chainId: 5042, slippage: 0.5, swapper: request.sender,
          input: { token: request.tokenIn, amount: request.amount },
          output: { token: request.tokenOut, recipient: request.recipient, amount: '4650000' },
          aggregatedOutputs: [{ recipient: request.recipient, minAmount: '4626750' }],
          route: [[
            { type: 'v3-pool', address: '0x6f57b4c22155cef09f17184c954f227ff0493742', fee: '500' },
            { type: 'v4-pool', poolId: '0x01', fee: '8388608' },
          ]],
        },
      }))
      .mockResolvedValueOnce(Response.json({ swap: {
        chainId: 5042, to: UNISWAP_ARC_ROUTER, from: request.sender, data: encodeUniCalldata(), value: '0',
      } }))
      .mockResolvedValueOnce(Response.json({ swap: {
        chainId: 5042, to: UNISWAP_ARC_ROUTER, from: request.sender, data: encodeUniCalldata(0n), value: '0',
      } }))
    vi.stubEnv('UNISWAP_SWAP_API_KEY', 'fixture-server-key')
    vi.stubGlobal('fetch', network)
    const quote = await getUniswapQuote({ ...request, source: 'uniswap' })
    expect(quote.minimum).toBe('4626750')
    expect(quote.steps).toEqual(['Uniswap v3', 'Uniswap v4'])
    expect(quote.fees).toEqual([{ name: 'Pool fee', amount: '0.05%', included: true }])
    expect(JSON.stringify(quote)).not.toContain('fixture-server-key')
    await expect(buildUniswapTransaction(quote.ticket! + 'x')).rejects.toThrow('Invalid swap quote')
    await expect(buildUniswapTransaction(quote.ticket!)).resolves.toMatchObject({ to: getAddress(UNISWAP_ARC_ROUTER) })
    await expect(buildUniswapTransaction(quote.ticket!)).rejects.toThrow('does not match')
    expect(JSON.parse(network.mock.calls[0][1].body)).toMatchObject({ permitAmount: 'EXACT', protocols: ['V2', 'V3', 'V4'] })
  })

  it('binds an Arc–Base LI.FI offer to the expected router, spender and bridge steps', async () => {
    const tokenOut = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
    const router = LIFI_ARC_BASE_ROUTERS.Arc
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      tool: 'across',
      action: { fromChainId: 5042, toChainId: 8453, fromToken: { address: request.tokenIn },
        toToken: { address: tokenOut }, fromAddress: request.sender, toAddress: request.recipient, fromAmount: request.amount, slippage: 0.005 },
      estimate: { toAmount: '4600000', toAmountMin: '4500000', approvalAddress: router, executionDuration: 15 },
      includedSteps: [{ tool: 'feeCollection' }, { tool: 'fly' }, { tool: 'across', toolDetails: { name: 'Across' } }],
      transactionRequest: { from: request.sender, to: router, chainId: 5042, data: '0xabcdef12', value: '0x0' },
    })))
    await expect(getLifiCrossQuote({ ...request, source: 'lifi', chain: 'Arc', destination: 'Base', tokenOut }))
      .resolves.toMatchObject({ minimum: '4500000', tools: ['fly', 'across'], deliverySeconds: 15, bridge: 'across' })
  })

  it('confirms LI.FI delivery only for the original source hash and intended destination token', async () => {
    const hash = '0x' + 'a'.repeat(64)
    const destHash = '0x' + 'b'.repeat(64)
    const tokenOut = request.tokenOut
    const result = {
      status: 'DONE', substatus: 'COMPLETED', sending: { chainId: 8453, txHash: hash }, toAddress: request.recipient,
      receiving: { chainId: 5042, txHash: destHash, amount: '9230000', token: { address: tokenOut, decimals: 6 } },
    }
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json(result))
      .mockResolvedValueOnce(Response.json({ ...result, toAddress: request.tokenIn }))
      .mockResolvedValueOnce(Response.json({ ...result, substatus: 'PARTIAL' })))
    await expect(getLifiCrossStatus('Base', 'Arc', hash, 'relaydepository', tokenOut, request.recipient))
      .resolves.toMatchObject({ progress: { status: 'DONE', substatus: 'COMPLETED' }, destination: { txHash: destHash, amount: '9.23' } })
    await expect(getLifiCrossStatus('Base', 'Arc', hash, 'relaydepository', tokenOut, request.recipient))
      .resolves.toMatchObject({ progress: { status: 'PENDING' } })
    await expect(getLifiCrossStatus('Base', 'Arc', hash, 'relaydepository', tokenOut, request.recipient))
      .resolves.toMatchObject({ progress: { status: 'DONE', substatus: 'PARTIAL' } })
  })

  it('rejects an allowance signature that grants more than the user input amount', async () => {
    vi.stubEnv('UNISWAP_SWAP_API_KEY', 'fixture-server-key')
    const now = Math.floor(Date.now() / 1000)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      routing: 'CLASSIC',
      quote: {
        chainId: 5042,
        input: { token: request.tokenIn, amount: request.amount },
        output: { token: request.tokenOut, recipient: request.recipient, amount: '4650000' },
      },
      permitData: {
        domain: { name: 'Permit2', chainId: 5042, verifyingContract: UNISWAP_PERMIT2 },
        values: { spender: UNISWAP_ARC_ROUTER, sigDeadline: now + 60,
          details: { token: request.tokenIn, amount: '6000000', expiration: now + 60, nonce: 0 } },
      },
    })))
    await expect(getUniswapQuote({ ...request, source: 'uniswap' })).rejects.toThrow('does not match')
  })
})

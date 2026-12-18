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
const lifiCrossAbi = parseAbi([
  'struct BridgeData { bytes32 transactionId; string bridge; string integrator; address referrer; address sendingAssetId; address receiver; uint256 minAmount; uint256 destinationChainId; bool hasSourceSwaps; bool hasDestinationCall; }',
  'struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }',
  'struct AcrossV4Data { bytes32 receiverAddress; bytes32 refundAddress; bytes32 sendingAssetId; bytes32 receivingAssetId; uint256 outputAmount; uint128 outputAmountPercent; bytes32 exclusiveRelayer; uint32 quoteTimestamp; uint32 fillDeadline; uint32 exclusivityParameter; bytes message; }',
  'function swapAndStartBridgeTokensViaAcrossV4(BridgeData _bridgeData, SwapData[] _swapData, AcrossV4Data _acrossData)',
])
const padAddr = (addr: string) => `0x${'00'.repeat(12)}${addr.slice(2).toLowerCase()}` as `0x${string}`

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
  const v3Path = `${request.tokenIn}0001f4${request.tokenOut.slice(2)}` as `0x${string}`
  const v3Input = encodeAbiParameters(
    parseAbiParameters('address, uint256, uint256, bytes, bool'),
    [recipient, BigInt(request.amount), minOut, v3Path, true],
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
    mockDe1({ data: '0xdeadbeef00000000' })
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
      .mockResolvedValueOnce(Response.json({ swap: {
        chainId: 5042, to: UNISWAP_ARC_ROUTER, from: request.sender, data: '0xdeadbeef00000000', value: '0',
      } }))
    vi.stubEnv('UNISWAP_MAINNET_SWAP_API_KEY', 'fixture-server-key')
    vi.stubGlobal('fetch', network)
    const quote = await getUniswapQuote({ ...request, source: 'uniswap' })
    expect(quote.minimum).toBe('4626750')
    expect(quote.steps).toEqual(['Uniswap v3', 'Uniswap v4'])
    expect(quote.fees).toEqual([{ name: 'Pool fee', amount: '0.05%', included: true }])
    expect(JSON.stringify(quote)).not.toContain('fixture-server-key')
    await expect(buildUniswapTransaction(quote.ticket! + 'x')).rejects.toThrow('Invalid swap quote')
    await expect(buildUniswapTransaction(quote.ticket!)).resolves.toMatchObject({ to: getAddress(UNISWAP_ARC_ROUTER) })
    await expect(buildUniswapTransaction(quote.ticket!)).rejects.toThrow('does not match')
    await expect(buildUniswapTransaction(quote.ticket!)).rejects.toThrow('does not match')
    expect(JSON.parse(network.mock.calls[0][1].body)).toMatchObject({ permitAmount: 'EXACT', protocols: ['V2', 'V3', 'V4'] })
  })

  it('binds an Arc–Base LI.FI offer to the expected router, spender and bridge steps', async () => {
    const tokenOut = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' as const
    const router = LIFI_ARC_BASE_ROUTERS.Arc
    const buildAcrossData = (overrides: Partial<{
      receiver: `0x${string}`
      acrossReceiver: `0x${string}`
      outputAmount: bigint
      destinationChainId: bigint
      hasDestinationCall: boolean
    }> = {}) => encodeFunctionData({
      abi: lifiCrossAbi,
      functionName: 'swapAndStartBridgeTokensViaAcrossV4',
      args: [
        {
          transactionId: `0x${'11'.repeat(32)}`,
          bridge: 'across',
          integrator: 'arcis-protocol',
          referrer: zeroAddress,
          sendingAssetId: request.tokenIn,
          receiver: overrides.receiver ?? request.recipient,
          minAmount: 4987500n,
          destinationChainId: overrides.destinationChainId ?? 8453n,
          hasSourceSwaps: true,
          hasDestinationCall: overrides.hasDestinationCall ?? false,
        },
        [{
          callTo: router,
          approveTo: router,
          sendingAssetId: request.tokenIn,
          receivingAssetId: request.tokenIn,
          fromAmount: BigInt(request.amount),
          callData: '0x',
          requiresDeposit: true,
        }],
        {
          receiverAddress: padAddr(overrides.acrossReceiver ?? request.recipient),
          refundAddress: padAddr(request.sender),
          sendingAssetId: padAddr(request.tokenIn),
          receivingAssetId: padAddr(tokenOut),
          outputAmount: overrides.outputAmount ?? 4500000n,
          outputAmountPercent: 999400000000000000n,
          exclusiveRelayer: `0x${'00'.repeat(32)}`,
          quoteTimestamp: 1797280691,
          fillDeadline: 1797289838,
          exclusivityParameter: 0,
          message: '0x',
        },
      ],
    })
    const baseResponse = (data: string) => ({
      tool: 'across',
      action: { fromChainId: 5042, toChainId: 8453, fromToken: { address: request.tokenIn },
        toToken: { address: tokenOut }, fromAddress: request.sender, toAddress: request.recipient, fromAmount: request.amount, slippage: 0.005 },
      estimate: { toAmount: '4600000', toAmountMin: '4500000', approvalAddress: router, executionDuration: 15 },
      includedSteps: [{ tool: 'feeCollection' }, { tool: 'fly' }, { tool: 'across', toolDetails: { name: 'Across' } }],
      transactionRequest: { from: request.sender, to: router, chainId: 5042, data, value: '0x0' },
    })
    const crossReq = { ...request, source: 'lifi' as const, chain: 'Arc' as const, destination: 'Base' as const, tokenOut }
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json(baseResponse(buildAcrossData())))
      .mockResolvedValueOnce(Response.json(baseResponse(buildAcrossData({ receiver: '0x1111111111111111111111111111111111111111' }))))
      .mockResolvedValueOnce(Response.json(baseResponse(buildAcrossData({ acrossReceiver: '0x1111111111111111111111111111111111111111' }))))
      .mockResolvedValueOnce(Response.json(baseResponse(buildAcrossData({ outputAmount: 0n }))))
      .mockResolvedValueOnce(Response.json(baseResponse(buildAcrossData({ destinationChainId: 1n }))))
      .mockResolvedValueOnce(Response.json(baseResponse(buildAcrossData({ hasDestinationCall: true }))))
      .mockResolvedValueOnce(Response.json(baseResponse('0xdeadbeef00000000'))))
    await expect(getLifiCrossQuote(crossReq))
      .resolves.toMatchObject({ minimum: '4500000', tools: ['fly', 'across'], deliverySeconds: 15, bridge: 'across' })
    for (let i = 0; i < 6; i += 1) {
      await expect(getLifiCrossQuote(crossReq)).rejects.toThrow('does not match')
    }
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
    vi.stubEnv('UNISWAP_MAINNET_SWAP_API_KEY', 'fixture-server-key')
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

  it('rejects Permit2 quotes with excessively long sigDeadline or expiration (MSW-11)', async () => {
    vi.stubEnv('UNISWAP_MAINNET_SWAP_API_KEY', 'fixture-server-key')
    const now = Math.floor(Date.now() / 1000)
    const makeResp = (sigDeadline: number, expiration: number) => Response.json({
      routing: 'CLASSIC',
      quote: {
        chainId: 5042,
        input: { token: request.tokenIn, amount: request.amount },
        output: { token: request.tokenOut, recipient: request.recipient, amount: '4650000' },
      },
      permitData: {
        domain: { name: 'Permit2', chainId: 5042, verifyingContract: UNISWAP_PERMIT2 },
        values: {
          spender: UNISWAP_ARC_ROUTER,
          sigDeadline,
          details: { token: request.tokenIn, amount: request.amount, expiration, nonce: 0 },
        },
      },
    })
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(makeResp(now + 7_200, now + 86_400)) // sigDeadline > 1h -> reject
      .mockResolvedValueOnce(makeResp(now + 1_800, now + 40 * 86_400)) // expiration > 35d -> reject
      .mockResolvedValueOnce(makeResp(now + 1_800, now + 30 * 86_400))) // normal 30m / 30d -> pass
    await expect(getUniswapQuote({ ...request, source: 'uniswap' })).rejects.toThrow('does not match')
    await expect(getUniswapQuote({ ...request, source: 'uniswap' })).rejects.toThrow('does not match')
    await expect(getUniswapQuote({ ...request, source: 'uniswap' })).resolves.toMatchObject({ minimum: '4626750' })
  })
})

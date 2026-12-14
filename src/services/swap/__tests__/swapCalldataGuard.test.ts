import { describe, expect, it } from 'vitest'
import { encodeAbiParameters, encodeFunctionData, parseAbi, parseAbiParameters, zeroAddress } from 'viem'
import { verifySwapCalldata } from '../swapCalldataGuard'

const SENDER = '0x5f8f4cC0403332fC9c22a23222DDb9B267BF2E70' as const
const OTHER = '0x1111111111111111111111111111111111111111' as const
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as const
const EURC = '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1' as const
const MSG_SENDER = '0x0000000000000000000000000000000000000001' as const
const ADDRESS_THIS = '0x0000000000000000000000000000000000000002' as const

const lifiAbi = parseAbi([
  'struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }',
  'function swapTokensMultipleV3NativeToERC20(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData[] _swapData)',
  'function swapTokensSingleV3ERC20ToERC20(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData _swapData)',
  'function swapTokensGeneric(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData[] _swapData)',
])

const de1Abi = parseAbi([
  'struct SwapDescription { address srcToken; address dstToken; address srcReceiver; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 guaranteedAmount; uint256 flags; address referrer; bytes permit; }',
  'struct CallDescription { uint256 target; uint256 gasLimit; uint256 value; bytes data; }',
  'function swap(address caller, SwapDescription desc, CallDescription[] calls)',
])

const uniAbi = parseAbi([
  'function execute(bytes commands, bytes[] inputs, uint256 deadline)',
])

const baseLifiStep = (send: `0x${string}`, recv: `0x${string}`, fromAmount: bigint) => ({
  callTo: OTHER,
  approveTo: OTHER,
  sendingAssetId: send,
  receivingAssetId: recv,
  fromAmount,
  callData: '0x' as const,
  requiresDeposit: false,
})

describe('swapCalldataGuard (Level 2 minOut & recipient calldata verification)', () => {
  it('verifies LI.FI GenericSwapFacetV3 multi-step and single-step calldata and rejects tampered minOut or recipient', () => {
    const validMulti = encodeFunctionData({
      abi: lifiAbi,
      functionName: 'swapTokensMultipleV3NativeToERC20',
      args: [
        '0x' + '11'.repeat(32) as `0x${string}`,
        'arcis-protocol',
        '',
        SENDER,
        1_431_230n,
        [baseLifiStep(zeroAddress, zeroAddress, 1_000_000_000_000_000n), baseLifiStep(zeroAddress, USDC, 997_500_000_000_000n)],
      ],
    })
    expect(verifySwapCalldata({
      provider: 'lifi', data: validMulti, tokenIn: zeroAddress, tokenOut: USDC,
      amountIn: 1_000_000_000_000_000n, minAmountOut: 1_431_230n, sender: SENDER, recipient: SENDER,
    })).toEqual({
      status: 'verified', selector: '0x736eac0b', decodedMinOut: 1_431_230n, decodedRecipient: SENDER,
    })

    // Zero minOut (sandwich attack exposure) -> mismatch
    const zeroMinOut = encodeFunctionData({
      abi: lifiAbi,
      functionName: 'swapTokensSingleV3ERC20ToERC20',
      args: ['0x' + '11'.repeat(32) as `0x${string}`, 'arcis-protocol', '', SENDER, 0n, baseLifiStep(USDC, EURC, 5_000_000n)],
    })
    expect(verifySwapCalldata({
      provider: 'lifi', data: zeroMinOut, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_580_000n, sender: SENDER, recipient: SENDER,
    }).status).toBe('mismatch')

    // Wrong recipient -> mismatch
    const wrongRecipient = encodeFunctionData({
      abi: lifiAbi,
      functionName: 'swapTokensGeneric',
      args: ['0x' + '11'.repeat(32) as `0x${string}`, 'arcis-protocol', '', OTHER, 4_600_000n, [baseLifiStep(USDC, EURC, 5_000_000n)]],
    })
    expect(verifySwapCalldata({
      provider: 'lifi', data: wrongRecipient, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_580_000n, sender: SENDER, recipient: SENDER,
    }).status).toBe('mismatch')

    // Unknown facet selector -> unrecognized_selector (defers to Layer 2 simulateCalls)
    expect(verifySwapCalldata({
      provider: 'lifi', data: '0xdeadbeef00000000', tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_580_000n, sender: SENDER, recipient: SENDER,
    })).toEqual({ status: 'unrecognized_selector', selector: '0xdeadbeef' })
  })

  it('verifies De¹ OpenOcean v2 calldata and rejects zero minReturnAmount, wrong recipient, or truncated known selector', () => {
    const buildDe1 = (overrides: Partial<{ dstReceiver: `0x${string}`; minReturnAmount: bigint; amount: bigint }> = {}) =>
      encodeFunctionData({
        abi: de1Abi,
        functionName: 'swap',
        args: [
          OTHER,
          {
            srcToken: USDC,
            dstToken: EURC,
            srcReceiver: OTHER,
            dstReceiver: overrides.dstReceiver ?? SENDER,
            amount: overrides.amount ?? 5_000_000n,
            minReturnAmount: overrides.minReturnAmount ?? 4_625_135n,
            guaranteedAmount: 4_625_135n,
            flags: 0n,
            referrer: zeroAddress,
            permit: '0x',
          },
          [],
        ],
      })

    expect(verifySwapCalldata({
      provider: 'de1', data: buildDe1(), tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_625_135n, sender: SENDER, recipient: SENDER,
    })).toEqual({
      status: 'verified', selector: '0x90411a32', decodedMinOut: 4_625_135n, decodedRecipient: SENDER,
    })

    expect(verifySwapCalldata({
      provider: 'de1', data: buildDe1({ minReturnAmount: 0n }), tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_625_135n, sender: SENDER, recipient: SENDER,
    }).status).toBe('mismatch')

    expect(verifySwapCalldata({
      provider: 'de1', data: buildDe1({ dstReceiver: OTHER }), tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_625_135n, sender: SENDER, recipient: SENDER,
    }).status).toBe('mismatch')

    // Truncated known selector must fail as mismatch, never silently pass as unrecognized
    expect(verifySwapCalldata({
      provider: 'de1', data: '0x90411a32', tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_625_135n, sender: SENDER, recipient: SENDER,
    }).status).toBe('mismatch')
  })

  it('verifies Uniswap Universal Router V3, V4, and UNWRAP_WETH commands and rejects expired deadline or low minOut', () => {
    const future = 1_900_000_000n
    const v3Input = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, bytes, bool'),
      [MSG_SENDER, 5_000_000n, 4_626_750n, '0x1234', true],
    )
    const v3Tx = encodeFunctionData({
      abi: uniAbi, functionName: 'execute', args: ['0x00', [v3Input], future],
    })
    expect(verifySwapCalldata({
      provider: 'uniswap', data: v3Tx, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_626_750n, sender: SENDER, recipient: SENDER, nowSec: 1_800_000_000,
    })).toEqual({
      status: 'verified', selector: '0x3593564c', decodedMinOut: 4_626_750n, decodedRecipient: SENDER,
    })

    // V3 into ADDRESS_THIS followed by UNWRAP_WETH to recipient
    const v3ToRouter = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, bytes, bool'),
      [ADDRESS_THIS, 5_000_000n, 0n, '0x1234', true],
    )
    const unwrapInput = encodeAbiParameters(
      parseAbiParameters('address, uint256'),
      [SENDER, 2_985_000_000_000_000n],
    )
    const unwrapTx = encodeFunctionData({
      abi: uniAbi, functionName: 'execute', args: ['0x000c', [v3ToRouter, unwrapInput], future],
    })
    expect(verifySwapCalldata({
      provider: 'uniswap', data: unwrapTx, tokenIn: USDC, tokenOut: zeroAddress,
      amountIn: 5_000_000n, minAmountOut: 2_985_000_000_000_000n, sender: SENDER, recipient: SENDER, nowSec: 1_800_000_000,
    })).toEqual({
      status: 'verified', selector: '0x3593564c', decodedMinOut: 2_985_000_000_000_000n, decodedRecipient: SENDER,
    })

    // V4_SWAP (0x10) with SWAP_EXACT_IN_SINGLE (0x06) + TAKE_ALL (0x0f)
    const v4SingleParam = encodeAbiParameters(
      parseAbiParameters('((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData)'),
      [{ poolKey: { currency0: USDC, currency1: EURC, fee: 500, tickSpacing: 10, hooks: zeroAddress }, zeroForOne: true, amountIn: 5_000_000n, amountOutMinimum: 4_630_000n, hookData: '0x' }],
    )
    const v4TakeAll = encodeAbiParameters(parseAbiParameters('address, uint256'), [EURC, 4_630_000n])
    const v4Input = encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), ['0x060f', [v4SingleParam, v4TakeAll]])
    const v4Tx = encodeFunctionData({
      abi: uniAbi, functionName: 'execute', args: ['0x10', [v4Input], future],
    })
    expect(verifySwapCalldata({
      provider: 'uniswap', data: v4Tx, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_626_750n, sender: SENDER, recipient: SENDER, nowSec: 1_800_000_000,
    })).toEqual({
      status: 'verified', selector: '0x3593564c', decodedMinOut: 4_630_000n, decodedRecipient: SENDER,
    })

    // Expired deadline -> mismatch
    expect(verifySwapCalldata({
      provider: 'uniswap', data: v3Tx, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_626_750n, sender: SENDER, recipient: SENDER, nowSec: 1_900_000_001,
    }).status).toBe('mismatch')

    // Zero minOut -> mismatch
    const zeroV3 = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, bytes, bool'),
      [MSG_SENDER, 5_000_000n, 0n, '0x1234', true],
    )
    const zeroV3Tx = encodeFunctionData({
      abi: uniAbi, functionName: 'execute', args: ['0x00', [zeroV3], future],
    })
    expect(verifySwapCalldata({
      provider: 'uniswap', data: zeroV3Tx, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_626_750n, sender: SENDER, recipient: SENDER, nowSec: 1_800_000_000,
    }).status).toBe('mismatch')
  })
})

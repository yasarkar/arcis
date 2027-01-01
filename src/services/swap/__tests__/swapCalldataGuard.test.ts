import { describe, expect, it } from 'vitest'
import { encodeAbiParameters, encodeFunctionData, parseAbi, parseAbiParameters, zeroAddress } from 'viem'
import { isMinimumWithinSlippage, verifySwapCalldata } from '../swapCalldataGuard'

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

    // MSW-10: Parallel split route summing requiresDeposit steps to exact amountIn -> verified
    const splitRoute = encodeFunctionData({
      abi: lifiAbi,
      functionName: 'swapTokensGeneric',
      args: [
        `0x${'11'.repeat(32)}`, 'arcis-protocol', '', SENDER, 4_580_000n,
        [
          { ...baseLifiStep(USDC, EURC, 3_000_000n), requiresDeposit: true },
          { ...baseLifiStep(USDC, EURC, 2_000_000n), requiresDeposit: true },
        ],
      ],
    })
    expect(verifySwapCalldata({
      provider: 'lifi', data: splitRoute, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_580_000n, sender: SENDER, recipient: SENDER,
    }).status).toBe('verified')

    // MSW-10: Intermediate step attempting requiresDeposit on a different token -> mismatch
    const sneakDeposit = encodeFunctionData({
      abi: lifiAbi,
      functionName: 'swapTokensGeneric',
      args: [
        `0x${'11'.repeat(32)}`, 'arcis-protocol', '', SENDER, 4_580_000n,
        [
          { ...baseLifiStep(USDC, EURC, 5_000_000n), requiresDeposit: true },
          { ...baseLifiStep(OTHER, EURC, 1_000_000n), requiresDeposit: true },
        ],
      ],
    })
    expect(verifySwapCalldata({
      provider: 'lifi', data: sneakDeposit, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_580_000n, sender: SENDER, recipient: SENDER,
    }).status).toBe('mismatch')

    // MSW-10: Extra requiresDeposit of tokenIn exceeding quoted amountIn -> mismatch
    const doublePull = encodeFunctionData({
      abi: lifiAbi,
      functionName: 'swapTokensGeneric',
      args: [
        `0x${'11'.repeat(32)}`, 'arcis-protocol', '', SENDER, 4_580_000n,
        [
          { ...baseLifiStep(USDC, EURC, 5_000_000n), requiresDeposit: true },
          { ...baseLifiStep(USDC, EURC, 5_000_000n), requiresDeposit: true },
        ],
      ],
    })
    expect(verifySwapCalldata({
      provider: 'lifi', data: doublePull, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_580_000n, sender: SENDER, recipient: SENDER,
    }).status).toBe('mismatch')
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
    const WETH = '0x4200000000000000000000000000000000000006' as const
    const v3Path = (a: `0x${string}`, b: `0x${string}`) => `${a}0001f4${b.slice(2)}` as `0x${string}`

    const v3Input = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, bytes, bool'),
      [MSG_SENDER, 5_000_000n, 4_626_750n, v3Path(USDC, EURC), true],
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
      [ADDRESS_THIS, 5_000_000n, 0n, v3Path(USDC, WETH), true],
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
      [MSG_SENDER, 5_000_000n, 0n, v3Path(USDC, EURC), true],
    )
    const zeroV3Tx = encodeFunctionData({
      abi: uniAbi, functionName: 'execute', args: ['0x00', [zeroV3], future],
    })
    expect(verifySwapCalldata({
      provider: 'uniswap', data: zeroV3Tx, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_626_750n, sender: SENDER, recipient: SENDER, nowSec: 1_800_000_000,
    }).status).toBe('mismatch')
  })

  it('counts router output as delivered only by a sweep after the swap', () => {
    const v3ToRouter = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, bytes, bool'),
      [ADDRESS_THIS, 5_000_000n, 1n, `${USDC}0001f4${EURC.slice(2)}` as `0x${string}`, true],
    )
    const sweep = encodeAbiParameters(parseAbiParameters('address, address, uint256'), [EURC, SENDER, 4_626_750n])
    const check = (commands: `0x${string}`, inputs: `0x${string}`[]) => verifySwapCalldata({
      provider: 'uniswap', tokenIn: USDC, tokenOut: EURC, amountIn: 5_000_000n, minAmountOut: 4_626_750n,
      sender: SENDER, recipient: SENDER, nowSec: 1_800_000_000,
      data: encodeFunctionData({ abi: uniAbi, functionName: 'execute', args: [commands, inputs, 1_900_000_000n] }),
    }).status
    expect(check('0x0004', [v3ToRouter, sweep])).toBe('verified')
    expect(check('0x0400', [sweep, v3ToRouter])).toBe('mismatch')
    // A direct 1-unit swap after a sweep that moved nothing must not borrow the sweep's minimum.
    const direct = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, bytes, bool'),
      [MSG_SENDER, 5_000_000n, 1n, `${USDC}0001f4${EURC.slice(2)}` as `0x${string}`, true],
    )
    expect(check('0x0400', [sweep, direct])).toBe('mismatch')
  })

  it('accepts a provider minimum only within the requested slippage and its rounding', () => {
    expect(isMinimumWithinSlippage(1_000_000n, 995_000n, 0.005)).toBe(true)
    expect(isMinimumWithinSlippage(1_000_000n, 994_600n, 0.005)).toBe(true) // lowest live LI.FI quote
    expect(isMinimumWithinSlippage(1_000_000n, 993_000n, 0.005)).toBe(false)
    expect(isMinimumWithinSlippage(1_000_000n, 0n, 0.05)).toBe(false)
  })

  it('blocks MSW-02 Uniswap Universal Router adversarial bypasses', () => {
    const future = 1_900_000_000n
    const WETH = '0x4200000000000000000000000000000000000006' as const
    const v3Path = (a: `0x${string}`, b: `0x${string}`) => `${a}0001f4${b.slice(2)}` as `0x${string}`
    const baseExpect = {
      provider: 'uniswap' as const, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_626_750n, sender: SENDER, recipient: SENDER, nowSec: 1_800_000_000,
    }
    const validV3 = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, bytes, bool'),
      [MSG_SENDER, 5_000_000n, 4_626_750n, v3Path(USDC, EURC), true],
    )

    // 1. ALLOW_REVERT flag (0x80 | 0x00) -> mismatch
    const allowRevertTx = encodeFunctionData({
      abi: uniAbi, functionName: 'execute', args: ['0x80', [validV3], future],
    })
    expect(verifySwapCalldata({ ...baseExpect, data: allowRevertTx }).status).toBe('mismatch')

    // 2. Unsupported drain command (0x05 TRANSFER / 0x06 PAY_PORTION) -> mismatch
    const transferDrain = encodeAbiParameters(parseAbiParameters('address, address, uint256'), [EURC, OTHER, 4_600_000n])
    const drainTx = encodeFunctionData({
      abi: uniAbi, functionName: 'execute', args: ['0x0005', [validV3, transferDrain], future],
    })
    expect(verifySwapCalldata({ ...baseExpect, data: drainTx }).status).toBe('mismatch')

    // 3. Routing output to ADDRESS_THIS with no delivery to recipient -> mismatch
    const toContractOnly = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, bytes, bool'),
      [ADDRESS_THIS, 5_000_000n, 4_626_750n, v3Path(USDC, EURC), true],
    )
    const strandedTx = encodeFunctionData({
      abi: uniAbi, functionName: 'execute', args: ['0x00', [toContractOnly], future],
    })
    expect(verifySwapCalldata({ ...baseExpect, data: strandedTx }).status).toBe('mismatch')

    // 4. First leg sends to attacker, second SWEEP sends 1 wei to real recipient -> mismatch
    const toAttacker = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, bytes, bool'),
      [OTHER, 5_000_000n, 4_626_750n, v3Path(USDC, EURC), true],
    )
    const sweepDust = encodeAbiParameters(parseAbiParameters('address, address, uint256'), [EURC, SENDER, 1n])
    const spoofedRecipientTx = encodeFunctionData({
      abi: uniAbi, functionName: 'execute', args: ['0x0004', [toAttacker, sweepDust], future],
    })
    expect(verifySwapCalldata({ ...baseExpect, data: spoofedRecipientTx }).status).toBe('mismatch')

    // 5. Wrong output token or inflated input amount in V3 -> mismatch
    const wrongOutToken = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, bytes, bool'),
      [MSG_SENDER, 5_000_000n, 4_626_750n, v3Path(USDC, WETH), true],
    )
    const wrongAmountIn = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, bytes, bool'),
      [MSG_SENDER, 9_000_000n, 4_626_750n, v3Path(USDC, EURC), true],
    )
    expect(verifySwapCalldata({
      ...baseExpect,
      data: encodeFunctionData({ abi: uniAbi, functionName: 'execute', args: ['0x00', [wrongOutToken], future] }),
    }).status).toBe('mismatch')
    expect(verifySwapCalldata({
      ...baseExpect,
      data: encodeFunctionData({ abi: uniAbi, functionName: 'execute', args: ['0x00', [wrongAmountIn], future] }),
    }).status).toBe('mismatch')

    // 6. UNWRAP_WETH on an ERC-20 tokenOut swap -> mismatch
    const unwrapInput = encodeAbiParameters(parseAbiParameters('address, uint256'), [SENDER, 4_626_750n])
    expect(verifySwapCalldata({
      ...baseExpect,
      data: encodeFunctionData({ abi: uniAbi, functionName: 'execute', args: ['0x000c', [toContractOnly, unwrapInput], future] }),
    }).status).toBe('mismatch')

    // 7. Unsupported V4 action (0x10 TAKE_PORTION) -> mismatch
    const v4Single = encodeAbiParameters(
      parseAbiParameters('((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData)'),
      [{ poolKey: { currency0: USDC, currency1: EURC, fee: 500, tickSpacing: 10, hooks: zeroAddress }, zeroForOne: true, amountIn: 5_000_000n, amountOutMinimum: 4_630_000n, hookData: '0x' }],
    )
    const v4TakeAll = encodeAbiParameters(parseAbiParameters('address, uint256'), [EURC, 4_630_000n])
    const v4TakePortion = encodeAbiParameters(parseAbiParameters('address, address, uint256'), [EURC, OTHER, 5000n])
    const v4SkimInput = encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), ['0x06100f', [v4Single, v4TakePortion, v4TakeAll]])
    expect(verifySwapCalldata({
      ...baseExpect,
      data: encodeFunctionData({ abi: uniAbi, functionName: 'execute', args: ['0x10', [v4SkimInput], future] }),
    }).status).toBe('mismatch')

    // 8. PERMIT2_PERMIT (0x0a) with exact amount passes; inflated amount is rejected
    const permitOk = encodeAbiParameters(
      parseAbiParameters('((address token, uint160 amount, uint48 expiration, uint48 nonce) details, address spender, uint256 sigDeadline), bytes'),
      [{ details: { token: USDC, amount: 5_000_000n, expiration: Number(future), nonce: 0 }, spender: OTHER, sigDeadline: future }, '0x1234'],
    )
    const permitInflated = encodeAbiParameters(
      parseAbiParameters('((address token, uint160 amount, uint48 expiration, uint48 nonce) details, address spender, uint256 sigDeadline), bytes'),
      [{ details: { token: USDC, amount: 99_000_000n, expiration: Number(future), nonce: 0 }, spender: OTHER, sigDeadline: future }, '0x1234'],
    )
    expect(verifySwapCalldata({
      ...baseExpect,
      data: encodeFunctionData({ abi: uniAbi, functionName: 'execute', args: ['0x0a00', [permitOk, validV3], future] }),
    }).status).toBe('verified')
    expect(verifySwapCalldata({
      ...baseExpect,
      data: encodeFunctionData({ abi: uniAbi, functionName: 'execute', args: ['0x0a00', [permitInflated, validV3], future] }),
    }).status).toBe('mismatch')

    // 9. Valid V3 + V2 split route summing to amountIn and minAmountOut passes
    const leg1V3 = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, bytes, bool'),
      [MSG_SENDER, 3_000_000n, 2_776_750n, v3Path(USDC, EURC), true],
    )
    const leg2V2 = encodeAbiParameters(
      parseAbiParameters('address, uint256, uint256, address[], bool'),
      [MSG_SENDER, 2_000_000n, 1_850_000n, [USDC, EURC], true],
    )
    expect(verifySwapCalldata({
      ...baseExpect,
      data: encodeFunctionData({ abi: uniAbi, functionName: 'execute', args: ['0x0008', [leg1V3, leg2V2], future] }),
    })).toEqual({
      status: 'verified', selector: '0x3593564c', decodedMinOut: 4_626_750n, decodedRecipient: SENDER,
    })
  })

  it('verifies LI.FI cross-chain BridgeData for AcrossV4, PolymerCCTP, and RelayDepository and rejects tampering (MSW-04)', () => {
    const lifiCrossAbi = parseAbi([
      'struct BridgeData { bytes32 transactionId; string bridge; string integrator; address referrer; address sendingAssetId; address receiver; uint256 minAmount; uint256 destinationChainId; bool hasSourceSwaps; bool hasDestinationCall; }',
      'struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }',
      'struct AcrossV4Data { bytes32 receiverAddress; bytes32 refundAddress; bytes32 sendingAssetId; bytes32 receivingAssetId; uint256 outputAmount; uint128 outputAmountPercent; bytes32 exclusiveRelayer; uint32 quoteTimestamp; uint32 fillDeadline; uint32 exclusivityParameter; bytes message; }',
      'struct RelayDepositoryData { bytes32 orderId; address refundTo; }',
      'struct PolymerCCTPData { uint256 maxFee; uint256 minFinalityThreshold; bytes32 nonEvmReceiver; bytes32 destinationCaller; uint32 finalityThreshold; address refundAddress; bytes hookData; }',
      'function startBridgeTokensViaAcrossV4(BridgeData _bridgeData, AcrossV4Data _acrossData)',
      'function swapAndStartBridgeTokensViaPolymerCCTP(BridgeData _bridgeData, SwapData[] _swapData, PolymerCCTPData _polymerData)',
      'function swapAndStartBridgeTokensViaRelayDepository(BridgeData _bridgeData, SwapData[] _swapData, RelayDepositoryData _relayData)',
    ])
    const padAddr = (addr: `0x${string}`) => `0x${'00'.repeat(12)}${addr.slice(2).toLowerCase()}` as `0x${string}`
    const ARC_USDC = '0x3600000000000000000000000000000000000000' as const

    // 1. Direct AcrossV4 (startBridgeTokensViaAcrossV4)
    const acrossDirect = encodeFunctionData({
      abi: lifiCrossAbi,
      functionName: 'startBridgeTokensViaAcrossV4',
      args: [
        {
          transactionId: `0x${'11'.repeat(32)}`, bridge: 'across', integrator: 'arcis-protocol',
          referrer: zeroAddress, sendingAssetId: ARC_USDC, receiver: SENDER,
          minAmount: 5_000_000n, destinationChainId: 8453n, hasSourceSwaps: false, hasDestinationCall: false,
        },
        {
          receiverAddress: padAddr(SENDER), refundAddress: padAddr(SENDER),
          sendingAssetId: padAddr(ARC_USDC), receivingAssetId: padAddr(USDC),
          outputAmount: 4_984_528n, outputAmountPercent: 999400000000000000n,
          exclusiveRelayer: `0x${'00'.repeat(32)}`, quoteTimestamp: 1797280691, fillDeadline: 1797289838,
          exclusivityParameter: 0, message: '0x',
        },
      ],
    })
    expect(verifySwapCalldata({
      provider: 'lifi', data: acrossDirect, tokenIn: ARC_USDC, tokenOut: USDC,
      amountIn: 5_000_000n, minAmountOut: 4_984_528n, sender: SENDER, recipient: SENDER,
      destinationChainId: 8453, bridge: 'across',
    })).toEqual({
      status: 'verified', selector: '0xa1f1ce43', decodedMinOut: 4_984_528n, decodedRecipient: SENDER,
    })

    // 2. PolymerCCTP with source swap (Base ETH -> Arc USDC)
    const polymerCall = (fields: { maxFee?: bigint; minFinalityThreshold?: bigint; destinationCaller?: `0x${string}`; hookData?: `0x${string}` } = {}) => encodeFunctionData({
      abi: lifiCrossAbi,
      functionName: 'swapAndStartBridgeTokensViaPolymerCCTP',
      args: [
        {
          transactionId: `0x${'22'.repeat(32)}`, bridge: 'polymerStandard', integrator: 'arcis-protocol',
          referrer: zeroAddress, sendingAssetId: USDC, receiver: SENDER,
          minAmount: 4_277_694n, destinationChainId: 5042n, hasSourceSwaps: true, hasDestinationCall: false,
        },
        [
          { ...baseLifiStep(zeroAddress, zeroAddress, 3_000_000_000_000_000n), requiresDeposit: true },
          baseLifiStep(zeroAddress, USDC, 2_992_500_000_000_000n),
        ],
        {
          maxFee: 0n, minFinalityThreshold: 0n, nonEvmReceiver: `0x${'00'.repeat(32)}`,
          destinationCaller: `0x${'00'.repeat(32)}`, finalityThreshold: 2000, refundAddress: SENDER, hookData: '0x',
          ...fields,
        },
      ],
    })
    const polymerData = polymerCall()
    const polymerCheck = (data: `0x${string}`, tokenOut: `0x${string}` = ARC_USDC) => verifySwapCalldata({
      provider: 'lifi', data, tokenIn: zeroAddress, tokenOut, amountIn: 3_000_000_000_000_000n, minAmountOut: 4_277_694n,
      sender: SENDER, recipient: SENDER, destinationChainId: 5042, bridge: 'polymerStandard',
    }).status
    // Both fees come out of the bridged amount; a foreign caller, a hook or another token is refused.
    expect(polymerCheck(polymerCall({ maxFee: 1n }))).toBe('mismatch')
    expect(polymerCheck(polymerCall({ minFinalityThreshold: 1_000_000n }))).toBe('mismatch')
    expect(polymerCheck(polymerCall({ destinationCaller: `0x${'12'.repeat(32)}` }))).toBe('mismatch')
    expect(polymerCheck(polymerCall({ hookData: '0x01' }))).toBe('mismatch')
    expect(polymerCheck(polymerData, EURC)).toBe('mismatch')
    // Live fast quote, Base -> Arbitrum (2027-01-01): signed fee ceiling 13098, quoted fee 12968.
    const liveFast = (minAmountOut: bigint) => verifySwapCalldata({
      provider: 'lifi', tokenIn: zeroAddress, tokenOut: ARC_USDC, amountIn: 3_000_000_000_000_000n, minAmountOut,
      sender: SENDER, recipient: SENDER, destinationChainId: 5042, bridge: 'polymerStandard',
      data: polymerCall({ maxFee: 9_975n, minFinalityThreshold: 13_098n }),
    }).status
    expect(liveFast(4_277_694n - 9_975n - 12_968n)).toBe('verified')
    expect(liveFast(4_277_694n - 9_975n - 12_967n + 1n)).toBe('mismatch')
    expect(verifySwapCalldata({
      provider: 'lifi', data: polymerData, tokenIn: zeroAddress, tokenOut: ARC_USDC,
      amountIn: 3_000_000_000_000_000n, minAmountOut: 4_277_694n, sender: SENDER, recipient: SENDER,
      destinationChainId: 5042, bridge: 'polymerStandard',
    })).toEqual({
      status: 'verified', selector: '0x17917a4e', decodedMinOut: 4_277_694n, decodedRecipient: SENDER,
    })

    // Polymer tampered minAmount below quoted minimum -> mismatch
    expect(verifySwapCalldata({
      provider: 'lifi', data: polymerData, tokenIn: zeroAddress, tokenOut: ARC_USDC,
      amountIn: 3_000_000_000_000_000n, minAmountOut: 4_277_695n, sender: SENDER, recipient: SENDER,
      destinationChainId: 5042, bridge: 'polymerStandard',
    }).status).toBe('mismatch')

    // 3. RelayDepository (Base USDC -> Arc EURC)
    const relayData = encodeFunctionData({
      abi: lifiCrossAbi,
      functionName: 'swapAndStartBridgeTokensViaRelayDepository',
      args: [
        {
          transactionId: `0x${'33'.repeat(32)}`, bridge: 'relaydepository', integrator: 'arcis-protocol',
          referrer: zeroAddress, sendingAssetId: USDC, receiver: SENDER,
          minAmount: 4_987_500n, destinationChainId: 5042n, hasSourceSwaps: true, hasDestinationCall: false,
        },
        [{ ...baseLifiStep(USDC, USDC, 5_000_000n), requiresDeposit: true }],
        { orderId: `0x${'ab'.repeat(32)}`, refundTo: SENDER },
      ],
    })
    expect(verifySwapCalldata({
      provider: 'lifi', data: relayData, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_578_294n, sender: SENDER, recipient: SENDER,
      destinationChainId: 5042, bridge: 'relaydepository',
    })).toEqual({
      status: 'verified', selector: '0xa3443faa', decodedMinOut: 4_987_500n, decodedRecipient: SENDER,
    })

    // Relay wrong refundTo -> mismatch
    const badRelay = encodeFunctionData({
      abi: lifiCrossAbi,
      functionName: 'swapAndStartBridgeTokensViaRelayDepository',
      args: [
        {
          transactionId: `0x${'33'.repeat(32)}`, bridge: 'relaydepository', integrator: 'arcis-protocol',
          referrer: zeroAddress, sendingAssetId: USDC, receiver: SENDER,
          minAmount: 4_987_500n, destinationChainId: 5042n, hasSourceSwaps: true, hasDestinationCall: false,
        },
        [{ ...baseLifiStep(USDC, USDC, 5_000_000n), requiresDeposit: true }],
        { orderId: `0x${'ab'.repeat(32)}`, refundTo: OTHER },
      ],
    })
    expect(verifySwapCalldata({
      provider: 'lifi', data: badRelay, tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_578_294n, sender: SENDER, recipient: SENDER,
      destinationChainId: 5042, bridge: 'relaydepository',
    }).status).toBe('mismatch')

    // Unknown cross-chain selector -> unrecognized_selector
    expect(verifySwapCalldata({
      provider: 'lifi', data: '0xdeadbeef00000000', tokenIn: USDC, tokenOut: EURC,
      amountIn: 5_000_000n, minAmountOut: 4_578_294n, sender: SENDER, recipient: SENDER,
      destinationChainId: 5042, bridge: 'relaydepository',
    })).toEqual({ status: 'unrecognized_selector', selector: '0xdeadbeef' })
  })
})

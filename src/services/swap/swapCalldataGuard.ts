import {
  decodeAbiParameters,
  decodeFunctionData,
  parseAbi,
  parseAbiParameters,
  type Address,
  type Hex,
} from 'viem'

export type GuardedSwapProvider = 'lifi' | 'de1' | 'uniswap'

export interface SwapCalldataExpectation {
  provider: GuardedSwapProvider
  data: Hex
  tokenIn: Address
  tokenOut: Address
  amountIn: bigint
  minAmountOut: bigint
  sender: Address
  recipient: Address
  nowSec?: number
}

export type SwapCalldataVerification =
  | { status: 'verified'; selector: Hex; decodedMinOut: bigint; decodedRecipient: Address }
  | { status: 'mismatch'; selector: Hex; reason: string }
  | { status: 'unrecognized_selector'; selector: Hex }

const LIFI_SWAP_ABI = parseAbi([
  'struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }',
  'function swapTokensSingleV3NativeToERC20(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData _swapData)',
  'function swapTokensSingleV3ERC20ToNative(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData _swapData)',
  'function swapTokensSingleV3ERC20ToERC20(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData _swapData)',
  'function swapTokensMultipleV3NativeToERC20(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData[] _swapData)',
  'function swapTokensMultipleV3ERC20ToNative(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData[] _swapData)',
  'function swapTokensMultipleV3ERC20ToERC20(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData[] _swapData)',
  'function swapTokensGeneric(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData[] _swapData)',
])

const DE1_SWAP_ABI = parseAbi([
  'struct SwapDescription { address srcToken; address dstToken; address srcReceiver; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 guaranteedAmount; uint256 flags; address referrer; bytes permit; }',
  'struct CallDescription { uint256 target; uint256 gasLimit; uint256 value; bytes data; }',
  'function swap(address caller, SwapDescription desc, CallDescription[] calls)',
])

const UNISWAP_ROUTER_ABI = parseAbi([
  'function execute(bytes commands, bytes[] inputs, uint256 deadline)',
])

const UNI_V3_EXACT_IN = parseAbiParameters('address recipient, uint256 amountIn, uint256 amountOutMin, bytes path, bool payerIsUser')
const UNI_V2_EXACT_IN = parseAbiParameters('address recipient, uint256 amountIn, uint256 amountOutMin, address[] path, bool payerIsUser')
const UNI_SWEEP = parseAbiParameters('address token, address recipient, uint256 amountMin')
const UNI_UNWRAP = parseAbiParameters('address recipient, uint256 amountMin')
const UNI_V4_SWAP = parseAbiParameters('bytes actions, bytes[] params')
const UNI_V4_SINGLE = parseAbiParameters('((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData)')
const UNI_V4_MULTI = parseAbiParameters('(address currencyIn, (address intermediateCurrency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)[] path, uint128 amountIn, uint128 amountOutMinimum)')
const UNI_V4_TAKE = parseAbiParameters('address currency, address recipient, uint256 amount')
const UNI_V4_TAKE_ALL = parseAbiParameters('address currency, uint256 minAmount')

const MSG_SENDER = '0x0000000000000000000000000000000000000001'
const ADDRESS_THIS = '0x0000000000000000000000000000000000000002'

const sameAddr = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function hexToBytes(hex: Hex): number[] {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex
  const bytes: number[] = []
  for (let i = 0; i + 1 < clean.length; i += 2) {
    bytes.push(Number.parseInt(clean.slice(i, i + 2), 16))
  }
  return bytes
}

function resolveUniRecipient(raw: Address, sender: Address): Address | null {
  if (sameAddr(raw, ADDRESS_THIS)) return null
  return sameAddr(raw, MSG_SENDER) ? sender : raw
}

const LIFI_KNOWN_SELECTORS = new Set<string>([
  '0xaf7060fd', // swapTokensSingleV3NativeToERC20
  '0x733214a3', // swapTokensSingleV3ERC20ToNative
  '0x4666fc80', // swapTokensSingleV3ERC20ToERC20
  '0x736eac0b', // swapTokensMultipleV3NativeToERC20
  '0x2c57e884', // swapTokensMultipleV3ERC20ToNative
  '0x5fd9ae2e', // swapTokensMultipleV3ERC20ToERC20
  '0x4630a0d8', // swapTokensGeneric
])
const DE1_KNOWN_SELECTORS = new Set<string>(['0x90411a32'])
const UNISWAP_KNOWN_SELECTORS = new Set<string>(['0x3593564c'])

function verifyLifiCalldata(selector: Hex, expected: SwapCalldataExpectation): SwapCalldataVerification {
  if (!LIFI_KNOWN_SELECTORS.has(selector)) return { status: 'unrecognized_selector', selector }
  let decoded: ReturnType<typeof decodeFunctionData<typeof LIFI_SWAP_ABI>>
  try {
    decoded = decodeFunctionData({ abi: LIFI_SWAP_ABI, data: expected.data })
  } catch {
    return { status: 'mismatch', selector, reason: 'LI.FI calldata could not be decoded.' }
  }
  const receiver = decoded.args[3] as Address
  const minOut = decoded.args[4] as bigint
  const rawSteps = decoded.args[5]
  const steps = Array.isArray(rawSteps) ? rawSteps : [rawSteps]
  if (steps.length === 0) {
    return { status: 'mismatch', selector, reason: 'LI.FI calldata contains no swap steps.' }
  }
  if (!sameAddr(receiver, expected.recipient)) {
    return { status: 'mismatch', selector, reason: 'LI.FI calldata recipient does not match the swap recipient.' }
  }
  if (minOut < expected.minAmountOut) {
    return { status: 'mismatch', selector, reason: 'LI.FI calldata minimum output is below the quoted minimum.' }
  }
  const first = steps[0]
  const last = steps[steps.length - 1]
  if (!sameAddr(first.sendingAssetId, expected.tokenIn) || first.fromAmount !== expected.amountIn) {
    return { status: 'mismatch', selector, reason: 'LI.FI calldata input token or amount does not match the quote.' }
  }
  if (!sameAddr(last.receivingAssetId, expected.tokenOut)) {
    return { status: 'mismatch', selector, reason: 'LI.FI calldata output token does not match the quote.' }
  }
  return { status: 'verified', selector, decodedMinOut: minOut, decodedRecipient: receiver }
}

function verifyDe1Calldata(selector: Hex, expected: SwapCalldataExpectation): SwapCalldataVerification {
  if (!DE1_KNOWN_SELECTORS.has(selector)) return { status: 'unrecognized_selector', selector }
  let decoded: ReturnType<typeof decodeFunctionData<typeof DE1_SWAP_ABI>>
  try {
    decoded = decodeFunctionData({ abi: DE1_SWAP_ABI, data: expected.data })
  } catch {
    return { status: 'mismatch', selector, reason: 'De¹ calldata could not be decoded.' }
  }
  const desc = decoded.args[1]
  if (!sameAddr(desc.srcToken, expected.tokenIn) || !sameAddr(desc.dstToken, expected.tokenOut)) {
    return { status: 'mismatch', selector, reason: 'De¹ calldata tokens do not match the swap request.' }
  }
  if (!sameAddr(desc.dstReceiver, expected.recipient)) {
    return { status: 'mismatch', selector, reason: 'De¹ calldata recipient does not match the swap recipient.' }
  }
  if (desc.amount !== expected.amountIn) {
    return { status: 'mismatch', selector, reason: 'De¹ calldata input amount does not match the quote.' }
  }
  if (desc.minReturnAmount < expected.minAmountOut) {
    return { status: 'mismatch', selector, reason: 'De¹ calldata minimum output is below the quoted minimum.' }
  }
  return { status: 'verified', selector, decodedMinOut: desc.minReturnAmount, decodedRecipient: desc.dstReceiver }
}

function verifyUniswapCalldata(selector: Hex, expected: SwapCalldataExpectation): SwapCalldataVerification {
  if (!UNISWAP_KNOWN_SELECTORS.has(selector)) return { status: 'unrecognized_selector', selector }
  let decoded: ReturnType<typeof decodeFunctionData<typeof UNISWAP_ROUTER_ABI>>
  try {
    decoded = decodeFunctionData({ abi: UNISWAP_ROUTER_ABI, data: expected.data })
  } catch {
    return { status: 'mismatch', selector, reason: 'Uniswap calldata could not be decoded.' }
  }
  const [commandsHex, inputs, deadline] = decoded.args
  const nowSec = expected.nowSec ?? Math.floor(Date.now() / 1000)
  if (deadline <= BigInt(nowSec)) {
    return { status: 'mismatch', selector, reason: 'Uniswap calldata deadline has already expired.' }
  }
  const commands = hexToBytes(commandsHex)
  if (commands.length === 0 || commands.length !== inputs.length) {
    return { status: 'mismatch', selector, reason: 'Uniswap calldata commands and inputs length mismatch.' }
  }

  let swapMinOutSum = 0n
  let sawSwapMinOut = false
  let deliveryMinOut: bigint | undefined
  let finalRecipient: Address | undefined

  try {
    for (let i = 0; i < commands.length; i += 1) {
      const cmd = commands[i] & 0x3f
      const input = inputs[i]
      if (cmd === 0x00) {
        const [rawRecipient, , amountOutMin] = decodeAbiParameters(UNI_V3_EXACT_IN, input)
        sawSwapMinOut = true
        swapMinOutSum += amountOutMin
        const resolved = resolveUniRecipient(rawRecipient, expected.sender)
        if (resolved) finalRecipient = resolved
      } else if (cmd === 0x08) {
        const [rawRecipient, , amountOutMin] = decodeAbiParameters(UNI_V2_EXACT_IN, input)
        sawSwapMinOut = true
        swapMinOutSum += amountOutMin
        const resolved = resolveUniRecipient(rawRecipient, expected.sender)
        if (resolved) finalRecipient = resolved
      } else if (cmd === 0x04) {
        const [token, rawRecipient, amountMin] = decodeAbiParameters(UNI_SWEEP, input)
        if (sameAddr(token, expected.tokenOut)) {
          deliveryMinOut = amountMin
          const resolved = resolveUniRecipient(rawRecipient, expected.sender)
          if (resolved) finalRecipient = resolved
        }
      } else if (cmd === 0x0c) {
        const [rawRecipient, amountMin] = decodeAbiParameters(UNI_UNWRAP, input)
        deliveryMinOut = amountMin
        const resolved = resolveUniRecipient(rawRecipient, expected.sender)
        if (resolved) finalRecipient = resolved
      } else if (cmd === 0x10) {
        const [actionsHex, params] = decodeAbiParameters(UNI_V4_SWAP, input)
        const actions = hexToBytes(actionsHex)
        if (actions.length !== params.length) {
          return { status: 'mismatch', selector, reason: 'Uniswap V4 action parameters are malformed.' }
        }
        for (let j = 0; j < actions.length; j += 1) {
          const action = actions[j]
          if (action === 0x06) {
            const [single] = decodeAbiParameters(UNI_V4_SINGLE, params[j])
            sawSwapMinOut = true
            swapMinOutSum += single.amountOutMinimum
          } else if (action === 0x07) {
            const [multi] = decodeAbiParameters(UNI_V4_MULTI, params[j])
            sawSwapMinOut = true
            swapMinOutSum += multi.amountOutMinimum
          } else if (action === 0x0e) {
            const [currency, rawRecipient] = decodeAbiParameters(UNI_V4_TAKE, params[j])
            if (sameAddr(currency, expected.tokenOut)) {
              const resolved = resolveUniRecipient(rawRecipient, expected.sender)
              if (resolved) finalRecipient = resolved
            }
          } else if (action === 0x0f) {
            const [currency, minAmount] = decodeAbiParameters(UNI_V4_TAKE_ALL, params[j])
            if (sameAddr(currency, expected.tokenOut)) {
              deliveryMinOut = minAmount
              finalRecipient = expected.sender
            }
          }
        }
      }
    }
  } catch {
    return { status: 'mismatch', selector, reason: 'Uniswap calldata command parameters could not be decoded.' }
  }

  if (!sawSwapMinOut && deliveryMinOut === undefined) {
    return { status: 'unrecognized_selector', selector }
  }
  const effectiveMinOut = deliveryMinOut !== undefined && deliveryMinOut > swapMinOutSum
    ? deliveryMinOut
    : sawSwapMinOut
      ? swapMinOutSum
      : deliveryMinOut!
  if (effectiveMinOut < expected.minAmountOut) {
    return { status: 'mismatch', selector, reason: 'Uniswap calldata minimum output is below the quoted minimum.' }
  }
  if (finalRecipient && !sameAddr(finalRecipient, expected.recipient)) {
    return { status: 'mismatch', selector, reason: 'Uniswap calldata recipient does not match the swap recipient.' }
  }
  return {
    status: 'verified',
    selector,
    decodedMinOut: effectiveMinOut,
    decodedRecipient: finalRecipient ?? expected.recipient,
  }
}

/**
 * Decodes known router entrypoints (LI.FI GenericSwapFacet/V3, De¹ OpenOcean v2, Uniswap Universal Router)
 * and checks that calldata-enforced minOut and recipient match the quoted swap terms.
 */
export function verifySwapCalldata(expected: SwapCalldataExpectation): SwapCalldataVerification {
  if (!/^0x[0-9a-f]{8}(?:[0-9a-f]{2})*$/i.test(expected.data)) {
    return { status: 'mismatch', selector: '0x', reason: 'Malformed swap calldata.' }
  }
  const selector = expected.data.slice(0, 10).toLowerCase() as Hex
  if (expected.provider === 'lifi') return verifyLifiCalldata(selector, expected)
  if (expected.provider === 'de1') return verifyDe1Calldata(selector, expected)
  return verifyUniswapCalldata(selector, expected)
}

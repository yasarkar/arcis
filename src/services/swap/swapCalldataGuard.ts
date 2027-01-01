import {
  decodeAbiParameters,
  decodeFunctionData,
  parseAbi,
  parseAbiParameters,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem'

import { MAINNET_NETWORKS } from '../../config/networks/mainnetNetworks.js'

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
  destinationChainId?: number
  bridge?: string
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

const LIFI_CROSS_CHAIN_ABI = parseAbi([
  'struct BridgeData { bytes32 transactionId; string bridge; string integrator; address referrer; address sendingAssetId; address receiver; uint256 minAmount; uint256 destinationChainId; bool hasSourceSwaps; bool hasDestinationCall; }',
  'struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }',
  'struct AcrossV4Data { bytes32 receiverAddress; bytes32 refundAddress; bytes32 sendingAssetId; bytes32 receivingAssetId; uint256 outputAmount; uint128 outputAmountPercent; bytes32 exclusiveRelayer; uint32 quoteTimestamp; uint32 fillDeadline; uint32 exclusivityParameter; bytes message; }',
  'struct RelayDepositoryData { bytes32 orderId; address refundTo; }',
  'struct PolymerCCTPData { uint256 polymerFee; uint256 maxCctpFee; bytes32 nonEvmReceiver; bytes32 destinationCaller; uint32 finalityThreshold; address refundAddress; bytes hookData; }',
  'function startBridgeTokensViaAcrossV4(BridgeData _bridgeData, AcrossV4Data _acrossData)',
  'function swapAndStartBridgeTokensViaAcrossV4(BridgeData _bridgeData, SwapData[] _swapData, AcrossV4Data _acrossData)',
  'function startBridgeTokensViaRelayDepository(BridgeData _bridgeData, RelayDepositoryData _relayData)',
  'function swapAndStartBridgeTokensViaRelayDepository(BridgeData _bridgeData, SwapData[] _swapData, RelayDepositoryData _relayData)',
  'function startBridgeTokensViaPolymerCCTP(BridgeData _bridgeData, PolymerCCTPData _polymerData)',
  'function swapAndStartBridgeTokensViaPolymerCCTP(BridgeData _bridgeData, SwapData[] _swapData, PolymerCCTPData _polymerData)',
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
const UNI_PERMIT2_PERMIT = parseAbiParameters('((address token, uint160 amount, uint48 expiration, uint48 nonce) details, address spender, uint256 sigDeadline) permitSingle, bytes signature')
const UNI_WRAP_ETH = parseAbiParameters('address recipient, uint256 amountMin')
const UNI_UNWRAP = parseAbiParameters('address recipient, uint256 amountMin')
const UNI_V4_SWAP = parseAbiParameters('bytes actions, bytes[] params')
const UNI_V4_SINGLE = parseAbiParameters('((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData)')
const UNI_V4_MULTI = parseAbiParameters('(address currencyIn, (address intermediateCurrency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)[] path, uint128 amountIn, uint128 amountOutMinimum)')
const UNI_V4_SETTLE = parseAbiParameters('address currency, uint256 amount, bool payerIsUser')
const UNI_V4_SETTLE_ALL = parseAbiParameters('address currency, uint256 maxAmount')
const UNI_V4_TAKE = parseAbiParameters('address currency, address recipient, uint256 amount')
const UNI_V4_TAKE_ALL = parseAbiParameters('address currency, uint256 minAmount')

const MSG_SENDER = '0x0000000000000000000000000000000000000001'
const ADDRESS_THIS = '0x0000000000000000000000000000000000000002'
const UNI_CONTRACT_BALANCE = 1n << 255n

const sameAddr = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

const ZERO_BYTES32 = `0x${'00'.repeat(32)}`

/**
 * LI.FI rounds and charges inside the route, so its minimum can sit slightly under the exact
 * tolerance: 0.9946 of the output at 0.5% was the lowest of 18 live quotes (2027-01-01).
 */
const PROVIDER_MINIMUM_TOLERANCE_BPS = 10n

/** True when the provider's minimum honors the requested slippage (a fraction: 0.005 = 0.5%). */
export function isMinimumWithinSlippage(expectedOut: bigint, minimumOut: bigint, slippage: number): boolean {
  const slippageBps = BigInt(Math.ceil(Number((slippage * 10_000).toFixed(6))))
  return minimumOut > 0n &&
    (minimumOut + 1n) * 10_000n >= expectedOut * (10_000n - slippageBps - PROVIDER_MINIMUM_TOLERANCE_BPS)
}

function isRegistryUsdc(token: Address, chainId?: number): boolean {
  return Object.values(MAINNET_NETWORKS).some((network) =>
    (chainId === undefined || network.chainId === chainId) &&
    sameAddr(network.tokens.USDC ?? '', token))
}

function sameBytes32Addr(word: Hex, addr: Address): boolean {
  return word.toLowerCase() === `0x${'00'.repeat(12)}${addr.slice(2).toLowerCase()}`
}

function parseUniV3Path(pathHex: Hex): { tokenIn: Address; tokenOut: Address } | null {
  const clean = pathHex.startsWith('0x') ? pathHex.slice(2) : pathHex
  if (clean.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(clean)) return null
  const byteLen = clean.length / 2
  if (byteLen < 43 || (byteLen - 20) % 23 !== 0) return null
  return {
    tokenIn: (`0x${clean.slice(0, 40)}`) as Address,
    tokenOut: (`0x${clean.slice(-40)}`) as Address,
  }
}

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
const LIFI_CROSS_CHAIN_SELECTORS = new Set<string>([
  '0xa1f1ce43', // startBridgeTokensViaAcrossV4
  '0x1794958f', // swapAndStartBridgeTokensViaAcrossV4
  '0x092e8fa4', // startBridgeTokensViaRelayDepository
  '0xa3443faa', // swapAndStartBridgeTokensViaRelayDepository
  '0xf434d6ca', // startBridgeTokensViaPolymerCCTP
  '0x17917a4e', // swapAndStartBridgeTokensViaPolymerCCTP
])
const DE1_KNOWN_SELECTORS = new Set<string>(['0x90411a32'])
const UNISWAP_KNOWN_SELECTORS = new Set<string>(['0x3593564c'])

function verifyLifiCrossChainCalldata(selector: Hex, expected: SwapCalldataExpectation): SwapCalldataVerification {
  if (!LIFI_CROSS_CHAIN_SELECTORS.has(selector)) return { status: 'unrecognized_selector', selector }
  let decoded: ReturnType<typeof decodeFunctionData<typeof LIFI_CROSS_CHAIN_ABI>>
  try {
    decoded = decodeFunctionData({ abi: LIFI_CROSS_CHAIN_ABI, data: expected.data })
  } catch {
    return { status: 'mismatch', selector, reason: 'LI.FI cross-chain calldata could not be decoded.' }
  }
  const fail = (reason: string): SwapCalldataVerification => ({ status: 'mismatch', selector, reason })
  const bridgeData = decoded.args[0]
  if (!sameAddr(bridgeData.receiver, expected.recipient)) {
    return fail('LI.FI bridge calldata recipient does not match the swap recipient.')
  }
  if (bridgeData.destinationChainId !== BigInt(expected.destinationChainId!)) {
    return fail('LI.FI bridge calldata destination chain does not match the swap request.')
  }
  if (bridgeData.hasDestinationCall) {
    return fail('LI.FI bridge calldata must not include an arbitrary destination call.')
  }
  if (bridgeData.minAmount <= 0n) {
    return fail('LI.FI bridge calldata minimum amount must be positive.')
  }
  if (expected.bridge && bridgeData.bridge.toLowerCase() !== expected.bridge.toLowerCase()) {
    return fail('LI.FI bridge calldata provider does not match the quoted bridge.')
  }

  const withSourceSwaps = decoded.functionName.startsWith('swapAndStart')
  if (bridgeData.hasSourceSwaps !== withSourceSwaps) {
    return fail('LI.FI bridge calldata source-swap flag does not match the called function.')
  }
  if (withSourceSwaps) {
    const steps = decoded.args[1] as readonly {
      sendingAssetId: Address; receivingAssetId: Address; fromAmount: bigint; requiresDeposit: boolean
    }[]
    if (steps.length === 0) return fail('LI.FI bridge calldata contains no source swap steps.')
    if (!sameAddr(steps[0].sendingAssetId, expected.tokenIn)) {
      return fail('LI.FI bridge calldata input token or amount does not match the quote.')
    }
    let depositSteps = 0
    let depositTotal = 0n
    for (const step of steps) {
      if (!step.requiresDeposit) continue
      if (!sameAddr(step.sendingAssetId, expected.tokenIn)) {
        return fail('LI.FI bridge calldata attempts to deposit an unexpected token.')
      }
      depositSteps += 1
      depositTotal += step.fromAmount
    }
    if ((depositSteps > 0 ? depositTotal : steps[0].fromAmount) !== expected.amountIn) {
      return fail('LI.FI bridge calldata input token or amount does not match the quote.')
    }
    if (!sameAddr(steps[steps.length - 1].receivingAssetId, bridgeData.sendingAssetId)) {
      return fail('LI.FI bridge calldata source swap output does not match the bridged asset.')
    }
  } else if (!sameAddr(bridgeData.sendingAssetId, expected.tokenIn) || bridgeData.minAmount !== expected.amountIn) {
    return fail('LI.FI bridge calldata input token or amount does not match the quote.')
  }

  const bridgePayload = withSourceSwaps ? decoded.args[2] : decoded.args[1]
  if (decoded.functionName === 'startBridgeTokensViaAcrossV4' || decoded.functionName === 'swapAndStartBridgeTokensViaAcrossV4') {
    const across = bridgePayload as {
      receiverAddress: Hex; refundAddress: Hex; sendingAssetId: Hex; receivingAssetId: Hex; outputAmount: bigint
    }
    if (!sameBytes32Addr(across.receiverAddress, expected.recipient)) {
      return fail('Across V4 calldata recipient does not match the swap recipient.')
    }
    if (!sameBytes32Addr(across.refundAddress, expected.sender)) {
      return fail('Across V4 calldata refund address does not match the sender.')
    }
    if (!sameBytes32Addr(across.sendingAssetId, bridgeData.sendingAssetId)) {
      return fail('Across V4 calldata input asset does not match BridgeData.')
    }
    if (!sameAddr(expected.tokenOut, zeroAddress) && !sameBytes32Addr(across.receivingAssetId, expected.tokenOut)) {
      return fail('Across V4 calldata output token does not match the quote.')
    }
    if (across.outputAmount < expected.minAmountOut) {
      return fail('Across V4 calldata minimum output is below the quoted minimum.')
    }
    return { status: 'verified', selector, decodedMinOut: across.outputAmount, decodedRecipient: bridgeData.receiver }
  }
  if (decoded.functionName === 'startBridgeTokensViaPolymerCCTP' || decoded.functionName === 'swapAndStartBridgeTokensViaPolymerCCTP') {
    const polymer = bridgePayload as {
      polymerFee: bigint; maxCctpFee: bigint; nonEvmReceiver: Hex; destinationCaller: Hex; refundAddress: Address; hookData: Hex
    }
    if (!sameAddr(polymer.refundAddress, expected.sender) && !sameAddr(polymer.refundAddress, expected.recipient)) {
      return fail('Polymer CCTP calldata refund address does not match the sender.')
    }
    if (polymer.nonEvmReceiver.toLowerCase() !== ZERO_BYTES32 || polymer.destinationCaller.toLowerCase() !== ZERO_BYTES32) {
      return fail('Polymer CCTP calldata restricts or redirects the delivery.')
    }
    if (polymer.hookData !== '0x') {
      return fail('Polymer CCTP calldata must not include a destination hook.')
    }
    if (!isRegistryUsdc(bridgeData.sendingAssetId) || !isRegistryUsdc(expected.tokenOut, expected.destinationChainId)) {
      return fail('Polymer CCTP calldata must deliver USDC.')
    }
    // Both fees are taken from the bridged amount, so only the rest is guaranteed to arrive.
    const netAmount = bridgeData.minAmount - polymer.polymerFee - polymer.maxCctpFee
    // LI.FI signs Circle's fee as a ceiling 1% above the fee it quotes (three live quotes, 2027-01-01).
    if ((expected.minAmountOut - netAmount) * 100n > polymer.maxCctpFee) {
      return fail('Polymer CCTP calldata minimum output is below the quoted minimum.')
    }
    return { status: 'verified', selector, decodedMinOut: netAmount, decodedRecipient: bridgeData.receiver }
  }
  const relay = bridgePayload as { orderId: Hex; refundTo: Address }
  if (relay.orderId.toLowerCase() === ZERO_BYTES32) {
    return fail('Relay Depository calldata orderId must not be zero.')
  }
  if (!sameAddr(relay.refundTo, expected.sender)) {
    return fail('Relay Depository calldata refund address does not match the sender.')
  }
  return { status: 'verified', selector, decodedMinOut: bridgeData.minAmount, decodedRecipient: bridgeData.receiver }
}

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
  if (!sameAddr(first.sendingAssetId, expected.tokenIn)) {
    return { status: 'mismatch', selector, reason: 'LI.FI calldata input token or amount does not match the quote.' }
  }
  let depositSteps = 0
  let depositTotal = 0n
  for (const step of steps) {
    if (!step.requiresDeposit) continue
    if (!sameAddr(step.sendingAssetId, expected.tokenIn)) {
      return { status: 'mismatch', selector, reason: 'LI.FI calldata attempts to deposit an unexpected token.' }
    }
    depositSteps += 1
    depositTotal += step.fromAmount
  }
  if ((depositSteps > 0 ? depositTotal : first.fromAmount) !== expected.amountIn) {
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

  const nativeIn = sameAddr(expected.tokenIn, zeroAddress)
  const nativeOut = sameAddr(expected.tokenOut, zeroAddress)

  let sawSwap = false
  let sawWrapEth = false
  let usedContractBalance = false
  let swapAmountInSum = 0n
  let directMinOutSum = 0n
  // Output that waits in the router: only a later SWEEP (or UNWRAP_WETH for wrapped native) delivers it.
  let pendingRouterOutput = false
  let pendingWrappedOutput = false
  let routedToContractSwapMinOut = 0n
  let contractDeliveryMinOut = 0n
  let v4Contribution = 0n
  let sawRecipientDelivery = false

  const fail = (reason: string): SwapCalldataVerification => ({ status: 'mismatch', selector, reason })

  const validateV2V3Leg = (
    rawRecipient: Address,
    amountIn: bigint,
    amountOutMin: bigint,
    legIn: Address,
    legOut: Address,
    payerIsUser: boolean,
  ): SwapCalldataVerification | null => {
    if (nativeIn) {
      if (!sawWrapEth || sameAddr(legIn, zeroAddress)) {
        return fail('Uniswap calldata input token does not match the native swap.')
      }
    } else if (!sameAddr(legIn, expected.tokenIn)) {
      return fail('Uniswap calldata input token does not match the quote.')
    }
    if (nativeOut) {
      if (!sameAddr(rawRecipient, ADDRESS_THIS) || sameAddr(legOut, zeroAddress)) {
        return fail('Uniswap calldata native output must unwrap to the recipient.')
      }
    } else if (!sameAddr(legOut, expected.tokenOut)) {
      return fail('Uniswap calldata output token does not match the quote.')
    }
    if (amountIn === UNI_CONTRACT_BALANCE) {
      if (payerIsUser || !sawWrapEth) {
        return fail('Uniswap calldata uses CONTRACT_BALANCE without a preceding wrap.')
      }
      usedContractBalance = true
    } else {
      if (amountIn <= 0n) return fail('Uniswap calldata input amount must be positive.')
      swapAmountInSum += amountIn
    }
    sawSwap = true
    const resolved = resolveUniRecipient(rawRecipient, expected.sender)
    if (resolved === null) {
      if (nativeOut) pendingWrappedOutput = true
      else pendingRouterOutput = true
      routedToContractSwapMinOut += amountOutMin
    } else {
      if (!sameAddr(resolved, expected.recipient)) {
        return fail('Uniswap calldata recipient does not match the swap recipient.')
      }
      directMinOutSum += amountOutMin
      sawRecipientDelivery = true
    }
    return null
  }

  try {
    for (let i = 0; i < commands.length; i += 1) {
      const rawCmd = commands[i]
      if ((rawCmd & 0xc0) !== 0) {
        return fail('Uniswap calldata must not set revert or reserved command flags.')
      }
      const cmd = rawCmd
      const input = inputs[i]

      if (cmd === 0x00) {
        const [rawRecipient, amountIn, amountOutMin, pathHex, payerIsUser] = decodeAbiParameters(UNI_V3_EXACT_IN, input)
        const parsedPath = parseUniV3Path(pathHex)
        if (!parsedPath) return fail('Uniswap V3 swap path is malformed.')
        const err = validateV2V3Leg(rawRecipient, amountIn, amountOutMin, parsedPath.tokenIn, parsedPath.tokenOut, payerIsUser)
        if (err) return err
      } else if (cmd === 0x08) {
        const [rawRecipient, amountIn, amountOutMin, path, payerIsUser] = decodeAbiParameters(UNI_V2_EXACT_IN, input)
        if (path.length < 2) return fail('Uniswap V2 swap path is malformed.')
        const err = validateV2V3Leg(rawRecipient, amountIn, amountOutMin, path[0], path[path.length - 1], payerIsUser)
        if (err) return err
      } else if (cmd === 0x04) {
        const [token, rawRecipient, amountMin] = decodeAbiParameters(UNI_SWEEP, input)
        const resolved = resolveUniRecipient(rawRecipient, expected.sender)
        if (resolved === null) {
          return fail('Uniswap SWEEP recipient cannot be the router contract.')
        }
        if (sameAddr(token, expected.tokenOut)) {
          if (!sameAddr(resolved, expected.recipient)) {
            return fail('Uniswap calldata recipient does not match the swap recipient.')
          }
          // A sweep before the swap moves nothing, so neither it nor its minimum counts.
          if (pendingRouterOutput) {
            pendingRouterOutput = false
            sawRecipientDelivery = true
            contractDeliveryMinOut += amountMin
          }
        } else if (sameAddr(token, expected.tokenIn)) {
          if (!sameAddr(resolved, expected.sender) && !sameAddr(resolved, expected.recipient)) {
            return fail('Uniswap input refund recipient does not match the sender.')
          }
        } else {
          return fail('Uniswap SWEEP targets an unexpected token.')
        }
      } else if (cmd === 0x0a) {
        const [permitSingle] = decodeAbiParameters(UNI_PERMIT2_PERMIT, input)
        if (!sameAddr(permitSingle.details.token, expected.tokenIn) || permitSingle.details.amount > expected.amountIn) {
          return fail('Uniswap Permit2 command does not match the quoted input token or amount.')
        }
      } else if (cmd === 0x0b) {
        if (!nativeIn) return fail('Uniswap WRAP_ETH is only valid for native input swaps.')
        const [rawRecipient, amountMin] = decodeAbiParameters(UNI_WRAP_ETH, input)
        if (!sameAddr(rawRecipient, ADDRESS_THIS) || amountMin > expected.amountIn) {
          return fail('Uniswap WRAP_ETH recipient or amount does not match the quote.')
        }
        sawWrapEth = true
      } else if (cmd === 0x0c) {
        if (!nativeOut) return fail('Uniswap UNWRAP_WETH is only valid for native output swaps.')
        const [rawRecipient, amountMin] = decodeAbiParameters(UNI_UNWRAP, input)
        const resolved = resolveUniRecipient(rawRecipient, expected.sender)
        if (resolved === null || !sameAddr(resolved, expected.recipient)) {
          return fail('Uniswap calldata recipient does not match the swap recipient.')
        }
        if (pendingWrappedOutput) {
          pendingWrappedOutput = false
          sawRecipientDelivery = true
          contractDeliveryMinOut += amountMin
        }
      } else if (cmd === 0x10) {
        const [actionsHex, params] = decodeAbiParameters(UNI_V4_SWAP, input)
        const actions = hexToBytes(actionsHex)
        if (actions.length === 0 || actions.length !== params.length) {
          return fail('Uniswap V4 action parameters are malformed.')
        }
        let v4SawSwap = false
        let v4SwapMinOut = 0n
        let v4TakeAllMinOut = 0n
        let v4Delivered = false
        let v4RoutedToContract = false
        for (let j = 0; j < actions.length; j += 1) {
          const action = actions[j]
          if (action === 0x06) {
            const [single] = decodeAbiParameters(UNI_V4_SINGLE, params[j])
            const legIn = single.zeroForOne ? single.poolKey.currency0 : single.poolKey.currency1
            const legOut = single.zeroForOne ? single.poolKey.currency1 : single.poolKey.currency0
            if (!sameAddr(legIn, expected.tokenIn) || !sameAddr(legOut, expected.tokenOut)) {
              return fail('Uniswap V4 swap tokens do not match the quote.')
            }
            if (single.amountIn <= 0n) return fail('Uniswap V4 input amount must be positive.')
            swapAmountInSum += single.amountIn
            v4SawSwap = true
            sawSwap = true
            v4SwapMinOut += single.amountOutMinimum
          } else if (action === 0x07) {
            const [multi] = decodeAbiParameters(UNI_V4_MULTI, params[j])
            if (multi.path.length === 0) return fail('Uniswap V4 swap path is empty.')
            const legOut = multi.path[multi.path.length - 1].intermediateCurrency
            if (!sameAddr(multi.currencyIn, expected.tokenIn) || !sameAddr(legOut, expected.tokenOut)) {
              return fail('Uniswap V4 swap tokens do not match the quote.')
            }
            if (multi.amountIn <= 0n) return fail('Uniswap V4 input amount must be positive.')
            swapAmountInSum += multi.amountIn
            v4SawSwap = true
            sawSwap = true
            v4SwapMinOut += multi.amountOutMinimum
          } else if (action === 0x0b) {
            const [currency, amount] = decodeAbiParameters(UNI_V4_SETTLE, params[j])
            if (!sameAddr(currency, expected.tokenIn)) {
              return fail('Uniswap V4 settle currency does not match the input token.')
            }
            if (amount !== 0n && amount !== UNI_CONTRACT_BALANCE && amount > expected.amountIn) {
              return fail('Uniswap V4 settle amount exceeds the quoted input.')
            }
          } else if (action === 0x0c) {
            const [currency, maxAmount] = decodeAbiParameters(UNI_V4_SETTLE_ALL, params[j])
            if (!sameAddr(currency, expected.tokenIn) || maxAmount > expected.amountIn) {
              return fail('Uniswap V4 settle currency or amount does not match the quote.')
            }
          } else if (action === 0x0e) {
            const [currency, rawRecipient] = decodeAbiParameters(UNI_V4_TAKE, params[j])
            const resolved = resolveUniRecipient(rawRecipient, expected.sender)
            if (sameAddr(currency, expected.tokenOut)) {
              if (resolved === null) {
                pendingRouterOutput = true
                v4RoutedToContract = true
                v4Delivered = true
              } else {
                if (!sameAddr(resolved, expected.recipient)) {
                  return fail('Uniswap calldata recipient does not match the swap recipient.')
                }
                v4Delivered = true
                sawRecipientDelivery = true
              }
            } else if (sameAddr(currency, expected.tokenIn)) {
              if (resolved === null || (!sameAddr(resolved, expected.sender) && !sameAddr(resolved, expected.recipient))) {
                return fail('Uniswap V4 input refund recipient does not match the sender.')
              }
            } else {
              return fail('Uniswap V4 TAKE targets an unexpected currency.')
            }
          } else if (action === 0x0f) {
            const [currency, minAmount] = decodeAbiParameters(UNI_V4_TAKE_ALL, params[j])
            if (sameAddr(currency, expected.tokenOut)) {
              if (!sameAddr(expected.sender, expected.recipient)) {
                return fail('Uniswap calldata recipient does not match the swap recipient.')
              }
              v4Delivered = true
              sawRecipientDelivery = true
              v4TakeAllMinOut += minAmount
            } else if (sameAddr(currency, expected.tokenIn)) {
              if (minAmount !== 0n) return fail('Uniswap V4 input refund must not require a positive minimum.')
            } else {
              return fail('Uniswap V4 TAKE_ALL targets an unexpected currency.')
            }
          } else {
            return fail('Uniswap V4 calldata contains an unsupported action.')
          }
        }
        if (v4SawSwap && !v4Delivered) {
          return fail('Uniswap V4 swap does not deliver output to the swap recipient.')
        }
        const v4Effective = v4TakeAllMinOut > v4SwapMinOut ? v4TakeAllMinOut : v4SwapMinOut
        if (v4RoutedToContract) {
          routedToContractSwapMinOut += v4Effective
        } else {
          v4Contribution += v4Effective
        }
      } else {
        return fail('Uniswap calldata contains an unsupported router command.')
      }
    }
  } catch {
    return fail('Uniswap calldata command parameters could not be decoded.')
  }

  if (pendingRouterOutput || pendingWrappedOutput) {
    return fail('Uniswap calldata routes output to the router without delivering it to the recipient.')
  }
  if (!sawSwap || !sawRecipientDelivery) {
    return fail('Uniswap calldata does not perform a verified swap to the recipient.')
  }
  if (swapAmountInSum > expected.amountIn || (!usedContractBalance && swapAmountInSum !== expected.amountIn)) {
    return fail('Uniswap calldata input amount does not match the quote.')
  }
  const contractContribution = contractDeliveryMinOut > routedToContractSwapMinOut
    ? contractDeliveryMinOut
    : routedToContractSwapMinOut
  const effectiveMinOut = directMinOutSum + v4Contribution + contractContribution
  if (effectiveMinOut < expected.minAmountOut) {
    return fail('Uniswap calldata minimum output is below the quoted minimum.')
  }
  return {
    status: 'verified',
    selector,
    decodedMinOut: effectiveMinOut,
    decodedRecipient: expected.recipient,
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
  if (expected.provider === 'lifi') {
    return expected.destinationChainId !== undefined
      ? verifyLifiCrossChainCalldata(selector, expected)
      : verifyLifiCalldata(selector, expected)
  }
  if (expected.provider === 'de1') return verifyDe1Calldata(selector, expected)
  return verifyUniswapCalldata(selector, expected)
}

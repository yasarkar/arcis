import { AppKit, type EVMChainDefinition, type SwapParams, type SwapConfig } from '@circle-fin/app-kit'
import { createViemAdapterFromProvider } from '@circle-fin/adapter-viem-v2'
import { isAddress, parseUnits, zeroAddress, type Address } from 'viem'
import { MAINNET_NETWORKS } from '../../config/networks/networkRegistry.js'
import { getResilientPublicClient } from '../rpc/index.js'

export const circleSwapKit = new AppKit()
const CHAIN_DEFINITIONS = circleSwapKit.getSupportedChains('swap')
  .filter((chain): chain is EVMChainDefinition =>
    chain.type === 'evm'
    && !chain.isTestnet
    && Boolean(MAINNET_NETWORKS[chain.chain]?.viemChain && MAINNET_NETWORKS[chain.chain]?.capabilities.swap))
export const CIRCLE_SWAP_CHAINS = CHAIN_DEFINITIONS.map(({ chain }) => chain as SwapParams['from']['chain'] & string)

export function getCircleSwapChainDefinition(chain: string): EVMChainDefinition {
  const definition = CHAIN_DEFINITIONS.find((item) => item.chain === chain)
  if (!definition) throw new Error('Unsupported mainnet swap network.')
  return definition
}

export function isCircleSwapChain(value: string): value is typeof CIRCLE_SWAP_CHAINS[number] {
  return (CIRCLE_SWAP_CHAINS as string[]).includes(value)
}

export const SWAP_PREVIEW_ACCOUNT = '0x000000000000000000000000000000000000dEaD'
export const SWAP_HASH = /^0x[\da-f]{64}$/i

export function swapAddress(value: string): value is Address {
  return isAddress(value, { strict: false }) && value.toLowerCase() !== zeroAddress
}

export function exactSwapUnits(value: string, decimals: number): bigint {
  if (!/^\d+(\.\d+)?$/.test(value) || value.length > 100 || (value.split('.')[1]?.length ?? 0) > decimals) {
    throw new Error('Enter an amount within the token’s decimal precision.')
  }
  const units = parseUnits(value, decimals)
  if (units <= 0n) throw new Error('Swap amount must be greater than zero.')
  return units
}

export function circleSwapTokenAllowed(chain: string, token: string): boolean {
  if (chain === 'Arc') {
    return ['USDC', 'EURC', 'WETH', 'cirBTC'].some((symbol) =>
      MAINNET_NETWORKS.Arc.tokens[symbol]?.toLowerCase() === token.toLowerCase())
  }
  return token === 'NATIVE' || swapAddress(token)
}

export interface CircleSwapRequest {
  chain: typeof CIRCLE_SWAP_CHAINS[number]
  destination: typeof CIRCLE_SWAP_CHAINS[number]
  from: Address
  recipient: Address
  tokenIn: SwapParams['tokenIn']
  tokenOut: SwapParams['tokenOut']
  amount: string
  slippageBps: number
  stopLimit?: string
  allowanceStrategy: 'approve' | 'permit'
}

export interface SwapProvider {
  request(args: { method: string; params?: unknown }): Promise<unknown>
}

/** The preview adapter has an address and RPC access, with no signing methods. */
export function createCircleSwapAdapter(chain: string, account: Address, provider?: SwapProvider) {
  const source = getCircleSwapChainDefinition(chain)
  const transport: SwapProvider = provider ?? {
      async request({ method }) {
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [account]
        if (method === 'eth_chainId') return `0x${source.chainId.toString(16)}`
        throw new Error('The swap preview cannot sign transactions.')
      },
  }
  return createViemAdapterFromProvider({
    provider: { request: transport.request.bind(transport), on() {}, removeListener() {} } as
      Parameters<typeof createViemAdapterFromProvider>[0]['provider'],
    getPublicClient: ({ chain: definition }) => getResilientPublicClient(definition),
  })
}

export function circleSwapParams(
  request: CircleSwapRequest,
  adapter: SwapParams['from']['adapter'],
  config: Pick<SwapConfig, 'apiKey' | 'customFee'> = {},
): SwapParams {
  return {
    from: { chain: request.chain, adapter },
    to: { chain: request.destination, recipientAddress: request.recipient },
    tokenIn: request.tokenIn,
    tokenOut: request.tokenOut,
    amountIn: request.amount,
    config: {
      ...config,
      slippageBps: request.slippageBps,
      stopLimit: request.stopLimit,
      allowanceStrategy: request.allowanceStrategy,
      batchTransactions: false,
    },
  }
}

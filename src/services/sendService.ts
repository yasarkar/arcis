import { AppKit, Blockchain } from '@circle-fin/app-kit'
import { createViemAdapterFromProvider, createViemAdapterFromPrivateKey } from '@circle-fin/adapter-viem-v2'
import { createPublicClient, createWalletClient, http, erc20Abi, formatUnits, numberToHex } from 'viem'
import type { SendParams } from '@circle-fin/app-kit'
import { arcTestnet, ARC_METADATA, ARC_TESTNET_TOKENS } from '../config/arcChain'
import {
  ALL_NETWORKS,
  arcMainnet,
  getNetworkRpcUrls,
  getTokenAddress,
  MAINNET_NETWORKS,
  type NetworkMode,
} from '../config/networks/networkRegistry'
import { getDynamicArcGasOptions, type SpeedTier } from '../config/feeTiers'
import { getMainnetSwapPriorityFees } from './swap/mainnetSwapPriority'
import { CHAIN_DEFS } from '../config/chainMeta'
import { getResilientPublicClient, resilientReadContract } from './rpc'
import { setSpendingCeiling } from './spendingCeilingService'
import {
  exactApprovalAmount,
  IMPLAUSIBLE_APPROVAL_UNITS,
  increaseAllowanceShortfall,
} from '../utils/approvalUtils'
import { ensureNetwork } from './chainSwitchService'
import { CHAIN_NATIVE_MAP } from '../utils/tokenUtils'

// Single instance of AppKit to be used for Send operations
const kit = new AppKit()

/**
 * Resolves a proper Viem Chain object and RPC URL from any input chain representation
 * (whether it is a Circle ChainDefinition, Viem Chain, or chain name/ID).
 * Guarantees that client.chain.id is always defined and RPC is valid.
 */
export function resolveViemChainAndRpc(chain: any): { viemChain: any; rpcUrl: string } {
  const value = chain?.chainId ?? chain?.id ?? chain
  const numeric = typeof value === 'number' || (typeof value === 'string' && /^(?:0x[0-9a-f]+|\d+)$/i.test(value.trim()))
  const chainId = numeric ? Number(value) : undefined
  const chainName = chain?.name || chain?.chain || (typeof chain === 'string' ? chain.trim() : '')
  if (chainId !== undefined && (
    ((chainName === 'Arc' || chain?.chain === 'Arc') && chainId !== arcMainnet.id) ||
    ((chainName === 'Arc_Testnet' || chain?.chain === 'Arc_Testnet') && chainId !== arcTestnet.id)
  )) throw new Error('Conflicting Arc network identifiers.')

  // 1a. Explicit Arc Mainnet check (must never be hijacked to Arc Testnet)
  if (
    chainId === arcMainnet.id ||
    chainName === 'Arc' ||
    chain?.chain === 'Arc'
  ) {
    return {
      viemChain: arcMainnet,
      rpcUrl: getNetworkRpcUrls('Arc')[0] || arcMainnet.rpcUrls.default.http[0],
    }
  }

  // 1b. Explicit Arc Testnet check
  if (
    chainId === arcTestnet.id ||
    chainName === arcTestnet.name ||
    chainName === 'Arc_Testnet' ||
    chain?.chain === 'Arc_Testnet'
  ) {
    return {
      viemChain: arcTestnet,
      rpcUrl: ARC_METADATA.rpcHttpUrl,
    }
  }

  // 2. Check in CHAIN_DEFS (covers both Testnet and Mainnet registries)
  for (const [key, def] of Object.entries(CHAIN_DEFS)) {
    if (
      def &&
      (def.id === chainId ||
        def.name === chainName ||
        key.toLowerCase() === String(chainName).toLowerCase().replace(/[\s-]/g, '_'))
    ) {
      const rpc =
        getNetworkRpcUrls(key)[0] ||
        def.rpcUrls?.default?.http?.[0] ||
        chain?.rpcEndpoints?.[0] ||
        getNetworkRpcUrls(def.testnet === false ? 'Ethereum' : 'Ethereum_Sepolia')[0] ||
        ARC_METADATA.rpcHttpUrl
      return {
        viemChain: def,
        rpcUrl: rpc,
      }
    }
  }

  throw new Error('Unsupported network. Select a registered chain before sending.')
}

/**
 * Patch helper to safely handle chain switching in ViemAdapter when running in the browser.
 * Prevents throwing "wallet_switchEthereumChain does not exist / is not available"
 * when using node JSON-RPC transports (such as private key / headless session keys) or custom providers.
 */
export function patchViemAdapterChainSwitch(adapter: any, walletProvider?: any): any {
  if (!adapter) return adapter

  /**
   * Resilient fallback for real switch failures: retries through the centralized
   * chainSwitchService, which prompts the wallet extension and auto-adds unknown
   * chains (wallet_addEthereumChain on 4902) instead of surfacing a dead error.
   */
  const tryResilientSwitch = async (chain: any): Promise<boolean> => {
    try {
      const chainId = Number(chain?.chainId ?? chain?.id)
      if (!Number.isFinite(chainId) || chainId <= 0) return false
      const res = await ensureNetwork(chainId, walletProvider)
      return !!res.success
    } catch {
      return false
    }
  }

  const originalSwitchToChain = adapter.switchToChain?.bind(adapter)

  adapter.switchToChain = async function (chain: any) {
    try {
      // 1. Initialize the wallet client for the chain if available
      if (typeof this.initializeWalletClient === 'function') {
        await this.initializeWalletClient(chain)
      }

      // 2. If an original switchToChain exists, attempt it, but safely catch RPC method not supported
      if (originalSwitchToChain) {
        try {
          await originalSwitchToChain(chain)
        } catch (switchErr: any) {
          const msg = switchErr?.message || String(switchErr || '')
          if (
            msg.includes('wallet_switchEthereumChain') ||
            msg.includes('method not supported') ||
            msg.includes('does not exist / is not available') ||
            msg.includes('Method not found') ||
            msg.includes('MethodNotSupportedRpcError')
          ) {
            console.warn('[ViemAdapter] Bypassed unsupported wallet_switchEthereumChain on RPC node')
            return
          }
          // Real switch failure (e.g. unregistered testnet) — ask the wallet
          // extension directly before giving up.
          if (await tryResilientSwitch(chain)) return
          throw switchErr
        }
      }
    } catch (err: any) {
      const msg = err?.message || String(err || '')
      if (
        msg.includes('wallet_switchEthereumChain') ||
        msg.includes('method not supported') ||
        msg.includes('does not exist / is not available') ||
        msg.includes('Method not found') ||
        msg.includes('MethodNotSupportedRpcError')
      ) {
        console.warn('[ViemAdapter] Safely bypassed chain switch RPC error')
        return
      }
      if (await tryResilientSwitch(chain)) return
      throw err
    }
  }

  const originalEnsureChain = adapter.ensureChain?.bind(adapter)
  adapter.ensureChain = async function (targetChain: any) {
    try {
      if (typeof this.validateChainSupport === 'function') {
        this.validateChainSupport(targetChain)
      }
      await this.switchToChain(targetChain)
    } catch (err: any) {
      const msg = err?.message || String(err || '')
      if (
        msg.includes('wallet_switchEthereumChain') ||
        msg.includes('method not supported') ||
        msg.includes('does not exist / is not available') ||
        msg.includes('Method not found') ||
        msg.includes('MethodNotSupportedRpcError')
      ) {
        console.warn('[ViemAdapter] Safely bypassed ensureChain RPC error')
        return
      }
      if (await tryResilientSwitch(targetChain)) return
      throw err
    }
  }

  return adapter
}

/**
 * Patch helper to intercept allowance approval requests in ViemAdapter.
 *
 * AppKit prepares the allowance it thinks an operation needs; this patch makes that
 * allowance EXACTLY the amount the operation moves (audit #6) instead of a standing
 * ceiling, so nothing is left granted once the transfer/burn has pulled its amount.
 * `increaseAllowance` ADDS to the current allowance, so it is topped up by the
 * shortfall only; the approved amount is recorded in localStorage on wallet execution.
 *
 * An implausible amount (a placeholder such as uint256 max) is refused loudly instead
 * of falling back to the SDK's own action — a refused amount must never become a
 * standing allowance through the best-effort fallback below.
 */
export function patchViemAdapterAllowanceCeiling(adapter: any, allowanceMode: 'target' | 'earn' = 'target'): any {
  if (!adapter) return adapter

  const originalPrepareAction = adapter.prepareAction?.bind(adapter)
  if (!originalPrepareAction) return adapter

  adapter.prepareAction = async function (action: string, params: any, ctx: any, ...context: any[]) {
    if (
      action === 'usdc.increaseAllowance' ||
      action === 'token.increaseAllowance' ||
      action === 'token.approve' ||
      action === 'usdc.approve'
    ) {
      // Fail closed outside the best-effort block: a placeholder amount must never reach
      // the fallback, which would prepare whatever the SDK asked for.
      let requestedAmount: bigint
      try {
        requestedAmount = BigInt(params?.amount ?? 0n)
      } catch {
        return originalPrepareAction(action, params, ctx, ...context)
      }
      if (requestedAmount <= 0n || requestedAmount >= IMPLAUSIBLE_APPROVAL_UNITS) {
        throw new Error(
          'Refusing to prepare an ERC-20 allowance for an implausible amount (an unlimited approval was refused).'
        )
      }

      // Earn computes required - current + one raw unit to keep the slot warm.
      // Preserve the delta and authorization without a second allowance read.
      if (allowanceMode === 'earn' && action === 'usdc.increaseAllowance') {
        return originalPrepareAction(action, params, ctx, ...context)
      }

      try {
        let tokenSymbol = 'USDC'
        let tokenDecimals = 6
        const tokenCandidate = (params?.tokenAddress || params?.token || '').toLowerCase()
        if (tokenCandidate) {
          for (const net of Object.values(ALL_NETWORKS)) {
            if (net.tokens.EURC?.toLowerCase() === tokenCandidate) {
              tokenSymbol = 'EURC'
              tokenDecimals = net.tokenDecimals?.EURC ?? 6
              break
            }
            if (net.tokens.WETH?.toLowerCase() === tokenCandidate) {
              tokenSymbol = 'WETH'
              tokenDecimals = net.tokenDecimals?.WETH ?? 18
              break
            }
            if (net.tokens.cirBTC?.toLowerCase() === tokenCandidate) {
              tokenSymbol = 'cirBTC'
              tokenDecimals = net.tokenDecimals?.cirBTC ?? 8
              break
            }
          }
        }

        const requiredAmountBigInt = requestedAmount
        const amountNum = Number(requiredAmountBigInt) / 10 ** tokenDecimals
        const amountStr = amountNum.toString()

        // Get user wallet address
        const walletAddress =
          ctx?.address ||
          params?.address ||
          (typeof adapter.getAddress === 'function' ? await adapter.getAddress(params?.chain || ctx?.chain) : '')

        if (walletAddress && amountNum > 0) {
          // Read on-chain allowance with robust chain/token address resolution
          let onChainAllowance = 0n
          let readSuccessful = false
          try {
            let chainParam = params?.chain || ctx?.chain || adapter?.chain || adapter?.walletClient?.chain
            if (!chainParam && adapter?.provider && typeof adapter.provider.request === 'function') {
              try {
                const hexId = await adapter.provider.request({ method: 'eth_chainId' })
                if (hexId) chainParam = parseInt(hexId, 16)
              } catch {
                // ignore
              }
            }

            const { viemChain } = resolveViemChainAndRpc(chainParam)
            const publicClient = getResilientPublicClient(viemChain)

            const spender = params?.delegate || params?.spender
            const chainKey = typeof chainParam === 'string' ? chainParam : (chainParam?.name || '')
            const normalizedKey = chainKey.replace(/[\s-]/g, '_')
            const normalizedViem = viemChain?.name ? viemChain.name.replace(/[\s-]/g, '_') : ''
            const chainId = Number(chainParam?.id || viemChain?.id || 0)

            const tokenAddr =
              params?.tokenAddress ||
              params?.token ||
              params?.chain?.usdcAddress ||
              ctx?.chain?.usdcAddress ||
              (chainId === arcTestnet.id ? ARC_TESTNET_TOKENS.USDC : undefined) ||
              (chainId === arcMainnet.id ? MAINNET_NETWORKS.Arc.tokens.USDC : undefined) ||
              getTokenAddress(chainKey, 'USDC') ||
              getTokenAddress(normalizedKey, 'USDC') ||
              (viemChain?.name ? getTokenAddress(viemChain.name, 'USDC') : undefined) ||
              (normalizedViem ? getTokenAddress(normalizedViem, 'USDC') : undefined)

            if (tokenAddr && spender && publicClient) {
              onChainAllowance = await resilientReadContract(publicClient, {
                address: tokenAddr as `0x${string}`,
                abi: erc20Abi,
                functionName: 'allowance',
                args: [walletAddress as `0x${string}`, spender as `0x${string}`],
              })
              readSuccessful = true
            }
          } catch (readErr) {
            console.warn('[ViemAdapter Ceiling] Could not read on-chain allowance:', readErr)
          }

          console.log(
            `[ViemAdapter Approval] Action: ${action} | Amount: ${amountStr} ${tokenSymbol} | OnChainAllowance: ${onChainAllowance.toString()} (ReadSuccess: ${readSuccessful})`
          )

          // 2. On-chain approval is genuinely required. Grant exactly what this operation
          // moves: `approve` replaces the allowance, so it is set to the exact amount;
          // `increaseAllowance` ADDS, so it is topped up by the shortfall only (this also
          // keeps "SafeMath: addition overflow" impossible without a big ceiling).
          const isIncreaseAllowance =
            action === 'usdc.increaseAllowance' || action === 'token.increaseAllowance'

          const safeAmount = isIncreaseAllowance
            ? increaseAllowanceShortfall(requiredAmountBigInt, onChainAllowance)
            : exactApprovalAmount(requiredAmountBigInt)

          const modifiedParams = {
            ...params,
            amount: safeAmount,
          }

          console.log(
            `[ViemAdapter Approval] Preparing exact approval: action=${action}, amount=${safeAmount.toString()} ${tokenSymbol}`
          )
          const prepared = await originalPrepareAction(action, modifiedParams, ctx, ...context)

          // Intercept execute to record the new ceiling when user confirms in their wallet
          if (prepared && typeof prepared.execute === 'function') {
            const originalExecute = prepared.execute.bind(prepared)
            prepared.execute = async function (overrides?: any) {
              const txHash = await originalExecute(overrides)
              if (txHash && txHash !== '0xnoop') {
                try {
                  const approvalMode = ctx?.chain?.testnet === false ? 'mainnet' : 'testnet'
                  setSpendingCeiling(walletAddress, tokenSymbol, amountNum, txHash, approvalMode)
                  console.log(
                    `[ViemAdapter Approval] Recorded approved amount: ${amountNum} ${tokenSymbol} (tx: ${txHash})`
                  )
                } catch (persistErr) {
                  console.warn('[ViemAdapter Ceiling] Failed to persist ceiling:', persistErr)
                }
              }
              return txHash
            }
          }

          return prepared
        }
      } catch (err) {
        console.warn('[ViemAdapter Approval] Error in approval check, falling back to original prepareAction:', err)
      }
    }

    return originalPrepareAction(action, params, ctx, ...context)
  }

  return adapter
}

/**
 * Creates a headless Viem adapter from a raw private key,
 * with custom RPC endpoints for Arc Testnet and Base Sepolia,
 * enabling zero-popup, headless on-chain execution for Session Keys (ERC-6900).
 */
export function createHeadlessSessionAdapter(privateKey: string): any {
  if (!privateKey) {
    throw new Error('No session private key provided.')
  }

  const adapter = createViemAdapterFromPrivateKey({
    privateKey: privateKey as `0x${string}`,
    getPublicClient: ({ chain }) => {
      const { viemChain } = resolveViemChainAndRpc(chain)
      return getResilientPublicClient(viemChain) as any
    },
    getWalletClient: ({ chain, account }) => {
      const { viemChain, rpcUrl } = resolveViemChainAndRpc(chain)
      return createWalletClient({
        account,
        chain: viemChain,
        transport: http(rpcUrl, { retryCount: 3, timeout: 15000 }),
      }) as any
    },
  })

  return patchViemAdapterAllowanceCeiling(patchViemAdapterChainSwitch(adapter))
}

/**
 * Creates a Viem adapter from an EIP-1193 browser wallet provider,
 * with robust Viem Chain resolution and custom RPC endpoints to avoid
 * SDK built-in RPC failures.
 */
export async function createViemAdapter(provider: any, allowanceMode: 'target' | 'earn' = 'target'): Promise<any> {
  if (!provider) {
    throw new Error('No provider available. Please connect your browser wallet first.')
  }

  const adapter = await createViemAdapterFromProvider({
    provider,
    getPublicClient: ({ chain }) => {
      const { viemChain } = resolveViemChainAndRpc(chain)
      return getResilientPublicClient(viemChain) as any
    },
  })

  const patched = patchViemAdapterAllowanceCeiling(patchViemAdapterChainSwitch(adapter, provider), allowanceMode)
  // Expose the EIP-1193 provider so downstream signers (e.g. swapService's Arc-native EOA path)
  // can build a wallet client from the exact provider the user connected — instead of reaching
  // for window.ethereum.
  if (!patched?.provider) {
    try {
      patched.provider = provider
    } catch {
      // Adapter may expose a read-only provider property; signing then relies on the adapter itself.
    }
  }
  return patched
}

/**
 * Resolves a token identifier for App Kit send/estimateSend operations.
 * App Kit's TOKEN_ALIASES strictly only supports USDC, USDT, NATIVE, EURC as symbols.
 * Non-alias ERC-20 tokens (e.g. cirBTC, WETH) must pass their contract address.
 */
export function resolveSendTokenIdentifier(chain: string, token: string): string {
  if (!token) return 'USDC'
  if (token.startsWith('0x') && token.length === 42) {
    return token
  }
  const clean = token.trim()
  if (clean === 'cirBTC' || clean === 'BTC') {
    return getTokenAddress(chain, 'cirBTC') || token
  }
  if (clean === 'WETH') {
    return getTokenAddress(chain, 'WETH') || token
  }
  const nativeSymbol = CHAIN_NATIVE_MAP[chain]?.symbol
  if (clean === 'NATIVE' || (nativeSymbol && clean === nativeSymbol && nativeSymbol !== 'USDC')) {
    return 'NATIVE'
  }
  return token
}

/**
 * Estimates the gas fee for sending a token on a specific chain.
 */
export async function estimateGas(
  provider: any,
  chain: string,
  token: string = 'USDC',
  recipientAddress?: string,
  amount: string = '1'
) {
  const adapter = await createViemAdapter(provider)
  const isSolana = chain.toLowerCase().includes('solana')
  const defaultRecipient = isSolana
    ? '11111111111111111111111111111111'
    : '0x000000000000000000000000000000000000dEaD'

  const resolvedToken = resolveSendTokenIdentifier(chain, token || 'USDC')

  const sendParams: SendParams = {
    from: { adapter, chain: chain as Blockchain },
    to: recipientAddress || defaultRecipient,
    amount: amount || '1',
    token: resolvedToken as any
  }
  return kit.estimateSend(sendParams)
}

/**
 * Wraps an EIP-1193 provider so selected speed tiers inject live EIP-1559
 * maxFeePerGas / maxPriorityFeePerGas on eth_sendTransaction:
 * - Arc Testnet: applies dynamic Arc L1 gas options for every tier (standard / fast / turbo).
 * - Mainnet & non-Arc EVM Testnets: leaves standard untouched (wallet default) and injects
 *   live EIP-1559 priority tips (+25% / +50%) for fast / turbo.
 */
export function wrapProviderWithMainnetPriority(
  provider: any,
  chain: string,
  speedTier?: SpeedTier,
  networkMode?: NetworkMode,
): any {
  const isArcTestnet = chain === 'Arc_Testnet' && networkMode !== 'mainnet'
  if (
    !provider ||
    typeof provider.request !== 'function' ||
    !speedTier ||
    (!isArcTestnet && speedTier === 'standard')
  ) {
    return provider
  }

  const { viemChain } = resolveViemChainAndRpc({ chain, name: chain })

  return new Proxy(provider, {
    get(target, prop, receiver) {
      if (prop === 'request') {
        return async (args: { method: string; params?: unknown[] }) => {
          if (args?.method === 'eth_sendTransaction' && Array.isArray(args.params) && args.params[0]) {
            const client = getResilientPublicClient(viemChain)
            let fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | undefined
            if (isArcTestnet) {
              fees = await getDynamicArcGasOptions(client, speedTier)
            } else if (networkMode === 'mainnet') {
              fees = await getMainnetSwapPriorityFees(
                client,
                chain,
                speedTier,
                'Transaction Settings',
              )
            } else {
              // Default Testnet sendSpeedTier is 'fast'; L2 testnets that report 0 tip must fall back to wallet gas instead of blocking sends.
              try {
                fees = await getMainnetSwapPriorityFees(
                  client,
                  chain,
                  speedTier,
                  'Transaction Settings',
                )
              } catch (err) {
                console.warn(`[sendService] Testnet priority fee unavailable on ${chain}; falling back to wallet default gas:`, err)
                fees = undefined
              }
            }
            if (fees) {
              const [tx, ...rest] = args.params as [Record<string, unknown>, ...unknown[]]
              const prioritized: Record<string, unknown> = {
                ...tx,
                maxFeePerGas: numberToHex(fees.maxFeePerGas),
                maxPriorityFeePerGas: numberToHex(fees.maxPriorityFeePerGas),
              }
              delete prioritized.gasPrice
              return target.request({ ...args, params: [prioritized, ...rest] })
            }
          }
          return target.request(args)
        }
      }
      const value = Reflect.get(target, prop, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

export type SendOutcome = { state: 'confirmed' | 'reverted' | 'pending'; txHash: string }

/**
 * What a send result proves. App Kit answers with `state: 'error'` for a mined transaction that
 * failed, so a returned hash alone is no proof that the recipient was paid.
 */
export function readSendOutcome(result: { state?: string; txHash?: string } | null | undefined): SendOutcome {
  const txHash = /^0x[0-9a-fA-F]{64}$/.test(result?.txHash ?? '') ? result!.txHash! : ''
  if (result?.state === 'error') return { state: 'reverted', txHash }
  return { state: result?.state === 'success' && txHash ? 'confirmed' : 'pending', txHash }
}

/**
 * Executes a token send operation on a specific chain using the App Kit SDK.
 */
export async function sendToken(
  provider: any,
  chain: string,
  token: string,
  recipientAddress: string,
  amount: string,
  options?: { speedTier?: SpeedTier; networkMode?: NetworkMode }
) {
  const effectiveProvider = wrapProviderWithMainnetPriority(
    provider,
    chain,
    options?.speedTier,
    options?.networkMode,
  )
  const adapter = await createViemAdapter(effectiveProvider)
  const resolvedToken = resolveSendTokenIdentifier(chain, token)
  const sendParams: SendParams = {
    from: { adapter, chain: chain as Blockchain },
    to: recipientAddress,
    amount,
    token: resolvedToken as any
  }
  return kit.send(sendParams)
}

export interface NativeActualFeeResult {
  /** Exact unrounded fee in the chain's native currency, or null when unavailable. */
  feeExact: string | null
  /** Native currency symbol (ETH, AVAX, POL, …). */
  symbol: string
  /** Native currency decimals used for formatting. */
  decimals: number
  /** Gas actually consumed by the transaction (decimal string). */
  gasUsed: string | null
  /** Effective per-gas price charged, in wei (decimal string). */
  effectiveGasPriceWei: string | null
}

/**
 * Resolves the actual fee paid for a mined transaction on any EVM chain from its
 * receipt: gasUsed × effectiveGasPrice (gasPrice as fallback), formatted in the
 * chain's native currency. Fail-closed — returns feeExact null on any gap.
 */
export async function resolveNativeActualFee(
  txHash?: string,
  chainKey?: string
): Promise<NativeActualFeeResult> {
  const nativeInfo = CHAIN_NATIVE_MAP[chainKey || '']
  const symbol = nativeInfo?.symbol || 'NATIVE'
  const decimals = nativeInfo?.decimals ?? 18
  const empty: NativeActualFeeResult = {
    feeExact: null,
    symbol,
    decimals,
    gasUsed: null,
    effectiveGasPriceWei: null,
  }
  if (!txHash || !String(txHash).startsWith('0x')) return empty
  try {
    const client = getResilientPublicClient(chainKey || 'Arc_Testnet') as any
    if (typeof client?.getTransactionReceipt !== 'function') return empty
    const receipt = await client.getTransactionReceipt({ hash: txHash as `0x${string}` })
    const gasUsed = receipt?.gasUsed as bigint | undefined
    const effectiveGasPrice = (receipt?.effectiveGasPrice ?? receipt?.gasPrice) as bigint | undefined
    if (gasUsed == null || effectiveGasPrice == null) return empty
    return {
      feeExact: formatUnits(gasUsed * effectiveGasPrice, decimals),
      symbol,
      decimals,
      gasUsed: String(gasUsed),
      effectiveGasPriceWei: String(effectiveGasPrice),
    }
  } catch {
    return empty
  }
}
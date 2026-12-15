// src/services/solanaGatewayService.ts
// Lazy-loaded Circle App Kit + @circle-fin/adapter-solana service for spending and
// trustlessly withdrawing Solana Circle Gateway Unified Balances on Mainnet & Devnet.

import type { NetworkMode } from '../config/networks/networkRegistry'
import { getGatewayDomainsForMode } from '../config/gatewayConfig'
import { isSolanaProviderAllowedInMode } from '../config/walletAuthPolicy'
import type { SolanaWalletProvider } from '../types/multiChainWallet'
import {
  getSolanaConfigForMode,
  getSolanaProvider,
  parseSolanaUsdcAmount,
  withSolanaRpcFailover,
} from './solanaWalletService'

export interface SolanaGatewaySpendParams {
  providerType: SolanaWalletProvider
  ownerAddress: string
  amount: string
  destinationChain: string
  recipientAddress: string
  mode: NetworkMode
}

export interface SolanaGatewaySpendResult {
  txHash: string
  explorerUrl?: string
  transferId?: string
  sourceChain: string
  destinationChain: string
  recipientAddress: string
  amount: string
}

export interface SolanaRemoveFundInitiateParams {
  providerType: SolanaWalletProvider
  ownerAddress: string
  amount: string
  mode: NetworkMode
}

export interface SolanaRemoveFundInitiateResult {
  txHash?: string
  explorerUrl?: string
  withdrawalBlock?: string
  chain: string
  amount: string
}

export interface SolanaRemoveFundCompleteParams {
  providerType: SolanaWalletProvider
  ownerAddress: string
  mode: NetworkMode
}

export interface SolanaRemoveFundCompleteResult {
  txHash?: string
  explorerUrl?: string
  amount?: string
  chain: string
}

function assertAllowedSolanaProvider(
  providerType: SolanaWalletProvider,
  mode: NetworkMode
): void {
  if (!isSolanaProviderAllowedInMode(providerType, mode)) {
    throw new Error(
      'Only Solflare is supported for Solana Mainnet Circle Gateway operations.'
    )
  }
}

async function createConnectedSolanaGatewayAdapter(
  providerType: SolanaWalletProvider,
  mode: NetworkMode,
  expectedOwnerAddress?: string
) {
  assertAllowedSolanaProvider(providerType, mode)

  const provider = getSolanaProvider(providerType)
  if (!provider) {
    throw new Error(`${providerType} wallet extension not found.`)
  }
  if (!provider.publicKey) {
    throw new Error('Solana wallet is not connected. Please reconnect your wallet and try again.')
  }
  const activePubkey = provider.publicKey.toString
    ? provider.publicKey.toString()
    : String(provider.publicKey)
  if (expectedOwnerAddress && activePubkey !== expectedOwnerAddress) {
    throw new Error('Connected Solana wallet account changed. Please reconnect and verify your address.')
  }

  const cfg = getSolanaConfigForMode(mode)
  const healthyConnection = await withSolanaRpcFailover(cfg.rpcUrls, async (conn) => {
    await conn.getSlot('confirmed')
    return conn
  })

  const [{ createSolanaAdapterFromProvider }, chainsMod] = await Promise.all([
    import('@circle-fin/adapter-solana'),
    import('@circle-fin/app-kit/chains'),
  ])

  const solanaChainDef = mode === 'mainnet' ? chainsMod.Solana : chainsMod.SolanaDevnet

  const adapter = await createSolanaAdapterFromProvider({
    provider,
    connection: healthyConnection,
    capabilities: {
      addressContext: 'user-controlled',
      supportedChains: [solanaChainDef as any],
    },
  })

  return { adapter, sourceChain: cfg.chainKey }
}

/**
 * Spends USDC from the connected Solana wallet's Circle Gateway unified balance
 * to any Gateway-supported EVM/Arc chain (via Circle Forwarding Service) or back to Solana.
 */
export async function spendSolanaUnifiedBalance(
  params: SolanaGatewaySpendParams
): Promise<SolanaGatewaySpendResult> {
  const { providerType, ownerAddress, amount, destinationChain, recipientAddress, mode } = params
  const trimmedAmount = amount.trim()
  parseSolanaUsdcAmount(trimmedAmount)

  const cleanRecipient = recipientAddress.trim()
  if (!cleanRecipient) {
    throw new Error('Recipient address is required for Solana Gateway spend.')
  }

  const domains = getGatewayDomainsForMode(mode)
  if (domains[destinationChain] === undefined) {
    throw new Error(`Destination chain "${destinationChain}" is not supported by Circle Gateway on ${mode}.`)
  }

  const { adapter, sourceChain } = await createConnectedSolanaGatewayAdapter(
    providerType,
    mode,
    ownerAddress
  )

  const { AppKit } = await import('@circle-fin/app-kit')
  const kit = new AppKit()

  const isSameSolanaChain = destinationChain === sourceChain
  const result = await kit.unifiedBalance.spend({
    from: {
      adapter,
      allocations: { amount: trimmedAmount, chain: sourceChain as any },
    },
    to: isSameSolanaChain
      ? {
          adapter,
          chain: destinationChain as any,
          recipientAddress: cleanRecipient,
        }
      : {
          chain: destinationChain as any,
          recipientAddress: cleanRecipient,
          useForwarder: true,
        },
    amount: trimmedAmount,
    token: 'USDC',
  } as any)

  return {
    txHash: String((result as any)?.txHash || ''),
    explorerUrl: (result as any)?.explorerUrl,
    transferId: (result as any)?.transferId,
    sourceChain,
    destinationChain,
    recipientAddress: cleanRecipient,
    amount: trimmedAmount,
  }
}

/**
 * Initiates a 7-day trustless recovery withdrawal from Solana GatewayWallet back to the user's wallet.
 */
export async function initiateSolanaRemoveFund(
  params: SolanaRemoveFundInitiateParams
): Promise<SolanaRemoveFundInitiateResult> {
  const trimmedAmount = params.amount.trim()
  parseSolanaUsdcAmount(trimmedAmount)

  const { adapter, sourceChain } = await createConnectedSolanaGatewayAdapter(
    params.providerType,
    params.mode,
    params.ownerAddress
  )

  const { AppKit } = await import('@circle-fin/app-kit')
  const kit = new AppKit()

  const result: any = await kit.unifiedBalance.initiateRemoveFund({
    from: { adapter, chain: sourceChain as any },
    amount: trimmedAmount,
    token: 'USDC',
  } as any)

  return {
    txHash: result?.txHash,
    explorerUrl: result?.explorerUrl,
    withdrawalBlock: result?.withdrawalBlock != null ? String(result.withdrawalBlock) : undefined,
    chain: sourceChain,
    amount: trimmedAmount,
  }
}

/**
 * Completes a matured 7-day trustless recovery withdrawal from Solana GatewayWallet.
 */
export async function completeSolanaRemoveFund(
  params: SolanaRemoveFundCompleteParams
): Promise<SolanaRemoveFundCompleteResult> {
  const { adapter, sourceChain } = await createConnectedSolanaGatewayAdapter(
    params.providerType,
    params.mode,
    params.ownerAddress
  )

  const { AppKit } = await import('@circle-fin/app-kit')
  const kit = new AppKit()

  const result: any = await kit.unifiedBalance.removeFund({
    from: { adapter, chain: sourceChain as any },
    token: 'USDC',
  } as any)

  return {
    txHash: result?.txHash,
    explorerUrl: result?.explorerUrl,
    amount: result?.amount != null ? String(result.amount) : undefined,
    chain: sourceChain,
  }
}

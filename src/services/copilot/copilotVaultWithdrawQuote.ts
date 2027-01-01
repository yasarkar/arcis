// src/services/copilot/copilotVaultWithdrawQuote.ts
// Live on-chain quote for taking USDC out of the Arc Testnet yield vault from Ask Arco.
// af-USDC shares are not USDC: they have 9 decimals and their price rises with yield, so every
// amount is converted by the vault contract itself (`previewWithdraw` / `previewRedeem`).

import { formatUnits, parseUnits, type Address } from 'viem'
import {
  POOL_CONTRACTS,
  POOL_DEFAULT_SLIPPAGE_BPS,
  POOL_VERSION_V4,
  YIELD_VAULT_ABI,
  poolMinOut,
  poolSlippageBps,
} from '../../config/poolsConfig.js'
import { ARC_GAS_LIMITS, type SpeedTier } from '../../config/feeTiers.js'
import { isDraftDecimal } from '../../utils/copilotAmount.js'
import { getResilientPublicClient } from '../rpc/index.js'
import { calculateArcGasCostFromFee, getDynamicArcGasOptions } from '../arcGasService.js'

export const VAULT_POOL_ID = 'usdc-yield-vault'
export const VAULT_POOL_NAME = 'USDC Yield Vault'
export const VAULT_SHARE_SYMBOL = 'af-USDC'
export const VAULT_SHARE_DECIMALS = 9
const USDC_DECIMALS = 6

export type VaultWithdrawMode = 'percent' | 'usdc' | 'shares'

export interface VaultWithdrawQuoteInput {
  walletAddress?: string
  withdrawMode: VaultWithdrawMode
  /** 1-100 for `percent`; a decimal string of USDC or af-USDC otherwise. */
  withdrawValue: string
  slippageBps?: number
  speedTier?: SpeedTier
}

export interface VaultWithdrawQuote {
  amount: number
  amountDecimal: string
  sharesDecimal: string
  sharesRaw: string
  minAssets: string
  minAssetsRaw: string
  positionUsdc: string
  withdrawPercent: number
  slippageBps: number
  estimatedFeeUsdc?: string
  feeEstimateSource?: string
}

export type VaultWithdrawQuoteResult = { ok: true; quote: VaultWithdrawQuote } | { ok: false; error: string }

const refuse = (title: string, detail: string): VaultWithdrawQuoteResult => ({
  ok: false,
  error: `<strong>${title}</strong>\n\n${detail}`,
})

function readVault(functionName: 'balanceOf' | 'previewRedeem' | 'previewWithdraw', arg: Address | bigint): Promise<bigint> {
  return getResilientPublicClient('Arc_Testnet').readContract({
    address: POOL_CONTRACTS.YIELD_VAULT,
    abi: YIELD_VAULT_ABI,
    functionName,
    args: [arg],
  } as any) as Promise<bigint>
}

export const readVaultShares = (owner: string) => readVault('balanceOf', owner as Address)
export const previewVaultRedeem = (shares: bigint) => readVault('previewRedeem', shares)

export async function getCopilotVaultWithdrawQuote(input: VaultWithdrawQuoteInput): Promise<VaultWithdrawQuoteResult> {
  const { walletAddress, withdrawMode, withdrawValue } = input
  if (!walletAddress || !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) {
    return refuse('Connect your wallet first / Önce cüzdanınızı bağlayın.', 'I need your Arc wallet to read your vault position on-chain.')
  }
  if (!POOL_VERSION_V4) {
    return refuse('Vault withdrawal unavailable in chat.', 'This vault version has no minimum-received guard. Use the <strong>Pools</strong> tab.')
  }

  let shares: bigint
  let assets: bigint
  let balance: bigint
  let position: bigint
  try {
    balance = await readVaultShares(walletAddress)
    if (balance <= 0n) {
      return refuse('No vault position / Vault pozisyonu yok.', 'This wallet holds 0 af-USDC in the yield vault, so there is nothing to withdraw.')
    }
    position = await previewVaultRedeem(balance)

    if (withdrawMode === 'percent') {
      const percent = Number(withdrawValue)
      if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
        return refuse('Invalid percentage / Geçersiz yüzde.', 'Choose a percentage above 0% and up to 100%.')
      }
      shares = percent === 100 ? balance : (balance * BigInt(Math.round(percent * 100))) / 10_000n
    } else {
      if (!isDraftDecimal(withdrawValue)) {
        return refuse('Invalid amount / Geçersiz tutar.', 'Write a plain number, e.g. 12.5.')
      }
      const requested = parseUnits(withdrawValue, withdrawMode === 'usdc' ? USDC_DECIMALS : VAULT_SHARE_DECIMALS)
      const available = withdrawMode === 'usdc' ? position : balance
      if (requested > available) {
        const [have, unit] = withdrawMode === 'usdc'
          ? [formatUnits(position, USDC_DECIMALS), 'USDC']
          : [formatUnits(balance, VAULT_SHARE_DECIMALS), VAULT_SHARE_SYMBOL]
        return refuse(
          'Insufficient vault balance / Vault bakiyesi yetersiz.',
          `Your position is <strong>${have} ${unit}</strong>, but you asked for ${withdrawValue} ${unit}. To take everything out, say <strong>"withdraw 100% from vault"</strong>.`
        )
      }
      shares = withdrawMode === 'shares' ? requested : requested > 0n ? await readVault('previewWithdraw', requested) : 0n
      // The vault rounds shares up, which can overshoot a full exit by one unit.
      if (shares > balance) shares = balance
    }
    assets = shares > 0n ? await previewVaultRedeem(shares) : 0n
  } catch (error) {
    console.warn('[copilotVaultWithdrawQuote] Vault position could not be read:', error)
    return refuse('Vault position unavailable / Vault pozisyonu okunamadı.', 'No transaction was prepared. Please try again in a moment.')
  }

  const slippageBps = input.slippageBps ? poolSlippageBps(input.slippageBps / 100) : POOL_DEFAULT_SLIPPAGE_BPS
  const minAssets = poolMinOut(assets, slippageBps)
  if (minAssets <= 0n) return refuse('Withdrawal amount too small / Tutar çok küçük.', 'Please choose a larger amount.')

  const quote: VaultWithdrawQuote = {
    amount: Number(formatUnits(assets, USDC_DECIMALS)),
    amountDecimal: formatUnits(assets, USDC_DECIMALS),
    sharesDecimal: formatUnits(shares, VAULT_SHARE_DECIMALS),
    sharesRaw: shares.toString(),
    minAssets: formatUnits(minAssets, USDC_DECIMALS),
    minAssetsRaw: minAssets.toString(),
    positionUsdc: formatUnits(position, USDC_DECIMALS),
    withdrawPercent: shares === balance ? 100 : Number((shares * 10_000n) / balance) / 100,
    slippageBps,
  }
  try {
    const gasLimit = ARC_GAS_LIMITS.contractInteraction
    const gas = await getDynamicArcGasOptions(undefined, input.speedTier || 'fast', gasLimit)
    quote.estimatedFeeUsdc = calculateArcGasCostFromFee(gasLimit, gas.maxFeePerGas)
    quote.feeEstimateSource = gas.source
  } catch (error) {
    console.warn('[copilotVaultWithdrawQuote] Network fee estimate unavailable; the card says so:', error)
  }
  return { ok: true, quote }
}

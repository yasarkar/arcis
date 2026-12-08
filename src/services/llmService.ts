// src/services/llmService.ts
// Intelligent LLM Intent Engine & Tool Calling for Arcis AI Copilot
// Supports Multi-Provider LLMs (OpenRouter) with seamless, zero-latency Local NLP Fallback

import type { CopilotActionPayload, CopilotMessage } from '../types/marketplace.js'
import { arcTestnet } from '../config/arcChain.js'
import { ARC_GAS_LIMITS, calculateArcGasCostUsdc } from '../config/feeTiers.js'
import {
  getLiveTokenPrices,
  type TokenPriceMap,
} from './tokenPriceService.js'
import {
  getLivePortfolioSnapshot,
  formatPortfolioForPrompt,
  type PortfolioSnapshot,
} from './portfolioContextService.js'
import { availableTokenBalance } from '../utils/portfolioPrompt.js'
// ARC-025: one owner for the scoped "prepare fully specified commands, never refuse" policy.
import { COPILOT_EXECUTION_POLICY } from '../utils/copilotExecutionPolicy.js'
import { DEFAULT_COPILOT_SLIPPAGE, STORAGE_KEYS } from '../config/constants.js'
import {
  canonicalCopilotTokenSymbol,
  mentionsCirBtc,
  isUnsupportedCopilotToken,
  isSupportedCopilotSendToken,
  isValidEvmAddress,
  isZeroAddress,
  validateSendAmount,
  detectNonUsdcBridgeToken,
  unsupportedBridgeTokenGuidance,
} from '../config/copilotTokens.js'
import { getSwapEstimate } from './swapService.js'
import { calculateArcGasCostFromFee, getDynamicArcGasOptions } from './arcGasService.js'
import type { SwapQuoteResult } from '../types/swap.js'
import { parseCopilotPromptAmount, numberToExactDecimal } from '../utils/copilotAmount.js'
import { classifyCopilotIntent, copilotInstructionText, extractCopilotMemo, latestEditableCopilotDraft } from '../utils/copilotIntent.js'
import { copilotSlippageBps, swapPercentToBps } from '../utils/swapSlippage.js'
import {
  findCopilotLpPoolByPair,
  getCopilotLpPoolById,
  parseCopilotLpAmounts,
  parseCopilotLpRemoveAmount,
  resolveCopilotLpPoolFromPrompt,
  supportedLpPoolsListText,
} from '../utils/copilotPoolParser.js'
import { getCopilotLpQuote } from './copilot/copilotLpQuote.js'
import {
  formatActiveLpPositionsLines,
  getCopilotLpRemoveQuote,
  scanActiveCopilotLpPositions,
} from './copilot/copilotLpRemoveQuote.js'
import { scanClaimableCopilotFees } from './copilot/copilotClaimQuote.js'
import { walletSettingsService } from './walletSettingsService.js'
export { DEFAULT_COPILOT_SLIPPAGE }

export interface LLMResult {
  message: string
  actionPayload?: CopilotActionPayload
  source: string
  executionTimeMs: number
}

/** Returns a live network fee; missing RPC quotes are explicitly shown as unavailable. */
function transferFeeFor(tokenSymbol: string, liveMaxFeePerGas?: bigint, hasMemo: boolean = false): string {
  // On Arc Testnet, native USDC value transfers consume 21k gas, while ERC-20 tokens
  // (EURC, cirBTC, WETH) consume ~65k gas, and memo smart contract calls consume ~75k gas.
  const isNativeUsdc = tokenSymbol.toUpperCase() === 'USDC'
  const gasLimit = hasMemo
    ? ARC_GAS_LIMITS.memoTransfer
    : isNativeUsdc
      ? ARC_GAS_LIMITS.nativeTransfer
      : ARC_GAS_LIMITS.erc20Transfer
  return liveMaxFeePerGas
    ? calculateArcGasCostFromFee(gasLimit, liveMaxFeePerGas)
    : calculateArcGasCostUsdc(gasLimit, 'fast')
}

function isKnownCopilotToken(value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim()) return false
  const token = value.toLowerCase().replace(/[\s_-]/g, '')
  return ['usdc', 'usd', 'dolar', 'eurc', 'eur', 'euro', 'weth', 'eth', 'ethereum', 'cirbtc', 'circlebtc', 'circlebitcoin', 'circlewrappedbitcoin', 'wbtc', 'btc', 'bitcoin', 'wrappedbitcoin', 'afusdc', 'vault'].includes(token)
}

const COPILOT_TOKEN_PATTERN = String.raw`\b(?:circle[- ]?(?:wrapped[- ]?)?(?:btc|bitcoin)|af-usdc|usdc|eurc|weth|ethereum|wbtc|cirbtc|afusdc|dolar|euro|bitcoin|usd|eur|eth|btc)\b`

function unsupportedBtcGuidance(): { message: string } {
  return {
    message: `<strong>WBTC is not available on Arc Testnet.</strong>\n\nArc's Bitcoin asset is <strong>cirBTC</strong> (Circle Wrapped Bitcoin). Try again with cirBTC — e.g. "send 0.0001 cirBTC to 0x...".`,
  }
}

async function resolveLiveMaxFeePerGas(gasLimit: bigint = ARC_GAS_LIMITS.nativeTransfer): Promise<bigint | undefined> {
  try {
    const gas = await getDynamicArcGasOptions(undefined, 'fast', gasLimit)
    return gas.isDynamic ? gas.maxFeePerGas : undefined
  } catch {
    return undefined
  }
}

export function extractSlippageFromPrompt(
  prompt: string,
  fallbackSlippage: number = DEFAULT_COPILOT_SLIPPAGE
): number {
  const instruction = copilotInstructionText(prompt)
  const match =
    instruction.match(/(?:slippage|kayma|tolerance|tolerans|slip)\s*(?:of|is|to|:|=)?\s*%?\s*([^\s%]+)\s*%?/i) ||
    instruction.match(/([^\s%]+)\s*%\s*(?:slippage|kayma|tolerance|tolerans|slip)/i) ||
    instruction.match(/%\s*([^\s%]+)\s*(?:slippage|kayma|tolerance|tolerans|slip)/i)
  if (match) return swapPercentToBps(match[1]) / 100
  if (/\b(?:slippage|kayma|tolerance|tolerans|slip)\b/i.test(instruction)) throw new Error('Please specify an explicit slippage percentage / Açık bir tolerans yüzdesi belirtin.')
  return fallbackSlippage
}

function resolveChainName(name: string): string {
  const n = (name || '').toLowerCase().trim()
  if (n.includes('base')) return 'Base Sepolia'
  if (n.includes('arbitrum') || n.includes('arb')) return 'Arbitrum Sepolia'
  if (n.includes('sepolia') || n.includes('eth') || n.includes('ethereum')) return 'Ethereum Sepolia'
  if (n.includes('solana') || n.includes('sol')) return 'Solana Devnet'
  if (n.includes('polygon') || n.includes('amoy')) return 'Polygon Amoy'
  if (n.includes('optimism') || n.includes('op')) return 'Optimism Sepolia'
  if (n.includes('avalanche') || n.includes('fuji') || n.includes('avax')) return 'Avalanche Fuji'
  if (n.includes('hyperevm')) return 'HyperEVM Testnet'
  if (n.includes('sei')) return 'Sei Testnet'
  if (n.includes('sonic')) return 'Sonic Testnet'
  if (n.includes('unichain')) return 'Unichain Sepolia'
  if (n.includes('world')) return 'World Chain Sepolia'
  if (n.includes('arc')) return 'Arc Testnet'
  return name.trim() || 'Arc Testnet'
}

export function extractSwapTokens(prompt: string): { fromTok: string; toTok: string } {
  const p = (prompt || '').toLowerCase()
  const normTok = (tok: string): string => canonicalCopilotTokenSymbol(tok)
  const tokRegex = COPILOT_TOKEN_PATTERN
  const fromToMatch = p.match(new RegExp(`from\\s+(${tokRegex})\\s+to\\s+(${tokRegex})`, 'i'))
  if (fromToMatch) return { fromTok: normTok(fromToMatch[1]), toTok: normTok(fromToMatch[2]) }
  const arrowMatch = p.match(new RegExp(`(${tokRegex})\\s*(?:->|➔|=>)\\s*(${tokRegex})`, 'i'))
  if (arrowMatch) return { fromTok: normTok(arrowMatch[1]), toTok: normTok(arrowMatch[2]) }
  const toMatch = p.match(new RegExp(`(${tokRegex})\\s+to\\s+(${tokRegex})`, 'i'))
  if (toMatch) return { fromTok: normTok(toMatch[1]), toTok: normTok(toMatch[2]) }
  const trVeripAlMatch = p.match(new RegExp(`(${tokRegex})\\s*(?:verip|ile|karşılığı|karsiligi)\\s*(${tokRegex})\\s*(?:al|almak|çevir|cevir|takas)`, 'i'))
  if (trVeripAlMatch) return { fromTok: normTok(trVeripAlMatch[1]), toTok: normTok(trVeripAlMatch[2]) }
  const trCevirMatch = p.match(new RegExp(`(${tokRegex})(?:'i|'yi|'ı|'yı|i|yi|ı|yı)\\s+(${tokRegex})(?:'e|'a|'ye|'ya|e|a|ye|ya|\\s+yap|\\s+çevir|\\s+cevir)`, 'i'))
  if (trCevirMatch) return { fromTok: normTok(trCevirMatch[1]), toTok: normTok(trCevirMatch[2]) }
  const buyMatch = p.match(new RegExp(`(?:buy|al|almak|satın\\s+al)\\s+(${tokRegex})|(${tokRegex})\\s+(?:al|almak|satın\\s+al)`, 'i'))
  if (buyMatch) {
    const target = normTok(buyMatch[1] || buyMatch[2])
    if (target !== 'USDC') return { fromTok: 'USDC', toTok: target }
  }
  const sellMatch = p.match(new RegExp(`(?:sell|sat|satmak)\\s+(${tokRegex})|(${tokRegex})\\s+(?:sat|satmak)`, 'i'))
  if (sellMatch) {
    const source = normTok(sellMatch[1] || sellMatch[2])
    if (source !== 'USDC') return { fromTok: source, toTok: 'USDC' }
  }
  const turkishMatch = p.match(new RegExp(`(${tokRegex})(?:'|’)?(?:den|dan|ten|tan)?\\s+(?:ile\\s+)?(${tokRegex})(?:'|’)?(?:ye|ya|e|a)?`, 'i'))
  if (turkishMatch) return { fromTok: normTok(turkishMatch[1]), toTok: normTok(turkishMatch[2]) }
  const allTokens = p.match(new RegExp(tokRegex, 'gi')) || []
  const canon = allTokens.map(normTok)
  const unique = [...new Set(canon)]
  if (unique.some((token) => token === 'WBTC')) return { fromTok: 'USDC', toTok: 'WBTC' }
  if (unique.length >= 2) return { fromTok: unique[0], toTok: unique[1] }

  const singleToken = unique[0]
  if (singleToken && singleToken !== 'USDC') {
    const isBuy = /\b(?:buy|al|almak|satın al)\b/i.test(p) || /\b(?:to|for)\s+(?:weth|eth|eurc|euro|cirbtc)\b/i.test(p)
    const isSell = /\b(?:sell|sat|satmak)\b/i.test(p)
    if (isBuy) return { fromTok: 'USDC', toTok: singleToken }
    if (isSell) return { fromTok: singleToken, toTok: 'USDC' }
  }
  return { fromTok: 'USDC', toTok: 'EURC' }
}

export function getOpenRouterApiKey(): string {
  if (typeof window === 'undefined') return ''
  return localStorage.getItem(STORAGE_KEYS.OPENROUTER_API_KEY)?.trim() || ''
}

export function setOpenRouterApiKey(key: string): void {
  if (typeof window === 'undefined') return
  const normalizedKey = key.trim()
  if (normalizedKey) localStorage.setItem(STORAGE_KEYS.OPENROUTER_API_KEY, normalizedKey)
  else localStorage.removeItem(STORAGE_KEYS.OPENROUTER_API_KEY)
}

export function isExplicitTransactionCommand(prompt: string): boolean {
  if (!prompt) return false
  const intent = classifyCopilotIntent(prompt)
  if (intent.kind !== 'command') return false
  if (intent.action === 'claim_fees') return true
  if (intent.action === 'lp_remove') return true
  const instruction = copilotInstructionText(prompt)
  const hasAddress = /0x[a-fA-F0-9]{40}/i.test(instruction)
  const amount = parseCopilotPromptAmount(instruction)
  return intent.action === 'send' ? hasAddress || amount.status !== 'missing' : amount.status !== 'missing'
}

function ensureActionableTransactionResult(
  result: { message: string; actionPayload?: CopilotActionPayload },
  userPrompt: string,
  walletAddress?: string,
  livePrices?: TokenPriceMap,
  chatHistory?: CopilotMessage[],
  portfolio?: PortfolioSnapshot,
  liveMaxFeePerGas?: bigint
): { message: string; actionPayload?: CopilotActionPayload } {
  if (result.actionPayload || !isExplicitTransactionCommand(userPrompt)) return result
  const local = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, chatHistory, portfolio, liveMaxFeePerGas)
  return local.actionPayload ? { message: local.message, actionPayload: local.actionPayload } : result
}

export async function queryArcisLLM(
  userPrompt: string,
  walletAddress?: string,
  chatHistory?: CopilotMessage[],
  portfolioSnapshot?: PortfolioSnapshot,
  signal?: AbortSignal,
  networkMode: 'testnet' | 'mainnet' = 'testnet'
): Promise<LLMResult> {
  const startTime = Date.now()
  const isMainnetMode = networkMode === 'mainnet'
  const intent = classifyCopilotIntent(userPrompt)
  if ('message' in intent) return { message: intent.message, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  if (intent.kind === 'correction' && !isMainnetMode) {
    const local = parseLocalIntentFallback(userPrompt, walletAddress, undefined, chatHistory, portfolioSnapshot)
    const quoted = await attachLiveQuote(local, walletAddress, portfolioSnapshot)
    return { ...quoted, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  }
  const promptAmount = parseCopilotPromptAmount(userPrompt)
  if (!isMainnetMode && (promptAmount.status === 'ambiguous' || promptAmount.status === 'invalid')) {
    return { message: promptAmount.message, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  }
  const customApiKey = getOpenRouterApiKey()
  const [livePrices, fetchedPortfolio, liveMaxFeePerGas] = await Promise.all([
    getLiveTokenPrices(),
    isMainnetMode
      ? Promise.resolve(portfolioSnapshot)
      : (portfolioSnapshot ? Promise.resolve(portfolioSnapshot) : getLivePortfolioSnapshot(walletAddress)),
    !isMainnetMode && isExplicitTransactionCommand(userPrompt) ? resolveLiveMaxFeePerGas() : Promise.resolve(undefined),
  ])
  // In testnet mode fetchedPortfolio is always defined; mainnet returns before reaching testnet helpers.
  const portfolio = fetchedPortfolio as PortfolioSnapshot

  if (signal?.aborted) {
    const abortErr = new Error('Copilot request aborted')
    abortErr.name = 'AbortError'
    throw abortErr
  }

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (customApiKey) headers.Authorization = `Bearer ${customApiKey}`
    let res = await fetch('/api/copilot', {
      method: 'POST', headers,
      ...(signal ? { signal } : {}),
      body: JSON.stringify({ userPrompt, walletAddress, livePrices, chatHistory, portfolio, networkMode }),
    })
    // If the BYOK credential is rejected, retry through the server-owned key.
    if (!res.ok && customApiKey && !signal?.aborted) {
      res = await fetch('/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        ...(signal ? { signal } : {}),
        body: JSON.stringify({ userPrompt, walletAddress, livePrices, chatHistory, portfolio, networkMode }),
      })
    }
    if (res.ok) {
      const data = await res.json()
      if (data.success && data.message) {
        if (isMainnetMode) {
          return {
            message: data.message,
            actionPayload: undefined,
            source: (data.source || 'ai-copilot') as any,
            executionTimeMs: Date.now() - startTime,
          }
        }
        const safeResult = await quoteResult(
          { message: data.message, actionPayload: data.actionPayload }, userPrompt, walletAddress,
          livePrices, chatHistory, portfolio, liveMaxFeePerGas
        )
        return { ...safeResult, source: (data.source || 'ai-copilot') as any, executionTimeMs: Date.now() - startTime }
      }
    } else if (!isMainnetMode) {
      const data = await res.json().catch(() => ({}))
      if (customApiKey && !data.fallbackToLocal && !signal?.aborted) {
        try {
          const llmResult = await callCopilotLLM(userPrompt, customApiKey, walletAddress, livePrices, chatHistory, portfolio)
          const safeResult = await quoteResult(
            llmResult, userPrompt, walletAddress, livePrices, chatHistory, portfolio, liveMaxFeePerGas
          )
          return { ...safeResult, source: 'byok-llm', executionTimeMs: Date.now() - startTime }
        } catch (directErr) {
          console.warn('Direct BYOK LLM call failed:', directErr)
        }
      }
    }
  } catch (err: any) {
    if (signal?.aborted || err?.name === 'AbortError') {
      throw err
    }
    console.warn('Backend /api/copilot call failed, falling back to local NLP engine:', err)
  }

  if (isMainnetMode) {
    return {
      message:
        '<strong>Mainnet Advisory Mode</strong><br/><br/>Ask Arco is currently in read-only advisory mode on Mainnet to protect live funds. Execute real transactions directly from the <strong>Swap</strong>, <strong>Bridge</strong>, <strong>Send</strong>, <strong>Unified Balance</strong>, or <strong>Pools (Earn / Borrow)</strong> tabs — or switch to <strong>Testnet</strong> in the header for autonomous Copilot execution.',
      actionPayload: undefined,
      source: 'local-nlp',
      executionTimeMs: Date.now() - startTime,
    }
  }

  const localResult = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, chatHistory, portfolio, liveMaxFeePerGas)
  const quotedResult = await quoteResult(
    localResult, userPrompt, walletAddress, livePrices, chatHistory, portfolio, liveMaxFeePerGas
  )
  return { ...quotedResult, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
}

async function quoteResult<T extends { message: string; actionPayload?: CopilotActionPayload }>(
  result: T,
  userPrompt: string,
  walletAddress: string | undefined,
  livePrices: TokenPriceMap,
  chatHistory: CopilotMessage[] | undefined,
  portfolio: PortfolioSnapshot,
  liveMaxFeePerGas: bigint | undefined
): Promise<T> {
  // For clear transaction commands, local parsing is the authority for user-specified parameters.
  // The model may help with natural language, but must not alter amount, token, or recipient.
  const intent = classifyCopilotIntent(userPrompt)
  const isStrategyRecommendation =
    result.actionPayload?.type === 'interactive_deposit' &&
    /(?:portf[oö]y|strateg|stratej|optimal|analiz|analyze|yield strategy)/i.test(userPrompt)
  const authoritativeResult = intent.kind === 'command' || intent.kind === 'correction'
    ? parseLocalIntentFallback(userPrompt, walletAddress, livePrices, chatHistory, portfolio, liveMaxFeePerGas)
    : isStrategyRecommendation
      ? result
      : { message: result.message, actionPayload: undefined }
  const actionable = ensureActionableTransactionResult(
    authoritativeResult, userPrompt, walletAddress, livePrices, chatHistory, portfolio, liveMaxFeePerGas
  )
  const promptAmount = parseCopilotPromptAmount(userPrompt)
  const payload = actionable.actionPayload
  const amountBound = promptAmount.status === 'valid' && payload &&
    ['interactive_send', 'send', 'interactive_swap', 'trade', 'interactive_deposit', 'interactive_bridge', 'bridge'].includes(payload.type)
    ? { ...actionable, actionPayload: { ...payload, data: { ...payload.data, amount: promptAmount.amount, amountDecimal: promptAmount.decimal } } }
    : actionable
  const quoted = await attachLiveQuote(amountBound, walletAddress, portfolio)
  return {
    ...result,
    message: quoted.message,
    actionPayload: quoted.actionPayload,
  } as T
}

export async function attachLiveQuote<T extends { message: string; actionPayload?: CopilotActionPayload }>(
  result: T,
  walletAddress?: string,
  portfolio?: PortfolioSnapshot
): Promise<T> {
  const payload = result.actionPayload
  if (payload && ['interactive_send', 'send', 'interactive_swap', 'trade', 'interactive_deposit', 'interactive_bridge', 'bridge'].includes(payload.type)) {
    const token = payload.type === 'interactive_swap' || payload.type === 'trade'
      ? String(payload.data?.fromToken || 'USDC')
      : String(payload.data?.tokenSymbol || 'USDC')
    const check = validateSendAmount(payload.data?.amount, token)
    if (!check.ok) return { ...result, message: `<strong>Invalid amount / Geçersiz tutar.</strong>\n\n${check.error}`, actionPayload: undefined }
  }
  const isSwap = payload?.type === 'interactive_swap' || payload?.type === 'trade'
  const isSend = payload?.type === 'interactive_send' || payload?.type === 'send'
  const isBridge = payload?.type === 'interactive_bridge' || payload?.type === 'bridge'
  const isLpDeposit = payload?.type === 'interactive_lp_deposit'
  const isLpRemove = payload?.type === 'interactive_lp_remove'
  const isClaimFees = payload?.type === 'interactive_claim_fees'
  if (isLpRemove && payload?.data) {
    const remData = payload.data
    const pool = getCopilotLpPoolById(remData.poolId)
    if (!pool) {
      if (walletAddress) {
        const active = await scanActiveCopilotLpPositions(walletAddress)
        if (active.length > 0) {
          return {
            ...result,
            message: `<strong>Specify a liquidity pool / Likidite havuzu belirtin.</strong>\n\n<strong>Your active LP positions:</strong>\n${formatActiveLpPositionsLines(active)}\n\nExample: <strong>"Remove 50% LP from ${active[0].poolName} pool"</strong>.`,
            actionPayload: undefined,
          }
        }
        return {
          ...result,
          message: '<strong>No active LP positions found.</strong>\n\nYou currently hold 0 LP tokens across Arc AMM pools.',
          actionPayload: undefined,
        }
      }
      return {
        ...result,
        message: `<strong>Specify a liquidity pool / Likidite havuzu belirtin.</strong>\n\nSupported pools: ${supportedLpPoolsListText()}.`,
        actionPayload: undefined,
      }
    }
    const defaultSlippage = walletSettingsService.getCopilotSlippage(walletAddress)
    const defaultSpeedTier = walletSettingsService.getCopilotSpeedTier(walletAddress)
    let remSlippageBps: number
    try {
      remSlippageBps =
        typeof remData.slippageBps === 'number' && Number.isFinite(remData.slippageBps)
          ? remData.slippageBps
          : swapPercentToBps(typeof remData.slippage === 'number' ? remData.slippage : defaultSlippage)
    } catch (error) {
      return { ...result, message: String((error as Error).message), actionPayload: undefined }
    }
    const removeMode: 'percent' | 'lp' | 'usd' =
      remData.removeMode === 'lp' ? 'lp' : remData.removeMode === 'usd' ? 'usd' : 'percent'
    const quoteRes = await getCopilotLpRemoveQuote({
      walletAddress: walletAddress || '',
      pool,
      removeMode,
      removePercent: typeof remData.removePercent === 'number' ? remData.removePercent : undefined,
      lpAmount: typeof remData.lpAmount === 'number' ? remData.lpAmount : undefined,
      lpAmountDecimal: typeof remData.lpAmountDecimal === 'string' ? remData.lpAmountDecimal : undefined,
      usdAmount: typeof remData.usdAmount === 'number' ? remData.usdAmount : undefined,
      slippageBps: remSlippageBps,
      speedTier: defaultSpeedTier,
    })
    if (!quoteRes.ok) {
      return { ...result, message: quoteRes.error, actionPayload: undefined }
    }
    const q = quoteRes.quote
    const tokenASym = pool.tokens[0].symbol
    const tokenBSym = pool.tokens[1].symbol
    const nextRemPayload: CopilotActionPayload = {
      ...payload,
      title: `📤 Remove ${q.removePercent >= 99.99 ? '100%' : `${q.removePercent}%`} LP from ${pool.name}`,
      data: {
        ...remData,
        poolId: pool.id,
        poolName: pool.name,
        poolAddress: pool.contractAddress,
        tokenA: tokenASym,
        tokenB: tokenBSym,
        lpTokenSymbol: pool.lpTokenSymbol || `af-${tokenASym}-${tokenBSym}`,
        removeMode: q.removeMode,
        removePercent: q.removePercent,
        lpAmount: q.lpAmount,
        lpAmountDecimal: q.lpAmountDecimal,
        lpAmountRaw: q.lpAmountRaw,
        userLpBalanceDecimal: q.userLpBalanceDecimal,
        estimatedOutA: q.estimatedOutA,
        estimatedOutB: q.estimatedOutB,
        minOutA: q.minOutA,
        minOutB: q.minOutB,
        minOutARaw: q.minOutARaw,
        minOutBRaw: q.minOutBRaw,
        estimatedWithdrawUsd: q.estimatedWithdrawUsd,
        slippage: undefined,
        slippageBps: q.slippageBps,
        estimatedFeeUsdc: q.estimatedFeeUsdc,
        feeEstimateSource: q.feeEstimateSource,
      },
    }
    return { ...result, actionPayload: nextRemPayload }
  }
  if (isClaimFees && payload?.data) {
    const claimData = payload.data
    const defaultSpeedTier = walletSettingsService.getCopilotSpeedTier(walletAddress)
    const targetPoolId = claimData.claimScope === 'single' && typeof claimData.poolId === 'string'
      ? claimData.poolId
      : undefined
    const scan = await scanClaimableCopilotFees(walletAddress || '', {
      poolId: targetPoolId,
      speedTier: defaultSpeedTier,
    })
    if (!scan.ok) {
      return { ...result, message: scan.error, actionPayload: undefined }
    }
    const poolCount = scan.pools.length
    const isSingle = poolCount === 1
    const formattedTotal = scan.totalClaimableUsd < 0.0001
      ? '<$0.0001'
      : `$${scan.totalClaimableUsd.toFixed(4)}`
    const nextClaimPayload: CopilotActionPayload = {
      ...payload,
      title: isSingle
        ? `✨ Claim ${scan.pools[0].poolName} Fees (~${formattedTotal})`
        : `✨ Claim All Fees (~${formattedTotal} across ${poolCount} pools)`,
      data: {
        ...claimData,
        claimScope: targetPoolId ? 'single' : 'all',
        ...(targetPoolId && { poolId: targetPoolId, poolName: scan.pools[0]?.poolName }),
        claimPools: scan.pools,
        totalClaimableUsd: scan.totalClaimableUsd,
        estimatedFeeUsdc: scan.estimatedFeeUsdc,
        feeEstimateSource: scan.feeEstimateSource,
      },
    }
    return { ...result, actionPayload: nextClaimPayload }
  }
  if (isBridge) {
    const rawToken = String(payload.data?.tokenSymbol || payload.data?.token || payload.data?.fromToken || '').trim()
    if (rawToken && rawToken.toUpperCase() !== 'USDC') {
      const guidance = unsupportedBridgeTokenGuidance(rawToken)
      return { ...result, message: guidance.message, actionPayload: guidance.actionPayload }
    }
  }
  if (isLpDeposit && payload?.data) {
    const lpData = payload.data
    const pool = getCopilotLpPoolById(lpData.poolId)
    if (!pool) {
      return {
        ...result,
        message: `<strong>Unknown liquidity pool.</strong>\n\nSupported Arc LP pools: ${supportedLpPoolsListText()}.`,
        actionPayload: undefined,
      }
    }
    const defaultSlippage = walletSettingsService.getCopilotSlippage(walletAddress)
    const defaultSpeedTier = walletSettingsService.getCopilotSpeedTier(walletAddress)
    let lpSlippageBps: number
    try {
      lpSlippageBps =
        typeof lpData.slippageBps === 'number' && Number.isFinite(lpData.slippageBps)
          ? lpData.slippageBps
          : swapPercentToBps(typeof lpData.slippage === 'number' ? lpData.slippage : defaultSlippage)
    } catch (error) {
      return { ...result, message: String((error as Error).message), actionPayload: undefined }
    }

    const lpMode: 'zap' | 'dual' = lpData.lpMode === 'zap' ? 'zap' : 'dual'
    const quoteRes = await getCopilotLpQuote({
      pool,
      mode: lpMode,
      amountA: typeof lpData.amountA === 'number' ? lpData.amountA : undefined,
      amountB: typeof lpData.amountB === 'number' ? lpData.amountB : undefined,
      amountADecimal: typeof lpData.amountADecimal === 'string' ? lpData.amountADecimal : undefined,
      amountBDecimal: typeof lpData.amountBDecimal === 'string' ? lpData.amountBDecimal : undefined,
      autoMatchCounter: Boolean(lpData.autoMatchCounter),
      anchorSide: lpData.anchorSide === 'B' ? 'B' : 'A',
      slippageBps: lpSlippageBps,
      speedTier: defaultSpeedTier,
    })

    if (!quoteRes.ok) {
      return { ...result, message: quoteRes.error, actionPayload: undefined }
    }

    const q = quoteRes.quote
    const tokenASym = pool.tokens[0].symbol
    const tokenBSym = pool.tokens[1].symbol

    const availA = availableTokenBalance(portfolio, tokenASym)
    if (availA !== null && q.amountA > availA) {
      return {
        ...result,
        message: `<strong>Insufficient ${tokenASym} balance.</strong><br/><br/>You have ${availA} ${tokenASym} available on Arc Testnet, but this ${pool.name} LP deposit requires ${q.amountADecimal} ${tokenASym}.`,
        actionPayload: undefined,
      }
    }
    if (lpMode === 'dual' && typeof q.amountB === 'number') {
      const availB = availableTokenBalance(portfolio, tokenBSym)
      if (availB !== null && q.amountB > availB) {
        return {
          ...result,
          message: `<strong>Insufficient ${tokenBSym} balance.</strong><br/><br/>You have ${availB} ${tokenBSym} available on Arc Testnet, but this ${pool.name} dual LP deposit requires ${q.amountBDecimal} ${tokenBSym}.`,
          actionPayload: undefined,
        }
      }
    }

    const nextLpPayload: CopilotActionPayload = {
      ...payload,
      title:
        lpMode === 'zap'
          ? `💧 Zap ${q.amountADecimal} USDC into ${pool.name} LP`
          : `💧 Add ${q.amountADecimal} ${tokenASym} + ${q.amountBDecimal} ${tokenBSym} to ${pool.name} LP`,
      data: {
        ...lpData,
        poolId: pool.id,
        poolName: pool.name,
        poolAddress: pool.contractAddress,
        lpMode,
        tokenA: tokenASym,
        tokenB: tokenBSym,
        tokenSymbol: tokenASym,
        amount: q.amountA,
        amountA: q.amountA,
        amountADecimal: q.amountADecimal,
        ...(lpMode === 'dual' && { amountB: q.amountB, amountBDecimal: q.amountBDecimal }),
        autoMatchCounter: Boolean(lpData.autoMatchCounter),
        lpTokenSymbol: pool.lpTokenSymbol || `af-${tokenASym}-${tokenBSym}`,
        estimatedLpOut: q.estimatedLpOut,
        minLpShares: q.minLpShares,
        minLpSharesRaw: q.minLpSharesRaw,
        poolSharePct: q.poolSharePct,
        donationPct: q.donationPct,
        feeTierPercent: pool.feeTierPercent,
        apy: `${pool.apy.toFixed(2)}% ${pool.apyType}`,
        impermanentLossRisk: pool.impermanentLossRisk,
        slippage: undefined,
        slippageBps: q.slippageBps,
        estimatedFeeUsdc: q.estimatedFeeUsdc,
        feeEstimateSource: q.feeEstimateSource,
      },
    }
    return { ...result, actionPayload: nextLpPayload }
  }
  if (!payload || (!isSwap && !isSend)) return result
  const data = payload.data || {}
  const amount = Number(data.amount)
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ...result, message: '<strong>Valid amount required.</strong><br/><br/>Please provide a positive transaction amount.', actionPayload: undefined }
  }
  const fromTokenRaw = String(data.fromToken || '')
  const toTokenRaw = String(data.toToken || '')
  const fromToken = canonicalCopilotTokenSymbol(fromTokenRaw || 'USDC')
  const toToken = canonicalCopilotTokenSymbol(toTokenRaw || 'EURC')
  if (isSwap && (isUnsupportedCopilotToken(fromToken) || isUnsupportedCopilotToken(toToken))) {
    return { ...result, message: unsupportedBtcGuidance().message, actionPayload: undefined }
  }
  if (isSwap && (!isKnownCopilotToken(fromTokenRaw) || !isKnownCopilotToken(toTokenRaw) || fromToken === toToken)) {
    return { ...result, message: '<strong>Valid swap pair required.</strong><br/><br/>Please select two different supported tokens.', actionPayload: undefined }
  }
  if (isSwap) {
    const available = availableTokenBalance(portfolio, fromToken)
    if (available !== null && amount > available) {
      return {
        ...result,
        message: `<strong>Insufficient ${fromToken} balance.</strong><br/><br/>You have ${available} ${fromToken} available on Arc Testnet, but requested to swap ${amount} ${fromToken}.`,
        actionPayload: undefined,
      }
    }
  }
  const sendTokenRaw = String(data.tokenSymbol || data.token || 'USDC')
  const sendToken = canonicalCopilotTokenSymbol(sendTokenRaw)
  if (isSend) {
    const validation = validateSendAmount(amount, sendToken)
    const recipient = String(data.recipient || data.recipientAddress || '')
    if (isUnsupportedCopilotToken(sendToken)) return { ...result, message: unsupportedBtcGuidance().message, actionPayload: undefined }
    if (!isKnownCopilotToken(sendTokenRaw) || !isSupportedCopilotSendToken(sendToken)) {
      return { ...result, message: '<strong>Unsupported transfer token.</strong><br/><br/>Choose USDC, EURC, WETH, or cirBTC.', actionPayload: undefined }
    }
    if (!validation.ok) return { ...result, message: `<strong>Invalid amount.</strong><br/><br/>${validation.error}`, actionPayload: undefined }
    if (!isValidEvmAddress(recipient) || isZeroAddress(recipient)) {
      return { ...result, message: '<strong>Valid recipient required.</strong><br/><br/>Please provide a non-zero 20-byte Arc wallet address.', actionPayload: undefined }
    }
    if (walletAddress && recipient.toLowerCase() === walletAddress.toLowerCase()) {
      return { ...result, message: '<strong>Invalid recipient.</strong><br/><br/>That is your own wallet address — the transfer would be a no-op.', actionPayload: undefined }
    }
    const available = availableTokenBalance(portfolio, sendToken)
    if (available !== null && validation.normalized! > available) {
      return { ...result, message: `<strong>Insufficient balance.</strong><br/><br/>You have ${available} ${sendToken} available on Arc Testnet.`, actionPayload: undefined }
    }
  }

  const defaultSlippage = walletSettingsService.getCopilotSlippage(walletAddress)
  const defaultSpeedTier = walletSettingsService.getCopilotSpeedTier(walletAddress)

  let slippageBps: number | undefined
  try {
    if (isSwap) slippageBps = copilotSlippageBps(data, defaultSlippage)
  } catch (error) {
    return { ...result, message: String((error as Error).message), actionPayload: undefined }
  }

  let quote: SwapQuoteResult | undefined
  if (isSwap) {
    try {
      quote = await getSwapEstimate({
        fromChain: 'Arc_Testnet', tokenIn: fromToken, tokenOut: toToken, amountIn: numberToExactDecimal(amount)!,
        recipientAddress: walletAddress,
        slippageBps,
      })
      if (!Number.isFinite(Number(quote.estimatedOutput)) || Number(quote.estimatedOutput) <= 0 ||
        !Number.isFinite(Number(quote.stopLimit)) || Number(quote.stopLimit) <= 0 || Number(quote.stopLimit) > Number(quote.estimatedOutput)) quote = undefined
    } catch (error) {
      console.warn('[llmService] Live swap quote unavailable:', error)
    }
  }

  const hasMemo = Boolean(data.memo && String(data.memo).trim().length > 0)
  // Native USDC on Arc is the gas asset: a plain USDC transfer costs 21k gas like a value send,
  // while ERC-20 tokens (EURC, cirBTC, WETH) cost ~65k and memo contract calls ~75k. Quoting
  // native USDC sends at the ERC-20 limit inflated the preview fee ~3x vs the actual ArcScan fee.
  const isNativeUsdcSend = isSend && sendToken.toUpperCase() === 'USDC'
  const gasLimit = isSend
    ? hasMemo
      ? ARC_GAS_LIMITS.memoTransfer
      : isNativeUsdcSend
        ? ARC_GAS_LIMITS.nativeTransfer
        : ARC_GAS_LIMITS.erc20Transfer
    : ARC_GAS_LIMITS.contractInteraction
  let estimatedFeeUsdc: string | undefined
  let feeEstimateSource: string | undefined
  try {
    const gas = await getDynamicArcGasOptions(undefined, defaultSpeedTier, gasLimit)
    estimatedFeeUsdc = calculateArcGasCostFromFee(gasLimit, gas.maxFeePerGas)
    feeEstimateSource = gas.source
  } catch (error) {
    console.warn('[llmService] Live network fee unavailable:', error)
  }

  const estimatedOut = quote?.estimatedOutput
  const minReceived = quote?.stopLimit
  const rate = quote ? Number(quote.rate) : undefined
  const nextPayload: CopilotActionPayload = {
    ...payload,
    ...(isSwap && { title: `🔄 Confirm Swap: ${amount} ${fromToken}${estimatedOut === undefined ? '' : ` ➔ ${estimatedOut} ${toToken}`}` }),
    data: { ...data, ...(isSwap && { slippage: undefined, slippageBps, estimatedOut, minReceived, rate }), estimatedFeeUsdc, feeEstimateSource },
  }

  // Structured details live in the action payload (rendered by the action card and the
  // corporate success receipt); the assistant message stays a short lead-in sentence
  // so the user never sees the same data twice.
  return { ...result, actionPayload: nextPayload }
}

export const queryArcoLLM = queryArcisLLM

async function callCopilotLLM(
  userPrompt: string,
  apiKey: string,
  walletAddress?: string,
  livePrices?: TokenPriceMap,
  chatHistory?: CopilotMessage[],
  portfolio?: PortfolioSnapshot
): Promise<{ message: string; actionPayload?: CopilotActionPayload }> {
  const prices = livePrices || (await getLiveTokenPrices())
  const port = portfolio || (await getLivePortfolioSnapshot(walletAddress))
  const portfolioText = formatPortfolioForPrompt(port)
  const systemPrompt = `You are Arco, the ultra-smart autonomous AI Copilot & Chief DeFi Strategist of Arcis Protocol on Arc Testnet blockchain (Chain ID: ${arcTestnet.id}).
Arcis features:
- Gas Currency: ${arcTestnet.nativeCurrency.symbol} (no ETH needed; network fees are paid in USDC at the live Arc base fee)
- Speed: <500ms deterministic sub-second finality
- Supported Tokens: USDC, EURC, WETH, cirBTC, af-USDC (there is NO WBTC on Arc Testnet — never use WBTC; the Bitcoin asset is cirBTC)
- Real-Yield Vault (af-USDC): 8.42% APY compound real yield (single-asset USDC)
- AMM Liquidity Pools (6 live pools):
  • USDC/EURC (StableSwap 0.12%, Zap + Dual), USDC/cirBTC (0.25%, Zap + Dual), USDC/WETH (0.30%, Zap + Dual)
  • EURC/WETH (0.30%, Dual only), EURC/cirBTC (0.25%, Dual only), cirBTC/WETH (0.30%, Dual only)
  • 1-Click Zap is USDC-only on the 3 USDC-paired pools; cross-pair pools require Dual-Asset liquidity (auto-matched from live pool reserves when one token amount is given).
- Circle Gateway: Instant cross-chain unified balance across Ethereum, Base, Arbitrum, Solana, Polygon
- Live Real-Time Market Prices: 1 EURC ≈ ${prices.EURC || 1.08} USDC, 1 WETH ≈ ${prices.WETH || 2650} USDC, 1 cirBTC ≈ ${prices.CIRBTC || prices.WBTC || 63000} USDC

${portfolioText}

CHIEF DEFI STRATEGIST & PORTFOLIO RULES:
- You act as the user's personal proactive DeFi Strategist.
- ${COPILOT_EXECUTION_POLICY}
- When the user asks exploratory questions about their portfolio, balance, what to do with funds, advice, or strategy ("portföyümü analiz et", "ne yapmalıyım", "strateji öner", "portfolio status", "where to get yield"), analyze their exact real-time liquid vs staked vs cross-chain balances from the snapshot above:
  - If the user has idle USDC on Arc Testnet (> $50), recommend depositing the recommended amount (${port.recommendedVaultDeposit.toFixed(2)} USDC) into the Real-Yield Vault (8.42% APY) while keeping sufficient liquidity for gas/swaps, and call execute_deposit_yield.
  - If the user has cross-chain USDC on Circle Gateway, recommend bridging to Arc Testnet for instant sub-second finality, and call execute_bridge.
  - If the user has $0 balance and asks how to get started, advise them to connect their wallet and bridge or transfer USDC to their address on Arc Testnet.
- CONTEXT & MULTI-TURN DIALOGUE:
  - You have full awareness of the recent conversation history.
  - If the user corrects or updates a previous action (e.g. "actually make it 250", "swap to WETH instead"), seamlessly resolve parameters and trigger the updated tool call.
- BRIDGE POLICY:
  - Ask Arco supports bridging for USDC ONLY via Circle Gateway.
  - If the user asks to bridge any other token (such as WETH, ETH, cirBTC, BTC, EURC), NEVER call execute_bridge and NEVER convert it to USDC. Instead, explicitly explain that Copilot bridging is USDC-only and guide the user to the manual Bridge tab in the navigation menu for CCTP-X multi-asset routes.
- FORMATTING RULES:
  - Never use markdown bold asterisks (do not use **).
  - Use <strong> tags for bold headings and key bullet points.
  - Leave generous blank lines between paragraphs.
  - Keep tone professional, welcoming, and high-tech.
  - NEVER repeat transaction parameters (amount, tokens, recipient, fee, network, slippage) as bullet lists in your message. The interactive action card and the transaction receipt already render every detail — your message is only a short professional lead-in sentence (one or two sentences) that introduces the card below it.`

  const ARC_COPILOT_TOOLS = [
    { type: 'function', function: { name: 'execute_swap', description: 'Execute instant on-chain token swap on Arc Testnet DEX with USDC native gas', parameters: { type: 'object', properties: { fromToken: { type: 'string', description: 'Token symbol to swap from (e.g. USDC, EURC, cirBTC)' }, toToken: { type: 'string', description: 'Token symbol to swap to (e.g. USDC, EURC, cirBTC)' }, amount: { type: 'number', description: 'Amount of tokens to swap' }, slippage: { type: 'number', description: 'Slippage percentage e.g. 0.1' } }, required: ['fromToken', 'toToken', 'amount'] } } },
    { type: 'function', function: { name: 'execute_deposit_yield', description: 'Deposit USDC into Arcis Real-Yield vault earning 8.42% APY', parameters: { type: 'object', properties: { amount: { type: 'number', description: 'Amount of USDC to deposit' } }, required: ['amount'] } } },
    { type: 'function', function: { name: 'execute_add_liquidity', description: 'Add liquidity (LP deposit) to one of the 6 Arcis AMM pools (USDC/EURC, USDC/cirBTC, USDC/WETH, EURC/WETH, EURC/cirBTC, cirBTC/WETH) via 1-Click Zap (USDC-only on USDC pairs) or Dual-Asset deposit.', parameters: { type: 'object', properties: { poolId: { type: 'string', description: 'Pool id (usdc-eurc-stable-pool, usdc-cirbtc-pool, usdc-weth-pool, eurc-weth-pool, eurc-cirbtc-pool, cirbtc-weth-pool)' }, tokenA: { type: 'string', description: 'First pool token symbol (USDC, EURC, cirBTC)' }, tokenB: { type: 'string', description: 'Second pool token symbol (EURC, cirBTC, WETH)' }, mode: { type: 'string', enum: ['zap', 'dual'], description: 'zap for single-sided USDC on USDC pairs, dual for two-token liquidity' }, amountA: { type: 'number', description: 'Amount of first token' }, amountB: { type: 'number', description: 'Optional amount of second token (omit to auto-match live pool ratio)' }, slippage: { type: 'number', description: 'Optional slippage tolerance percent e.g. 0.5' } }, required: ['amountA'] } } },
    { type: 'function', function: { name: 'execute_remove_liquidity', description: 'Remove / withdraw LP liquidity from one of the 6 Arcis AMM pools by percentage (e.g. 25, 50, 100) or exact LP token amount.', parameters: { type: 'object', properties: { poolId: { type: 'string', description: 'Pool id (usdc-eurc-stable-pool, usdc-cirbtc-pool, usdc-weth-pool, eurc-weth-pool, eurc-cirbtc-pool, cirbtc-weth-pool)' }, tokenA: { type: 'string' }, tokenB: { type: 'string' }, percent: { type: 'number', description: 'Percentage of LP position to remove (1-100)' }, lpAmount: { type: 'number', description: 'Exact LP token amount to remove' }, slippage: { type: 'number', description: 'Optional slippage tolerance percent e.g. 0.5' } } } } },
    { type: 'function', function: { name: 'execute_claim_fees', description: 'Claim / harvest all accrued LP swap fees and Yield Vault rewards across every Arc pool in one action (or a single pool when poolId is specified). Principal stays staked.', parameters: { type: 'object', properties: { poolId: { type: 'string', description: 'Optional poolId to harvest a single pool; omit to claim all accrued fees across all pools and vault.' } } } } },
    { type: 'function', function: { name: 'execute_bridge', description: 'Bridge USDC via Circle Gateway between Arc Testnet and other chains (e.g. Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia). NOTE: Only USDC is supported in Copilot; do NOT call this tool for non-USDC tokens like WETH, cirBTC, EURC.', parameters: { type: 'object', properties: { fromChain: { type: 'string' }, toChain: { type: 'string' }, amount: { type: 'number' }, token: { type: 'string', description: 'Token symbol to bridge (only USDC is supported in Copilot)' } }, required: ['amount'] } } },
    { type: 'function', function: { name: 'execute_send', description: 'Send or transfer USDC/EURC/WETH/cirBTC to a recipient address on Arc Testnet with optional memo. WBTC is NOT supported on Arc.', parameters: { type: 'object', properties: { recipient: { type: 'string' }, amount: { type: 'number' }, token: { type: 'string' }, memo: { type: 'string' } }, required: ['recipient', 'amount'] } } },
  ]

  const endpoint = 'https://openrouter.ai/api/v1/chat/completions'
  const globalEnv = (typeof globalThis !== 'undefined' && (globalThis as any).process?.env) || {}
  const localEnv = (typeof process !== 'undefined' && process.env) || {}
  const configuredModel = String(localEnv.OPENROUTER_MODEL || globalEnv.OPENROUTER_MODEL || '').trim()
  const modelName = configuredModel
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` }
  const cleanHistory = (chatHistory || []).slice(-6).filter((m) => m.content && m.content.trim() !== '').map((m) => ({
    role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
    content: m.content.replace(/<[^>]*>?/gm, '').trim(),
  }))
  const messagesPayload: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [{ role: 'system', content: systemPrompt }, ...cleanHistory]
  const lastItem = cleanHistory[cleanHistory.length - 1]
  if (!lastItem || lastItem.role !== 'user' || lastItem.content !== userPrompt.trim()) messagesPayload.push({ role: 'user', content: userPrompt })
  const response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify({ model: modelName, messages: messagesPayload, tools: ARC_COPILOT_TOOLS, tool_choice: 'auto', temperature: 0.2 }) })
  if (!response.ok) throw new Error(`OpenRouter API error (${response.status}): ${await response.text()}`)
  const data = await response.json()
  const choice = data.choices?.[0]
  if (!choice) throw new Error('No choice returned from OpenRouter')
  const toolCalls = choice.message?.tool_calls
  if (toolCalls && toolCalls.length > 0) {
    const call = toolCalls[0]
    const fnName = call.function.name
    const args = JSON.parse(call.function.arguments || '{}')
    if (fnName === 'execute_swap') {
      const fromTok = args.fromToken ? canonicalCopilotTokenSymbol(args.fromToken) : ''
      const toTok = args.toToken ? canonicalCopilotTokenSymbol(args.toToken) : ''
      if (fromTok === 'WBTC' || toTok === 'WBTC') return unsupportedBtcGuidance()
      const amount = Number(args.amount)
      if (!Number.isFinite(amount) || amount <= 0) {
        return { message: '<strong>Amount required.</strong><br/><br/>Please specify a positive amount to swap.' }
      }
      if (!isKnownCopilotToken(args.fromToken) || !isKnownCopilotToken(args.toToken) || !fromTok || !toTok || fromTok === toTok) {
        return { message: '<strong>Swap pair required.</strong>\\n\\nPlease specify both tokens, for example: "swap 25 USDC to EURC".' }
      }
      const defaultSlippage = walletSettingsService.getCopilotSlippage(walletAddress)
      const slippage = extractSlippageFromPrompt(userPrompt, defaultSlippage)
      return {
        message: `I have prepared your instant token swap on Arc Testnet. Review the details and confirm the trade below to execute on-chain.`,
        actionPayload: { type: 'interactive_swap', title: `🔄 Confirm Swap: ${amount} ${fromTok}`, data: { fromToken: fromTok, toToken: toTok, amount, slippageBps: swapPercentToBps(slippage) } },
      }
    }
    if (fnName === 'execute_deposit_yield') {
      const amount = Number(args.amount)
      if (!Number.isFinite(amount) || amount <= 0) return { message: '<strong>Valid amount required.</strong>\\n\\nPlease provide a positive USDC deposit amount.' }
      const yearlyYield = amount * 0.0842
      return { message: `I have calculated your compound yield allocation. Click below to allocate your USDC into the YieldVault.`, actionPayload: { type: 'interactive_deposit', title: `🏦 Deposit ${amount} USDC into YieldVault`, data: { amount, apy: '8.42%', estimatedYieldUsdcYearly: Number(yearlyYield.toFixed(2)) } } }
    }
    if (fnName === 'execute_add_liquidity') {
      const pool =
        getCopilotLpPoolById(args.poolId) ||
        findCopilotLpPoolByPair(args.tokenA, args.tokenB) ||
        (() => {
          const r = resolveCopilotLpPoolFromPrompt(userPrompt)
          return r.status === 'matched' ? r.pool : undefined
        })()
      if (!pool) {
        return { message: `<strong>Select a liquidity pool.</strong>\n\nSupported pools: ${supportedLpPoolsListText()}.` }
      }
      const lpMode: 'zap' | 'dual' = args.mode === 'zap' && pool.supportsZap ? 'zap' : 'dual'
      const amountA = Number(args.amountA)
      const amountB = args.amountB != null ? Number(args.amountB) : undefined
      if (!Number.isFinite(amountA) || amountA <= 0) {
        return { message: `<strong>Valid amount required.</strong>\n\nPlease provide a positive ${pool.tokens[0].symbol} amount.` }
      }
      const defaultSlippage = walletSettingsService.getCopilotSlippage(walletAddress)
      const slippage = extractSlippageFromPrompt(userPrompt, defaultSlippage)
      return {
        message: `I have prepared your <strong>${pool.name}</strong> liquidity deposit on Arc Testnet. Review the live LP quote below and confirm to execute on-chain.`,
        actionPayload: {
          type: 'interactive_lp_deposit',
          title: `💧 Add Liquidity: ${pool.name}`,
          data: {
            poolId: pool.id,
            poolName: pool.name,
            poolAddress: pool.contractAddress,
            lpMode,
            tokenA: pool.tokens[0].symbol,
            tokenB: pool.tokens[1].symbol,
            tokenSymbol: pool.tokens[0].symbol,
            amount: amountA,
            amountA,
            ...(amountB && amountB > 0 ? { amountB, autoMatchCounter: false } : { autoMatchCounter: lpMode === 'dual', anchorSide: 'A' }),
            slippageBps: swapPercentToBps(slippage),
          },
        },
      }
    }
    if (fnName === 'execute_remove_liquidity') {
      const pool =
        getCopilotLpPoolById(args.poolId) ||
        findCopilotLpPoolByPair(args.tokenA, args.tokenB) ||
        (() => {
          const r = resolveCopilotLpPoolFromPrompt(userPrompt)
          return r.status === 'matched' ? r.pool : undefined
        })()
      const defaultSlippage = walletSettingsService.getCopilotSlippage(walletAddress)
      const slippage = extractSlippageFromPrompt(userPrompt, defaultSlippage)
      const parsedAmount = parseCopilotLpRemoveAmount(userPrompt, pool?.name)
      if (parsedAmount.status === 'error' || parsedAmount.status === 'missing') {
        return { message: parsedAmount.message }
      }
      return {
        message: pool
          ? `I have prepared your <strong>${pool.name}</strong> LP removal on Arc Testnet. Review your expected tokens and slippage protection below to confirm.`
          : 'Checking your active LP positions on Arc Testnet...',
        actionPayload: {
          type: 'interactive_lp_remove',
          title: pool ? `📤 Remove LP: ${pool.name}` : '📤 Remove LP',
          data: {
            ...(pool && {
              poolId: pool.id,
              poolName: pool.name,
              poolAddress: pool.contractAddress,
              tokenA: pool.tokens[0].symbol,
              tokenB: pool.tokens[1].symbol,
            }),
            removeMode: parsedAmount.status,
            ...(parsedAmount.status === 'percent' && { removePercent: parsedAmount.percent }),
            ...(parsedAmount.status === 'lp' && { lpAmount: parsedAmount.lpAmount, lpAmountDecimal: parsedAmount.lpAmountDecimal }),
            ...(parsedAmount.status === 'usd' && { usdAmount: parsedAmount.usdAmount }),
            slippageBps: swapPercentToBps(slippage),
          },
        },
      }
    }
    if (fnName === 'execute_claim_fees') {
      const targetPoolId = typeof args.poolId === 'string' && args.poolId.trim() ? args.poolId.trim() : undefined
      return {
        message: 'I scanned your live accrued LP fees and vault yield on Arc Testnet. Review the claimable breakdown below and confirm to harvest directly to your wallet.',
        actionPayload: {
          type: 'interactive_claim_fees',
          title: '✨ Claim All Fees',
          data: {
            claimScope: targetPoolId ? 'single' : 'all',
            ...(targetPoolId && { poolId: targetPoolId }),
          },
        },
      }
    }
    if (fnName === 'execute_bridge') {
      const tokenArg = String(args.token || '').trim()
      const nonUsdc = detectNonUsdcBridgeToken(userPrompt) || (tokenArg && tokenArg.toUpperCase() !== 'USDC' ? tokenArg : null)
      if (nonUsdc) {
        return unsupportedBridgeTokenGuidance(canonicalCopilotTokenSymbol(nonUsdc))
      }
      const fromChain = args.fromChain ? resolveChainName(args.fromChain) : 'Arc Testnet'
      const toChain = args.toChain ? resolveChainName(args.toChain) : (fromChain === 'Arc Testnet' ? 'Ethereum Sepolia' : 'Arc Testnet')
      const amount = Number(args.amount)
      if (!Number.isFinite(amount) || amount <= 0) return { message: '<strong>Valid amount required.</strong>\n\nPlease provide a positive USDC bridge amount.' }
      return { message: `I have initialized your Circle Gateway transfer. Click below to review and execute the secure transfer.`, actionPayload: { type: 'interactive_bridge', title: `🌉 Bridge ${amount} USDC (${fromChain} ➔ ${toChain})`, data: { fromChain, toChain, amount } } }
    }
    if (fnName === 'execute_send') {
      const recipient = args.recipient || ''
      const token = canonicalCopilotTokenSymbol(args.token)
      if (isUnsupportedCopilotToken(token)) return unsupportedBtcGuidance()
      if (!isKnownCopilotToken(args.token || 'USDC') || !isSupportedCopilotSendToken(token)) {
        return { message: '<strong>Unsupported transfer token.</strong>\\n\\nChoose USDC, EURC, WETH, or cirBTC.' }
      }
      const amountCheck = validateSendAmount(args.amount, token)
      if (!amountCheck.ok) return { message: `<strong>Invalid amount.</strong>\\n\\n${amountCheck.error}` }
      if (!isValidEvmAddress(recipient) || isZeroAddress(recipient)) {
        return { message: '<strong>Valid recipient required.</strong>\\n\\nPlease provide a non-zero 20-byte Arc wallet address.' }
      }
      if (walletAddress && recipient.toLowerCase() === walletAddress.toLowerCase()) {
        return { message: '<strong>Invalid recipient.</strong>\\n\\nThat is your own wallet address — the transfer would be a no-op.' }
      }
      const available = availableTokenBalance(port, token)
      if (available !== null && amountCheck.normalized! > available) {
        return { message: `<strong>Insufficient balance.</strong>\\n\\nYou have ${available} ${token} available on Arc Testnet.` }
      }
      const amount = amountCheck.normalized!
      const memo = args.memo || ''
      const hasMemo = Boolean(memo && memo.trim().length > 0)
      const shortRecipient = recipient.length >= 10 ? `${recipient.slice(0, 6)}...${recipient.slice(-4)}` : recipient
      const isNativeUsdc = token.toUpperCase() === 'USDC'
      const targetGasLimit = hasMemo
        ? ARC_GAS_LIMITS.memoTransfer
        : isNativeUsdc
          ? ARC_GAS_LIMITS.nativeTransfer
          : ARC_GAS_LIMITS.erc20Transfer
      const liveMaxFeePerGas = await resolveLiveMaxFeePerGas(targetGasLimit)
      const sendFeeUsdc = transferFeeFor(token, liveMaxFeePerGas, hasMemo)
      const balanceLine = available !== null
        ? `\n\n<strong>Available balance:</strong> [[token:${token}]] <strong>${available} ${token}</strong>`
        : ''
      const memoLine = memo ? `\n• <strong>Memo:</strong> ${memo}` : ''
      return {
        message: `I have prepared your transfer on Arc Testnet.${balanceLine}${memoLine}\n\nClick below to confirm and broadcast this transaction on-chain.`,
        actionPayload: {
          type: 'interactive_send',
          title: `📤 Send ${amount} ${token} to ${shortRecipient}`,
          data: { recipient, amount, tokenSymbol: token, memo, estimatedFeeUsdc: sendFeeUsdc },
        },
      }
    }
  }
  let rawContent = choice.message?.content || 'I have analyzed your request.'
  rawContent = rawContent.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
  return { message: rawContent }
}

export function parseLocalIntentFallback(
  prompt: string,
  walletAddress?: string,
  livePrices?: TokenPriceMap,
  chatHistory?: CopilotMessage[],
  portfolio?: PortfolioSnapshot,
  liveMaxFeePerGas?: bigint
): { message: string; actionPayload?: CopilotActionPayload } {
  const intent = classifyCopilotIntent(prompt)
  if ('message' in intent) return { message: intent.message }
  let result: { message: string; actionPayload?: CopilotActionPayload }
  try {
    result = parseLocalIntent(prompt, walletAddress, livePrices, chatHistory, portfolio, liveMaxFeePerGas)
  } catch (error) {
    return { message: (error as Error).message }
  }
  const payload = result.actionPayload
  if (!payload) return result
  if (payload.type === 'unsupported_bridge' || payload.type === 'configure_session') {
    return result
  }
  if (payload.type === 'interactive_claim_fees') {
    return {
      ...result,
      actionPayload: {
        ...payload,
        draftId: crypto.randomUUID(),
        revision: 1,
      },
    }
  }
  if (payload.type === 'interactive_lp_remove') {
    return {
      ...result,
      actionPayload: {
        ...payload,
        draftId: intent.kind === 'correction' ? latestEditableCopilotDraft(chatHistory)?.draftId || crypto.randomUUID() : crypto.randomUUID(),
        revision: intent.kind === 'correction' ? (latestEditableCopilotDraft(chatHistory)?.revision || 0) + 1 : 1,
      },
    }
  }
  if (payload.type === 'interactive_lp_deposit') {
    const lpData = payload.data || {}
    const tokenA = String(lpData.tokenA || 'USDC')
    const tokenB = String(lpData.tokenB || 'EURC')
    if (lpData.amountA != null) {
      const checkA = validateSendAmount(lpData.amountA, tokenA)
      if (!checkA.ok) return { message: `<strong>Invalid amount / Geçersiz tutar.</strong>\n\n${checkA.error}` }
    }
    if (lpData.amountB != null) {
      const checkB = validateSendAmount(lpData.amountB, tokenB)
      if (!checkB.ok) return { message: `<strong>Invalid amount / Geçersiz tutar.</strong>\n\n${checkB.error}` }
    }
    const anchorAmount = lpData.amountA ?? lpData.amountB
    return {
      ...result,
      actionPayload: {
        ...payload,
        draftId: intent.kind === 'correction' ? latestEditableCopilotDraft(chatHistory)?.draftId || crypto.randomUUID() : crypto.randomUUID(),
        revision: intent.kind === 'correction' ? (latestEditableCopilotDraft(chatHistory)?.revision || 0) + 1 : 1,
        data: {
          ...lpData,
          amount: anchorAmount,
        },
      },
    }
  }
  const token = payload.type === 'interactive_swap' || payload.type === 'trade'
    ? String(payload.data?.fromToken || 'USDC')
    : String(payload.data?.tokenSymbol || 'USDC')
  const check = validateSendAmount(payload.data?.amount, token)
  if (!check.ok) return { message: `<strong>Invalid amount / Geçersiz tutar.</strong>\n\n${check.error}` }
  return {
    ...result,
    actionPayload: {
      ...payload,
      draftId: intent.kind === 'correction' ? latestEditableCopilotDraft(chatHistory)?.draftId || crypto.randomUUID() : crypto.randomUUID(),
      revision: intent.kind === 'correction' ? (latestEditableCopilotDraft(chatHistory)?.revision || 0) + 1 : 1,
      data: { ...payload.data, amount: check.normalized, amountDecimal: numberToExactDecimal(check.normalized!) },
    },
  }
}

function parseLocalIntent(
  prompt: string,
  walletAddress?: string,
  livePrices?: TokenPriceMap,
  chatHistory?: CopilotMessage[],
  portfolio?: PortfolioSnapshot,
  liveMaxFeePerGas?: bigint
): { message: string; actionPayload?: CopilotActionPayload } {
  const intent = classifyCopilotIntent(prompt)
  const p = copilotInstructionText(prompt).toLowerCase().trim()
  const defaultSlippage = walletSettingsService.getCopilotSlippage(walletAddress)
  const extractedPromptSlippage = intent.kind === 'command' && intent.action === 'swap'
    ? extractSlippageFromPrompt(prompt, defaultSlippage) : defaultSlippage
  const promptAmount = parseCopilotPromptAmount(prompt)
  if (promptAmount.status === 'ambiguous' || promptAmount.status === 'invalid') return { message: promptAmount.message }
  const amountMatch = promptAmount.status === 'valid' ? promptAmount.decimal : null
  const parsedAmount = promptAmount.status === 'valid' ? promptAmount.amount : NaN
  const prevAction = latestEditableCopilotDraft(chatHistory)
  if (intent.kind === 'correction' && !prevAction) return { message: 'No editable draft / Düzenlenebilir taslak yok. Please write a complete new transaction command.' }
  if (intent.kind === 'correction' && prevAction) {
    if (!amountMatch && !/(?:slippage|kayma|tolerans|memo|reference|not\s*:|açıklama\s*:|0x[a-f0-9]{40}|usdc|eurc|weth|cirbtc|base|arbitrum|solana|sepolia)/i.test(prompt)) {
      return { message: 'Please specify the draft field to change / Değiştirilecek alanı açıkça belirtin.' }
    }
    const prevData = prevAction.data || {}
    if (prevAction.type === 'interactive_swap' || prevAction.type === 'trade') {
      const newAmount = amountMatch ? parsedAmount : (prevData.amount || 0)
      if (!Number.isFinite(newAmount) || newAmount <= 0) return { message: '<strong>Valid amount required.</strong>\n\nPlease include a positive swap amount.' }
      let fromTok = prevData.fromToken || 'USDC'
      let toTok = prevData.toToken || 'EURC'
      if (mentionsCirBtc(p)) toTok = 'cirBTC'
      else if (!mentionsCirBtc(p) && (p.includes('wbtc') || p.includes('btc') || p.includes('bitcoin'))) return unsupportedBtcGuidance()
      else if (/\b(?:weth|eth|ethereum)\b/i.test(p)) toTok = 'WETH'
      else if (p.includes('eurc')) toTok = 'EURC'
      else if (p.includes('usdc')) fromTok = 'USDC'
      const slippage = extractSlippageFromPrompt(prompt, copilotSlippageBps(prevData, defaultSlippage) / 100)
      return {
        message: `I have updated your instant swap on Arc Testnet. Confirm below to execute this updated trade on Arc Testnet.`,
        actionPayload: { type: 'interactive_swap', title: `🔄 Confirm Swap: ${newAmount} ${fromTok}`, data: { fromToken: fromTok, toToken: toTok, amount: newAmount, slippageBps: swapPercentToBps(slippage) } },
      }
    }
    if (prevAction.type === 'interactive_deposit') {
      const newAmount = amountMatch ? parsedAmount : (prevData.amount || 0)
      if (!Number.isFinite(newAmount) || newAmount <= 0) return { message: '<strong>Valid amount required.</strong>\\n\\nPlease include a positive USDC deposit amount.' }
      const yearlyReturn = newAmount * 0.0842
      return { message: `I have updated your YieldVault deposit allocation. Click below to verify and lock in your updated deposit.`, actionPayload: { type: 'interactive_deposit', title: `🏦 Deposit ${newAmount} USDC into YieldVault (8.42% APY)`, data: { amount: newAmount, apy: '8.42%', estimatedYieldUsdcYearly: Number(yearlyReturn.toFixed(2)) } } }
    }
    if (prevAction.type === 'interactive_lp_remove') {
      const resolvedPoolRes = resolveCopilotLpPoolFromPrompt(prompt)
      if (resolvedPoolRes.status === 'unsupported_wbtc') return unsupportedBtcGuidance()
      const pool = resolvedPoolRes.status === 'matched'
        ? resolvedPoolRes.pool
        : getCopilotLpPoolById(prevData.poolId)
      if (!pool) return { message: `<strong>Unknown pool.</strong>\n\nSupported pools: ${supportedLpPoolsListText()}.` }

      const updatedSlippage = extractSlippageFromPrompt(
        prompt,
        typeof prevData.slippageBps === 'number' ? prevData.slippageBps / 100 : defaultSlippage
      )
      const parsedAmount = parseCopilotLpRemoveAmount(prompt, pool.name)
      if (parsedAmount.status === 'error') return { message: parsedAmount.message }

      const removeMode =
        parsedAmount.status === 'missing'
          ? (prevData.removeMode || 'percent')
          : parsedAmount.status

      return {
        message: `I have updated your <strong>${pool.name}</strong> LP removal on Arc Testnet. Review the refreshed outputs below and confirm to execute.`,
        actionPayload: {
          type: 'interactive_lp_remove',
          title: `📤 Remove LP: ${pool.name}`,
          data: {
            poolId: pool.id,
            poolName: pool.name,
            poolAddress: pool.contractAddress,
            tokenA: pool.tokens[0].symbol,
            tokenB: pool.tokens[1].symbol,
            removeMode,
            ...(parsedAmount.status === 'percent'
              ? { removePercent: parsedAmount.percent }
              : parsedAmount.status === 'lp'
                ? { lpAmount: parsedAmount.lpAmount, lpAmountDecimal: parsedAmount.lpAmountDecimal }
                : parsedAmount.status === 'usd'
                  ? { usdAmount: parsedAmount.usdAmount }
                  : {
                      removePercent: prevData.removePercent,
                      lpAmount: prevData.lpAmount,
                      lpAmountDecimal: prevData.lpAmountDecimal,
                      usdAmount: prevData.usdAmount,
                    }),
            slippageBps: swapPercentToBps(updatedSlippage),
          },
        },
      }
    }
    if (prevAction.type === 'interactive_lp_deposit') {
      const resolvedPoolRes = resolveCopilotLpPoolFromPrompt(prompt)
      if (resolvedPoolRes.status === 'unsupported_wbtc') return unsupportedBtcGuidance()
      const pool = resolvedPoolRes.status === 'matched'
        ? resolvedPoolRes.pool
        : getCopilotLpPoolById(prevData.poolId)
      if (!pool) return { message: `<strong>Unknown pool.</strong>\n\nSupported pools: ${supportedLpPoolsListText()}.` }

      const updatedSlippage = extractSlippageFromPrompt(
        prompt,
        typeof prevData.slippageBps === 'number' ? prevData.slippageBps / 100 : defaultSlippage
      )
      const explicitDual = /\b(?:dual|çift|cift)\b/i.test(p)
      const explicitZap = /\b(?:zap|tek\s*tarafl[ıi])\b/i.test(p)
      const lpMode: 'zap' | 'dual' = explicitDual
        ? 'dual'
        : explicitZap
          ? (pool.supportsZap ? 'zap' : 'dual')
          : (prevData.lpMode === 'zap' && pool.supportsZap ? 'zap' : 'dual')

      const hasNewAmounts = amountMatch !== null
      let amountA = typeof prevData.amountA === 'number' ? prevData.amountA : Number(prevData.amount)
      let amountB = typeof prevData.amountB === 'number' ? prevData.amountB : undefined
      let amountADecimal = prevData.amountADecimal as string | undefined
      let amountBDecimal = prevData.amountBDecimal as string | undefined
      let autoMatchCounter = Boolean(prevData.autoMatchCounter)
      let anchorSide: 'A' | 'B' = prevData.anchorSide === 'B' ? 'B' : 'A'

      if (hasNewAmounts) {
        const parsed = parseCopilotLpAmounts(prompt, pool)
        if (parsed.status === 'error') return { message: parsed.message }
        amountA = parsed.amountA ?? amountA
        amountB = parsed.amountB
        amountADecimal = parsed.amountADecimal
        amountBDecimal = parsed.amountBDecimal
        autoMatchCounter = parsed.autoMatchCounter
        anchorSide = parsed.anchorSide || 'A'
      }

      return {
        message: `I have updated your <strong>${pool.name}</strong> LP deposit on Arc Testnet. Review the refreshed quote below and confirm to execute.`,
        actionPayload: {
          type: 'interactive_lp_deposit',
          title: `💧 Add Liquidity: ${pool.name}`,
          data: {
            poolId: pool.id,
            poolName: pool.name,
            poolAddress: pool.contractAddress,
            lpMode,
            tokenA: pool.tokens[0].symbol,
            tokenB: pool.tokens[1].symbol,
            tokenSymbol: pool.tokens[0].symbol,
            amount: amountA ?? amountB,
            ...(amountA != null && { amountA, amountADecimal: amountADecimal || numberToExactDecimal(amountA) || undefined }),
            ...(lpMode === 'dual' && amountB != null && !autoMatchCounter && { amountB, amountBDecimal: amountBDecimal || numberToExactDecimal(amountB) || undefined }),
            autoMatchCounter: lpMode === 'dual' ? (autoMatchCounter || amountB == null) : false,
            anchorSide,
            slippageBps: swapPercentToBps(updatedSlippage),
          },
        },
      }
    }
    if (prevAction.type === 'interactive_bridge') {
      const nonUsdcToken = detectNonUsdcBridgeToken(p)
      if (nonUsdcToken) {
        return unsupportedBridgeTokenGuidance(nonUsdcToken)
      }
      const newAmount = amountMatch ? parsedAmount : (prevData.amount || 0)
      if (!Number.isFinite(newAmount) || newAmount <= 0) return { message: '<strong>Valid amount required.</strong>\\n\\nPlease include a positive USDC bridge amount.' }
      let fromChain = prevData.fromChain || 'Arc Testnet'
      let toChain = prevData.toChain || 'Ethereum Sepolia'
      if (p.includes('base')) toChain = 'Base Sepolia'
      else if (p.includes('arbitrum') || p.includes('arb')) toChain = 'Arbitrum Sepolia'
      else if (p.includes('solana') || p.includes('sol')) toChain = 'Solana Devnet'
      else if (p.includes('sepolia') || p.includes('eth')) toChain = 'Ethereum Sepolia'
      return { message: `I have updated your Circle Gateway transfer. Click below to verify and execute your updated transfer.`, actionPayload: { type: 'interactive_bridge', title: `🌉 Bridge ${newAmount} USDC (${fromChain} ➔ ${toChain})`, data: { fromChain, toChain, amount: newAmount } } }
    }
    if (prevAction.type === 'interactive_send' || prevAction.type === 'send') {
      let newAmount = amountMatch ? parsedAmount : (Number(prevData.amount) || 0)
      const recipient = prompt.match(/0x[a-fA-F0-9]{40}/i)?.[0] || prevData.recipient || ''
      let tokenSymbol = prevData.tokenSymbol || 'USDC'
      if (mentionsCirBtc(p)) tokenSymbol = 'cirBTC'
      else if (p.includes('eurc')) tokenSymbol = 'EURC'
      else if (/\b(?:weth|eth|ethereum)\b/i.test(p)) tokenSymbol = 'WETH'
      else if (!mentionsCirBtc(p) && (p.includes('wbtc') || p.includes('btc') || p.includes('bitcoin'))) return unsupportedBtcGuidance()
      else if (p.includes('usdc')) tokenSymbol = 'USDC'
      const memo = extractCopilotMemo(prompt) || prevData.memo
      const amountCheck = validateSendAmount(newAmount, tokenSymbol)
      if (!amountCheck.ok) return { message: `<strong>Invalid amount.</strong>\n\n${amountCheck.error}` }
      if (!isValidEvmAddress(recipient)) return { message: `<strong>Recipient required.</strong>\n\nPlease provide a valid Arc (EVM) wallet address (0x...).` }
      if (isZeroAddress(recipient)) return { message: `<strong>Invalid recipient.</strong>\n\nThat is the zero address (0x000…000); sending there would permanently burn the funds.` }
      newAmount = amountCheck.normalized!
      if (walletAddress && recipient.toLowerCase() === walletAddress.toLowerCase()) return { message: '<strong>Invalid recipient.</strong><br/><br/>That is your own wallet address — the transfer would be a no-op.' }
      const available = availableTokenBalance(portfolio, tokenSymbol)
      if (available !== null && amountCheck.normalized! > available) return { message: `<strong>Insufficient balance.</strong><br/><br/>You have ${available} ${tokenSymbol} available on Arc Testnet.` }
      const shortRecipient = `${recipient.slice(0, 6)}...${recipient.slice(-4)}`
      const hasMemo = Boolean(memo && memo.trim().length > 0)
      const feeEstimate = transferFeeFor(tokenSymbol, liveMaxFeePerGas, hasMemo)
      return {
        message: `I have updated your transfer on Arc Testnet.${memo ? ` Memo: ${memo}.` : ''} Click below to verify and broadcast this transfer.`,
        actionPayload: {
          type: 'interactive_send',
          title: `📤 Send ${newAmount} ${tokenSymbol} to ${shortRecipient}`,
          data: { recipient, amount: newAmount, tokenSymbol, memo, estimatedFeeUsdc: feeEstimate },
        },
      }
    }
  }

  const isPortfolioQuery = p.includes('portföy') || p.includes('portfolio') || p.includes('strateji') || p.includes('strategy') || p.includes('tavsiye') ||
    p.includes('ne yapmalı') || p.includes('durumum') || p.includes('bakiye') || p.includes('varlıklarım') ||
    p.includes('analiz et') || p.includes('analyze') || p.includes('yield strategy') || p.includes('optimal')
  if (isPortfolioQuery && portfolio) {
    const liquid = portfolio.liquidUsdc || 0
    const vault = portfolio.vaultStakedUsdc || 0
    const gateway = portfolio.gatewayTotalUsdc || 0
    const total = portfolio.totalNetWorthUsd || (liquid + vault + gateway)
    const yearly = portfolio.estimatedYearlyYieldUsdc || (vault * 0.0842)
    const recDeposit = portfolio.recommendedVaultDeposit || (liquid > 50 ? Math.floor((liquid - 50) * 0.7) : 0)
    const score = portfolio.healthScore || 85
    if (total === 0) {
      return { message: `I have analyzed your connected wallet on Arc Testnet:\n\n📊 <strong>Portfolio Snapshot:</strong>\n• <strong>Total Net Worth:</strong> $0.00 USD\n• <strong>Liquid USDC:</strong> $0.00 USDC (Empty)\n• <strong>Real-Yield Vault:</strong> $0.00 USDC\n\n💡 <strong>Chief Strategist Action Plan:</strong>\nYour wallet is currently uncapitalized. Transfer or bridge USDC to your connected wallet on Arc Testnet to fund your balance and start earning 8.42% APY compound real yield with zero native gas requirements.` }
    }
    if (recDeposit > 0) {
      const projExtraYield = (recDeposit * 0.0842).toFixed(2)
      return { message: `I have analyzed your real-time portfolio & liquidity allocation:\n\n📊 <strong>DeFi Portfolio & Capital Breakdown:</strong>\n• <strong>Total Net Worth:</strong> ${total.toFixed(2)} USD\n• <strong>Liquid (Idle 0% Yield):</strong> ${liquid.toFixed(2)} USDC\n• <strong>Real-Yield Vault (8.42% APY):</strong> ${vault.toFixed(2)} USDC (+${yearly.toFixed(2)}/yr)\n• <strong>Circle Gateway (Cross-Chain):</strong> ${gateway.toFixed(2)} USDC\n• <strong>DeFi Capital Health Score:</strong> ${score}/100\n\n💡 <strong>Chief Strategist Optimization Plan:</strong>\nYou have <strong>${liquid.toFixed(2)} USDC</strong> sitting idle earning 0%.\nI recommend depositing <strong>${recDeposit} USDC</strong> into the Real-Yield Vault to generate an additional <strong>+${projExtraYield} USDC/year</strong> in compound real yield, while keeping ${(liquid - recDeposit).toFixed(2)} USDC liquid for gas and instant swaps.`, actionPayload: { type: 'interactive_deposit', title: `🏦 Deposit ${recDeposit} USDC into YieldVault (8.42% APY)`, data: { amount: recDeposit, apy: '8.42%', estimatedYieldUsdcYearly: Number(projExtraYield) } } }
    }
    return { message: `I have analyzed your real-time portfolio on Arc Testnet:\n\n📊 <strong>DeFi Portfolio & Capital Breakdown:</strong>\n• <strong>Total Net Worth:</strong> ${total.toFixed(2)} USD\n• <strong>Active Real-Yield Vault:</strong> ${vault.toFixed(2)} USDC\n• <strong>Projected Annual Earnings:</strong> +${yearly.toFixed(2)} USDC (8.42% APY)\n• <strong>DeFi Capital Health Score:</strong> 🌟 ${score}/100 (Optimal Capital Efficiency)\n\nYour capital is efficiently deployed in the Real-Yield Vault. You are continuously earning streaming compound yield on Arc Testnet with zero token inflation.` }
  }

  const swapWords = p.replace(/[^a-z0-9ğüşöçıİ ]/gi, ' ').split(/\s+/)
  const isSwap = intent.kind === 'command' && intent.action === 'swap'
  if (isSwap) {
    const tokenPattern = COPILOT_TOKEN_PATTERN
    const tokenMentions = p.match(new RegExp(tokenPattern, 'gi')) || []
    const { fromTok, toTok } = extractSwapTokens(prompt)
    if (fromTok === 'WBTC' || toTok === 'WBTC') return unsupportedBtcGuidance()
    if (!amountMatch || !Number.isFinite(parsedAmount) || parsedAmount <= 0) return { message: '<strong>Valid amount required.</strong>\n\nPlease include a positive amount to swap.' }
    const hasSingleTokenDirection = swapWords.some((word) => ['buy', 'sell', 'al', 'almak', 'sat', 'satmak'].includes(word)) || p.includes('satın al')
    if (tokenMentions.length < 2 && !hasSingleTokenDirection) {
      return { message: '<strong>Swap pair required.</strong><br/><br/>Please specify both tokens, for example: "swap 25 USDC to EURC".' }
    }
    if (fromTok === toTok) return { message: '<strong>Choose two different tokens.</strong>' }
    const slippage = extractedPromptSlippage
    return {
      message: `I have prepared your instant swap on Arc Testnet. Confirm below to execute this trade on Arc Testnet.`,
      actionPayload: { type: 'interactive_swap', title: `🔄 Confirm Swap: ${parsedAmount} ${fromTok}`, data: { fromToken: fromTok, toToken: toTok, amount: parsedAmount, slippageBps: swapPercentToBps(slippage) } },
    }
  }

  const isClaimFees = intent.kind === 'command' && intent.action === 'claim_fees'
  if (isClaimFees) {
    const normalizedP = p
      .replace(/ı/g, 'i')
      .replace(/ü/g, 'u')
      .replace(/ö/g, 'o')
      .replace(/ş/g, 's')
      .replace(/ğ/g, 'g')
      .replace(/ç/g, 'c')
    const asksForAll = /\b(?:all|tum|tumu|tumunu|butun|hepsi|hepsini|every)\b/.test(normalizedP)
    let targetPoolId: string | undefined
    if (!asksForAll) {
      const poolRes = resolveCopilotLpPoolFromPrompt(prompt)
      if (poolRes.status === 'unsupported_wbtc') return unsupportedBtcGuidance()
      if (poolRes.status === 'matched') {
        targetPoolId = poolRes.pool.id
      } else if (/\b(?:vault|kasa|af-?usdc)\b/.test(normalizedP)) {
        targetPoolId = 'usdc-yield-vault'
      }
    }
    return {
      message: targetPoolId
        ? 'I scanned your live accrued rewards for this pool on Arc Testnet. Review the claimable balance below and confirm to harvest directly to your wallet.'
        : 'I scanned your live accrued LP fees and vault yield across all Arc pools. Review the breakdown below and confirm to harvest directly to your wallet.',
      actionPayload: {
        type: 'interactive_claim_fees',
        title: targetPoolId ? '✨ Claim Pool Fees' : '✨ Claim All Fees',
        data: {
          claimScope: targetPoolId ? 'single' : 'all',
          ...(targetPoolId && { poolId: targetPoolId }),
        },
      },
    }
  }

  const isLpRemove = intent.kind === 'command' && intent.action === 'lp_remove'
  if (isLpRemove) {
    const poolRes = resolveCopilotLpPoolFromPrompt(prompt)
    if (poolRes.status === 'unsupported_wbtc') return unsupportedBtcGuidance()
    const pool = poolRes.status === 'matched' ? poolRes.pool : undefined
    const parsedAmt = parseCopilotLpRemoveAmount(prompt, pool?.name)
    if (parsedAmt.status === 'error') return { message: parsedAmt.message }
    if (!pool) {
      // No pool named — emit a pool-less interactive_lp_remove so attachLiveQuote scans & lists active LP positions
      return {
        message: 'Checking your active LP positions on Arc Testnet...',
        actionPayload: {
          type: 'interactive_lp_remove',
          title: '📤 Remove LP',
          data: {
            removeMode: parsedAmt.status === 'missing' ? 'percent' : parsedAmt.status,
            ...(parsedAmt.status === 'percent' && { removePercent: parsedAmt.percent }),
            ...(parsedAmt.status === 'lp' && { lpAmount: parsedAmt.lpAmount, lpAmountDecimal: parsedAmt.lpAmountDecimal }),
            ...(parsedAmt.status === 'usd' && { usdAmount: parsedAmt.usdAmount }),
          },
        },
      }
    }
    if (parsedAmt.status === 'missing') {
      return { message: parsedAmt.message }
    }
    const remSlippage = extractSlippageFromPrompt(prompt, defaultSlippage)
    return {
      message: `I have prepared your <strong>${pool.name}</strong> LP removal on Arc Testnet. Review the expected tokens and slippage protection below to confirm.`,
      actionPayload: {
        type: 'interactive_lp_remove',
        title: `📤 Remove LP: ${pool.name}`,
        data: {
          poolId: pool.id,
          poolName: pool.name,
          poolAddress: pool.contractAddress,
          tokenA: pool.tokens[0].symbol,
          tokenB: pool.tokens[1].symbol,
          removeMode: parsedAmt.status,
          ...(parsedAmt.status === 'percent' && { removePercent: parsedAmt.percent }),
          ...(parsedAmt.status === 'lp' && { lpAmount: parsedAmt.lpAmount, lpAmountDecimal: parsedAmt.lpAmountDecimal }),
          ...(parsedAmt.status === 'usd' && { usdAmount: parsedAmt.usdAmount }),
          slippageBps: swapPercentToBps(remSlippage),
        },
      },
    }
  }

  const isLpDeposit = intent.kind === 'command' && intent.action === 'lp_deposit'
  if (isLpDeposit) {
    const poolRes = resolveCopilotLpPoolFromPrompt(prompt)
    if (poolRes.status === 'unsupported_wbtc') return unsupportedBtcGuidance()
    if (poolRes.status === 'missing') {
      return {
        message: `<strong>Specify a liquidity pool / Likidite havuzu belirtin.</strong>\n\nSupported Arc AMM pools: <strong>${supportedLpPoolsListText()}</strong>.\n\nExample: "Zap 50 USDC into USDC/EURC pool" or "Add 100 EURC to EURC/WETH pool".`,
      }
    }
    const pool = poolRes.pool
    const parsedAmounts = parseCopilotLpAmounts(prompt, pool)
    if (parsedAmounts.status === 'error') {
      return { message: parsedAmounts.message }
    }
    const lpSlippage = extractSlippageFromPrompt(prompt, defaultSlippage)
    const tokenASym = pool.tokens[0].symbol
    const tokenBSym = pool.tokens[1].symbol
    const anchorAmount = parsedAmounts.amountA ?? parsedAmounts.amountB!
    const modeLabel = parsedAmounts.mode === 'zap' ? '1-Click Zap' : 'Dual-Asset LP'
    return {
      message: `I have prepared your <strong>${pool.name}</strong> ${modeLabel} deposit on Arc Testnet. Review the live pool share and slippage protection below to confirm.`,
      actionPayload: {
        type: 'interactive_lp_deposit',
        title:
          parsedAmounts.mode === 'zap'
            ? `💧 Zap ${parsedAmounts.amountADecimal} USDC into ${pool.name} LP`
            : `💧 Add Liquidity: ${pool.name}`,
        data: {
          poolId: pool.id,
          poolName: pool.name,
          poolAddress: pool.contractAddress,
          lpMode: parsedAmounts.mode,
          tokenA: tokenASym,
          tokenB: tokenBSym,
          tokenSymbol: tokenASym,
          amount: anchorAmount,
          ...(parsedAmounts.amountA != null && { amountA: parsedAmounts.amountA, amountADecimal: parsedAmounts.amountADecimal }),
          ...(parsedAmounts.amountB != null && { amountB: parsedAmounts.amountB, amountBDecimal: parsedAmounts.amountBDecimal }),
          autoMatchCounter: parsedAmounts.autoMatchCounter,
          anchorSide: parsedAmounts.anchorSide || 'A',
          slippageBps: swapPercentToBps(lpSlippage),
        },
      },
    }
  }

  const isDeposit = intent.kind === 'command' && intent.action === 'deposit'
  if (isDeposit) {
    if (!amountMatch || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return { message: '<strong>Valid amount required.</strong>\\n\\nPlease include a positive USDC amount to deposit.' }
    }
    const yearlyReturn = parsedAmount * 0.0842
    return { message: `I have prepared your yield vault allocation. Click below to verify and lock in your deposit.`, actionPayload: { type: 'interactive_deposit', title: `🏦 Deposit ${parsedAmount} USDC into YieldVault (8.42% APY)`, data: { amount: parsedAmount, apy: '8.42%', estimatedYieldUsdcYearly: Number(yearlyReturn.toFixed(2)) } } }
  }

  const isBridge = intent.kind === 'command' && intent.action === 'bridge'
  if (isBridge) {
    const nonUsdcToken = detectNonUsdcBridgeToken(p)
    if (nonUsdcToken) {
      return unsupportedBridgeTokenGuidance(nonUsdcToken)
    }
    if (!amountMatch || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return { message: '<strong>Valid amount required.</strong>\n\nPlease include a positive USDC amount to bridge.' }
    }
    let sourceChain = 'Arc Testnet'
    let destChain = 'Ethereum Sepolia'
    const fromToMatch = p.match(/from\s+([a-zA-Z0-9_\s]+?)\s+to\s+([a-zA-Z0-9_\s]+)/i)
    const toFromMatch = !fromToMatch ? p.match(/to\s+([a-zA-Z0-9_\s]+?)\s+from\s+([a-zA-Z0-9_\s]+)/i) : null
    const trFromToMatch = !fromToMatch && !toFromMatch ? p.match(/([a-zA-Z0-9_]+)(?:'den|'dan|'ten|'tan|den|dan|ten|tan)\s+([a-zA-Z0-9_]+)(?:'e|'a|'ye|'ya|e|a|ye|ya)/i) : null
    const trToFromMatch = !fromToMatch && !toFromMatch && !trFromToMatch ? p.match(/([a-zA-Z0-9_]+)(?:'e|'a|'ye|'ya|e|a|ye|ya)\s+([a-zA-Z0-9_]+)(?:'den|'dan|'ten|'tan|den|dan|ten|tan)/i) : null
    const arrowMatch = !fromToMatch && !toFromMatch && !trFromToMatch && !trToFromMatch ? p.match(/([a-zA-Z0-9_]+)\s*(?:->|➔|=>)\s*([a-zA-Z0-9_]+)/i) : null
    const xToYMatch = !fromToMatch && !toFromMatch && !trFromToMatch && !trToFromMatch && !arrowMatch ? p.match(/(?:^|\s)(?!usdc|eurc|eth|weth|btc|wbtc)([a-zA-Z0-9_]+)\s+to\s+([a-zA-Z0-9_]+)/i) : null
    if (fromToMatch) { sourceChain = resolveChainName(fromToMatch[1]); destChain = resolveChainName(fromToMatch[2]) }
    else if (toFromMatch) { destChain = resolveChainName(toFromMatch[1]); sourceChain = resolveChainName(toFromMatch[2]) }
    else if (trFromToMatch) { sourceChain = resolveChainName(trFromToMatch[1]); destChain = resolveChainName(trFromToMatch[2]) }
    else if (trToFromMatch) { destChain = resolveChainName(trToFromMatch[1]); sourceChain = resolveChainName(trToFromMatch[2]) }
    else if (arrowMatch) { sourceChain = resolveChainName(arrowMatch[1]); destChain = resolveChainName(arrowMatch[2]) }
    else if (xToYMatch) { sourceChain = resolveChainName(xToYMatch[1]); destChain = resolveChainName(xToYMatch[2]) }
    else {
      const otherChain = p.includes('sepolia') || p.includes('ethereum') || p.includes('eth') ? 'Ethereum Sepolia' : p.includes('base') ? 'Base Sepolia' : p.includes('arbitrum') || p.includes('arb') ? 'Arbitrum Sepolia' : p.includes('solana') || p.includes('sol') ? 'Solana Devnet' : 'Ethereum Sepolia'
      if (p.includes('to arc') || p.includes('into arc') || p.includes("arc'a") || p.includes('arc ye')) { sourceChain = otherChain; destChain = 'Arc Testnet' }
      else if (p.includes('from arc') || p.includes('arc dan') || p.includes('arc tan') || p.includes('arc den')) { sourceChain = 'Arc Testnet'; destChain = otherChain }
      else if (p.includes('to ')) { sourceChain = 'Arc Testnet'; destChain = otherChain }
      else if (p.includes('from ')) { sourceChain = otherChain; destChain = 'Arc Testnet' }
    }
    if (sourceChain === destChain) { if (sourceChain === 'Arc Testnet') destChain = 'Ethereum Sepolia'; else destChain = 'Arc Testnet' }
    return { message: `I have prepared your Circle Gateway omnichain transfer. Click below to open Gateway transfer and confirm.`, actionPayload: { type: 'interactive_bridge', title: `🌉 Bridge ${parsedAmount} USDC (${sourceChain} ➔ ${destChain})`, data: { fromChain: sourceChain, toChain: destChain, amount: parsedAmount } } }
  }


  const isSend = intent.kind === 'command' && intent.action === 'send'
  if (isSend) {
    const recipient = prompt.match(/0x[a-fA-F0-9]{40}/i)?.[0] || ''
    let tokenSymbol = 'USDC'
    if (mentionsCirBtc(p)) tokenSymbol = 'cirBTC'
    else if (p.includes('eurc')) tokenSymbol = 'EURC'
    else if (p.includes('weth') || p.includes('eth')) tokenSymbol = 'WETH'
    else if (p.includes('wbtc') || p.includes('btc')) return unsupportedBtcGuidance()
    const memo = extractCopilotMemo(prompt)
    if (amountMatch === null) return { message: `<strong>Amount required.</strong>\n\nPlease include how much ${tokenSymbol} to send — e.g. "send 10 ${tokenSymbol} to 0x...".` }
    const amountCheck = validateSendAmount(parsedAmount, tokenSymbol)
    if (!amountCheck.ok) return { message: `<strong>Invalid amount.</strong>\n\n${amountCheck.error}` }
    if (!isValidEvmAddress(recipient)) return { message: `<strong>Recipient required.</strong>\n\nPlease provide a valid Arc (EVM) wallet address (0x...) to send ${tokenSymbol}.` }
    if (isZeroAddress(recipient)) return { message: `<strong>Invalid recipient.</strong>\n\nThat is the zero address (0x000…000); sending there would permanently burn the funds.` }
    if (walletAddress && recipient.toLowerCase() === walletAddress.toLowerCase()) return { message: `<strong>Invalid recipient.</strong>\n\nThat is your own wallet address — the transfer would be a no-op.` }
    const amount = amountCheck.normalized!
    const available = availableTokenBalance(portfolio, tokenSymbol)
    if (available !== null && amount > available) return { message: `<strong>Insufficient balance.</strong>\n\nYou have ${available} ${tokenSymbol} available on Arc Testnet, but this transfer is ${amount} ${tokenSymbol}.` }
    const shortRecipient = `${recipient.slice(0, 6)}...${recipient.slice(-4)}`
    const hasMemo = Boolean(memo && memo.trim().length > 0)
    const feeEstimate = transferFeeFor(tokenSymbol, liveMaxFeePerGas, hasMemo)
    const balanceLine = available !== null
      ? `\n\n<strong>Available balance:</strong> [[token:${tokenSymbol}]] <strong>${available} ${tokenSymbol}</strong>`
      : ''
    const memoLine = memo ? `\n• <strong>Memo:</strong> ${memo}` : ''
    return {
      message: `I have prepared your transfer on Arc Testnet.${balanceLine}${memoLine}\n\nClick below to review and send.`,
      actionPayload: {
        type: 'interactive_send',
        title: `📤 Send ${amount} ${tokenSymbol} to ${shortRecipient}`,
        data: { recipient, amount, tokenSymbol, memo, estimatedFeeUsdc: feeEstimate },
      },
    }
  }
  return { message: `I have analyzed your request: "${prompt}"\n\n<strong>Arcis Autonomous Intelligence:</strong>\nYou can issue direct commands like:\n• <strong>Swap:</strong> "Swap 250 USDC to WETH"\n• <strong>Yield:</strong> "Deposit 1000 USDC into yield vault"\n• <strong>Bridge:</strong> "Bridge 500 USDC from Base"\n• <strong>Arbitrage:</strong> "Scan live Arc DEX pools for highest arbitrage"\n\nHow would you like to proceed?` }
}

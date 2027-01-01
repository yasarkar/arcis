// src/services/llmService.ts
// Intelligent LLM Intent Engine & Tool Calling for Arcis AI Copilot
// The model prompt and tools live only in api/copilot.ts; without the server the local parser answers.

import { formatUnits, parseUnits } from 'viem'
import type { CopilotActionPayload, CopilotMessage } from '../types/marketplace.js'
import { ARC_GAS_LIMITS, calculateArcGasCostUsdc } from '../config/feeTiers.js'
import {
  getLiveTokenPrices,
  type TokenPriceMap,
} from './tokenPriceService.js'
import {
  getLivePortfolioSnapshot,
  type PortfolioSnapshot,
} from './portfolioContextService.js'
import { asksAboutOwnPortfolio, availableTokenBalance, describeMainnetPortfolio } from '../utils/portfolioPrompt.js'
import { DEFAULT_COPILOT_SLIPPAGE, STORAGE_KEYS } from '../config/constants.js'
import {
  COPILOT_SEND_DECIMALS,
  COPILOT_SEND_TOKENS,
  canonicalCopilotTokenSymbol,
  mentionsCirBtc,
  isUnsupportedCopilotToken,
  hasNativeEth,
  isSupportedCopilotSendToken,
  sendTokenOnNetwork,
  isValidEvmAddress,
  isZeroAddress,
  validateSendAmount,
  unsupportedBridgeTokenGuidance,
} from '../config/copilotTokens.js'
import { findNetworkKey, getActiveArcKey, getNetwork, type NetworkMode } from '../config/networks/networkRegistry.js'
import { getGatewaySupportedChainsForMode } from '../config/gatewayConfig.js'
import { MAINNET_SWAP_CHAIN_KEYS, type MainnetSwapChainKey } from '../config/networks/mainnetSwapRoutes.js'
import { getSwapEstimate } from './swapService.js'
import { calculateArcGasCostFromFee, getDynamicArcGasOptions } from './arcGasService.js'
import type { SwapQuoteResult } from '../types/swap.js'
import { groupedAmountNote, namesSeveralNumbers, parseCopilotPromptAmount, promptAmountUnit, numberToExactDecimal, readSlippage, type CopilotPromptAmount } from '../utils/copilotAmount.js'
import { isRelativeResize, isShareEdit, isSwapReverse, parseBalanceShare, stripBalanceShare } from '../utils/copilotPhrasing.js'
import { draftFieldGuidance, uneditableFieldGuidance } from '../utils/copilotDraftFields.js'
import { getBridgePlatformFeeValue, isBridgePlatformFeeCharged } from '../config/fees.js'
import {
  classifyCopilotIntent,
  isCopilotQuestion,
  copilotActionIntent,
  copilotInstructionText,
  copilotMemoTail,
  extractCopilotMemo,
  foldTurkish,
  isBorrowPrompt,
  isConfirmationReply,
  isMemoOnly,
  isOpenPaidReport,
  isNextStep,
  isTransferList,
  isRepayPrompt,
  isCopilotActionAllowedInMode,
  latestEditableCopilotDraft,
  mentionsFaucet,
} from '../utils/copilotIntent.js'
import { lendingTokens, loanTokens, namedLender, readLendingRequest } from '../utils/copilotLending.js'
import { withoutFalseCard } from '../utils/copilotUnreadCommand.js'
import { foldName, isKnownWord, mayNameContact, withoutContactNames } from '../utils/copilotContacts.js'
import { getAllSavedLabels } from '../utils/recentRecipients.js'
import { isMemoRemoval } from '../utils/copilotMemo.js'
import { recipientAddressProblem } from '../utils/copilotRecipientCheck.js'
import { readRecipientList, readRecipientNames, type NameReading } from '../utils/copilotRecipients.js'
import { gatewayRouteText, goesToOwnWallet, type GatewayAction } from '../utils/copilotGateway.js'
import { answerCopilotAppCommand, borrowNeedsMainnetReply, lenderNeedsMainnetReply, type AppCommandReply } from '../utils/copilotAppCommands.js'
import { mentionsEnsName } from '../utils/copilotChainNames.js'
import { rejectUnusable, resolveBridgeChains, resolveSingleChain, reviseBridgeChains, scanCopilotChains, type ChainMention } from '../utils/copilotChains.js'
import { copilotSlippageBps, swapPercentToBps } from '../utils/swapSlippage.js'
import {
  getCopilotLpPoolById,
  parseCopilotLpAmounts,
  parseCopilotLpRemoveAmount,
  parseVaultWithdrawAmount,
  resolveCopilotLpPoolFromPrompt,
  supportedLpPoolsListText,
} from '../utils/copilotPoolParser.js'
import { getCopilotLpQuote } from './copilot/copilotLpQuote.js'
import {
  formatActiveLpPositionsLines,
  getCopilotLpRemoveQuote,
  scanActiveCopilotLpPositions,
} from './copilot/copilotLpRemoveQuote.js'
import { getCopilotVaultWithdrawQuote } from './copilot/copilotVaultWithdrawQuote.js'
import { scanClaimableCopilotFees } from './copilot/copilotClaimQuote.js'
import { resolveShareAmount } from './copilot/copilotShareAmount.js'
import { checkDraftSpend, transferFeeOutsideArc } from './copilot/copilotSpendCheck.js'
import { walletSettingsService } from './walletSettingsService.js'
export { DEFAULT_COPILOT_SLIPPAGE }

export interface LLMResult {
  message: string
  actionPayload?: CopilotActionPayload
  source: string
  executionTimeMs: number
  /** The reply only explains how to edit the open draft, so the draft stays editable. */
  keepsDraft?: boolean
  /** The user asked for a tab; the chat hook opens it. */
  openTab?: AppCommandReply['openTab']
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
  return ['usdc', 'usd', 'dolar', 'eurc', 'eur', 'euro', 'euros', 'avro', 'weth', 'eth', 'ethereum', 'cirbtc', 'circlebtc', 'circlebitcoin', 'circlewrappedbitcoin', 'wbtc', 'btc', 'bitcoin', 'wrappedbitcoin', 'afusdc', 'vault'].includes(token)
}

const COPILOT_TOKEN_PATTERN = String.raw`\b(?:circle[- ]?(?:wrapped[- ]?)?(?:btc|bitcoin)|af-usdc|usdc|eurc|weth|ethereum|wbtc|cirbtc|afusdc|dolar|dollars?|euros?|avro|bitcoin|usd|eur|eth|btc)\b`

function unsupportedBtcGuidance(): { message: string } {
  return {
    message: `<strong>WBTC is not available on Arc.</strong>\n\nArc's Bitcoin asset is <strong>cirBTC</strong> (Circle Wrapped Bitcoin). Try again with cirBTC — e.g. "send 0.0001 cirBTC to 0x...".`,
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
  const slippage = readSlippage(copilotInstructionText(prompt))
  if (slippage.status === 'found') return swapPercentToBps(slippage.value) / 100
  if (slippage.status === 'unclear') throw new Error('Please specify an explicit slippage percentage / Açık bir tolerans yüzdesi belirtin.')
  return fallbackSlippage
}

const PROMPT_AMOUNT = String.raw`\$?\d[\d.,]*\s*`

/** The token the first amount is attached to ("50 EURC", "50eurc"), or undefined for a bare number. */
function amountTokenIn(p: string, tokenPattern: string): string | undefined {
  const bare = tokenPattern.replace(/^\\b/, '')
  const first = p.replace(/0x[a-f0-9]{40}/gi, ' ').match(new RegExp(`${PROMPT_AMOUNT}(?:adet\\s+)?(${bare})(?![a-z0-9])`, 'i'))
  return first?.[1]
}

/** "buy [50] EURC with [60] USDC": the token after buy is received, the other one is spent. */
function matchBuyPair(p: string, tokenPattern: string): { spend: string; receive: string } | undefined {
  const m = p.match(
    new RegExp(`\\b(?:buy|purchase)\\s+(?:${PROMPT_AMOUNT})?(${tokenPattern})\\s+(?:with|using|for|from)\\s+(?:${PROMPT_AMOUNT})?(${tokenPattern})`, 'i')
  )
  return m ? { spend: m[2], receive: m[1] } : undefined
}

/**
 * Swaps are sized by the token being spent (no exact-output route exists), so an amount attached to
 * the received token must be asked again instead of being spent.
 */
function receiveAmountGuidance(fromTok: string, toTok: string): { message: string } {
  return {
    message: `<strong>How much ${fromTok} should be spent? / Ne kadar ${fromTok} harcansın?</strong><br/><br/>The amount you gave is not in ${fromTok}, the token you would pay with, so no swap was prepared. Write the amount to spend, e.g. "swap 50 ${fromTok} to ${toTok}" / "50 ${fromTok} ile ${toTok} al".`,
  }
}

export function extractSwapTokens(prompt: string): { fromTok: string; toTok: string } {
  const p = copilotInstructionText(prompt || '').toLowerCase()
  const normTok = (tok: string): string => canonicalCopilotTokenSymbol(tok)
  const tokRegex = COPILOT_TOKEN_PATTERN
  const buyPair = matchBuyPair(p, tokRegex)
  if (buyPair) return { fromTok: normTok(buyPair.spend), toTok: normTok(buyPair.receive) }
  const fromToMatch = p.match(new RegExp(`from\\s+(${tokRegex})\\s+to\\s+(${tokRegex})`, 'i'))
  if (fromToMatch) return { fromTok: normTok(fromToMatch[1]), toTok: normTok(fromToMatch[2]) }
  const arrowMatch = p.match(new RegExp(`(${tokRegex})\\s*(?:->|➔|=>)\\s*(${tokRegex})`, 'i'))
  if (arrowMatch) return { fromTok: normTok(arrowMatch[1]), toTok: normTok(arrowMatch[2]) }
  const toMatch = p.match(new RegExp(`(${tokRegex})\\s+to\\s+(${tokRegex})`, 'i'))
  if (toMatch) return { fromTok: normTok(toMatch[1]), toTok: normTok(toMatch[2]) }
  const turkishPair = extractTurkishSwapPair(p, tokRegex)
  if (turkishPair) return { fromTok: normTok(turkishPair.from), toTok: normTok(turkishPair.to) }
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
  if (intent.action === 'vault_withdraw') return true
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

/** Reads one message. A card whose amount was written as "1.200" says that it was read as 1200. */
export async function queryArcisLLM(...args: Parameters<typeof readCopilotMessage>): Promise<LLMResult> {
  const result = await readCopilotMessage(...args)
  if (!result.actionPayload) return result
  const notes = [groupedAmountNote(args[0]), arcWethNote(args[0], result.actionPayload)].filter(Boolean)
  return notes.length > 0 ? { ...result, message: [result.message, ...notes].join('\n\n') } : result
}

/** "0.001 ETH gönder" without a network is a WETH transfer on Arc, and the user should not have to notice that alone. */
function arcWethNote(prompt: string, action: CopilotActionPayload): string | undefined {
  if (action.type !== 'interactive_send' || action.data?.tokenSymbol !== 'WETH') return undefined
  const instruction = copilotInstructionText(prompt)
  if (!/\beth\b/i.test(instruction) || /\bweth\b/i.test(instruction) || !/^Arc(?:_Testnet)?$/.test(String(action.data.chain))) return undefined
  return 'Arc has no native ETH, so this card sends WETH. For native ETH, name its network too, e.g. "on Ethereum".'
}

async function readCopilotMessage(
  writtenPrompt: string,
  walletAddress?: string,
  chatHistory?: CopilotMessage[],
  portfolioSnapshot?: PortfolioSnapshot,
  signal?: AbortSignal,
  networkMode: 'testnet' | 'mainnet' = 'testnet'
): Promise<LLMResult> {
  const startTime = Date.now()
  const isMainnetMode = networkMode === 'mainnet'
  // Contact names live in this browser: from here on only the address is used, also in requests to the server.
  const names = readRecipientNames(writtenPrompt)
  const userPrompt = names.text
  const intent = classifyCopilotIntent(userPrompt)
  if (intent.kind === 'app') {
    const balances = intent.command.kind === 'balance' ? portfolioSnapshot ?? (await getLivePortfolioSnapshot(walletAddress, networkMode)) : undefined
    return { ...answerCopilotAppCommand(intent.command, networkMode, balances, walletAddress), source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  }
  const isQuestion = intent.kind === 'read-only' && intent.question === true
  if ('message' in intent && !isQuestion) return { message: intent.message, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  if (names.problem) return { ...recipientNameGuidance(names), source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  const bareAmount = bareAmountGuidance(userPrompt, chatHistory)
  if (bareAmount) return { ...bareAmount, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  if (isTokenBridgeCommand(userPrompt, networkMode) || (intent.kind === 'command' && (intent.action === 'gateway_deposit' || intent.action === 'gateway_spend'))) {
    // The user's own words decide every field, so the model has nothing to add.
    return { ...parseLocalIntentFallback(userPrompt, walletAddress, undefined, chatHistory, undefined, undefined, networkMode), source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  }
  const list = prepareTransferList(userPrompt, walletAddress, portfolioSnapshot, networkMode)
  if (list) return { ...list, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  const badRecipient = sendRecipientGuidance(userPrompt)
  if (badRecipient) return { ...badRecipient, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  const reply = confirmationGuidance(userPrompt, chatHistory) || (intent.kind === 'other' && faucetGuidance(userPrompt, networkMode)) || testnetBorrowGuidance(userPrompt, networkMode)
  if (reply) return { ...reply, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  const shared = await prepareShareCommand(userPrompt, walletAddress, portfolioSnapshot, networkMode, chatHistory)
  if (shared) return { ...shared, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  if (intent.kind === 'correction' && isMainnetMode) {
    // The reviewed draft plus the user's own words decide; the chat hook then attaches the live quote.
    const local = parseLocalIntentFallback(userPrompt, walletAddress, undefined, chatHistory, portfolioSnapshot, undefined, 'mainnet')
    return { ...local, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  }
  if (intent.kind === 'correction') {
    const local = parseLocalIntentFallback(userPrompt, walletAddress, undefined, chatHistory, portfolioSnapshot)
    const quoted = await attachLiveQuote(local, walletAddress, portfolioSnapshot)
    return { ...quoted, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  }
  // The user's own words decide the protocol, the token and the direction, so the model has nothing to add.
  const instruction = copilotInstructionText(userPrompt)
  const sizedLoan = intent.kind === 'other' && !intent.question && isBorrowPrompt(instruction) && parseCopilotPromptAmount(userPrompt).status === 'valid'
  if (isMainnetMode && (sizedLoan || (intent.kind === 'command' && readLendingRequest(instruction)))) {
    const local = parseLocalIntentFallback(userPrompt, walletAddress, undefined, chatHistory, portfolioSnapshot, undefined, 'mainnet')
    return { ...local, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  }
  const promptAmount = parseCopilotPromptAmount(userPrompt)
  if (!isMainnetMode && (promptAmount.status === 'ambiguous' || promptAmount.status === 'invalid')) {
    return { message: promptAmount.message, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  }
  const customApiKey = getOpenRouterApiKey()
  const [livePrices, fetchedPortfolio, liveMaxFeePerGas] = await Promise.all([
    getLiveTokenPrices(),
    portfolioSnapshot
      ? Promise.resolve(portfolioSnapshot)
      : getLivePortfolioSnapshot(walletAddress, networkMode),
    !isMainnetMode && isExplicitTransactionCommand(userPrompt) ? resolveLiveMaxFeePerGas() : Promise.resolve(undefined),
  ])
  // In testnet mode fetchedPortfolio is always defined; mainnet returns before reaching testnet helpers.
  const portfolio = fetchedPortfolio as PortfolioSnapshot

  if (signal?.aborted) {
    const abortErr = new Error('Copilot request aborted')
    abortErr.name = 'AbortError'
    throw abortErr
  }

  // On Testnet the user's own words decide every field and the reply of a command, so a model answer would be discarded.
  if (!isMainnetMode && intent.kind === 'command') {
    const prepared = await quoteResult(
      { message: '' }, userPrompt, walletAddress, livePrices, chatHistory, portfolio, liveMaxFeePerGas
    )
    return { ...prepared, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  }

  const sharedHistory = historyForServer(chatHistory)
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (customApiKey) headers.Authorization = `Bearer ${customApiKey}`
    let res = await fetch('/api/copilot', {
      method: 'POST', headers,
      ...(signal ? { signal } : {}),
      body: JSON.stringify({ userPrompt, walletAddress, livePrices, chatHistory: sharedHistory, portfolio, networkMode }),
    })
    // If the BYOK credential is rejected, retry through the server-owned key.
    if (!res.ok && customApiKey && !signal?.aborted) {
      res = await fetch('/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        ...(signal ? { signal } : {}),
        body: JSON.stringify({ userPrompt, walletAddress, livePrices, chatHistory: sharedHistory, portfolio, networkMode }),
      })
    }
    if (res.ok) {
      const data = await res.json()
      if (data.success && data.message) {
        if (isMainnetMode) {
          const isPoolPreview =
            data.actionPayload?.type === 'interactive_earn_preview' ||
            data.actionPayload?.type === 'interactive_borrow_preview'
          const allowedAction =
            isPoolPreview || isCopilotActionAllowedInMode(data.actionPayload?.type, 'mainnet')
              ? data.actionPayload
              : undefined
          return withoutFalseCard({
            message: data.message as string,
            actionPayload: allowedAction,
            source: (data.source || 'ai-copilot') as any,
            executionTimeMs: Date.now() - startTime,
          })
        }
        const safeResult = await quoteResult(
          { message: data.message, actionPayload: data.actionPayload }, userPrompt, walletAddress,
          livePrices, chatHistory, portfolio, liveMaxFeePerGas
        )
        return { ...withoutFalseCard(safeResult), source: (data.source || 'ai-copilot') as any, executionTimeMs: Date.now() - startTime }
      }
    }
  } catch (err: any) {
    if (signal?.aborted || err?.name === 'AbortError') {
      throw err
    }
    console.warn('Backend /api/copilot call failed, falling back to local NLP engine:', err)
  }

  // "portföyümü analiz et" and "portföyümün riski nedir?" have a free answer on Mainnet without the model.
  if (isMainnetMode && (isQuestion || intent.kind === 'other') && asksAboutOwnPortfolio(userPrompt)) {
    return { message: describeMainnetPortfolio(portfolio), source: 'local-nlp', executionTimeMs: Date.now() - startTime }
  }

  if (isQuestion) return { message: intent.message, source: 'local-nlp', executionTimeMs: Date.now() - startTime }

  if (isMainnetMode) {
    const isMainnetBorrow = isBorrowPrompt(copilotInstructionText(userPrompt))
    if (
      isMainnetBorrow ||
      (intent.kind === 'command' && (intent.action === 'bridge' || intent.action === 'send' || intent.action === 'swap' || intent.action === 'deposit' || intent.action === 'vault_withdraw'))
    ) {
      const localMainnet = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, chatHistory, portfolio, undefined, 'mainnet')
      return { ...localMainnet, source: 'local-nlp', executionTimeMs: Date.now() - startTime }
    }
    return {
      message:
        '<strong>Mainnet Mode</strong><br/><br/>Ask Arco supports <strong>Bridge</strong>, <strong>Send</strong>, and <strong>Swap</strong> with wallet confirmation, plus live <strong>Earn / Borrow</strong> previews that open the official Mainnet Pools modals.',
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

/** Saving, listing or looking up contacts pairs a name with an address, which the server and the model have no use for. */
function withoutContactMessages(history?: CopilotMessage[]): CopilotMessage[] | undefined {
  const isContactCommand = (message?: CopilotMessage) => message?.role === 'user' && mayNameContact(message.content)
  return history?.filter((message, index) => !isContactCommand(message) && !(message.role === 'assistant' && isContactCommand(history[index - 1])))
}

/** Turns the server reads; older ones would be thrown away there. */
const SHARED_HISTORY_TURNS = 40

/**
 * What the server and the model get of the chat: who spoke and what was said, without contact names. Cards and
 * receipts stay here: they hold the full address of a recipient, and every correction was answered above.
 */
function historyForServer(history?: CopilotMessage[]): Array<Pick<CopilotMessage, 'role' | 'content'>> | undefined {
  const names = getAllSavedLabels()
  return withoutContactMessages(history)
    ?.slice(-SHARED_HISTORY_TURNS)
    .map(({ role, content }) => ({ role, content: withoutContactNames(content || '', names) }))
}

/** A bare number never edits a draft (it may answer something else); say how to edit it instead. */
function bareAmountGuidance(prompt: string, chatHistory?: CopilotMessage[]): { message: string; keepsDraft: true } | undefined {
  if (!/^\s*\$?\d[\d.,]*\s*(?:usdc|eurc|weth|eth|cirbtc|dolar|usd)?\s*$/i.test(prompt)) return undefined
  const amount = parseCopilotPromptAmount(prompt)
  const draft = latestEditableCopilotDraft(chatHistory)
  if (amount.status !== 'valid' || !draft || draft.type === 'interactive_claim_fees') return undefined
  return {
    message: `<strong>Change the open draft? / Açık taslak değişsin mi?</strong><br/><br/>To change its amount, write "make it ${amount.decimal}" / "${amount.decimal} yap". Nothing was changed.`,
    keepsDraft: true,
  }
}

/** "evet", "onayla", "confirm" with an open card: the button is the only confirmation, so nothing starts here. */
function confirmationGuidance(prompt: string, chatHistory?: CopilotMessage[]): { message: string; keepsDraft: true } | undefined {
  if (!isConfirmationReply(prompt)) return undefined
  const last = chatHistory?.filter((message) => message.role === 'assistant').at(-1)
  if (!latestEditableCopilotDraft(chatHistory) && !isOpenPaidReport(last?.actionPayload) && !isTransferList(last?.actionPayload) && !isNextStep(last?.actionPayload)) return undefined
  return {
    message: '<strong>Confirm with the button on the card / Karttaki düğmeyle onaylayın.</strong><br/><br/>A chat message never starts a transaction, so nothing was sent. / Sohbet mesajı işlem başlatmaz; hiçbir şey gönderilmedi.',
    keepsDraft: true,
  }
}

/** "Aave'ye 0.5 WETH yatır", "Aave'den çek", "teminat ekle" on Mainnet: a preview of what was written, never of a near match. */
function prepareMainnetLending(
  prompt: string,
  amount: CopilotPromptAmount
): { message: string; actionPayload?: CopilotActionPayload } | undefined {
  const instruction = copilotInstructionText(prompt)
  const request = readLendingRequest(instruction)
  if (!request) return undefined
  const { all, ofAmount } = lendingTokens(instruction)
  const decimal = amount.status === 'valid' ? amount.decimal : undefined
  if (all.length > 1 || (decimal && !ofAmount && all.length === 0)) {
    return { message: '<strong>Which token? / Hangi token?</strong>\n\nNo preview was opened. Name one token, e.g. "supply 100 USDC to Aave" / "Aave\'ye 100 USDC yatır".' }
  }
  if (request.collateral && request.protocol && request.protocol !== 'AAVE') {
    return { message: '<strong>This collateral belongs to one loan.</strong>\n\nAsk Arco opens collateral previews for Aave only. Open Earn & Borrow and use the menu of the loan itself.' }
  }
  const protocol = request.protocol ?? 'AAVE'
  const asset = ofAmount ?? all[0]
  const share = decimal ? undefined : parseBalanceShare(instruction)
  const sizeNote = share === undefined ? '' : '\n\nThe amount is left empty: choose the share or Max in the window, which reads your exact balance.'
  if (request.collateral && request.action === 'supply') {
    return {
      message: `Here is where Aave V4 takes your collateral. It is the first step of the Borrow window; the loan is a separate step that you may skip.${sizeNote}`,
      actionPayload: {
        type: 'interactive_borrow_preview',
        title: 'Add Collateral',
        data: { subTab: 'borrow', mode: 'borrow', addsCollateral: true, protocol, networkMode: 'mainnet', ...(asset ? { collateral: asset } : {}), ...(decimal ? { collateralAmount: decimal } : {}) },
      },
    }
  }
  return {
    message: `Here is a live Arc Mainnet Earn preview. Open the official Earn modal to review terms and sign.${sizeNote}`,
    actionPayload: {
      type: 'interactive_earn_preview',
      title: 'Earn Preview',
      data: {
        subTab: 'earn', mode: request.action === 'withdraw' ? 'withdraw' : 'deposit', protocol, networkMode: 'mainnet',
        ...(request.collateral ? { onlyCollateral: true } : {}),
        ...(asset ? { asset } : {}),
        ...(decimal ? { amount: Number(decimal), amountDecimal: decimal } : {}),
      },
    },
  }
}

/** "100 USDC borç al" on Testnet. A transfer that only mentions a debt ("borcum için 5 USDC gönder") stays a transfer. */
function testnetBorrowGuidance(prompt: string, networkMode: NetworkMode): AppCommandReply | undefined {
  if (networkMode !== 'testnet') return undefined
  const intent = classifyCopilotIntent(prompt)
  const lending = readLendingRequest(copilotInstructionText(prompt))
  if (lending && intent.kind === 'command') return lending.protocol ? lenderNeedsMainnetReply() : borrowNeedsMainnetReply()
  if (!isBorrowPrompt(copilotInstructionText(prompt))) return undefined
  const asksForLoan = (intent.kind === 'other' && !intent.question) || (intent.kind === 'command' && (intent.action === 'deposit' || intent.action === 'lp_deposit'))
  return asksForLoan ? borrowNeedsMainnetReply() : undefined
}

/** "musluktan USDC al": the faucet has its own button, and Mainnet has none. */
function faucetGuidance(prompt: string, networkMode: NetworkMode): { message: string } | undefined {
  if (!mentionsFaucet(copilotInstructionText(prompt))) return undefined
  return {
    message: networkMode === 'mainnet'
      ? '<strong>There is no faucet on Mainnet / Mainnet\'te musluk yok.</strong><br/><br/>Mainnet USDC is real money. Switch to Testnet in the header for free test USDC. / Ücretsiz test USDC için üst menüden Testnet\'e geçin.'
      : '<strong>Use the Faucet button / Faucet düğmesini kullanın.</strong><br/><br/>Ask Arco cannot claim test tokens for you. Click <strong>Faucet</strong> in the top header to get free test USDC. / Ücretsiz test USDC için üst menüdeki <strong>Faucet</strong> düğmesine basın.',
  }
}

/**
 * "swap all my USDC to EURC", "tüm USDC'mi 0x… adresine gönder", or "yarısı olsun" on an open draft: sizes it
 * from a live balance. Undefined when the prompt is not such a request; the rest of it is parsed as usual.
 */
async function prepareShareCommand(
  userPrompt: string,
  walletAddress: string | undefined,
  portfolio: PortfolioSnapshot | undefined,
  networkMode: NetworkMode,
  chatHistory?: CopilotMessage[]
): Promise<{ message: string; actionPayload?: CopilotActionPayload } | undefined> {
  const intent = classifyCopilotIntent(userPrompt)
  const isCorrection = intent.kind === 'correction'
  const action = intent.kind === 'command' ? intent.action : isCorrection ? copilotActionIntent(latestEditableCopilotDraft(chatHistory)) : undefined
  if (action !== 'swap' && action !== 'deposit' && action !== 'send' && action !== 'bridge') return undefined
  // A Mainnet deposit is only a preview; its own window owns the amount.
  if (action === 'deposit' && networkMode === 'mainnet') return undefined
  // The Bridge tab reads the exact balance and the fees of the other tokens; its Max sizes them.
  if (isCorrection ? latestEditableCopilotDraft(chatHistory)?.type === 'bridge_preview' : isTokenBridgeCommand(userPrompt, networkMode)) return undefined
  const instruction = copilotInstructionText(userPrompt)
  if (parseCopilotPromptAmount(userPrompt).status !== 'missing') return undefined
  const percent = parseBalanceShare(instruction)
  if (percent === undefined) return undefined
  // "%50 artır" is a difference, and "set a stop loss at 5%" is no share at all; the parser asks about both.
  if (isCorrection && (isRelativeResize(foldTurkish(instruction)) || !isShareEdit(foldTurkish(instruction)))) return undefined

  const stripped = stripBalanceShare(instruction)
  const namesToken = new RegExp(COPILOT_TOKEN_PATTERN, 'i')
  // A correction only holds the share, tokens and filler words, so any other word is not a token.
  const shareToken = isCorrection && !namesToken.test(stripped.token || '') ? undefined : stripped.token
  if (action === 'send' && !isCorrection && !namesToken.test(scanCopilotChains(instruction, networkMode, 'send').rest)) return whichSendToken()
  const text = isCorrection ? userPrompt : action === 'send' ? `${stripped.text} ${copilotMemoTail(userPrompt)}`.trim() : stripped.text
  const parse = (amount: CopilotPromptAmount) =>
    parseLocalIntentFallback(text, walletAddress, undefined, isCorrection ? chatHistory : undefined, undefined, undefined, networkMode, amount)
  // First pass: only learns which token and network the command spends.
  const draft = parse({ status: 'valid', decimal: '1', amount: 1 })
  if (!draft.actionPayload || draft.actionPayload.type === 'unsupported_bridge') return draft
  // "make it all EURC" on a USDC card: the USDC balance must not size another token.
  if (draft.actionPayload.type === 'bridge_preview') {
    return parseLocalIntentFallback(userPrompt, walletAddress, undefined, chatHistory, undefined, undefined, networkMode)
  }
  const data = draft.actionPayload.data || {}
  const symbol = action === 'swap' ? String(data.fromToken) : action === 'send' ? String(data.tokenSymbol) : 'USDC'
  const spends = (token: string) =>
    token.toLowerCase() === symbol.toLowerCase() || (networkMode === 'testnet' && canonicalCopilotTokenSymbol(token) === symbol)
  if (shareToken && !spends(shareToken)) {
    return action === 'send' ? whichSendToken() : receiveAmountGuidance(symbol, String(data.toToken || shareToken))
  }

  const arcKey = getActiveArcKey(networkMode)
  const chainKey = findNetworkKey(String((action === 'bridge' ? data.fromChain : data.chain) || ''), networkMode) || arcKey
  const resolved = await resolveShareAmount({
    walletAddress, symbol, percent, chainKey, networkMode,
    // The bridge collects its fee on top of the amount, so "all" must leave room for it.
    ...(action === 'bridge' && isBridgePlatformFeeCharged({ bridgeMode: 'direct', authSource: 'evm', networkMode })
      ? { feeFor: (amount: number) => getBridgePlatformFeeValue(amount, networkMode) }
      : {}),
  })
  if (!resolved.ok) return resolved
  const parsed = parse(resolved.amount)
  if (!parsed.actionPayload) return parsed
  const sized = {
    ...parsed,
    message: `${parsed.message}<br/><br/><strong>${resolved.amount.decimal} ${symbol}</strong> is ${percent === 100 ? 'your whole balance less the fees' : `${percent}% of your balance`} on ${getNetwork(chainKey)?.name || chainKey} (${resolved.balance} ${symbol}).`,
  }
  if (networkMode === 'mainnet') return sized
  // The snapshot rounds balances to cents; the exact balance just read is the one to check against.
  const field = { USDC: 'liquidUsdc', EURC: 'liquidEurc', WETH: 'liquidWeth', cirBTC: 'liquidCirBtc' }[symbol]
  const exact = portfolio && field && chainKey === arcKey ? { ...portfolio, [field]: resolved.balance } : portfolio
  return attachLiveQuote(sized, walletAddress, exact)
}

function recommendedVaultAmount(portfolio: PortfolioSnapshot): number {
  const liquid = portfolio.liquidUsdc || 0
  return portfolio.recommendedVaultDeposit || (liquid > 50 ? Math.floor((liquid - 50) * 0.7) : 0)
}

/**
 * The deposit card under a strategy answer. Its amount is the snapshot's own recommendation, never a number the
 * model wrote, and there is none for a question or when the user named an amount of their own.
 */
function recommendedDepositCard(
  prompt: string,
  proposed: CopilotActionPayload | undefined,
  portfolio: PortfolioSnapshot
): CopilotActionPayload | undefined {
  const intent = classifyCopilotIntent(prompt)
  const amount = portfolio ? recommendedVaultAmount(portfolio) : 0
  if (intent.kind !== 'other' || intent.question || !(amount > 0) || parseCopilotPromptAmount(prompt).status !== 'missing') return undefined
  const text = foldTurkish(prompt)
  const asksForAdvice = /strateg|stratej|tavsiye|\boner|ne yapmali|\b(?:optimal|propose|recommend|suggest|advice|advise)/.test(text)
  const reviewsPortfolio = proposed?.type === 'interactive_deposit' && /portfo|analiz|analyze/.test(text)
  if (!asksForAdvice && !reviewsPortfolio) return undefined
  return { type: 'interactive_deposit', title: `🏦 Deposit ${amount} USDC into YieldVault`, data: { amount } }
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
  if (intent.kind !== 'command' && intent.kind !== 'correction') {
    const card = recommendedDepositCard(userPrompt, result.actionPayload, portfolio)
    // The card is an extra: when the balance check refuses it, the advice still stands.
    const checked = card && await attachLiveQuote({ message: result.message, actionPayload: card }, walletAddress, portfolio)
    return { ...result, actionPayload: checked?.actionPayload }
  }
  const authoritativeResult = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, chatHistory, portfolio, liveMaxFeePerGas)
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
  if (payload?.type === 'interactive_vault_withdraw' && payload.data) {
    const quoteRes = await getCopilotVaultWithdrawQuote({
      walletAddress,
      withdrawMode: payload.data.withdrawMode,
      withdrawValue: String(payload.data.withdrawValue || ''),
      slippageBps: payload.data.slippageBps,
      speedTier: walletSettingsService.getCopilotSpeedTier(walletAddress),
    })
    if (!quoteRes.ok) return { ...result, message: quoteRes.error, actionPayload: undefined }
    return {
      ...result,
      actionPayload: {
        ...payload,
        title: `📤 Withdraw ${quoteRes.quote.amountDecimal} USDC from Yield Vault`,
        data: { ...payload.data, ...quoteRes.quote },
      },
    }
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
        impermanentLossRisk: pool.impermanentLossRisk,
        slippage: undefined,
        slippageBps: q.slippageBps,
        estimatedFeeUsdc: q.estimatedFeeUsdc,
        feeEstimateSource: q.feeEstimateSource,
        priceCheck: q.priceCheck,
        acceptedPoolPrice: undefined,
      },
    }
    return { ...result, actionPayload: nextLpPayload }
  }
  // Swaps, Arc transfers and LP drafts are checked below or above; the vault and bridges only here.
  if (payload && (isBridge || payload.type === 'interactive_deposit')) return checkDraftSpend(result, walletAddress, portfolio)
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
    const sendChainKey = findNetworkKey(String(data.chain || data.network || 'Arc_Testnet'), 'testnet')
    if (sendChainKey && sendChainKey !== 'Arc_Testnet') {
      // The portfolio and the Arc gas price say nothing about another chain.
      const checked = await checkDraftSpend(result, walletAddress, portfolio)
      if (!checked.actionPayload) return checked
      return {
        ...checked,
        actionPayload: { ...payload, data: { ...data, estimatedFeeUsdc: undefined, networkFee: await transferFeeOutsideArc(sendChainKey, sendTokenRaw) } },
      }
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

export function parseLocalIntentFallback(
  prompt: string,
  walletAddress?: string,
  livePrices?: TokenPriceMap,
  chatHistory?: CopilotMessage[],
  portfolio?: PortfolioSnapshot,
  liveMaxFeePerGas?: bigint,
  networkMode: NetworkMode = 'testnet',
  amountOverride?: CopilotPromptAmount
): { message: string; actionPayload?: CopilotActionPayload } {
  const intent = classifyCopilotIntent(prompt)
  if ('message' in intent) return { message: intent.message }
  let result: { message: string; actionPayload?: CopilotActionPayload }
  try {
    result = parseLocalIntent(prompt, walletAddress, livePrices, chatHistory, portfolio, liveMaxFeePerGas, networkMode, amountOverride)
  } catch (error) {
    return { message: (error as Error).message }
  }
  const payload = result.actionPayload
  if (!payload) return result
  if (payload.type === 'switch_network' || payload.type === 'unsupported_bridge' || payload.type === 'configure_session' || payload.type === 'interactive_earn_preview' || payload.type === 'interactive_borrow_preview') {
    return result
  }
  if (payload.type === 'gateway_preview' || payload.type === 'bridge_preview' || payload.type === 'interactive_claim_fees' || payload.type === 'interactive_lp_remove' || payload.type === 'interactive_vault_withdraw') {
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

const FIAT_UNIT = /^(?:tl|try|gbp|jpy|chf|(?:lira|sterlin|pound|yen)\p{L}*)$/u
const OTHER_COIN_UNIT = /^(?:usdt|dai|usde|pyusd|sol|bnb|matic|pol|avax|arb|op|link|uni|doge|xrp|trx|sui|(?:tether|solana)\p{L}*)$/u
/** Words that may touch the number: tokens, counters and case endings ("50usdc", "200e", "250yap"). */
const GLUED_UNIT = /^(?:cirbtc|usdc|eurc|w?eth|wbtc|btc|usd|eur|euro|avro|dolar|dollar|lp|af|adet|tane|yap|olsun|[yn]?[aeiu]$)/

function unsupportedUnit(word: string): { message: string } {
  return {
    message: `<strong>Unsupported currency / Desteklenmeyen para birimi.</strong><br/><br/>"${word}" cannot be used here, so no transaction was prepared. Write the amount in USDC, EURC, WETH or cirBTC. / Tutarı USDC, EURC, WETH veya cirBTC olarak yazın.`,
  }
}

/** An amount in a currency this app does not hold, or one that cannot be read, must never be spent as USDC. */
function amountUnitGuidance(prompt: string, allowsOtherCoins: boolean): { message: string } | undefined {
  const unit = promptAmountUnit(prompt)
  if (!unit) return undefined
  const word = foldTurkish(unit.word)
  if (FIAT_UNIT.test(word) || (!allowsOtherCoins && OTHER_COIN_UNIT.test(word))) {
    return unsupportedUnit(unit.word)
  }
  if (unit.glued && !allowsOtherCoins && !GLUED_UNIT.test(word)) {
    return {
      message: `<strong>Amount not understood / Tutar anlaşılmadı.</strong><br/><br/>I could not read "${unit.word}" after the number, so no transaction was prepared. Write the amount in digits, e.g. "5000 USDC". / Tutarı rakamla yazın.`,
    }
  }
  return undefined
}

function whichSendToken(): { message: string } {
  return {
    message: '<strong>Which token should be sent? / Hangi token gönderilsin?</strong><br/><br/>No transfer was prepared. Name one token, e.g. "send 10 USDC to 0x..." / "0x... adresine 10 USDC gönder".',
  }
}

/** "USDC yerine EURC", "EURC instead of USDC", "change USDC to EURC": only the draft's token can be replaced. */
function replacedToken(text: string, tokens: string[], current: string, canonical: (raw: string) => string): string[] | undefined {
  const T = COPILOT_TOKEN_PATTERN
  const replaced = text.match(new RegExp(`(${T})(?:'[a-z]+)?\\s+yerine|instead\\s+of\\s+(${T})|(${T})\\s+to\\s+${T}`, 'i'))
  if (!replaced || canonical(replaced[1] || replaced[2] || replaced[3]) !== current) return undefined
  return tokens.filter((token) => token !== current)
}

/** Verbs of a correction that may follow its amount: "miktarı 5 artır". */
const EDIT_VERB = /^(?:cikar|artir|azalt|yukselt|dusur|indir|ayarla)/

/** "1 ARC", "1 AAVE", "1 token": the word after the amount is what the user wants to send, and it is not USDC. */
function unknownUnitGuidance(prompt: string, mentions: ChainMention[]): { message: string } | undefined {
  const unit = promptAmountUnit(copilotInstructionText(prompt))
  if (!unit) return undefined
  const word = foldName(unit.word)
  if (/^(?:tokens?|coin)/.test(word)) return whichSendToken()
  // "1 Base'den", "1 Arc'ta": a network with its case ending is where the money is.
  if (isKnownWord(word) || EDIT_VERB.test(word) || mentions.some((m) => m.role && m.label.toLowerCase().startsWith(word))) return undefined
  return unsupportedUnit(unit.word)
}

/** A token that the chosen network does not hold here. Native ETH counts only where the network's own coin is ETH. */
function sendTokenNetworkGuidance(token: string, chainKey: string, networkMode: NetworkMode): { message: string } | undefined {
  if (chainKey === getActiveArcKey(networkMode) && token !== 'ETH') return undefined
  const network = getNetwork(chainKey)!
  const known: string[] = [...(hasNativeEth(chainKey) ? ['ETH'] : []), ...COPILOT_SEND_TOKENS.filter((symbol) => network.tokens?.[symbol])]
  if (known.includes(token)) return undefined
  return { message: `<strong>${token} cannot be sent on ${network.name} here.</strong>\n\nNo transfer was prepared. Tokens you can send on ${network.name}: ${known.join(', ')}.` }
}

/**
 * The one token a transfer names, read after the chain names are removed: "50 USDC on Ethereum" is USDC.
 * Two different tokens are asked, not guessed. `current` is the token of the draft being corrected.
 */
function resolveSendToken(prompt: string, networkMode: NetworkMode, chainKey: string, current?: string): { symbol: string } | { message: string } {
  const canonical = (raw: string) => sendTokenOnNetwork(raw, chainKey)
  const ask = whichSendToken()
  // "USDC.e" is a bridged token of its own, not USDC.
  const bridged = copilotInstructionText(prompt).match(/\busdc(?:\.e|-e|e)\b/i)?.[0]
  if (bridged) return unsupportedUnit(bridged)
  const scan = scanCopilotChains(prompt, networkMode, 'send')
  const text = scan.rest
  let tokens: string[] = [...new Set((text.match(new RegExp(COPILOT_TOKEN_PATTERN, 'gi')) || []).map(canonical))]
  if (tokens.length === 0) {
    const instruction = foldTurkish(copilotInstructionText(prompt)).replace(/0x[a-f0-9]{40}/g, ' ')
    if (/\d\s*ethereum\b(?!\s*(?:ag|network|chain|zincir|mainnet|ana|sepolia|test))/.test(instruction)) return { symbol: canonical('eth') }
    if (scan.mentions.some((m) => m.label === 'Eth' && m.role === 'from')) return { symbol: canonical('eth') }
    const namesNetwork = /\b(?:ag[a-z]{0,4}|network|chain|zincir[a-z]*)\b/.test(instruction)
    if (!namesNetwork && scan.mentions.some((m) => m.label === 'Ethereum' && !m.role)) return ask
    return unknownUnitGuidance(prompt, scan.mentions) ?? { symbol: current || 'USDC' }
  }
  if (current && tokens.length === 2) {
    const next = replacedToken(text, tokens, current, canonical)
    if (!next) return ask
    tokens = next
  }
  if (tokens.length !== 1) return ask
  if (tokens[0] === 'WBTC') return unsupportedBtcGuidance()
  if (tokens[0] !== 'ETH' && !isSupportedCopilotSendToken(tokens[0])) {
    return { message: '<strong>Unsupported transfer token.</strong><br/><br/>Choose USDC, EURC, WETH, or cirBTC.' }
  }
  return { symbol: tokens[0] }
}

/** The address a bridge names, or undefined for the user's own wallet. A malformed one is refused, never dropped. */
/** An ENS name is the recipient, and this app cannot resolve one. A full address next to it is used instead. */
function ensGuidance(prompt: string): { message: string } | undefined {
  if (!mentionsEnsName(copilotInstructionText(prompt)) || /0x[a-z0-9]/i.test(prompt)) return undefined
  return {
    message: '<strong>ENS names are not supported / ENS adları desteklenmiyor.</strong><br/><br/>Ask Arco cannot look up the wallet behind a .eth name, so no transaction was prepared. Write the recipient\'s 0x address. / Alıcının 0x ile başlayan adresini yazın; işlem hazırlanmadı.',
  }
}

function bridgeRecipient(prompt: string): { recipient?: string } | { message: string } {
  const ens = ensGuidance(prompt)
  if (ens) return ens
  const addresses = [...new Set((copilotInstructionText(prompt).match(/0x[a-z0-9]*/gi) || []).map((a) => a.toLowerCase()))]
  if (addresses.length === 0) return {}
  if (addresses.length > 1) {
    return { message: '<strong>Which recipient? / Hangi alıcı?</strong><br/><br/>You named more than one address, so no bridge was prepared. Write one recipient address. / Tek bir alıcı adresi yazın.' }
  }
  const recipient = prompt.match(/0x[a-z0-9]*/i)![0]
  if (!isValidEvmAddress(recipient) || isZeroAddress(recipient)) {
    return { message: '<strong>Invalid recipient / Geçersiz alıcı.</strong><br/><br/>The recipient must be a non-zero 0x address with 40 characters after 0x. No bridge was prepared. / Köprü hazırlanmadı.' }
  }
  const problem = recipientAddressProblem(recipient)
  return problem ? { message: problem } : { recipient }
}

/**
 * Refuses a transfer whose address is not exactly 40 hex characters, or that names several addresses.
 * A longer one must never be cut to its first 40: that is a different wallet, and the leftover digits
 * would be read as the amount. Of several, the first must never be paid silently.
 */
function recipientGuidance(prompt: string): { message: string } | undefined {
  const ens = ensGuidance(prompt)
  if (ens) return ens
  // "0x…ya" / "0x…ye" is a case ending without its apostrophe; "0x…e" could be a 41st character, so it is asked.
  const isWhole = (address: string) => /^0x[a-f0-9]{40}(?:y[ae])?$/i.test(address)
  const written: string[] = copilotInstructionText(prompt).match(/(?<![\p{L}\d])0x[\p{L}\d]*/giu) || []
  // The recipient may also follow a quoted memo, which the instruction text leaves out.
  const used = prompt.match(/0x[a-f0-9]{40}[\p{L}\d]*/iu)?.[0]
  if (written.every(isWhole) && (!used || isWhole(used))) {
    // An address inside a trailing memo is only text; it counts when the instruction itself names none.
    const named: string[] = written.length > 0 ? written : prompt.match(/0x[a-f0-9]{40}/gi) || []
    const problem = named.map((address) => recipientAddressProblem(address.slice(0, 42))).find(Boolean)
    if (problem) return { message: problem }
    if (new Set(named.map((address) => address.slice(0, 42).toLowerCase())).size < 2) return undefined
    return {
      message: '<strong>Which recipient? / Hangi alıcı?</strong><br/><br/>You named more than one address, so no transfer was prepared. Ask Arco sends to one address at a time: write one recipient per command. / Her komutta tek bir alıcı adresi yazın; gönderim hazırlanmadı.',
    }
  }
  return {
    message: '<strong>Invalid recipient / Geçersiz alıcı.</strong><br/><br/>A wallet address has exactly 40 characters (0-9, a-f) after 0x. The one you wrote does not, so no transfer was prepared. Copy the full address and try again. / Adres 0x sonrasında tam 40 karakter olmalı; gönderim hazırlanmadı.',
  }
}

/** The address the sentence itself names; one inside a memo counts only when the sentence names none. */
function writtenRecipient(prompt: string): string | undefined {
  const address = /0x[a-f0-9]{40}/i
  return (copilotInstructionText(prompt).match(address) ?? prompt.match(address))?.[0]
}

/** The same check for a new send command, before its amount is read or a model is called. */
export function sendRecipientGuidance(prompt: string): { message: string } | undefined {
  const intent = classifyCopilotIntent(prompt)
  if (intent.kind !== 'command') return undefined
  const names = readRecipientNames(prompt)
  return (intent.action === 'send' ? recipientGuidance(prompt) : ensGuidance(prompt)) ?? (names.problem ? recipientNameGuidance(names) : undefined)
}

/** A name that is not saved, or fits two contacts, is never skipped: the rest of the sentence would pay someone else. */
function recipientNameGuidance(names: Extract<NameReading, { problem: string }>): { message: string } {
  if (names.problem === 'ens') {
    return { message: '<strong>ENS names are not supported.</strong>\n\nNo transfer was prepared for anyone. Write the 0x address of each recipient, or save it under a name first.' }
  }
  if (names.problem === 'ambiguous') {
    return { message: `<strong>Two contacts fit "${names.name}".</strong>\n\nNo transfer was prepared. Write "my contacts" / "kişilerim" to see both, then use the full name or the address.` }
  }
  if (names.problem === 'for-contact') {
    return { message: `<strong>Should this go to ${names.name}, or to your own wallet?</strong>\n\nNothing was prepared. Write the request again with the name as the recipient, e.g. "to Ahmet" / "Ahmet'e", or without the name.` }
  }
  if (names.problem === 'network-or-contact') {
    return {
      message: `<strong>Unsupported network or contact / Desteklenmeyen ağ veya kişi.</strong>\n\n"${names.name}" is neither a network Ask Arco supports nor one of your saved contacts. Nothing was prepared.`,
    }
  }
  return {
    message: `<strong>Recipient required.</strong>\n\n"${names.name}" is not one of your saved contacts, so no transfer was prepared. Each wallet has its own contacts. Write the 0x address, or save it first, e.g. "save 0x... as Ahmet" / "0x... adresini Ahmet olarak kaydet".`,
  }
}

const MAX_LISTED_TRANSFERS = 10

/** Several recipients in one command: a card that lists every transfer. Each is opened, checked and signed on its own in the Send tab. */
export function prepareTransferList(
  prompt: string,
  walletAddress: string | undefined,
  portfolio: PortfolioSnapshot | undefined,
  networkMode: NetworkMode
): { message: string; actionPayload?: CopilotActionPayload } | undefined {
  const intent = classifyCopilotIntent(prompt)
  if (intent.kind !== 'command' || intent.action !== 'send') return undefined
  const instruction = copilotInstructionText(prompt)
  const written: string[] = instruction.match(/(?<![\p{L}\d])0x[\p{L}\d]*/giu) || []
  // A malformed address, or "from 0x… to 0x…", is answered by the single-transfer rules.
  if (!written.every((address) => /^0x[a-f0-9]{40}(?:y[ae])?$/i.test(address)) || /\bfrom\s+0x/i.test(instruction)) return undefined
  const list = readRecipientList(instruction)
  if (!list) return undefined
  const badAddress = written.map((address) => recipientAddressProblem(address.slice(0, 42))).find(Boolean)
  if (badAddress) return { message: badAddress }

  if (list.kind === 'problem' && list.problem === 'repeated') {
    return { message: '<strong>One recipient is named twice.</strong>\n\nNo transfer was prepared. Write each recipient once.' }
  }
  if (extractCopilotMemo(prompt)) {
    return { message: '<strong>A list of transfers cannot carry a memo.</strong>\n\nNothing was prepared. Write it again without the memo, or send to one recipient at a time.' }
  }
  if (parseBalanceShare(instruction) !== undefined) {
    return { message: '<strong>Write the amount for a list.</strong>\n\nNo transfer was prepared. A share of your balance works for one recipient only; for several, write e.g. "5 USDC each" / "5\'er USDC".' }
  }
  const arcKey = getActiveArcKey(networkMode)
  const chain = resolveSingleChain(prompt, networkMode, 'send', arcKey)
  const sendToken = resolveSendToken(prompt, networkMode, chain.ok ? chain.key : arcKey)
  if ('message' in sendToken) return sendToken
  const token = sendToken.symbol
  if (list.kind === 'problem') {
    if (list.problem === 'amount-invalid') return { message: list.message }
    if (list.problem === 'each-or-total') {
      return { message: `<strong>Is ${list.amount} ${token} for each recipient, or for all of them together?</strong>\n\nNo transfer was prepared. Write the request again with "${list.amount} ${token} each" / "${list.amount}'er ${token}", or with "${list.amount} ${token} in total" / "toplam ${list.amount} ${token}".` }
    }
    if (list.problem === 'amount-missing') {
      return { message: `<strong>Amount required.</strong>\n\nNo transfer was prepared. Write how much ${token} each recipient gets.` }
    }
    return { message: '<strong>The amounts of this list are unclear.</strong>\n\nNo transfer was prepared. Give everyone the same amount ("5 USDC each" / "5\'er USDC"), or write one amount after each recipient, all in the same token.' }
  }
  if (list.transfers.length > MAX_LISTED_TRANSFERS) {
    return { message: `<strong>This list is too long.</strong>\n\nNo transfer was prepared. Write at most ${MAX_LISTED_TRANSFERS} recipients in one message.` }
  }
  if (list.transfers.some(({ recipient }) => isZeroAddress(recipient))) {
    return { message: '<strong>Invalid recipient.</strong>\n\nThat is the zero address (0x000…000); sending there would permanently burn the funds.' }
  }
  if (walletAddress && list.transfers.some(({ recipient }) => recipient.toLowerCase() === walletAddress.toLowerCase())) {
    return { message: '<strong>Your own wallet is on this list.</strong>\n\nNo transfer was prepared. Write the list again without it.' }
  }

  const decimals = COPILOT_SEND_DECIMALS[token]
  const amounts = list.kind === 'split' ? [list.total] : list.transfers.map(({ amount }) => amount!)
  for (const amount of amounts) {
    const check = validateSendAmount(Number(amount), token)
    if (!check.ok) return { message: `<strong>Invalid amount.</strong>\n\n${check.error}` }
  }
  const total = amounts.reduce((sum, amount) => sum + parseUnits(amount, decimals), 0n)
  if (list.kind === 'split' && total % BigInt(list.transfers.length) !== 0n) {
    return { message: `<strong>${list.total} ${token} cannot be divided evenly by ${list.transfers.length}.</strong>\n\nNo transfer was prepared, because the amounts would have to be rounded. Write the amount for each recipient instead.` }
  }
  const transfers = list.transfers.map(({ recipient, amount }) => ({
    recipient,
    amount: amount ?? formatUnits(total / BigInt(list.transfers.length), decimals),
  }))
  const totalDecimal = formatUnits(total, decimals)

  if (!chain.ok) return { message: chain.message }
  const missingToken = sendTokenNetworkGuidance(token, chain.key, networkMode)
  if (missingToken) return missingToken
  const network = getNetwork(chain.key)!.name
  const available = chain.key === arcKey ? availableTokenBalance(portfolio, token) : null
  if (available !== null && Number(totalDecimal) > available) {
    return { message: `<strong>Insufficient balance.</strong>\n\nYou have ${available} ${token} available on ${network}, but this list needs ${totalDecimal} ${token}.` }
  }
  return {
    message: `Your list has ${transfers.length} transfers on ${network}, ${totalDecimal} ${token} in total. Nothing is sent from here: the button opens them one by one in the Send tab, and you sign each one there.`,
    actionPayload: {
      type: 'transfer_list',
      title: 'Transfer List',
      data: { transfers, totalDecimal, tokenSymbol: token, chain: chain.key, network, networkMode },
    },
  }
}

/** The Memo contract exists only on Arc; elsewhere the transfer would be refused after the user confirmed it. */
function memoNetworkGuidance(networkName: string): { message: string } {
  return {
    message: `<strong>A memo can only be added on Arc / Not yalnızca Arc ağında eklenebilir.</strong><br/><br/>A transfer on ${networkName} cannot carry a memo, so nothing was prepared or changed. Write the command without the memo, or send on Arc. / ${networkName} ağındaki transfere not eklenemediği için hiçbir şey hazırlanmadı veya değişmedi. Komutu notsuz yazın ya da Arc ağından gönderin.`,
  }
}

/** Native ETH is not WETH here: outside Arc the Bridge tab wraps it first, and only a browser wallet can. */
const bridgeTokenSymbol = (raw: string): string => (/^eth(?:ereum)?$/i.test(raw) ? 'ETH' : canonicalCopilotTokenSymbol(raw))

/** The one token a bridge names, read after the network names are removed. Two tokens are asked, never guessed. */
function resolveBridgeToken(prompt: string, networkMode: NetworkMode, current?: string): { symbol: string } | { message: string } {
  const text = scanCopilotChains(prompt, networkMode, 'bridge').rest
  const ask = { message: '<strong>Which token should be bridged?</strong>\n\nA bridge moves one token and does not change it into another. Nothing was prepared or changed. Name one token: USDC, EURC, WETH or cirBTC.' }
  let tokens: string[] = [...new Set((text.match(new RegExp(COPILOT_TOKEN_PATTERN, 'gi')) || []).map(bridgeTokenSymbol))]
  if (tokens.length === 0) {
    // "1 ethereum köprüle" counts a coin, although the word is also a network.
    const counted = /\d\s*ethereum\b(?!\s*(?:ag|network|chain|zincir|mainnet|ana|sepolia|test))/.test(foldTurkish(copilotInstructionText(prompt)))
    return counted ? ask : { symbol: current || 'USDC' }
  }
  if (current && tokens.length === 2) tokens = replacedToken(text, tokens, current, bridgeTokenSymbol) ?? tokens
  if (tokens.length !== 1) return ask
  if (tokens[0] === 'WBTC') {
    return { message: '<strong>Which Bitcoin token?</strong>\n\nWBTC and BTC cannot be bridged here. Nothing was prepared or changed. The Bitcoin token on Arc is cirBTC; write cirBTC if you mean that one.' }
  }
  if (tokens[0] === 'af-USDC') {
    return { message: '<strong>Vault shares cannot be bridged.</strong>\n\nNothing was prepared or changed. Withdraw USDC from the vault first, then bridge the USDC.' }
  }
  return { symbol: tokens[0] }
}

/** True for a bridge command that is not plainly USDC. Its card is built from the user's words alone, without the model. */
export function isTokenBridgeCommand(prompt: string, networkMode: NetworkMode): boolean {
  const intent = classifyCopilotIntent(prompt)
  if (intent.kind !== 'command' || intent.action !== 'bridge') return false
  const token = resolveBridgeToken(prompt, networkMode)
  return 'message' in token || token.symbol !== 'USDC'
}

/**
 * A bridge card from a command, or from a correction of the card in `previous`. USDC is confirmed on the card itself.
 * EURC, WETH and cirBTC get a card that opens the Bridge tab, which owns their fees, wrapping and wallet rules.
 */
function prepareBridge(
  prompt: string,
  networkMode: NetworkMode,
  promptAmount: CopilotPromptAmount,
  previous?: CopilotActionPayload
): { message: string; actionPayload?: CopilotActionPayload } {
  const draft = previous?.data
  if (!previous && extractCopilotMemo(prompt)) {
    return { message: '<strong>A bridge cannot carry a memo.</strong>\n\nNothing was prepared or changed. Write it again without the memo.' }
  }
  const named = resolveBridgeToken(prompt, networkMode, previous ? String(draft?.tokenSymbol || 'USDC') : undefined)
  if ('message' in named) return named
  const isUsdc = named.symbol === 'USDC'
  const share = parseBalanceShare(copilotInstructionText(prompt)) !== undefined
  const amount = promptAmount.status === 'valid' ? promptAmount.amount : share ? 0 : Number(draft?.amount) || 0
  const amountDecimal = promptAmount.status === 'valid' ? promptAmount.decimal : amount > 0 ? String(draft?.amountDecimal || numberToExactDecimal(amount)) : undefined
  if (isUsdc && !(amount > 0)) {
    return { message: `<strong>Valid amount required.</strong>\n\n${previous ? 'Please include a positive USDC bridge amount.' : 'Please include a positive USDC amount to bridge.'}` }
  }

  const route = previous ? revisedBridgeRoute(prompt, networkMode, draft, named.symbol) : resolveBridgeChains(prompt, networkMode, named.symbol)
  if (!route.ok) return { message: route.message }
  const address = bridgeRecipient(prompt)
  if ('message' in address) return address
  const recipient = address.recipient || draft?.recipient
  const source = getNetwork(route.from)!
  const fromChain = source.name
  const toChain = getNetwork(route.to)!.name
  if (isUsdc) {
    return {
      message: previous
        ? 'I have updated your USDC bridge over Circle CCTP. Review and confirm it below.'
        : 'I have prepared your USDC bridge over Circle CCTP. Review and confirm it below.',
      actionPayload: { type: 'interactive_bridge', title: `🌉 Bridge ${amount} USDC (${fromChain} ➔ ${toChain})`, data: { fromChain, toChain, amount, ...(recipient ? { recipient } : {}), networkMode } },
    }
  }

  // Arc has no native ETH, so "ETH" there is WETH, as in swaps and transfers.
  const token = named.symbol === 'ETH' && !(source.nativeCurrency?.symbol === 'ETH' && source.tokens.WETH) ? 'WETH' : named.symbol
  if (amountDecimal) {
    const decimals = COPILOT_SEND_DECIMALS[token === 'ETH' ? 'WETH' : token]
    if ((amountDecimal.split('.')[1] || '').length > decimals) {
      return { message: `<strong>Invalid amount.</strong>\n\nAmount is more precise than ${token} supports (max ${decimals} decimals).` }
    }
  }
  return {
    message: `Your ${token} bridge from ${fromChain} to ${toChain} is ready to review. Open the Bridge tab with the button; you sign it there.${amountDecimal ? '' : '\n\nThe amount is left empty: enter it or press Max in that tab, which reads your exact balance.'}`,
    actionPayload: {
      type: 'bridge_preview',
      title: `${token} Bridge`,
      data: {
        tokenSymbol: token, fromChain, toChain, fromKey: route.from, toKey: route.to, networkMode,
        ...(amountDecimal ? { amount, amountDecimal } : {}),
        ...(recipient ? { recipient } : {}),
      },
    },
  }
}

/** The draft's route with the networks this correction names. A draft without chains was shown with the executor's defaults. */
function revisedBridgeRoute(prompt: string, networkMode: NetworkMode, draft: Record<string, any> | undefined, token: string): ReturnType<typeof reviseBridgeChains> {
  const from = findNetworkKey(String(draft?.fromChain || getNetwork(getActiveArcKey(networkMode))!.name), networkMode)
  const to = findNetworkKey(String(draft?.toChain || (networkMode === 'mainnet' ? 'Base' : 'Ethereum Sepolia')), networkMode)
  if (!from || !to) return { ok: false, message: 'Please write a complete new bridge command with both networks / Lütfen iki ağı da içeren yeni bir köprü komutu yazın.' }
  return reviseBridgeChains(prompt, networkMode, { from, to }, token)
}

/** Which network a Gateway card names. Nothing is guessed: Arc applies only when the user names no network. */
function gatewayNetwork(
  instruction: string,
  action: GatewayAction,
  networkMode: NetworkMode,
  fallback: string
): { key: string; rest: string } | { message: string } {
  const { text, located } = gatewayRouteText(instruction)
  const hasAddress = /0x[a-f0-9]{40}/i.test(instruction)
  let scan = scanCopilotChains(text, networkMode, 'bridge')
  // "Can'a gönder 0x…" names a person; the address already says who is paid.
  if (action === 'spend' && hasAddress && scan.unknown.length > 0) scan = scanCopilotChains(text, networkMode, 'send')
  const rejected = rejectUnusable(scan, networkMode)
  if (rejected) return { message: rejected.message }
  const named = scan.mentions.filter((mention) => mention.role !== 'replaced')
  const keys = (mentions: typeof named) => [...new Set(mentions.map((mention) => mention.key!))]
  const all = keys(named)
  if (action === 'deposit' && all.length > 1) {
    return { message: '<strong>Which network should the USDC leave?</strong>\n\nA Gateway deposit happens on one network, and you named more than one. No deposit was prepared. Write only the network that holds the USDC.' }
  }
  if (action === 'spend') {
    const to = keys(named.filter((mention) => mention.role === 'to'))
    if (located || named.some((mention) => mention.role === 'from') || (to.length === 1 && all.length > 1)) {
      return { message: '<strong>Only the destination network can be chosen here.</strong>\n\nThe Send tab picks the network whose Gateway balance covers the transfer. No transfer was prepared. Name only the network the USDC should arrive on. To choose the source yourself, use the Bridge tab in Gateway mode.' }
    }
    if (all.length > 1) return { message: '<strong>Which network should it arrive on?</strong>\n\nYou named more than one, so no transfer was prepared. Write one destination network.' }
  }
  const key = all[0] ?? fallback
  if (/^Solana/.test(key)) {
    return { message: '<strong>Ask Arco prepares Gateway cards for EVM networks only.</strong>\n\nNothing was prepared. For Solana, use the Unified Balance or Send tab with your Solana wallet connected.' }
  }
  if (!getGatewaySupportedChainsForMode(networkMode).includes(key)) {
    const names = getGatewaySupportedChainsForMode(networkMode).filter((chain) => !/^Solana/.test(chain)).map((chain) => getNetwork(chain)?.name || chain)
    return { message: `<strong>Circle Gateway does not work on ${getNetwork(key)?.name || key}.</strong>\n\nNothing was prepared. Supported networks: ${names.join(', ')}.` }
  }
  return { key, rest: scan.rest }
}

/**
 * "Gateway'e 50 USDC yatır", "Gateway'den Base'e 20 USDC çek", or a correction of such a card (`previous`).
 * The card only opens the Unified Balance or Send tab with the form filled in: the user signs there.
 */
export function prepareGatewayCard(
  prompt: string,
  networkMode: NetworkMode,
  walletAddress?: string,
  previous?: Record<string, any>
): { message: string; actionPayload?: CopilotActionPayload } | undefined {
  const intent = classifyCopilotIntent(prompt)
  const action: GatewayAction | undefined = previous
    ? previous.action === 'spend' ? 'spend' : 'deposit'
    : intent.kind !== 'command' ? undefined : intent.action === 'gateway_spend' ? 'spend' : intent.action === 'gateway_deposit' ? 'deposit' : undefined
  if (!action) return undefined
  const instruction = copilotInstructionText(prompt)
  const badRecipient = recipientGuidance(prompt)
  if (badRecipient) return badRecipient
  if (extractCopilotMemo(prompt)) {
    return { message: '<strong>A Gateway transfer cannot carry a memo.</strong>\n\nNothing was prepared or changed. Write it again without the memo, or send from your wallet on Arc.' }
  }
  const amount = parseCopilotPromptAmount(prompt)
  if (amount.status === 'ambiguous' || amount.status === 'invalid') return { message: amount.message }
  if (amount.status === 'valid') {
    const unreadable = amountUnitGuidance(prompt, false)
    if (unreadable) return unreadable
    const checked = validateSendAmount(amount.amount, 'USDC')
    if (!checked.ok) return { message: `<strong>Invalid amount.</strong>\n\n${checked.error}` }
  }
  const arcKey = getActiveArcKey(networkMode)
  const network = gatewayNetwork(instruction, action, networkMode, String(previous?.chain || arcKey))
  const address = instruction.match(/0x[a-f0-9]{40}/i)?.[0]
  // "Ahmet'e 20 USDC gönder" names a person where a network could stand; the address is what is missing.
  const needsRecipient = action === 'spend' && !previous && !address && !goesToOwnWallet(instruction)
  const whereTo = { message: '<strong>Where should it go?</strong>\n\nNo transfer was prepared. Write the recipient address, or the network to bring it to your own wallet, e.g. "send 20 USDC from Gateway to 0x..." / "Gateway\'den Base\'e 20 USDC çek".' }
  if ('message' in network) return needsRecipient && scanCopilotChains(gatewayRouteText(instruction).text, networkMode, 'bridge').mentions.length === 0 ? whereTo : network
  if (needsRecipient && !scanCopilotChains(gatewayRouteText(instruction).text, networkMode, 'bridge').mentions.some((mention) => mention.role === 'to')) return whereTo
  if (mentionsNonUsdcToken(network.rest)) {
    return { message: '<strong>The Gateway balance holds USDC only.</strong>\n\nNothing was prepared or changed. Swap to USDC first, or write the amount in USDC.' }
  }
  if (action === 'deposit' && address && address.toLowerCase() !== walletAddress?.toLowerCase()) {
    return { message: '<strong>A deposit goes to your own Gateway balance.</strong>\n\nIt has no recipient, so nothing was prepared. To pay someone, write e.g. "send 20 USDC from Gateway to 0x...".' }
  }
  if (address && isZeroAddress(address)) return { message: '<strong>Invalid recipient.</strong>\n\nThat is the zero address (0x000…000); sending there would permanently burn the funds.' }
  const recipient = action === 'spend' ? address ?? previous?.recipient ?? walletAddress : undefined
  const toOwnWallet = action === 'spend' && !address && (previous ? Boolean(previous.toOwnWallet) : true)
  if (action === 'spend' && !recipient) {
    return { message: '<strong>Connect a wallet first.</strong>\n\nThis transfer goes to your own wallet, and Ask Arco does not know its address yet.' }
  }
  const amountDecimal = amount.status === 'valid' ? amount.decimal : previous?.amountDecimal
  if (previous && amount.status !== 'valid' && !address && network.key === previous.chain) return draftFieldGuidance({ type: 'gateway_preview', title: '', data: previous })
  const networkName = getNetwork(network.key)?.name || network.key
  const lead = action === 'deposit'
    ? `Your Gateway deposit from ${networkName} is ready to review. Open the Unified Balance tab with the button; you sign it there.`
    : `Your transfer from the Gateway balance to ${networkName} is ready to review. Open the Send tab with the button; you sign it there.`
  return {
    message: `${lead}${amountDecimal ? '' : '\n\nThe amount is left empty: enter it or press Max in that tab, which reads your exact balance.'}`,
    actionPayload: {
      type: 'gateway_preview',
      title: action === 'deposit' ? 'Gateway Deposit' : 'Gateway Transfer',
      data: {
        action, chain: network.key, network: networkName, networkMode,
        ...(amountDecimal ? { amountDecimal } : {}),
        ...(recipient ? { recipient } : {}),
        ...(toOwnWallet ? { toOwnWallet } : {}),
      },
    },
  }
}

function arcOnlySwapGuidance(chainKey: string): { message: string } {
  return {
    message: `<strong>Unsupported swap network / Desteklenmeyen swap ağı.</strong><br/><br/>In Testnet mode swaps run on Arc Testnet only, not on ${getNetwork(chainKey)?.name || chainKey}. No swap was prepared.`,
  }
}

function prepareVaultWithdraw(
  prompt: string,
  walletAddress: string | undefined,
  defaultSlippage: number,
  previous?: Record<string, any>
): { message: string; actionPayload?: CopilotActionPayload } {
  const recipient = prompt.match(/0x[a-f0-9]{40}/i)?.[0]
  if (recipient && recipient.toLowerCase() !== walletAddress?.toLowerCase()) {
    return {
      message: '<strong>Vault withdrawals go to your own wallet only / Vault çekimi yalnızca kendi cüzdanınıza yapılır.</strong><br/><br/>No transaction was prepared. Withdraw first, then send the USDC in a separate command.',
    }
  }
  if (mentionsNonUsdcToken(copilotInstructionText(prompt).toLowerCase())) {
    return {
      message: '<strong>The yield vault pays out USDC only / Vault yalnızca USDC öder.</strong><br/><br/>No withdrawal was prepared. Withdraw USDC first, then swap it in a separate command.',
    }
  }
  const slippage = extractSlippageFromPrompt(prompt, previous?.slippageBps ? previous.slippageBps / 100 : defaultSlippage)
  const parsed = parseVaultWithdrawAmount(prompt)
  const slippageChanged = previous && swapPercentToBps(slippage) !== previous.slippageBps
  if (parsed.status !== 'valid' && !(parsed.status === 'missing' && slippageChanged)) return { message: parsed.message }
  const { withdrawMode, withdrawValue } = parsed.status === 'valid' ? parsed : previous!
  return {
    message: `I have ${previous ? 'updated' : 'prepared'} your yield vault withdrawal on Arc Testnet. Review the USDC you receive and confirm; it goes to your connected wallet.`,
    actionPayload: {
      type: 'interactive_vault_withdraw',
      title: '📤 Withdraw from Yield Vault',
      data: { withdrawMode, withdrawValue, slippageBps: swapPercentToBps(slippage) },
    },
  }
}

function usdcOnlyVaultGuidance(): { message: string } {
  return {
    message: '<strong>The yield vault accepts USDC only / Vault yalnızca USDC kabul eder.</strong><br/><br/>No deposit was prepared. Swap to USDC first, or write the amount in USDC, e.g. "deposit 50 USDC into vault".',
  }
}

function mentionsNonUsdcToken(p: string): boolean {
  const tokens = p.match(new RegExp(COPILOT_TOKEN_PATTERN, 'gi')) || []
  return tokens.some((token) => !['USDC', 'af-USDC'].includes(canonicalCopilotTokenSymbol(token)))
}

/** Changes only the side of a swap draft the user named; an unclear side is asked, not guessed. */
function reviseSwapPair(
  p: string,
  draft: { fromTok: string; toTok: string },
  T: string = COPILOT_TOKEN_PATTERN,
  norm: (token: string) => string = canonicalCopilotTokenSymbol
): { fromTok: string; toTok: string } | { message: string } {
  const mentioned: string[] = [...new Set((p.match(new RegExp(T, 'gi')) || []).map((token) => norm(token) as string))]
  if (T === COPILOT_TOKEN_PATTERN && mentioned.includes('WBTC')) return unsupportedBtcGuidance()
  const ask = {
    message: '<strong>Which token should change? / Hangi token değişsin?</strong><br/><br/>Name the side, e.g. "change it to WETH", "from EURC" or "EURC yerine WETH".',
  }
  let { fromTok, toTok } = draft
  const replaceTr = p.match(new RegExp(`(${T})(?:'[a-z]+)?\\s+yerine\\s+(?:${PROMPT_AMOUNT})?(${T})`, 'i'))
  const insteadOf = p.match(new RegExp(`(${T})\\s+instead\\s+of\\s+(${T})`, 'i'))
  const pair = p.match(new RegExp(`(?:from\\s+)?(${T})\\s+to\\s+(${T})`, 'i'))
  const from = p.match(new RegExp(`from\\s+(${T})|(${T})['’]?(?:den|dan|ten|tan)(?![a-z])`, 'i'))
  const to = p.match(new RegExp(`\\bto\\s+(${T})|(${T})['’](?:ye|ya|e|a)(?![a-z])`, 'i'))
  if (replaceTr || insteadOf) {
    const oldTok = norm(replaceTr ? replaceTr[1] : insteadOf![2])
    const newTok = norm(replaceTr ? replaceTr[2] : insteadOf![1])
    if (oldTok === fromTok) fromTok = newTok
    else if (oldTok === toTok) toTok = newTok
    else return ask
  } else if (pair) {
    // "change EURC to WETH" replaces one side; "from WETH to USDC" names both.
    if (/\b(?:change|replace)\b/.test(p) && !/\bfrom\b/.test(p)) {
      if (norm(pair[1]) === fromTok) fromTok = norm(pair[2])
      else if (norm(pair[1]) === toTok) toTok = norm(pair[2])
      else return ask
    } else {
      fromTok = norm(pair[1])
      toTok = norm(pair[2])
    }
  } else if (from || to) {
    if (from) fromTok = norm(from[1] || from[2])
    if (to) toTok = norm(to[1] || to[2])
  } else {
    const added = mentioned.filter((token) => token !== fromTok && token !== toTok)
    if (added.length > 1 || (added.length === 1 && added[0] === 'USDC')) return ask
    if (added.length === 1) toTok = added[0]
  }
  if (fromTok === toTok) return { message: '<strong>Choose two different tokens / İki farklı token seçin.</strong>' }
  return { fromTok, toTok }
}

const TR_DATIVE = '(?:[iıuü]?m)?[yn]?[ea]'
const TR_ABLATIVE = '(?:[iıuü]?m)?[dt][ea]n'
const TR_ACCUSATIVE = '[yn]?[iıuü]|[iıuü]?m[iıuü]'

/** Turkish pair: case endings and the verb decide which token is spent. */
function extractTurkishSwapPair(p: string, symbols: string): { from: string; to: string } | undefined {
  const mentions = [...p.matchAll(new RegExp(`(?<![\\p{L}\\d])(${symbols})(?:['’]?(${TR_ABLATIVE}|${TR_DATIVE}|${TR_ACCUSATIVE}))?(?![\\p{L}\\d])(\\s+(?:ile|verip|karşılığı|karsiligi)(?![\\p{L}]))?`, 'giu'))]
    .map((m) => ({ symbol: m[1], ending: (m[2] || '').toLowerCase(), pays: Boolean(m[3]) }))
  if (mentions.length !== 2 || mentions[0].symbol.toLowerCase() === mentions[1].symbol.toLowerCase()) return undefined
  const is = (ending: string, pattern: string) => new RegExp(`^(?:${pattern})$`, 'u').test(ending)
  // "100 USDC'ye ETH al" prices the purchase; with every other verb the dative is the destination.
  const isPurchase = /(?<!\p{L})(?:al|almak)(?!\p{L})/u.test(p)
  const spends = (m: { ending: string; pays: boolean }) =>
    m.pays || is(m.ending, TR_ABLATIVE) || (isPurchase && is(m.ending, TR_DATIVE))
  const receives = (m: { ending: string; pays: boolean }) =>
    !m.pays && (isPurchase ? is(m.ending, TR_ACCUSATIVE) : is(m.ending, TR_DATIVE))
  const [a, b] = mentions
  const aFirst = spends(a) || receives(b)
  const bFirst = spends(b) || receives(a)
  if (aFirst === bFirst) return undefined
  return aFirst ? { from: a.symbol, to: b.symbol } : { from: b.symbol, to: a.symbol }
}

/** Prepares a new Mainnet swap, or revises `previous` without moving it to another network. */
function prepareMainnetSwap(
  prompt: string,
  defaultSlippage: number,
  previous?: Record<string, any>,
  amountOverride?: CopilotPromptAmount
): { message: string; actionPayload?: CopilotActionPayload } {
  const p = copilotInstructionText(prompt).toLowerCase().trim()
  const promptAmount = amountOverride || parseCopilotPromptAmount(prompt)
  if (promptAmount.status === 'ambiguous' || promptAmount.status === 'invalid') return { message: promptAmount.message }
  const hasAmount = promptAmount.status === 'valid'
  const amount = hasAmount ? promptAmount.amount : Number(previous?.amount)
  const amountDecimal = hasAmount ? promptAmount.decimal : String(previous?.amountDecimal || numberToExactDecimal(amount) || '')
  if (!Number.isFinite(amount) || amount <= 0) {
    return { message: '<strong>Valid amount required.</strong>\n\nPlease include a positive amount to swap.' }
  }

  const draftChain = previous
    ? findNetworkKey(String(previous.chain || previous.fromChain || previous.network || ''), 'mainnet')
    : 'Arc'
  if (!draftChain) return { message: 'Please write a complete new swap command with its network / Lütfen ağı da içeren yeni bir swap komutu yazın.' }
  const swapChain = resolveSingleChain(prompt, 'mainnet', 'swap', draftChain)
  const swapNet = swapChain.ok ? getNetwork(swapChain.key) : undefined
  if (!swapChain.ok || !swapNet || !MAINNET_SWAP_CHAIN_KEYS.includes(swapChain.key as MainnetSwapChainKey)) {
    const reason = swapChain.ok ? `${swapNet?.name || swapChain.key} is not supported for Mainnet swaps.` : swapChain.message
    return {
      message: `<strong>Unsupported Mainnet swap chain.</strong><br/><br/>${reason} Choose one of: ${MAINNET_SWAP_CHAIN_KEYS.join(', ')}.`,
    }
  }

  const nativeSym = swapNet.nativeCurrency?.symbol
  const availableSyms = Array.from(new Set([...Object.keys(swapNet.tokens || {}), ...(nativeSym ? [nativeSym] : [])]))
  const symPattern = availableSyms
    .slice()
    .sort((a, b) => b.length - a.length)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')
  const symbolOf = (token: string) => availableSyms.find((s) => s.toLowerCase() === token.toLowerCase()) || token
  const tokenPattern = `\\b(?:${symPattern})\\b`

  let fromTok: string
  let toTok: string
  if (previous) {
    const draftPair = { fromTok: symbolOf(String(previous.fromToken || '')), toTok: symbolOf(String(previous.toToken || '')) }
    const revised = reviseSwapPair(p, draftPair, tokenPattern, symbolOf)
    if ('message' in revised) return revised
    fromTok = revised.fromTok
    toTok = revised.toTok
    // The old number was a quantity of the old token: 100 USDC must not become 100 ETH.
    if (!hasAmount && fromTok !== draftPair.fromTok) return receiveAmountGuidance(fromTok, toTok)
  } else {
    const pairRe = new RegExp(`\\b(${symPattern})\\s+(?:to|->|➔|=>|for|ile)\\s+(${symPattern})\\b`, 'i')
    const fromToRe = new RegExp(`from\\s+(${symPattern})\\s+to\\s+(${symPattern})`, 'i')
    const buyPair = matchBuyPair(p, tokenPattern)
    const pair = p.match(fromToRe) || p.match(pairRe)
    const turkishPair = extractTurkishSwapPair(p, symPattern)
    fromTok = symbolOf(buyPair?.spend || turkishPair?.from || pair?.[1] || '')
    toTok = symbolOf(buyPair?.receive || turkishPair?.to || pair?.[2] || '')
  }
  if (!availableSyms.includes(fromTok) || !availableSyms.includes(toTok)) {
    return {
      message: `<strong>Swap pair required.</strong><br/><br/>Please specify both tokens supported on ${swapNet.name}, e.g. "swap 100 USDC to ${nativeSym || 'WETH'} on ${swapNet.name}" / "${swapNet.name} ağında 100 USDC'yi ${nativeSym || 'WETH'}'ye çevir".`,
    }
  }
  if (fromTok === toTok) return { message: '<strong>Choose two different tokens / İki farklı token seçin.</strong>' }
  const amountToken = hasAmount
    ? p.match(new RegExp(`${PROMPT_AMOUNT}(?:adet\\s+)?(${symPattern})(?=(?:['’]?(?:${TR_ABLATIVE}|${TR_DATIVE}|${TR_ACCUSATIVE}))?(?![\\p{L}\\d]))`, 'iu'))?.[1]
    : undefined
  if (amountToken && symbolOf(amountToken) !== fromTok) return receiveAmountGuidance(fromTok, toTok)

  const slippage = extractSlippageFromPrompt(prompt, previous ? copilotSlippageBps(previous, defaultSlippage) / 100 : defaultSlippage)
  const slippageBps = Math.min(Math.max(swapPercentToBps(slippage), 5), 500)
  return {
    message: `I have ${previous ? 'updated' : 'prepared'} your non-custodial swap on ${swapNet.name}. Confirm below to execute via your EVM browser wallet.`,
    actionPayload: {
      type: 'interactive_swap',
      title: `🔄 Confirm Swap: ${amountDecimal} ${fromTok} on ${swapNet.name}`,
      data: {
        fromToken: fromTok,
        toToken: toTok,
        amount,
        amountDecimal,
        slippageBps,
        chain: swapChain.key,
        fromChain: swapChain.key,
        network: swapNet.name,
        networkMode: 'mainnet',
      },
    },
  }
}

/** Which rewards a claim covers: one named pool, the vault, or all of them; undefined when nothing is named. */
function claimScope(
  prompt: string,
  p: string
): { claimScope: 'all' } | { claimScope: 'single'; poolId: string } | { message: string } | undefined {
  const text = foldTurkish(p)
  if (/\b(?:all|tum|tumu|tumunu|butun|hepsi|hepsini|every)\b/.test(text)) return { claimScope: 'all' }
  const poolRes = resolveCopilotLpPoolFromPrompt(prompt)
  if (poolRes.status === 'unsupported_wbtc') return unsupportedBtcGuidance()
  if (poolRes.status === 'matched') return { claimScope: 'single', poolId: poolRes.pool.id }
  if (/\b(?:vault|kasa|af-?usdc)\b/.test(text)) return { claimScope: 'single', poolId: 'usdc-yield-vault' }
  return undefined
}

function claimFeesDraft(
  scope: { claimScope: 'all' } | { claimScope: 'single'; poolId: string }
): { message: string; actionPayload: CopilotActionPayload } {
  const single = scope.claimScope === 'single'
  return {
    message: single
      ? 'I scanned your live accrued rewards for this pool on Arc Testnet. Review the claimable balance below and confirm to harvest directly to your wallet.'
      : 'I scanned your live accrued LP fees and vault yield across all Arc pools. Review the breakdown below and confirm to harvest directly to your wallet.',
    actionPayload: { type: 'interactive_claim_fees', title: single ? '✨ Claim Pool Fees' : '✨ Claim All Fees', data: { ...scope } },
  }
}

function parseLocalIntent(
  prompt: string,
  walletAddress?: string,
  livePrices?: TokenPriceMap,
  chatHistory?: CopilotMessage[],
  portfolio?: PortfolioSnapshot,
  liveMaxFeePerGas?: bigint,
  networkMode: NetworkMode = 'testnet',
  amountOverride?: CopilotPromptAmount
): { message: string; actionPayload?: CopilotActionPayload } {
  const isMainnetMode = networkMode === 'mainnet'
  const defaultArcKey = getActiveArcKey(networkMode)
  const intent = classifyCopilotIntent(prompt)
  if (intent.kind === 'app') return answerCopilotAppCommand(intent.command, networkMode, portfolio, walletAddress)
  const loan = testnetBorrowGuidance(prompt, networkMode)
  if (loan) return loan
  const gateway = intent.kind === 'command' ? prepareGatewayCard(prompt, networkMode, walletAddress) : undefined
  if (gateway) return gateway
  const p = copilotInstructionText(prompt).toLowerCase().trim()
  const defaultSlippage = walletSettingsService.getCopilotSlippage(walletAddress)
  const extractedPromptSlippage = intent.kind === 'command' && intent.action === 'swap'
    ? extractSlippageFromPrompt(prompt, defaultSlippage) : defaultSlippage
  const prevAction = latestEditableCopilotDraft(chatHistory)
  const corrected = intent.kind === 'correction' ? copilotActionIntent(prevAction) : undefined
  const badRecipient = corrected === 'send' || corrected === 'gateway_spend'
    ? recipientGuidance(prompt)
    : corrected === 'bridge' ? ensGuidance(prompt) : sendRecipientGuidance(prompt)
  if (badRecipient) return badRecipient
  const promptAmount = amountOverride || parseCopilotPromptAmount(prompt)
  if (promptAmount.status === 'ambiguous' || promptAmount.status === 'invalid') return { message: promptAmount.message }
  const amountMatch = promptAmount.status === 'valid' ? promptAmount.decimal : null
  const parsedAmount = promptAmount.status === 'valid' ? promptAmount.amount : NaN
  const namesShare = !amountOverride && parseBalanceShare(p) !== undefined
  if (amountMatch && !amountOverride && (intent.kind === 'command' || intent.kind === 'correction')) {
    const action = intent.kind === 'command' ? intent.action : copilotActionIntent(prevAction)
    // Mainnet swaps know each chain's own tokens; Mainnet Earn and Borrow only open a preview.
    const allowsOtherCoins = isMainnetMode && action !== 'send' && action !== 'bridge'
    const unreadable = amountUnitGuidance(prompt, allowsOtherCoins)
    if (unreadable) return unreadable
    if (action === 'send' && namesSeveralNumbers(prompt)) {
      return { message: '<strong>Which number is the amount?</strong>\n\nNothing was prepared or changed. Write only the amount as a number and put any other number in the memo, e.g. "send 5 USDC to 0x... memo: invoice 42" / "0x... adresine 5 USDC gönder not: fatura 42".' }
    }
  }
  if (isMainnetMode && intent.kind === 'command') {
    const lending = prepareMainnetLending(prompt, promptAmount)
    if (lending) return lending
  }
  if (intent.kind === 'correction' && !prevAction) return { message: 'No editable draft / Düzenlenebilir taslak yok. Please write a complete new transaction command.' }
  if (intent.kind === 'correction' && isRelativeResize(foldTurkish(p))) {
    return { message: '<strong>What should the new total be? / Yeni toplam kaç olsun?</strong><br/><br/>Write the full amount, e.g. "make it 250" / "250 yap" or "miktarı 250\'ye çıkar". The draft was not changed.' }
  }
  if (intent.kind === 'correction' && prevAction) {
    const refused = uneditableFieldGuidance(prompt, networkMode, prevAction, walletAddress)
    if (refused) return refused
    if (namesShare && prevAction.type !== 'interactive_claim_fees' && !isShareEdit(foldTurkish(p))) return draftFieldGuidance(prevAction)
    // "30 yap" on a card that shows a percentage may mean 30% or 30 of the token.
    const isPercentDraft = (prevAction.data?.withdrawMode || prevAction.data?.removeMode) === 'percent'
    if (isPercentDraft && amountMatch && !/\d\s*(?:lp|usdc|usd|dolar|af-?usdc|shares?|pay)(?![a-z])/.test(foldTurkish(p))) {
      const unit = prevAction.type === 'interactive_lp_remove' ? 'LP' : 'USDC'
      return { message: `<strong>${amountMatch}% or ${amountMatch} ${unit}? / %${amountMatch} mi, ${amountMatch} ${unit} mi?</strong><br/><br/>The draft was not changed. Write "%${amountMatch} yap" or "${amountMatch} ${unit} yap".` }
    }
  }
  if (intent.kind === 'correction' && prevAction?.type === 'gateway_preview') {
    return prepareGatewayCard(prompt, networkMode, walletAddress, prevAction.data) ?? draftFieldGuidance(prevAction)
  }
  if (intent.kind === 'correction' && prevAction?.type === 'interactive_claim_fees') {
    const scope = claimScope(prompt, p)
    if (!scope) return draftFieldGuidance(prevAction)
    return 'message' in scope ? scope : claimFeesDraft(scope)
  }
  if (intent.kind === 'correction' && prevAction?.type === 'interactive_vault_withdraw') {
    return prepareVaultWithdraw(prompt, walletAddress, defaultSlippage, prevAction.data)
  }
  if (intent.kind === 'correction' && prevAction) {
    const chainScan = scanCopilotChains(prompt, networkMode, prevAction.type === 'interactive_swap' || prevAction.type === 'trade' ? 'swap' : 'bridge')
    const namesChain = chainScan.mentions.length > 0 || chainScan.unknown.length > 0
    const reverses = isSwapReverse(foldTurkish(p))
    if (!amountMatch && !namesChain && !namesShare && !reverses && !extractCopilotMemo(prompt) && !isMemoRemoval(prompt) && !/(?:slippage|kayma|tolerans|0x[a-f0-9]{40}|usdc|eurc|weth|cirbtc|\beth\b|base|arbitrum|solana|sepolia)/i.test(prompt)) {
      return draftFieldGuidance(prevAction)
    }
    if (!amountMatch && namesShare && prevAction.type !== 'interactive_lp_remove' && prevAction.type !== 'bridge_preview') {
      return { message: '<strong>Balance unavailable / Bakiye okunamadı.</strong><br/><br/>I need your live balance to change the draft by a share. Write the amount instead, e.g. "25 yap". The draft was not changed.' }
    }
    const draftData = prevAction.data || {}
    if (reverses && !amountMatch) {
      // The old number was a quantity of the old token: 100 USDC must not become 100 WETH.
      return { message: `<strong>How much ${draftData.toToken} should be spent? / Ne kadar ${draftData.toToken} harcansın?</strong><br/><br/>The draft was not changed. Write the new amount too, e.g. "ters çevir, 50 olsun" / "reverse it, make it 50", or a new command: "swap 50 ${draftData.toToken} to ${draftData.fromToken}".` }
    }
    const prevData = reverses ? { ...draftData, fromToken: draftData.toToken, toToken: draftData.fromToken } : draftData
    if (isMainnetMode && copilotActionIntent(prevAction) === 'swap') return prepareMainnetSwap(prompt, defaultSlippage, prevData)
    if (prevAction.type === 'interactive_swap' || prevAction.type === 'trade') {
      const newAmount = amountMatch ? parsedAmount : (prevData.amount || 0)
      if (!Number.isFinite(newAmount) || newAmount <= 0) return { message: '<strong>Valid amount required.</strong>\n\nPlease include a positive swap amount.' }
      let fromTok = prevData.fromToken || 'USDC'
      let toTok = prevData.toToken || 'EURC'
      const revisedPair = reviseSwapPair(p, { fromTok, toTok })
      if ('message' in revisedPair) return revisedPair
      fromTok = revisedPair.fromTok
      toTok = revisedPair.toTok
      const revisedAmountToken = amountMatch ? amountTokenIn(p, COPILOT_TOKEN_PATTERN) : undefined
      if (revisedAmountToken && canonicalCopilotTokenSymbol(revisedAmountToken) !== fromTok) return receiveAmountGuidance(fromTok, toTok)
      const swapChain = resolveSingleChain(prompt, networkMode, 'swap', defaultArcKey)
      if (!swapChain.ok) return { message: swapChain.message }
      if (swapChain.key !== defaultArcKey) return arcOnlySwapGuidance(swapChain.key)
      const slippage = extractSlippageFromPrompt(prompt, copilotSlippageBps(prevData, defaultSlippage) / 100)
      return {
        message: `I have updated your instant swap on Arc Testnet. Confirm below to execute this updated trade on Arc Testnet.`,
        actionPayload: { type: 'interactive_swap', title: `🔄 Confirm Swap: ${newAmount} ${fromTok}`, data: { fromToken: fromTok, toToken: toTok, amount: newAmount, slippageBps: swapPercentToBps(slippage) } },
      }
    }
    if (prevAction.type === 'interactive_deposit') {
      if (mentionsNonUsdcToken(p)) return usdcOnlyVaultGuidance()
      const newAmount = amountMatch ? parsedAmount : (prevData.amount || 0)
      if (!Number.isFinite(newAmount) || newAmount <= 0) return { message: '<strong>Valid amount required.</strong>\n\nPlease include a positive USDC deposit amount.' }
      return { message: `I have updated your YieldVault deposit allocation. Click below to verify and lock in your updated deposit.`, actionPayload: { type: 'interactive_deposit', title: `🏦 Deposit ${newAmount} USDC into YieldVault`, data: { amount: newAmount } } }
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
      if (!hasNewAmounts && resolvedPoolRes.status !== 'matched' && !explicitDual && !explicitZap && readSlippage(p).status === 'missing') {
        return draftFieldGuidance(prevAction)
      }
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
    if (prevAction.type === 'interactive_bridge' || prevAction.type === 'bridge_preview') {
      return prepareBridge(prompt, networkMode, promptAmount, prevAction)
    }
    if (prevAction.type === 'interactive_send' || prevAction.type === 'send') {
      let newAmount = amountMatch ? parsedAmount : (Number(prevData.amount) || 0)
      const recipient = (!isMemoOnly(prompt) && writtenRecipient(prompt)) || prevData.recipient || ''
      // A correction must stay on the draft's network unless the user names another one.
      const draftChainKey = prevData.chain || prevData.network
        ? findNetworkKey(String(prevData.chain || prevData.network), networkMode)
        : defaultArcKey
      const sendChain = resolveSingleChain(prompt, networkMode, 'send', draftChainKey || defaultArcKey)
      const revisedToken = resolveSendToken(prompt, networkMode, sendChain.ok ? sendChain.key : defaultArcKey, prevData.tokenSymbol || 'USDC')
      if ('message' in revisedToken) return revisedToken
      const tokenSymbol = revisedToken.symbol
      const memo = isMemoRemoval(prompt) ? undefined : extractCopilotMemo(prompt) || prevData.memo
      const amountCheck = validateSendAmount(newAmount, tokenSymbol)
      if (!amountCheck.ok) return { message: `<strong>Invalid amount.</strong>\n\n${amountCheck.error}` }
      if (!isValidEvmAddress(recipient)) return { message: `<strong>Recipient required.</strong>\n\nPlease provide a valid Arc (EVM) wallet address (0x...).` }
      if (isZeroAddress(recipient)) return { message: `<strong>Invalid recipient.</strong>\n\nThat is the zero address (0x000…000); sending there would permanently burn the funds.` }
      newAmount = amountCheck.normalized!
      if (walletAddress && recipient.toLowerCase() === walletAddress.toLowerCase()) return { message: '<strong>Invalid recipient.</strong><br/><br/>That is your own wallet address — the transfer would be a no-op.' }
      if (!draftChainKey) return { message: 'Please write a complete new send command with its network / Lütfen ağı da içeren yeni bir gönderim komutu yazın.' }
      if (!sendChain.ok) return { message: sendChain.message }
      const missingToken = sendTokenNetworkGuidance(tokenSymbol, sendChain.key, networkMode)
      if (missingToken) return missingToken
      const sendChainName = getNetwork(sendChain.key)!.name
      if (memo && sendChain.key !== defaultArcKey) return memoNetworkGuidance(sendChainName)
      const isArcSend = sendChain.key === defaultArcKey
      const available = isArcSend ? availableTokenBalance(portfolio, tokenSymbol) : null
      if (available !== null && amountCheck.normalized! > available) return { message: `<strong>Insufficient balance.</strong><br/><br/>You have ${available} ${tokenSymbol} available on ${sendChainName}.` }
      const shortRecipient = `${recipient.slice(0, 6)}...${recipient.slice(-4)}`
      const hasMemo = Boolean(memo && memo.trim().length > 0)
      const feeEstimate = isArcSend ? transferFeeFor(tokenSymbol, liveMaxFeePerGas, hasMemo) : undefined
      return {
        message: `I have updated your transfer on ${sendChainName}.${memo ? ` Memo: ${memo}.` : ''} Click below to verify and broadcast this transfer.`,
        actionPayload: {
          type: 'interactive_send',
          title: `📤 Send ${newAmount} ${tokenSymbol} to ${shortRecipient}`,
          data: { recipient, amount: newAmount, tokenSymbol, memo, ...(feeEstimate ? { estimatedFeeUsdc: feeEstimate } : {}), chain: sendChain.key, network: sendChainName, networkMode },
        },
      }
    }
  }

  const faucet = intent.kind === 'other' && faucetGuidance(prompt, networkMode)
  if (faucet) return faucet

  const isPortfolioQuery = p.includes('portföy') || p.includes('portfolio') || p.includes('strateji') || p.includes('strategy') || p.includes('tavsiye') ||
    p.includes('ne yapmalı') || p.includes('durumum') || p.includes('bakiye') || p.includes('varlıklarım') ||
    p.includes('analiz et') || p.includes('analyze') || p.includes('yield strategy') || p.includes('optimal')
  if (isPortfolioQuery && portfolio) {
    const liquid = portfolio.liquidUsdc || 0
    const vault = portfolio.vaultStakedUsdc || 0
    const gateway = portfolio.gatewayTotalUsdc || 0
    const total = portfolio.totalNetWorthUsd || (liquid + vault + gateway)
    const recDeposit = recommendedVaultAmount(portfolio)
    const score = portfolio.healthScore || 85
    if (total === 0) {
      return { message: `I have analyzed your connected wallet on Arc Testnet:\n\n📊 <strong>Portfolio Snapshot:</strong>\n• <strong>Total Net Worth:</strong> $0.00 USD\n• <strong>Liquid USDC:</strong> $0.00 USDC (Empty)\n• <strong>Real-Yield Vault:</strong> $0.00 USDC\n\n💡 <strong>Chief Strategist Action Plan:</strong>\nYour wallet is currently uncapitalized. Transfer or bridge USDC to your connected wallet on Arc Testnet to fund your balance. You can then deposit into the Real-Yield Vault; its yield varies and is not guaranteed.` }
    }
    if (recDeposit > 0) {
      return { message: `I have analyzed your real-time portfolio & liquidity allocation:\n\n📊 <strong>DeFi Portfolio & Capital Breakdown:</strong>\n• <strong>Total Net Worth:</strong> ${total.toFixed(2)} USD\n• <strong>Liquid (earning nothing):</strong> ${liquid.toFixed(2)} USDC\n• <strong>Real-Yield Vault:</strong> ${vault.toFixed(2)} USDC\n• <strong>Circle Gateway (Cross-Chain):</strong> ${gateway.toFixed(2)} USDC\n• <strong>DeFi Capital Health Score:</strong> ${score}/100\n\n💡 <strong>Chief Strategist Optimization Plan:</strong>\nYou have <strong>${liquid.toFixed(2)} USDC</strong> sitting idle earning 0%.\nOne option is to deposit <strong>${recDeposit} USDC</strong> into the Real-Yield Vault and keep ${(liquid - recDeposit).toFixed(2)} USDC liquid for gas and swaps. The vault pays USDC, but its rate varies and is not guaranteed.`, actionPayload: { type: 'interactive_deposit', title: `🏦 Deposit ${recDeposit} USDC into YieldVault`, data: { amount: recDeposit } } }
    }
    return { message: `I have analyzed your real-time portfolio on Arc Testnet:\n\n📊 <strong>DeFi Portfolio & Capital Breakdown:</strong>\n• <strong>Total Net Worth:</strong> ${total.toFixed(2)} USD\n• <strong>Active Real-Yield Vault:</strong> ${vault.toFixed(2)} USDC\n• <strong>DeFi Capital Health Score:</strong> 🌟 ${score}/100 (Optimal Capital Efficiency)\n\nYour USDC is in the Real-Yield Vault. Its yield is paid in USDC and varies; the Pools tab shows the current position.` }
  }

  const swapWords = p.replace(/[^a-z0-9ğüşöçıİ ]/gi, ' ').split(/\s+/)
  const isSwap = intent.kind === 'command' && intent.action === 'swap'
  if (isSwap) {
    if (isMainnetMode) return prepareMainnetSwap(prompt, defaultSlippage, undefined, amountOverride)
    const tokenPattern = COPILOT_TOKEN_PATTERN
    const tokenMentions = p.match(new RegExp(tokenPattern, 'gi')) || []
    const { fromTok, toTok } = extractSwapTokens(prompt)
    if (fromTok === 'WBTC' || toTok === 'WBTC') return unsupportedBtcGuidance()
    if (!amountMatch || !Number.isFinite(parsedAmount) || parsedAmount <= 0) return { message: '<strong>Valid amount required.</strong>\n\nPlease include a positive amount to swap.' }
    const hasSingleTokenDirection = swapWords.some((word) => ['buy', 'sell', 'al', 'almak', 'sat', 'satmak'].includes(word)) || p.includes('satın al')
    const onlyUsdcNamed = tokenMentions.every((token) => canonicalCopilotTokenSymbol(token) === 'USDC')
    if ((tokenMentions.length < 2 && !hasSingleTokenDirection) || onlyUsdcNamed) {
      return { message: '<strong>Swap pair required.</strong><br/><br/>Please specify both tokens, for example: "swap 25 USDC to EURC".' }
    }
    if (fromTok === toTok) return { message: '<strong>Choose two different tokens.</strong>' }
    const amountToken = amountTokenIn(p, tokenPattern)
    if (amountToken && canonicalCopilotTokenSymbol(amountToken) !== fromTok) return receiveAmountGuidance(fromTok, toTok)
    const swapChain = resolveSingleChain(prompt, networkMode, 'swap', defaultArcKey)
    if (!swapChain.ok) return { message: swapChain.message }
    if (swapChain.key !== defaultArcKey) return arcOnlySwapGuidance(swapChain.key)
    const slippage = extractedPromptSlippage
    return {
      message: `I have prepared your instant swap on Arc Testnet. Confirm below to execute this trade on Arc Testnet.`,
      actionPayload: { type: 'interactive_swap', title: `🔄 Confirm Swap: ${parsedAmount} ${fromTok}`, data: { fromToken: fromTok, toToken: toTok, amount: parsedAmount, slippageBps: swapPercentToBps(slippage) } },
    }
  }

  const isClaimFees = intent.kind === 'command' && intent.action === 'claim_fees'
  if (isClaimFees) {
    const scope = claimScope(prompt, p) || { claimScope: 'all' as const }
    return 'message' in scope ? scope : claimFeesDraft(scope)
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

  if (isMainnetMode && isBorrowPrompt(p)) {
    const { loan: asset, collateral, amountIsCollateral } = loanTokens(copilotInstructionText(prompt))
    const protocol = namedLender(p)
    const mode = isRepayPrompt(p) ? 'repay' : 'borrow'
    return {
      message: 'Here is a live Arc Mainnet Borrow preview. Open the official Borrow modal to check Health Factor, LTV, and sign.',
      actionPayload: {
        type: 'interactive_borrow_preview',
        title: 'Borrow Preview',
        data: {
          subTab: 'borrow',
          mode,
          ...(asset ? { asset } : {}),
          ...(collateral ? { collateral } : {}),
          ...(protocol ? { protocol } : {}),
          ...(amountMatch && Number.isFinite(parsedAmount) && parsedAmount > 0
            ? amountIsCollateral ? { collateralAmount: amountMatch } : { amount: parsedAmount, amountDecimal: amountMatch }
            : {}),
          networkMode: 'mainnet',
        },
      },
    }
  }

  const isVaultWithdraw = intent.kind === 'command' && intent.action === 'vault_withdraw'
  if (isVaultWithdraw && !isMainnetMode) return prepareVaultWithdraw(prompt, walletAddress, defaultSlippage)
  const isDeposit = intent.kind === 'command' && intent.action === 'deposit'
  const isMainnetEarnPreview =
    isMainnetMode &&
    (isDeposit || isVaultWithdraw || /^\/earn\b/i.test(p) || /\b(earn|vault|kasa)\b/i.test(p)) &&
    !/\b(strategy|strateji|portfolio|portföy|analyze|analiz)\b/i.test(p)
  if (isMainnetEarnPreview || isDeposit) {
    if (isMainnetMode) {
      const named = lendingTokens(copilotInstructionText(prompt))
      const asset = named.ofAmount ?? named.all[0]
      const protocol = namedLender(p)
      const mode = isVaultWithdraw ? 'withdraw' : 'deposit'
      return {
        message: 'Here is a live Arc Mainnet Earn preview. Open the official Earn modal to review terms and sign.',
        actionPayload: {
          type: 'interactive_earn_preview',
          title: 'Earn Preview',
          data: {
            subTab: 'earn',
            mode,
            ...(asset ? { asset } : {}),
            ...(protocol ? { protocol } : {}),
            ...(amountMatch && Number.isFinite(parsedAmount) && parsedAmount > 0 ? { amount: parsedAmount, amountDecimal: amountMatch } : {}),
            networkMode: 'mainnet',
          },
        },
      }
    }
    if (mentionsNonUsdcToken(p)) return usdcOnlyVaultGuidance()
    if (!amountMatch || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return { message: '<strong>Valid amount required.</strong>\n\nPlease include a positive USDC amount to deposit.' }
    }
    return { message: `I have prepared your yield vault allocation. Click below to verify and lock in your deposit.`, actionPayload: { type: 'interactive_deposit', title: `🏦 Deposit ${parsedAmount} USDC into YieldVault`, data: { amount: parsedAmount } } }
  }

  const isBridge = intent.kind === 'command' && intent.action === 'bridge'
  if (isBridge) {
    return prepareBridge(prompt, networkMode, promptAmount)
  }

  const isSend = intent.kind === 'command' && intent.action === 'send'
  if (isSend) {
    const recipient = writtenRecipient(prompt) || ''
    const sendChain = resolveSingleChain(prompt, networkMode, 'send', defaultArcKey)
    const sendToken = resolveSendToken(prompt, networkMode, sendChain.ok ? sendChain.key : defaultArcKey)
    if ('message' in sendToken) return sendToken
    const tokenSymbol = sendToken.symbol
    const memo = extractCopilotMemo(prompt)
    if (amountMatch === null) return { message: `<strong>Amount required.</strong>\n\nPlease include how much ${tokenSymbol} to send — e.g. "send 10 ${tokenSymbol} to 0x...".` }
    const amountCheck = validateSendAmount(parsedAmount, tokenSymbol)
    if (!amountCheck.ok) return { message: `<strong>Invalid amount.</strong>\n\n${amountCheck.error}` }
    if (!isValidEvmAddress(recipient)) return { message: `<strong>Recipient required.</strong>\n\nPlease provide a valid Arc (EVM) wallet address (0x...) to send ${tokenSymbol}.` }
    if (isZeroAddress(recipient)) return { message: `<strong>Invalid recipient.</strong>\n\nThat is the zero address (0x000…000); sending there would permanently burn the funds.` }
    if (walletAddress && recipient.toLowerCase() === walletAddress.toLowerCase()) return { message: `<strong>Invalid recipient.</strong>\n\nThat is your own wallet address — the transfer would be a no-op.` }
    if (!sendChain.ok) return { message: sendChain.message }
    const sendChainKey = sendChain.key
    const missingToken = sendTokenNetworkGuidance(tokenSymbol, sendChainKey, networkMode)
    if (missingToken) return missingToken
    const sendChainDisplay = getNetwork(sendChainKey)!.name
    if (memo && sendChainKey !== defaultArcKey) return memoNetworkGuidance(sendChainDisplay)
    const amount = amountCheck.normalized!
    const available = sendChainKey === defaultArcKey ? availableTokenBalance(portfolio, tokenSymbol) : null
    if (available !== null && amount > available) return { message: `<strong>Insufficient balance.</strong>\n\nYou have ${available} ${tokenSymbol} available on ${sendChainDisplay}, but this transfer is ${amount} ${tokenSymbol}.` }
    const shortRecipient = `${recipient.slice(0, 6)}...${recipient.slice(-4)}`
    const hasMemo = Boolean(memo && memo.trim().length > 0)
    const isArcSend = sendChainKey === 'Arc' || sendChainKey === 'Arc_Testnet'
    const feeEstimate = isArcSend ? transferFeeFor(tokenSymbol, liveMaxFeePerGas, hasMemo) : undefined
    const balanceLine = available !== null
      ? `\n\n<strong>Available balance:</strong> [[token:${tokenSymbol}]] <strong>${available} ${tokenSymbol}</strong>`
      : ''
    const memoLine = memo ? `\n• <strong>Memo:</strong> ${memo}` : ''
    return {
      message: `I have prepared your transfer on ${sendChainDisplay}.${balanceLine}${memoLine}\n\nClick below to review and send.`,
      actionPayload: {
        type: 'interactive_send',
        title: `📤 Send ${amount} ${tokenSymbol} to ${shortRecipient}`,
        data: {
          recipient,
          amount,
          tokenSymbol,
          memo,
          ...(isArcSend && feeEstimate ? { estimatedFeeUsdc: feeEstimate } : {}),
          chain: sendChainKey,
          network: sendChainDisplay,
          networkMode,
        },
      },
    }
  }
  return { message: `I have analyzed your request: "${prompt}"\n\n<strong>Arcis Autonomous Intelligence:</strong>\nYou can issue direct commands like:\n• <strong>Swap:</strong> "Swap 250 USDC to WETH"\n• <strong>Yield:</strong> "Deposit 1000 USDC into yield vault"\n• <strong>Bridge:</strong> "Bridge 500 USDC from Base"\n• <strong>Arbitrage:</strong> "Scan live Arc DEX pools for highest arbitrage"\n\nHow would you like to proceed?` }
}

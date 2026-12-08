// api/copilot.ts
// Secure Server-Side AI Copilot Orchestrator for Arcis
import { arcTestnet } from '../src/config/arcChain.js'
import { ARC_GAS_LIMITS } from '../src/config/feeTiers.js'
import { calculateArcGasCostFromFee, getDynamicArcGasOptions } from '../src/services/arcGasService.js'
import { getSwapEstimate } from '../src/services/swapService.js'
import { copilotSlippageBps } from '../src/utils/swapSlippage.js'
import { apiSuccess, apiError, safeJsonParse } from './_utils/apiResponse.js'
import { checkRateLimit } from './_utils/rateLimiter.js'
import { extractTrustedClientIp } from './_utils/trustedIp.js'
import { parseCopilotPromptAmount } from '../src/utils/copilotAmount.js'
import { classifyCopilotIntent, copilotActionIntent } from '../src/utils/copilotIntent.js'
import { parseLocalIntentFallback, attachLiveQuote } from '../src/services/llmService.js'
// Single owner of the portfolio → prompt contract, shared with the browser so field names cannot drift.
import { formatPortfolioForPrompt, availableTokenBalance } from '../src/utils/portfolioPrompt.js'
import { COPILOT_EXECUTION_POLICY } from '../src/utils/copilotExecutionPolicy.js'
import {
  canonicalCopilotTokenSymbol,
  isUnsupportedCopilotToken,
  validateSendAmount,
  isValidEvmAddress,
  isZeroAddress,
  WBTC_UNSUPPORTED_MESSAGE,
} from '../src/config/copilotTokens.js'

// A BYOK credential is honored only when it is unmistakably an OpenRouter key.
// Any other Authorization value is ignored, so an arbitrary header can never be forwarded
// upstream as the provider key. Keys are never logged.
const BYOK_KEY_PATTERN = /^sk-(or-)?[A-Za-z0-9_-]{16,}$/
const MAX_USER_PROMPT_CHARS = 2_000
const MAX_HISTORY_TURNS = 6
const MAX_HISTORY_ITEM_CHARS = 1_200
const UPSTREAM_TIMEOUT_MS = 25_000
const DEFAULT_COPILOT_MAX_TOKENS = 1_200

function resolveCopilotMaxTokens(raw?: string): number {
  const parsed = Number.parseInt(String(raw || '').trim(), 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_COPILOT_MAX_TOKENS
  return Math.min(4_096, Math.max(256, parsed))
}

export async function POST(req: Request) {
  try {
    const clientIp = extractTrustedClientIp(req)

    // Distributed rate limit: 20 requests / 60s per IP. Protect the shared server key from
    // anonymous flooding and cost amplification.
    const rateCheck = await checkRateLimit(`copilot:${clientIp}`, 20, 60_000)
    if (!rateCheck.allowed) {
      return apiError(
        'Rate limit exceeded for Copilot requests. Please wait before trying again.',
        'RATE_LIMIT_EXCEEDED',
        429,
        null,
        { retryAfter: rateCheck.retryAfterSeconds, fallbackToLocal: true }
      )
    }

    const authHeader = req.headers.get('authorization')
    const globalEnv = (typeof globalThis !== 'undefined' && (globalThis as any).process?.env) || {}
    const clientKey = authHeader ? authHeader.replace(/^Bearer\s+/i, '').trim() : ''
    const serverKey = globalEnv.OPENROUTER_API_KEY || ''
    // Server key is the default; a client key is used only when it is a well-formed BYOK key.
    const apiKey = BYOK_KEY_PATTERN.test(clientKey) ? clientKey : serverKey

    if (!apiKey) {
      return apiError(
        'No OpenRouter API key configured on server or in request.',
        'MISSING_AI_KEY',
        401,
        null,
        { fallbackToLocal: true }
      )
    }

    const jsonResult = await safeJsonParse(req)
    if (!jsonResult.success) {
      return apiError(
        jsonResult.error || 'Invalid or malformed JSON payload in request body.',
        'INVALID_JSON',
        400,
        null,
        { fallbackToLocal: true }
      )
    }

    const body = jsonResult.data || {}
    const {
      userPrompt,
      walletAddress,
      livePrices = {},
      chatHistory = [],
      portfolio = null,
      networkMode: rawNetworkMode = 'testnet',
    } = body
    const networkMode = rawNetworkMode === 'mainnet' ? 'mainnet' : 'testnet'
    const isMainnetMode = networkMode === 'mainnet'

    if (!userPrompt || typeof userPrompt !== 'string') {
      return apiError(
        'userPrompt is required.',
        'MISSING_USER_PROMPT',
        400,
        null,
        { fallbackToLocal: true }
      )
    }

    if (userPrompt.length > MAX_USER_PROMPT_CHARS) {
      return apiError(
        `userPrompt exceeds the maximum allowed length of ${MAX_USER_PROMPT_CHARS} characters.`,
        'PROMPT_TOO_LONG',
        400,
        null,
        { fallbackToLocal: true }
      )
    }

    const intent = classifyCopilotIntent(userPrompt)
    if (intent.kind === 'cancel' || intent.kind === 'ambiguous') return apiSuccess({ message: intent.message, source: 'local-nlp' })
    if (intent.kind === 'correction' && !isMainnetMode) {
      const local = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, chatHistory, portfolio)
      const quoted = await attachLiveQuote(local, walletAddress, portfolio)
      return apiSuccess({ ...quoted, source: 'local-nlp' })
    }

    // The raw user amount is authoritative; providers cannot resolve ambiguous separators for us.
    const promptAmount = parseCopilotPromptAmount(userPrompt)
    if (promptAmount.status === 'ambiguous' || promptAmount.status === 'invalid') {
      return apiSuccess({ message: promptAmount.message, source: 'local-nlp' })
    }

    // Serialize the client snapshot through the shared contract (see src/utils/portfolioPrompt.ts).
    const portfolioText = formatPortfolioForPrompt(portfolio)

    const systemPrompt = isMainnetMode
      ? `You are Arco, the AI DeFi Strategist & Mainnet Advisory Copilot of Arcis Protocol on Arc Mainnet (Chain ID: 5042) and connected EVM Mainnet chains.
Arcis Mainnet capabilities:
- Unified Balance: Circle Gateway Mainnet across 13 supported chains (instant cross-chain USDC balance).
- Bridge: Circle CCTP v2 (22 EVM Mainnet chains for USDC, 5 domains for EURC) and CCTP-X (wETH, cirBTC).
- Pools → Earn: Live institutional Morpho & Veda vaults on Arc Mainnet (USDC & EURC) via Circle App Kit.
- Pools → Borrow: Live Morpho collateralized borrow markets on Arc Mainnet (e.g. cirBTC → USDC) with Health Factor & LTV tracking.
- Swap: Non-custodial Mainnet DEX Aggregator across 13 EVM chains (Base, Ethereum, Arbitrum, Optimism, Polygon, Avalanche, etc.) signed directly in the user's EVM browser wallet.
- Send & History: Direct Mainnet transfers with Mainnet-only history and explorer links.

MAINNET SAFETY RULES (STRICT):
- You are running in MAINNET ADVISORY MODE. Do NOT suggest Faucet, Arc Testnet AMM pools, or autonomous Copilot transaction execution.
- Never generate testnet transaction instructions. Direct users to execute real-fund transactions directly in the dedicated Mainnet tabs (Swap, Bridge, Send, Pools → Earn / Borrow, Unified Balance).
- x402 AI Services currently settle on Arc Testnet only; if asked to run a paid x402 agent, advise switching to Testnet in the header.
- FORMATTING RULES: Never use markdown bold asterisks (**). Use <strong> tags for headings and key bullet points. Keep answers concise and actionable.`
      : `You are Arco, the ultra-smart autonomous AI Copilot & Chief DeFi Strategist of Arcis Protocol on Arc Testnet blockchain (Chain ID: ${arcTestnet.id}).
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
- Live Real-Time Market Prices: 1 EURC ≈ ${livePrices.EURC || 1.08} USDC, 1 WETH ≈ ${livePrices.WETH || 2650} USDC, 1 cirBTC ≈ ${livePrices.CIRBTC || livePrices.WBTC || 63000} USDC

${portfolioText}

CHIEF DEFI STRATEGIST & PORTFOLIO RULES:
- You act as the user's personal proactive DeFi Strategist.
- ${COPILOT_EXECUTION_POLICY}
- When the user asks exploratory questions about their portfolio, balance, what to do with funds, advice, or strategy ("portföyümü analiz et", "ne yapmalıyım", "strateji öner", "portfolio status", "where to get yield"), analyze their exact real-time liquid vs staked vs cross-chain balances from the snapshot above:
  - If the user has idle USDC on Arc Testnet (> $50), recommend depositing into the Real-Yield Vault (8.42% APY) while keeping sufficient liquidity for gas/swaps, and call execute_deposit_yield.
  - If the user has cross-chain USDC on Circle Gateway, recommend bridging to Arc Testnet for instant sub-second finality, and call execute_bridge.
  - If the user has $0 balance and specifically asks how to get started or requests free testnet funds, recommend clicking the Faucet button in the top header to claim free testnet USDC.
- CONTEXT & MULTI-TURN DIALOGUE:
  - You have full awareness of the recent conversation history.
  - If the user corrects or updates a previous action (e.g. "actually make it 250", "swap to WETH instead"), seamlessly resolve parameters and trigger the updated tool call.
- FORMATTING RULES:
  - Never use markdown bold asterisks (do not use **).
  - Use <strong> tags for bold headings and key bullet points.
  - NEVER repeat transaction parameters (amount, tokens, recipient, fee, network, slippage) as
    bullet lists in your message. The interactive action card and the transaction receipt already
    render every detail — your message is only a short professional lead-in sentence (one or two
    sentences) that introduces the card below it.
  - Leave generous blank lines between paragraphs.
  - Keep tone professional, welcoming, and high-tech.`

    const ARC_COPILOT_TOOLS = [
      {
        type: 'function',
        function: {
          name: 'execute_swap',
          description: 'Execute instant on-chain token swap on Arc Testnet DEX with USDC native gas',
          parameters: {
            type: 'object',
            properties: {
              fromToken: { type: 'string', description: 'Token symbol to swap from (e.g. USDC, EURC, cirBTC)' },
              toToken: { type: 'string', description: 'Token symbol to swap to (e.g. USDC, EURC, cirBTC)' },
              amount: { type: 'number', description: 'Amount of tokens to swap' },
              slippage: { type: 'number', description: 'Slippage percentage e.g. 0.1' },
            },
            required: ['fromToken', 'toToken', 'amount'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'execute_deposit_yield',
          description: 'Deposit USDC into Arcis Real-Yield vault earning 8.42% APY',
          parameters: {
            type: 'object',
            properties: {
              amount: { type: 'number', description: 'Amount of USDC to deposit' },
            },
            required: ['amount'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'execute_add_liquidity',
          description: 'Add liquidity (LP deposit) to one of the 6 Arcis AMM pools (USDC/EURC, USDC/cirBTC, USDC/WETH, EURC/WETH, EURC/cirBTC, cirBTC/WETH) via 1-Click Zap (USDC-only on USDC pairs) or Dual-Asset deposit. Never use WBTC — Arc uses cirBTC.',
          parameters: {
            type: 'object',
            properties: {
              poolId: { type: 'string', description: 'Pool id (usdc-eurc-stable-pool, usdc-cirbtc-pool, usdc-weth-pool, eurc-weth-pool, eurc-cirbtc-pool, cirbtc-weth-pool)' },
              tokenA: { type: 'string', description: 'First pool token symbol (USDC, EURC, cirBTC)' },
              tokenB: { type: 'string', description: 'Second pool token symbol (EURC, cirBTC, WETH)' },
              mode: { type: 'string', enum: ['zap', 'dual'], description: 'zap for single-sided USDC on USDC pairs, dual for two-token liquidity' },
              amountA: { type: 'number', description: 'Amount of first token' },
              amountB: { type: 'number', description: 'Optional amount of second token (omit to auto-match live pool ratio)' },
              slippage: { type: 'number', description: 'Optional slippage tolerance percentage e.g. 0.5' },
            },
            required: ['amountA'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'execute_remove_liquidity',
          description: 'Remove / withdraw LP liquidity from one of the 6 Arcis AMM pools (USDC/EURC, USDC/cirBTC, USDC/WETH, EURC/WETH, EURC/cirBTC, cirBTC/WETH) by percentage (1-100) or exact LP amount. Never use WBTC — Arc uses cirBTC.',
          parameters: {
            type: 'object',
            properties: {
              poolId: { type: 'string', description: 'Pool id (usdc-eurc-stable-pool, usdc-cirbtc-pool, usdc-weth-pool, eurc-weth-pool, eurc-cirbtc-pool, cirbtc-weth-pool)' },
              tokenA: { type: 'string' },
              tokenB: { type: 'string' },
              percent: { type: 'number', description: 'Percentage of LP position to remove (1-100)' },
              lpAmount: { type: 'number', description: 'Exact LP token amount to remove' },
              slippage: { type: 'number', description: 'Optional slippage tolerance percentage e.g. 0.5' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'execute_claim_fees',
          description: 'Claim / harvest all accrued LP swap fees and Yield Vault rewards across every Arc pool in one action (or a single pool when poolId is specified). Principal stays staked.',
          parameters: {
            type: 'object',
            properties: {
              poolId: { type: 'string', description: 'Optional poolId to harvest a single pool; omit to claim all accrued fees across all pools and vault.' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'execute_bridge',
          description: 'Bridge USDC via Circle CCTP between Arc Testnet and supported EVM testnets (e.g. Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, Optimism Sepolia, Polygon Amoy, Avalanche Fuji)',
          parameters: {
            type: 'object',
            properties: {
              fromChain: { type: 'string', description: 'Source EVM chain name e.g. Arc Testnet, Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, Optimism Sepolia, Polygon Amoy, Avalanche Fuji' },
              toChain: { type: 'string', description: 'Destination EVM chain name e.g. Ethereum Sepolia, Arc Testnet, Base Sepolia, Arbitrum Sepolia, Optimism Sepolia, Polygon Amoy, Avalanche Fuji' },
              amount: { type: 'number', description: 'Amount of USDC to transfer' },
            },
            required: ['amount'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'execute_send',
          description: 'Send or transfer USDC/EURC/WETH/cirBTC to a recipient address on Arc Testnet with optional memo. WBTC is NOT supported on Arc.',
          parameters: {
            type: 'object',
            properties: {
              recipient: { type: 'string', description: 'Recipient EVM address (0x...) or domain' },
              amount: { type: 'number', description: 'Amount of tokens to transfer' },
              token: { type: 'string', description: 'Token symbol e.g. USDC, EURC, WETH, cirBTC (default: USDC). Never WBTC — Arc has no WBTC.' },
              memo: { type: 'string', description: 'Optional transaction memo, category, or note' },
            },
            required: ['recipient', 'amount'],
          },
        },
      },
    ]

    const endpoint = 'https://openrouter.ai/api/v1/chat/completions'
    const configuredModel = String(globalEnv.OPENROUTER_MODEL || '').trim()
    const modelName = configuredModel
    const sourceLabel = `openrouter/${modelName}`

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    }

    headers['HTTP-Referer'] = 'https://arcis.finance'
    headers['X-Title'] = 'Arcis Protocol'

    const cleanHistory = (Array.isArray(chatHistory) ? chatHistory : [])
      .slice(-MAX_HISTORY_TURNS)
      .filter((m: any) => typeof m?.content === 'string' && m.content.trim() !== '')
      .map((m: any) => ({
        // CopilotMessage carries `role`, not `sender`. Client-supplied history may only be a user
        // or assistant turn — never `system`, which would hand it instruction-level authority.
        role: m.role === 'user' ? 'user' : 'assistant',
        content: m.content.slice(0, MAX_HISTORY_ITEM_CHARS),
      }))

    const messages = [
      { role: 'system', content: systemPrompt },
      ...cleanHistory,
      { role: 'user', content: userPrompt },
    ]

    const maxTokens = resolveCopilotMaxTokens(globalEnv.COPILOT_MAX_OUTPUT_TOKENS)
    const upstreamSignal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
        : undefined

    let response: Response
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
        ...(upstreamSignal ? { signal: upstreamSignal } : {}),
        body: JSON.stringify({
          model: modelName,
          messages,
          ...(isMainnetMode
            ? {}
            : {
                tools: ARC_COPILOT_TOOLS,
                tool_choice: intent.kind === 'read-only' ? 'none' : 'auto',
              }),
          temperature: 0.3,
          max_tokens: maxTokens,
        }),
      })
    } catch (fetchErr: any) {
      const isTimeout =
        fetchErr?.name === 'TimeoutError' ||
        fetchErr?.name === 'AbortError' ||
        Boolean(upstreamSignal?.aborted)
      return Response.json(
        {
          success: false,
          error: isTimeout
            ? 'AI Provider request timed out. Falling back to local Copilot engine.'
            : 'AI Provider is temporarily unreachable. Falling back to local Copilot engine.',
          code: isTimeout ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNREACHABLE',
          fallbackToLocal: true,
        },
        { status: isTimeout ? 504 : 502 }
      )
    }

    if (!response.ok) {
      // Drain upstream body safely without echoing raw provider internals to the client
      await response.text().catch(() => '')
      return Response.json(
        {
          success: false,
          error: `AI Provider returned HTTP ${response.status}. Falling back to local Copilot engine.`,
          code: 'UPSTREAM_PROVIDER_ERROR',
          fallbackToLocal: true,
        },
        { status: 502 }
      )
    }

    const data = await response.json()
    const choice = data.choices?.[0]
    const message = choice?.message

    let outputMessage = message?.content || ''
    let actionPayload: any = undefined

    // Check function/tool call
    if (message?.tool_calls && message.tool_calls.length > 0) {
      const toolCall = message.tool_calls[0]
      const funcName = toolCall.function?.name
      if (intent.kind === 'read-only') return apiSuccess({ message: intent.message, source: 'local-nlp' })
      const toolIntent: Record<string, string> = {
        execute_send: 'send',
        execute_swap: 'swap',
        execute_deposit_yield: 'deposit',
        execute_add_liquidity: 'lp_deposit',
        execute_remove_liquidity: 'lp_remove',
        execute_claim_fees: 'claim_fees',
        execute_bridge: 'bridge',
      }
      if (toolIntent[funcName] && (intent.kind !== 'command' || intent.action !== toolIntent[funcName])) {
        return apiSuccess({ message: 'No transaction prepared / İşlem hazırlanmadı. The tool does not match an explicit new command.', source: 'local-nlp' })
      }
      let args: any = {}
      try {
        args = JSON.parse(toolCall.function?.arguments || '{}')
      } catch (e) {
        console.error('Failed to parse AI tool arguments:', e)
      }

      let localLpPrepared: { message: string; actionPayload?: any } | undefined
      if (toolIntent[funcName]) {
        // The model cannot inherit old token/recipient/chain fields for a new command.
        const local = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, undefined, portfolio)
        if (!local.actionPayload) return apiSuccess({ message: local.message, source: 'local-nlp' })
        if (funcName === 'execute_add_liquidity') {
          localLpPrepared = local
        }
        const data = local.actionPayload.data!
        args = { ...data, token: data.tokenSymbol }
      }

      if (funcName === 'execute_swap') {
        // Preserve display casing (cirBTC, af-USDC) while looking prices up by upper-case key.
        const fromTok = args.fromToken ? canonicalCopilotTokenSymbol(args.fromToken) : 'USDC'
        const toTok = args.toToken ? canonicalCopilotTokenSymbol(args.toToken) : 'EURC'
        if (fromTok === 'WBTC' || toTok === 'WBTC') {
          return apiSuccess({
            message: WBTC_UNSUPPORTED_MESSAGE,
            source: sourceLabel,
          })
        }
        const amountCheck = validateSendAmount(args.amount, fromTok)
        if (!amountCheck.ok || amountCheck.normalized == null) {
          return apiSuccess({ message: `Invalid swap amount. ${amountCheck.error || 'Please provide an amount greater than zero.'}`, source: sourceLabel })
        }
        const amount = amountCheck.normalized
        const slippageBps = copilotSlippageBps(args)
        let quote: Awaited<ReturnType<typeof getSwapEstimate>> | undefined
        try {
          quote = await getSwapEstimate({
            fromChain: 'Arc_Testnet',
            tokenIn: fromTok,
            tokenOut: toTok,
            amountIn: String(amount),
            slippageBps,
          })
          if (!Number.isFinite(Number(quote.estimatedOutput)) || Number(quote.estimatedOutput) <= 0) quote = undefined
        } catch (error) {
          console.warn('[copilot] Live Arc swap quote unavailable:', error)
        }
        const estimatedOut = quote?.estimatedOutput
        const minReceived = quote?.stopLimit
        const rate = quote ? Number(quote.rate) : undefined
        const networkFee = await getEstimatedArcGasUsdc(ARC_GAS_LIMITS.contractInteraction)

        actionPayload = {
          type: 'interactive_swap',
          title: `🔄 Confirm Swap: ${amount} ${fromTok}${estimatedOut === undefined ? '' : ` ➔ ${estimatedOut} ${toTok}`}`,
          data: {
            fromToken: fromTok,
            toToken: toTok,
            amount,
            slippageBps,
            estimatedOut,
            minReceived,
            rate,
            estimatedFeeUsdc: networkFee.amount,
            feeEstimateSource: networkFee.source,
          },
        }

        if (!outputMessage) {
          outputMessage = `I have prepared your instant token swap on Arc Testnet. Click below to confirm and execute the trade.`
        }
      } else if (funcName === 'execute_deposit_yield') {
        const amountCheck = validateSendAmount(args.amount, 'USDC')
        if (!amountCheck.ok || amountCheck.normalized == null) {
          return apiSuccess({ message: `Invalid deposit amount. ${amountCheck.error || 'Please provide an amount greater than zero.'}`, source: sourceLabel })
        }
        const amount = amountCheck.normalized
        const yearlyReturn = Number((amount * 0.0842).toFixed(2))
        actionPayload = {
          type: 'interactive_deposit',
          title: `🏦 Deposit ${amount} USDC into Yield Vault (8.42% APY)`,
          data: {
            amount,
            apy: '8.42%',
            estimatedYieldUsdcYearly: yearlyReturn,
          },
        }
        if (!outputMessage) {
          outputMessage = `I have prepared your Real-Yield Vault allocation. Click below to lock in your vault deposit.`
        }
      } else if (funcName === 'execute_add_liquidity') {
        const prepared = localLpPrepared || parseLocalIntentFallback(userPrompt, walletAddress, livePrices, undefined, portfolio)
        if (!prepared.actionPayload) {
          return apiSuccess({ message: prepared.message, source: sourceLabel })
        }
        const quoted = await attachLiveQuote(prepared, walletAddress, portfolio)
        if (!quoted.actionPayload) {
          return apiSuccess({ message: quoted.message, source: sourceLabel })
        }
        actionPayload = quoted.actionPayload
        if (!outputMessage) {
          outputMessage = quoted.message
        }
      } else if (funcName === 'execute_remove_liquidity') {
        const prepared = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, undefined, portfolio)
        if (!prepared.actionPayload) {
          return apiSuccess({ message: prepared.message, source: sourceLabel })
        }
        const quoted = await attachLiveQuote(prepared, walletAddress, portfolio)
        if (!quoted.actionPayload) {
          return apiSuccess({ message: quoted.message, source: sourceLabel })
        }
        actionPayload = quoted.actionPayload
        if (!outputMessage) {
          outputMessage = quoted.message
        }
      } else if (funcName === 'execute_claim_fees') {
        const prepared = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, undefined, portfolio)
        if (!prepared.actionPayload) {
          return apiSuccess({ message: prepared.message, source: sourceLabel })
        }
        const quoted = await attachLiveQuote(prepared, walletAddress, portfolio)
        if (!quoted.actionPayload) {
          return apiSuccess({ message: quoted.message, source: sourceLabel })
        }
        actionPayload = quoted.actionPayload
        if (!outputMessage) {
          outputMessage = quoted.message
        }
      } else if (funcName === 'execute_bridge') {
        const fromChain = args.fromChain || 'Ethereum Sepolia'
        const toChain = args.toChain || 'Arc Testnet'
        const amountCheck = validateSendAmount(args.amount, 'USDC')
        if (!amountCheck.ok || amountCheck.normalized == null) {
          return apiSuccess({ message: `Invalid bridge amount. ${amountCheck.error || 'Please provide an amount greater than zero.'}`, source: sourceLabel })
        }
        const amount = amountCheck.normalized
        actionPayload = {
          type: 'interactive_bridge',
          title: `🌉 Bridge ${amount} USDC (${fromChain} ➔ ${toChain})`,
          data: { fromChain, toChain, amount },
        }
        if (!outputMessage) {
          outputMessage = `I prepared the Circle Gateway bridge transfer. You can confirm the transfer by clicking the card below.`
        }
      } else if (funcName === 'execute_send') {
        const recipient = args.recipient || ''
        const source = sourceLabel
        // Canonical casing matters: 'cirBTC' is a real Arc ERC-20 (8 decimals), 'CIRBTC' would not
        // resolve in the App Kit / Circle transfer APIs and 'WBTC' does not exist on Arc at all.
        const token = canonicalCopilotTokenSymbol(args.token)
        if (isUnsupportedCopilotToken(token)) {
          return apiSuccess({ message: WBTC_UNSUPPORTED_MESSAGE, source })
        }
        if (!isValidEvmAddress(recipient)) {
          return apiSuccess({
            message: 'Please provide a valid Arc (EVM) wallet address (0x...) to send funds.',
            source,
          })
        }
        if (isZeroAddress(recipient)) {
          return apiSuccess({
            message: 'The zero address (0x000…000) is a burn target; refusing to send there.',
            source,
          })
        }
        // No silent `|| 1` fallback: an unspecified or zero amount must be corrected by the user.
        const amountCheck = validateSendAmount(args.amount, token)
        if (!amountCheck.ok) {
          return apiSuccess({ message: `Invalid transfer amount. ${amountCheck.error}`, source })
        }
        const amount = amountCheck.normalized!
        const available = availableTokenBalance(portfolio, token)
        if (available !== null && amount > available) {
          return apiSuccess({
            message: `Insufficient balance. You have ${available} ${token} available on Arc Testnet, but this transfer is ${amount} ${token}.`,
            source,
          })
        }
        const memo = args.memo || ''
        const shortRec = recipient ? `${recipient.slice(0, 6)}...${recipient.slice(-4)}` : 'Recipient'
        const isNativeUsdc = token.toUpperCase() === 'USDC'
        const sendGasLimit = memo.trim().length > 0
          ? ARC_GAS_LIMITS.memoTransfer
          : isNativeUsdc
            ? ARC_GAS_LIMITS.nativeTransfer
            : ARC_GAS_LIMITS.erc20Transfer
        const dynamicGas = await getEstimatedArcGasUsdc(sendGasLimit)
        actionPayload = {
          type: 'interactive_send',
          title: `📤 Send ${amount} ${token} to ${shortRec}`,
          data: {
            recipient,
            amount,
            tokenSymbol: token,
            memo,
            estimatedFeeUsdc: dynamicGas.amount,
            feeEstimateSource: dynamicGas.source,
          },
        }
        outputMessage = `I have prepared your transfer on Arc Testnet.${memo ? ` Memo: ${memo}.` : ''} Click below to sign and broadcast the transfer.`
      }
    }

    if (copilotActionIntent(actionPayload)) {
      actionPayload = { ...actionPayload, draftId: crypto.randomUUID(), revision: 1 }
    }
    return apiSuccess({
      message: outputMessage,
      actionPayload,
      source: sourceLabel,
    })
  } catch (error: any) {
    console.error('[Copilot API Error]:', error)
    return apiError(
      'Server error occurred in Copilot processing.',
      'COPILOT_SERVER_ERROR',
      500,
      null,
      { fallbackToLocal: true }
    )
  }
}

/**
 * Live Arc L1 network fee estimate in USDC for a specific operation.
 *
 * Reads the current base fee from the Arc RPC and applies the fast-tier multiplier with the
 * operation's real gas limit, so the quoted fee tracks the network instead of a fixed constant.
 * Falls back to the static fast-tier config only when the RPC is unreachable.
 */
async function getEstimatedArcGasUsdc(
  gasLimit: bigint = ARC_GAS_LIMITS.erc20Transfer
): Promise<{ amount?: string; source: string }> {
  try {
    const gas = await getDynamicArcGasOptions(undefined, 'fast', gasLimit)
    return {
      amount: calculateArcGasCostFromFee(gasLimit, gas.maxFeePerGas),
      source: gas.source,
    }
  } catch (error) {
    console.warn('[copilot] Live Arc network fee unavailable:', error)
    return { source: 'unavailable' }
  }
}


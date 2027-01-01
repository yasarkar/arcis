// api/copilot.ts
// Secure Server-Side AI Copilot Orchestrator for Arcis
import { arcTestnet } from '../../src/config/arcChain.js'
import { isBridgeRouteSupported } from '../../src/config/bridgeRouteMatrix.js'
import { findNetworkKey, getActiveArcKey, getNetwork } from '../../src/config/networks/networkRegistry.js'
import { MAINNET_SWAP_CHAIN_KEYS, type MainnetSwapChainKey } from '../../src/config/networks/mainnetSwapRoutes.js'
import { ARC_GAS_LIMITS } from '../../src/config/feeTiers.js'
import { calculateArcGasCostFromFee, getDynamicArcGasOptions } from '../../src/services/arcGasService.js'
import { getSwapEstimate } from '../../src/services/swapService.js'
import { copilotSlippageBps } from '../../src/utils/swapSlippage.js'
import { apiSuccess, apiError, safeJsonParse } from '../_utils/apiResponse.js'
import { checkRateLimit } from '../_utils/rateLimiter.js'
import { extractTrustedClientIp } from '../_utils/trustedIp.js'
import { claimCopilotCall } from '../_utils/copilotBudget.js'
import {
  MAX_HISTORY_TURNS,
  sanitizeChatHistory,
  sanitizeLivePrices,
  sanitizePortfolio,
  sanitizeWalletAddress,
} from '../_utils/copilotInput.js'
import { parseCopilotPromptAmount } from '../../src/utils/copilotAmount.js'
import { classifyCopilotIntent, copilotActionIntent, isCopilotQuestion } from '../../src/utils/copilotIntent.js'
import { parseLocalIntentFallback, attachLiveQuote, isTokenBridgeCommand, sendRecipientGuidance } from '../../src/services/llmService.js'
import type { PortfolioSnapshot } from '../../src/services/portfolioContextService.js'
// Single owner of the portfolio → prompt contract, shared with the browser so field names cannot drift.
import { formatPortfolioForPrompt, availableTokenBalance, VAULT_RATE_POLICY } from '../../src/utils/portfolioPrompt.js'
import { COPILOT_EXECUTION_POLICY, NO_CARD_POLICY, STRATEGY_CARD_POLICY } from '../../src/utils/copilotExecutionPolicy.js'
import { conversationLanguage, replyLanguagePolicy } from '../../src/utils/copilotLanguage.js'
import {
  canonicalCopilotTokenSymbol,
  hasNativeEth,
  sendTokenOnNetwork,
  isUnsupportedCopilotToken,
  validateSendAmount,
  isValidEvmAddress,
  isZeroAddress,
  WBTC_UNSUPPORTED_MESSAGE,
} from '../../src/config/copilotTokens.js'

// A BYOK credential is honored only when it is unmistakably an OpenRouter key.
// Any other Authorization value is ignored, so an arbitrary header can never be forwarded
// upstream as the provider key. Keys are never logged.
const BYOK_KEY_PATTERN = /^sk-or-[A-Za-z0-9_-]{16,}$/
const MAX_USER_PROMPT_CHARS = 2_000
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
    const isClientKey = BYOK_KEY_PATTERN.test(clientKey)
    const apiKey = isClientKey ? clientKey : serverKey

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
    const { userPrompt, networkMode: rawNetworkMode = 'testnet' } = body
    const walletAddress = sanitizeWalletAddress(body.walletAddress)
    const livePrices = sanitizeLivePrices(body.livePrices)
    const portfolio = sanitizePortfolio<PortfolioSnapshot>(body.portfolio) ?? undefined
    const conversation = sanitizeChatHistory(body.chatHistory)
    const chatHistory = conversation.slice(-MAX_HISTORY_TURNS)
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
    if (intent.kind === 'correction' && isMainnetMode) {
      const local = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, chatHistory, portfolio, undefined, 'mainnet')
      return apiSuccess({ ...local, source: 'local-nlp' })
    }
    if (intent.kind === 'correction') {
      const local = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, chatHistory, portfolio)
      const quoted = await attachLiveQuote(local, walletAddress, portfolio)
      return apiSuccess({ ...quoted, source: 'local-nlp' })
    }

    if (isTokenBridgeCommand(userPrompt, isMainnetMode ? 'mainnet' : 'testnet') || (intent.kind === 'command' && (intent.action === 'gateway_deposit' || intent.action === 'gateway_spend'))) {
      const local = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, chatHistory, undefined, undefined, isMainnetMode ? 'mainnet' : 'testnet')
      return apiSuccess({ ...local, source: 'local-nlp' })
    }
    const badRecipient = sendRecipientGuidance(userPrompt)
    if (badRecipient) return apiSuccess({ ...badRecipient, source: 'local-nlp' })

    // The raw user amount is authoritative; providers cannot resolve ambiguous separators for us.
    const promptAmount = parseCopilotPromptAmount(userPrompt)
    if (promptAmount.status === 'ambiguous' || promptAmount.status === 'invalid') {
      return apiSuccess({ message: promptAmount.message, source: 'local-nlp' })
    }

    // Serialize the client snapshot through the shared contract (see src/utils/portfolioPrompt.ts).
    // A Testnet snapshot must never be presented to the model as Mainnet holdings, nor a placeholder wallet as empty.
    const portfolioText = formatPortfolioForPrompt(
      isMainnetMode && (portfolio?.networkMode !== 'mainnet' || !/^0x[a-fA-F0-9]{40}$/.test(portfolio.walletAddress || ''))
        ? null
        : portfolio
    )

    const languagePolicy = replyLanguagePolicy(conversationLanguage(userPrompt, conversation))
    const systemPrompt = isMainnetMode
      ? `You are Arco, the AI DeFi Strategist & Mainnet Advisory Copilot of Arcis Protocol on Arc Mainnet (Chain ID: 5042) and connected EVM Mainnet chains.
Arcis Mainnet capabilities:
- Unified Balance: Circle Gateway Mainnet across 13 supported chains (instant cross-chain USDC balance). The user can write you "deposit 50 USDC to Gateway" or "withdraw 20 USDC from Gateway to Base": the app then opens a card without you, and signing happens in the tab. Never use execute_bridge or execute_send for a Gateway balance.
- Bridge: Circle CCTP v2 (22 EVM Mainnet chains for USDC, 5 domains for EURC) and CCTP-X (wETH, cirBTC). For EURC, wETH and cirBTC the user can write you "bridge 50 EURC from Arc to Base": the app then opens a card without you, and signing happens in the Bridge tab. execute_bridge moves USDC only.
- Pools → Earn: Live institutional Morpho & Veda vaults on Arc Mainnet (USDC & EURC) via Circle App Kit.
- Pools → Borrow: Live Morpho collateralized borrow markets on Arc Mainnet (e.g. cirBTC → USDC) with Health Factor & LTV tracking.
- Swap: Non-custodial Mainnet DEX Aggregator across 13 EVM chains (Base, Ethereum, Arbitrum, Optimism, Polygon, Avalanche, etc.) signed directly in the user's EVM browser wallet.
- Send & History: Direct Mainnet transfers with Mainnet-only history and explorer links.
- Contacts: the user can write you "save 0x... as Ahmet", then send to that name, or name several recipients in one command; the app answers these without you. You cannot save, rename or remove a contact and you never see the list (each connected wallet has its own; the user sees it with "my contacts" / "kayıtlı adreslerim"), so never say that one was saved and never give or guess the address behind a name. If a message about saving reaches you, the app could not read it: tell the user to write exactly "0x... adresini Ahmet olarak kaydet" / "save 0x... as Ahmet". There is no Contacts tab, page or button; never mention one.
- Several steps: a message such as "swap 50 USDC to EURC and send it to 0x..." is split by the app into at most 3 steps, each with its own card and confirmation. You receive one step at a time, so prepare only what the message says and never announce or add a further transaction.

${portfolioText}

PORTFOLIO RULES:
- Answer portfolio, balance and risk questions from the snapshot above. It is free: never present a portfolio summary as paid or Testnet-only.
- "unavailable" means the value could not be read. Say so; never report it as zero and never guess it.

MAINNET SAFETY RULES (STRICT):
- You are running in MAINNET ADVISORY MODE. On Mainnet, you may prepare interactive confirmation cards ONLY for USDC Bridge (execute_bridge), Send (execute_send), and non-custodial DEX Swap (execute_swap) — every transaction requires explicit wallet confirmation (never autonomous/session-key).
- For Earn (Morpho / Aave V4 / Veda vaults) and Borrow (Morpho / Aave V4 markets), call recommend_earn or recommend_borrow to show a read-only live preview card that deep-links into the official Mainnet Pools modal (where MorphoConsent, Health Factor checks, and signing stay enforced).
- Do NOT suggest Faucet, Arc Testnet AMM pools, Testnet Yield Vault deposits, LP actions, or x402 paid agents on Mainnet.
- x402 AI Services currently settle on Arc Testnet only; if asked to run a paid x402 agent, advise switching to Testnet in the header.
- FORMATTING RULES: Never use markdown bold asterisks (**). Use <strong> tags for headings and key bullet points. Keep answers concise and actionable.${intent.kind === 'command' ? '' : `\n- ${NO_CARD_POLICY}`}
${languagePolicy}`
      : `You are Arco, the ultra-smart autonomous AI Copilot & Chief DeFi Strategist of Arcis Protocol on Arc Testnet blockchain (Chain ID: ${arcTestnet.id}).
Arcis features:
- Gas Currency: ${arcTestnet.nativeCurrency.symbol} (no ETH needed; network fees are paid in USDC at the live Arc base fee)
- Speed: <500ms deterministic sub-second finality
- Supported Tokens: USDC, EURC, WETH, cirBTC, af-USDC (there is NO WBTC on Arc Testnet — never use WBTC; the Bitcoin asset is cirBTC)
- Real-Yield Vault (af-USDC): single-asset USDC. ${VAULT_RATE_POLICY}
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
  - If the user has idle USDC on Arc Testnet (> $50), recommend depositing the snapshot's Recommended Vault Allocation into the Real-Yield Vault while keeping the rest liquid for gas/swaps. ${STRATEGY_CARD_POLICY}
  - If the user has a Circle Gateway unified balance, tell them it can be spent on Arc Testnet from the Bridge or Send tab in Gateway mode, or by writing you a command such as "withdraw 20 USDC from Gateway to Base". Do NOT call execute_bridge for it: that tool uses Circle CCTP and moves only USDC held in the wallet on the source network.
  - If the user has $0 balance and specifically asks how to get started or requests free testnet funds, recommend clicking the Faucet button in the top header to claim free testnet USDC.
- Contacts: the user can write you "save 0x... as Ahmet", then send to that name, or name several recipients in one command; the app answers these without you. You cannot save, rename or remove a contact and you never see the list (each connected wallet has its own; the user sees it with "my contacts" / "kayıtlı adreslerim"), so never say that one was saved and never give or guess the address behind a name. If a message about saving reaches you, the app could not read it: tell the user to write exactly "0x... adresini Ahmet olarak kaydet" / "save 0x... as Ahmet". There is no Contacts tab, page or button; never mention one.
- Several steps: a message such as "swap 50 USDC to EURC and send it to 0x..." is split by the app into at most 3 steps, each with its own card and confirmation. You receive one step at a time, so prepare only what the message says and never announce or add a further transaction.
- CONTEXT & MULTI-TURN DIALOGUE:
  - You have full awareness of the recent conversation history.
  - If the user corrects or updates a previous action (e.g. "actually make it 250", "swap to WETH instead"), seamlessly resolve parameters and trigger the updated tool call.
- FORMATTING RULES:
  - Never use markdown bold asterisks (do not use **).
  - Use <strong> tags for bold headings and key bullet points.
  - When you call a tool, NEVER repeat transaction parameters (amount, tokens, recipient, fee, network, slippage) as
    bullet lists in your message. The interactive action card and the transaction receipt already
    render every detail — your message is only a short professional lead-in sentence (one or two
    sentences) that introduces the card below it.
  - Leave generous blank lines between paragraphs.
  - Keep tone professional, welcoming, and high-tech.
${languagePolicy}`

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
          description: 'Deposit USDC into Arcis Real-Yield vault (variable yield, no fixed rate)',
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
          name: 'execute_withdraw_yield',
          description: 'Withdraw USDC from the Arcis Real-Yield vault back to the connected wallet, by USDC amount or percentage of the position. Never use it for AMM LP pools.',
          parameters: {
            type: 'object',
            properties: {
              amount: { type: 'number', description: 'USDC amount to withdraw' },
              percent: { type: 'number', description: 'Percentage of the vault position (1-100)' },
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

    const ARC_MAINNET_POOL_PREVIEW_TOOLS = [
      {
        type: 'function',
        function: {
          name: 'recommend_earn',
          description:
            'Show a read-only live Arc Mainnet Earn preview card (Morpho, Aave V4, or Veda vaults) that opens the official Pools -> Earn modal prefilled. Never signs a transaction.',
          parameters: {
            type: 'object',
            properties: {
              asset: { type: 'string', description: 'Optional asset symbol (USDC or EURC; Aave also takes WETH and cirBTC)' },
              protocol: { type: 'string', description: 'Optional protocol filter (MORPHO, AAVE, VEDA)' },
              amount: { type: 'number', description: 'Optional deposit or withdraw amount to prefill' },
              mode: { type: 'string', enum: ['deposit', 'withdraw'], description: 'Optional modal action' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'recommend_borrow',
          description:
            'Show a read-only live Arc Mainnet Borrow preview card (Morpho or Aave V4 credit markets) that opens the official Pools -> Borrow modal prefilled. Never signs a transaction.',
          parameters: {
            type: 'object',
            properties: {
              asset: { type: 'string', description: 'Optional loan asset symbol (e.g. USDC, EURC)' },
              collateral: { type: 'string', description: 'Optional collateral asset symbol (e.g. cirBTC, WETH)' },
              protocol: { type: 'string', description: 'Optional protocol filter (MORPHO, AAVE)' },
              amount: { type: 'number', description: 'Optional borrow or repay amount to prefill' },
              mode: { type: 'string', enum: ['borrow', 'repay'], description: 'Optional modal action' },
            },
          },
        },
      },
    ]

    const ARC_MAINNET_COPILOT_TOOLS = [
      ...ARC_COPILOT_TOOLS.filter(
        (t) =>
          t.function.name === 'execute_swap' ||
          t.function.name === 'execute_bridge' ||
          t.function.name === 'execute_send'
      ).map((t) =>
        t.function.name === 'execute_swap'
          ? {
              ...t,
              function: {
                ...t.function,
                description:
                  'Prepare a non-custodial Mainnet DEX swap via aggregator across 13 EVM Mainnet chains (e.g. Arc, Base, Ethereum, Arbitrum, Optimism, Polygon, Avalanche). Requires explicit EVM browser wallet confirmation.',
                parameters: {
                  ...t.function.parameters,
                  properties: {
                    ...t.function.parameters.properties,
                    chain: { type: 'string', description: 'Optional Mainnet chain name (default: Arc).' },
                  },
                },
              },
            }
          : t.function.name === 'execute_bridge'
            ? {
                ...t,
                function: {
                  ...t.function,
                  description:
                    'Bridge USDC via Circle CCTP v2 between Arc Mainnet and supported EVM Mainnet chains (e.g. Ethereum, Base, Arbitrum, Optimism, Polygon, Avalanche). Requires explicit wallet confirmation.',
                },
              }
            : {
                ...t,
                function: {
                  ...t.function,
                  description:
                    'Send or transfer USDC/EURC/WETH/cirBTC to a recipient address on Arc Mainnet or a supported EVM Mainnet chain. Native ETH works on chains whose gas coin is ETH (e.g. Ethereum, Base); ETH and WETH are two tokens there. Requires explicit wallet confirmation.',
                  parameters: {
                    ...t.function.parameters,
                    properties: {
                      ...t.function.parameters.properties,
                      chain: { type: 'string', description: 'Optional Mainnet chain name (default: Arc).' },
                    },
                  },
                },
              }
      ),
      ...ARC_MAINNET_POOL_PREVIEW_TOOLS,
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

    const cleanHistory = chatHistory
      .filter((turn) => turn.content.trim() !== '')
      .map(({ role, content }) => ({ role, content }))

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

    // A client that brings its own key pays for its own calls.
    if (!isClientKey) {
      const budget = await claimCopilotCall(clientIp)
      if (!budget.allowed) {
        return apiError(
          'The daily limit for AI replies is reached. Falling back to local Copilot engine.',
          'DAILY_LIMIT_EXCEEDED',
          429,
          null,
          { retryAfter: budget.retryAfterSeconds, fallbackToLocal: true }
        )
      }
    }

    let response: Response
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
        ...(upstreamSignal ? { signal: upstreamSignal } : {}),
        body: JSON.stringify({
          model: modelName,
          messages,
          // Only a command may prepare a transaction. Offering those tools for anything else makes the model
          // answer with a tool call that is refused below, and its advice is lost.
          tools: !isMainnetMode
            ? ARC_COPILOT_TOOLS
            : intent.kind === 'command'
              ? ARC_MAINNET_COPILOT_TOOLS
              : ARC_MAINNET_COPILOT_TOOLS.filter((tool) => !tool.function.name.startsWith('execute_')),
          tool_choice:
            intent.kind === 'command' || (isMainnetMode && intent.kind === 'other' && !isCopilotQuestion(intent)) ? 'auto' : 'none',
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

    // The model may answer a command with words alone. The card comes from the user's words, never from that text.
    if (isMainnetMode && intent.kind === 'command' && !message?.tool_calls?.length) {
      const local = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, undefined, portfolio, undefined, networkMode)
      const action = copilotActionIntent(local.actionPayload) ? { ...local.actionPayload, draftId: crypto.randomUUID(), revision: 1 } : local.actionPayload
      return apiSuccess({ message: local.message, actionPayload: action, source: 'local-nlp' })
    }

    // Check function/tool call
    if (message?.tool_calls && message.tool_calls.length > 0) {
      const toolCall = message.tool_calls[0]
      const funcName = toolCall.function?.name
      if (
        isMainnetMode &&
        funcName !== 'execute_bridge' &&
        funcName !== 'execute_send' &&
        funcName !== 'execute_swap' &&
        funcName !== 'recommend_earn' &&
        funcName !== 'recommend_borrow'
      ) {
        return apiSuccess({
          message:
            '<strong>Mainnet Mode</strong><br/><br/>Ask Arco prepares <strong>Bridge</strong>, <strong>Send</strong>, and <strong>Swap</strong> cards plus live <strong>Earn / Borrow</strong> modal previews on Mainnet.',
          source: 'local-nlp',
        })
      }
      if (intent.kind === 'read-only') return apiSuccess({ message: intent.message, source: 'local-nlp' })
      const toolIntent: Record<string, string> = {
        execute_send: 'send',
        execute_swap: 'swap',
        execute_deposit_yield: 'deposit',
        execute_add_liquidity: 'lp_deposit',
        execute_remove_liquidity: 'lp_remove',
        execute_withdraw_yield: 'vault_withdraw',
        execute_claim_fees: 'claim_fees',
        execute_bridge: 'bridge',
      }
      if (toolIntent[funcName] && (intent.kind !== 'command' || intent.action !== toolIntent[funcName])) {
        if (intent.kind !== 'command' && outputMessage.trim()) {
          return apiSuccess({ message: `${outputMessage}\n\nNo transaction prepared / İşlem hazırlanmadı.`, source: sourceLabel })
        }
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
        const local = parseLocalIntentFallback(userPrompt, walletAddress, livePrices, undefined, portfolio, undefined, networkMode)
        if (!local.actionPayload) return apiSuccess({ message: local.message, source: 'local-nlp' })
        if (funcName === 'execute_add_liquidity') {
          localLpPrepared = local
        }
        const data = local.actionPayload.data!
        args = { ...data, token: data.tokenSymbol }
      }

      if (isMainnetMode && (funcName === 'recommend_earn' || funcName === 'recommend_borrow')) {
        const numAmount = Number(args.amount)
        const hasAmount = Number.isFinite(numAmount) && numAmount > 0
        if (funcName === 'recommend_earn') {
          actionPayload = {
            type: 'interactive_earn_preview',
            title: 'Earn Preview',
            data: {
              subTab: 'earn',
              // The user's own words decide the direction; the model only fills in when they do not.
              mode:
                intent.kind === 'command' && (intent.action === 'vault_withdraw' || intent.action === 'deposit')
                  ? intent.action === 'vault_withdraw' ? 'withdraw' : 'deposit'
                  : args.mode === 'withdraw' ? 'withdraw' : 'deposit',
              ...(typeof args.asset === 'string' && args.asset.trim() ? { asset: args.asset.trim().toUpperCase() } : {}),
              ...(typeof args.protocol === 'string' && args.protocol.trim() ? { protocol: args.protocol.trim().toUpperCase() } : {}),
              ...(hasAmount ? { amount: numAmount, amountDecimal: String(numAmount) } : {}),
              networkMode: 'mainnet',
            },
          }
          if (!outputMessage) {
            outputMessage = 'Here is a live Arc Mainnet Earn preview. Click below to review Morpho/Aave/Veda details and sign inside the official Earn modal.'
          }
        } else {
          actionPayload = {
            type: 'interactive_borrow_preview',
            title: 'Borrow Preview',
            data: {
              subTab: 'borrow',
              mode: args.mode === 'repay' ? 'repay' : 'borrow',
              ...(typeof args.asset === 'string' && args.asset.trim() ? { asset: args.asset.trim().toUpperCase() } : {}),
              ...(typeof args.collateral === 'string' && args.collateral.trim() ? { collateral: args.collateral.trim() } : {}),
              ...(typeof args.protocol === 'string' && args.protocol.trim() ? { protocol: args.protocol.trim().toUpperCase() } : {}),
              ...(hasAmount ? { amount: numAmount, amountDecimal: String(numAmount) } : {}),
              networkMode: 'mainnet',
            },
          }
          if (!outputMessage) {
            outputMessage = 'Here is a live Arc Mainnet Borrow preview. Click below to verify Health Factor, LTV, and sign inside the official Borrow modal.'
          }
        }
      } else if (funcName === 'execute_swap') {
        if (isMainnetMode) {
          const rawSwapChain = String(args.chain || args.fromChain || args.network || 'Arc')
          const isTestnetChainHint = /(?:sepolia|amoy|fuji|devnet|testnet|apothem)/i.test(rawSwapChain)
          const swapChainKey = isTestnetChainHint ? undefined : findNetworkKey(rawSwapChain, 'mainnet')
          const swapNet = swapChainKey ? getNetwork(swapChainKey) : undefined
          if (!swapChainKey || !swapNet || swapNet.testnet || !MAINNET_SWAP_CHAIN_KEYS.includes(swapChainKey as MainnetSwapChainKey)) {
            return apiSuccess({
              message: `${rawSwapChain} is not supported for Mainnet swaps.`,
              source: sourceLabel,
            })
          }
          const nativeSym = swapNet.nativeCurrency?.symbol
          const availableSyms = Array.from(
            new Set([...Object.keys(swapNet.tokens || {}), ...(nativeSym ? [nativeSym] : [])])
          )
          const fromTok = availableSyms.find((s) => s.toLowerCase() === String(args.fromToken || '').toLowerCase())
          const toTok = availableSyms.find((s) => s.toLowerCase() === String(args.toToken || '').toLowerCase())
          if (!fromTok || !toTok || fromTok.toLowerCase() === toTok.toLowerCase()) {
            return apiSuccess({
              message: `Please specify a valid swap pair supported on ${swapNet.name}.`,
              source: sourceLabel,
            })
          }
          const amountCheck = validateSendAmount(args.amount, fromTok)
          if (!amountCheck.ok || amountCheck.normalized == null) {
            return apiSuccess({ message: `Invalid swap amount. ${amountCheck.error || 'Please provide an amount greater than zero.'}`, source: sourceLabel })
          }
          const amount = amountCheck.normalized
          const rawBps = Number(args.slippageBps)
          const slippageBps = Number.isFinite(rawBps) && rawBps > 0
            ? Math.min(Math.max(Math.round(rawBps), 5), 500)
            : 50
          actionPayload = {
            type: 'interactive_swap',
            title: `🔄 Confirm Swap: ${amount} ${fromTok} on ${swapNet.name}`,
            data: {
              fromToken: fromTok,
              toToken: toTok,
              amount,
              slippageBps,
              chain: swapChainKey,
              fromChain: swapChainKey,
              network: swapNet.name,
              networkMode: 'mainnet',
            },
          }
          if (!outputMessage) {
            outputMessage = `I have prepared your non-custodial swap on ${swapNet.name}. Confirm below to execute via your EVM browser wallet.`
          }
        } else {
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
        }
      } else if (funcName === 'execute_deposit_yield') {
        const amountCheck = validateSendAmount(args.amount, 'USDC')
        if (!amountCheck.ok || amountCheck.normalized == null) {
          return apiSuccess({ message: `Invalid deposit amount. ${amountCheck.error || 'Please provide an amount greater than zero.'}`, source: sourceLabel })
        }
        const amount = amountCheck.normalized
        actionPayload = {
          type: 'interactive_deposit',
          title: `🏦 Deposit ${amount} USDC into Yield Vault`,
          data: {
            amount,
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
      } else if (funcName === 'execute_remove_liquidity' || funcName === 'execute_withdraw_yield') {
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
        const defaultFrom = isMainnetMode ? 'Arc' : 'Ethereum Sepolia'
        const defaultTo = isMainnetMode ? 'Base' : 'Arc Testnet'
        const fromChain = args.fromChain || defaultFrom
        const toChain = args.toChain || defaultTo
        const fromKey = findNetworkKey(fromChain, networkMode)
        const toKey = findNetworkKey(toChain, networkMode)
        const fromNet = fromKey ? getNetwork(fromKey) : undefined
        const toNet = toKey ? getNetwork(toKey) : undefined
        const expectedTestnet = !isMainnetMode
        if (
          !fromKey ||
          !toKey ||
          !fromNet ||
          !toNet ||
          fromNet.testnet !== expectedTestnet ||
          toNet.testnet !== expectedTestnet ||
          !isBridgeRouteSupported('USDC', fromKey, toKey)
        ) {
          return apiSuccess({
            message: `USDC bridge route from ${fromChain} to ${toChain} is not supported in ${networkMode} mode.`,
            source: sourceLabel,
          })
        }
        const amountCheck = validateSendAmount(args.amount, 'USDC')
        if (!amountCheck.ok || amountCheck.normalized == null) {
          return apiSuccess({ message: `Invalid bridge amount. ${amountCheck.error || 'Please provide an amount greater than zero.'}`, source: sourceLabel })
        }
        const amount = amountCheck.normalized
        actionPayload = {
          type: 'interactive_bridge',
          title: `🌉 Bridge ${amount} USDC (${fromNet.name} ➔ ${toNet.name})`,
          data: { fromChain: fromNet.name, toChain: toNet.name, amount, ...(args.recipient ? { recipient: args.recipient } : {}), networkMode },
        }
        if (!outputMessage) {
          outputMessage = `I prepared the USDC bridge over Circle CCTP. Review and confirm it on the card below.`
        }
      } else if (funcName === 'execute_send') {
        const recipient = args.recipient || ''
        const source = sourceLabel
        const defaultArcKey = getActiveArcKey(networkMode)
        const rawSendChain = String(args.chain || args.network || defaultArcKey)
        const sendChainKey = findNetworkKey(rawSendChain, networkMode)
        const sendNet = sendChainKey ? getNetwork(sendChainKey) : undefined
        const expectedTestnet = !isMainnetMode
        if (!sendChainKey || !sendNet || sendNet.testnet !== expectedTestnet || !sendNet.capabilities.send) {
          return apiSuccess({
            message: `${rawSendChain} is not supported for ${networkMode} transfers.`,
            source,
          })
        }
        // Canonical casing matters: 'cirBTC' is a real Arc ERC-20 (8 decimals), 'CIRBTC' would not
        // resolve in the App Kit / Circle transfer APIs and 'WBTC' does not exist on Arc at all.
        const token = sendTokenOnNetwork(String(args.token || ''), sendChainKey)
        if (isUnsupportedCopilotToken(token)) {
          return apiSuccess({ message: WBTC_UNSUPPORTED_MESSAGE, source })
        }
        if (token === 'ETH' ? !hasNativeEth(sendChainKey) : !sendNet.tokens?.[token]) {
          return apiSuccess({
            message: `${token} is not configured for transfers on ${sendNet.name}.`,
            source,
          })
        }
        if (!isValidEvmAddress(recipient)) {
          return apiSuccess({
            message: 'Please provide a valid EVM wallet address (0x...) to send funds.',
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
        const available = sendChainKey === defaultArcKey ? availableTokenBalance(portfolio, token) : null
        if (available !== null && amount > available) {
          return apiSuccess({
            message: `Insufficient balance. You have ${available} ${token} available on ${sendNet.name}, but this transfer is ${amount} ${token}.`,
            source,
          })
        }
        const memo = args.memo || ''
        const isArcSend = sendChainKey === 'Arc' || sendChainKey === 'Arc_Testnet'
        if (memo.trim().length > 0 && !isArcSend) {
          return apiSuccess({
            message: `On-chain memos are only supported on Arc chains (${sendNet.name} does not support memos).`,
            source,
          })
        }
        const shortRec = recipient ? `${recipient.slice(0, 6)}...${recipient.slice(-4)}` : 'Recipient'
        const isNativeUsdc = token.toUpperCase() === 'USDC'
        const sendGasLimit = memo.trim().length > 0
          ? ARC_GAS_LIMITS.memoTransfer
          : isNativeUsdc
            ? ARC_GAS_LIMITS.nativeTransfer
            : ARC_GAS_LIMITS.erc20Transfer
        const dynamicGas = isArcSend && !isMainnetMode ? await getEstimatedArcGasUsdc(sendGasLimit) : null
        actionPayload = {
          type: 'interactive_send',
          title: `📤 Send ${amount} ${token} to ${shortRec}`,
          data: {
            recipient,
            amount,
            tokenSymbol: token,
            memo,
            chain: sendChainKey,
            network: sendNet.name,
            networkMode,
            ...(dynamicGas ? { estimatedFeeUsdc: dynamicGas.amount, feeEstimateSource: dynamicGas.source } : {}),
          },
        }
        outputMessage = `I have prepared your transfer on ${sendNet.name}.${memo ? ` Memo: ${memo}.` : ''} Click below to sign and broadcast the transfer.`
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


import type { CopilotMessage } from '../types/marketplace.js'
import type { NetworkMode } from './networks/networkRegistry.js'
import { foldTurkish } from '../utils/copilotIntent.js'

export interface TopicQuestion {
  id: string
  title: string
  prompt: string
  /** A paid call: only worth offering once a wallet is connected to pay for it. */
  requiresWallet?: boolean
  /** Shown only in this network mode; without it the question fits both. */
  network?: NetworkMode
}

export interface TopicCategory {
  id: string
  label: string
  icon?: string
  questions: TopicQuestion[]
}

/**
 * The questions a topic shows. Paid flows are hidden until a wallet is connected, so a chip
 * never walks the user into a call that can only answer "Connect a wallet first".
 */
export function exploreTopicQuestions(
  categoryId: string,
  walletConnected: boolean,
  mode: NetworkMode = 'testnet'
): TopicQuestion[] {
  const category = EXPLORE_TOPIC_CATEGORIES.find((topic) => topic.id === categoryId)
  if (!category) return []
  return category.questions.filter(
    (question) => (!question.requiresWallet || walletConnected) && (!question.network || question.network === mode)
  )
}

export const EXPLORE_TOPIC_CATEGORIES: TopicCategory[] = [
  {
    id: 'getting-started',
    label: 'Getting Started',
    icon: '🚀',
    questions: [
      {
        id: 'gs-1',
        title: 'What is Arcis and what makes it unique on Arc L1?',
        prompt: 'What is Arcis and what makes it unique on Arc L1?',
      },
      {
        id: 'gs-2',
        title: 'How do I connect my wallet and get started with 0 ETH gas?',
        prompt: 'How do I connect my wallet and get started with 0 ETH gas?',
      },
      {
        id: 'gs-3',
        title: 'How do I bring USDC from Ethereum, Base, or Solana to Arc?',
        prompt: 'How do I bring USDC from Ethereum, Base, or Solana to Arc?',
      },
      {
        id: 'gs-4',
        title: 'What core DeFi modules can I explore on Arcis?',
        prompt: 'What core DeFi modules can I explore on Arcis?',
      },
      {
        id: 'gs-5',
        title: 'What can I do directly through Ask Arco copilot?',
        prompt: 'What can I do directly through Ask Arco copilot?',
      },
    ],
  },
  {
    id: 'swapping',
    label: 'Swapping',
    icon: '🔄',
    questions: [
      {
        id: 'sw-1',
        title: 'How do token swaps work on Arcis DEX router?',
        prompt: 'How do token swaps work on Arcis DEX router?',
      },
      {
        id: 'sw-2',
        title: 'Which tokens can I swap on Arc L1?',
        prompt: 'Which tokens are supported for swapping on Arc L1?',
      },
      {
        id: 'sw-3',
        title: 'What are the trading fees and gas costs for swaps?',
        prompt: 'What are the trading fees and gas costs for swaps on Arc?',
      },
      {
        id: 'sw-4',
        network: 'testnet',
        title: 'How does split-routing protect large trades from slippage?',
        prompt: 'How does split-routing protect large trades from slippage?',
      },
      {
        id: 'sw-5',
        title: 'How do I customize slippage tolerance and execute fast swaps via Ask Arco?',
        prompt: 'How do I customize slippage tolerance and execute fast swaps via Ask Arco?',
      },
    ],
  },
  {
    id: 'liquidity',
    label: 'Yield & Pools',
    icon: '🏦',
    questions: [
      {
        id: 'lq-1',
        network: 'testnet',
        title: 'How does the Real-Yield Vault (af-USDC) earn its yield?',
        prompt: 'How does the Real-Yield Vault (af-USDC) earn its yield?',
      },
      {
        id: 'lq-2',
        network: 'testnet',
        title: 'What is af-USDC and are there any lockup periods or withdrawal fees?',
        prompt: 'What is af-USDC and are there any lockup periods or withdrawal fees?',
      },
      {
        id: 'lq-3',
        network: 'testnet',
        title: 'How do I deposit USDC to start earning streaming compound yield?',
        prompt: 'How do I deposit USDC to start earning streaming compound yield?',
      },
      {
        id: 'lq-4',
        network: 'testnet',
        title: 'How do the Yield options compare (Single-Sided Vault vs LP Pools)?',
        prompt: 'How do the Yield options compare (Single-Sided Vault vs LP Pools)?',
      },
      {
        id: 'lq-m1',
        network: 'mainnet',
        title: 'How do Earn vaults work?',
        prompt: 'How do Earn vaults work?',
      },
      {
        id: 'lq-m2',
        network: 'mainnet',
        title: 'How does Borrow work, and what is the health factor?',
        prompt: 'How does Borrow work, and what is the health factor?',
      },
      {
        id: 'lq-5',
        title: 'Analyze my portfolio and propose the optimal DeFi yield strategy',
        prompt: 'Analyze my wallet portfolio and propose the optimal DeFi yield strategy.',
      },
    ],
  },
  {
    id: 'ai-services',
    label: 'AI Services',
    icon: '🤖',
    questions: [
      {
        id: 'arb-1',
        network: 'testnet',
        title: 'How does the x402 Nanopayments protocol work (HTTP 402)?',
        prompt: 'How does the x402 Nanopayments protocol work (HTTP 402)?',
      },
      {
        id: 'arb-2',
        network: 'testnet',
        title: 'Scan all 6 live Arc DEX pools for price spreads.',
        prompt: 'Scan live Arc DEX pools for highest arbitrage spread.',
      },
      {
        id: 'arb-3',
        network: 'testnet',
        title: 'What are the micro-pricing rates for x402 AI services?',
        prompt: 'What are the micro-pricing rates for x402 AI services?',
      },
      {
        id: 'arb-4',
        network: 'testnet',
        title: 'How can developers list & monetize their own AI models?',
        prompt: 'How can developers list and monetize their own AI models on Arcis?',
      },
      {
        id: 'arb-5',
        network: 'testnet',
        title: 'Which x402 AI service should I use for my use case?',
        prompt: 'Which x402 AI service should I use for my use case?',
      },
      {
        id: 'arb-6',
        network: 'testnet',
        title: 'Run a full portfolio, LP & vault health audit on my wallet.',
        prompt: 'Run a portfolio risk analysis on my wallet.',
        requiresWallet: true,
      },
      {
        id: 'arb-m1',
        network: 'mainnet',
        title: 'Are AI Services available on Mainnet?',
        prompt: 'Are AI Services available on Mainnet?',
      },
    ],
  },
  {
    id: 'send-payments',
    label: 'Send & Payments',
    icon: '📤',
    questions: [
      {
        id: 'sp-1',
        title: 'How do I send tokens on Arc L1 with sub-second finality?',
        prompt: 'How do I send tokens on Arc L1 with sub-second finality?',
      },
      {
        id: 'sp-2',
        title: 'What are transaction memos and why attach one when sending?',
        prompt: 'What are transaction memos and why attach one when sending?',
      },
      {
        id: 'sp-3',
        title: 'What fees does Arcis charge on sends (Standard / Fast / Turbo)?',
        prompt: 'What fees does Arcis charge on sends (Standard / Fast / Turbo)?',
      },
      {
        id: 'sp-4',
        title: 'Do I need ETH to send on Arc?',
        prompt: 'Do I need ETH to send on Arc?',
      },
      {
        id: 'sp-5',
        network: 'testnet',
        title: 'How do I send USDC cross-chain from Sepolia or Base via the Gateway?',
        prompt: 'How do I send USDC cross-chain from Sepolia or Base via the Gateway?',
      },
      {
        id: 'sp-m5',
        network: 'mainnet',
        title: 'How do I send USDC cross-chain via the Gateway?',
        prompt: 'How do I send USDC cross-chain via the Gateway?',
      },
    ],
  },
  {
    id: 'gateway',
    label: 'Circle Gateway',
    icon: '🌐',
    questions: [
      {
        id: 'gw-1',
        title: 'What is Circle Gateway and unified cross-chain balance?',
        prompt: 'What is Circle Gateway and unified cross-chain balance?',
      },
      {
        id: 'gw-2',
        network: 'testnet',
        title: 'How are cross-chain USDC inflows tracked on Arc L1?',
        prompt: 'How are cross-chain USDC inflows tracked on Arc L1?',
      },
      {
        id: 'gw-3',
        title: 'How does instant cross-chain transfer work with 0 bridge waiting?',
        prompt: 'How does instant cross-chain transfer work with 0 bridge waiting?',
      },
      {
        id: 'gw-4',
        network: 'testnet',
        title: 'How do I deposit funds into Gateway from Sepolia or Base?',
        prompt: 'How do I deposit funds into Gateway from Sepolia or Base?',
      },
      {
        id: 'gw-m4',
        network: 'mainnet',
        title: 'How do I deposit funds into Gateway from Ethereum or Base?',
        prompt: 'How do I deposit funds into Gateway from Ethereum or Base?',
      },
      {
        id: 'gw-5',
        title: 'On which chains can I use my unified Gateway balance?',
        prompt: 'On which chains can I use my unified Gateway balance?',
      },
      {
        id: 'gw-6',
        network: 'testnet',
        title: 'Generate a live report of USDC inflows to Arc L1 (last 1 hour).',
        prompt: 'Generate a live report of USDC inflows to Arc L1 (last 1 hour).',
        requiresWallet: true,
      },
    ],
  },
  {
    id: 'security-faq',
    label: 'Security & FAQ',
    icon: '🛡️',
    questions: [
      {
        id: 'faq-1',
        title: 'Is Arcis non-custodial and secure?',
        prompt: 'Is Arcis non-custodial and secure?',
      },
      {
        id: 'faq-2',
        title: 'What are the network details for Arc (RPC & Chain ID)?',
        prompt: 'What are the network details for Arc (RPC & Chain ID)?',
      },
      {
        id: 'faq-3',
        network: 'testnet',
        title: 'What is the session budget and how does it protect my wallet?',
        prompt: 'What is the session budget and how does it protect my wallet?',
      },
      {
        id: 'faq-4',
        title: 'What does the APS privacy lock hide?',
        prompt: 'What does the APS privacy lock hide?',
      },
      {
        id: 'faq-5',
        title: "How does Arcis's 90/10 revenue share support Arc & developers?",
        prompt: "How does Arcis's 90/10 revenue share support Arc & developers?",
      },
    ],
  },
]

export const QUICK_PROMPTS = [
  {
    id: 'portfolio-strategy',
    icon: '📊',
    label: 'Analyze Portfolio & DeFi Strategy',
    prompt: 'Analyze my wallet portfolio and propose the optimal DeFi yield strategy.',
    category: 'Strategy',
  },
  {
    id: 'find-arbitrage',
    icon: '⚡',
    label: 'Find Highest DEX Arbitrage',
    prompt: 'Scan Arc DEX pools for the highest arbitrage spread and net profitability.',
    category: 'Arbitrage',
  },
  {
    id: 'slippage-route',
    icon: '🌊',
    label: '50,000 USDC Slippage Optimization',
    prompt: 'Analyze liquidity depth for 50,000 USDC and calculate optimal split routing.',
    category: 'Routing',
  },
  {
    id: 'bridge-cost-optimizer',
    icon: '🌉',
    label: 'Compare Bridge vs Gateway Fees',
    prompt: 'Is Circle Gateway or CCTP cheaper to move 100 USDC from Arc to Base Sepolia?',
    category: 'Gateway',
  },
  {
    id: 'gateway-whales',
    icon: '🌐',
    label: 'Cross-Chain USDC Flow Report',
    prompt: 'Analyze institutional Circle Gateway USDC inflows into Arc L1 over the last hour.',
    category: 'Gateway',
  },
]

export const createArcisWelcomeMessage = (mode: NetworkMode = 'testnet'): CopilotMessage => ({
  id: 'welcome-' + Date.now(),
  role: 'assistant',
  content:
    mode === 'mainnet'
      ? "Hey! I'm Arco 👋 Here I can help you with <strong>Bridge, Send &amp; Swap</strong>, plus live <strong>Earn / Borrow</strong> previews — you review and sign every transaction in your wallet."
      : "Hey! I'm Arco 👋 Ask me anything about Arcis: swaps, sending, bridging, yield, Circle Gateway, and more.",
  timestamp: Date.now(),
})

export const createArcoWelcomeMessage = createArcisWelcomeMessage

/**
 * True for queries that must be answered by the paid Circle Gateway flow report,
 * which reads the real AttestationUsed / GatewayBurned logs on Arc L1.
 * Kept next to the router so the action-intent shortcuts can never shadow it.
 */
export function isGatewayFlowReportQuery(query: string): boolean {
  if (!query) return false
  const p = query.toLowerCase()
  return (
    p.includes('inflows to arc l1') ||
    p.includes('inflows into arc l1') ||
    p.includes('inflows and outflows on arc') ||
    p.includes('usdc inflows and outflows') ||
    p.includes('most usdc liquidity to arc') ||
    p.includes('cross-chain usdc flow') ||
    p.includes('cross-chain gateway flow') ||
    p.includes('gateway flow') ||
    p.includes('usdc flow report') ||
    isTurkishFlowReportQuery(foldTurkish(query))
  )
}

/** "son 24 saatin gateway akış raporu", "Arc'a gelen USDC'yi göster". "giriş" and "gelen" alone are too common. */
function isTurkishFlowReportQuery(text: string): boolean {
  if (!/\b(?:gateway|usdc|zincirler\s*arasi|aglar\s*arasi)\b/.test(text)) return false
  if (/\bakis(?!kan)[a-z]*/.test(text)) return true
  return /\b(?:giris|cikis|gelen|giren|cikan)[a-z]*/.test(text) &&
    /\b(?:rapor|goster|listele|analiz|hesapla|son\s+\d|gunluk|haftalik)/.test(text)
}

/** A request to look for price gaps between the pools, which the paid spread scanner answers. */
export function isArbitrageScanQuery(query: string): boolean {
  const text = foldTurkish(query || '')
  if (/strateg|stratej|\boner/.test(text)) return false
  const scans = /\b(?:tara|bul|goster|listele|ara\b|kontrol|rapor|scan|find|show|check|report)/.test(text)
  return scans && /arbitra[gj]|\bhavuz[a-z]*\b.*\bfiyat\s+fark|\bfiyat\s+fark[a-z]*\b.*\bhavuz/.test(text)
}

/** Extracts the requested Gateway flow observation window from natural language, defaulting to 1h. */
export function resolveGatewayFlowTimeWindow(query: string): '1h' | '24h' | '7d' {
  // Folded first: a Turkish ending ("24 saatin", "7 günlük") must not turn the period into the default hour.
  const p = foldTurkish(query || '')
  if (/\b(?:7\s*d|7\s*days?|(?:7|yedi)\s*gun[a-z]*|weekly|haftalik|past\s+week|last\s+week|(?:(?:son|gecen|bu)\s+(?:(?:1|bir)\s+)?|(?:1|bir)\s*)hafta[a-z]*)\b/.test(p)) {
    return '7d'
  }
  if (/\b(?:24\s*h|24\s*hours?|24\s*saat[a-z]*|daily|gunluk|past\s+day|last\s+day|1\s*day|(?:1|bir)\s*gun[a-z]*|son\s+gun[a-z]*|bugun[a-z]*)\b/.test(p)) {
    return '24h'
  }
  return '1h'
}

/**
 * Detects a portfolio analysis request that the paid analysis agent answers:
 * `arc-portfolio-risk-exposure`.
 * Strategy/rebalance asks stay on the free conversational path: those discuss an action,
 * while this intent is a paid measurement of what the wallet actually holds.
 */
export function isPortfolioAnalysisQuery(query: string): boolean {
  if (!query) return false
  const p = query.toLowerCase()
  if (p.includes('strategy') || p.includes('strateji') || p.includes('rebalance') || p.includes('dengele')) return false
  if (p.includes('propose') || p.includes('öner')) return false
  const mentionsPortfolio =
    p.includes('portfolio') ||
    p.includes('portföy') ||
    p.includes('my wallet holdings') ||
    p.includes('wallet exposure')
  if (!mentionsPortfolio) return false
  return [
    'risk',
    'exposure',
    'concentration',
    'stablecoin',
    'analysis',
    'analyse',
    'analyze',
    'breakdown',
    'analiz',
    'konsantrasyon',
    'dağılım',
    'maruziyet',
  ].some((keyword) => p.includes(keyword))
}

const topicText = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').replace(/[?!.\s]+$/, '').trim()

/**
 * True for a suggested question, whole or with words added. A shortened one counts only from its
 * first word and with at least four words, so "arc", "usdc" or "fees" alone is never a topic.
 */
export function isTopicPrompt(query: string): boolean {
  if (!query) return false
  const p = topicText(query)
  if (!p) return false
  const isOpening = p.split(' ').length >= 4
  return EXPLORE_TOPIC_CATEGORIES.some((cat) =>
    cat.questions.some((q) => {
      const qPrompt = topicText(q.prompt)
      return p === topicText(q.title) || p.includes(qPrompt) || (isOpening && qPrompt.startsWith(`${p} `))
    })
  )
}

/** Matches only from the start of a word: "earn" is not in "learn". `whole` also needs the word to end there. */
const startsWord = (stems: string) => new RegExp(`(?<![\\p{L}\\d])(?:${stems})`, 'iu')
const wholeWord = (words: string) => new RegExp(`(?<![\\p{L}\\d])(?:${words})(?![\\p{L}\\d])`, 'iu')
const SWAP_STEMS = startsWord('swap|takas|trade|convert|dönüştür|çevir')
/** Whole words, because "al" is also inside "all", "total" and "wallet". */
const SWAP_WORDS = wholeWord('(?:al|sat)(?:mak|ay[ıi]m|al[ıi]m|abil\\p{L}*)?|buy|sell')
const DEPOSIT_STEMS = startsWord('deposit|yatır|stake|unstake|havuz|vault|earn|borrow|loan|repay|kredi|borç|yield|kilitle|compound|kazanç|faiz')
const BRIDGE_STEMS = startsWord('bridge|köprü|aktar|gateway|sepolia|arbitrum|solana|amoy|polygon')
const BRIDGE_WORDS = wholeWord('base')
const SEND_STEMS = startsWord('send|gönder|yolla|transfer|öde')
const SEND_WORDS = wholeWord('pay')

export function isPureEducationalQuery(query: string): boolean {
  if (!query) return false
  const p = query.toLowerCase().trim()
  if (isTopicPrompt(p)) return true

  const faqKeywords = [
    'what is arcis',
    'unique on arc l1',
    'connect my wallet and get started',
    'get testnet usdc',
    'start without paying eth gas',
    'bring usdc from ethereum',
    'bring usdc from',
    'bring usdc to arc',
    'core defi modules',
    'core features i can use',
    'core features',
    'what can i do directly through ask arco',
    'what can i do directly through arco',
    'ask arco copilot',
    'why does arc l1 use usdc',
    'native gas token',
    '500ms finality',
    'protect my trades',
    'how do token swaps work',
    'trading fees and gas costs',
    'split-routing',
    'which tokens are supported',
    'which tokens can i swap',
    'customize slippage tolerance',
    'execute fast swaps',
    'gasless eip-3009 swaps',
    'sustainable 8.42% apy',
    'real-yield vault',
    'protocol yield come from',
    'how do i deposit usdc',
    'what is af-usdc',
    'yield options compare',
    'yield & pools vaults compare',
    'x402 nanopayments protocol work',
    'what is circle gateway',
    'instant cross-chain transfer work',
    'deposit funds into gateway',
    'what are transaction memos',
    'what fees does arcis charge',
    'how does gasless sending work',
    'do i need eth to send on arc',
    'how do i send tokens on arc l1',
    'send tokens on arc l1',
    'send usdc or eurc on arc l1',
    'how do i send usdc cross-chain',
    'send usdc cross-chain from sepolia or base',
    'cross-chain usdc inflows tracked',
    'inflows tracked on arc l1',
    'prevent sandwich',
    'circle gateway unified balance safe',
    'smart contract wallet on arcis',
    'rpc goes down',
    'who audits arcis',
    'privacy encryption',
    'liquidity providers earn',
    'how to calculate impermanent loss',
    'bridge back to ethereum',
    'protect against reentrancy',
    'maximum slippage allowed',
    'protocol revenue sharing work',
    'network details for arc',
  ]

  return faqKeywords.some((kw) => p.includes(kw))
}

/**
 * Detects if a user query is an action, transaction command, portfolio strategy request,
 * multi-turn correction, or parameterized input that must be handled by LLM / Local NLP
 * rather than being intercepted by static educational FAQ substring matches.
 */
export function isActionOrStrategyIntent(query: string): boolean {
  if (!query) return false

  // Analytics report queries are answered by the Gateway flow service, not an action intent.
  if (isGatewayFlowReportQuery(query)) return false
  // Paid analysis/reporting intents are measurements, not transaction actions.
  if (isPortfolioAnalysisQuery(query)) return false
  if (isArbitrageScanQuery(query)) return false

  const p = query.toLowerCase().trim()
  const isStrategyOrPortfolio =
    p.includes('portföy') ||
    p.includes('portfolio') ||
    p.includes('strateji') ||
    p.includes('strategy') ||
    p.includes('tavsiye') ||
    p.includes('ne yapmalı') ||
    p.includes('durumum') ||
    p.includes('bakiye') ||
    p.includes('varlıklarım') ||
    p.includes('analiz et') ||
    p.includes('analyze') ||
    p.includes('yield strategy') ||
    p.includes('optimal') ||
    p.includes('sağlık skoru') ||
    p.includes('health score')

  if (!isStrategyOrPortfolio && (isTopicPrompt(query) || isPureEducationalQuery(query))) return false

  // 1. Slash commands always route to intent/action handling
  if (p.startsWith('/')) return true

  // 2. Multi-turn corrections or parameters adjustments
  if (
    p.includes('aslında') ||
    p.includes('yerine') ||
    p.includes('pardon') ||
    p.includes('instead') ||
    p.includes('actually') ||
    p.includes('make it') ||
    p.includes('change to') ||
    p.includes('değiştir') ||
    p.includes('artır') ||
    p.includes('azalt')
  ) {
    return true
  }

  // 3. Custom slippage settings or commands
  if (
    p.includes('slippage') ||
    p.includes('kayma') ||
    p.includes('tolerans') ||
    p.includes('slip')
  ) {
    return true
  }

  // 4. Portfolio, balance and yield strategy inquiries
  if (
    p.includes('portföy') ||
    p.includes('portfolio') ||
    p.includes('strateji') ||
    p.includes('strategy') ||
    p.includes('tavsiye') ||
    p.includes('ne yapmalı') ||
    p.includes('durumum') ||
    p.includes('bakiye') ||
    p.includes('varlıklarım') ||
    p.includes('analiz et') ||
    p.includes('analyze') ||
    p.includes('yield strategy') ||
    p.includes('optimal') ||
    p.includes('sağlık skoru') ||
    p.includes('health score')
  ) {
    return true
  }

  // 5. Explicit amount or currency patterns (e.g. "100 usdc", "$50", "0.5 eth", "25 eurc", "1000", "250")
  const hasAmountWithToken =
    /\b\d+(\.\d+)?\s*(usdc|eurc|eth|weth|btc|wbtc|af-usdc|\$)/i.test(p) ||
    /(?:\$|€)\s*\d+/i.test(p) ||
    /(?:^|\s)\d+(\.\d+)?\s*(?:adet|tane|usdc|eurc|eth|weth|btc|wbtc)/i.test(p) ||
    /^\s*\$?\d+(\.\d+)?\s*$/.test(p)
  if (hasAmountWithToken) {
    return true
  }

  // 6. Swap, trade, convert intents
  const hasSwapVerb = SWAP_STEMS.test(p) || SWAP_WORDS.test(p)

  const isPureSwapFaq =
    p.includes('how do token swaps work') ||
    p.includes('how do swaps work') ||
    p.includes('how does split-routing') ||
    p.includes('trading fees and gas costs') ||
    p.includes('which tokens can i swap') ||
    p.includes('which tokens are supported') ||
    p.includes('customize slippage tolerance') ||
    p.includes('execute fast swaps') ||
    p.includes('how do i customize slippage') ||
    p.includes('gasless eip-3009 swaps work')

  if (hasSwapVerb && !isPureSwapFaq) {
    return true
  }

  // 7. Deposit, vault, stake, yield intents
  const hasDepositVerb = DEPOSIT_STEMS.test(p)

  const isPureDepositFaq =
    p.includes('how does the real-yield vault') ||
    p.includes('where does the protocol yield come from') ||
    p.includes('how do i deposit usdc to start earning') ||
    p.includes('what is af-usdc and are there any lockup') ||
    p.includes('what is af-usdc and how do i redeem') ||
    p.includes('what is af-usdc') ||
    p.includes('how do the yield options compare') ||
    p.includes('how do the yield & pools vaults compare')

  if (hasDepositVerb && !isPureDepositFaq) {
    return true
  }

  // 8. Bridge, gateway, cross-chain transfer intents
  const hasBridgeVerb =
    BRIDGE_STEMS.test(p) ||
    BRIDGE_WORDS.test(p) ||
    p.includes('->') ||
    p.includes('➔') ||
    p.includes('=>')

  const isPureBridgeFaq =
    p.includes('what is circle gateway and unified') ||
    p.includes('how does instant cross-chain transfer work') ||
    p.includes('deposit funds into gateway from sepolia') ||
    p.includes('how do i bring usdc from') ||
    p.includes('bring usdc from ethereum') ||
    p.includes('bring usdc from') ||
    p.includes('supported chains') ||
    p.includes('on which chains can i use') ||
    p.includes('cross-chain usdc inflows tracked') ||
    p.includes('inflows tracked on arc l1')

  if (hasBridgeVerb && !isPureBridgeFaq) {
    return true
  }

  // 9. Send / Transfer / Payment intent
  const hasSendVerb =
    SEND_STEMS.test(p) ||
    SEND_WORDS.test(p) ||
    /0x[a-fA-F0-9]{40}/.test(p)

  const isPureSendFaq =
    p.includes('what are transaction memos') ||
    p.includes('what fees does arcis charge') ||
    p.includes('how does gasless sending work') ||
    p.includes('do i need eth to send on arc') ||
    p.includes('how do i send tokens on arc l1') ||
    p.includes('send tokens on arc l1') ||
    p.includes('send usdc or eurc on arc l1') ||
    p.includes('how do i send usdc cross-chain') ||
    p.includes('send usdc cross-chain from sepolia or base')

  if (hasSendVerb && !isPureSendFaq) {
    return true
  }

  return false
}

// Fixed Ask Arco answers that depend on the network mode, and the facts the Testnet answers share.
// Rates: Ask Arco never states a vault or pool rate. No live source measures one, so the answer
// says the yield varies and sends the user to the Pools tab. Prices and fees come from the catalog.
import { ARC_SERVICES_REGISTRY } from './servicesRegistry.js'
import { OFFICIAL_PROTOCOL_FEE_BPS } from './x402/pricing.js'
import { getGatewayChainNamesForMode, getGatewaySupportedChainsForMode } from './gatewayConfig.js'
import { getBridgeSelectableChainsForMode } from './bridgeConfig.js'
import { getActiveArcChain, type NetworkMode } from './networks/networkRegistry.js'
import { getSendProtocolFee } from './fees.js'
import type { PaidReportRequest } from '../types/marketplace.js'

/** The catalog service behind each report Ask Arco can sell. */
export const PAID_REPORT_SERVICE: Record<PaidReportRequest['kind'], string> = {
  portfolio: 'arc-portfolio-risk-exposure',
  arbitrage: 'arc-cross-dex-arbitrage-sentinel',
  'gateway-flow': 'arc-cross-chain-gateway-flow-indexer',
}

/** "0.50%": the protocol fee inside every official x402 call price. */
export const X402_PROTOCOL_FEE_LABEL = `${(OFFICIAL_PROTOCOL_FEE_BPS / 100).toFixed(2)}%`

/** "$0.003", read from the service catalog so an answer cannot drift from the charged price. */
export function servicePriceLabel(serviceId: string): string {
  const price = ARC_SERVICES_REGISTRY.find((service) => service.id === serviceId)?.pricing.priceUsdc
  return typeof price === 'number' ? `$${price}` : 'price shown in the AI Services tab'
}

export function sendPlatformFeeLabel(): string {
  const fees = (['standard', 'fast', 'turbo'] as const).map(getSendProtocolFee)
  return fees.every((fee) => fee === 0)
    ? 'Arcis charges no platform fee on Standard, Fast or Turbo.'
    : `Platform fee: Standard ${fees[0]} USDC, Fast ${fees[1]} USDC, Turbo ${fees[2]} USDC.`
}

export function gatewayChainList(mode: NetworkMode): { count: number; names: string } {
  const names = getGatewayChainNamesForMode(mode)
  const chains = getGatewaySupportedChainsForMode(mode)
  return { count: chains.length, names: chains.map((key) => names[key] || key).join(', ') }
}

/** The public endpoint only: a configured provider URL can carry an access key and must not be shown. */
export function publicArcRpcUrl(mode: NetworkMode): string {
  const host = mode === 'mainnet' ? 'rpc.mainnet.arc.io' : 'rpc.testnet.arc.io'
  return getActiveArcChain(mode).rpcUrls.default.http.find((url) => url === `https://${host}`) || `https://${host}`
}

export function arcNetworkDetails(mode: NetworkMode): string {
  const chain = getActiveArcChain(mode)
  const name = mode === 'mainnet' ? 'Arc Mainnet' : chain.name
  return `${name} Network Configuration:

<strong>Network Details:</strong>

• <strong>Network Name:</strong> ${name}
• <strong>Chain ID:</strong> ${chain.id}
• <strong>RPC URL:</strong> ${publicArcRpcUrl(mode)}
• <strong>Native Gas Token:</strong> ${chain.nativeCurrency.name} (${chain.nativeCurrency.decimals} decimals)
• <strong>Block Explorer:</strong> ${chain.blockExplorers?.default.url}`
}

/** Circle counts a Gateway deposit only after the source network confirms it (Circle docs, checked 2026-12-25). */
export const GATEWAY_DEPOSIT_TIMING =
  'Circle counts a deposit after the source network confirms it: seconds on Arc, Avalanche, Polygon or Solana, but about 13-19 minutes on Ethereum, Base, Arbitrum, OP, Unichain and World Chain.'

export const TESTNET_SESSION_ANSWER = `Session Settings (Arc Testnet only):

• <strong>What it is:</strong> A session creates a separate session wallet in this browser and moves the USDC you choose into it.

• <strong>What it signs:</strong> After you press Confirm on a card, the session wallet signs and sends the transaction itself, without a wallet pop-up, when it holds enough funds. Otherwise your own wallet asks you to sign.

• <strong>Its limits:</strong> The total budget, the amount per transaction, the duration and the allowed actions are checked by this app before signing. They are not enforced by a contract, so what you can lose is bounded by what you put in the session wallet.

• <strong>Paid AI calls:</strong> A report still needs you to press Buy. The session wallet pays when its Circle Gateway balance covers the price; otherwise your external wallet or Circle Wallet pays. A passkey wallet can pay only through a funded session.

• <strong>Ending it:</strong> Open <code>/session</code> to revoke the session or move the remaining USDC back to your wallet.`

/** The repo holds no audit report. Change this only together with a link to a published one. */
const NO_AUDIT_NOTE = 'I have no published audit report for the Arcis contracts, so I do not call them audited.'

export const TESTNET_SECURITY_ANSWER = `Security and custody on Arcis (Arc Testnet):

• <strong>Your keys:</strong> Arcis does not hold the keys of your wallet. A transaction needs your wallet's signature, or the signature of a session wallet that you created and funded.

• <strong>Contracts:</strong> The vault follows the ERC-4626 token standard. The owner can pause deposits and swaps, but a pause does not block withdrawing from the vault or removing pool liquidity.

• <strong>Audit:</strong> ${NO_AUDIT_NOTE} Following a standard is not the same as being audited.

• <strong>Sessions:</strong> A session wallet's key is stored in this browser, and its limits are checked by the app, not by a contract. Put in only what you can afford to lose, and use <code>/session</code> to revoke it.

• <strong>Paid AI calls:</strong> You approve each one, and Circle Gateway settles the USDC payment you sign (an EIP-3009 authorization).`

/** The lock only masks details on screen; nothing in the app encrypts a transaction. */
export const APS_PRIVACY_ANSWER = `The privacy lock (APS) hides details on your screen. It does not encrypt your transaction.

• <strong>What it hides:</strong> Lock a send, swap or bridge, and its amount and details are masked in this app's History, receipts and history exports.

• <strong>What it does not hide:</strong> The transaction itself is an ordinary public one. Anyone can see the addresses, the amount, the token and any memo on the block explorer.

• <strong>When to use it:</strong> When someone else can see your screen.

Do not write private details in a memo, even with the lock on.`

const mainnetGateway = gatewayChainList('mainnet')
const mainnetBridgeCount = getBridgeSelectableChainsForMode('mainnet').length

const MAINNET_VAULT_ANSWER = `The Arcis vault (af-USDC) and the Arcis liquidity pools exist on Arc Testnet only.

<strong>On Mainnet, use the Earn &amp; Borrow tab:</strong>

• <strong>Where the yield comes from:</strong> Morpho, Veda and Aave V4 markets, run by those protocols and not by Arcis.

• <strong>Rates:</strong> They change. The Earn &amp; Borrow tab and the preview card show the current figure for each vault.

• <strong>Withdrawing:</strong> The terms depend on the vault and on the liquidity available in it.

• <strong>How to start:</strong> Type <code>/earn</code> for a preview, then open the vault in the Earn &amp; Borrow tab and sign in your browser wallet.

Real funds are used, and yield is not guaranteed.`

const MAINNET_PAID_SERVICES_ANSWER = `Paid AI Services (x402) run on Arc Testnet only, so nothing can be bought or charged in Mainnet mode.

• <strong>Free on Mainnet:</strong> Ask <em>"Analyze my portfolio"</em> for a summary of the balances and positions of your connected wallet.

• <strong>To use a paid service:</strong> Switch to Testnet in the header. Each report shows its price before you press Buy.`

export const MAINNET_TOPIC_ANSWERS = {
  whatIsArcis: `Arcis is a non-custodial DeFi app built on Arc. You are in <strong>Mainnet</strong> mode, where transactions use real funds.

<strong>What you can use here:</strong>

• <strong>USDC gas:</strong> Network fees on Arc are paid in USDC, so you do not need ETH on Arc.

• <strong>Swap:</strong> Compares quotes from several routes and shows the result before you sign.

• <strong>Bridge &amp; Gateway:</strong> Direct bridging across ${mainnetBridgeCount} EVM networks, and one USDC balance across ${mainnetGateway.count} networks through Circle Gateway.

• <strong>Earn &amp; Borrow:</strong> Morpho, Veda and Aave V4 markets, in their own tab.

The Arcis pools, the af-USDC vault and paid AI Services are Testnet only.`,

  gettingStarted: `Getting started on Arc Mainnet uses real funds. You do not need ETH on Arc: network gas is paid in USDC.

1. <strong>Connect a wallet:</strong>
Click <strong>Connect Wallet</strong>. A browser wallet works everywhere; a Circle Wallet works where it is offered. Passkey wallets are Testnet only.

2. <strong>Switch to Arc Mainnet:</strong>
Your wallet asks you to switch when an action needs it (Chain ID: <code>${getActiveArcChain('mainnet').id}</code>).

3. <strong>Bring USDC:</strong>
There is no faucet on Mainnet. Send USDC to your address on Arc, or bridge it from another network with <code>/bridge</code>.

4. <strong>Start small:</strong>
Try <code>/swap 5 USDC to EURC</code> and check the amount, the fee and the network before you sign.`,

  bringUsdc: `There are two ways to bring USDC to Arc Mainnet:

<strong>1. Bridge tab (Circle CCTP):</strong>
• Moves USDC between Arc and ${mainnetBridgeCount - 1} other EVM networks, such as Ethereum, Base and Arbitrum. Solana is not in the Bridge tab.
• EURC, wETH and cirBTC work on some routes; the tab lists only what the pair supports.
• Type <code>/bridge</code> to prepare a USDC transfer here, or write e.g. <em>"Bridge 50 EURC from Arc to Base"</em>.

<strong>2. Circle Gateway (one USDC balance):</strong>
• Works across ${mainnetGateway.count} networks, including Solana.
• ${GATEWAY_DEPOSIT_TIMING}

You pay gas on the source network in its own coin.`,

  modules: `What you can use on Arcis in Mainnet mode:

1. <strong>Swap:</strong> Compares routes and is signed in your own wallet.

2. <strong>Earn &amp; Borrow:</strong> Morpho, Veda and Aave V4 markets.

3. <strong>Bridge &amp; Gateway:</strong> USDC across ${mainnetBridgeCount} EVM networks, plus one USDC balance across ${mainnetGateway.count} networks.

4. <strong>Send:</strong> Transfers on Arc and other supported networks, with an optional memo on Arc.

The Arcis pools, the af-USDC vault and paid AI Services are Testnet only.`,

  askArco: `I'm <strong>Arco</strong>. On Mainnet I can prepare transactions and show live previews; you sign every transaction yourself.

• <strong>Transactions:</strong>
Type <em>"Swap 50 USDC to EURC"</em>, <em>"Send 10 USDC to 0x..."</em> or <em>"Bridge 50 USDC to Base"</em>. A card shows the details before you confirm. Up to three steps fit in one message, e.g. <em>"Swap 50 USDC to EURC and send it to 0x..."</em>: each step has its own card and its own confirmation.

• <strong>Earn and Borrow:</strong>
<code>/earn</code> and <code>/borrow</code> show a preview. You finish the action in the Earn &amp; Borrow tab.

• <strong>Portfolio:</strong>
Ask <em>"Analyze my portfolio"</em> for a free summary of your balances and positions.

• <strong>Slash commands:</strong>
<code>/strategy</code>, <code>/send</code>, <code>/swap</code>, <code>/bridge</code>, <code>/earn</code>, <code>/borrow</code>, <code>/clear</code> and <code>/help</code>.

Sessions, the af-USDC vault, pool liquidity and paid reports are Testnet only.`,

  swapHow: `Swaps on Mainnet use real funds and are signed in your own wallet.

1. <strong>Ask or open the Swap tab:</strong> For example <em>"Swap 50 USDC to EURC on Arc"</em>.

2. <strong>Check the quote:</strong> The app reads live quotes from outside routes. Mainnet swaps do not use the Arcis Testnet pools.

3. <strong>Sign:</strong> A swap from Ask Arco needs a browser wallet. A token approval may come first.

4. <strong>Wait for the result:</strong> The swap counts as done only after the network confirms it.

Gas is paid in the coin of the network you swap on: USDC on Arc, ETH on Base or Ethereum.`,

  swapFees: `What a Mainnet swap costs:

• <strong>Route costs:</strong> The pool or aggregator fee is part of the quote and depends on the route.

• <strong>Network gas:</strong> Paid in USDC on Arc and in the network's own coin elsewhere. Your wallet shows it before you sign.

• <strong>Price impact and slippage:</strong> Larger trades move the price more. The minimum you receive follows your slippage setting.

I do not quote a fixed rate because these change with every quote.`,

  splitRouting: `On Mainnet the outside route decides how a trade is filled, and some routes split it across several pools.

Splitting can lower the price impact of a large trade, but it does not remove it. Compare the amount received and the minimum received in the Swap tab, and try a smaller amount if the impact is high.`,

  swapTokens: `On Arc Mainnet you can swap <strong>USDC</strong>, <strong>EURC</strong>, <strong>WETH</strong> and <strong>cirBTC</strong>. There is no WBTC on Arc.

Other supported networks, such as Base and Ethereum, have their own token lists in the Swap tab. af-USDC is a Testnet token and is not on Mainnet.

A pair works only when a route returns a live quote.`,

  slippage: `<strong>Set Slippage Tolerance:</strong>
Click the <strong>Settings (gear icon)</strong> at the top of this drawer and choose 0.1%, 0.5% or 1.0%.

<strong>Then ask for the swap:</strong>
• <em>"Swap 25 USDC to EURC on Arc"</em>
• <code>/swap 50 USDC to EURC</code>

The card shows the quote and the minimum you receive. Your wallet asks you to sign, and the time to confirm depends on the network.`,

  vault: MAINNET_VAULT_ANSWER,
  paidServices: MAINNET_PAID_SERVICES_ANSWER,

  borrow: `Borrow is in the Earn &amp; Borrow tab and uses real funds.

• <strong>How it works:</strong> You deposit collateral in a Morpho or Aave V4 market and borrow another token against it.

• <strong>Health factor:</strong> It compares your collateral with your debt. If it falls to 1, your collateral can be liquidated.

• <strong>What changes it:</strong> The collateral price, the borrow rate and any new borrowing.

• <strong>How to start:</strong> Type <code>/borrow</code> for a preview, then review the market in the Earn &amp; Borrow tab before you sign.`,

  sendTokens: `Sending on Arc Mainnet moves real funds and cannot be undone.

• <strong>Tokens:</strong> USDC, EURC, WETH and cirBTC on Arc.

• <strong>Gas:</strong> Paid in USDC on Arc. On another network it is paid in that network's own coin.

• <strong>Speed:</strong> Arc confirms in under a second. Other networks take as long as they take.

• <strong>Memo:</strong> You can attach a public note to a transfer on Arc. A Circle Wallet transfer cannot carry one.

• <strong>Names and lists:</strong> Write <em>"Save 0x... as Ahmet"</em> once, then <em>"Send 10 USDC to Ahmet"</em>. Each wallet has its own names; <em>"Show my saved addresses"</em> lists them. For several people, write <em>"Send 5 USDC each to Ahmet and Zeynep"</em>: you open and sign each transfer in the Send tab.

Type <em>"Send 10 USDC to 0x..."</em> and check the full address on the card before you confirm.`,

  memos: `A memo is a public note, such as an invoice number, stored on-chain with a transfer through the Arc Memo contract.

• It works on Arc Mainnet and Arc Testnet, not on other networks.
• A Circle Wallet transfer cannot carry a memo.
• Anyone can read it on the explorer, so do not write private details.

Add it in the Send tab, or ask for a transfer here and include the note.`,

  sendFees: `Send fees on Mainnet:

• <strong>Platform fee:</strong> ${sendPlatformFeeLabel()}

• <strong>Network gas:</strong> Paid in USDC on Arc and in the network's own coin elsewhere. The speed setting changes the priority part of the gas.

The live gas fee appears in your wallet before you sign.`,

  crossChainSend: `To send USDC to another network on Mainnet, you spend your Circle Gateway balance:

1. Deposit USDC in the <strong>Unified Balance</strong> tab. ${GATEWAY_DEPOSIT_TIMING}
2. Open the <strong>Send</strong> tab, choose Gateway and the destination network.
3. Enter the recipient and the amount, then sign.

Gateway covers ${mainnetGateway.count} networks: ${mainnetGateway.names}.`,

  gatewayDeposit: `Depositing into Circle Gateway on Mainnet:

1. Open the <strong>Unified Balance</strong> tab and choose Deposit.
2. Select the network that holds your USDC, such as Ethereum or Base.
3. Enter the amount, then approve and sign the deposit. You pay gas on that network.
4. Wait until the balance is counted. ${GATEWAY_DEPOSIT_TIMING}`,

  gatewayChains: `Your Mainnet Gateway balance works on ${mainnetGateway.count} networks:

${mainnetGateway.names}.

A deposit on one of them can be spent on the others from the Send or Bridge tab. The balance holds USDC only.`,

  inflows: `The Cross-Chain Gateway Flow Monitor, which reads USDC moving in and out through Circle Gateway, runs on Arc Testnet only.

On Mainnet you can look up a transfer on the explorer: ${getActiveArcChain('mainnet').blockExplorers?.default.url}`,

  security: `Security and custody on Arcis (Mainnet, real funds):

• <strong>Your keys:</strong> Arcis does not hold the keys of your wallet. Every transaction asks for your own wallet's signature.

• <strong>Contracts you use:</strong> Swaps, Earn and Borrow go to contracts run by other protocols, such as Morpho, Veda and Aave V4. Each has its own risks; check that protocol's own security pages.

• <strong>Audit:</strong> ${NO_AUDIT_NOTE} The Arcis vault and pools are Testnet only.

• <strong>Before you sign:</strong> Check the network, the token, the amount and the address in your wallet. A confirmed transaction cannot be undone.`,

  session: `Sessions are Testnet only. On Mainnet no session wallet signs or pays for you: every transaction asks for your own wallet's signature.`,
} as const

const arcTestnet = getActiveArcChain('testnet')

/** Every fixed answer, by topic. On Mainnet a topic in `MAINNET_ANSWER_FOR_TOPIC` uses that answer instead. */
export const TESTNET_TOPIC_ANSWERS = {
  whatIsArcis: `Arcis Protocol is a next-generation decentralized capital and DeFi operating system built natively on Arc L1.

It combines ultra-low latency execution, unified cross-chain liquidity, and an autonomous AI agent marketplace into a single frictionless ecosystem.

<strong>Key Highlights:</strong>

• <strong>Native USDC Gas Token:</strong>
All transaction fees on Arc L1 are paid directly in USDC (~$0.005 per tx). There is no need to hold or manage volatile gas tokens like ETH.

• <strong>Sub-Second Finality (&lt;500ms):</strong>
Transactions settle and finalize in under 500 milliseconds on Arc L1, reducing execution latency and exposure window.

• <strong>Circle Gateway Liquidity:</strong>
Access your unified USDC balance across 13+ blockchains with instant spendability and streamlined cross-chain movement.

• <strong>Real-Yield Vault (af-USDC):</strong>
Deposit USDC into an ERC-4626 vault. The yield is USDC that the protocol pays into the vault, so the rate varies and is not guaranteed.

• <strong>x402 AI Services:</strong>
Pay-per-call analysis services priced in USDC (Testnet only). You see the price and approve each call.`,

  gettingStarted: `Getting started on Arcis is non-custodial. You do not need any ETH on Arc: network gas is paid in USDC.

<strong>Quick Start in 4 Steps:</strong>

1. <strong>Connect Your Web3 Wallet:</strong>
Click <strong>Connect Wallet</strong> in the top navigation. Supported wallets include browser injected EOAs (MetaMask, Rabby, Coinbase Wallet, Rainbow) as well as <strong>Circle User-Controlled Wallets (UCW)</strong> using email OTP or social passkey.

2. <strong>Switch to Arc Testnet:</strong>
Your wallet will automatically prompt you to connect to <strong>${arcTestnet.name}</strong> (Chain ID: <code>${arcTestnet.id}</code>, RPC: <code>${publicArcRpcUrl('testnet')}</code>).

3. <strong>Get Testnet USDC:</strong>
Click <strong>Faucet</strong> in the top header to claim free testnet USDC. Because Arc L1 uses USDC as its native gas currency, your testnet USDC serves as both your trading capital and your transaction gas fee token (~$0.005 per swap).

4. <strong>Execute Your First Action:</strong>
You're all set! Try a quick swap with <code>/swap 10 USDC to EURC</code>, deposit into the <code>/vault</code>, or ask me for an optimal portfolio strategy.`,

  bringUsdc: `Arcis provides two high-performance rails to bring USDC and other assets to Arc L1:

<strong>1. Circle Gateway (Unified Balance):</strong>
• <strong>One Balance:</strong> Hold a unified USDC balance across ${gatewayChainList('testnet').count} test networks, including Solana Devnet.
• <strong>Deposit first:</strong> ${GATEWAY_DEPOSIT_TIMING} After that you can spend it on Arc within seconds.
• Open the <strong>Unified Balance</strong> tab to deposit and manage it.

<strong>2. Circle CCTP &amp; CCTP-X (Native Cross-Chain Transfers):</strong>
• Move native USDC with 1:1 capital efficiency and zero slippage.
• Also bridge <strong>EURC</strong>, <strong>wETH</strong>, and <strong>cirBTC</strong> natively between Arc Testnet and supported EVM testnets without wrapping risk.
• Open the <strong>Bridge</strong> tab or type <code>/bridge</code> to initiate a cross-chain transfer.`,

  modules: `Arcis delivers a comprehensive suite of high-performance DeFi modules designed for speed, capital efficiency, and autonomous intelligence:

<strong>Core Ecosystem Modules:</strong>

1. <strong>Smart DEX Router (Swap):</strong>
Execute trades across ArcSwap V3 with multi-hop split routing, dynamic slippage protection, and sub-cent USDC gas fees.

2. <strong>Real-Yield Vaults (Pools &amp; af-USDC):</strong>
Deposit USDC into an ERC-4626 vault. Its yield is USDC the protocol pays in, so the rate varies.

3. <strong>Bridge &amp; Gateway:</strong>
Move USDC across ${gatewayChainList('testnet').count} networks via Circle Gateway, or bridge native EURC, cirBTC, and wETH via CCTP.

4. <strong>x402 AI Services:</strong>
Autonomous marketplace connecting AI agents and users with pay-per-call HTTP 402 services (portfolio risk scoring, DEX arbitrage scanners, and automated reporting).

5. <strong>Send &amp; Payments:</strong>
USDC transfers with custom transaction memos and real-time confirmation tracking. On Arc, network gas is paid in USDC.`,

  askArco: `I'm <strong>Arco</strong>, your autonomous DeFi copilot! Unlike ordinary informational chatbots, I can analyze live on-chain state and prepare executable transactions directly in this drawer.

<strong>What You Can Do With Me:</strong>

• <strong>Execute Transactions:</strong>
Type natural commands like <em>"Swap 50 USDC for EURC"</em>, <em>"Deposit 100 USDC to af-USDC vault"</em>, or <em>"Send 10 USDC to 0x..."</em>. Up to three steps fit in one message, e.g. <em>"Swap 50 USDC to EURC and send it to 0x..."</em>: each step has its own card and its own confirmation. I calculate optimal routes and display interactive confirmation cards right here.

• <strong>Slash Commands:</strong>
Quickly trigger protocol actions with <code>/swap</code>, <code>/send</code>, <code>/vault</code>, <code>/add-lp</code>, <code>/remove-lp</code>, <code>/claim</code>, <code>/bridge</code>, <code>/strategy</code>, <code>/arbitrage</code>, <code>/session</code>, <code>/clear</code>, or <code>/help</code>.

• <strong>DeFi Intelligence &amp; Strategy:</strong>
Ask <em>"Analyze my portfolio"</em> or <em>"Scan Arc DEX for arbitrage opportunities"</em> to get real-time exposure reports and pool analytics.

• <strong>x402 Autonomous Micro-Services:</strong>
Run verified on-chain analytics reports (like Circle Gateway flow or portfolio exposure) settling instantly via HTTP 402 micropayments.

• <strong>Execution Settings:</strong>
Adjust your slippage tolerance (0.1% to 1.0%) and gas speed right from the top settings icon in this chat!`,

  usdcGas: `Arc L1 is purpose-built to use USDC as its native gas currency instead of ETH. This architectural design eliminates critical friction points in decentralized finance:

<strong>Key Advantages:</strong>

1. <strong>Predictable and Stable Costs:</strong>
Gas prices remain constant in dollar terms regardless of crypto market volatility. A standard swap consistently costs under $0.005 USDC.

2. <strong>Single-Token Simplicity:</strong>
Users and autonomous agents never have to maintain dual balances (one for gas and one for trading). A single USDC balance powers all swaps, liquidity provision, and gas payments.

3. <strong>Seamless Agent Micro-Transactions:</strong>
Autonomous AI agents can execute micro-tasks and pay x402 HTTP 402 fees without complex multi-token bridging or gas wrapping.`,

  finality: `On traditional networks, transactions wait in a public mempool for 2 to 12 seconds, allowing predatory MEV bots to front-run, sandwich, or extract value from user trades.

Arc L1 solves this with sub-second deterministic finality:

<strong>Key Protections:</strong>

• <strong>Instant State Inclusion:</strong>
Transactions are included in blocks and finalized in under 500 milliseconds, which leaves a far smaller window for front-running than a multi-second public mempool.

• <strong>No Private Relayer:</strong>
Arcis does not operate a private relayer or bundle pipeline — swaps are submitted as ordinary Arc transactions. The Smart Trade & Execution Advisor measures pool depth and price impact before you swap; it provides advisory metrics, not transaction protection.

• <strong>Price Transparency:</strong>
The quote is read from live pool reserves, and slippage tolerance is yours to set; pool depth can still move the execution price, which is why that limit exists.`,

  swapHow: `Swapping tokens on Arcis is designed to be frictionless, instant, and gas-predictable.

<strong>Step-by-Step Swap Process:</strong>

1. <strong>Select Token Pair:</strong>
Choose your input asset (e.g. USDC) and your target output asset (e.g. EURC or cirBTC — the pairs the Arc pools actually list).

2. <strong>Automated Route Calculation:</strong>
The Arcis Smart Router queries all Arc L1 liquidity pools in parallel (<50ms) to compute the route with the highest output and lowest price impact.

3. <strong>One-Click Confirmation:</strong>
Sign the transaction with your connected wallet. With Arc L1 sub-second finality (<500ms), your swap completes and balances update in real time.

4. <strong>Direct USDC Gas Settlement:</strong>
All network fees (~$0.005 USDC) are paid directly in USDC with no need to maintain a separate ETH balance.`,

  swapFees: `Arcis features transparent, institutional-grade low-cost fee structures:

<strong>Fee Architecture:</strong>

• <strong>Liquidity Provider (LP) Fee:</strong>
0.12% for StableSwap pairs (USDC/EURC), 0.25% for BTC pairs (USDC/cirBTC, EURC/cirBTC), and 0.30% for WETH pairs (USDC/WETH, EURC/WETH, cirBTC/WETH).

• <strong>Arc L1 Gas Fee:</strong>
A flat fee of approximately $0.005 USDC per transaction, deducted directly from your USDC balance.

• <strong>Zero Hidden Spreads:</strong>
No opaque relayer markups or predatory MEV slippage tolerances are applied.`,

  splitRouting: `When executing large trades, routing 100% of an order through a single liquidity pool can cause severe price slippage.

<strong>How Arcis Split-Routing Solves Slippage:</strong>

1. <strong>Multi-Pool Liquidity Scanning:</strong>
The router analyzes concentrated liquidity ticks on Arc L1 pools simultaneously.

2. <strong>Dynamic Volume Splitting:</strong>
For an order of 50,000 USDC, the engine might route 65% ($32,500) through Pool A and 35% ($17,500) through Pool B to keep execution within optimal price ticks.

3. <strong>Compressed Slippage:</strong>
By preventing liquidity exhaustion in any single pool, price impact is compressed from over 0.85% down to under 0.04%, saving capital per swap.`,

  swapTokens: `Arcis supports primary decentralized liquidity pairs on Arc L1:

<strong>Supported Assets:</strong>

• <strong>USDC:</strong>
Native gas token and primary settlement base currency (Circle standard).

• <strong>EURC:</strong>
Circle 100% Euro-backed stablecoin for FX settlement and zero-spread euro swaps.

• <strong>WETH:</strong>
Wrapped Ether on Arc Testnet across USDC/WETH, EURC/WETH, and cirBTC/WETH liquidity pools.

• <strong>cirBTC:</strong>
Circle Wrapped Bitcoin for premier digital store of value trading (there is no WBTC on Arc).

• <strong>af-USDC:</strong>
Share token of the Arcis Real-Yield Vault. It is redeemed for USDC in the vault, not swapped.`,

  slippage: `Ask Arco is an autonomous execution copilot designed to give you complete control over trade speed and slippage protection:

<strong>How to Customize Slippage &amp; Execute Fast Swaps:</strong>

1. <strong>Set Slippage Tolerance:</strong>
Click the <strong>Settings (gear icon)</strong> in the top header of this drawer to choose your preferred slippage tolerance (<strong>0.1%</strong>, <strong>0.5%</strong>, or <strong>1.0%</strong>). You can also set your gas speed preset (Standard, Fast, Turbo).

2. <strong>Natural Language Execution:</strong>
Simply type your trade in chat:
• <em>"Swap 25 USDC for EURC"</em>
• <em>"Convert 100 USDC to cirBTC"</em>
• <em>"Buy EURC with 50 USDC"</em>

3. <strong>Instant Slash Command:</strong>
Type <code>/swap</code> or <code>/swap 50 USDC to EURC</code> to launch an interactive trade confirmation card directly in this drawer.

4. <strong>Review &amp; One-Click Confirm:</strong>
Arco calculates the live pool quote, verifies minimum received tokens based on your slippage setting, and presents a confirmation card. Click <strong>Confirm Swap</strong> to settle in &lt;500ms!`,

  noRelayer: `EIP-3009 is a USDC authorization standard that lets a relayer submit a signed transfer. Arcis has no active relayer on Testnet or Mainnet, so swaps are not gasless: on Arc you pay network gas in USDC, and your wallet shows the fee before you sign.`,

  vaultYield: `The Arcis YieldVault (af-USDC) is an ERC-4626 vault on Arc Testnet.

<strong>Where the yield comes from:</strong>

• <strong>USDC paid into the vault:</strong>
The vault owner pays USDC into the vault. No new token is created to pay you.

• <strong>How you earn:</strong>
Each payment raises the USDC value of every af-USDC share. Between payments the value does not change.

• <strong>The rate:</strong>
There is no fixed or guaranteed rate. It depends on how much is paid in and how much USDC is in the vault, so I do not quote a percentage. The figure in the Pools tab is an estimate.`,

  yieldSource: `Yield on Arcis Testnet is paid in the pool's own tokens, not in a reward token:

<strong>Revenue Pillars:</strong>

1. <strong>Vault (af-USDC):</strong>
The vault owner pays USDC into the vault, which raises the value of every share.

2. <strong>Liquidity pools:</strong>
Liquidity providers earn a share of the swap fees traders pay.

3. <strong>On-chain record:</strong>
Vault assets and the total yield paid in can be read on the block explorer. Past payments do not promise future ones.`,

  vaultDeposit: `Depositing USDC into the YieldVault:

<strong>How to Deposit (Step-by-Step Guide):</strong>

1. <strong>Open Pools & Yield Tab:</strong>
Navigate to the Pools & Yield tab in the top navigation.

2. <strong>Enter Allocation Amount:</strong>
Specify the amount of USDC you want to deposit (e.g. 1,000 USDC).

3. <strong>Approve & Deposit:</strong>
Click Deposit & Earn. Your wallet signs the transaction with sub-second finality.

4. <strong>Receive af-USDC Shares:</strong>
Your wallet receives af-USDC shares. Their value rises when the protocol pays USDC into the vault; the rate is not fixed.`,

  vaultShare: `Understanding the af-USDC Yield-Bearing Share:

<strong>Token Mechanics:</strong>

• <strong>ERC-4626 Standard:</strong>
af-USDC represents your exact proportional ownership of the total liquidity pool plus all accumulated interest.

• <strong>Share Value:</strong>
The amount of USDC one af-USDC redeems for rises when the protocol pays yield into the vault. The vault's own figure is read when you withdraw.

• <strong>Zero Lockup Periods:</strong>
Your capital is never locked. You can redeem af-USDC for the underlying principal and all earned yield at any time with zero withdrawal penalties.`,

  yieldCompare: `Comparing Arcis's Yield & Pools on Arc Testnet:

• <strong>USDC Real-Yield Vault:</strong>
You deposit only USDC and earn when the protocol pays USDC into the vault. <strong>Zero Impermanent Loss</strong>.

• <strong>USDC / EURC Stable Pool:</strong>
You earn a share of the 0.12% swap fee. Impermanent loss is low unless the euro moves against the dollar.

• <strong>Pools with cirBTC or WETH:</strong>
You earn a share of a 0.25% or 0.30% swap fee. Impermanent loss can be larger because these prices move more.

<strong>Rates:</strong> They depend on payments into the vault and on trading volume, so I do not quote a percentage. The figures in the Pools tab are estimates.`,

  paidCalls: `x402 is an HTTP payment protocol that can return payment requirements (HTTP 402) before a paid service response. Circle Gateway nanopayments require an EOA key holder — an external EOA or a Circle Wallet created as an EOA — plus pre-funded Gateway USDC; this app does not deposit or withdraw funds automatically. Circle Wallet payments are authorized with its PIN/biometric typed-data challenge. Supported testnet calls require an explicit wallet signature. Circle accepts each call for later batch settlement, so provider accounting remains pending until nonce-based reconciliation reports confirmed. A passkey wallet cannot sign the payment itself; it can pay only through a funded session wallet.`,

  paidPricing: `x402 AI Services Catalog Pricing (configured pay-per-call rates on Arc Testnet):

<strong>Listed Official Services (5 Active):</strong>

1. <strong>Smart Trade & Execution Advisor:</strong> ${servicePriceLabel('arc-deep-liquidity-slippage-optimizer')} USDC/call — direct vs 2-hop routing, pool reserve exposure, and batch sizing before a swap.
2. <strong>Arc Pool Spread Scanner:</strong> ${servicePriceLabel(PAID_REPORT_SERVICE.arbitrage)} USDC/call — scans all 6 Arc pools against live market oracles after USDC gas.
3. <strong>Bridge & Gateway Cost Optimizer:</strong> ${servicePriceLabel('arc-gateway-fee-route-scout')} USDC/call — live Circle Gateway, CCTP v2 and CCTP-X fee comparison for USDC, EURC, wETH and cirBTC.
4. <strong>Full Portfolio & DeFi Health Auditor:</strong> ${servicePriceLabel(PAID_REPORT_SERVICE.portfolio)} USDC/call — audits wallet tokens, ERC-4626 vault shares, all 6 Arc LP pools, multi-chain gas, and Gateway USDC.
5. <strong>Cross-Chain Gateway Flow Monitor:</strong> ${servicePriceLabel(PAID_REPORT_SERVICE['gateway-flow'])} USDC/call — live on-chain Gateway USDC inflows and outflows on Arc L1.

These are catalog rates, not successful calls. Paid calls require an external EOA or a Circle Wallet EOA, Arc Testnet and a previously funded Circle Gateway balance. Circle facilitator acceptance serves the result, while provider earnings remain pending until nonce reconciliation confirms settlement. A session wallet pays when its own Gateway balance covers the price, and it is the only way for a passkey wallet to pay. Prices include a ${X402_PROTOCOL_FEE_LABEL} protocol fee; this app never deposits automatically.`,

  sellServices: `x402 Developer Integration (Arc Testnet):

A provider can register a service manifest signed by an external EOA or Circle Wallet EOA and serve HTTP 402 payment challenges. Paid testnet calls settle through Circle Gateway (EIP-3009 authorizations from an external EOA, Circle Wallet EOA, or a funded Session Enclave) into the protocol treasury for fee-bearing listings (${X402_PROTOCOL_FEE_LABEL} protocol fee on official manifests; net earnings credited after nonce reconciliation), and providers withdraw net USDC earnings directly from the treasury with an EIP-712 withdrawal authorization.`,

  chooseService: `Choosing an x402 AI service (5 active official services on Arc Testnet):

• <strong>Before a swap (routes, impact & sizing):</strong> Smart Trade & Execution Advisor (${servicePriceLabel('arc-deep-liquidity-slippage-optimizer')}/call).
• <strong>All 6 pools vs oracle price spread:</strong> Arc Pool Spread Scanner (${servicePriceLabel(PAID_REPORT_SERVICE.arbitrage)}/call).
• <strong>Before bridging (USDC, EURC, wETH, cirBTC fees):</strong> Bridge & Gateway Cost Optimizer (${servicePriceLabel('arc-gateway-fee-route-scout')}/call).
• <strong>Full wallet, LP & Vault risk audit:</strong> Full Portfolio & DeFi Health Auditor (${servicePriceLabel(PAID_REPORT_SERVICE.portfolio)}/call).
• <strong>On-chain Arc USDC inflow/outflow tracking:</strong> Cross-Chain Gateway Flow Monitor (${servicePriceLabel(PAID_REPORT_SERVICE['gateway-flow'])}/call).

These are catalog entries. Paid testnet calls require an external EOA or Circle Wallet EOA with a funded Circle Gateway balance. Open the AI Services tab to launch any service.`,

  sendTokens: `Sending Tokens on Arc L1:

<strong>Instant, Predictable Token Transfers:</strong>

• <strong>Sub-Second Finality (&lt;500ms):</strong>
Transactions settle deterministically in under 500 milliseconds on Arc L1, giving you instant confirmation with zero waiting.

• <strong>Multi-Token Support:</strong>
Send native <strong>USDC</strong>, <strong>EURC</strong>, <strong>WETH</strong>, or <strong>cirBTC</strong> directly to any Arc L1 address.

• <strong>Native USDC Gas (~$0.005):</strong>
All transaction fees are deducted directly in USDC. You never need to acquire or hold volatile ETH just to send tokens.

• <strong>Names and lists:</strong> Write <em>"Save 0x... as Ahmet"</em> once, then <em>"Send 10 USDC to Ahmet"</em>. Each wallet has its own names; <em>"Show my saved addresses"</em> lists them. For several people, write <em>"Send 5 USDC each to Ahmet and Zeynep"</em>: you open and sign each transfer in the Send tab.

• <strong>Custom Transaction Memos:</strong>
Attach categorized on-chain metadata (Invoice, Freelance, Payroll, AI Agent, Tip, Split Bill) via Arc Memo smart contracts.

• <strong>Speed Tiers:</strong>
Standard, Fast and Turbo change the priority part of the network gas. ${sendPlatformFeeLabel()}`,

  memos: `Arc Testnet Transaction Memos:

• <strong>What is a memo?</strong>
A memo is an on-chain structured note (invoice #, milestone, or reference ID) attached to your USDC transfer via the Arc Memo contract.

• <strong>Why attach one?</strong>
It turns a plain transfer into an auditable, categorized record — ideal for freelance invoicing, rent, AI-agent settlements, gifts, and e-commerce orders.

• <strong>Preserved Sender Identity:</strong>
The memo wraps your transfer using CallFrom so the recipient sees your real wallet address (msg.sender) together with the metadata.

Use the Send tab and pick a preset (Invoice, Freelance, Payroll, AI Agent, API Fee, Order, Subscription, Split Bill, Tip) to attach a memo.`,

  sendFees: `Arcis Send Fees (Speed & Priority Tiers):

• <strong>Platform fee:</strong> ${sendPlatformFeeLabel()}

• <strong>Network gas:</strong> On Arc it is paid in USDC and is usually a small fraction of a cent. A faster tier offers a higher priority tip.

• <strong>Other networks:</strong> Gas is paid in that network's own coin.

The card and your wallet show the fee before you sign.`,

  sendGas: `You do not need ETH to send on Arc, but sending is not gasless.

• <strong>On Arc:</strong>
Network gas is paid in USDC from the sending wallet, so keep a little more USDC than the amount you send.

• <strong>On other networks:</strong>
Gas is paid in that network's own coin, for example ETH on Base.

• <strong>No relayer:</strong>
Arcis has no active relayer on Testnet or Mainnet, so a browser wallet or Circle Wallet always pays its own gas.

The confirmation card and your wallet show the fee before you sign.`,

  crossChainSend: `Cross-Chain Transfers via Circle Gateway:

<strong>Unified Cross-Chain Sending:</strong>

• <strong>Deposit first:</strong>
You spend USDC already in your Gateway balance. ${GATEWAY_DEPOSIT_TIMING}

• <strong>Supported Networks:</strong>
${gatewayChainList('testnet').names}.

• <strong>1:1 Capital Efficiency:</strong>
Transfers use authentic native Circle USDC without wrapped tokens (wUSDC) or bridge slippage.

• <strong>How to Execute:</strong>
1. Open the <strong>Send</strong> tab.
2. Choose Gateway and the destination network (e.g. Base Sepolia).
3. Enter recipient address and USDC amount.
4. Sign. The arrival time depends on the destination network.`,

  gatewayWhat: `Circle Gateway is an omnichain liquidity protocol that unites USDC balances:

<strong>Key Advantages:</strong>

• <strong>Unified Balance:</strong>
Consolidates USDC balances held across Ethereum, Base, Arbitrum, Polygon, and Solana into a single balance.

• <strong>Fast once deposited:</strong>
Circle can approve a transfer from your balance in under a second; the destination network then has to confirm it.

• <strong>The first deposit takes time:</strong>
${GATEWAY_DEPOSIT_TIMING}`,

  inflows: `Tracking Cross-Chain Inflows on Arc L1:

<strong>On-Chain Flow Verification:</strong>

• <strong>Circle Gateway Event Indexing:</strong>
Arcis monitors real-time <code>AttestationUsed</code> and <code>GatewayBurned</code> smart contract events emitted on Arc L1.

• <strong>Net Inflow Velocity:</strong>
Calculates institutional deposit velocity, burn volumes, and cross-chain net liquidity migration into Arc L1 across 1-hour and 24-hour windows.

• <strong>Real-Time Transparency:</strong>
Every cross-chain transfer generates cryptographic attestations verifiable on the ArcScan block explorer.

• <strong>Automated Flow Reports:</strong>
You can trigger the <strong>Cross-Chain Gateway Flow Monitor</strong> agent directly through Ask Arco to generate an institutional flow report with your connected wallet.`,

  gatewayInstant: `How Instant Cross-Chain Transfer Works in Circle Gateway:

<strong>Execution Lifecycle:</strong>

1. <strong>Deposit once:</strong>
${GATEWAY_DEPOSIT_TIMING}

2. <strong>Sign a transfer:</strong>
You sign, and Circle returns an approval (attestation), usually in under a second.

3. <strong>Mint on the destination:</strong>
The approval is submitted to the destination network, which mints native USDC to the recipient. On Arc this confirms in under a second; other networks take longer.

No wrapped token is involved: you hold Circle USDC on both sides.`,

  gatewayDeposit: `Depositing into Circle Gateway:

<strong>Step-by-Step Instructions:</strong>

1. <strong>Open the Unified Balance Tab:</strong>
Choose Deposit.

2. <strong>Select Origin Network:</strong>
Choose the network that holds your USDC, such as Ethereum Sepolia or Base Sepolia.

3. <strong>Enter USDC Amount:</strong>
Specify how much USDC to add to your Gateway balance.

4. <strong>Confirm Deposit:</strong>
Approve and sign, then wait until the balance is counted. ${GATEWAY_DEPOSIT_TIMING}`,

  gatewayChains: `Circle Gateway Supported Chains:

<strong>${gatewayChainList('testnet').count} Testnet Chains:</strong>
Your unified USDC balance works across ${gatewayChainList('testnet').names}.

<strong>How It Works:</strong>

• <strong>Single Deposit, Everywhere:</strong>
Deposit USDC once into the Gateway and the smart-contract vault tracks your liquidity across every chain.

• <strong>Timing:</strong>
${GATEWAY_DEPOSIT_TIMING} After that, a transfer takes as long as the destination network needs to confirm it.

Use the Send or Bridge tab to move your unified balance between chains.`,

  security: TESTNET_SECURITY_ANSWER,

  session: TESTNET_SESSION_ANSWER,

  aps: APS_PRIVACY_ANSWER,

  revenueShare: `Arcis 90/10 Revenue Share:

• <strong>90% to Protocol Developers:</strong>
The majority of every protocol fee (from Send, Swap, and Bridge) flows into the Arcis Treasury to fund the roadmap and contributors.

• <strong>10% to the Arc Ecosystem:</strong>
A fixed share supports the Arc Network ecosystem per the Circle AppKit revenue-sharing model.

• <strong>Transparent Treasury:</strong>
The treasury address is public and verifiable on ArcScan, so you can inspect every inbound fee in real time.

This model keeps Arcis sustainable while rewarding builders on Arc L1.`,

  /** Offered on Mainnet only. */
  borrow: MAINNET_TOPIC_ANSWERS.borrow,
} as const

export type CopilotTopicId = keyof typeof TESTNET_TOPIC_ANSWERS

/** A topic left out has one answer for both networks. */
export const MAINNET_ANSWER_FOR_TOPIC: Partial<Record<CopilotTopicId, keyof typeof MAINNET_TOPIC_ANSWERS>> = {
  whatIsArcis: 'whatIsArcis',
  gettingStarted: 'gettingStarted',
  bringUsdc: 'bringUsdc',
  modules: 'modules',
  askArco: 'askArco',
  swapHow: 'swapHow',
  swapFees: 'swapFees',
  splitRouting: 'splitRouting',
  swapTokens: 'swapTokens',
  slippage: 'slippage',
  vaultYield: 'vault',
  yieldSource: 'vault',
  vaultDeposit: 'vault',
  vaultShare: 'vault',
  yieldCompare: 'vault',
  paidCalls: 'paidServices',
  paidPricing: 'paidServices',
  sellServices: 'paidServices',
  chooseService: 'paidServices',
  sendTokens: 'sendTokens',
  memos: 'memos',
  sendFees: 'sendFees',
  crossChainSend: 'crossChainSend',
  inflows: 'inflows',
  gatewayDeposit: 'gatewayDeposit',
  gatewayChains: 'gatewayChains',
  security: 'security',
  session: 'session',
  borrow: 'borrow',
}

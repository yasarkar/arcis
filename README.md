<div align="center">

# 🌊 Arcis Protocol
### Stablecoin Liquidity, Earn & Borrow, and x402 AI Services on Arc L1

[![Network: Arc Testnet](https://img.shields.io/badge/Network-Arc%20Testnet%20(5042002)-0052FF?style=for-the-badge&logo=ethereum&logoColor=white)](https://testnet.arcscan.app)
[![Network: Arc Mainnet](https://img.shields.io/badge/Network-Arc%20Mainnet%20(5042)-01D062?style=for-the-badge&logo=ethereum&logoColor=white)](https://explorer.arc.io)
[![Gas: Native USDC](https://img.shields.io/badge/Gas-Native%20USDC-2775CA?style=for-the-badge&logo=usd-coin&logoColor=white)](https://docs.arc.io)
[![Standard: ERC--4626 | x402](https://img.shields.io/badge/Standard-ERC--4626%20%7C%20x402%20%7C%20ERC--6900-10B981?style=for-the-badge)](https://eips.ethereum.org)
[![Solidity: 0.8.24](https://img.shields.io/badge/Solidity-0.8.24-363636?style=for-the-badge&logo=solidity)](https://soliditylang.org)
[![Framework: Foundry](https://img.shields.io/badge/Contracts-Foundry-F97316?style=for-the-badge&logo=rust)](https://book.getfoundry.sh)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=for-the-badge)](#license)

<p align="center">
  <strong>Arcis</strong> (<code>arc-mini-app</code>) is a decentralized finance (DeFi) protocol, cross-chain liquidity hub, and x402 AI services marketplace purpose-built for <strong>Arc</strong> — Circle's Layer-1 blockchain where <strong>USDC is the native gas token</strong> with sub-second deterministic finality.
</p>

<p align="center">
  <a href="#executive-summary">Executive Summary</a> •
  <a href="#core-architecture--mechanisms">Architecture</a> •
  <a href="#smart-contracts--verified-deployments">Smart Contracts</a> •
  <a href="#liquidity-pools--vault-catalog">Pools & Vaults</a> •
  <a href="#mainnet-earn-borrow--swap">Mainnet</a> •
  <a href="#x402-ai-services-marketplace--copilot">x402 AI Services</a> •
  <a href="#cross-chain-gateway--multi-network-engine">Circle Gateway & CCTP</a> •
  <a href="#getting-started--local-development">Local Setup</a>
</p>

---

</div>

## Executive Summary

**Arcis** combines Arc's native USDC gas architecture with Circle's cross-chain liquidity and programmable wallet stack (`App Kit`, `Unified Balance Kit`, `Gateway`, `CCTP v2` / `CCTP-X`, `User-Controlled Wallets`, `Modular Wallets`, and `x402` batching) into a single dark-mode institutional DeFi workspace.

```
                                  ╔═════════════════════════════════════════╗
                                  ║          Arcis Unified Interface        ║
                                  ╚═════════════════════════════════════════╝
                                                       │
         ┌─────────────────────┬───────────────────────┼───────────────────────┬─────────────────────┐
         ▼                     ▼                       ▼                       ▼                     ▼
 ┌───────────────┐     ┌───────────────┐       ┌───────────────┐       ┌───────────────┐     ┌───────────────┐
 │ 🌐 Unified    │     │ 💱 Pools V4   │       │ 🏦 Real-Yield │       │ 🤖 x402 AI    │     │ ⚡ Cross-Chain │
 │    Balance    │     │    AMM Suite  │       │    Vault V4   │       │  Marketplace  │     │    Routing    │
 │ (13 per mode) │     │ (Curve / CP)  │       │  (ERC-4626)   │       │  & Copilot    │     │(Gateway/CCTP) │
 └───────────────┘     └───────────────┘       └───────────────┘       └───────────────┘     └───────────────┘
         │                     │                       │                       │                     │
         └─────────────────────┴───────────────────────┴───────────────────────┴─────────────────────┘
                                                       │
                                  ╔═════════════════════════════════════════╗
                                  ║       Arc L1 Native USDC Engine         ║
                                  ║   (Sub-Second Finality • Zero ETH Gas)  ║
                                  ╚═════════════════════════════════════════╝
```

### Network Modes
The header switch selects the network at runtime. `VITE_APP_ENV` only sets the default for a first visit.

| | Arc Testnet (`5042002`) | Arc Mainnet (`5042`) |
|---|---|---|
| **Funds** | Test tokens | **Real funds** |
| **Pools tab** | Arcis V4 pools and `YieldVaultV4` | Earn & Borrow (Morpho, Veda, Aave V4) |
| **Swap** | Arcis V4 pools | LI.FI, Uniswap, De¹ and Circle quotes, signed in the user's wallet |
| **Gateway / direct bridge** | 13 / 22 networks | 13 / 22 networks |
| **x402 paid AI Services** | Yes | No |
| **Wallets** | External EVM, Circle social/email, passkey | External EVM; Circle social/email when configured; no passkey |

### Key Capabilities
1. **Native USDC Gas**: All on-chain gas on Arc is paid natively in USDC (`0x3600...0000`) — no ETH required. An EIP-3009 gasless relayer is planned but currently disabled (`/api/relayer` answers 503).
2. **Pools V4 & Real-Yield ERC-4626 Vault (Testnet)**: Six V4 AMM pools (Curve-style `A=100` StableSwap for `USDC/EURC` plus five Constant-Product pools across `USDC`, `EURC`, `cirBTC`, and `WETH`) with on-chain per-LP fee harvesting (`LpFeeAccounting.sol`), alongside `YieldVaultV4` (ERC-4626 with virtual decimal offset and real USDC yield distribution).
3. **Earn, Borrow & Swap (Mainnet)**: Discover Morpho, Veda and Aave V4 markets, manage positions, and compare swap routes. Transactions are signed only in the user's own wallet. Earn and Borrow filters use Arc Mainnet token contract balances, including eligible collateral across each Aave market. Catalogs display partial source reads and load Morpho performance in batches of 20 vaults.
4. **x402 AI Services Marketplace & Arc Copilot (paid calls on Testnet)**: Five official pay-per-call on-chain analytics services priced in micro-USDC (`0.003`–`0.005` USDC) and settled via Circle Gateway EIP-3009 batching, plus a floating AI Copilot drawer (`ArcCopilotDrawer`) powered by OpenRouter with local intent fallback.
5. **Multi-Chain Gateway & CCTP Bridge**: In each mode, a unified USDC balance across 13 networks (12 EVM + Solana) via Circle Gateway, and direct bridging across 22 EVM networks via CCTP v2 (USDC/EURC) and CCTP-X (wETH/cirBTC).
6. **Multi-Auth Wallet Architecture**: Supports external EVM wallets (Wagmi / Viem), Circle User-Controlled Wallets (Social Login & Email OTP created as EOAs), and Circle Modular Smart Contract Accounts (WebAuthn Passkey MSCA + ERC-6900 `SessionKeyModule.sol`).
7. **On-Chain Memos & Privacy Masking**: Attaches structured on-chain payment memos via Arc's official Memo router (`0x5294...e505`) and supports client-side Arc Privacy Sector (APS) balance masking.

> **For AI Agents & Contributors:** See [AGENTS.md](./AGENTS.md) for verified repo invariants (network modes, Mainnet safety, CCTP route matrix, x402 payer/treasury rules, `.env` quirks) and [DESIGN.md](./DESIGN.md) for the Arcis UI design system and token rules.

---

## Core Architecture & Mechanisms

```mermaid
flowchart TB
    subgraph ClientLayer["Frontend & Auth Layer"]
        UI["Arcis React 19 / Vite 6 DApp"]
        Wagmi["Wagmi v3 / Viem v2 Connectors"]
        UCW["Circle User-Controlled Wallets (Social / Email OTP — EOA)"]
        MSCA["Circle Modular Wallets (Passkey MSCA / ERC-6900)"]
        UI --> Wagmi
        UI --> UCW
        UI --> MSCA
    end

    subgraph BackendLayer["API Layer (Express 5 / Vercel Serverless + Redis / Upstash KV)"]
        X402API["api/x402.ts — Tollgate, Settlement & Provider Ledger"]
        CopilotAPI["api/copilot.ts — OpenRouter Copilot Orchestrator"]
        UCWAPI["api/ucw.ts — Circle UCW Session & Challenges"]
        RelayerAPI["api/vault.ts — Testnet Vault Status & Keeper"]
        DefiAPI["api/earn.ts & api/borrow.ts — Mainnet Markets, Positions & Plans"]
        SwapAPI["api/swap-quote.ts, swap-routes.ts, circle-swap.ts — Mainnet Quotes"]
        BridgeAPI["api/bridge.ts + workflows/ — Durable Bridge Delivery Tracking"]
    end

    subgraph ArcL1["Arc Testnet Layer-1 (Chain ID: 5042002)"]
        NativeGas["Native USDC Gas (18 Dec Native / 6 Dec ERC-20)"]

        subgraph AMMLayer["Pools V4 & Swap Router"]
            Router["ArcisSwapRouter.sol (Atomic Fee + Zap)"]
            StablePool["StableSwapPoolV4 (USDC / EURC)<br/>Curve A=100 (0.12% LP Fee)"]
            CPPools["ConstantProductPool*V4 (5 Pairs)<br/>x * y = k (0.25%–0.30% LP Fee)"]
            Router --> StablePool
            Router --> CPPools
        end

        subgraph VaultLayer["Yield & Account Modules"]
            YieldVault["YieldVaultV4.sol (ERC-4626, 9-Dec Shares)<br/>Real USDC Yield + harvest()"]
            SessionKey["SessionKeyModule.sol (ERC-6900)<br/>USDC Spend-Limited Session Keys"]
        end

        subgraph UtilityLayer["External Arc Utility"]
            MemoContract["Official Arc Memo Contract (0x5294...)<br/>On-Chain Payment Metadata"]
        end
    end

    subgraph ArcMain["Arc Mainnet (Chain ID: 5042)"]
        Lending["Morpho, Veda & Aave V4<br/>Earn and Borrow"]
        MainSwap["LI.FI, Uniswap, De¹ & Circle Swap Routes"]
    end

    subgraph CrossChainLayer["Cross-Chain Interoperability"]
        Gateway["Circle Gateway (Unified USDC Balance, 13 Networks per Mode)"]
        CCTP["Circle CCTP v2 (USDC/EURC) & CCTP-X (wETH/cirBTC)"]
        MultiChains[("Other EVM Networks + Solana<br/>(Solana: Gateway only)")]
        Gateway <--> MultiChains
        CCTP <--> MultiChains
    end

    ClientLayer ==> ArcL1
    ClientLayer <--> BackendLayer
    BackendLayer <--> ArcL1
    ArcL1 <==> CrossChainLayer
    ClientLayer ==> ArcMain
    BackendLayer --> ArcMain
    ArcMain <==> CrossChainLayer
```

---

## Smart Contracts & Verified Deployments

All protocol contracts are compiled with Solidity `0.8.24` (Cancun EVM) via Foundry and deployed to **Arc Testnet (Chain ID: `5042002`)**. These contracts are not used on Mainnet. Active V4 pool, vault, and router addresses default to the values in `src/config/poolsConfig.ts` and can be overridden via `VITE_TESTNET_POOL_V4_*` in `.env`.

| Contract | Type / Standard | Arc Testnet Address | Explorer |
|---|---|---|---|
| **Native USDC** | Gas Token (18 dec) & ERC-20 (6 dec) | `0x3600000000000000000000000000000000000000` | [ArcScan](https://testnet.arcscan.app/address/0x3600000000000000000000000000000000000000) |
| **EURC** | Circle Euro Coin (ERC-20, 6 dec) | `0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a` | [ArcScan](https://testnet.arcscan.app/address/0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a) |
| **cirBTC** | Circle Wrapped Bitcoin (8 dec) | `0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF` | [ArcScan](https://testnet.arcscan.app/address/0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF) |
| **WETH** | Bridged Wrapped Ether (18 dec) | `0x2c4047028a72803939b6fb674D01bC059B5C4961` | [ArcScan](https://testnet.arcscan.app/address/0x2c4047028a72803939b6fb674D01bC059B5C4961) |
| **StableSwapPoolV4** | Curve StableSwap AMM (`A=100`, USDC/EURC) | `0xC3EdDA15AdfaC31ADfC23aC86dC96d791f72bE8a` | [ArcScan](https://testnet.arcscan.app/address/0xC3EdDA15AdfaC31ADfC23aC86dC96d791f72bE8a) |
| **ConstantProductPoolV4** | Constant-Product AMM (USDC/cirBTC) | `0xf0e5f1d5C36a8362D96A8a43a441c6bb29416349` | [ArcScan](https://testnet.arcscan.app/address/0xf0e5f1d5C36a8362D96A8a43a441c6bb29416349) |
| **ConstantProductPoolWethV4** | Constant-Product AMM (USDC/WETH) | `0x4fB42dBbA5AD26723106bd56cA647dEb4a75Cd90` | [ArcScan](https://testnet.arcscan.app/address/0x4fB42dBbA5AD26723106bd56cA647dEb4a75Cd90) |
| **ConstantProductPoolEurcWethV4** | Constant-Product AMM (EURC/WETH) | `0x94f1fB8ab07146BB2C1f2A9AF155d51413a45809` | [ArcScan](https://testnet.arcscan.app/address/0x94f1fB8ab07146BB2C1f2A9AF155d51413a45809) |
| **ConstantProductPoolEurcCirBtcV4** | Constant-Product AMM (EURC/cirBTC) | `0x4e46D1D72897Ed90a18E94e974491EEfacFf8f6d` | [ArcScan](https://testnet.arcscan.app/address/0x4e46D1D72897Ed90a18E94e974491EEfacFf8f6d) |
| **ConstantProductPoolCirBtcWethV4** | Constant-Product AMM (cirBTC/WETH) | `0xBb8e2abA93D55f28C252F211DD7fd04A649ee7F3` | [ArcScan](https://testnet.arcscan.app/address/0xBb8e2abA93D55f28C252F211DD7fd04A649ee7F3) |
| **YieldVaultV4** | ERC-4626 Real-Yield Vault (USDC) | `0xb2a6D2BF896b431a77FB9198519fE334Caf39e9A` | [ArcScan](https://testnet.arcscan.app/address/0xb2a6D2BF896b431a77FB9198519fE334Caf39e9A) |
| **ArcisSwapRouter** | Atomic Fee & Zap Swap Router | `0x22733d5C4C91C7BEF2BED43e3f3F42B2d91DfcD4` | [ArcScan](https://testnet.arcscan.app/address/0x22733d5C4C91C7BEF2BED43e3f3F42B2d91DfcD4) |
| **Arc Memo Contract** | External Official Arc Metadata Router | `0x5294E9927c3306DcBaDb03fe70b92e01cCede505` | [ArcScan](https://testnet.arcscan.app/address/0x5294E9927c3306DcBaDb03fe70b92e01cCede505) |

*Protocol treasury addresses (`VITE_TESTNET_EVM_TREASURY_ADDRESS`, `X402_TESTNET_TREASURY_ADDRESS`) are configured per deployment via `.env`.*

---

## Mathematical & Economic Models

### 1. Curve Amplified StableSwap Invariant (`StableSwapPoolV4`)
For pegged stablecoin FX (`USDC/EURC`), `StableSwapPoolV4` implements the 2-token Curve StableSwap invariant with amplification coefficient $A = 100$ ($A n^n = 400$ for $n = 2$):

$$A n^n (x + y) + D = A D n^n + \frac{D^{n+1}}{n^n x y}$$

* **Swap Fee**: `12 bps` (`0.12%`) streamed directly into on-chain per-LP fee reserves (`LpFeeAccounting.sol`) so LPs can call `harvest()` without burning LP shares.
* **Slippage Guarded**: Only explicit `minLpShares` / `minOut` entrypoints are exposed.

### 2. Constant-Product AMM ($x \cdot y = k$)
For volatile pairs (`USDC/cirBTC`, `USDC/WETH`, `EURC/WETH`, `EURC/cirBTC`, `cirBTC/WETH`), Arcis V4 pools maintain the constant-product curve:

$$\Delta y = \frac{y \cdot \Delta x \cdot (1 - \phi)}{x + \Delta x \cdot (1 - \phi)}$$

where $\phi = 0.0025$ (`25 bps`) for `cirBTC` stable pairs and $\phi = 0.0030$ (`30 bps`) for `WETH` pairs. All V4 pools inherit `LpFeeAccounting` for pro-rata on-chain fee harvesting in both underlying tokens.

### 3. ERC-4626 Real Yield Vault (`YieldVaultV4`)
`YieldVaultV4.sol` distributes real USDC cash without inflationary reward tokens:

$$\text{Share Price} = \frac{\text{Total Assets (USDC)}}{\text{Total Supply Shares}}$$

* **Inflation Attack Defense**: Uses `_decimalsOffset() = 3` (9 share decimals for 6-decimal USDC).
* **Cost-Basis & Harvest**: Tracks `principalAssets[user]` on-chain and lets depositors call `harvest()` to claim accrued USDC yield (`convertToAssets(balanceOf(user)) - principalAssets[user]`) without exiting principal, protected by a same-block JIT deposit guard (`lastDepositBlock`).
* **Slippage Guards**: Exposes `depositWithMinShares` and `redeemWithMinAssets`.

---

## Liquidity Pools & Vault Catalog

Configured in `src/config/poolsConfig.ts` across two categories (`liquidity` and `vault`); TVL, reserves, and 24h volume are read live on-chain.

| Pool / Vault Name | Category | Risk Profile | Fee / Yield Source | Key Features |
|---|---|---|---|---|
| **USDC / EURC** | Liquidity AMM | 🟢 Safe | `0.12%` Swap Fee to LPs | Curve StableSwap (`A=100`), 1-Click Zap, `harvest()` |
| **USDC / cirBTC** | Liquidity AMM | 🟡 Medium | `0.25%` Swap Fee to LPs | Constant-Product, 1-Click Zap, `harvest()` |
| **USDC / WETH** | Liquidity AMM | 🟡 Medium | `0.30%` Swap Fee to LPs | Constant-Product, 1-Click Zap, `harvest()` |
| **EURC / WETH** | Liquidity AMM | 🟡 Medium | `0.30%` Swap Fee to LPs | Cross-Pair Constant-Product, Dual Deposit, `harvest()` |
| **EURC / cirBTC** | Liquidity AMM | 🟡 Medium | `0.25%` Swap Fee to LPs | Cross-Pair Constant-Product, Deadline Guard, `harvest()` |
| **cirBTC / WETH** | Liquidity AMM | 🟡 Medium | `0.30%` Swap Fee to LPs | Bluechip Cross-Pair Constant-Product, `harvest()` |
| **USDC Yield Vault** | ERC-4626 Vault | 🔵 Low | Protocol Revenue Share | Single-Asset USDC, 9-Dec Shares, `harvest()` |

---

## Mainnet Earn, Borrow & Swap

> **Mainnet moves real funds.** These flows are under active development. Test with small amounts and check the network, token and amount in your wallet before signing.

- **Earn**: deposit into and withdraw from Morpho and Veda vaults through Circle App Kit, or Aave V4 reserves; claim rewards where a vault offers them.
- **Borrow**: open, repay and close Morpho loans and add collateral; borrow and repay on Aave V4. The app previews the health factor before borrowing.
- **Swap**: compare LI.FI, Uniswap, De¹ and Circle routes. The server only returns quotes and unsigned calldata; server-side execution (`api/swap.ts`) is deliberately disabled.
- **Wallets**: Earn and Borrow need an external EVM wallet. Passkey and Circle user-controlled wallets can browse but not transact there.

Code: `src/components/pools/mainnet/`, `src/services/earnService.ts`, `borrowService.ts`, `aaveV4Service.ts`, `mainnetSwapService.ts`. Safety rules for contributors are in [AGENTS.md](./AGENTS.md).

---

## x402 AI Services Marketplace & Copilot

Arcis implements an HTTP `402 Payment Required` (**x402**) tollgate (`api/x402.ts`) settled in USDC through Circle Gateway's EIP-3009 batching facilitator, alongside an interactive **Arc AI Copilot** drawer (`src/components/copilot/ArcCopilotDrawer.tsx`).

```mermaid
sequenceDiagram
    autonumber
    actor Payer as User / Copilot (External EOA or Circle UCW EOA)
    participant Client as paymentOrchestrator.ts
    participant Tollgate as api/x402.ts Tollgate
    participant Circle as Circle Gateway Facilitator

    Payer->>Client: Invoke x402 AI Service
    Client->>Tollgate: POST /api/x402 (no payment header)
    Tollgate-->>Client: 402 Payment Required (payTo = Treasury, price in micro-USDC)
    Client->>Payer: Sign EIP-3009 TransferWithAuthorization (EIP-712)
    Payer-->>Client: 65-byte ECDSA Signature
    Client->>Tollgate: Retry with X-PAYMENT / Payment-Signature
    Tollgate->>Tollgate: Verify ecrecover, execute service & build report
    Tollgate->>Circle: Settle EIP-3009 authorization
    Circle-->>Tollgate: Accepted / Settled
    Tollgate-->>Client: 200 OK (Service Output + Receipt + Provider Net Credit)
```

### Official x402 Services (`src/config/x402/manifests/`)
All 5 official manifests charge a `50 bps` (`0.5%`) protocol fee routed through `X402_TESTNET_TREASURY_ADDRESS`, with providers withdrawing net earnings via signed `ProviderLedgerAuthorization` requests. The portfolio-risk and Gateway-flow services share the `arcis.institutional-report/v1` envelope (`src/services/x402/institutionalReport.ts`).

| Service ID | Name | Category | Price (USDC) |
|---|---|---|---|
| `arc-deep-liquidity-slippage-optimizer` | Smart Trade & Execution Advisor | Liquidity & Routing | `0.003` |
| `arc-cross-dex-arbitrage-sentinel` | Arc Pool Spread Scanner | Arbitrage | `0.005` |
| `arc-gateway-fee-route-scout` | Bridge & Gateway Cost Optimizer | Cross-Chain Gateway | `0.003` |
| `arc-portfolio-risk-exposure` | Full Portfolio & DeFi Health Auditor | Risk & Compliance | `0.004` |
| `arc-cross-chain-gateway-flow-indexer` | Cross-Chain Gateway Flow Monitor | Cross-Chain Gateway | `0.003` |

---

## Cross-Chain Gateway & Multi-Network Engine

Each network mode has its own chain set, and a route never mixes the two. The unified USDC balance covers **13 networks** (12 EVM chains + Solana) through **Circle Gateway** (`src/config/gatewayConfig.ts`). The direct bridge covers **22 EVM networks** (`src/config/bridgeConfig.ts`, `src/config/bridgeRouteMatrix.ts`):

- **Gateway (Unified Balance)**: USDC-only burn-and-mint across the 13 Gateway networks.
- **Direct Bridge — CCTP v2**: USDC across all 22 selectable EVM chains.
- **Direct Bridge — other tokens from Arc**: EURC to and from Ethereum, Base, Avalanche, World Chain and Ink; `wETH` and `cirBTC` to and from Ethereum. On Testnet these are the matching Sepolia and Fuji networks, and EURC also runs to and from Optimism Sepolia. A Circle wallet cannot bridge EURC in either mode. Circle's forwarding is mandatory for these routes.

Beyond the 12 Gateway EVM networks, the direct USDC bridge also offers Monad, Ink, Linea, Plume, XDC, Codex, Cronos, Edge, Plasma and X Layer.

### Supported Gateway Testnet Networks & Domain IDs
"CCTP v2 / X" marks networks where Circle's CCTP-X service exists; it does not mean every token is available there.

Configured in `src/config/networks/testnetNetworks.ts`; the Mainnet counterparts use the same domain IDs and are in `mainnetNetworks.ts`:

| Network | Domain ID | Bridge Tab | USDC Contract Address |
|---|---|---|---|
| **Arc Testnet** | `26` | EVM (CCTP v2 / X) | `0x3600000000000000000000000000000000000000` |
| **Ethereum Sepolia** | `0` | EVM (CCTP v2 / X) | `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` |
| **Avalanche Fuji** | `1` | EVM (CCTP v2 / X) | `0x5425890298aed601595a70ab815c96711a31bc65` |
| **Optimism Sepolia** | `2` | EVM (CCTP v2 / X) | `0x5fd84259d66Cd46123540766Be93DFE6D43130D7` |
| **Arbitrum Sepolia** | `3` | EVM (CCTP v2 / X) | `0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d` |
| **Solana Devnet** | `5` | Gateway Only | `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
| **Base Sepolia** | `6` | EVM (CCTP v2 / X) | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| **Polygon PoS Amoy** | `7` | EVM (CCTP v2 / X) | `0x41e94eb019c0762f9bfcf9fb1e58725bfb0e7582` |
| **Unichain Sepolia** | `10` | EVM (CCTP v2) | `0x31d0220469e10c4E71834a79b1f276d740d3768F` |
| **Sonic Testnet** | `13` | EVM (CCTP v2) | `0x0BA304580ee7c9a980CF72e55f5Ed2E9fd30Bc51` |
| **World Chain Sepolia** | `14` | EVM (CCTP v2 / X) | `0x66145f38cBAC35Ca6F1Dfb4914dF98F1614aeA88` |
| **Sei Testnet** | `16` | EVM (CCTP v2) | `0x4fCF1784B31630811181f670Aea7A7bEF803eaED` |
| **HyperEVM Testnet** | `19` | EVM (CCTP v2 / X) | `0x2B3370eE501B4a559b57D449569354196457D8Ab` |

---

## Tech Stack

| Category | Technology |
|---|---|
| **Smart Contracts** | Solidity `0.8.24`, OpenZeppelin Contracts v5, Foundry (`forge`, `cast`) |
| **Blockchain Target** | Arc Testnet (`5042002`) and Arc Mainnet (`5042`), native gas: USDC |
| **Frontend Framework** | React 19, Vite 6, TypeScript 5.6 |
| **Web3 Libraries** | Viem v2, Wagmi v3, TanStack React Query v5, `@solana/web3.js` |
| **Circle & x402 SDKs** | `@circle-fin/app-kit`, `@circle-fin/unified-balance-kit`, `@circle-fin/user-controlled-wallets`, `@circle-fin/w3s-pw-web-sdk`, `@circle-fin/modular-wallets-core`, `@circle-fin/x402-batching`, `@x402/core`, `@x402/evm` |
| **Styling & UI** | Tailwind CSS v4, Lucide React, `@web3icons/react` |
| **Backend & Storage** | Express 5 (`server.ts`) + Vercel Serverless (`api/*.ts`), Redis / Upstash KV (`ioredis`), Vercel Workflow (`workflows/`) |
| **Testing** | Vitest 5 (`npm test`), Foundry (`forge test`) |

---

## Getting Started & Local Development

### 1. Prerequisites
- [Node.js](https://nodejs.org/) **22.x** (specified in `package.json` `engines`)
- [Foundry](https://book.getfoundry.sh/) (`curl -L https://foundry.paradigm.xyz | bash`) — required only for contract compilation/deployment
- Arc Testnet USDC ([Circle Faucet](https://faucet.circle.com))

### 2. Clone & Install Dependencies
```bash
# Clone the repository
git clone <repository-url>
cd arc-mini-app

# Install app & API dependencies
npm install

# (Optional) Install Foundry contract dependencies
cd contracts
forge install
cd ..
```

### 3. Environment Setup
Copy the canonical template and fill in the credentials you need:
```bash
cp .env.example .env
```

When upgrading, rename deployment variables to match the template and restart the server. TESTNET and MAINNET credentials are independent. Shared settings appear under TESTNET + MAINNET. The default network selects the fee and treasury settings.

You do not need every key to start: with an empty key the related feature stays disabled or reports that it is not configured. Restart the dev server after adding or removing a key.

Key environment variables (see [`.env.example`](./.env.example) for the complete list):
- **Core Network**: `VITE_APP_ENV=testnet`, `VITE_ARC_TESTNET_RPC_URL=https://rpc.testnet.arc.io`, `PORT=3000`
- **Circle Testnet**: `CIRCLE_TESTNET_API_KEY` *(server-only — never prefix with `VITE_`)*, `VITE_CIRCLE_TESTNET_APP_ID`, `VITE_CIRCLE_TESTNET_CLIENT_KEY`, `VITE_CIRCLE_TESTNET_CLIENT_URL`, `CIRCLE_TESTNET_KIT_KEY`
- **Circle Mainnet**: `CIRCLE_MAINNET_API_KEY` (server only), `VITE_CIRCLE_MAINNET_APP_ID`
- **Arc Mainnet RPC & Swap**: `VITE_ARC_MAINNET_RPC_URL` (optional; public RPCs are the default), `LIFI_MAINNET_API_KEY` and `UNISWAP_MAINNET_SWAP_API_KEY` (optional, server only), `VITE_CIRCLE_MAINNET_SWAP_ENABLED`
- **AI Copilot (server-only)**: `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`; optional daily limits for the server key: `COPILOT_DAILY_LIMIT_PER_CLIENT` (default 200) and `COPILOT_DAILY_LIMIT_TOTAL` (default 2000)
- **x402 Settlement & Treasury**: `GATEWAY_TESTNET_SETTLE_ENABLED=false`, `X402_TESTNET_TREASURY_ADDRESS`, `X402_TESTNET_TREASURY_PRIVATE_KEY`, `X402_TESTNET_RECONCILIATION_SECRET`
- **Vault Signer & Storage**: `RELAYER_TESTNET_PRIVATE_KEY` (signs vault keeper transactions), `VAULT_OPERATOR_TOKEN` (optional; a long random value that `POST /api/vault` requires), `REDIS_URL` / `KV_REST_API_*`
- **Foundry Deployer Key**: Keep `PRIVATE_KEY` in `contracts/.env` (or pass via Foundry CLI) — the Node server never reads it.

### 4. Run & Verify Locally
```bash
# Start Vite dev server (with built-in /api/* middleware on port 3000)
npm run dev
# Open http://localhost:3000

# Run full typecheck (app + api) and Vitest test suite (offline)
npm run ci

# Run a single test file while iterating
npx vitest run src/config/__tests__/bridgeRouteMatrix.test.ts

# Verified production build (typecheck + Vite build + gzip bundle budget check)
npm run build:verified

# Run standalone Express production server (run a build first; serves dist/ + all /api/* including /api/vault)
npm run start

# Verify live CCTP/CCTP-X route matrix against Circle's sandbox registry
npm run verify:cctp-routes
```

---

## Smart Contract Testing & Deployment

### Run Foundry Test Suite
```bash
cd contracts
forge test -vvv
```

### Deploy V4 Contracts to Arc Testnet
Foundry scripts live in `contracts/script/` (`DeployV4.s.sol`, `DeployVaultV4.s.sol`, `DeployConstantProductV4.s.sol`, `DeployWethPool.s.sol`, `DeployEurcWethPool.s.sol`, `DeployEurcCirBtcPool.s.sol`, `DeployCirBtcWethPool.s.sol`, `DeployRouter.s.sol`, `DeploySessionKey.s.sol`). Example:
```bash
cd contracts
forge script script/DeployVaultV4.s.sol \
  --rpc-url arc_testnet \
  --broadcast \
  --slow
```

### Verify Contracts on ArcScan
```bash
forge verify-contract <CONTRACT_ADDRESS> src/v4/StableSwapPoolV4.sol:StableSwapPoolV4 \
  --chain-id 5042002 \
  --verifier blockscout \
  --verifier-url https://testnet.arcscan.app/api/
```

---

## Repository Structure

```
arc-mini-app/
├── AGENTS.md                         # Working rules & verified invariants for AI agents
├── DESIGN.md                         # Arcis UI design system & token specification
├── .env.example                      # Canonical environment variable template
├── server.ts                         # Standalone Express 5 server (SPA + /api/* + keepers)
├── vercel.json                       # Vercel serverless functions & SPA rewrite config
├── vite.config.ts                    # Vite 6 config, bundle splitting & dev API middleware
├── api/                              # Serverless / Express API handlers & utilities
│   ├── copilot.ts                    # AI Copilot orchestrator (OpenRouter + fallback)
│   ├── x402.ts                       # x402 tollgate, settlement & provider ledger
│   ├── ucw.ts                        # Circle User-Controlled Wallet auth & challenges
│   ├── relayer.ts                    # Gasless relayer, disabled for now (503)
│   ├── vault.ts                      # YieldVaultV4 status & keeper endpoint
│   ├── earn.ts, borrow.ts            # Mainnet vaults, markets, positions & unsigned plans
│   ├── swap-quote.ts, swap-routes.ts, circle-swap.ts  # Mainnet swap quotes (no signing)
│   ├── bridge.ts, workflow-flow.ts   # Durable bridge delivery tracking
│   ├── swap.ts                       # Server-side swap, disabled on purpose (503)
│   ├── faucet.ts, cache.ts, history.ts, health.ts
│   └── _utils/                       # Redis/KV storage, x402 payout/reconciler/latency, rate limiter
├── contracts/                        # Foundry Smart Contract Suite (Solidity 0.8.24)
│   ├── src/
│   │   ├── ArcisSwapRouter.sol       # Single-tx swap with fee forwarding & zapIn
│   │   ├── SessionKeyModule.sol      # ERC-6900 session key module for Circle MSCA
│   │   ├── v4/                       # Active V4 AMM pools, LpFeeAccounting & YieldVaultV4
│   │   ├── v2/, v3/                  # Previous contract generations
│   │   ├── interfaces/               # IERC20Like
│   │   └── mocks/                    # MockERC20
│   ├── script/                       # Foundry deployment & ownership scripts
│   └── test/                         # Unit, audit PoC & invariant test suites
├── workflows/                        # Bridge delivery workflow (compiled to api/_workflow/)
├── scripts/                          # CI, bundle budget, CCTP route & x402 audit scripts
└── src/
    ├── App.tsx                       # Main shell, lazy-loaded tabs/modals & wallet resolution
    ├── index.css                     # Tailwind v4 theme, Arc/Aave tokens & animations
    ├── components/
    │   ├── home/                     # HomePage overview
    │   ├── unified/                  # Unified Balance (Circle Gateway) UI
    │   ├── pools/                    # PoolsTab, PoolCard, PoolsTable, YieldCalculator, actions
    │   │   └── mainnet/              # Earn & Borrow hub, tables and action modals
    │   ├── marketplace/              # x402 AI Services Marketplace & Provider Hub
    │   ├── copilot/                  # ArcCopilotDrawer, CopilotRuntime, SessionKeyModal
    │   ├── bridge/, swap/, fintech/, history/, portfolio/, privacy/, common/
    │   └── Header.tsx, Footer.tsx, SendModal.tsx, SwapModal.tsx, BridgeModal.tsx, CircleAuthModal.tsx
    ├── config/                       # Network registry, poolsConfig, bridgeRouteMatrix, x402 manifests
    ├── context/                      # Multi-chain wallet & network mode providers
    ├── hooks/                        # Web3, UCW, Modular Wallet, Pools, Gateway & Copilot hooks
    ├── services/                     # Viem RPC, Gateway, CCTP/CCTP-X, Swap, Memo & x402 engines
    ├── types/                        # Bridge, swap, x402, marketplace & wallet TypeScript types
    └── utils/                        # Math, formatting, error normalization, x402 readiness & tests
```

---

## Security & Best Practices

1. **Native USDC Decimal Alignment**: Arc uses 18 decimals for native gas balances (`msg.value`) and 6 decimals for the ERC-20 USDC interface (`0x3600...0000`). V4 pools and vault contracts strictly operate on the 6-decimal ERC-20 interface, while CCTP-X `msg.value` relayer fees use `CHAIN_NATIVE_MAP` decimals.
2. **Reentrancy & Slippage Protection**: State-mutating pool, router, and vault functions use OpenZeppelin `ReentrancyGuard`, explicit slippage minimums (`minOut`, `minLpShares`, `depositWithMinShares`, `redeemWithMinAssets`), and same-block JIT harvest guards.
3. **No Native `receive()` / `fallback()`**: V4 pools and `YieldVaultV4` intentionally omit `receive()` and `fallback()`, causing accidental native-value sends to revert cleanly at the EVM level.
4. **SafeERC20 & Server-Side Secret Isolation**: Vault token movements use OpenZeppelin `SafeERC20`, and all private keys and API credentials (`CIRCLE_TESTNET_API_KEY`, `OPENROUTER_API_KEY`, `RELAYER_TESTNET_PRIVATE_KEY`, `X402_TESTNET_TREASURY_PRIVATE_KEY`) remain strictly server-side.

---

## Contributing

1. Read [AGENTS.md](./AGENTS.md) for the rules that protect funds and routes, and [DESIGN.md](./DESIGN.md) before UI work.
2. Add or update a test for each behavior change, then run `npm run ci`. GitHub runs the same typecheck and tests on `main` and on pull requests.
3. Run `npm run build:verified` for dependency, bundle or release changes.
4. Update the documents in the same change when a feature, endpoint, address or token changes.

---

## Useful Links & Resources

- **Arc Official Documentation**: [docs.arc.io](https://docs.arc.io)
- **ArcScan Testnet Explorer**: [testnet.arcscan.app](https://testnet.arcscan.app)
- **Arc Mainnet Explorer**: [explorer.arc.io](https://explorer.arc.io)
- **Circle Faucet**: [faucet.circle.com](https://faucet.circle.com)
- **Circle Developer Docs**: [developers.circle.com](https://developers.circle.com)
- **Foundry Book**: [book.getfoundry.sh](https://book.getfoundry.sh)

---

## License

This project is licensed under the **MIT License**.

<div align="center">
  <sub>Built for the Circle & Arc Blockchain Ecosystem.</sub>
</div>

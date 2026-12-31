---
name: Arcis — USDC Liquid Meridian
description: Institutional daylight-first design system built around native USDC settlement on Arc L1, anchored on the Home / Overview surface as the primary reference for the rest of the app.
colors:
  canvas: "#F6FAFF"
  surface-frosted: "rgba(255, 255, 255, 0.82)"
  surface-solid: "#FFFFFF"
  surface-subtle: "#EAF2FC"
  border: "rgba(11, 83, 191, 0.13)"
  border-strong: "rgba(11, 83, 191, 0.28)"
  ink: "#0B1A33"
  ink-muted: "#3A506E"
  ink-subtle: "#556D8B"
  rail-dot: "#4C678A"
  accent-cobalt: "#0B53BF"
  accent-usdc-blue: "#2775CA"
  accent-hover: "#084196"
  accent-soft: "#E8F1FD"
  sky-highlight: "#0EA5E9"
  mainnet: "#0C8A61"
  mainnet-text: "#087351"
  mainnet-soft: "#E5F6EF"
  testnet: "#A3510A"
  testnet-soft: "#FEF3DC"
  danger: "#C81E1E"
  danger-soft: "#FDE8E8"
  scrim: "rgba(11, 26, 51, 0.25)"
typography:
  display:
    fontFamily: "IBM Plex Sans, Inter, system-ui, sans-serif"
    fontSize: "4rem"
    fontWeight: 600
    lineHeight: 1.03
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "IBM Plex Sans, Inter, system-ui, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 600
    lineHeight: 1.06
    letterSpacing: "-0.03em"
  statement:
    fontFamily: "IBM Plex Sans, Inter, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  title:
    fontFamily: "IBM Plex Sans, Inter, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  metric:
    fontFamily: "IBM Plex Sans, Inter, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.025em"
    fontFeature: "tabular-nums"
  body:
    fontFamily: "IBM Plex Sans, Inter, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.625
  label:
    fontFamily: "IBM Plex Sans, Inter, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.4
  mono:
    fontFamily: "IBM Plex Mono, ui-monospace, monospace"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
    fontFeature: "tabular-nums"
rounded:
  sm: "4px"
  md: "6px"
  control: "8px"
  well: "12px"
  card: "16px"
  pill: "9999px"
spacing:
  page-max: "1380px"
  header-desktop: "64px"
  header-mobile: "108px"
  card-pad: "28px"
  card-pad-quiet: "18px 24px"
  gutter: "24px"
  section-gap: "32px"
components:
  button-primary:
    backgroundColor: "{colors.accent-cobalt}"
    textColor: "{colors.surface-solid}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "14px 24px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
    textColor: "{colors.surface-solid}"
  button-secondary:
    backgroundColor: "{colors.surface-frosted}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "14px 24px"
  nav-pill-active:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.accent-cobalt}"
    rounded: "{rounded.pill}"
    padding: "6px 12px"
  header-control:
    backgroundColor: "{colors.surface-solid}"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  badge-testnet:
    backgroundColor: "{colors.testnet-soft}"
    textColor: "{colors.testnet}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  icon-well:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.accent-cobalt}"
    rounded: "{rounded.well}"
    size: "40px"
  card-primary:
    backgroundColor: "{colors.surface-frosted}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "28px"
---

# Design System: Arcis (USDC Liquid Meridian)

**Primary source of truth for all Arcis UI design, redesigns, and new features.** Token values and CSS classes live in [src/index.css](./src/index.css) (`[data-arcis-surface="light"]`, `.meridian-*`), and the reference implementation lives in [HomePage.tsx](./src/components/home/HomePage.tsx), [UsdcMeridianCanvas.tsx](./src/components/home/UsdcMeridianCanvas.tsx), [Header.tsx](./src/components/Header.tsx), [Footer.tsx](./src/components/Footer.tsx), [ArcisLogo.tsx](./src/components/common/ArcisLogo.tsx), and [CopilotRobotWidget.tsx](./src/components/copilot/CopilotRobotWidget.tsx). If this document and the CSS disagree, the CSS is what ships — update the document in the same change. Repo invariants are in [AGENTS.md](./AGENTS.md).

> **Current rollout status:** `src/App.tsx` sets `data-arcis-surface="light"` across all 8 tabs — `home` (Overview), `unified` (Unified Balance), `pools` (Earn & Borrow / Pools & Vault), `send` (Send), `swap` (Swap), `bridge` (Bridge), `ai-services` (AI Services), and `history` (History) — plus light `Header`, `Footer`, `ArcisLogo`, `BroadcastNotification`, `ReceiptModal`, `HistoryQuickPreviewPopover`, `UnifiedWalletModal`, the AI Services modal suite (`ProviderHubModal`, `RegisterServiceModal`, `SessionBudgetModal`, `ServicePlaygroundModal`), and the full Ask Arco suite (`CopilotRobotWidget`, `ArcCopilotDrawer`, `CopilotSlashMenu`, `CopilotSettingsModal`, `SessionKeyModal`, `InlineActionCard`, `CopilotSuccessReceipt`, `CopilotMessageContent`, `CopilotTokenIcon`, and `SessionCustodyNotice`). All workspace tabs use the calm Operate-mode `.meridian-operate-backdrop` (no 3D coin or chapter scroll-snapping). Treat **USDC Liquid Meridian** below as the **primary reference** for all UI work across the project; the Legacy Dark Surface appendix at the end is retained only for historical reference.

## Overview

**Creative North Star: "USDC Liquid Meridian"**

Arcis presents institutional stablecoin finance on Arc Layer-1 with daylight clarity: a porcelain-to-glacial sapphire atmosphere anchored by a single minted dollar. Instead of neon cyberpunk chrome, thick card borders, or terminal-style `//` headers, every surface balances crisp navy typography, sapphire-tinted frosted glass, disciplined cobalt accents, and subtle network-aware atmospheric washes so financial facts, fees, and mode boundaries read effortlessly.

When extending **USDC Liquid Meridian** from the Overview (`Persuade` mode) into operational workspace tabs (`Operate` mode: Unified Balance, Send, Swap, Bridge, Earn & Borrow / Pools, AI Services, History), carry over the exact palette, `--v2-*` tokens, `IBM Plex Sans` / `IBM Plex Mono` pairing, `.meridian-glass*` surface hierarchy, pill CTAs, hairline metric strips, focus rings, and restrained motion — while dropping scroll-locked chapters and heavy 3D backdrops behind dense tables or transaction forms.

**Key Characteristics:**
- **Porcelain & glacial daylight canvas**: Calm `#F6FAFF` base with mode-aware atmospheric washes (mint-sky on Arc Mainnet `5042`, soft amber-sky on Arc Testnet `5042002`).
- **Three-tier sapphire frosted glass**: Hierarchy conveyed by glass opacity, blur, and inner top specular highlight (`.meridian-glass`, `.meridian-glass-quiet`, `.meridian-glass-bar`) rather than dark drop shadows or heavy boxes.
- **High-contrast precision typography**: `IBM Plex Sans` for headlines, copy, and controls; `IBM Plex Mono` + `.v2-tabular` (`tabular-nums`) for metrics, chain IDs, badges, and financial figures.
- **Restrained cobalt & mode-semantic color**: Cobalt (`#0B53BF`) drives primary action; Mainnet emerald (`#087351` text / `#0C8A61` icon), Testnet amber (`#A3510A`), and danger crimson (`#C81E1E`) communicate real network and transaction state.
- **Plain, honest product copy**: Sentence-case titles, real mode-aware labels (`Earn & Borrow` vs `Pools & Vault`, no Faucet CTA in Mainnet, `Testnet` badges on Testnet-only features), zero fake demo widgets, and zero mentions of the disabled gasless relayer.
- **Global viewport scale**: `body` in `src/index.css` sets `zoom: 0.90;`. Account for this scale on viewport-height formulas, pointer geometry, and portaled overlays (see Layout & Legacy §4.5).

## Colors

A cool sapphire-and-porcelain institutional palette calibrated for WCAG AA contrast across frosted glass and atmospheric gradients, with mode-aware semantic tints.

### Primary & Atmospheric Accents
- **Meridian Cobalt** (`#0B53BF`, `--v2-accent`): Primary CTAs, active nav pills, focus rings (`.v2-focus-ring`), active rail bars, and tab progress fills.
- **Deep Cobalt** (`#084196`, `--v2-accent-hover`): Hover state for primary CTAs and small active text placed directly over mid/deep atmospheric washes (≥`5.42:1` AA).
- **USDC Blue** (`#2775CA`, `--v2-accent-mid`): Mid-tone brand blue for gradient transitions, tile top-edge accents, conduit streams, and the minted coin face.
- **Glacial Sky Highlight** (`#0EA5E9`): Decorative luminous highlight for scroll-depth rail start, aurora ribbons, conduit flow dashes, and the analyzing beacon dot on Ask Arco. Do not use for small body text.
- **Accent Ice Tint** (`#E8F1FD`, `--v2-accent-soft`): Icon wells, active desktop/mobile nav pills, and hover tints.

### Neutral & Surface Layers
- **Porcelain Canvas** (`#F6FAFF`, `--v2-canvas`): Base canvas behind `UsdcMeridianCanvas` and mobile nav fade edge.
- **Frosted White** (`rgba(255, 255, 255, 0.82)`, `--v2-surface`): Base translucent card surface token.
- **Pure White Solid** (`#FFFFFF`, `--v2-surface-solid`): Dropdown menu panels, header utility triggers, and solid light controls.
- **Subtle Ice Well** (`#EAF2FC`, `--v2-surface-subtle`): Dropdown hover rows, pill input tracks (Footer subscribe), and subtle control fills.
- **Hairline Cobalt Border** (`rgba(11, 83, 191, 0.13)`, `--v2-border`): Default dividers, hairline bars, dropdown borders, and table/strip rules.
- **Strong Cobalt Border** (`rgba(11, 83, 191, 0.28)`, `--v2-border-strong`): Hover borders and elevated pill outlines.
- **Control Border** (`#647D9B`, `--v2-control-border`): Non-text interactive form control borders (inputs, select triggers; `4.24:1` on `#FFFFFF`, WCAG 1.4.11).
- **Midnight Ink** (`#0B1A33`, `--v2-ink`): Headings, primary metric values, active labels, and `ArcisLogo variant="light"`.
- **Slate Navy Muted** (`#3A506E`, `--v2-ink-muted`): Body copy, descriptions, nav items, and controls over gradients or translucent glass (≥`4.68:1` AA over worst-case deep+wash; ≥`6.12:1` over glass cards).
- **Muted Steel Subtle** (`#556D8B`, `--v2-ink-subtle`): Secondary icons and micro-captions on **bright solid white cards only** — never over deep gradients or frosted glass.
- **Rail Dot Slate** (`#4C678A`, `--v2-rail-dot`): Non-text inactive indicators such as chapter rail dots (≥`3.31:1` across deep gradients+wash).

### Network & Semantic Status
- **Mainnet Emerald** (`#0C8A61`, `--v2-mainnet`): Dot/icon color for Arc Mainnet (`5042`) status indicators.
- **Mainnet Emerald Text** (`#087351`, `--v2-mainnet-text`): AA-compliant text on soft tint (≥`5.24:1`) and frosted glass (≥`4.55:1`). Use this — never raw `#0C8A61` — for text.
- **Mainnet Mint Tint** (`#E5F6EF`, `--v2-mainnet-soft`): Icon wells, success confirmation pills, and positive Mainnet badges.
- **Testnet Amber** (`#A3510A`, `--v2-testnet`): Dot, icon, and text for Arc Testnet (`5042002`) indicators, Faucet accents, and `Testnet` pills.
- **Testnet Cream Tint** (`#FEF3DC`, `--v2-testnet-soft`): Soft pill/badge background for Testnet states and warnings.
- **Danger Crimson** (`#C81E1E`, `--v2-danger`): Disconnect actions, unsupported network warnings, and error states.
- **Danger Blush Tint** (`#FDE8E8`, `--v2-danger-soft`): Hover/surface fill behind danger actions and alerts.
- **Modal Scrim** (`rgba(11, 26, 51, 0.25)`, `--v2-scrim`): Translucent overlay backdrop behind portaled light dialogs.

### Atmospheric Canvas Gradients (`UsdcMeridianCanvas` in `src/index.css`)
- **Base Field**: `linear-gradient(180deg, #F7FBFF 0%, #EBF4FF 52%, #EFF6FF 100%)`
- **Mid Wash — Mainnet**: `linear-gradient(135deg, #D6E9FE 0%, #E2F4FC 46%, #C7E2FC 100%)` + secondary mint-sky radial (`rgba(14, 165, 233, 0.26)` → `rgba(12, 138, 97, 0.14)`)
- **Mid Wash — Testnet**: `linear-gradient(135deg, #E4EEFC 0%, #FBF2DE 50%, #D6E7FC 100%)` + secondary amber-sky radial (`rgba(217, 155, 38, 0.24)` → `rgba(39, 117, 202, 0.14)`)
- **Deep Horizon**: `linear-gradient(180deg, #E4EFFD 0%, #CEDFF9 56%, #BED6F7 100%)`

### Named Color Rules
- **The Surface Token Rule.** Inside `[data-arcis-surface="light"]`, always consume `--v2-*` CSS variables and `.meridian-glass*` classes rather than raw Tailwind bright colors (`bg-blue-600`, `text-green-500`), raw `#0C8A61`/`#556D8B` text, or ad-hoc `bg-white/80..94` utilities (pinned on Overview by `src/components/home/__tests__/homePageOverview.test.ts`).
- **The Glass Contrast Rule.** On `.meridian-glass`, `.meridian-glass-quiet`, `.meridian-glass-bar`, or atmospheric washes, use `--v2-ink-muted` (`#3A506E`) for body/secondary copy and `--v2-accent-hover` (`#084196`) for small cobalt text over deep washes. Reserve `--v2-ink-subtle` (`#556D8B`) strictly for solid white surfaces.
- **The Never Color Alone Rule.** Always pair network, transaction, or warning states with text or a `lucide-react` icon (e.g., `Arc Mainnet` + dot, `Testnet` pill, `Switch Network` + `AlertTriangle`).

## Typography

**Display & Body Font:** `IBM Plex Sans` (`var(--v2-font-sans)`: `'IBM Plex Sans', 'Inter', system-ui, sans-serif`), loaded in [index.html](./index.html). Clean, humanist-grotesque precision built for dense financial copy and calm editorial hierarchy.
**Label & Numeric Mono Font:** `IBM Plex Mono` (`var(--v2-font-mono)`: `'IBM Plex Mono', ui-monospace, monospace`), loaded in [index.html](./index.html). Used sparingly for chain IDs, protocol tags, wallet addresses, and technical metadata.

### Hierarchy
- **Display / Hero H1** (`600`, `text-4xl sm:text-5xl lg:text-[4rem]`, `leading-[1.03]`, `tracking-[-0.035em]`, `text-balance`): Single primary page statement on Overview.
- **Section Headline / H2** (`600`, `text-3xl sm:text-4xl lg:text-[2.5rem]`, `leading-[1.06]`, `tracking-[-0.03em]`, `text-balance`): Chapter or major workspace section headings.
- **Focus Statement** (`600`, `text-2xl sm:text-[1.75rem]`, `leading-[1.2]`, `tracking-[-0.025em]`): Highlighted value/comparison statements inside focal glass cards.
- **Card Title / H3** (`600`, `text-xl sm:text-2xl`, `tracking-[-0.02em]`): Primary module and feature cards (`text-base font-semibold` on compact quiet rows).
- **Metric / KPI Value** (`600`, `text-2xl`, `tracking-tight`, `.v2-tabular`): Headline figures inside hairline strips and KPI cells. Always apply `.v2-tabular` (`font-variant-numeric: tabular-nums`).
- **Lead Body** (`400`, `text-base sm:text-lg`, `leading-relaxed`, `max-w-[48ch]`, `text-pretty`, `--v2-ink-muted`): Hero subhead and section intros.
- **Body / Card Copy** (`400`, `text-sm`, `leading-relaxed`, `--v2-ink-muted`; compact rows `text-xs sm:text-sm leading-snug`): Concise module descriptions and FAQ answers.
- **Nav Pill & Tab** (`600` active / `500` inactive, `text-[13px]` desktop / `text-xs` mobile, `whitespace-nowrap`): Single-line horizontal navigation and topic tabs.
- **CTA / Control Label** (`600`, `text-sm` hero CTAs / `text-xs` compact & header controls).
- **Technical Metadata** (`500`, `text-xs`, `var(--v2-font-mono)`, `.v2-tabular`): Protocol names (`Morpho / Aave V4 / Veda`, `13 chains`), chain IDs (`Arc Mainnet · 5042`), wallet addresses. Never use uppercase `//` developer-comment headers (`// ECOSYSTEM`) on light surfaces — use plain sentence case (`Product`, `Resources`, `Updates`).
- **Form Input Mobile Safeguard**: Use `text-base sm:text-[13px]` on text inputs (as in `Footer.tsx`) to prevent iOS auto-zoom on focus.

### Named Typography Rules
- **The Tabular Figures Rule.** Every balance, amount, chain ID, count, latency, or percentage uses `.v2-tabular` (`font-variant-numeric: tabular-nums`).
- **The Restraint Over Decoration Rule.** Never mix legacy `Space Grotesk` / `Space Mono` / `Outfit` into `[data-arcis-surface="light"]` screens; stick strictly to `IBM Plex Sans` + `IBM Plex Mono`.

## Layout

- **Primary container**: `w-full max-w-[1380px] mx-auto px-4 sm:px-6 md:px-8` (aligned across `App.tsx` main container, `Footer.tsx` light, and `UsdcMeridianCanvas.tsx`).
- **Grid rhythm**: 12-column desktop CSS Grid (`grid-cols-1 lg:grid-cols-12 gap-6` to `gap-8`), collapsing cleanly to single-column stack below `lg` (`1024px`). Metric strips use `grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-[var(--v2-border)]`.
- **Fixed header clearance**: Header is `h-16` (`64px`) at `xl` (`1280px+`) and `108px` (`6.75rem`) below `xl` (mobile nav bar row). Always pair the fixed header with a matching spacer (`h-[108px] xl:h-16 shrink-0`) and `scroll-padding-block-start`.
- **Global `zoom: 0.90` math**:
  - Viewport-height sections divide by `0.9`: `min-h-[calc(100dvh/0.9-6.75rem)] xl:min-h-[calc(100dvh/0.9-4rem)]` (Hero) and `min-h-[calc(100dvh/0.9)]` (chapters).
  - Pointer/anchor geometry from `getBoundingClientRect()` must normalize by `scaleX = rect.width / el.offsetWidth` and `scaleY = rect.height / el.offsetHeight` (see `HomePage.tsx` conduit measurements and `UsdcMeridianCanvas.tsx` `computeFooterPinOffset`).
- **Breakpoints**: Mobile `320px`–`639px` (check `320px` and `390px`), `sm: 640px`, `md: 768px`, `lg: 1024px` (desktop grid + conduits + chapter rail), `xl: 1280px` (inline desktop nav bar). Horizontal mobile nav scrolls with a `w-8` fade from `var(--v2-canvas)` to transparent.
- **Operate-mode adaptation**: Operational workspace tabs reuse the container width, hairline strips, 12-col rhythm, and `--v2-*` glass cards — skip full-viewport chapter scroll-snapping (`data-arcis-chapters`) and the 3D coin backdrop behind dense tables or forms.

## Elevation & Depth

Depth is expressed through **sapphire-tinted frosted glass layering** and hairline top specular highlights — never heavy dark drop shadows or thick borders.

### Three-Tier Glass Hierarchy (`src/index.css`)
1. **Primary Focal Glass (`.meridian-glass`)**: Primary interactive cards, hero secondary pills, active comparison card, open FAQ item.
   - Surface: `linear-gradient(155deg, rgba(255, 255, 255, 0.78) 0%, rgba(232, 243, 255, 0.68) 100%)`
   - Backdrop: `blur(22px) saturate(1.45)`
   - Border: `1px solid rgba(11, 83, 191, 0.11)`
   - Shadow: `inset 0 1px 0 rgba(255, 255, 255, 0.8), 0 18px 40px -24px rgba(11, 83, 191, 0.22)`
2. **Quiet Glass (`.meridian-glass-quiet`)**: Secondary stacked rows, collapsed FAQ items, utility notices, Pause/Resume toggle.
   - Surface: `linear-gradient(155deg, rgba(247, 251, 255, 0.68) 0%, rgba(234, 243, 255, 0.58) 100%)`
   - Backdrop: `blur(14px) saturate(1.25)`
   - Border: `1px solid rgba(11, 83, 191, 0.09)`
   - Shadow: `inset 0 1px 0 rgba(255, 255, 255, 0.68), 0 10px 26px -20px rgba(11, 83, 191, 0.16)`
3. **Horizon Strip Bar (`.meridian-glass-bar`)**: Boxless metric/specification strips bounded only by `border-y` and internal `divide-*` hairlines.
   - Surface: `rgba(244, 249, 255, 0.60)`
   - Backdrop: `blur(12px) saturate(1.2)`
- **Active Glass Modifier (`.meridian-glass-active`)**: `border-color: rgba(11, 83, 191, 0.2)`, `box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.88), 0 18px 42px -22px rgba(11, 83, 191, 0.24)`.

### Shadow Vocabulary
- **Primary Hero CTA**: `0 14px 32px -10px rgba(11, 83, 191, 0.52)`
- **Header Primary CTA**: `0 8px 18px -8px rgba(11, 83, 191, 0.5)`
- **Interactive Tile Hover**: `inset 0 1px 0 rgba(255, 255, 255, 0.92), 0 26px 52px -22px rgba(11, 83, 191, 0.26)`
- **Scrolled Sticky Header**: `bg-white/84 backdrop-blur-xl border-b border-[var(--v2-border)] shadow-[0_8px_28px_-16px_rgba(11,26,51,0.18)]` (transparent when `scrollY <= 4`)
- **Solid Dropdown Panels**: `bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-lg`
- **Active Chapter Rail Bar**: `0 0 12px rgba(11, 83, 191, 0.4)`
- **Floating Ask Arco Pill (light)**: `0 18px 40px -14px rgba(11, 83, 191, 0.30), 0 6px 16px -8px rgba(11, 26, 51, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.95)`

### Layer Stack (z-index)
`UsdcMeridianCanvas` (`0`) → `<main>` (`10`) / conduits (`10`) / cards (`20`) → Chapter rail (`40`) → Header (`50`) → Scroll progress rail (`60`) → Floating Ask Arco pill (`9999`) → Open Header menus (`10002` / `10005`) → `UnifiedWalletModal` (`10010`) → Skip link (`10020`) → WalletConnect / AppKit (`100050`). Nothing may cover WalletConnect.

## Shapes

- **Pills (`9999px` / `rounded-full`)**: Primary & secondary CTAs, navigation tabs, status/network badges, email subscribe capsule, Pause/Resume toggle, progress indicators, floating Ask Arco pill.
- **Cards (`16px` / `rounded-2xl`)**: Focal glass cards, quiet module rows, FAQ accordion cards, onboarding notice cards.
- **Icon Wells & Menus (`12px` / `rounded-xl`)**: `w-9 h-9` or `w-10 h-10` tinted icon containers (`bg-[var(--v2-accent-soft)]` or `bg-[var(--v2-mainnet-soft)]`) and light dropdown panels.
- **Utility Controls (`8px` / `rounded-lg`)**: Compact header Faucet/Explorer buttons, connected wallet triggers, dropdown menu items.
- **Inline Focus Surfaces (`4px`–`6px` / `rounded-sm`–`rounded-md`)**: Text links and wordmark buttons using `.v2-focus-ring`.
- **Dividers**: Single `1px` `var(--v2-border)` hairlines; centered luminous gradient hairline on top of the footer (`from-transparent via-[var(--v2-accent)]/35 to-transparent`).

## Components

Every component below has a working reference implementation in the repository.

### Primary CTA Button (`.meridian-cta-btn`)
High-emphasis action pill used for the primary conversion or transaction trigger (`HomePage.tsx`, `Header.tsx`).
- **Shape & spacing**: `rounded-full`, `px-6 py-3.5` (hero) or `px-4 py-1.5` (header).
- **Colors**: `bg-[var(--v2-accent)]` text `#FFFFFF`, hover `bg-[var(--v2-accent-hover)]`.
- **Signature sheen**: `::after` diagonal white glint sweeps on hover inside `@media (hover: hover) and (pointer: fine)` (`620ms cubic-bezier(0.16, 1, 0.3, 1)`).
- **States**: `active:scale-[0.97]`, `.v2-focus-ring`, trailing `ArrowRight` shifts `group-hover:translate-x-1`.

### Secondary Glass Button (`.meridian-glass .meridian-glass-btn`)
Calm, translucent secondary pill for alternate flows (e.g., `Explore Earn & Borrow`, `Request testnet funds`, `Open Circle sign-in`).
- **Shape & spacing**: `rounded-full`, `px-6 py-3.5` (compact `px-4 py-2 text-xs`).
- **Colors**: `--v2-ink` (or `--v2-accent` for soft inline triggers); hover brightens glass gradient and border to `rgba(11, 83, 191, 0.18)`.
- **States**: `active:scale-[0.97]`, `.v2-focus-ring`.

### Interactive Glass Tile (`.meridian-tile` > `.meridian-tile-surface`)
Card-as-button navigation module (`HomePage.tsx` Chapters 2 & 3).
- **Anatomy**: Stationary outer `<button class="meridian-tile ... rounded-2xl v2-focus-ring">` wrapping `.meridian-tile-surface` + `.meridian-glass` (focal) or `.meridian-glass-quiet` (stacked row). Keeping the outer button still eliminates hover-edge flicker.
- **Hover / Focus-visible**: Inner surface lifts `translateY(-4px)`, deepens shadow, and expands a `2px` top accent bar (`linear-gradient(90deg, transparent, #2775CA, #0EA5E9, transparent)`). Active state settles to `translateY(-1px) scale(0.985)`.
- **Interior rhythm**: Top row holds icon well (`w-10 h-10` or `w-9 h-9`, `rounded-xl`) + right mono metadata; title + concise description; footer hairline (`border-t var(--v2-border)`) with cobalt CTA label + `ArrowRight`.

### Horizon Specification Strip (`.meridian-glass-bar`)
Boxless horizontal metric strip anchored at the bottom of a hero or section header.
- **Anatomy**: `border-y border-[var(--v2-border)]`, 5-column responsive grid with `divide-y lg:divide-y-0 lg:divide-x divide-[var(--v2-border)]`.
- **Content**: Concise `.v2-tabular` headline figure (`text-2xl font-semibold`) + 1-line `--v2-ink-muted` explanation; final cell carries the live network dot (`--v2-mainnet` or `--v2-testnet`), mode label, and mono chain ID.

### Auto-Advancing Topic Tabs & Focus Card (`HomePage.tsx` Chapter 4)
Clean borderless tab switcher paired with a single focal glass card.
- **ARIA & keyboard**: `role="tablist"`, `role="tab"`, `aria-selected`, `aria-controls`, `role="tabpanel"`, roving `tabIndex` (`0` / `-1`), `ArrowLeft`/`ArrowRight`/`Home`/`End`.
- **Progress rail**: `2px` bottom bar in `--v2-accent` (`--compare-duration: 5600ms`), completed tabs at `bg-[var(--v2-accent)]/35`. Auto-rotation pauses on hover, focus, reduced motion, hidden tab, or explicit Pause/Resume toggle (`aria-pressed`).

### Glass Accordion (`.meridian-accordion-body` / `.meridian-accordion-inner`)
Smooth progressive-disclosure list without animating `height`.
- **Mechanics**: CSS Grid `grid-template-rows: 0fr` → `1fr` (`260ms cubic-bezier(0.16, 1, 0.3, 1)`), toggling `data-open`, `aria-expanded`, `aria-controls`, and `inert={!isOpen}` + `visibility: hidden` so collapsed controls leave tab order.
- **Visual shift**: Active panel upgrades from `.meridian-glass-quiet meridian-glass-interactive` to `.meridian-glass meridian-glass-active` with `--v2-accent` title and rotated `ChevronDown`.

### Navigation & Header (`Header.tsx` with `surface="light"`)
Fixed minimalist top bar that starts transparent over the porcelain canvas and acquires frosted glass on scroll (`scrollY > 4`).
- **Desktop (`xl+`)**: 3-column grid (`grid-cols-[auto_1fr_auto]`) with `ArcisLogo variant="light"` left, flow-centered text-only pill tabs (`justify-self-center`, `bg-[var(--v2-accent-soft)] text-[var(--v2-accent)]`), symmetric icon-only utility buttons (`Faucet` on Testnet, `Explorer` at `sm+`, `w-8 h-8 rounded-lg border-[var(--v2-border)]` with `title` + `aria-label`), solid white wallet triggers, and cobalt `Connect Wallet` pill right (`col-start-3`).
- **Dropdown menus**: `bg-[var(--v2-surface-solid)] border-[var(--v2-border)] shadow-lg rounded-xl p-1.5`, items `rounded-lg hover:bg-[var(--v2-surface-subtle)]`, danger item `--v2-danger` + `hover:bg-[var(--v2-danger-soft)]`.
- **Mobile (`< xl`)**: Horizontal scrollable pill row below the brand/actions row using `mx-auto` (no left-edge clipping on overflow) with right-edge fade below `md` from `--v2-canvas`.

### Footer (`Footer.tsx` with `surface="light"`)
`bg-white/80 backdrop-blur-2xl border-t border-[var(--v2-border)]` with centered luminous top hairline, 12-column grid (`Product`, `Resources`, `Updates`), pill email input (`bg-[var(--v2-surface-subtle)]`) with `role="status"` live region confirmation, and bottom bar with mono network indicator + smooth `Back to top` control. Mode-aware: hides `Faucet` link in Mainnet.

### Floating Assistant Pill (`CopilotRobotWidget.tsx` with `surface="light"`)
Closed light-surface pill using `.meridian-cta-btn.meridian-arco-pill`: frosted white-to-ice glass (`linear-gradient(135deg, rgba(255,255,255,0.94), rgba(232,241,253,0.88))`), minted cobalt medallion avatar (`#084196 → #0B53BF → #2775CA`), soft `#0EA5E9` sky beacon (`.meridian-live-ping` only while `isAnalyzing`).

### Motion, Easing & Paint Diet (Signature Component Behavior)
- **Easing curves**:
  - Primary / entrance / lift / accordion / glint: `cubic-bezier(0.16, 1, 0.3, 1)`
  - Card content swap: `cubic-bezier(0.23, 1, 0.32, 1)`
  - Retract / exit: `cubic-bezier(0.4, 0, 0.2, 1)`
- **Timing rhythm**: Press/hover color `150–220ms`, card lift & accordion `260–280ms`, reveal `520ms`, glint sweep `620ms`, compare exit/enter `140ms / 220ms`, topic autoplay `5600ms`.
- **Compositor-only**: Animate `transform`, `opacity`, `stroke-dashoffset`, or `grid-template-rows`. Never animate `top`, `left`, `width`, `height`, `margin`, or `padding`.
- **Tab-hidden freeze**: `src/App.tsx` toggles `.tab-hidden` on `<html>`, pausing all CSS animations (`.tab-hidden * { animation-play-state: paused !important; }`). JS `requestAnimationFrame` loops must also pause on `document.hidden`.
- **Reduced motion (allowlist, not wildcard)**: `@media (prefers-reduced-motion: reduce)` in `src/index.css` disables every `.meridian-*` / `.usdc-3d-*` / `.liquidity-conduit-*` / `.compare-*` animation and transition and locks `UsdcMeridianCanvas` to a static muted pose (`opacity: 0.38`). **Every new infinite animation class must be explicitly added to the reduced-motion block.**
- **Icons**: `lucide-react` (thin-to-medium strokes: `14–16px` inside buttons/pills, `16–20px` inside icon wells/headers), plus `@web3icons/react` or `PinnedIcons` for chain/token logos.

## Do's and Don'ts

### Do:
- **Do** treat **USDC Liquid Meridian** (`[data-arcis-surface="light"]`, `--v2-*`, `IBM Plex Sans`/`Mono`, `.meridian-glass*`) as the primary reference for all new screens, redesigns, and tab migrations.
- **Do** pair every color token with its verified contrast role: `--v2-ink` (`#0B1A33`) for headings, `--v2-ink-muted` (`#3A506E`) over gradients/glass, `--v2-mainnet-text` (`#087351`) for Mainnet text, `--v2-accent-hover` (`#084196`) for small cobalt text on deep washes.
- **Do** apply `.v2-tabular` (`font-variant-numeric: tabular-nums`) to all balances, metrics, percentages, counts, and chain IDs.
- **Do** use explicit transition property lists (e.g., `transition-[transform,background-color,border-color,box-shadow]`, `transition-colors`) and gate hover transforms/sheens inside `@media (hover: hover) and (pointer: fine)`.
- **Do** attach `.v2-focus-ring` to every interactive control on light surfaces and support full keyboard navigation (`Escape`, roving `tabIndex`, `inert` on collapsed accordions).
- **Do** keep every surface mode-aware (Mainnet emerald vs Testnet amber wash & labels, hiding Faucet on Mainnet, marking Testnet-only tools with `Testnet` pills, never advertising the disabled gasless relayer).
- **Do** design every money-screen state (loading skeleton, empty, unavailable `—` rather than `0.00`, stale/partial, pending with explorer link, success/error receipt) and verify at `320px`, `390px`, `768px`, `1024px`, and `1280px+`.
- **Do** register every new infinite animation inside `@media (prefers-reduced-motion: reduce)` in `src/index.css`.

### Don't:
- **Don't** use `transition-all` anywhere in Meridian components (enforced by `homePageOverview.test.ts`).
- **Don't** copy generic Tailwind bright colors (`bg-blue-600`, `text-green-500`, `text-emerald-400`), ad-hoc translucent whites (`bg-white/80..94`), or raw `#0C8A61` / `#556D8B` text over gradients or glass cards.
- **Don't** introduce dark obsidian defaults (`#07080d`, indigo/purple gradients, `Space Grotesk` / `Space Mono`, `// SECTION` uppercase labels) into new or migrated Meridian surfaces, and don't mix `--v2-*` light tokens inside unmigrated dark surfaces.
- **Don't** force full-viewport chapter scroll-snapping or the 3D coin backdrop onto dense operational workspace tables and forms.
- **Don't** signal status by color alone, nest conflicting interactive targets, or leave hidden accordion/tab content reachable by keyboard.
- **Don't** add fake demo workbenches, unverified metrics, or unbacked `0.00` fallbacks where a read failed.

### Pre-ship Checklist
- [ ] Uses `--v2-*` tokens, `IBM Plex Sans` / `IBM Plex Mono`, and `.meridian-glass*` (no `bg-white/80..94` or raw Tailwind colors).
- [ ] `.v2-tabular` on all numeric figures; verified AA text contrast over glass/gradients.
- [ ] Explicit `transition-[...]` (no `transition-all`) and `@media (hover: hover) and (pointer: fine)` on hover lifts/sheens.
- [ ] `.v2-focus-ring`, ARIA semantics, keyboard nav, and `inert` on collapsed panels.
- [ ] Loading, empty, unavailable (`—`), stale/partial, pending, and success/error states implemented.
- [ ] New infinite animations added to `@media (prefers-reduced-motion: reduce)` in `src/index.css`.
- [ ] Portaled overlays account for `body { zoom: 0.90 }` and respect z-index layering (below WalletConnect `100050`).
- [ ] Checked in both **Arc Mainnet (`5042`)** and **Arc Testnet (`5042002`)** modes and down to `320px`.

---

## Legacy Dark Surface Cleanup (Completed)

> **Historical note — cleanup complete.** All 8 tabs (`home`, `unified`, `pools`, `send`, `swap`, `bridge`, `ai-services`, and `history`), shared modals, error boundaries, and Ask Arco copilot components now render exclusively on `data-arcis-surface="light"` (**USDC Liquid Meridian**). The legacy dark obsidian `@theme`/`:root` tokens, dark JSX branches, legacy Google Fonts (`DM Sans`, `Outfit`, `Space Grotesk`, `Space Mono`), and dead v1 components (`PoolCard`, `PoolsHeroStats`, `ApsPrivacyButton`, `GaslessBadge`, `GaslessIconButton`, `SpendingCeilingBadge`) have been removed.

### Dark Tokens (`src/index.css` `@theme` and `:root`)
- **Surfaces & Borders**: `--color-brand-dark` (`#07080d`) / `#090a0f`, `--color-brand-card` (`#0f111a`), `--color-brand-card-light` (`#161926`), `.arcis-card` (`#111827`), `--color-brand-border` (`#1e2235`), `--color-brand-border-focus` (`#3b4261`).
- **Accents**: `--color-brand-primary` (`#6366f1`), `--color-brand-secondary` (`#a855f7`), `--color-brand-accent` (`#06b6d4`), `--purple-1` (`#9896ff`), `--purple-2` (`#978eff`), `--earned-green` (`#01d062`), `--usdc-1` (`#2775ca`), `--primary-colors--protocol-navy` (`#1b3158`), `--primary-colors--validator-blue` (`#2f578c`), `--secondary-colors--sky-sync` (`#acc6e9`), `--secondary-colors--static-ether` (`#d5e0e7`), `--secondary-colors--blockstream-gold` (`#e9a13f`).
- **Text Tiers**: `#ffffff`, `--fp-2` (`rgba(255,255,255,0.9)`), `--fp-3` (`rgba(255,255,255,0.65)`), `--fp-4` (`rgba(255,255,255,0.45)`).
- **Fonts**: `Space Grotesk` (`--fonts--space-grotesk`, metrics/amounts), `Space Mono` (`--fonts--space-mono`, eyebrows/badges/hashes), `Inter` (`--font-app`), `Outfit` (`--font-display`), `DM Sans` (`--fonts--dm-sans`).
- **Status Tokens (`--status-*`)**: each defines `-fg`, `-accent`, `-bg`, `-border`, `-glow` — `success` (`#01d062`), `pending` (`#9896ff`), `info` (`#acc6e9`), `cancelled` (`#e9a13f`), `error` (`#f87171`). AI Services uses `STATUS_TONES` in [src/components/marketplace/marketplaceDesign.ts](./src/components/marketplace/marketplaceDesign.ts).
- **Dark Primitives**: `.ub-hero-card`, `.arc-card`, `.arcis-card`, `.glass-panel`, `.arc-btn`, `.ub-action-btn`, `FintechActionButton` ([FintechActionButton.tsx](./src/components/fintech/FintechActionButton.tsx)), `.ub-amount-input`, `.ub-select-trigger`, `.ub-select-menu` (`z-index: 200`), `.ub-live-badge`, `.ub-pending-badge`, `.ub-pct-badge`, `.pool-filter`, `.pool-dialog`, `.pool-tab`. Focus ring inside `.ub-screen` is automatic; elsewhere add `.ai-focus-ring`.
- **GaslessBadge**: removed (unused while the relayer is disabled).

### §4.5 Portaled Dialogs & `zoom: 0.90` (Applies to Both Surfaces)
- Portal overlays to `document.body` via `createPortal` so card `overflow` / stacking contexts never clip them.
- Add `.modal-unzoom-100` (`zoom: 1.1111`) when a dialog panel must render at true size (`EarnActionModal`, `BorrowActionModal`). `vw` is unzoomed, so visible width inside `body` is `100vw / 0.9`.
- Provide `role="dialog"`, `aria-modal="true"`, accessible name, `Escape` close, focus entry & return, and `useBodyScrollLock`.
- Keep Close/Apply outside scroll regions on mobile bottom sheets (`< 640px`).

### §4.6 Data & Transaction States (Applies to Both Surfaces)
| State | What to show |
| :--- | :--- |
| Loading | Skeleton (`.ub-skeleton` or light equivalent) matching final layout dimensions |
| Empty | What belongs here and the next step (`.ub-empty-state` or light card equivalent) |
| Unavailable | A dash (`—`) and a retry — never `0.00` for an unreadable read |
| Stale or partial | Last known data, labeled as such (Mainnet pools keep `positionState` safety guards without inline `PositionStatus` banners) |
| Pending transaction | Explorer link and pending status — no success styling until receipt confirms |
| Success / Failed | `UnifiedSuccessReceipt` with settled amounts, or reason and next step |

Before any signature, show the network, token, exact amount, fees, and (for borrowing) resulting health factor. Mainnet actions must be unmistakably recognizable as Mainnet.

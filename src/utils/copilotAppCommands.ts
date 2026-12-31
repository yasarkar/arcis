// Commands that move no funds: open a tab, change the network mode, show the balance or the history.
// A command counts only when it is the whole message, so "open the bridge tab and send 5 USDC", a question
// about a tab or a sentence with an amount never matches. `classifyCopilotIntent` calls the reader first:
// "köprü" and "send" also name transactions.
import type { NetworkMode } from '../config/networks/networkRegistry.js'
import type { CopilotActionPayload, TabNavigationOptions } from '../types/marketplace.js'
import { answerContactCommand, type ContactCommand } from './copilotContacts.js'
import { describeMainnetPortfolio, describeTestnetBalances, type PortfolioPromptInput } from './portfolioPrompt.js'

type AppTab = 'home' | 'unified' | 'send' | 'swap' | 'bridge' | 'pools' | 'ai-services' | 'history'
export type CopilotAppCommand =
  | { kind: 'tab'; tab: AppTab | 'earn' | 'borrow' }
  | { kind: 'network'; mode: NetworkMode }
  | { kind: 'balance' }
  /** Saves, removes or lists the names of saved recipients in this browser. */
  | { kind: 'contact'; contact: ContactCommand }

export interface AppCommandReply {
  message: string
  actionPayload?: CopilotActionPayload
  openTab?: { tab: AppTab; options?: TabNavigationOptions }
  keepsDraft: true
}

/** Names in folded, lower-case text without punctuation. */
const TAB_NAMES: Array<[AppTab | 'earn' | 'borrow', string]> = [
  ['home', 'home|overview|dashboard|ana ?sayfa|genel bakis'],
  ['unified', 'unified(?: balance)?|gateway|birlesik bakiye'],
  ['send', 'send|transfer|gonder(?:im|me)?'],
  ['swap', 'swap|takas'],
  ['bridge', 'bridge|kopru(?:leme)?'],
  ['earn', 'earn'],
  ['borrow', 'borrow|borc|kredi'],
  ['pools', 'pools?|vaults?|earn (?:and )?borrow|havuz|likidite|kasa'],
  // The "â" of "zekâ" is not a plain letter, so it arrives as a space.
  ['ai-services', 'ai services?|ai servis|marketplace|yapay zeka? servis'],
  ['history', '(?:(?:my )?(?:recent |last |latest )?(?:transaction|tx|transfer) )?history|(?:my )?(?:recent |last |latest )?transactions|(?:son )?islemler|(?:islem )?gecmis'],
]

const EN_ASK = '(?:(?:can|could|would|will) you |i (?:want|need|would like) to |let s )?'
const TR_ENDING = '[a-z]{0,6}'
/** "Swap'i", "testnet'e": the apostrophe became a space. */
const TR_CASE = '(?: [a-z]{1,3})?'
const TR_OPEN = '(?:ac(?:ar misin|abilir misin|mak istiyorum|sana)?|git(?:mek istiyorum|sene)?|gider misin|gidelim|gec(?:er misin|mek istiyorum|elim)?|gotur(?:ur musun)?|goster(?:ir misin|sene)?)'
const whole = (pattern: string) => new RegExp(`^(?:${pattern})$`)

const TAB_RULES = TAB_NAMES.map(([tab, names]) => ({
  tab,
  rule: whole([
    `${EN_ASK}(?:open|go(?: back)? to|take me to|navigate to|switch to)(?: the| my)? (?:${names})(?: tab| page| screen| section)?`,
    // "show the pool" may ask for data; with "tab" it names the place.
    `${EN_ASK}(?:show|view|see)(?: me)?(?: the| my)? (?:${names}) (?:tab|page|screen|section)`,
    `(?:the )?(?:${names}) (?:tab|page|sekmesi|sayfasi)`,
    `(?:${names})${TR_ENDING}(?: (?:sekme|sayfa|ekran|bolum)${TR_ENDING})?${TR_CASE} ${TR_OPEN}`,
  ].join('|')),
}))
/** The history needs no "tab": "show my transactions", "son işlemlerim". */
const HISTORY = whole([
  `${EN_ASK}(?:show|view|see|list|check)(?: me)?(?: the| my)? (?:(?:recent|last|latest) )?(?:(?:(?:transaction|tx|transfer) )?history|transactions)`,
  'my (?:(?:recent|last|latest) )?(?:(?:transaction|tx|transfer) history|transactions)',
  `(?:son )?(?:islemlerim|islem gecmisi?m)${TR_ENDING}(?: (?:goster(?:ir misin)?|listele|getir|neler|nerede))?`,
].join('|'))

const MODE = '(?:arc )?(testnet|mainnet)'
const NETWORK_RULES = [
  `${EN_ASK}(?:switch|change|go|move)(?: me)?(?: back)?(?: the| my)?(?: network| mode)?(?: back)? to (?:the )?${MODE}(?: mode| network)?`,
  `${EN_ASK}(?:use|open|enable) (?:the )?${MODE}(?: mode| network)?`,
  `${MODE}[a-z]{0,3}(?: (?:ag|mod)${TR_ENDING})?${TR_CASE} (?:${TR_OPEN}|gecir|gecis yap|don)`,
  `(?:ag|mod)${TR_ENDING}${TR_CASE} ${MODE}[a-z]{0,3}${TR_CASE} (?:yap|olsun|al|cevir|degistir|gecir)`,
].map(whole)

const HELD = '(?:usdc|eurc|weth|eth|cirbtc|token|coin|wallet|cuzdan|hesap|gateway|total|toplam|current|guncel|mevcut|live|canli)'
const BALANCE = whole([
  `(?:${EN_ASK}(?:show|check|view|see|get|list|tell)(?: me)? |what (?:is |s |are )|whats |how much is )?my (?:${HELD} )*balances?`,
  `(?:(?:show|check|view|get)(?: me)?(?: the)? )?(?:${HELD} )*balances?`,
  `how (?:much|many) ${HELD}s? (?:do i have|have i got|is in my wallet)(?: left)?`,
  'what (?:do i have|is|s) in my wallet',
  `(?:${HELD}[a-z]{0,4} )*bakiye(?:ler)?(?:im|m)?i?(?: (?:goster(?:ir misin)?|listele|nedir|ne|ne kadar|kac|sorgula|kontrol et|getir|soyle))?`,
  `(?:cuzdanimda |hesabimda )?(?:ne kadar|kac) ${HELD}[a-z]{0,3}${TR_CASE} var`,
  '(?:cuzdanimda|hesabimda) (?:ne|neler|ne kadar|ne kadar para|kac para) var',
].join('|'))

/** `plainText` is folded and lower-case, with punctuation replaced by single spaces. */
export function readCopilotAppCommand(plainText: string): CopilotAppCommand | undefined {
  const text = plainText.replace(/\b(?:lutfen|please|hemen|simdi|bana|beni)\b/g, ' ').replace(/\s+/g, ' ').trim()
  if (!text || /\d/.test(text)) return undefined
  for (const rule of NETWORK_RULES) {
    const mode = rule.exec(text)?.[1]
    if (mode) return { kind: 'network', mode: mode as NetworkMode }
  }
  if (BALANCE.test(text)) return { kind: 'balance' }
  if (HISTORY.test(text)) return { kind: 'tab', tab: 'history' }
  const tab = TAB_RULES.find(({ rule }) => rule.test(text))?.tab
  return tab ? { kind: 'tab', tab } : undefined
}

const TAB_LABELS: Record<AppTab, string> = {
  home: 'Overview', unified: 'Unified Balance', send: 'Send', swap: 'Swap', bridge: 'Bridge', pools: 'Pools', 'ai-services': 'AI Services', history: 'History',
}

/** Changing the mode swaps test money for real money, so a sentence only offers the button. */
const switchCard = (mode: NetworkMode): CopilotActionPayload => ({
  type: 'switch_network', title: mode === 'mainnet' ? 'Switch to Arc Mainnet' : 'Switch to Arc Testnet', data: { networkMode: mode },
})

/** Loans exist only on Mainnet: Testnet has the Arcis pools and vault. A loan request opens no card here, not even the network one. */
export function borrowNeedsMainnetReply(): AppCommandReply {
  return {
    message: '<strong>Borrowing works only on Arc Mainnet.</strong>\n\nArcis has no lending market on Arc Testnet, so nothing was prepared. A Mainnet loan uses real funds. To go there, write "switch to mainnet", then ask for the loan again.',
    keepsDraft: true,
  }
}

/** The Arcis vault on Testnet is another product, so a deposit meant for Aave must not go there. */
export function lenderNeedsMainnetReply(): AppCommandReply {
  return {
    message: '<strong>Aave, Morpho and Veda work only on Arc Mainnet.</strong>\n\nNothing was prepared, and your funds do not go to another vault instead. Mainnet uses real funds: to go there, write "switch to mainnet", then ask again.',
    keepsDraft: true,
  }
}

export function answerCopilotAppCommand(
  command: CopilotAppCommand,
  networkMode: NetworkMode,
  portfolio?: PortfolioPromptInput | null,
  walletAddress?: string
): AppCommandReply {
  if (command.kind === 'contact') return { message: answerContactCommand(command.contact, walletAddress), keepsDraft: true }
  if (command.kind === 'balance') {
    return { message: networkMode === 'mainnet' ? describeMainnetPortfolio(portfolio) : describeTestnetBalances(portfolio), keepsDraft: true }
  }
  if (command.kind === 'network') {
    const name = command.mode === 'mainnet' ? 'Arc Mainnet' : 'Arc Testnet'
    if (command.mode === networkMode) return { message: `You are already on ${name}.`, keepsDraft: true }
    return {
      message: command.mode === 'mainnet'
        ? 'Arc Mainnet uses real funds. Switching clears the forms you have filled in; press the button to continue.'
        : 'Arc Testnet uses free test tokens. Switching clears the forms you have filled in; press the button to continue.',
      actionPayload: switchCard(command.mode),
      keepsDraft: true,
    }
  }
  const { tab } = command
  if (tab === 'borrow' && networkMode === 'testnet') return borrowNeedsMainnetReply()
  if (tab === 'earn' || tab === 'borrow' || tab === 'pools') {
    const isMainnet = networkMode === 'mainnet'
    return {
      message: `Opened the ${isMainnet ? 'Earn & Borrow' : TAB_LABELS.pools} tab.`,
      openTab: { tab: 'pools', ...(isMainnet && tab !== 'pools' ? { options: { poolsPrefill: { subTab: tab } } } : {}) },
      keepsDraft: true,
    }
  }
  return {
    message: tab === 'history' ? 'Opened the History tab. Your transactions are listed there.' : `Opened the ${TAB_LABELS[tab]} tab.`,
    openTab: { tab },
    keepsDraft: true,
  }
}

// Chain extraction for Ask Arco commands (Turkish + English).
//
// Rule: a chain the user named is either resolved exactly or refused. Nothing here falls back to a
// default destination, because a guessed chain moves real funds to a place the user did not ask for.
import { getCctpxEligibleChainsForMode, getNonUsdcRoutePartners, isBridgeRouteSupported } from '../config/bridgeRouteMatrix.js'
import {
  findNetworkKey,
  getActiveArcKey,
  getNetwork,
  type NetworkMode,
} from '../config/networks/networkRegistry.js'
import {
  ALIASES,
  CASE,
  findChainNames,
  foldChainText,
  NETWORK_NOUN,
  TESTNET_ONLY_ALIASES,
  type ChainRole,
  type ScanContext,
} from './copilotChainNames.js'
import { copilotInstructionText } from './copilotIntent.js'

export interface ChainMention {
  /** Registry key for the active mode; undefined when the name belongs to the other environment. */
  key?: string
  label: string
  role?: ChainRole
}

export interface ChainScan {
  mentions: ChainMention[]
  /** Names used where a chain belongs that this app does not know (e.g. "Tron"). */
  unknown: string[]
  /** The folded instruction without the chain names, so "on Ethereum" is never read as the ETH token. */
  rest: string
  /** The message names the other environment without a network: "testnette", "1 testnet USDC". */
  otherMode?: true
}

const NOT_A_CHAIN = new Set([
  'my', 'the', 'a', 'an', 'it', 'this', 'that', 'me', 'him', 'her', 'them', 'us', 'all', 'our', 'your', 'which',
  'wallet', 'address', 'account', 'recipient', 'vault', 'pool', 'gateway', 'cctp', 'circle', 'balance', 'funds',
  'another', 'other', 'same', 'supported', 'behalf', 'time', 'bridge', 'move', 'transfer', 'send', 'want', 'like',
  'need', 'going', 'over', 'back', 'dollars', 'stablecoins', 'please', 'swap', 'ask', 'arco', 'arcis', 'dex',
  'usdc', 'usd', 'dolar', 'eurc', 'eur', 'euro', 'avro', 'weth', 'btc', 'wbtc', 'cirbtc', 'bitcoin', 'afusdc',
  'ana', 'test', 'mainnet', 'testnet', 'devnet', 'network', 'chain', 'ayni', 'bu', 'su', 'o', 'hedef', 'kaynak',
  'baska', 'diger', 'farkli', 'hangi', 'bir', 'cuzdan', 'cuzdanim', 'cuzdanima', 'cuzdanimdan', 'adres', 'hesap',
  'hesabim', 'hesabima', 'hesabimdan', 'kopru', 'slippage', 'tolerans', 'change', 'set', 'update', 'switch', 'make',
  'use', 'new', 'yeni', 'on', 'to', 'from', 'via', 'and', 'with', 'destination', 'source', 'target', 'half', 'hepsi',
])

export function scanCopilotChains(prompt: string, mode: NetworkMode, context: ScanContext): ChainScan {
  const { mentions: names, rest: text } = findChainNames(foldChainText(copilotInstructionText(prompt)), context)
  const mentions = names.map(({ alias, env, label, role }): ChainMention => {
    const testnetName = TESTNET_ONLY_ALIASES.includes(alias) || /sepolia|test|devnet|amoy|fuji|hoodi|atlantic|apothem/.test(env)
    const wrongMode = mode === 'mainnet' ? testnetName : /main/.test(env)
    return { label, role, ...(wrongMode ? {} : { key: findNetworkKey(alias.name, mode) }) }
  })

  const unknown: string[] = []
  const note = (word: string | undefined) => {
    if (word && !NOT_A_CHAIN.has(word) && !ALIASES.some((a) => a.token && a.pattern === word) && !unknown.includes(word)) unknown.push(word)
  }
  const prepositions = context === 'bridge' ? 'from|to|into|onto|on|via' : 'on|via'
  for (const m of text.matchAll(new RegExp(`\\b(?:${prepositions}) (?:the |my )?([a-z][a-z0-9-]*)`, 'g'))) note(m[1])
  for (const m of text.matchAll(new RegExp(`(?<![a-z0-9'])([a-z][a-z0-9]*)(?:'[a-z]+)?${NETWORK_NOUN}`, 'g'))) note(m[1])
  const cases = context === 'bridge' ? CASE : 'nda|nde|da|de|ta|te'
  for (const m of text.matchAll(new RegExp(`(?<![a-z0-9'])([a-z][a-z0-9]*)'(?:${cases})(?![a-z0-9])`, 'g'))) note(m[1])
  if (context === 'bridge') {
    for (const m of text.matchAll(/(?<![a-z0-9'])([a-z][a-z0-9]*) ?->/g)) note(m[1])
    for (const m of text.matchAll(/-> ?([a-z][a-z0-9]*)/g)) note(m[1])
  }

  const other = mode === 'mainnet'
    ? /(?<![a-z0-9'])(?:test ?net|devnet|test (?=(?:ag|network|usdc|eurc|w?eth|cirbtc|token)))/
    : /(?<![a-z0-9'])(?:main ?net|ana ?(?=ag))/
  return { mentions, unknown, rest: text, ...(other.test(text) ? { otherMode: true as const } : {}) }
}

export type ChainResolution<T> = ({ ok: true } & T) | { ok: false; message: string }

const refuse = (title: string, detail: string): { ok: false; message: string } => ({
  ok: false,
  message: `<strong>${title}</strong><br/><br/>${detail}`,
})

function modeLabel(mode: NetworkMode): string {
  return mode === 'mainnet' ? 'Mainnet' : 'Testnet'
}

export function rejectUnusable(scan: ChainScan, mode: NetworkMode): { ok: false; message: string } | undefined {
  if (scan.otherMode) {
    return {
      ok: false,
      message: mode === 'mainnet'
        ? '<strong>You are in Mainnet mode.</strong>\n\nNothing was prepared. You named Testnet, but a card opened here would spend real funds. Write "switch to testnet" / "testnet\'e geç" first, then ask again.'
        : '<strong>You are in Testnet mode.</strong>\n\nNothing was prepared. You named Mainnet, which uses real funds. Write "switch to mainnet" / "mainnet\'e geç" first, then ask again.',
    }
  }
  const wrong = scan.mentions.find((m) => !m.key && m.role !== 'replaced')
  const name = wrong?.label || scan.unknown[0]
  if (!name) return undefined
  return refuse(
    'Unsupported network / Desteklenmeyen ağ.',
    `"${name}" is not available in ${modeLabel(mode)} mode, so no transaction was prepared. / "${name}" ${modeLabel(mode)} modunda kullanılamıyor; işlem hazırlanmadı.`
  )
}

const distinct = (mentions: ChainMention[]): string[] => [...new Set(mentions.map((m) => m.key!))]
const displayName = (key: string): string => getNetwork(key)?.name || key

/** The networks a non-USDC token can move between in this mode, for the reply to an unsupported route. */
function tokenNetworks(token: string, mode: NetworkMode): string {
  return Object.keys(getCctpxEligibleChainsForMode(mode))
    .filter((key) => getNonUsdcRoutePartners(token, key).length > 0)
    .map(displayName)
    .join(', ')
}

function checkRoute(from: string, to: string, token: string, mode: NetworkMode): { ok: false; message: string } | undefined {
  if (from === to) {
    return refuse('Choose two different networks / İki farklı ağ seçin.', `Both sides are ${displayName(from)}.`)
  }
  if (!isBridgeRouteSupported(token, from, to)) {
    return refuse(
      'Route not supported / Rota desteklenmiyor.',
      token === 'USDC'
        ? `USDC cannot be bridged from ${displayName(from)} to ${displayName(to)} in this app.`
        : `${token} cannot be bridged from ${displayName(from)} to ${displayName(to)} in this app. It moves between these networks: ${tokenNetworks(token, mode)}.`
    )
  }
  return undefined
}

/** Resolves both ends of a bridge for `token`. Arc is implied for the side the user leaves out, never another chain. */
export function resolveBridgeChains(prompt: string, mode: NetworkMode, token = 'USDC'): ChainResolution<{ from: string; to: string }> {
  const scan = scanCopilotChains(prompt, mode, 'bridge')
  const rejected = rejectUnusable(scan, mode)
  if (rejected) return rejected
  const arc = getActiveArcKey(mode)
  const ask = refuse(
    'Which networks? / Hangi ağlar?',
    token === 'USDC' || token === 'EURC'
      ? `Please name the source and destination, e.g. "bridge 50 ${token} from Arc to Base" / "50 ${token}'yi Arc'tan Base'e köprüle".`
      : `Please name the source and destination, e.g. "bridge 0.1 ${token} from Ethereum to Arc" / "Ethereum'dan Arc'a 0.1 ${token} köprüle".`
  )
  const froms = distinct(scan.mentions.filter((m) => m.role === 'from'))
  const tos = distinct(scan.mentions.filter((m) => m.role === 'to'))
  const rest = distinct(scan.mentions.filter((m) => m.role !== 'from' && m.role !== 'to')).filter(
    (key) => !froms.includes(key) && !tos.includes(key)
  )
  if (froms.length > 1 || tos.length > 1 || rest.length > 1) return ask
  let from: string | undefined = froms[0]
  let to: string | undefined = tos[0]
  if (rest.length === 1) {
    if (from && to) return ask
    if (to) from = rest[0]
    else to = rest[0]
  }
  if (!from && to && to !== arc) from = arc
  if (!to && from && from !== arc) to = arc
  if (!from || !to) return ask
  return checkRoute(from, to, token, mode) || { ok: true, from, to }
}

/** Applies a correction such as "Base yerine Polygon" or "actually from Arbitrum" to an existing bridge draft. */
export function reviseBridgeChains(
  prompt: string,
  mode: NetworkMode,
  draft: { from: string; to: string },
  token = 'USDC'
): ChainResolution<{ from: string; to: string }> {
  const scan = scanCopilotChains(prompt, mode, 'bridge')
  const rejected = rejectUnusable(scan, mode)
  if (rejected) return rejected
  const ask = refuse(
    'Which network should change? / Hangi ağ değişsin?',
    `Say it as "change destination to Polygon" or "from Arbitrum" / "hedef Polygon'a olsun" veya "Arbitrum'dan olsun".`
  )
  const replaced = distinct(scan.mentions.filter((m) => m.role === 'replaced' && m.key))
  const froms = distinct(scan.mentions.filter((m) => m.role === 'from'))
  const tos = distinct(scan.mentions.filter((m) => m.role === 'to'))
  const rest = distinct(scan.mentions.filter((m) => !m.role || m.role === 'on'))
  // "change source to Base", "kaynak Base olsun": the word names the end, not the "to" in front of the network.
  const named = [...froms, ...tos, ...rest]
  if (replaced.length === 0 && named.length === 1 && /\b(?:source|origin|kaynak|cikis)\b/.test(scan.rest)) {
    return checkRoute(named[0], draft.to, token, mode) || { ok: true, from: named[0], to: draft.to }
  }
  if (froms.length > 1 || tos.length > 1 || rest.length > 1 || replaced.length > 1) return ask
  let { from, to } = draft
  if (replaced.length === 1) {
    const next = rest[0] || tos[0] || froms[0]
    if (!next) return ask
    if (replaced[0] === from) from = next
    else if (replaced[0] === to) to = next
    else return ask
  } else {
    if (froms[0]) from = froms[0]
    if (tos[0]) to = tos[0]
    if (rest[0]) {
      if (tos[0]) return ask
      to = rest[0]
    }
  }
  return checkRoute(from, to, token, mode) || { ok: true, from, to }
}

/** The one chain a send or swap runs on; `fallback` applies only when the user named no chain at all. */
export function resolveSingleChain(
  prompt: string,
  mode: NetworkMode,
  context: 'send' | 'swap',
  fallback: string
): ChainResolution<{ key: string }> {
  const scan = scanCopilotChains(prompt, mode, context)
  const rejected = rejectUnusable(scan, mode)
  if (rejected) return rejected
  const keys = distinct(scan.mentions.filter((m) => m.role !== 'replaced'))
  if (keys.length > 1) {
    return refuse(
      'Choose one network / Tek ağ seçin.',
      `A ${context} runs on one network, but you named ${keys.map(displayName).join(', ')}.`
    )
  }
  const key = keys[0] || fallback
  if (/^Solana/.test(key)) {
    return refuse('Unsupported network / Desteklenmeyen ağ.', `${displayName(key)} is not supported for EVM ${context}s.`)
  }
  return { ok: true, key }
}

// Chain names as people write them (Turkish + English), independent of the network mode.
// `copilotChains.ts` maps the names to registry keys; the intent rules only need to know which ends were named.

export type ChainRole = 'from' | 'to' | 'on' | 'replaced'
export type ScanContext = 'bridge' | 'send' | 'swap'

export interface ChainAlias {
  pattern: string
  name: string
  /** Also an everyday word or ticker: counts as a chain only in an explicit chain position. */
  weak?: boolean
  /** Also a token on swap surfaces ("swap USDC to ETH"): there it needs "on X" or "X network". */
  token?: boolean
}

// `name` is resolved through the registry, which maps it to the active environment.
export const ALIASES: ChainAlias[] = [
  { pattern: 'world ?chain', name: 'world' },
  { pattern: 'x ?layer', name: 'xlayer' },
  { pattern: 'arbitrum(?: one)?', name: 'arbitrum' },
  { pattern: 'hyper ?evm', name: 'hyperevm' },
  { pattern: 'avalanche', name: 'avalanche' },
  { pattern: 'injective', name: 'injective' },
  { pattern: 'optimism', name: 'optimism' },
  { pattern: 'ethereum', name: 'ethereum', token: true },
  { pattern: 'unichain', name: 'unichain' },
  { pattern: 'polygon', name: 'polygon' },
  { pattern: 'solana', name: 'solana' },
  { pattern: 'cronos', name: 'cronos' },
  { pattern: 'pharos', name: 'pharos' },
  { pattern: 'linea', name: 'linea' },
  { pattern: 'monad', name: 'monad' },
  { pattern: 'sonic', name: 'sonic' },
  { pattern: 'base', name: 'base' },
  { pattern: 'arc', name: 'arc' },
  { pattern: 'plasma', name: 'plasma', weak: true },
  { pattern: 'plume', name: 'plume', weak: true, token: true },
  { pattern: 'morph', name: 'morph', weak: true },
  { pattern: 'codex', name: 'codex', weak: true },
  { pattern: 'world', name: 'world', weak: true },
  { pattern: 'edge', name: 'edge', weak: true },
  { pattern: 'ink', name: 'ink', weak: true },
  { pattern: 'sei', name: 'sei', weak: true, token: true },
  { pattern: 'xdc', name: 'xdc', weak: true, token: true },
  { pattern: 'matic', name: 'polygon', weak: true, token: true },
  { pattern: 'avax', name: 'avalanche', weak: true, token: true },
  { pattern: 'eth', name: 'ethereum', weak: true, token: true },
  { pattern: 'pol', name: 'polygon', weak: true, token: true },
  { pattern: 'sol', name: 'solana', weak: true, token: true },
  { pattern: 'inj', name: 'injective', weak: true, token: true },
  { pattern: 'arb', name: 'arbitrum', weak: true, token: true },
  { pattern: 'op', name: 'optimism', weak: true, token: true },
]
// Testnet names that identify a chain without its brand name.
export const TESTNET_ONLY_ALIASES: ChainAlias[] = [
  { pattern: 'sepolia', name: 'ethereum' },
  { pattern: 'amoy', name: 'polygon' },
  { pattern: 'fuji', name: 'avalanche' },
  { pattern: 'apothem', name: 'xdc' },
]

const ENV_WORD = '(?: (?:sepolia|testnet|test ?net|devnet|mainnet|main ?net|pos|amoy|fuji|hoodi|atlantic|apothem))*'
export const NETWORK_NOUN = '(?: (?:ana ?|test ?)?(?:ag|network|zincir|chain)(?:i|in|a|e|u|inda|inde|unde|ina|ine|une|indan|inden|unden|da|de|dan|den|undeki|indaki|indeki)?(?![a-z]))'
export const CASE = 'ndan|nden|dan|den|tan|ten|nda|nde|da|de|ta|te|ya|ye|na|ne|a|e'
const SUFFIX = `(?:'[a-z]+| (?:dan|den|tan|ten|ya|ye)(?![a-z0-9])|(?:${CASE})(?![a-z0-9']))?`

/** "vitalik.eth", "pay.vitalik.eth'e". One or two digits before ".eth" is a mistyped amount, not a name. */
const ENS_NAME = /(?<![\p{L}\d._-])(?!\d{1,2}\.eth)(?:[\p{L}\d_-]+\.)+eth(?:['’`´]\p{L}+)?(?![\p{L}\d])/giu

/** True when the text names an ENS address. The app cannot resolve one, so it is refused, never guessed. */
export function mentionsEnsName(text: string): boolean {
  return text.search(ENS_NAME) >= 0
}

/** ASCII-folded lowercase text without addresses or ENS names (the "eth" in one is no network or token), so one pattern covers "Ağında" and "aginda". */
export function foldChainText(instruction: string): string {
  return instruction
    .replace(/0x[a-f0-9]{40}(?:['’][\p{L}]+)?/giu, ' ')
    .replace(ENS_NAME, ' ')
    .replace(/İ/g, 'i')
    .toLowerCase()
    .replace(/ı/g, 'i').replace(/ü/g, 'u').replace(/ö/g, 'o')
    .replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ç/g, 'c')
    .replace(/[’`´]/g, "'")
    .replace(/➔|→|=>/g, '->')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function caseRole(ending: string): ChainRole | undefined {
  const tail = ending.trim().replace(/^'/, '')
  if (/(?:dan|den|tan|ten)$/.test(tail)) return 'from'
  if (/(?:da|de|ta|te|daki|deki|taki|teki)$/.test(tail)) return 'on'
  if (/(?:a|e)$/.test(tail)) return 'to'
  return undefined
}

function readRole(before: string, suffix: string, noun: string, after: string): ChainRole | undefined {
  if (/^ yerine\b/.test(after)) return 'replaced'
  if (/\binstead of (?:the )?$/.test(before)) return 'replaced'
  if (/^ uzerin(?:de|den)\b/.test(after)) return 'on'
  const fromCase = caseRole(noun.replace(/^.*(?:ag|network|zincir|chain)/, '')) || caseRole(suffix)
  if (fromCase) return fromCase
  if (/\bfrom (?:the |my )?$/.test(before)) return 'from'
  if (/\b(?:to|into|onto|towards) (?:the |my )?$/.test(before) || /-> ?$/.test(before)) return 'to'
  if (/\b(?:on|via|using|in|at) (?:the |my )?$/.test(before)) return 'on'
  if (/^ ?->/.test(after) || /^ to\b/.test(after)) return 'from'
  return undefined
}

export interface ChainNameMention {
  alias: ChainAlias
  /** "sepolia", "testnet", "mainnet"… written after the name. */
  env: string
  label: string
  role?: ChainRole
}

/** Finds chain names in folded text; `rest` is that text without them. */
export function findChainNames(foldedText: string, context: ScanContext): { mentions: ChainNameMention[]; rest: string } {
  let text = foldedText
  const mentions: Array<ChainNameMention & { index: number }> = []
  // Longest names first; matched text is blanked so "world chain" is not read again as "world".
  for (const alias of [...ALIASES, ...TESTNET_ONLY_ALIASES]) {
    const re = new RegExp(`(?<![a-z0-9'])(${alias.pattern})(${ENV_WORD})(${SUFFIX})(${NETWORK_NOUN}?)(?![a-z0-9'])`, 'g')
    text = text.replace(re, (whole, base: string, env: string, suffix: string, noun: string, index: number) => {
      const before = text.slice(0, index)
      const after = text.slice(index + whole.length)
      const role = readRole(before, suffix, noun, after)
      const explicit = Boolean(env || noun)
      if (alias.weak && !explicit && (!role || /\d ?$/.test(before))) return whole
      if (alias.weak && !explicit && suffix && !suffix.startsWith("'")) return whole
      if (context === 'swap' && alias.token && !explicit && role !== 'on') return whole
      mentions.push({ index, alias, env, role, label: `${base}${env}`.replace(/\b[a-z]/g, (c) => c.toUpperCase()) })
      return ' '.repeat(whole.length).replace(/^ /, '|').replace(/ $/, '|')
    })
  }
  mentions.sort((a, b) => a.index - b.index)
  return { mentions: mentions.map(({ index: _index, ...mention }) => mention), rest: text }
}

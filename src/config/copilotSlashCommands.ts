// Slash Commands Configuration for Ask Arcis Copilot
import type { NetworkMode } from './networks/networkRegistry.js'

export interface SlashCommandItem {
  id: string
  command: string // e.g. '/strategy'
  title: string
  description: string
  syntax: string
  category: 'Strategy' | 'Trading' | 'Yield' | 'Bridge' | 'Tools' | 'System'
  icon: string
  templatePrompt?: string
  isDirectAction?: boolean
  directActionKey?: 'clear' | 'session'
}

export const COPILOT_SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: 'slash-strategy',
    command: '/strategy',
    title: 'Portfolio & Yield Strategy',
    description: 'Analyze wallet holdings and generate optimized yield strategies with rebalancing.',
    syntax: '/strategy',
    category: 'Strategy',
    icon: '📊',
    templatePrompt: 'Analyze my wallet portfolio and propose the optimal DeFi yield strategy.',
  },
  {
    id: 'slash-send',
    command: '/send',
    title: 'Send Payments',
    description: 'Send USDC/EURC to any recipient address with optional memo on Arc.',
    syntax: '/send [amount] [token] to [0x...]',
    category: 'Tools',
    icon: '📤',
    templatePrompt: 'Send 10 USDC to [recipient address]',
  },
  {
    id: 'slash-swap',
    command: '/swap',
    title: 'Instant DEX Swap',
    description: 'Instantly swap tokens on Arc DEX with USDC gas optimization.',
    syntax: '/swap [amount] [from] to [to]',
    category: 'Trading',
    icon: '🔄',
    templatePrompt: 'Swap 10 USDC to EURC',
  },
  {
    id: 'slash-bridge',
    command: '/bridge',
    title: 'Circle CCTP Bridge',
    description: 'Bridge USDC between Arc and supported EVM chains (Ethereum, Base, Arbitrum, Optimism, Polygon, Avalanche)',
    syntax: '/bridge [amount] [destination]',
    category: 'Bridge',
    icon: '🌉',
    templatePrompt: 'Bridge 5 USDC to Base Sepolia',
  },
  {
    id: 'slash-vault',
    command: '/vault',
    title: 'Real-Yield Vault Deposit',
    description: 'Deposit USDC into the Arcis vault on Arc. The yield varies.',
    syntax: '/vault [amount]',
    category: 'Yield',
    icon: '🏦',
    templatePrompt: 'Deposit 10 USDC into yield vault',
  },
  {
    id: 'slash-add-lp',
    command: '/add-lp',
    title: 'Add Liquidity',
    description: 'Deposit into Arc AMM pools via 1-Click Zap or Dual-Asset liquidity.',
    syntax: '/add-lp [amount] [pool]',
    category: 'Yield',
    icon: '💧',
    templatePrompt: 'Zap 10 USDC into USDC/EURC pool',
  },
  {
    id: 'slash-remove-lp',
    command: '/remove-lp',
    title: 'Remove Liquidity',
    description: 'Withdraw LP shares from any Arc AMM pool by percentage or LP amount.',
    syntax: '/remove-lp [percent|amount] [pool]',
    category: 'Yield',
    icon: '📤',
    templatePrompt: 'Remove 10% LP from USDC/EURC pool',
  },
  {
    id: 'slash-claim',
    command: '/claim',
    title: 'Claim All Fees & Yield',
    description: 'Harvest all accrued LP swap fees and vault yield across every Arc pool in one command.',
    syntax: '/claim',
    category: 'Yield',
    icon: '✨',
    templatePrompt: 'Claim all fees',
  },
  {
    id: 'slash-arbitrage',
    command: '/arbitrage',
    title: 'Arc Pool Spread Scanner',
    description: 'Scan all 6 Arc V4 pools vs live market oracles after USDC gas.',
    syntax: '/arbitrage',
    category: 'Trading',
    icon: '⚡',
    templatePrompt: 'Scan Arc DEX pools for the highest arbitrage spread and net profitability.',
  },
  {
    id: 'slash-session',
    command: '/session',
    title: 'Session Key Settings',
    description: 'Session key spending limits',
    syntax: '/session',
    category: 'System',
    icon: '🔑',
    isDirectAction: true,
    directActionKey: 'session',
  },
  {
    id: 'slash-clear',
    command: '/clear',
    title: 'Clear Conversation',
    description: 'Clear conversation',
    syntax: '/clear',
    category: 'System',
    icon: '🧹',
    isDirectAction: true,
    directActionKey: 'clear',
  },
  {
    id: 'slash-help',
    command: '/help',
    title: 'Help & Documentation',
    description: 'Arcis protocol capabilities and documentation',
    syntax: '/help',
    category: 'Tools',
    icon: '❓',
    templatePrompt: 'What is Arcis and what makes it unique on Arc L1?',
  },
]

const TESTNET_ONLY_SLASH_COMMANDS = new Set([
  'slash-vault',
  'slash-add-lp',
  'slash-remove-lp',
  'slash-claim',
  'slash-arbitrage',
  'slash-session',
])

const MAINNET_ONLY_SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: 'slash-earn',
    command: '/earn',
    title: 'Earn Vaults',
    description: 'Preview live Arc Earn vaults (Morpho / Aave / Veda) and open in Pools.',
    syntax: '/earn [amount] [asset]',
    category: 'Yield',
    icon: '📈',
    templatePrompt: 'Find the best USDC earn vault on Arc',
  },
  {
    id: 'slash-borrow',
    command: '/borrow',
    title: 'Borrow Markets',
    description: 'Preview live Arc borrow markets and open in Pools.',
    syntax: '/borrow [amount] [asset]',
    category: 'Yield',
    icon: '🏦',
    templatePrompt: 'Preview USDC borrow markets on Arc',
  },
]

/** Returns slash commands scoped to the active networkMode (Mainnet keeps advisory + supported flows). */
export function getCopilotSlashCommands(mode: NetworkMode = 'testnet'): SlashCommandItem[] {
  if (mode !== 'mainnet') return COPILOT_SLASH_COMMANDS
  const base = COPILOT_SLASH_COMMANDS
    .filter((cmd) => !TESTNET_ONLY_SLASH_COMMANDS.has(cmd.id))
    .map((cmd) => {
      if (cmd.id === 'slash-send') {
        return { ...cmd, description: 'Guidance for sending USDC/EURC on Arc and supported EVM chains.' }
      }
      if (cmd.id === 'slash-swap') {
        return {
          ...cmd,
          description: 'Swap tokens across 13 supported EVM chains with explicit browser wallet confirmation.',
          templatePrompt: 'Swap 100 USDC to ETH on Base',
        }
      }
      if (cmd.id === 'slash-bridge') {
        return {
          ...cmd,
          description: 'Bridge USDC between Arc and supported EVM chains (Ethereum, Base, Arbitrum, Optimism, Polygon, Avalanche).',
          templatePrompt: 'Bridge 50 USDC to Base',
        }
      }
      return cmd
    })
  return [...base, ...MAINNET_ONLY_SLASH_COMMANDS]
}

export type SlashResolution =
  | { directActionKey: NonNullable<SlashCommandItem['directActionKey']> }
  | { prompt: string }
  | { message: string }

/**
 * Turns a typed or selected slash command into what Ask Arco should do. The menu, the Send button and
 * the chat hook all use this, so "/claim" means the same however it is sent. Null when the text is not one.
 */
export function resolveSlashCommand(text: string, mode: NetworkMode = 'testnet'): SlashResolution | null {
  const match = text.trim().match(/^\/([a-z][a-z-]*)(?:\s+([\s\S]+))?$/i)
  if (!match) return null
  // Mainnet has no Arcis vault; a deposit there means an Earn vault.
  const typed = `/${match[1].toLowerCase()}`
  const name = mode === 'mainnet' && typed === '/vault' ? '/earn' : typed
  const args = (match[2] || '').trim()
  const available = getCopilotSlashCommands(mode)
  const command = available.find((item) => item.command === name)

  if (!command) {
    const otherMode = mode === 'mainnet' ? 'testnet' : 'mainnet'
    if (getCopilotSlashCommands(otherMode).some((item) => item.command === name)) {
      const label = otherMode === 'mainnet' ? 'Mainnet' : 'Testnet'
      return {
        message: `<strong>${name} works only on ${label} / ${name} yalnızca ${label} modunda çalışır.</strong>\n\nSwitch networks in the header to use it. Nothing was prepared. / Kullanmak için üst menüden ağı değiştirin. İşlem hazırlanmadı.`,
      }
    }
    return {
      message: `<strong>Unknown command / Bilinmeyen komut.</strong>\n\nAvailable / Kullanılabilir: ${available
        .map((item) => `<code>${item.command}</code>`)
        .join(', ')}`,
    }
  }

  if (command.directActionKey) return { directActionKey: command.directActionKey }
  const template = command.templatePrompt || command.command
  if (name === '/earn') {
    // Without an amount this lists vaults; with one it previews a deposit.
    return { prompt: !args ? template : /\d/.test(args) ? `Deposit ${args} into an earn vault` : `Find the best ${args} earn vault on Arc` }
  }
  if (name === '/borrow') return { prompt: args ? `Borrow ${args}` : template }
  // Naming a pool must never widen into claiming from every pool.
  if (name === '/claim') return { prompt: args ? `Claim fees from ${args}` : template }
  if (!command.syntax.includes('[')) return { prompt: template }
  if (!args) {
    return {
      message: `<strong>Add the details / Ayrıntıları ekleyin.</strong>\n\nWrite it like this / Şöyle yazın: <code>${command.syntax}</code>\n\nExample / Örnek: ${template}`,
    }
  }
  return { prompt: `${name} ${args}` }
}

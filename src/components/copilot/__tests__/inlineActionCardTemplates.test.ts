// src/components/copilot/__tests__/inlineActionCardTemplates.test.ts
// Verifies the institutionalized, standardized Copilot action card templates:
// - Unified card shell (header with badge, hero asset panel, details table, action buttons)
// - Operation-specific headers, badges, metrics, and breakdown fields for Swap, Send, Bridge, Yield, and Session

import { afterEach, describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
// Pin the bridge fee settings so the result does not depend on the local .env (CI has none).
vi.hoisted(() => {
  process.env.VITE_TESTNET_BRIDGE_FEE_ENABLED = 'true'
  process.env.VITE_TESTNET_BRIDGE_FEE_BPS = '5'
  process.env.VITE_TESTNET_BRIDGE_FEE_MIN_USDC = '0.10'
  process.env.VITE_TESTNET_BRIDGE_FEE_MAX_USDC = '1.00'
  process.env.VITE_TESTNET_BRIDGE_FEE_RECIPIENT = '0x1111111111111111111111111111111111111111'
})
vi.mock('../../../services/soundService', () => ({ playSound: vi.fn() }))
vi.mock('../../../services/tokenPriceService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/tokenPriceService')>()
  return {
    ...actual,
    getLiveTokenPrices: vi.fn().mockResolvedValue({
      USDC: 1,
      EURC: 1.08,
      cirBTC: 65000,
    }),
  }
})

import InlineActionCard, { buildActionAgainCommand } from '../InlineActionCard'
import * as copilotContacts from '../../../utils/copilotContacts'
import type { CopilotMessage, CopilotActionPayload } from '../../../types/marketplace'

function renderAction(actionPayload: CopilotActionPayload, props: Partial<React.ComponentProps<typeof InlineActionCard>> = {}): string {
  const message: CopilotMessage = {
    id: 'msg-preview-1',
    role: 'assistant',
    content: 'Review the transaction below',
    timestamp: Date.now(),
    actionPayload,
  }

  return renderToStaticMarkup(
    React.createElement(InlineActionCard, {
      message,
      onExecuteInline: async () => {},
      onNavigateToTab: () => {},
      onCloseDrawer: () => {},
      ...props,
    })
  )
}
afterEach(() => vi.unstubAllEnvs())

describe('InlineActionCard Institutional Templates', () => {
  it('shows the heading in Turkish for a Turkish conversation and leaves the rest alone', () => {
    const card = (language?: 'tr') => renderToStaticMarkup(
      React.createElement(InlineActionCard, {
        message: { id: 'l', role: 'assistant', content: '', timestamp: 0, language, actionPayload: { type: 'interactive_deposit', title: '', data: { amount: 5 } } } as CopilotMessage,
        onExecuteInline: async () => {}, onNavigateToTab: () => {}, onCloseDrawer: () => {},
      })
    )
    expect(card('tr')).toContain('Yatırma')
    expect(card('tr')).toContain('Confirm Deposit')
    expect(card()).toContain('Yield Vault Deposit')
  })

  it('says what the Borrow window does with collateral and with the size of a loan', () => {
    const card = (data: Record<string, unknown>) => renderAction({ type: 'interactive_borrow_preview', title: 'Add Collateral: WETH', data: { asset: 'USDC', protocol: 'AAVE', mode: 'borrow', ...data } })
    const collateral = card({ addsCollateral: true, collateral: 'WETH', collateralAmount: '0.1', spokeName: 'Main' })
    for (const text of ['0.1 WETH', 'Main', '1. Collateral  2. Loan (optional)', 'Open in Borrow (Collateral)']) expect(collateral).toContain(text)
    expect(card({ amount: 500 })).toContain('Set by the collateral you enter')
    expect(card({ amount: 500, mode: 'repay' })).not.toContain('Set by the collateral you enter')
  })

  it('shows a selectable multi-vault picker when multiple Earn vaults match a deposit', () => {
    const html = renderAction(
      {
        type: 'interactive_earn_preview',
        title: 'Choose USDC Earn Vault',
        data: {
          asset: 'USDC',
          mode: 'deposit',
          amount: 1,
          amountDecimal: '1',
          vaultOptions: [
            {
              targetId: 'v-morpho',
              name: 'Steakhouse High Yield USDC',
              protocol: 'MORPHO',
              asset: 'USDC',
              curatorName: 'Steakhouse',
              apyPct: 8.9,
              nativeApyPct: 6.2,
              rewardSharePct: 30,
              totalDepositsUsd: 12_500_000,
              circleGuarded: true,
            },
            {
              targetId: 'v-aave',
              name: 'Mainnet USDC',
              protocol: 'AAVE',
              asset: 'USDC',
              apyPct: 4.5,
              warnings: ['High utilization'],
            },
          ],
        },
      },
      { surface: 'light' }
    )
    for (const text of [
      'Choose USDC Earn Vault',
      '1 USDC • 2 eligible vaults',
      'aria-haspopup="dialog"',
      'Protocol',
      'Advanced',
      'Sort',
      'Steakhouse High Yield USDC',
      'alt="Morpho"',
      'alt="Aave V4"',
      'alt="Circle Sentinel Guarded"',
      '8.90%',
      'Native 6.20%',
      'TVL $12.50M',
      'Mainnet USDC',
      'Notice',
      'TVL —',
      'max-h-[192px]',
      'lucide-chevron-right',
      'Browse All in Earn',
    ]) expect(html).toContain(text)
    expect(html).not.toContain('All (2)')
    expect(html).not.toContain('>Guarded<')
    expect(html).not.toContain('· Steakhouse')
    expect(html).not.toContain('>Open<')
    expect(html).not.toContain('bg-slate-900')
    expect(html).not.toContain('text-emerald-400')

    const singleProtocol = renderAction(
      {
        type: 'interactive_earn_preview',
        title: 'Choose USDC Earn Vault',
        data: {
          asset: 'USDC',
          mode: 'deposit',
          amount: 1,
          amountDecimal: '1',
          vaultOptions: [
            { targetId: 'v-m1', name: 'Vault 1', protocol: 'MORPHO', asset: 'USDC', apyPct: 8.1 },
            { targetId: 'v-m2', name: 'Vault 2', protocol: 'MORPHO', asset: 'USDC', apyPct: 6.4 },
          ],
        },
      },
      { surface: 'light' }
    )
    expect(singleProtocol).toContain('Protocol')
  })

  it('shows the position a withdrawal starts from', () => {
    const depositCard = renderAction(
      {
        type: 'interactive_earn_preview',
        title: 'Earn Preview: Steakhouse High Yield USDC',
        data: {
          asset: 'USDC',
          protocol: 'MORPHO',
          mode: 'deposit',
          amount: 1,
          amountDecimal: '1',
          apyPct: 8.9,
          totalDepositsUsd: 12_500_000,
          circleGuarded: true,
          networkFeeLabel: '~0.0123 USDC',
          vaultName: 'Steakhouse High Yield USDC',
        },
      },
      { surface: 'light' }
    )
    expect(depositCard).toContain('Deposit Amount')
    expect(depositCard).toContain('alt="Morpho"')
    expect(depositCard).toMatch(/Steakhouse High Yield USDC<\/h4><span title="Circle Sentinel Guarded"[^>]*><img[^>]*alt="Circle Sentinel Guarded"/)
    expect(depositCard).toMatch(/Protocol<\/span>.*?TVL<\/span><span[^>]*>\$12\.50M<\/span>.*?APY<\/span>/)
    expect(depositCard).toMatch(/APY<\/span><span[^>]*>8\.90% variable<\/span>/)
    expect(depositCard).not.toContain('variable APY')
    expect(depositCard).not.toContain('>Action<')
    expect(depositCard).not.toContain('>Security<')
    expect(depositCard).toMatch(/Network Fee<\/span>.*?<span[^>]*title="Arc"[^>]*>.*?<\/span><span>~0\.0123 USDC<\/span>/)

    const missingApy = renderAction({
      type: 'interactive_earn_preview',
      title: 'Earn Preview',
      data: { asset: 'USDC', protocol: 'MORPHO', mode: 'deposit', amount: 1, apyPct: null, vaultName: 'Vault' },
    })
    expect(missingApy).not.toContain('alt="Circle Sentinel Guarded"')
    expect(missingApy).toMatch(/TVL<\/span><span[^>]*>—<\/span>/)
    expect(missingApy).toMatch(/APY<\/span><span[^>]*>Unavailable<\/span>/)
    expect(missingApy).toMatch(/Network Fee<\/span>.*?<span>Unavailable<\/span>/)

    const card = renderAction({ type: 'interactive_earn_preview', title: '', data: { asset: 'WETH', protocol: 'AAVE', mode: 'withdraw', positionFormatted: '0.25', onlyCollateral: true, vaultName: 'Main WETH' } })
    for (const text of ['Main WETH', '0.25 WETH', 'Health Factor checked in the window']) expect(card).toContain(text)
  })

  it('standardizes Mainnet Earn & Borrow preview protocol labels, Collateral Factor/LLTV precision, verified fiat pricing, and negative APY color', () => {
    const aaveBorrow = renderAction({
      type: 'interactive_borrow_preview',
      title: 'Borrow Preview: WETH / USDC',
      data: {
        asset: 'USDC',
        collateral: 'WETH',
        protocol: 'AAVE',
        mode: 'borrow',
        amount: 500,
        cfRangeLabel: '78.00% – 83.00%',
        liquidityFormatted: '78.66M USDC',
      },
    })
    expect(aaveBorrow).toContain('Aave V4 • Market Preview')
    expect(aaveBorrow).toContain('alt="Aave V4"')
    expect(aaveBorrow).toContain('Collateral Factor')
    expect(aaveBorrow).toContain('78.00% – 83.00%')
    expect(aaveBorrow).toContain('78.66M USDC')
    expect(aaveBorrow).not.toContain('AAVE • Market Preview')

    const morphoBorrow = renderAction({
      type: 'interactive_borrow_preview',
      title: 'Borrow Preview: cirBTC / USDC',
      data: {
        asset: 'USDC',
        collateral: 'cirBTC',
        protocol: 'MORPHO',
        mode: 'borrow',
        amount: 500,
        lltvPct: 86,
      },
    })
    expect(morphoBorrow).toContain('Morpho • Market Preview')
    expect(morphoBorrow).toContain('LLTV')
    expect(morphoBorrow).toContain('86.00%')

    // Without verified assetPriceUsd (and before client live prices resolve), Earn preview must not fabricate $1.00 for USDC.
    const unpricedEarn = renderAction({
      type: 'interactive_earn_preview',
      title: 'Earn Preview: Test Vault',
      data: {
        asset: 'USDC',
        protocol: 'AAVE',
        mode: 'deposit',
        amount: 100,
        amountDecimal: '100',
        apyPct: -1.25,
        totalDepositsUsd: 1_250_000_000,
        vaultName: 'Core USDC',
      },
    })
    expect(unpricedEarn).toContain('Aave V4 • Vault Preview')
    expect(unpricedEarn).toContain('$1.25B')
    expect(unpricedEarn).toContain('-1.25% variable')
    expect(unpricedEarn).toContain('text-[var(--v2-danger)]')
    expect(unpricedEarn).not.toContain('≈ $100')

    const pricedEarn = renderAction({
      type: 'interactive_earn_preview',
      title: 'Earn Preview: Test Vault',
      data: {
        asset: 'USDC',
        protocol: 'MORPHO',
        mode: 'deposit',
        amount: 100,
        amountDecimal: '100',
        assetPriceUsd: 0.999,
        apyPct: 5.5,
        totalDepositsUsd: 0.004,
        vaultName: 'Core USDC',
      },
    })
    expect(pricedEarn).toContain('≈ $99.90 USD')
    expect(pricedEarn).toContain('&lt;$0.01')
  })

  it('opens a Gateway request in its tab, and not for a wallet that cannot carry it out', () => {
    const wallet = '0x1111111111111111111111111111111111111111'
    const card = (data: Record<string, unknown>, props: Partial<React.ComponentProps<typeof InlineActionCard>> = {}) =>
      renderAction({ type: 'gateway_preview', title: 'Gateway', data: { networkMode: 'testnet', chain: 'Base_Sepolia', network: 'Base Sepolia', ...data } }, { networkMode: 'testnet', authSource: 'evm', walletAddress: wallet, ...props })
    const deposit = card({ action: 'deposit', amountDecimal: '50' })
    for (const text of ['50 USDC', 'Your wallet on Base Sepolia', 'After the network confirms the deposit', 'Open in Unified Balance']) expect(deposit).toContain(text)
    expect(deposit).not.toContain('disabled=""')
    expect(card({ action: 'deposit' })).toContain('Enter it in the Unified Balance tab')

    const own = { action: 'spend', amountDecimal: '20', recipient: wallet, toOwnWallet: true }
    for (const text of ['Gateway balance', 'Your wallet', '0x1111...1111', 'Shown in the tab before you sign', 'Open in Send']) expect(card(own)).toContain(text)
    expect(card(own)).not.toContain('Pre-confirmation warnings')
    expect(card({ ...own, toOwnWallet: undefined, recipient: '0x2222222222222222222222222222222222222222' })).toContain('Pre-confirmation warnings')
    for (const props of [{ authSource: 'passkey' }, { networkMode: 'mainnet' }, { walletAddress: '0x3333333333333333333333333333333333333333' }] as const) {
      expect(card(own, props)).toContain('disabled=""')
    }
  })

  it('opens an EURC, WETH or cirBTC bridge in the Bridge tab, and not for a wallet that cannot carry it out', () => {
    const wallet = '0x1111111111111111111111111111111111111111'
    const card = (data: Record<string, unknown>, props: Partial<React.ComponentProps<typeof InlineActionCard>> = {}) =>
      renderAction({ type: 'bridge_preview', title: 'EURC Bridge', data: { networkMode: 'testnet', tokenSymbol: 'EURC', fromKey: 'Arc_Testnet', toKey: 'Base_Sepolia', fromChain: 'Arc Testnet', toChain: 'Base Sepolia', ...data } }, { networkMode: 'testnet', authSource: 'evm', walletAddress: wallet, ...props })
    const own = card({ amountDecimal: '50' })
    for (const text of ['50 EURC', 'Arc Testnet', 'Base Sepolia', 'Your wallet', '0x1111...1111', 'Shown in the tab before you sign', 'Open in Bridge']) expect(own).toContain(text)
    expect(own).not.toContain('disabled=""')
    expect(own).not.toContain('Pre-confirmation warnings')
    expect(card({})).toContain('Enter it in the Bridge tab')
    expect(card({ amountDecimal: '50' }, { walletAddress: '' })).toContain('Your wallet, once connected')
    expect(card({ amountDecimal: '50' }, { authSource: 'passkey' })).toContain('Enter it in the Bridge tab')
    expect(card({ recipient: '0x2222222222222222222222222222222222222222' })).toContain('Pre-confirmation warnings')
    expect(card({}, { networkMode: 'mainnet' })).toContain('disabled=""')
    const eth = { tokenSymbol: 'ETH', fromKey: 'Ethereum_Sepolia', toKey: 'Arc_Testnet', fromChain: 'Ethereum Sepolia', toChain: 'Arc Testnet' }
    expect(card(eth)).toContain('WETH (wrapped first)')
    expect(card(eth)).not.toContain('disabled=""')
    expect(card(eth, { authSource: 'ucw' })).toContain('disabled=""')
  })

  it('lists every transfer with its own amount, and blocks the whole list for the wrong wallet or network', () => {
    const [first, second] = ['0x2222222222222222222222222222222222222222', '0x3333333333333333333333333333333333333333']
    const card = (props: Partial<React.ComponentProps<typeof InlineActionCard>> = {}) =>
      renderAction({ type: 'transfer_list', title: 'Transfer List', data: { networkMode: 'testnet', chain: 'Arc_Testnet', network: 'Arc Testnet', tokenSymbol: 'USDC', totalDecimal: '15', transfers: [{ recipient: first, amount: '5' }, { recipient: second, amount: '10' }] } },
        { networkMode: 'testnet', authSource: 'evm', walletAddress: '0x1111111111111111111111111111111111111111', ...props })
    const own = card()
    for (const text of ['2 transfers', '15 USDC', '5 USDC', '10 USDC', first, second, 'Open 1 of 2 in Send', 'Pre-confirmation warnings', '2 of 2']) expect(own).toContain(text)
    expect(own).not.toContain('disabled=""')
    expect(own).not.toContain('Confirm Transfer')
    for (const props of [{ networkMode: 'mainnet' as const }, { walletAddress: second }, { walletAddress: '' }]) expect(card(props).match(/disabled=""/g)).toHaveLength(3)
  })

  it('offers the next step with its own words, and says that it signs nothing', () => {
    const card = renderAction({ type: 'next_step', title: 'Next Step', data: { number: 2, total: 3, text: 'send it to Ahmet', received: '45.5 EURC' } })
    for (const text of ['Step 2 of 3', 'send it to Ahmet', '45.5 EURC', 'Prepare step 2', 'None yet']) expect(card).toContain(text)
    expect(card).not.toContain('Confirm')
  })

  it('offers a network switch, never to Mainnet for a passkey wallet', () => {
    const card = (props: Partial<React.ComponentProps<typeof InlineActionCard>>) =>
      renderAction({ type: 'switch_network', title: 'Switch to Arc Mainnet', data: { networkMode: 'mainnet' } }, { onSwitchNetwork: () => {}, networkMode: 'testnet', ...props })
    expect(card({ authSource: 'evm' })).toContain('Real funds')
    expect(card({ authSource: 'evm' })).not.toContain('disabled=""')
    expect(card({ authSource: 'passkey' })).toContain('Testnet only')
    expect(card({ authSource: 'passkey' })).toContain('disabled=""')
    expect(card({ authSource: 'evm', networkMode: 'mainnet' })).toContain('You are on Arc Mainnet.')
    expect(card({ authSource: 'evm', networkMode: 'mainnet' })).not.toContain('<button')
  })

  it('offers a read-only status check for a pending Mainnet transaction', () => {
    const pending = (networkMode: 'mainnet' | 'testnet', txHash: string) => renderToStaticMarkup(
      React.createElement(InlineActionCard, {
        message: {
          id: 'p', role: 'assistant', content: '', timestamp: 0,
          actionPayload: { type: 'interactive_send', title: '', data: { amount: 1, tokenSymbol: 'USDC', chain: 'Base' } },
          receipt: { id: 'r', actionType: 'send', title: 'Pending', status: 'PENDING', txHash, fromChain: 'Base', networkMode, gasUsdc: 0, settlementLatencyMs: 0, timestamp: 0 },
        } as CopilotMessage,
        onExecuteInline: async () => {}, onNavigateToTab: () => {}, onCloseDrawer: () => {},
      })
    )
    expect(pending('mainnet', `0x${'ab'.repeat(32)}`)).toContain('Check Status')
    expect(pending('mainnet', `0x${'ab'.repeat(32)}`)).not.toContain('Try Again')
    expect(pending('mainnet', '')).not.toContain('Check Status')
    expect(pending('testnet', `0x${'ab'.repeat(32)}`)).not.toContain('Check Status')
  })

  it('says where the output of a session swap is and never offers to repeat a spend that moved funds', () => {
    const sessionCustody = { sessionAddress: '0x3333333333333333333333333333333333333333', tokenAddress: '0x4444444444444444444444444444444444444444', tokenSymbol: 'EURC' }
    const card = (receipt: Record<string, unknown>) => renderToStaticMarkup(
      React.createElement(InlineActionCard, {
        message: {
          id: 's', role: 'assistant', content: '', timestamp: 0,
          actionPayload: { type: 'interactive_swap', title: '', data: { amount: 10, fromToken: 'USDC', toToken: 'EURC' } },
          receipt: { id: 'r', actionType: 'swap', title: 'T', txHash: `0x${'ab'.repeat(32)}`, amountIn: 10, fromToken: 'USDC', toToken: 'EURC', gasUsdc: 0, settlementLatencyMs: 0, timestamp: 0, ...receipt },
        } as CopilotMessage,
        onExecuteInline: async () => {}, onNavigateToTab: () => {}, onCloseDrawer: () => {},
      })
    )
    const held = card({ status: 'SUCCESS', subtitle: 'The swap succeeded, but the transfer did not confirm.', sessionCustody })
    for (const text of ['did not confirm', 'session account 0x3333...3333', 'Move EURC to my wallet']) expect(held).toContain(text)
    expect(card({ status: 'SUCCESS' })).not.toContain('to my wallet')
    expect(card({ status: 'FAILED' })).toContain('Try Again')
    expect(card({ status: 'PENDING', reservationId: 'r1', reservationWallet: '0x1' })).toContain('Check Status')
    const unfinished = card({ status: 'FAILED', fundsMoved: true, sessionCustody })
    expect(unfinished).toContain('Move EURC to my wallet')
    expect(unfinished).not.toContain('Try Again')
  })

  it('offers a paid report with its price and payer, and closes once answered', () => {
    const offer = {
      request: { kind: 'portfolio', address: '0x1111111111111111111111111111111111111111' }, serviceName: 'Portfolio Risk', priceUsdc: 0.004,
      payerKind: 'external_eoa', payerAddress: '0x1111111111111111111111111111111111111111', question: 'q', freeSummary: true,
    }
    const card = (data: Record<string, unknown>) => renderAction({ type: 'paid_report', title: 'Portfolio Risk', data: { ...offer, ...data } })
    for (const text of ['Buy report · 0.004 USDC', 'Free summary', 'Your wallet 0x1111...1111', 'You sign the payment']) expect(card({})).toContain(text)
    expect(card({ payerKind: 'session_eoa' })).toContain('the session account signs')
    expect(card({ freeSummary: false })).toContain('Not now')
    for (const choice of ['buy', 'free', 'dismiss']) expect(card({ choice })).not.toContain('<button')
  })

  it('shows the fee of the chain a transfer leaves from, never the Arc estimate', () => {
    const send = (data: Record<string, unknown>) => renderAction({ type: 'interactive_send', title: '', data: { amount: 5, tokenSymbol: 'USDC', recipient: '0x2222222222222222222222222222222222222222', ...data } })
    expect(send({ chain: 'Base_Sepolia', network: 'Base Sepolia', networkFee: '~0.00001 ETH' })).toContain('~0.00001 ETH')
    expect(send({ chain: 'Base_Sepolia', network: 'Base Sepolia' })).toContain('Shown in your wallet')
    expect(send({ chain: 'Arc_Testnet', network: 'Arc Testnet' })).not.toContain('Shown in your wallet')
    // The relayer is off on both networks, so no transfer card may claim free gas.
    expect(send({ chain: 'Arc_Testnet', network: 'Arc Testnet' })).toContain('Network gas paid in USDC')
    expect(send({ chain: 'Arc_Testnet', network: 'Arc Testnet' })).not.toContain('Gas Abstracted')
    expect(send({ chain: 'Base_Sepolia', network: 'Base Sepolia' })).toContain('Unknown (varies by network)')
    for (const claim of ['Gas Abstracted', 'Instant (']) expect(send({ chain: 'Base_Sepolia', network: 'Base Sepolia' })).not.toContain(claim)
  })

  it('shows a vault withdrawal with its minimum, and disables it without a live quote', () => {
    const data = { withdrawMode: 'usdc', withdrawValue: '50', amount: 50, amountDecimal: '50', sharesDecimal: '47.086521490', sharesRaw: '47086521490',
      minAssets: '49.75', minAssetsRaw: '49750000', positionUsdc: '106', withdrawPercent: 47.16, slippageBps: 50 }
    const html = renderAction({ type: 'interactive_vault_withdraw', title: '', data })
    for (const text of ['Yield Vault Withdrawal', 'To your connected wallet', 'af-USDC', '49.75 USDC', '106 USDC', 'Confirm Withdrawal']) expect(html).toContain(text)
    expect(html).not.toContain('disabled=""')
    expect(renderAction({ type: 'interactive_vault_withdraw', title: '', data: { ...data, minAssetsRaw: '0' } })).toContain('disabled=""')
    expect(buildActionAgainCommand(undefined, { type: 'interactive_vault_withdraw', title: '', data })).toBe('withdraw 50 USDC from vault')
  })

  it('preserves the approved tolerance when preparing Swap Again', () => {
    expect(buildActionAgainCommand(undefined, { type: 'interactive_swap', title: '', data: {
      amount: 10, fromToken: 'USDC', toToken: 'EURC', slippageBps: 10,
    } })).toBe('swap 10 USDC to EURC slippage 0.1%')
  })

  it.each([10, 50, 100, 200])('shows canonical %s bps and the exact signed minimum', slippageBps => {
    const html = renderAction({ type: 'interactive_swap', title: '', data: {
      amount: 50, fromToken: 'USDC', toToken: 'cirBTC', estimatedOut: '0.00000123',
      minReceived: '0.00000121', slippageBps,
    } })
    expect(html).toContain(`${slippageBps / 100}%`)
    expect(html).toContain('0.00000121 cirBTC')
    expect(html).not.toContain('disabled=""')
  })

  it.each([{ slippageBps: 1, minReceived: '45' }, { slippageBps: 100, minReceived: undefined },
    { slippageBps: 100, slippage: 0.1, minReceived: '45' }])('disables unsafe or conflicting swap cards', fields => {
    const html = renderAction({ type: 'interactive_swap', title: '', data: {
      amount: 50, fromToken: 'USDC', toToken: 'EURC', estimatedOut: '46', ...fields,
    } })
    expect(html).toContain('disabled=""')
  })
  it('renders a standardized Swap Order template with operation header, hero conversion and pool specs', () => {
    const html = renderAction({
      type: 'interactive_swap',
      title: 'Swap 50 USDC to EURC',
      data: {
        amount: 50,
        fromToken: 'USDC',
        toToken: 'EURC',
        estimatedOut: 46.25,
        minReceived: '45.8',
        slippageBps: 50,
        estimatedFeeUsdc: 0.00053,
      },
    })

    // Header
    expect(html).toContain('Token Swap')
    expect(html).toContain('Arc AMM')
    expect(html).not.toContain('Arc Testnet AMM')

    // Hero Panel (You pay -> You receive)
    expect(html).toContain('You pay')
    expect(html).toContain('50')
    expect(html).toContain('You receive')
    expect(html).toContain('~46.25')

    // Details Rows
    expect(html).toContain('Exchange Rate')
    expect(html).toContain('1 USDC ≈ 0.9250 EURC')
    expect(html).toContain('Minimum Received')
    expect(html).toContain('45.8 EURC')
    expect(html).toContain('Slippage Tolerance')
    expect(html).toContain('0.5%')
    expect(html).toContain('Network Fee')
    expect(html).toMatch(/Network Fee<\/span>.*?<span[^>]*title="Arc"[^>]*>.*?<\/span><span>~0\.00053 USDC<\/span>/)

    // Action Buttons
    expect(html).toContain('Confirm Swap')
    expect(html).toContain('Swap Page')
  })

  it('shows Mainnet swap Network Fee in native gas units instead of USD', () => {
    const withNative = renderAction(
      {
        type: 'interactive_swap',
        title: 'Swap 100 USDC to ETH',
        data: {
          amount: 100,
          fromToken: 'USDC',
          toToken: 'ETH',
          estimatedOut: '0.04',
          minReceived: '0.0398',
          slippageBps: 50,
          gasCostUsd: 0.03,
          gasLabel: '0.000120 ETH',
          network: 'Base',
          networkMode: 'mainnet',
        },
      },
      { networkMode: 'mainnet' }
    )
    expect(withNative).toMatch(/Network Fee<\/span>.*?<span[^>]*title="Base"[^>]*>.*?<\/span><span>~0\.000120 ETH<\/span>/)
    expect(withNative).not.toContain('~$0.03')

    const withoutNative = renderAction(
      {
        type: 'interactive_swap',
        title: 'Swap 100 USDC to ETH',
        data: {
          amount: 100,
          fromToken: 'USDC',
          toToken: 'ETH',
          estimatedOut: '0.04',
          minReceived: '0.0398',
          slippageBps: 50,
          gasCostUsd: 0.03,
          network: 'Base',
          networkMode: 'mainnet',
        },
      },
      { networkMode: 'mainnet' }
    )
    expect(withoutNative).toContain('Paid in native gas')
    expect(withoutNative).not.toContain('~$0.03')
  })

  it('renders Quote Required when Swap quote is not available', () => {
    const html = renderAction({
      type: 'interactive_swap',
      title: 'Swap 10 USDC to EURC',
      data: {
        amount: 10,
        fromToken: 'USDC',
        toToken: 'EURC',
        estimatedOut: 0,
      },
    })

    expect(html).toContain('Quote Required')
    expect(html).toContain('disabled=""')
  })

  it('renders a standardized Direct Transfer template with recipient copy button, memo, and L1 gas note', () => {
    const contactSpy = vi.spyOn(copilotContacts, 'getContacts').mockReturnValue([
      { name: 'Ahmet', address: '0x5f8f4cc0403332fc9c22a23222ddb9b267bf2e70' },
    ])
    let html: string
    try {
      html = renderAction({
        type: 'interactive_send',
        title: 'Send 25 USDC',
        data: {
          amount: 25,
          tokenSymbol: 'USDC',
          recipient: '0x5f8f4cc0403332fc9c22a23222ddb9b267bf2e70',
          memo: 'Invoice 1024',
          estimatedFeeUsdc: 0.000053,
        },
      })
    } finally {
      contactSpy.mockRestore()
    }

    // Header & Theme (Meridian daylight surface, no sky/indigo classes)
    expect(html).toContain('Token Transfer')
    expect(html).toContain('Arc')
    expect(html).not.toContain('Arc Testnet')
    expect(html).toContain('border-[var(--v2-border)]')
    expect(html).toContain('text-[var(--v2-accent)]')
    expect(html).not.toContain('sky-')

    // Hero Panel
    expect(html).toContain('Send Amount')
    expect(html).toContain('25')

    // Details Rows
    expect(html).not.toContain('>Contact<')
    expect(html).not.toContain('Ahmet')
    expect(html).toContain('Recipient')
    expect(html).toContain('0x5f8f4c...bf2e70')
    expect(html).toContain('<button')
    expect(html).toContain('Memo')
    expect(html).toContain('Invoice 1024')
    expect(html).not.toContain('>Network<')
    expect(html).not.toContain('>Arc<')
    expect(html).toContain('Network Fee')
    expect(html).toMatch(/Network Fee<\/span>.*?<span[^>]*title="Arc"[^>]*>.*?<\/span><span>~0\.000053 USDC<\/span>/)
    expect(html).toContain('Finality')
    expect(html).toContain('Instant')
    expect(html).toContain('font-family:var(--v2-font-sans)')
    expect(html).not.toContain('font-semibold font-mono')
    expect(html).not.toContain('italic font-sans')
    expect(html).not.toContain('font-bold text-[12px] select-text cursor-text truncate')

    const lightHtml = renderAction(
      {
        type: 'interactive_send',
        title: 'Send 25 USDC',
        data: {
          amount: 25,
          tokenSymbol: 'USDC',
          recipient: '0x5f8f4cc0403332fc9c22a23222ddb9b267bf2e70',
          memo: 'Invoice 1024',
          estimatedFeeUsdc: 0.000053,
        },
      },
      { surface: 'light' }
    )
    expect(lightHtml).toContain('font-family:var(--v2-font-sans)')
    expect(lightHtml).toContain('py-3 text-xs font-medium text-[var(--v2-ink-muted)]')
    expect(lightHtml).toContain('text-xs font-medium v2-tabular text-[var(--v2-ink)]')
    const lightDetails = lightHtml.slice(lightHtml.indexOf('divide-y divide-[var(--v2-border)]'))
    expect(lightDetails).not.toContain('font-mono')

    // Buttons
    expect(html).toContain('Confirm Transfer')
    expect(html).toContain('Send Page')
  })

  it('shows who a bridge pays: wallet address with copy button, plus a warning for a named unseen recipient', () => {
    const data = { amount: 5, fromChain: 'Arc Testnet', toChain: 'Base Sepolia' }
    const recipient = '0x2222222222222222222222222222222222222222'
    const named = renderAction({ type: 'interactive_bridge', title: 'Bridge', data: { ...data, recipient } })
    expect(named).toContain('Recipient')
    expect(named).toContain(recipient)
    expect(named).toContain('0x222222...222222')
    expect(named).toContain('Copy recipient address')
    expect(named).toContain('First transfer to this address')

    const own = renderAction(
      { type: 'interactive_bridge', title: 'Bridge', data },
      { walletAddress: '0x1111111111111111111111111111111111111111' }
    )
    expect(own).toContain('0x111111...111111')
    expect(own).toContain('Copy recipient address')
    expect(own).not.toContain('Your wallet')
    expect(own).not.toContain('First transfer to this address')

    const missing = renderAction({ type: 'interactive_bridge', title: 'Bridge', data })
    expect(missing).not.toContain('Your wallet')
    expect(missing).not.toContain('Copy recipient address')
    expect(missing).toContain('>—<')
  })

  it('shows the bridge fee that is charged on top of the amount', () => {
    const fee = (amount: number | undefined, props: { authSource?: 'ucw' } = {}, chains = { fromChain: 'Arc Testnet', toChain: 'Base Sepolia' }) =>
      renderAction({ type: 'interactive_bridge', title: 'Bridge', data: { amount, ...chains } }, props)
        .match(/Total Fee<\/span>.*?<span>(.*?)<\/span>/)?.[1].replace(/<[^>]+>/g, '')
    vi.stubEnv('VITE_TESTNET_BRIDGE_FEE_ENABLED', 'false')
    expect(fee(5082.111396)).toBe('0 USDC')
    vi.stubEnv('VITE_TESTNET_BRIDGE_FEE_ENABLED', 'true')
    vi.stubEnv('VITE_TESTNET_BRIDGE_FEE_RECIPIENT', '0x9999999999999999999999999999999999999999')
    vi.stubEnv('VITE_TESTNET_BRIDGE_FEE_BPS', '5')
    vi.stubEnv('VITE_TESTNET_BRIDGE_FEE_MIN_USDC', '0.1')
    vi.stubEnv('VITE_TESTNET_BRIDGE_FEE_MAX_USDC', '1')
    expect(fee(10)).toBe('~0.10 USDC')
    expect(fee(1234.5)).toBe('~0.6173 USDC')
    expect(fee(5082.111396)).toBe('~1.00 USDC')
    expect(fee(undefined)).toBe('Unavailable')
    // Circle UCW pays no fee itself; on Arc Testnet its session account may pay instead.
    expect(fee(10, { authSource: 'ucw' })).toBe('up to ~0.10 USDC')
    expect(fee(10, { authSource: 'ucw' }, { fromChain: 'Base Sepolia', toChain: 'Arc Testnet' })).toBe('0 USDC')
  })

  it('never cuts a swap amount', () => {
    const html = renderAction({
      type: 'interactive_swap', title: 'Swap',
      data: { amount: 5082.111396, fromToken: 'USDC', toToken: 'EURC', estimatedOut: 5055.702123, minReceived: '5005.14', slippageBps: 100 },
    })
    expect(html).toContain('5082.111396')
    const amounts = [...html.matchAll(/<span class="([^"]*)">~?50\d\d\.\d+<\/span>/g)].map((m) => m[1])
    expect(amounts.length).toBeGreaterThan(0)
    for (const classes of amounts) expect(classes).not.toContain('truncate')
  })

  it('keeps the bridge recipient when the action is repeated', () => {
    const recipient = '0x2222222222222222222222222222222222222222'
    expect(buildActionAgainCommand(null, {
      type: 'interactive_bridge', title: 'Bridge',
      data: { amount: 5, fromChain: 'Arc Testnet', toChain: 'Base Sepolia', recipient },
    })).toBe(`bridge 5 USDC from Arc Testnet to Base Sepolia to ${recipient}`)
  })

  it('renders a standardized Cross-Chain Bridge template with route badges, CCTP indicator and speed', () => {
    const html = renderAction({
      type: 'interactive_bridge',
      title: 'Bridge 100 USDC',
      data: {
        amount: 100,
        fromChain: 'Arc Testnet',
        toChain: 'Base Sepolia',
      },
    })

    // Header
    expect(html).toContain('Cross-Chain Bridge')
    expect(html).toContain('Circle CCTP')

    // Hero Panel
    expect(html).toContain('Bridge Amount')
    expect(html).toContain('100')
    expect(html).toContain('Base Sepolia')

    // Details Rows
    expect(html).toContain('Bridge Route')
    expect(html).toContain('Arc Testnet')
    expect(html).toContain('Base Sepolia')
    expect(html).not.toContain('Circle Gateway')
    expect(html).toContain('Transfer Speed')
    expect(html).toContain('Total Fee')
    expect(html).not.toContain('>Source Network Fee<')
    expect(html).not.toContain('>Forwarding Fee<')
    expect(html).not.toContain('>Protocol Fee<')
    expect(html).toContain('0 USDC')

    const withFees = renderAction({
      type: 'interactive_bridge',
      title: 'Bridge 10 USDC',
      data: {
        amount: 10,
        fromChain: 'Base Sepolia',
        toChain: 'Arc Testnet',
        sourceGasLabel: '~0.00012 ETH',
        forwardingFeeUsdc: '0.05',
      },
    })
    expect(withFees).toMatch(/Total Fee<\/span>.*?~0\.00012 ETH \+ 0\.15 USDC/)

    const arcWithFees = renderAction({
      type: 'interactive_bridge',
      title: 'Bridge 10 USDC',
      data: {
        amount: 10,
        fromChain: 'Arc Testnet',
        toChain: 'Base Sepolia',
        sourceGasAmount: 0.0108,
        sourceGasLabel: '~0.0108 USDC',
        forwardingFeeUsdc: '0.05',
      },
    })
    expect(arcWithFees).toMatch(/Total Fee<\/span>.*?~0\.1608 USDC/)

    // Buttons
    expect(html).toContain('Confirm Bridge')
    expect(html).toContain('Bridge Page')
  })

  it('gives the bridge time of the source network, not one fixed number', () => {
    const from = (fromChain: string, networkMode: 'testnet' | 'mainnet' = 'testnet') =>
      renderAction({ type: 'interactive_bridge', title: 'Bridge', data: { amount: 10, fromChain, toChain: 'Arc' } }, { networkMode })
        .match(/Transfer Speed<\/span><span[^>]*>(.*?)<\/span>/)?.[1]
    expect(from('Arc Testnet')).toBe('~10-25 sec')
    expect(from('Ethereum Sepolia')).toBe('~25-40 sec')
    expect(from('Base', 'mainnet')).toBe('~15-25 sec')
    expect(from('Nowhere')).toBe('—')
  })

  it('renders a standardized Yield Vault Deposit template without an invented rate or yearly projection', () => {
    const html = renderAction({
      type: 'interactive_deposit',
      title: 'Deposit 200 USDC into YieldVault',
      data: {
        amount: 200,
        // An older saved card can still carry these; the card must not show them.
        apy: '8.42%',
        estimatedYieldUsdcYearly: 16.84,
      },
    })

    // Header
    expect(html).toContain('Yield Vault Deposit')

    // Hero Panel
    expect(html).toContain('Deposit Amount')
    expect(html).toContain('200')
    expect(html).toContain('<span>Variable</span>')
    expect(html).toContain('Paid in USDC')
    expect(html).not.toMatch(/16\.84|~8\.4|8\.42%|APY|Est\. 1Y|Continuous/)

    // Details Rows
    expect(html).toContain('Vault Strategy')
    expect(html).toContain('USDC Yield Vault')
    expect(html).toContain('Not fixed or guaranteed')
    expect(html).toContain('USDC paid into the vault')
    expect(html).toContain('None (Instant Liquidity)')

    // Buttons
    expect(html).toContain('Confirm Deposit')
    expect(html).toContain('Pool Page')
  })

  it('renders a standardized LP Pool Deposit card for 1-Click Zap and Dual-Asset with slippage guard', () => {
    const zapHtml = renderAction({
      type: 'interactive_lp_deposit',
      title: 'Zap 100 USDC into USDC / EURC LP',
      data: {
        poolId: 'usdc-eurc-stable-pool',
        poolName: 'USDC / EURC',
        lpMode: 'zap',
        tokenA: 'USDC',
        tokenB: 'EURC',
        amount: 100,
        amountA: 100,
        amountADecimal: '100',
        lpTokenSymbol: 'afUSDC-EURC',
        estimatedLpOut: '99.500000',
        minLpShares: '99.002500',
        minLpSharesRaw: '99002500000000000000',
        poolSharePct: 0.512,
        feeTierPercent: 0.12,
        apy: '6.15% APR',
        impermanentLossRisk: 'Zero (Stable)',
        slippageBps: 50,
        estimatedFeeUsdc: '0.00125',
      },
    })

    expect(zapHtml).toContain('USDC / EURC Pool')
    expect(zapHtml).toContain('1-Click Zap')
    expect(zapHtml).toContain('afUSDC-EURC')
    expect(zapHtml).toContain('Confirm 1-Click Zap')
    expect(zapHtml).not.toContain('6.15%')
    expect(zapHtml).toContain('max-w-[390px]')
    expect(zapHtml).not.toContain('disabled=""')

    const farFromMarket = renderAction({
      type: 'interactive_lp_deposit',
      title: 'Zap',
      data: {
        poolId: 'usdc-weth-pool', poolName: 'USDC / WETH', lpMode: 'zap', tokenA: 'USDC', tokenB: 'WETH', amountA: 100,
        minLpSharesRaw: '1', slippageBps: 50,
        priceCheck: { level: 'consent', reason: 'deviation', poolPrice: 3_250, marketPrice: 2_500, deviationPct: 30 },
      },
    })
    expect(farFromMarket).toContain('30% above the live market price')
    expect(farFromMarket).toContain('Review the Price')
    expect(farFromMarket).toContain('disabled=""')

    const unguardedDualHtml = renderAction({
      type: 'interactive_lp_deposit',
      title: 'Add Liquidity: EURC / WETH',
      data: {
        poolId: 'eurc-weth-pool',
        poolName: 'EURC / WETH',
        lpMode: 'dual',
        tokenA: 'EURC',
        tokenB: 'WETH',
        amountA: 100,
        amountB: 0.04,
        slippageBps: 50,
      },
    })
    expect(unguardedDualHtml).toContain('You Supply')
    expect(unguardedDualHtml).toContain('max-w-[620px]')
    expect(unguardedDualHtml).toContain('flex-nowrap')
    expect(unguardedDualHtml).toContain('>+<')
    expect(unguardedDualHtml).toContain('Quote Required')
    expect(unguardedDualHtml).toContain('disabled=""')

    expect(
      buildActionAgainCommand(undefined, {
        type: 'interactive_lp_deposit',
        title: '',
        data: { poolId: 'usdc-eurc-stable-pool', poolName: 'USDC / EURC', lpMode: 'zap', amountA: 50 },
      })
    ).toBe('zap 50 USDC into USDC / EURC pool')

    expect(
      buildActionAgainCommand(undefined, {
        type: 'interactive_lp_deposit',
        title: '',
        data: { poolId: 'eurc-weth-pool', poolName: 'EURC / WETH', lpMode: 'dual', tokenA: 'EURC', tokenB: 'WETH', amountA: 100, amountB: 0.04 },
      })
    ).toBe('add 100 EURC and 0.04 WETH to EURC / WETH pool')
  })

  it('renders a Claim All Fees confirmation card with per-pool breakdown', () => {
    const html = renderAction({
      type: 'interactive_claim_fees',
      title: 'Claim All Fees',
      data: {
        claimScope: 'all',
        totalClaimableUsd: 5.08,
        estimatedFeeUsdc: '0.00110',
        claimPools: [
          {
            poolId: 'usdc-eurc-stable-pool',
            poolName: 'USDC / EURC',
            poolAddress: '0xC3EdDA15AdfaC31ADfC23aC86dC96d791f72bE8a',
            isVault: false,
            tokenA: 'USDC',
            tokenB: 'EURC',
            feeADecimal: '1.5',
            feeBDecimal: '1',
            feeARaw: '1500000',
            feeBRaw: '1000000',
            estimatedUsd: 2.58,
          },
          {
            poolId: 'usdc-yield-vault',
            poolName: 'USDC Yield Vault',
            poolAddress: '0xb2a6D2BF896b431a77FB9198519fE334Caf39e9A',
            isVault: true,
            tokenA: 'USDC',
            feeADecimal: '2.5',
            feeARaw: '2500000',
            estimatedUsd: 2.5,
          },
        ],
      },
    })

    expect(html).toContain('Claim All Fees')
    expect(html).toContain('Total Claimable')
    expect(html).toContain('4') // 1.5 USDC + 2.5 USDC aggregated
    expect(html).toContain('USDC')
    expect(html).toContain('>+<')
    expect(html).toContain('EURC')
    expect(html).toContain('$5.0800 USD')
    expect(html).toContain('Network Fee')
    expect(html).not.toContain('USDC Yield Vault')
    expect(html).toContain('Confirm Claim All (2)')
    expect(html).not.toContain('disabled=""')
    expect(buildActionAgainCommand(undefined, { type: 'interactive_claim_fees', title: '', data: { claimScope: 'all' } })).toBe('claim all fees')
    expect(
      buildActionAgainCommand(
        {
          id: 'r1',
          actionType: 'claim',
          title: 'All Fees Claimed',
          status: 'SUCCESS',
          txHash: '0x1',
          gasUsdc: 0.001,
          settlementLatencyMs: 500,
          timestamp: 1,
          failedPools: [],
        },
        { type: 'interactive_claim_fees', title: '', data: { claimScope: 'all' } }
      )
    ).toBeNull()
    expect(
      buildActionAgainCommand(
        {
          id: 'r2',
          actionType: 'claim',
          title: 'Fees Partially Claimed',
          status: 'SUCCESS',
          txHash: '0x2',
          gasUsdc: 0.001,
          settlementLatencyMs: 500,
          timestamp: 1,
          failedPools: ['USDC Yield Vault: Rejected'],
        },
        { type: 'interactive_claim_fees', title: '', data: { claimScope: 'all' } }
      )
    ).toBe('claim all fees')
  })

  it('renders an AMM LP Remove confirmation card with side-by-side You Receive, You Remove, and slippage guard', () => {
    const html = renderAction({
      type: 'interactive_lp_remove',
      title: 'Remove 50% LP from USDC / EURC',
      data: {
        poolId: 'usdc-eurc-stable-pool',
        poolName: 'USDC / EURC',
        tokenA: 'USDC',
        tokenB: 'EURC',
        lpTokenSymbol: 'afUSDC-EURC',
        removeMode: 'percent',
        removePercent: 50,
        lpAmount: 50,
        lpAmountDecimal: '50',
        lpAmountRaw: '50000000000000000000',
        estimatedOutA: '50',
        estimatedOutB: '45',
        minOutA: '49.75',
        minOutB: '44.775',
        minOutARaw: '49750000',
        minOutBRaw: '44775000',
        estimatedWithdrawUsd: 98.6,
        slippageBps: 50,
        estimatedFeeUsdc: '0.00095',
      },
    })

    expect(html).toContain('USDC / EURC Remove LP')
    expect(html).toContain('You Receive')
    expect(html).toContain('You Remove')
    expect(html).toContain('50')
    expect(html).toContain('45')
    expect(html).toContain('Min. Received')
    expect(html).toContain('49.75 USDC + 44.775 EURC')
    expect(html).toContain('Confirm Remove LP')
    expect(html).toContain('max-w-[620px]')
    expect(html).not.toContain('disabled=""')

    // Missing minOut guards disables Confirm
    const unguarded = renderAction({
      type: 'interactive_lp_remove',
      title: 'Remove 50% LP from USDC / EURC',
      data: {
        poolId: 'usdc-eurc-stable-pool',
        poolName: 'USDC / EURC',
        lpAmountRaw: '50000000000000000000',
        slippageBps: 50,
      },
    })
    expect(unguarded).toContain('Quote Required')
    expect(unguarded).toContain('disabled=""')

    expect(
      buildActionAgainCommand(undefined, {
        type: 'interactive_lp_remove',
        title: '',
        data: { poolName: 'USDC / EURC', removeMode: 'percent', removePercent: 50 },
      })
    ).toBe('remove 50% LP from USDC / EURC pool')
  })

  it('renders a standardized Session Security Configuration template with header and action button', () => {
    const html = renderAction({
      type: 'configure_session',
      title: 'Configure Autonomous Session Policy',
      data: {},
    })

    // Header
    expect(html).toContain('Session Key Authorization')
    expect(html).toContain('Smart Account Policy')

    // Omitted Hero and Details
    expect(html).not.toContain('Authorize an ephemeral ECDSA session key')
    expect(html).not.toContain('Execution Mode')
    expect(html).not.toContain('Gas Paymaster')
    expect(html).not.toContain('Spending Policy')
    expect(html).not.toContain('Key Storage')

    // Button
    expect(html).toContain('Configure Autonomous Session Policy')
    expect(html).toContain('meridian-cta-btn')
    expect(html).not.toContain('#9896ff')
    expect(html).not.toContain('#7c3aed')
    expect(html).not.toContain('#ffaa6b')
  })

  it('renders subscript zero notation for tiny crypto amounts like cirBTC (0.00000035 -> 0.0₆35)', () => {
    const html = renderAction({
      type: 'interactive_send',
      title: 'Transfer 0.00000035 cirBTC',
      data: {
        amount: 0.00000035,
        tokenSymbol: 'cirBTC',
        recipient: '0x1234567890123456789012345678901234567890',
        network: 'Arc Testnet',
      },
    })

    expect(html).toContain('0.0₆35')
    expect(html).toContain('cirBTC')
  })

  // ARC-025: the card is the only confirmation screen, so a recipient the browser has never paid
  // and a tolerance wider than 1% are surfaced before the confirm button, not after.
  it('warns before confirming a transfer to an unseen recipient', () => {
    const html = renderAction({
      type: 'interactive_send',
      title: 'Send 25 USDC',
      data: {
        amount: 25,
        tokenSymbol: 'USDC',
        recipient: '0x9d2f5f5f0f4e2f5b2c1a3d4e5f60718293a4b5c6',
      },
    })

    expect(html).toContain('Pre-confirmation warnings')
    expect(html).toContain('First transfer to this address')
  })

  it('warns before confirming a swap whose slippage exceeds the caution line', () => {
    const html = renderAction({
      type: 'interactive_swap',
      title: 'Swap 50 USDC to EURC',
      data: {
        amount: 50,
        fromToken: 'USDC',
        toToken: 'EURC',
        estimatedOut: '46.25',
        minReceived: '45.5',
        slippageBps: 150,
      },
    })

    expect(html).toContain('Pre-confirmation warnings')
    expect(html).toContain('Slippage tolerance is 1.5%')
  })

  it('shows no slippage warning at the 1% caution line', () => {
    const html = renderAction({
      type: 'interactive_swap',
      title: 'Swap 50 USDC to EURC',
      data: {
        amount: 50,
        fromToken: 'USDC',
        toToken: 'EURC',
        estimatedOut: '46.25',
        minReceived: '45.8',
        slippageBps: 100,
      },
    })

    expect(html).not.toContain('Pre-confirmation warnings')
    expect(html).not.toContain('Slippage tolerance is 1%')
  })
})

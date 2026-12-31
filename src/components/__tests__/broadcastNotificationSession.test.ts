import React from 'react'
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  BroadcastCard,
  capBroadcastQueue,
  createBroadcastId,
  hasBroadcastTxLink,
  MAX_VISIBLE_BROADCASTS,
  pollBroadcastTxHash,
  requiresBroadcastTxHash,
  resolveBroadcastAutoClose,
  shortenAddress,
  type BroadcastMessage,
} from '../BroadcastNotification'
import { NetworkModeProvider } from '../../context/NetworkModeContext'

describe('BroadcastNotification Session Template & Address Formatting', () => {
  it('shortens 42-char hex addresses to 0x1234...5678 format while preserving case', () => {
    expect(shortenAddress('0x5f8f1234567890abcdef2E70')).toBe('0x5f8f...2E70')
    expect(shortenAddress('0x1234567890123456789012345678901234567890')).toBe('0x1234...7890')
  })

  it('renders session funding broadcast card with clickable shortened explorer addresses', () => {
    const broadcast: BroadcastMessage = {
      id: 'test-fund',
      type: 'session',
      title: 'Funding Session Enclave',
      status: 'pending',
      badgeText: 'Transferring',
      details: {
        sessionAction: 'fund',
        amount: '2.50',
        tokenSymbol: 'USDC',
        budgetUsdc: 2.5,
        enclaveAddress: '0x1234567890123456789012345678901234567890',
        userAddress: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
        network: 'Arc_Testnet',
        durationHours: 24,
        autoExecute: true,
        sessionScope: 'marketplace',
      },
    }

    const html = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast,
        onRemove: () => {},
      })
    )

    expect(html).toContain('Funding Session Enclave')
    expect(html).toContain('Transferring')
    expect(html).toContain('2.5')
    expect(html).toContain('USDC')
    expect(html).toContain('Arc Testnet')
    // Enclave address link with label, shortened format, and explorer url
    expect(html).toContain('Enclave (0x1234...7890)')
    expect(html).toContain('https://testnet.arcscan.app/address/0x1234567890123456789012345678901234567890')
    // User address link with shortened format and explorer url
    expect(html).toContain('0xabcd...abcd')
    expect(html).toContain('https://testnet.arcscan.app/address/0xabcdefabcdefabcdefabcdefabcdefabcdefabcd')
    // Clickable cobalt Meridian address link with hover & top-right arrow translation
    expect(html).toContain('text-[var(--v2-accent)]')
    expect(html).toContain('group-hover/addr:text-[var(--v2-accent-hover)]')
    expect(html).toContain('group-hover/addr:translate-x-0.5')
    expect(html).toContain('group-hover/addr:-translate-y-0.5')
    expect(html).toContain('lucide-square-arrow-out-up-right')
    expect(html).not.toContain('hover:underline')
  })

  it('renders session sweep broadcast card with transaction link', () => {
    const broadcast: BroadcastMessage = {
      id: 'test-sweep',
      type: 'session',
      title: 'Enclave Funds Swept',
      status: 'success',
      badgeText: 'Success',
      details: {
        sessionAction: 'sweep',
        amount: '5.00',
        tokenSymbol: 'USDC',
        enclaveAddress: '0x1234567890123456789012345678901234567890',
        userAddress: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
        network: 'Arc_Testnet',
        txHash: '0x1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff',
        sessionScope: 'copilot',
      },
    }

    const html = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast,
        onRemove: () => {},
      })
    )

    expect(html).toContain('Enclave Funds Swept')
    expect(html).toContain('+5')
    expect(html).toContain('USDC')
    expect(html).toContain('ArcScan')
    expect(html).toContain('testnet.arcscan.app/tx/0x1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff')
    expect(html).toContain('https://testnet.arcscan.app/address/0x1234567890123456789012345678901234567890')
  })

  it('renders policy update metadata pills with clickable enclave address', () => {
    const broadcast: BroadcastMessage = {
      id: 'test-update',
      type: 'session',
      title: 'Session Policy Updated',
      status: 'success',
      badgeText: 'Success',
      details: {
        sessionAction: 'update',
        budgetUsdc: 10,
        durationHours: 168,
        autoExecute: true,
        enclaveAddress: '0x1234567890123456789012345678901234567890',
        network: 'Arc_Testnet',
        sessionScope: 'marketplace',
      },
    }

    const html = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast,
        onRemove: () => {},
      })
    )

    expect(html).toContain('Session Policy Updated')
    expect(html).toContain('7d')
    expect(html).toContain('Zero-Popup')
    expect(html).toContain('x402 AI Services')
    expect(html).toContain('0x1234...7890')
    expect(html).toContain('https://testnet.arcscan.app/address/0x1234567890123456789012345678901234567890')
  })

  it('uses only destination explorer URL for bridge notifications and never falls back to source burn link', () => {
    const destHash = '0x' + 'e'.repeat(64)
    const pendingHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'bridge-pending',
          type: 'bridge',
          title: 'Bridge Awaiting Destination Confirmation',
          status: 'pending',
          badgeText: 'Pending',
          details: {
            amount: '25',
            tokenSymbol: 'USDC',
            sourceChain: 'Arc_Testnet',
            destChain: 'Base_Sepolia',
            bridgeMode: 'direct',
            sourceExplorerUrl: 'https://testnet.arcscan.app/tx/0x' + '1'.repeat(64),
          },
        },
        onRemove: () => {},
      })
    )
    expect(pendingHtml).not.toContain('testnet.arcscan.app/tx/')

    const confirmedHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'bridge-confirmed',
          type: 'bridge',
          title: 'Bridge Completed Successfully',
          status: 'success',
          badgeText: 'Confirmed',
          details: {
            amount: '25',
            tokenSymbol: 'USDC',
            sourceChain: 'Arc_Testnet',
            destChain: 'Base_Sepolia',
            bridgeMode: 'direct',
            network: 'Base_Sepolia',
            txHash: destHash,
            destTxHash: destHash,
            explorerUrl: `https://sepolia.basescan.org/tx/${destHash}`,
            destExplorerUrl: `https://sepolia.basescan.org/tx/${destHash}`,
          },
        },
        onRemove: () => {},
      })
    )
    expect(confirmedHtml).toContain(`https://sepolia.basescan.org/tx/${destHash}`)
    expect(confirmedHtml).toContain('BaseScan')
  })

  it('uses active NetworkModeContext and mode-aware fallback chains when details.networkMode is omitted', () => {
    const txHash = '0x' + 'c'.repeat(64)
    const mainnetHtml = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'mainnet' },
        React.createElement(BroadcastCard, {
          broadcast: {
            id: 'mode-mainnet',
            type: 'send',
            title: 'USDC Transferred Successfully',
            status: 'success',
            badgeText: 'Confirmed',
            details: {
              amount: '15',
              tokenSymbol: 'USDC',
              recipient: '0x1234567890123456789012345678901234567890',
              txHash,
            },
          },
          onRemove: () => {},
        })
      )
    )
    expect(mainnetHtml).toContain(`https://explorer.arc.io/tx/${txHash}`)
    expect(mainnetHtml).toContain(`https://explorer.arc.io/address/0x1234567890123456789012345678901234567890`)
    expect(mainnetHtml).toContain('Arc Explorer')
    expect(mainnetHtml).not.toContain('testnet.arcscan.app')

    const testnetHtml = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'testnet' },
        React.createElement(BroadcastCard, {
          broadcast: {
            id: 'mode-testnet',
            type: 'send',
            title: 'USDC Transferred Successfully',
            status: 'success',
            badgeText: 'Confirmed',
            details: {
              amount: '15',
              tokenSymbol: 'USDC',
              recipient: '0x1234567890123456789012345678901234567890',
              txHash,
            },
          },
          onRemove: () => {},
        })
      )
    )
    expect(testnetHtml).toContain(`https://testnet.arcscan.app/tx/${txHash}`)
    expect(testnetHtml).toContain('ArcScan')

    const unknownBridgeDestHtml = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'mainnet' },
        React.createElement(BroadcastCard, {
          broadcast: {
            id: 'bridge-no-dest',
            type: 'bridge',
            title: 'Bridge Completed Successfully',
            status: 'success',
            badgeText: 'Confirmed',
            details: {
              amount: '10',
              tokenSymbol: 'USDC',
              sourceChain: 'Arc',
              bridgeMode: 'gateway',
              txHash,
            },
          },
          onRemove: () => {},
        })
      )
    )
    expect(unknownBridgeDestHtml).not.toContain('basescan.org')
    expect(unknownBridgeDestHtml).not.toContain('sepolia.basescan.org')
  })

  it('renders message only for failed/canceled and relies on title/badge/details for success/pending/info', () => {
    const successWithPartialBadge = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'partial-pool',
          type: 'pool',
          title: 'Removed — Auto-Swap Incomplete',
          status: 'success',
          badgeText: 'Partial',
          message: 'Hidden success message',
          details: {
            poolName: 'USDC / EURC Pool',
            poolAction: 'withdraw',
            amount: '50',
            tokenSymbol: 'USDC',
            network: 'Arc_Testnet',
            networkMode: 'testnet',
          },
        },
        onRemove: () => {},
      })
    )
    expect(successWithPartialBadge).toContain('Removed — Auto-Swap Incomplete')
    expect(successWithPartialBadge).toContain('Partial')
    expect(successWithPartialBadge).toContain('50')
    expect(successWithPartialBadge).not.toContain('Hidden success message')

    const failedWithReason = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'failed-pool',
          type: 'pool',
          title: 'Deposit Failed',
          status: 'failed',
          badgeText: 'Failed',
          message: 'Insufficient USDC balance.',
          details: {
            poolName: 'USDC / EURC Pool',
            amount: '50',
            tokenSymbol: 'USDC',
            network: 'Arc_Testnet',
            networkMode: 'testnet',
          },
        },
        onRemove: () => {},
      })
    )
    expect(failedWithReason).toContain('Insufficient USDC balance.')
  })

  it('renders PoolsTab minimum claim threshold info broadcasts cleanly without toast dependency', () => {
    const html = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'pool-threshold',
          type: 'pool',
          title: 'Below Minimum Claim ($0.01)',
          status: 'info',
          badgeText: 'Min 0.01 USDC',
          details: {
            poolId: 'usdc-eurc-stable-pool',
            poolName: 'USDC / EURC Pool',
            amount: '0.0042',
            tokenSymbol: 'USDC',
            network: 'Arc_Testnet',
            networkMode: 'testnet',
          },
        },
        onRemove: () => {},
      })
    )
    expect(html).toContain('Below Minimum Claim ($0.01)')
    expect(html).toContain('Min 0.01 USDC')
    expect(html).toContain('0.004')
    expect(html).toContain('USDC / EURC Pool')
  })

  it('recognizes Solana Base58 and Injective Bech32/Cosmos addresses and tx hashes', () => {
    const solAddr = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin'
    const solSig = '5'.repeat(88)
    const solHtml = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'testnet' },
        React.createElement(BroadcastCard, {
          broadcast: {
            id: 'sol-send',
            type: 'send',
            title: 'USDC Transferred Successfully',
            status: 'success',
            badgeText: 'Confirmed',
            details: {
              amount: '12',
              tokenSymbol: 'USDC',
              recipient: solAddr,
              network: 'Solana_Devnet',
              networkMode: 'testnet',
              destTxHash: solSig,
            },
          },
          onRemove: () => {},
        })
      )
    )
    expect(solHtml).toContain(`https://explorer.solana.com/address/${solAddr}?cluster=devnet`)
    expect(solHtml).toContain(`https://explorer.solana.com/tx/${solSig}?cluster=devnet`)

    const injAddr = `inj1${'q'.repeat(38)}`
    const injCosmosHash = 'a'.repeat(64)
    const injHtml = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'mainnet' },
        React.createElement(BroadcastCard, {
          broadcast: {
            id: 'inj-send',
            type: 'send',
            title: 'INJ Transferred Successfully',
            status: 'success',
            badgeText: 'Confirmed',
            details: {
              amount: '4',
              tokenSymbol: 'INJ',
              recipient: injAddr,
              network: 'Injective',
              networkMode: 'mainnet',
              txHash: injCosmosHash,
            },
          },
          onRemove: () => {},
        })
      )
    )
    expect(injHtml).toContain(`https://injscan.com/account/${injAddr}`)
    expect(injHtml).toContain(`https://injscan.com/transaction/${injCosmosHash}`)

    // Non-Base58 label on Solana must remain plain text rather than creating a broken explorer link
    const invalidSolHtml = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'testnet' },
        React.createElement(BroadcastCard, {
          broadcast: {
            id: 'sol-label',
            type: 'send',
            title: 'Send Failed',
            status: 'failed',
            badgeText: 'Failed',
            message: 'Canceled',
            details: {
              amount: '1',
              tokenSymbol: 'SOL',
              recipient: 'Main Wallet',
              network: 'Solana_Devnet',
              networkMode: 'testnet',
            },
          },
          onRemove: () => {},
        })
      )
    )
    expect(invalidSolHtml).toContain('Main Wallet')
    expect(invalidSolHtml).not.toContain('explorer.solana.com/address/Main')
  })

  it('resolves autoClose consistently for info updates and renders countdown bar with default delay', () => {
    expect(resolveBroadcastAutoClose('info', undefined, undefined, false)).toEqual({
      autoClose: true,
      autoCloseDelay: 5000,
    })
    expect(resolveBroadcastAutoClose('info', undefined, undefined, true)).toEqual({
      autoClose: true,
      autoCloseDelay: 5000,
    })
    expect(resolveBroadcastAutoClose('info', false, 7000, true)).toEqual({
      autoClose: false,
      autoCloseDelay: 7000,
    })
    expect(resolveBroadcastAutoClose('pending', undefined, undefined, true)).toEqual({
      autoClose: false,
      autoCloseDelay: 5000,
    })

    const barHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'info-timer',
          type: 'pool',
          title: 'Nothing to Harvest Yet',
          status: 'info',
          autoClose: true,
          details: {
            poolName: 'All Active Pools',
            network: 'Arc_Testnet',
            networkMode: 'testnet',
          },
        },
        onRemove: () => {},
      })
    )
    expect(barHtml).toContain('broadcast-timer-bar')
    expect(barHtml).toContain('broadcastTimerShrink 5000ms')
  })

  it('treats both Arc Mainnet and Arc Testnet sourceChains as same-chain in PoolBroadcastContent', () => {
    const mainnetArcHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'pool-arc-mainnet',
          type: 'pool',
          title: 'Deposited into Galaxy USDC',
          status: 'success',
          badgeText: 'Confirmed',
          details: {
            poolName: 'Galaxy USDC (MORPHO)',
            poolAction: 'deposit',
            amount: '100',
            tokenSymbol: 'USDC',
            sourceChain: 'Arc',
            network: 'Arc',
            networkMode: 'mainnet',
          },
        },
        onRemove: () => {},
      })
    )
    expect(mainnetArcHtml).toContain('Galaxy USDC (MORPHO)')
    expect(mainnetArcHtml).not.toContain('Amount:')

    const crossChainZapHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'pool-base-zap',
          type: 'pool',
          title: 'Cross-Chain Deposit Complete!',
          status: 'success',
          badgeText: 'Confirmed',
          details: {
            poolName: 'Arc Yield Vault',
            poolAction: 'zap',
            amount: '25',
            tokenSymbol: 'USDC',
            sourceChain: 'Base',
            network: 'Arc',
            networkMode: 'mainnet',
          },
        },
        onRemove: () => {},
      })
    )
    expect(crossChainZapHtml).toContain('Amount:')
    expect(crossChainZapHtml).toContain('Base')
    expect(crossChainZapHtml).toContain('Arc')
  })

  it('separates USD withdrawal value from burned LP share count on LP withdraw cards', () => {
    const html = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'lp-withdraw',
          type: 'pool',
          title: 'Liquidity Removed!',
          status: 'success',
          badgeText: 'Confirmed',
          details: {
            poolId: 'usdc-cirbtc-pool',
            poolName: 'USDC / cirBTC Pool',
            poolAction: 'withdraw',
            amount: '100',
            tokenSymbol: 'USD',
            lpAmount: '0.4521',
            network: 'Arc_Testnet',
            networkMode: 'testnet',
          },
        },
        onRemove: () => {},
      })
    )
    expect(html).toContain('100')
    expect(html).toContain('USD')
    expect(html).toContain('LP Burned:')
    expect(html).toContain('0.4521 af-USDC-cirBTC')
    expect(html).not.toContain('<img')
  })

  it('shows Indexing on-chain badge only while pending with active indexing, never as a fake success spinner', () => {
    const recipient = '0x1234567890123456789012345678901234567890'
    const indexingHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'send-indexing',
          type: 'send',
          title: 'Transfer Submitted — Confirmation Pending',
          status: 'pending',
          badgeText: 'Indexing',
          details: {
            amount: '10',
            tokenSymbol: 'USDC',
            recipient,
            network: 'Arc_Testnet',
            networkMode: 'testnet',
            indexingOnChain: true,
          },
        },
        onRemove: () => {},
      })
    )
    expect(indexingHtml).toContain('Indexing on-chain...')
    expect(indexingHtml).toContain(`https://testnet.arcscan.app/address/${recipient}`)
    expect(indexingHtml).not.toContain('broadcastTimerShrink')

    const infoFallbackHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'send-timeout',
          type: 'send',
          title: 'Transfer Submitted — Confirmation Pending',
          status: 'info',
          badgeText: 'Check explorer',
          details: {
            amount: '10',
            tokenSymbol: 'USDC',
            recipient,
            network: 'Arc_Testnet',
            networkMode: 'testnet',
            indexingOnChain: false,
          },
        },
        onRemove: () => {},
      })
    )
    expect(infoFallbackHtml).not.toContain('Indexing on-chain...')
    expect(infoFallbackHtml).toContain(`https://testnet.arcscan.app/address/${recipient}`)

    const successWithoutHashHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'send-no-hash-success',
          type: 'send',
          title: 'USDC Transferred Successfully',
          status: 'success',
          badgeText: 'Confirmed',
          details: {
            amount: '10',
            tokenSymbol: 'USDC',
            recipient,
            network: 'Arc_Testnet',
            networkMode: 'testnet',
          },
        },
        onRemove: () => {},
      })
    )
    expect(successWithoutHashHtml).not.toContain('Indexing on-chain...')
    expect(successWithoutHashHtml).toContain(`https://testnet.arcscan.app/address/${recipient}`)
  })

  it('requires txHash for send/bridge/swap/funded-session and polls until a valid txHash is resolved or exhausted', async () => {
    expect(requiresBroadcastTxHash('send', { amount: '5' })).toBe(true)
    expect(requiresBroadcastTxHash('bridge', { amount: '5' })).toBe(true)
    expect(requiresBroadcastTxHash('swap', { fromAmount: '5' })).toBe(true)
    expect(requiresBroadcastTxHash('deposit', { amount: '5' })).toBe(true)
    expect(requiresBroadcastTxHash('session', { sessionAction: 'fund', amount: '5.00' })).toBe(true)
    expect(requiresBroadcastTxHash('session', { sessionAction: 'update' })).toBe(false)
    expect(requiresBroadcastTxHash('session', { sessionAction: 'reset' })).toBe(false)
    expect(requiresBroadcastTxHash('pool', { amount: '5' })).toBe(true)

    expect(hasBroadcastTxLink('send', { network: 'Arc_Testnet' }, 'testnet')).toBe(false)
    const validHash = '0x' + 'a'.repeat(64)
    expect(hasBroadcastTxLink('send', { network: 'Arc_Testnet', txHash: validHash }, 'testnet')).toBe(true)

    let attempts = 0
    const resolved = await pollBroadcastTxHash(
      async () => {
        attempts += 1
        if (attempts === 1) return undefined
        if (attempts === 2) throw new Error('transient rpc error')
        return validHash
      },
      { chain: 'Arc_Testnet', maxAttempts: 4, intervalMs: 1 }
    )
    expect(attempts).toBe(3)
    expect(resolved).toEqual({ txHash: validHash, explorerUrl: undefined })

    const exhausted = await pollBroadcastTxHash(async () => undefined, {
      chain: 'Arc_Testnet',
      maxAttempts: 2,
      intervalMs: 1,
    })
    expect(exhausted).toBeNull()

    let abortedCalls = 0
    const aborted = await pollBroadcastTxHash(
      async () => {
        abortedCalls += 1
        return validHash
      },
      { chain: 'Arc_Testnet', maxAttempts: 3, intervalMs: 1, isAborted: () => true }
    )
    expect(aborted).toBeNull()
    expect(abortedCalls).toBe(0)
  })

  it('renders summary pills in SessionBroadcastContent for activate, revoke, and reset actions', () => {
    const enclaveAddress = '0x1234567890123456789012345678901234567890'
    const resetHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'session-reset',
          type: 'session',
          title: 'Session Policy Reset',
          status: 'canceled',
          badgeText: 'Reset',
          details: {
            sessionAction: 'reset',
            enclaveAddress,
            network: 'Arc_Testnet',
            networkMode: 'testnet',
            sessionScope: 'copilot',
          },
        },
        onRemove: () => {},
      })
    )
    expect(resetHtml).toContain('Force Reset')
    expect(resetHtml).toContain('Copilot')
    expect(resetHtml).toContain('0x1234...7890')

    const activateHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'session-activate',
          type: 'session',
          title: 'Session Activated',
          status: 'success',
          badgeText: 'Success',
          details: {
            sessionAction: 'activate',
            budgetUsdc: 25,
            durationHours: 24,
            autoExecute: true,
            enclaveAddress,
            network: 'Arc_Testnet',
            networkMode: 'testnet',
            sessionScope: 'marketplace',
          },
        },
        onRemove: () => {},
      })
    )
    expect(activateHtml).toContain('Activated')
    expect(activateHtml).toContain('25 USDC')
    expect(activateHtml).toContain('1d')
    expect(activateHtml).toContain('Zero-Popup')
    expect(activateHtml).toContain('x402 AI Services')

    const revokeHtml = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'session-revoke',
          type: 'session',
          title: 'Session Revoked',
          status: 'info',
          details: {
            sessionAction: 'revoke',
            enclaveAddress,
            network: 'Arc_Testnet',
            networkMode: 'testnet',
            sessionScope: 'copilot',
          },
        },
        onRemove: () => {},
      })
    )
    expect(revokeHtml).toContain('Revoked')
    expect(revokeHtml).toContain('Copilot')
  })

  it('caps broadcast queue at 5 items, preserves pending items before settled ones, and generates UUID ids', () => {
    expect(MAX_VISIBLE_BROADCASTS).toBe(5)
    const id = createBroadcastId()
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)

    const queue = capBroadcastQueue([
      { id: 'new-info', title: 'New Info', status: 'info' },
      { id: 'p1', title: 'Pending 1', status: 'pending' },
      { id: 's1', title: 'Success Old', status: 'success' },
      { id: 'p2', title: 'Pending 2', status: 'pending' },
      { id: 'p3', title: 'Pending 3', status: 'pending' },
      { id: 'p4', title: 'Pending 4', status: 'pending' },
    ])
    expect(queue).toHaveLength(5)
    expect(queue.map((b) => b.id)).toEqual(['new-info', 'p1', 'p2', 'p3', 'p4'])

    const allPending = capBroadcastQueue([
      { id: 'head', title: 'Head', status: 'pending' },
      { id: 'p1', title: 'P1', status: 'pending' },
      { id: 'p2', title: 'P2', status: 'pending' },
      { id: 'p3', title: 'P3', status: 'pending' },
      { id: 'p4', title: 'P4', status: 'pending' },
      { id: 'p5', title: 'P5', status: 'pending' },
    ])
    expect(allPending.map((b) => b.id)).toEqual(['head', 'p1', 'p2', 'p3', 'p4'])
  })

  it('renders light USDC Liquid Meridian surface tokens without dark slate classes or transition-all', () => {
    const html = renderToStaticMarkup(
      React.createElement(BroadcastCard, {
        broadcast: {
          id: 'meridian-deposit',
          type: 'deposit',
          title: 'Deposit Completed Successfully',
          status: 'success',
          badgeText: 'Confirmed',
          details: {
            amount: '50',
            tokenSymbol: 'USDC',
            sourceChain: 'Arc_Testnet',
            network: 'Arc_Testnet',
            networkMode: 'testnet',
            txHash: '0x' + 'a'.repeat(64),
          },
        },
        onRemove: () => {},
      })
    )
    expect(html).toContain('data-arcis-surface="light"')
    expect(html).toContain('meridian-glass')
    expect(html).toContain('var(--v2-mainnet-soft)')
    expect(html).not.toMatch(/mt-3 pt-2\.5 border-t border-\[var\(--v2-border\)\][^>]*>[\s\S]{0,120}Transaction:/)
    expect(html).toContain('<span class="text-xs font-medium v2-tabular">ArcScan</span>')
    expect(html).not.toContain('bg-slate-900')
    expect(html).not.toContain('text-emerald-400')
    expect(html).not.toContain('transition-all')
  })
})

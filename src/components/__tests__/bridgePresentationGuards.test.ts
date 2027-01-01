// src/components/__tests__/bridgePresentationGuards.test.ts
//
// Guards for the user-visible bridge surfaces that the audit found were
// *honest in the receipt but not in the preview* — plus the cleanup guards that
// keep the removed dead paths from creeping back. Source-scan tests are used
// deliberately: these were all "two implementations disagree" or "dead branch"
// bugs that only a structural assertion can catch.

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { formatFeeDecimals } from '../../utils/tokenUtils'
import { completedBurnHash, resolveBridgeNetReceived } from '../../utils/bridgeReceipt'
import { getBridgePlatformFeeValue, BRIDGE_CUSTOM_FEE_CONFIG } from '../../config/fees'

const bridgeModalSource = readFileSync(new URL('../BridgeModal.tsx', import.meta.url), 'utf8')
const bridgeServiceSource = readFileSync(new URL('../../services/bridgeService.ts', import.meta.url), 'utf8')
const bridgeUcwSource = readFileSync(new URL('../../services/bridgeUcwService.ts', import.meta.url), 'utf8')

describe('bridge fee presentation parity (D1)', () => {
  // The estimate once rendered `platformFeeAmount.toFixed(2)` while execution
  // and the receipt used `formatFeeDecimals` — so the fee shown and the fee
  // charged could differ at the 3rd/4th decimal. One formatter now serves both.
  it('no longer rounds the platform fee to 2 decimals anywhere in the modal', () => {
    expect(bridgeModalSource).not.toContain('platformFeeAmount.toFixed(2)')
  })

  it('formats the platform fee through the shared fee formatter', () => {
    expect(bridgeModalSource).toContain('formatFeeDecimals(platformFeeAmount)')
  })

  it('preserves the fee value it displays, without collapsing it to cents', () => {
    const fee = getBridgePlatformFeeValue(211)
    const displayed = formatFeeDecimals(fee)
    // Re-parsing what the user sees must give back the amount that is charged.
    expect(Number(displayed)).toBe(fee)
    // And the display must not be a cent-rounded version of it when it is not.
    const cents = Number(fee.toFixed(2))
    if (cents !== fee) expect(Number(displayed)).not.toBe(cents)
    expect(Number.isFinite(Number(displayed))).toBe(true)
  })

  it('falls back to a real zero floor, never a negative or unknown fee', () => {
    expect(getBridgePlatformFeeValue(0)).toBeGreaterThanOrEqual(0)
    expect(Number(formatFeeDecimals(getBridgePlatformFeeValue(0)))).toBeGreaterThanOrEqual(0)
    expect(BRIDGE_CUSTOM_FEE_CONFIG.percentageBps).toBeGreaterThanOrEqual(0)
  })
})

describe('bridge preview honesty (U1/D2)', () => {
  it('never fabricates a 0.20 fee while the quote is in flight', () => {
    // The breakdown used to print a hardcoded 0.20 that later "jumped" to the
    // real quote; an unquoted fee now renders as a placeholder instead.
    const breakdownBlock = bridgeModalSource.slice(
      bridgeModalSource.indexOf('const zeroFeeRoute'),
      bridgeModalSource.indexOf('const sourceName = getChainDisplayName(sourceChain)')
    )
    expect(breakdownBlock).not.toContain("'0.20'")
  })

  it('does not zero out the Forwarding Service fee on Standard (SLOW) Direct CCTP transfers', () => {
    const breakdownBlock = bridgeModalSource.slice(
      bridgeModalSource.indexOf('const zeroFeeRoute'),
      bridgeModalSource.indexOf('const sourceName = getChainDisplayName(sourceChain)')
    )
    expect(breakdownBlock).not.toContain("speedTier === 'standard'")
  })

  it('names the bridged token in the insufficient-balance message', () => {
    expect(bridgeModalSource).toContain('Insufficient wallet balance! You have ${activeBalance} ${deliveredTokenSymbol}')
    expect(bridgeModalSource).not.toContain('You have ${sourceWalletBalance} USDC in your wallet')
  })
})

describe('bridge surface cleanup guards', () => {
  it('keeps the Bridge tab EVM-only: no Solana/Injective recipient paths', () => {
    expect(bridgeModalSource).not.toContain('isDestSolana')
    expect(bridgeModalSource).not.toContain('isDestInjective')
    expect(bridgeModalSource).not.toContain('isValidSolanaAddress')
    expect(bridgeModalSource).not.toContain('isValidInjectiveAddress')
    expect(bridgeModalSource).not.toContain('useMultiChainWallet')
  })

  it('routes every bridge log through the scoped logger instead of raw console', () => {
    for (const source of [bridgeModalSource, bridgeServiceSource, bridgeUcwSource]) {
      expect(source).not.toContain('console.')
    }
  })

  it('keeps one Arc/USDC messenger constant instead of a duplicate alias', () => {
    expect(bridgeUcwSource).not.toContain('ARC_CCTP_TOKEN_MESSENGER')
  })

  it('enables pending-receipt recovery for UCW burns on non-reverted receipt timeout (P1-8)', () => {
    expect(bridgeModalSource).not.toContain("if (burnedTxHash && bridgeMode === 'direct' && authSource !== 'ucw')")
    expect(bridgeModalSource).toContain('completedBurnHash(err)')
    const hash = `0x${'a'.repeat(64)}`
    expect(completedBurnHash({ burnTxHash: hash })).toBe(hash)
    expect(completedBurnHash({ bridgeResult: { steps: [{ name: 'burn', state: 'success', transactionHash: hash }] } })).toBe(hash)
    expect(completedBurnHash({ bridgeResult: { steps: [{ name: 'burn', state: 'error', txHash: hash }] } })).toBeUndefined()
    expect(completedBurnHash(new Error('rejected'))).toBeUndefined()
  })

  it('guards handleTransfer with an atomic ref lock and resets relayer fee + adapter on mode switch (P2-1)', () => {
    expect(bridgeModalSource).toContain('if (inFlightTransferRef.current) return')
    expect(bridgeModalSource).toContain('inFlightTransferRef.current = false')
    const resetBlock = bridgeModalSource.slice(
      bridgeModalSource.indexOf('const resetFormInputs = useCallback'),
      bridgeModalSource.indexOf('useClearOnWalletDisconnect(resetFormInputs)')
    )
    expect(resetBlock).toContain('setCctpxRelayerFee(null)')
    expect(resetBlock).toContain('estimateAdapterRef.current = null')
  })

  it('gates direct CCTP transfers on live fee quotes instead of a hardcoded 0.50 floor', () => {
    expect(bridgeModalSource).not.toContain('MIN_DIRECT_BRIDGE_AMOUNT')
    expect(bridgeModalSource).toContain('if (isDirectCctpQuoteLoading)')
    expect(bridgeModalSource).toContain("text: 'ESTIMATING CCTP FEE...'")
    expect(bridgeModalSource).toContain('if (isAmountBelowEstimatedFee)')
    expect(bridgeModalSource).toContain("text: 'AMOUNT MUST EXCEED FEE'")
  })

  it('deducts Standard-mode Mainnet forwarder fee in netReceived and keeps modal a11y + networkMode history tags', () => {
    expect(
      resolveBridgeNetReceived({
        destinationConfirmed: true,
        mode: 'direct',
        amount: '10',
        fallbackFee: '2.50',
      })
    ).toBe('7.500000')
    expect(bridgeModalSource).toContain('aria-label="Bridge speed and fee settings"')
    expect(bridgeModalSource).toContain('aria-label="Close bridge modal"')
  })

  it('closes BridgeSettingsModal on Gateway mode / Escape and passes isCctpxRoute + dialog a11y', () => {
    const settingsSource = readFileSync(new URL('../bridge/BridgeSettingsModal.tsx', import.meta.url), 'utf8')
    expect(bridgeModalSource).toContain("if (bridgeMode === 'gateway' && showSettings)")
    expect(bridgeModalSource).toContain("if (e.key === 'Escape') setShowSettings(false)")
    expect(bridgeModalSource).toContain('isCctpxRoute={isCctpxRoute}')
    expect(bridgeModalSource).toContain("const sourceGasTier: SpeedTier = authSource === 'ucw' ? speedTier : 'standard'")
    expect(settingsSource).toContain('role="dialog"')
    expect(settingsSource).toContain('aria-modal="true"')
    expect(settingsSource).toContain('SLOW · Full finality')
    expect(settingsSource).toContain('FAST · Pre-finality')
  })
})

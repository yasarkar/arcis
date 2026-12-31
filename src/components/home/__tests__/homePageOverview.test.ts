import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { NetworkModeProvider } from '../../../context/NetworkModeContext'
import HomePage, { computeChapterStops, resolveChapterStepTarget } from '../HomePage'
import UsdcMeridianCanvas, { computeFooterPinOffset, resolveCanvasPose, sampleChapterPose } from '../UsdcMeridianCanvas'
import Footer from '../../Footer'

function renderHome(
  initialMode: 'mainnet' | 'testnet',
  overrides: Partial<React.ComponentProps<typeof HomePage>> = {},
) {
  return renderToStaticMarkup(
    React.createElement(
      NetworkModeProvider,
      { initialMode },
      React.createElement(HomePage, {
        onNavigate: vi.fn(),
        ...overrides,
      }),
    ),
  )
}

describe('HomePage USDC Liquid Meridian Overview', () => {
  it('renders mainnet-specific labels and omits testnet faucet CTA in mainnet mode', () => {
    const html = renderHome('mainnet', { onOpenFaucet: vi.fn() })
    expect(html).toContain('Arc Mainnet')
    expect(html).toContain('Earn &amp; Borrow')
    expect(html).not.toContain('Request testnet funds')
    expect(html).not.toContain('Open Circle sign-in')
  })

  it('renders testnet-specific labels and faucet/passkey onboarding triggers in testnet mode', () => {
    const html = renderHome('testnet', {
      onOpenFaucet: vi.fn(),
      onOpenCircleAuth: vi.fn(),
      walletConnected: false,
    })
    expect(html).toContain('Arc Testnet')
    expect(html).toContain('Pools &amp; Vault')
    expect(html).toContain('Request testnet funds')
    expect(html).toContain('Open Circle sign-in')
  })

  it('omits the removed demo workbench and bolted-on connected strip', () => {
    const html = renderHome('mainnet', {
      walletConnected: true,
      walletAddress: '0x1234567890abcdef1234567890abcdef12345678',
    })
    expect(html).not.toContain('Settlement workbench')
    expect(html).not.toContain('0x1234...5678')
  })

  it('does not advertise disabled gasless relayer sponsorship', () => {
    for (const mode of ['mainnet', 'testnet'] as const) {
      const html = renderHome(mode, { onOpenCircleAuth: vi.fn() })
      expect(html).not.toMatch(/Gas Station/i)
      expect(html).not.toMatch(/100%\s*Gasless/i)
    }
  })

  it('exposes 5 full-viewport chapter stages, chapter nav, and accessible FAQ attributes', () => {
    const html = renderHome('mainnet')
    expect(html).toContain('aria-label="Overview chapters"')
    expect(html).toContain('meridian-chapter-rail')
    expect(html).toContain('data-hidden="false"')
    expect(html).toContain('id="chapter-hero"')
    expect(html).toContain('native USDC settlement')
    expect(html).toContain('Direct routing between unified cross-chain balances')
    expect(html).toContain('lg:grid-cols-5')
    expect(html).not.toContain('Explore liquidity')
    expect(html).toContain('id="chapter-liquidity"')
    expect(html).toContain('liquidity-conduit-group')
    expect(html).toContain('liquidity-conduit-draw')
    expect(html).toContain('liquidity-conduit-flow')
    expect(html).toContain('liquidityUsdcMask')
    expect(html).toContain('id="chapter-modules"')
    expect(html).toContain('modulesUsdcMask')
    expect(html).toContain('module-fan-conduit')
    expect(html).toContain('id="chapter-compare"')
    expect(html).toContain('compareUsdcMask')
    expect(html).toContain('compare-focus-conduit')
    expect(html).toContain('role="tablist"')
    expect(html).toContain('role="tabpanel"')
    expect(html).toContain('compare-tab-progress')
    expect(html).toContain('compare-card-stage')
    expect(html).toContain('compare-focus-pin')
    expect(html).toContain('Native USDC gas with predictable dollar fees.')
    expect(html).toContain('id="chapter-faq"')
    expect(html).toContain('faqUsdcMask')
    expect(html).toContain('faq-active-conduit')
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-controls="faq-panel-0"')
    expect(html).toContain('data-open="true"')
    expect(html).toContain('aria-pressed="false"')
    expect(html).toContain('Pause topic rotation')
    expect(html).toContain('tabindex="0"')
    expect(html).toContain('tabindex="-1"')
    expect(html).toContain('id="faq-panel-4" data-open="false" inert=""')
    expect(html).toContain('bg-[var(--v2-rail-dot)]')
    expect(html).toContain('text-[var(--v2-mainnet-text)]')
    expect(html).not.toContain('text-[#0C8A61]')
    expect(html).not.toContain('text-[#556D8B]')
    expect(html).not.toContain('bg-[#0B53BF]/25')
    expect(html).not.toContain('Why Arcis on Arc ?')
    expect(html).toContain('Why Arcis on Arc?')
    expect(html).toContain('Chain ID 5042')
    expect(html).not.toContain('transition-all')
    expect(html).toContain('meridian-glass')
    expect(html).toContain('meridian-glass-quiet')
    expect(html).toContain('meridian-glass-bar')
    expect(html).not.toMatch(/bg-white\/(80|85|86|88|94)/)
  })

  it('computes chapter stops including footer when present and steps one chapter per scroll', () => {
    const stopsWithFooter = computeChapterStops([64, 900, 1800, 2700, 3600], 4120)
    expect(stopsWithFooter).toEqual([0, 900, 1800, 2700, 3600, 4120])

    expect(resolveChapterStepTarget(stopsWithFooter, 0, 1)).toBe(1)
    expect(resolveChapterStepTarget(stopsWithFooter, 0, -1)).toBeNull()
    expect(resolveChapterStepTarget(stopsWithFooter, 900, 1)).toBe(2)
    expect(resolveChapterStepTarget(stopsWithFooter, 900, -1)).toBe(0)
    expect(resolveChapterStepTarget(stopsWithFooter, 3600, 1)).toBe(5)
    expect(resolveChapterStepTarget(stopsWithFooter, 4120, -1)).toBe(4)
    expect(resolveChapterStepTarget(stopsWithFooter, 4120, 1)).toBeNull()

    // No extra footer stop when FAQ already reaches bottom of document
    const stopsNoFooter = computeChapterStops([64, 900, 1800, 2700, 3600], 3640)
    expect(stopsNoFooter).toEqual([0, 900, 1800, 2700, 3600])
  })
})

describe('UsdcMeridianCanvas', () => {
  it('renders true 3D volumetric minted USDC coin with front/back faces, milled cylinder rim, and raised relief', () => {
    const mainnetHtml = renderToStaticMarkup(React.createElement(UsdcMeridianCanvas, { isMainnet: true }))
    expect(mainnetHtml).toContain('aria-hidden="true"')
    expect(mainnetHtml).toContain('data-mode="mainnet"')
    expect(mainnetHtml).toContain('meridian-usdc-core')
    expect(mainnetHtml).toContain('meridian-emblem-track')
    expect(mainnetHtml).toContain('usdc-3d-scene')
    expect(mainnetHtml).toContain('usdc-3d-nudge')
    expect(mainnetHtml).toContain('usdc-coin-body')
    expect(mainnetHtml).toContain('usdc-coin-rim-facet')
    expect(mainnetHtml).toContain('usdc-coin-front')
    expect(mainnetHtml).toContain('usdc-coin-back')
    expect(mainnetHtml).toContain('usdc-coin-relief-front')
    expect(mainnetHtml).toContain('usdc-coin-relief-back')
    expect(mainnetHtml).toContain('meridian-ring-outer')
    expect(mainnetHtml).toContain('meridian-ring-mid')
    expect(mainnetHtml).toContain('meridian-flow-line')
    expect(mainnetHtml).toContain('meridian-usdc-sheen')
    expect(mainnetHtml).toContain('meridianUsdcCoinClip')
    expect(mainnetHtml).toContain('meridian-progress-rail')

    const testnetHtml = renderToStaticMarkup(React.createElement(UsdcMeridianCanvas, { isMainnet: false }))
    expect(testnetHtml).toContain('data-mode="testnet"')

    // Chapter 2 (Modules) mirrors Chapter 0 (Hero) and Chapter 3 (Compare) mirrors Chapter 2 in 3D facing and bank angle
    const heroPose = sampleChapterPose(0)
    const liquidityPose = sampleChapterPose(1)
    const modulesPose = sampleChapterPose(2)
    const comparePose = sampleChapterPose(3)
    const normalizeDeg = (deg: number) => ((((deg % 360) + 540) % 360) - 180)
    expect(normalizeDeg(heroPose.rotY)).toBe(-24)
    expect(normalizeDeg(liquidityPose.rotY)).toBe(0)
    expect(normalizeDeg(modulesPose.rotY)).toBe(24)
    expect(normalizeDeg(comparePose.rotY)).toBe(-24)
    expect(comparePose.opacity).toBeGreaterThan(0.9)
    expect(modulesPose.rotX).toBe(heroPose.rotX)
    expect(modulesPose.rotZ).toBe(-heroPose.rotZ)
    expect(comparePose.rotX).toBe(heroPose.rotX)
    expect(comparePose.rotZ).toBe(heroPose.rotZ)
    // Mid-transition between chapters passes through the edge-on/reverse 3D turn
    expect(sampleChapterPose(0.5).rotY).toBe(-192)

    // Pin the 3D coin in Chapter 5 when scrolling past it into Footer (normalized by body zoom)
    expect(computeFooterPinOffset(120, 0.9)).toBe(0)
    expect(computeFooterPinOffset(0, 0.9)).toBe(0)
    expect(computeFooterPinOffset(-180, 0.9)).toBeCloseTo(-200, 5)

    // Reduced motion locks the coin to a static muted pose regardless of scroll chapter position
    const locked = resolveCanvasPose(2.5, true)
    expect(locked.x).toBe(heroPose.x)
    expect(locked.y).toBe(heroPose.y)
    expect(locked.rotY).toBe(heroPose.rotY)
    expect(locked.opacity).toBeLessThan(0.5)
    expect(resolveCanvasPose(2, false)).toEqual(modulesPose)
  })
})

describe('Footer light Meridian surface', () => {
  it('renders network status, back-to-top, and mode-aware Faucet visibility without extra CTA banner', () => {
    const mainnetFooter = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'mainnet' },
        React.createElement(Footer, { surface: 'light', onNavigate: vi.fn(), onOpenFaucet: vi.fn() }),
      ),
    )
    expect(mainnetFooter).not.toContain('Ready to settle natively in USDC?')
    expect(mainnetFooter).toContain('Arc Mainnet · 5042')
    expect(mainnetFooter).toContain('Back to top')
    expect(mainnetFooter).not.toContain('>Faucet<')
    expect(mainnetFooter).toContain('for="footer-email"')
    expect(mainnetFooter).toContain('role="status"')
    expect(mainnetFooter).not.toContain('text-[#0C8A61]')

    const testnetFooter = renderToStaticMarkup(
      React.createElement(
        NetworkModeProvider,
        { initialMode: 'testnet' },
        React.createElement(Footer, { surface: 'light', onNavigate: vi.fn(), onOpenFaucet: vi.fn() }),
      ),
    )
    expect(testnetFooter).toContain('Arc Testnet · 5042002')
    expect(testnetFooter).toContain('>Faucet<')
  })
})

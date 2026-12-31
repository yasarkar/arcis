import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

describe('ConcentratedLiquidityModal & Slippage Tolerance Design', () => {
  const modalSource = readFileSync(
    resolve(__dirname, '../ConcentratedLiquidityModal.tsx'),
    'utf-8'
  )
  const actionModalSource = readFileSync(
    resolve(__dirname, '../PoolActionModal.tsx'),
    'utf-8'
  )
  const panelSource = readFileSync(
    resolve(__dirname, '../actions/PoolSlippagePanel.tsx'),
    'utf-8'
  )

  it('uses the shared PoolSlippagePanel and SlippagePreset state just like PoolActionModal', () => {
    expect(modalSource).toContain('<PoolSlippagePanel')
    expect(modalSource).toContain('SlippagePreset')
    expect(modalSource).toContain('Slippage Settings')
    expect(modalSource).toContain('<Settings')
    expect(actionModalSource).toContain('<PoolSlippagePanel')
  })

  it('offers 25%, 50%, 75%, and Max quick deposit buttons for both tokens', () => {
    expect(modalSource).toContain('[25, 50, 75, 100]')
    expect(modalSource).toContain("pct === 100 ? 'Max' : `${pct}%`")
  })

  it('persists and clamps slippage via useWalletSettings and POOL_MAX_SLIPPAGE_BPS', () => {
    expect(modalSource).toContain('useWalletSettings(walletAddress)')
    expect(modalSource).toContain('POOL_MAX_SLIPPAGE_BPS / 100')
    expect(modalSource).toContain('walletSettings.poolSlippageType')
  })

  it('applies Meridian cobalt accent tokens to selected buttons in PoolSlippagePanel', () => {
    expect(panelSource).toContain('bg-[var(--v2-accent)]')
    expect(panelSource).toContain('border-[var(--v2-accent)]')
    expect(panelSource).toContain("selectedSlippageType === 'custom'")
    expect(panelSource).toContain('Custom')
  })
})

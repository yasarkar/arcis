import { usePoolTabs } from './poolAccessibility'
// src/components/pools/mainnet/MainnetPoolsHub.tsx
// Mainnet DeFi Hub rendered inside the Pools tab when NetworkMode === 'mainnet'.
// Groups Circle App Kit Earn (Morpho & Veda vaults) and Borrow (Morpho credit markets) under one tab.

import { useEffect, useState } from 'react'
import { Landmark, Sparkles } from 'lucide-react'
import type { PoolsPrefillIntent } from '../../../types/marketplace'
import MainnetEarnView from './MainnetEarnView'
import MainnetBorrowView from './MainnetBorrowView'

export interface MainnetPoolsHubProps {
  walletAddress: string
  walletConnected: boolean
  provider?: unknown
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  initialPoolsPrefill?: (PoolsPrefillIntent & { nonce: number }) | null
}

export default function MainnetPoolsHub({
  walletAddress,
  walletConnected,
  provider,
  authSource,
  initialPoolsPrefill,
}: MainnetPoolsHubProps) {
  const [reserve, setReserve] = useState<string>()
  const [subTab, setSubTab] = useState<'earn' | 'borrow'>(() => initialPoolsPrefill?.subTab ?? 'earn')

  const tabs = usePoolTabs(subTab)

  useEffect(() => {
    if (!initialPoolsPrefill) return
    setSubTab(initialPoolsPrefill.subTab)
    if (initialPoolsPrefill.subTab === 'earn') {
      setReserve(undefined)
    }
  }, [initialPoolsPrefill?.nonce, initialPoolsPrefill?.subTab])

  return (
    <div
      className="arc-animate-reveal w-full max-w-[1380px] mx-auto pt-1 pb-12 space-y-6"
      style={{ fontFamily: 'var(--v2-font-sans)' }}
    >
      {/* Segmented Sub-Tab Switcher: Earn | Borrow */}
      <div className="flex justify-start sm:justify-end">
        <div
          role="tablist"
          aria-label="Mainnet DeFi sections"
          className="meridian-glass-quiet inline-flex items-center gap-0.5 p-1 rounded-full"
          onKeyDown={tabs.onKeyDown}
        >
          <button
            type="button"
            role="tab"
            {...tabs.tab('earn')}
            onClick={() => { setReserve(undefined); setSubTab('earn') }}
            className="pool-tab inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold transition-[background-color,border-color,color,box-shadow] duration-150 cursor-pointer v2-focus-ring"
          >
            <Sparkles
              size={13}
              aria-hidden="true"
              style={{ color: subTab === 'earn' ? 'var(--v2-accent)' : 'var(--v2-ink-muted)' }}
            />
            <span>Earn</span>
          </button>

          <button
            type="button"
            role="tab"
            {...tabs.tab('borrow')}
            onClick={() => setSubTab('borrow')}
            className="pool-tab inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold transition-[background-color,border-color,color,box-shadow] duration-150 cursor-pointer v2-focus-ring"
          >
            <Landmark
              size={13}
              aria-hidden="true"
              style={{ color: subTab === 'borrow' ? 'var(--v2-accent)' : 'var(--v2-ink-muted)' }}
            />
            <span>Borrow</span>
          </button>
        </div>
      </div>

      <div {...tabs.panel('earn')}>
        {subTab === 'earn' && (
          <MainnetEarnView
            initialReserve={reserve}
            initialPrefill={initialPoolsPrefill?.subTab === 'earn' ? initialPoolsPrefill : null}
            walletAddress={walletAddress}
            walletConnected={walletConnected}
            provider={provider}
            authSource={authSource}
          />
        )}
      </div>
      <div {...tabs.panel('borrow')}>
        {subTab === 'borrow' && (
          <MainnetBorrowView
            onManageCollateral={id => { setReserve(id); setSubTab("earn") }}
            initialPrefill={initialPoolsPrefill?.subTab === 'borrow' ? initialPoolsPrefill : null}
            walletAddress={walletAddress}
            walletConnected={walletConnected}
            provider={provider}
            authSource={authSource}
          />
        )}
      </div>
    </div>
  )
}

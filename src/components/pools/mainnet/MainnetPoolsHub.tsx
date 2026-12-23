// src/components/pools/mainnet/MainnetPoolsHub.tsx
// Mainnet DeFi Hub rendered inside the Pools tab when NetworkMode === 'mainnet'.
// Groups Circle App Kit Earn (Morpho & Veda vaults) and Borrow (Morpho credit markets) under one tab.

import { useState } from 'react'
import { Landmark, Sparkles } from 'lucide-react'
import MainnetEarnView from './MainnetEarnView'
import MainnetBorrowView from './MainnetBorrowView'

export interface MainnetPoolsHubProps {
  walletAddress: string
  walletConnected: boolean
  provider?: unknown
  authSource?: 'passkey' | 'ucw' | 'evm' | null
}

export default function MainnetPoolsHub({
  walletAddress,
  walletConnected,
  provider,
  authSource,
}: MainnetPoolsHubProps) {
  const [subTab, setSubTab] = useState<'earn' | 'borrow'>('earn')

  return (
    <div
      className="arc-animate-reveal w-full max-w-[1400px] mx-auto pt-1 pb-12 space-y-6"
    >
      {/* Segmented Sub-Tab Switcher: Earn | Borrow */}
      <div className="flex justify-start sm:justify-end">
        <div
          role="tablist"
          aria-label="Mainnet DeFi sections"
          className="inline-flex items-center p-1 rounded-full"
          style={{
            background: 'rgba(16, 18, 30, 0.85)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            boxShadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.25)',
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'earn'}
            onClick={() => setSubTab('earn')}
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer"
            style={{
              color: subTab === 'earn' ? '#ffffff' : 'var(--fp-3)',
              background:
                subTab === 'earn'
                  ? 'linear-gradient(135deg, rgba(152, 150, 255, 0.24) 0%, rgba(99, 102, 241, 0.28) 100%)'
                  : 'transparent',
              border: subTab === 'earn' ? '1px solid rgba(152, 150, 255, 0.38)' : '1px solid transparent',
            }}
          >
            <Sparkles size={13} style={{ color: subTab === 'earn' ? 'var(--purple-1)' : 'var(--fp-4)' }} />
            <span>Earn</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'borrow'}
            onClick={() => setSubTab('borrow')}
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer"
            style={{
              color: subTab === 'borrow' ? '#ffffff' : 'var(--fp-3)',
              background:
                subTab === 'borrow'
                  ? 'linear-gradient(135deg, rgba(152, 150, 255, 0.24) 0%, rgba(99, 102, 241, 0.28) 100%)'
                  : 'transparent',
              border: subTab === 'borrow' ? '1px solid rgba(152, 150, 255, 0.38)' : '1px solid transparent',
            }}
          >
            <Landmark size={13} style={{ color: subTab === 'borrow' ? 'var(--purple-1)' : 'var(--fp-4)' }} />
            <span>Borrow</span>
          </button>
        </div>
      </div>

      {subTab === 'earn' ? (
        <MainnetEarnView
          walletAddress={walletAddress}
          walletConnected={walletConnected}
          provider={provider}
          authSource={authSource}
        />
      ) : (
        <MainnetBorrowView
          walletAddress={walletAddress}
          walletConnected={walletConnected}
          provider={provider}
          authSource={authSource}
        />
      )}
    </div>
  )
}

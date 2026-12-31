// src/components/marketplace/RegisterServiceModal.tsx
// Modal for developers to list and monetize custom x402 AI Services on Arcis

import { AlertCircle, Plus, Sparkles, X } from 'lucide-react'
import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import type { Hex } from 'viem'
import UsdcIcon from '../../assets/Token-Icon/USDC Token.svg'
import { ARC_TESTNET_TOKENS } from '../../config/arcChain'
import { providerSignerErrorMessage, resolveProviderSigner } from '../../services/x402/providerAuthorization'
import { signServiceRegistration } from '../../services/x402/serviceRegistration'
import type { UcwTypedDataChallenge } from '../../services/ucwChallengeSigner'
import { SERVICE_CATEGORIES } from '../../config/x402/categories'
import { usdcToBaseUnits } from '../../config/x402/pricing'
import {
  CIRCLE_BATCHING_METADATA,
  DEFAULT_X402_DOMAIN,
  GATEWAY_CONTRACTS,
  X402_NETWORKS,
} from '../../config/x402/schemes'
import { soundService } from '../../services/soundService'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import MarketplaceSelect from './MarketplaceSelect'
import type { ServiceCategory, x402Service } from '../../types/marketplace'

interface RegisterServiceModalProps {
  isOpen: boolean
  onClose: () => void
  walletAddress?: string
  provider?: any
  /** Which wallet is active, so signing uses that wallet instead of an injected provider. */
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  /** Circle Wallet typed-data challenge signer; a UCW EOA signs its listing through this. */
  ucwSignTypedData?: UcwTypedDataChallenge
  onRegisterService: (newService: x402Service, proof: { owner: string; nonce: Hex; deadline: number; signature: Hex }) => Promise<void>
}

const CATEGORIES: Exclude<ServiceCategory, 'All'>[] = SERVICE_CATEGORIES.map((c) => c.id)

export default function RegisterServiceModal({
  isOpen,
  onClose,
  walletAddress,
  provider,
  authSource,
  ucwSignTypedData,
  onRegisterService,
}: RegisterServiceModalProps) {
  const [name, setName] = useState('')
  const [tagline, setTagline] = useState('')
  const [category, setCategory] = useState<Exclude<ServiceCategory, 'All'>>('Arbitrage')
  const [priceUsdc, setPriceUsdc] = useState<number>(0.005)
  const [endpointUrl, setEndpointUrl] = useState('')
  const [description, setDescription] = useState('')
  const [tags, setTags] = useState('AI, Alpha, Arc')
  const [payoutAddress, setPayoutAddress] = useState(walletAddress || '')
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [signedManifest, setSignedManifest] = useState<x402Service | null>(null)

  React.useEffect(() => {
    if (walletAddress && !payoutAddress) {
      setPayoutAddress(walletAddress)
    }
  }, [walletAddress])

  useBodyScrollLock(isOpen)

  React.useEffect(() => {
    if (!isOpen) return
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose()
    }
    window.addEventListener('keydown', handleEsc)
    return () => window.removeEventListener('keydown', handleEsc)
  }, [isOpen, isSubmitting, onClose])

  if (!isOpen) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return
    setError(null)

    if (signedManifest) {
      void signAndPublish(signedManifest)
      return
    }

    if (!name.trim() || !endpointUrl.trim() || !description.trim()) {
      setError('Please fill in all required fields (Name, Endpoint, and Description).')
      soundService.play('error')
      return
    }

    const providerAddr = (payoutAddress.trim() || walletAddress || '').trim()
    if (!providerAddr || !/^0x[a-fA-F0-9]{40}$/.test(providerAddr)) {
      setError('Please provide a valid 0x EVM payout wallet address to receive your micro-USDC revenue.')
      soundService.play('error')
      return
    }

    const newId = `custom-${name.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${Date.now().toString().slice(-4)}`
    const numericPrice = Number(priceUsdc) || 0.005

    const newService: x402Service = {
      id: newId,
      version: '1.0.0',
      name: name.trim(),
      tagline: tagline.trim() || name.trim(),
      category,
      engine: 'proxy',
      description: description.trim(),
      listing: {
        kind: 'community',
        ownerAddress: providerAddr,
        createdAt: Date.now(),
      },
      provider: {
        name: `${providerAddr.substring(0, 6)}...${providerAddr.substring(providerAddr.length - 4)} (Community)`,
        address: providerAddr,
      },
      pricing: {
        model: 'per_call',
        priceUsdc: numericPrice,
        maxAmountUsdc: numericPrice,
        protocolFeeBps: 0,
      },
      accepts: [
        {
          scheme: 'exact',
          network: X402_NETWORKS.CAIP2_ARC_TESTNET,
          asset: 'USDC',
          payTo: providerAddr,
          amount: usdcToBaseUnits(numericPrice),
          maxTimeoutSeconds: CIRCLE_BATCHING_METADATA.MAX_TIMEOUT_SECONDS,
          extra: {
            name: CIRCLE_BATCHING_METADATA.NAME,
            version: CIRCLE_BATCHING_METADATA.VERSION,
            verifyingContract: GATEWAY_CONTRACTS.testnet.gatewayWallet,
          },
          domain: {
            ...DEFAULT_X402_DOMAIN,
            verifyingContract: ARC_TESTNET_TOKENS.USDC,
          },
        },
      ],
      serve: {
        method: 'POST',
        path: `/api/x402/${newId}`,
      },
      upstream: {
        url: endpointUrl.trim(),
        method: 'POST',
      },
      requestSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string' },
        },
      },
      ui: {
        form: [
          {
            name: 'query',
            label: 'Query / Parameter',
            type: 'string',
            defaultValue: 'Arcis Alpha Query',
            description: 'Primary data parameter passed to the service.',
            required: true,
          },
        ],
      },
      examples: {
        request: { query: 'Arcis Alpha Query' },
        response: {
          status: 'SUCCESS',
          result: 'Service executed successfully via Arcis x402 Nanopayments.',
        },
      },
      healthcheckUrl: `/api/x402/health/${newId}`,
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
    }

    await signAndPublish(newService)
  }

  const signAndPublish = async (manifest: x402Service) => {
    // One rule for the provider signer across listing and withdrawal: an injected EOA or a
    // Circle UCW EOA (which signs through its challenge). A passkey/MSCA account cannot sign
    // anything the server recovers, so it is refused here instead of falling through.
    const resolved = resolveProviderSigner({
      authSource,
      walletAddress,
      provider,
      ucwSignTypedData,
      memo: `Arcis x402 service listing: ${manifest.name}`.slice(0, 120),
    })
    if (!resolved.ok) {
      setError(
        resolved.reason === 'no_wallet' || resolved.reason === 'no_provider'
          ? 'Connect the provider wallet to sign and publish this service.'
          : providerSignerErrorMessage(resolved.reason)
      )
      soundService.play('error')
      return
    }

    setIsSubmitting(true)
    setError(null)
    try {
      // Same EIP-712 payload for both wallet types; only the signer differs. A UCW wallet is an
      // EOA, so its Circle challenge returns an ecrecover-verifiable 65-byte signature.
      const proof = await signServiceRegistration({ owner: walletAddress!, manifest, signTypedData: resolved.signer })
      await onRegisterService(manifest, proof)
      soundService.play('success')
      onClose()
    } catch (err: any) {
      setSignedManifest(manifest)
      setError(err?.message || 'Service registration could not be signed or stored. Retry to publish this exact manifest.')
      soundService.play('error')
    } finally {
      setIsSubmitting(false)
    }
  }

  return createPortal(
    <div
      data-arcis-surface="light"
      role="dialog"
      aria-modal="true"
      aria-label="List New AI Service"
      className="fixed inset-0 z-[10010] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
    >
      <div
        className="fixed inset-0 bg-[var(--v2-scrim)] backdrop-blur-sm transition-opacity animate-fade-in"
        onClick={onClose}
      />

      <div
        className="modal-unzoom-100 relative w-full max-w-lg rounded-2xl overflow-hidden border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22),0_8px_24px_-12px_rgba(11,83,191,0.14)] my-8 flex flex-col z-10"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="h-[2px] w-full"
          style={{
            background: 'linear-gradient(90deg, transparent 0%, #0B53BF 50%, #2775CA 100%)',
          }}
        />

        {/* Header */}
        <div className="relative flex items-center justify-between px-6 py-5 border-b border-[var(--v2-border)] bg-[var(--v2-canvas)]">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] flex items-center justify-center text-[var(--v2-accent)]">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3
                className="text-base font-semibold text-[var(--v2-ink)] tracking-[-0.02em]"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                List new AI service
              </h3>
              <p className="text-xs text-[var(--v2-ink-muted)]">
                Monetize your model and earn micro-USDC directly via x402 pay-per-call
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="v2-focus-ring w-8 h-8 rounded-lg bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] hover:bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors flex items-center justify-center cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="relative p-6 space-y-4 max-h-[82vh] overflow-y-auto" key={signedManifest?.id || 'new-service'}>
          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-xl border text-xs flex items-center gap-2.5"
              style={{
                backgroundColor: 'var(--v2-danger-soft)',
                borderColor: 'rgba(200, 30, 30, 0.24)',
                color: 'var(--v2-danger)',
              }}
            >
              <AlertCircle className="w-4 h-4 flex-shrink-0 text-[var(--v2-danger)]" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[var(--v2-ink-muted)]">Service name *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Arc Sentinel MEV Oracle"
              required
              className="v2-focus-ring w-full px-3.5 py-2.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] text-base sm:text-[13px] text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 transition-[border-color,box-shadow] duration-150"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--v2-ink-muted)]">Category</label>
              <MarketplaceSelect
                value={category}
                onChange={(val) => setCategory(val as any)}
                options={CATEGORIES.map((cat) => ({ value: cat, label: cat }))}
                menuTitle="Select category"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--v2-ink-muted)]">Price per call *</label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <img src={UsdcIcon} alt="USDC" className="w-4 h-4 rounded-full object-contain" />
                </div>
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  max="1.0"
                  value={priceUsdc}
                  onChange={(e) => setPriceUsdc(parseFloat(e.target.value))}
                  required
                  className="v2-focus-ring w-full pl-9 pr-16 py-2.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] text-base sm:text-[13px] text-[var(--v2-ink)] v2-tabular focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 transition-[border-color,box-shadow] duration-150"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                />
                <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                  <span className="text-[11px] font-semibold text-[var(--v2-ink-muted)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>USDC</span>
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[var(--v2-ink-muted)]">Endpoint URL *</label>
            <input
              type="url"
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder="https://api.yourdomain.com/v1/oracle"
              required
              className="v2-focus-ring w-full px-3.5 py-2.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] text-base sm:text-[13px] text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 transition-[border-color,box-shadow] duration-150"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[var(--v2-ink-muted)]">Description *</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief overview of what the service does and what data/signals it returns..."
              required
              className="v2-focus-ring w-full px-3.5 py-2 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] text-base sm:text-[13px] text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 transition-[border-color,box-shadow] duration-150 resize-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[var(--v2-ink-muted)]">Tags (comma-separated)</label>
            <input
              type="text"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="Arbitrage, MEV, Live"
              className="v2-focus-ring w-full px-3.5 py-2 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] text-base sm:text-[13px] text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 transition-[border-color,box-shadow] duration-150"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-[var(--v2-ink-muted)]">Payout wallet address *</label>
              <span
                className="text-[10px] font-semibold text-[var(--v2-accent-hover)] bg-[var(--v2-accent-soft)] px-2 py-0.5 rounded-full border border-[var(--v2-border)]"
                style={{ fontFamily: 'var(--v2-font-mono)' }}
              >
                Arc USDC
              </span>
            </div>
            <input
              type="text"
              value={payoutAddress}
              onChange={(e) => setPayoutAddress(e.target.value)}
              placeholder="0x..."
              required
              className="v2-focus-ring w-full px-3.5 py-2.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] text-base sm:text-[13px] text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 transition-[border-color,box-shadow] duration-150"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            />
            <p className="text-[11px] text-[var(--v2-ink-muted)]">
              x402 micro-USDC revenues earned from service calls will settle directly to this address on Arc.
            </p>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className={`v2-focus-ring w-full py-3 px-6 rounded-full font-semibold text-xs sm:text-[13px] transition-[transform,background-color,box-shadow,opacity] duration-150 flex items-center justify-center gap-2 select-none ${
                !isSubmitting
                  ? 'meridian-cta-btn bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_12px_28px_-10px_rgba(11,83,191,0.48)] active:scale-[0.98] cursor-pointer'
                  : 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)] border border-[var(--v2-border)] cursor-not-allowed'
              }`}
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              <Plus className="w-4 h-4" />
              <span>{isSubmitting ? 'Signing & publishing…' : signedManifest ? 'Retry publish signed service' : 'Sign & publish service'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  )
}

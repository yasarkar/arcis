import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Fingerprint,
  Loader,
  Mail,
  RefreshCw,
  X,
} from 'lucide-react'
import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ArcisLogo from './common/ArcisLogo'
import appleLogo from '../assets/Social-Login-Icon/apple-logo.svg.svg'
import facebookLogo from '../assets/Social-Login-Icon/facebook-logo.svg.svg'
import googleLogo from '../assets/Social-Login-Icon/google-logo.svg.svg'
import { getActiveArcChain } from '../config/networks/networkRegistry'
import { getSocialProviderInfo } from '../config/socialAuthConfig'
import { useNetworkMode } from '../context/NetworkModeContext'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import { useClearOnWalletDisconnect } from '../hooks/useClearOnWalletDisconnect'
import {
  getLastAuthMethod,
  setLastAuthMethod,
  type AuthLoginMethod,
} from '../utils/lastAuthMethod'
import {
  getSavedAuthEmails,
  saveAuthEmail,
} from '../utils/savedAuthEmails'

const EASE_MERIDIAN = 'cubic-bezier(0.16, 1, 0.3, 1)'
const ICON_BTN_CLASS =
  'w-8 h-8 rounded-lg flex items-center justify-center border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:border-[var(--v2-border-strong)] hover:bg-[var(--v2-surface-subtle)] shadow-[0_6px_16px_-8px_rgba(11,26,51,0.22)] transition-[color,background-color,border-color,box-shadow] duration-150 cursor-pointer shrink-0 v2-focus-ring'
const PRIMARY_BTN_ACTIVE_CLASS =
  'meridian-cta-btn bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_12px_26px_-10px_rgba(11,83,191,0.52)] active:scale-[0.985] cursor-pointer'
const PRIMARY_BTN_DISABLED_CLASS =
  'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-subtle)] border border-[var(--v2-border)] cursor-not-allowed'

function LastUsedBadge({ pill = false }: { pill?: boolean }) {
  return (
    <span
      className={`absolute -top-2.5 ${pill ? 'right-6' : 'right-3.5'} pointer-events-none z-10 px-2.5 py-0.5 rounded-full text-[9px] font-semibold tracking-[0.06em] uppercase text-white bg-[var(--v2-accent)] border border-[var(--v2-surface-solid)] shadow-[0_4px_12px_-4px_rgba(11,83,191,0.45)] select-none flex items-center animate-fade-in`}
      style={{ fontFamily: 'var(--v2-font-mono)' }}
    >
      LAST USED
    </span>
  )
}

interface CircleAuthModalProps {
  isOpen: boolean
  onClose: () => void
  onRequestOtp: (email: string) => Promise<{ success: boolean; error?: string }>
  onVerifyOtp?: (code?: string) => Promise<{ success: boolean; address?: string; error?: string }>
  onReopenOtpVerification?: () => boolean
  onCleanupIframe?: () => void
  onLoginSocial: (provider: 'google' | 'apple' | 'facebook') => Promise<{ success: boolean; address?: string; error?: string }>
  onRegisterPasskey?: (username: string) => Promise<{ success: boolean; address?: string; error?: string }>
  onLoginPasskey?: () => Promise<{ success: boolean; address?: string; error?: string }>
  isPasskeyConnected?: boolean
  mscaAddress?: string
  isUcwConnected?: boolean
  ucwAddress?: string
  authPhase?: 'idle' | 'requesting' | 'awaiting_code' | 'creating_wallet' | 'success' | 'error'
  error?: string | null
  hasStoredCredential?: boolean
  isLoading: boolean
  otpStep?: 'input' | 'verify'
  setOtpStep?: (step: 'input' | 'verify') => void
  pendingEmail?: string
}

export default function CircleAuthModal({
  isOpen,
  onClose,
  onRequestOtp,
  onVerifyOtp: _onVerifyOtp,
  onReopenOtpVerification: _onReopenOtpVerification,
  onCleanupIframe,
  onLoginSocial,
  onRegisterPasskey,
  onLoginPasskey,
  isPasskeyConnected: _isPasskeyConnected,
  mscaAddress: _mscaAddress,
  isUcwConnected,
  ucwAddress,
  authPhase,
  error: externalError,
  hasStoredCredential,
  isLoading,
  otpStep: _otpStep,
  setOtpStep,
  pendingEmail: _pendingEmail,
}: CircleAuthModalProps) {
  const [email, setEmail] = useState('')
  const [authView, setAuthView] = useState<'login' | 'signup'>('login')
  const [hasToggledAuthView, setHasToggledAuthView] = useState(false)
  const [passkeyName, setPasskeyName] = useState('')
  const [showPasskeyRegister, setShowPasskeyRegister] = useState(false)
  const [statusMessage, setStatusMessage] = useState<{ text: string; isError?: boolean; isSuccess?: boolean } | null>(null)
  const [autoLoginPhase, setAutoLoginPhase] = useState<'idle' | 'authenticating' | 'success' | 'failed'>('idle')
  const [autoLoginAddress, setAutoLoginAddress] = useState<string>('')
  const [savedEmails, setSavedEmails] = useState<string[]>([])
  const [showSavedDropdown, setShowSavedDropdown] = useState(false)
  const [lastUsedMethod, setLastUsedMethod] = useState<AuthLoginMethod | null>(() => getLastAuthMethod())

  const emailInputRef = useRef<HTMLInputElement>(null)
  const savedDropdownRef = useRef<HTMLDivElement>(null)

  const handleClose = () => {
    if (onCleanupIframe) onCleanupIframe()
    onClose()
  }

  // Close saved accounts dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (savedDropdownRef.current && !savedDropdownRef.current.contains(event.target as Node)) {
        setShowSavedDropdown(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Auto-close modal when UCW wallet successfully connects & persist last used method
  useEffect(() => {
    if (isOpen && isUcwConnected && ucwAddress) {
      const savedMethod = (localStorage.getItem('arc_ucw_auth_method') as AuthLoginMethod) || 'email'
      if (savedMethod) {
        setLastAuthMethod(savedMethod)
        setLastUsedMethod(savedMethod)
      }
      const timer = setTimeout(() => {
        handleClose()
      }, 1400)
      return () => clearTimeout(timer)
    }
  }, [isOpen, isUcwConnected, ucwAddress])

  // Synchronize external error and authPhase changes
  useEffect(() => {
    if (externalError) {
      setStatusMessage({ text: externalError, isError: true })
    }
  }, [externalError])

  useEffect(() => {
    if (authPhase === 'creating_wallet') {
      setStatusMessage({ text: 'Verification successful! Preparing Circle wallet, please wait...', isSuccess: false })
    } else if (authPhase === 'success') {
      setStatusMessage({ text: 'Wallet successfully connected!', isSuccess: true })
    }
  }, [authPhase])

  // Systematic input clearing on wallet disconnect
  useClearOnWalletDisconnect(() => {
    setEmail('')
    setPasskeyName('')
    setStatusMessage(null)
    setShowSavedDropdown(false)
  })

  // Reset modal state on open/reopen & load saved emails and last used auth method
  useEffect(() => {
    if (isOpen) {
      setStatusMessage(null)
      const stored = getSavedAuthEmails()
      setSavedEmails(stored)
      setLastUsedMethod(getLastAuthMethod())
      setEmail('')
      setAuthView('login')
      setHasToggledAuthView(false)
      setPasskeyName('')
      setShowPasskeyRegister(false)
      if (setOtpStep) setOtpStep('input')
      setAutoLoginPhase('idle')
      setAutoLoginAddress('')
      setShowSavedDropdown(false)
    }
  }, [isOpen, setOtpStep])

  // Auto-login: When modal opens with a stored credential, trigger passkey login automatically
  const { isMainnet } = useNetworkMode()

  useEffect(() => {
    if (!isOpen || isMainnet || !hasStoredCredential || !onLoginPasskey) return
    if (autoLoginPhase !== 'idle') return

    let cancelled = false
    setAutoLoginPhase('authenticating')

    onLoginPasskey().then((res) => {
      if (cancelled) return
      if (res.success && res.address) {
        setLastAuthMethod('passkey')
        setLastUsedMethod('passkey')
        setAutoLoginAddress(res.address)
        setAutoLoginPhase('success')
        setTimeout(() => {
          if (!cancelled) onClose()
        }, 1200)
      } else {
        setAutoLoginPhase('failed')
      }
    }).catch(() => {
      if (!cancelled) setAutoLoginPhase('failed')
    })

    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, hasStoredCredential])

  // Auto-clear statusMessage after 6 seconds
  useEffect(() => {
    if (statusMessage) {
      const timer = setTimeout(() => {
        setStatusMessage(null)
      }, 6000)
      return () => clearTimeout(timer)
    }
  }, [statusMessage])

  // Standard body scroll lock
  useBodyScrollLock(isOpen)

  // Accessibility: Close on Escape key (unless authenticating)
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isLoading && autoLoginPhase !== 'authenticating') {
        if (showSavedDropdown) {
          setShowSavedDropdown(false)
        } else {
          handleClose()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, isLoading, autoLoginPhase, showSavedDropdown])

  if (!isOpen) return null

  // Email Validation Helper
  const isValidEmail = (emailStr: string) => {
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/
    return emailRegex.test(emailStr.trim())
  }

  // ─────────────────────────────────────────────────────────────
  // PASSKEY HANDLERS (WebAuthn / FaceID / TouchID)
  // ─────────────────────────────────────────────────────────────
  const handlePasskeyLogin = async () => {
    if (isMainnet) {
      setStatusMessage({
        text: 'Passkey Smart Accounts are currently Testnet-only. Use Email/Social login or an EVM wallet on Mainnet.',
        isError: true,
      })
      return
    }
    if (!onLoginPasskey) return
    setStatusMessage({ text: 'Initiating biometric verification (FaceID / TouchID)...' })
    const res = await onLoginPasskey()
    if (res.success && res.address) {
      setLastAuthMethod('passkey')
      setLastUsedMethod('passkey')
      setStatusMessage({
        text: `Passkey Smart Account connected: ${res.address.slice(0, 6)}...${res.address.slice(-4)}`,
        isSuccess: true,
      })
      setTimeout(() => {
        onClose()
      }, 1200)
    } else {
      setStatusMessage({ text: res.error || 'Passkey login could not be completed.', isError: true })
    }
  }

  const handlePasskeyRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isMainnet) {
      setStatusMessage({
        text: 'Passkey Smart Accounts are currently Testnet-only. Use Email/Social login or an EVM wallet on Mainnet.',
        isError: true,
      })
      return
    }
    if (!onRegisterPasskey) return
    const uname = passkeyName.trim() || `arcis_user_${Math.floor(Math.random() * 10000)}`
    setStatusMessage({ text: 'Creating biometric Passkey & Circle Smart Account...' })
    const res = await onRegisterPasskey(uname)
    if (res.success && res.address) {
      setLastAuthMethod('passkey')
      setLastUsedMethod('passkey')
      setStatusMessage({
        text: `Circle Smart Account created: ${res.address.slice(0, 6)}...${res.address.slice(-4)}`,
        isSuccess: true,
      })
      setTimeout(() => {
        onClose()
      }, 1200)
    } else {
      setStatusMessage({ text: res.error || 'Passkey registration could not be completed.', isError: true })
    }
  }

  // ─────────────────────────────────────────────────────────────
  // EMAIL OTP HANDLERS
  // ─────────────────────────────────────────────────────────────
  const handleEmailRequest = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!email.trim()) {
      setStatusMessage({ text: 'Please enter a valid email address.', isError: true })
      return
    }

    if (!isValidEmail(email)) {
      setStatusMessage({ text: 'Invalid email format. Please verify your email address.', isError: true })
      return
    }
    setStatusMessage({ text: 'Sending verification code to your email...' })
    const res = await onRequestOtp(email)
    if (res.success) {
      const updated = saveAuthEmail(email)
      setSavedEmails(updated)
      setShowSavedDropdown(false)
      setStatusMessage({
        text: 'Verification code sent! Please check your email and enter the code in Circle’s secure prompt window.',
        isSuccess: true,
      })
      // Keep modal open with prompt to enter code in Circle's window; auto-close will trigger upon wallet connection
      if (setOtpStep) setOtpStep('verify')
    } else {
      setStatusMessage({ text: res.error || 'Failed to send OTP code.', isError: true })
    }
  }

  const handleSelectSavedEmail = (selectedEmail: string) => {
    setEmail(selectedEmail)
    setShowSavedDropdown(false)
  }

  const displayEmails = email.trim() && !savedEmails.includes(email.trim().toLowerCase())
    ? savedEmails.filter((item) => item.toLowerCase().includes(email.trim().toLowerCase()))
    : savedEmails

  const isDropdownOpen = showSavedDropdown && savedEmails.length > 0 && displayEmails.length > 0

  // ─────────────────────────────────────────────────────────────
  // SOCIAL HANDLERS
  // ─────────────────────────────────────────────────────────────
  const handleSocialClick = async (provider: 'google' | 'apple' | 'facebook') => {
    const info = getSocialProviderInfo(provider)
    if (!info.isConfigured) {
      setStatusMessage({ text: info.helpMessage, isError: true })
      return
    }

    setStatusMessage({ text: `Initiating ${info.name} login...` })
    const res = await onLoginSocial(provider)
    if (res.success) {
      if (res.address) {
        setLastAuthMethod(provider)
        setLastUsedMethod(provider)
      }
      setStatusMessage({
        text: res.address
          ? `Connected via social login: ${res.address.slice(0, 6)}...${res.address.slice(-4)}`
          : `Completing social login...`,
        isSuccess: true,
      })
      setTimeout(() => {
        onClose()
      }, 1500)
    } else {
      setStatusMessage({ text: res.error || 'Social login could not be initiated.', isError: true })
    }
  }

  if (typeof document === 'undefined') return null

  const activeArcChain = getActiveArcChain(isMainnet ? 'mainnet' : 'testnet')
  const showMainView =
    autoLoginPhase !== 'authenticating' && autoLoginPhase !== 'success' && !(isUcwConnected && ucwAddress)

  const optionRowClass = (isLastUsed: boolean) =>
    `w-full rounded-xl py-2.5 px-4 flex items-center bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border ${
      isLastUsed
        ? 'border-[var(--v2-accent)]/60 shadow-[0_0_0_3px_rgba(11,83,191,0.12),0_4px_12px_-6px_rgba(11,26,51,0.12)]'
        : 'border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] shadow-[0_2px_8px_-4px_rgba(11,26,51,0.08)]'
    } text-[var(--v2-ink)] text-sm font-medium transition-[background-color,border-color,color,box-shadow] duration-150 cursor-pointer group v2-focus-ring disabled:opacity-60 disabled:cursor-not-allowed`

  return createPortal(
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[10010] flex items-center justify-center p-3 sm:p-5 backdrop-blur-md animate-fade-in overscroll-contain touch-none select-text"
      style={{ backgroundColor: 'var(--v2-scrim)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isLoading && autoLoginPhase !== 'authenticating') {
          handleClose()
        }
      }}
    >
      {/* Single-Column Atmospheric Modal Shell */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="circle-auth-modal-title"
        data-mode={isMainnet ? 'mainnet' : 'testnet'}
        className="relative w-full max-w-[432px] max-h-full overflow-y-auto overflow-x-hidden touch-pan-y modal-unzoom-100 meridian-auth-backdrop rounded-[28px] border border-[var(--v2-border-strong)] shadow-[0_32px_80px_-20px_rgba(11,26,51,0.3),0_12px_32px_-14px_rgba(11,83,191,0.2)] text-[var(--v2-ink)] animate-scale-in"
        style={{ fontFamily: 'var(--v2-font-sans)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative p-5 sm:p-6">
          {/* Brand Wordmark, Active Network & Close Button */}
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap- min-w-0">
              <ArcisLogo variant="light" className="h-[28px] w-auto shrink-0 ml-3" />
            </div>

            <button
              type="button"
              onClick={handleClose}
              aria-label="Close"
              className={ICON_BTN_CLASS}
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {/* Frosted Glass Auth Card */}
          <div className="meridian-glass rounded-[22px] p-5 sm:p-6 overflow-x-clip shadow-[0_24px_48px_-24px_rgba(11,26,51,0.22)]">
            {/* Heading */}
            {showMainView ? (
              <div
                key={`heading-${authView}`}
                className={`space-y-1 mb-4 ${
                  hasToggledAuthView
                    ? authView === 'signup'
                      ? 'meridian-auth-slide-ltr'
                      : 'meridian-auth-slide-rtl'
                    : ''
                }`}
              >
                <h2
                  id="circle-auth-modal-title"
                  className="text-2xl font-semibold text-[var(--v2-ink)] tracking-[-0.025em] leading-tight"
                >
                  {authView === 'login' ? 'Log in' : 'Sign up'}
                </h2>
                <p className="text-xs text-[var(--v2-ink-muted)] leading-relaxed">
                  {authView === 'login' ? (
                    <>
                      Don&apos;t have an account?{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setHasToggledAuthView(true)
                          setAuthView('signup')
                        }}
                        className="text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] hover:underline font-semibold cursor-pointer rounded-sm v2-focus-ring"
                      >
                        Register
                      </button>
                    </>
                  ) : (
                    <>
                      Already have an account?{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setHasToggledAuthView(true)
                          setAuthView('login')
                        }}
                        className="text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] hover:underline font-semibold cursor-pointer rounded-sm v2-focus-ring"
                      >
                        Log in
                      </button>
                    </>
                  )}
                </p>
              </div>
            ) : (
              <h2 id="circle-auth-modal-title" className="sr-only">
                Circle Account Verification
              </h2>
            )}

              {/* Status / Alert Message */}
              {statusMessage && showMainView && (
                <div
                  role={statusMessage.isError ? 'alert' : 'status'}
                  className={`mb-4 p-3 rounded-xl text-xs flex items-center gap-2.5 border transition-[background-color,border-color,color] duration-150 ${
                    statusMessage.isError
                      ? 'bg-[var(--v2-danger-soft)] border-[var(--v2-danger)]/25 text-[var(--v2-danger)]'
                      : statusMessage.isSuccess
                        ? 'bg-[var(--v2-mainnet-soft)] border-[var(--v2-mainnet)]/25 text-[var(--v2-mainnet-text)]'
                        : 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/25 text-[var(--v2-accent)]'
                  }`}
                >
                  {statusMessage.isError ? (
                    <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  ) : statusMessage.isSuccess ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <Loader className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />
                  )}
                  <span className="leading-snug">{statusMessage.text}</span>
                </div>
              )}

              {/* ═══════════════════════════════════════════════════════════════ */}
              {/* AUTO-LOGIN OVERLAY: Authenticating / Success phases           */}
              {/* ═══════════════════════════════════════════════════════════════ */}
              {autoLoginPhase === 'authenticating' && (
                <div className="py-8 px-2 flex flex-col items-center justify-center gap-5 min-h-[280px] animate-fade-in">
                  <div className="relative">
                    <div className="absolute inset-0 w-20 h-20 rounded-full bg-[var(--v2-accent-soft)] animate-ping" />
                    <div
                      className="relative w-20 h-20 rounded-full flex items-center justify-center shadow-[0_14px_30px_-10px_rgba(11,83,191,0.45)]"
                      style={{
                        background: 'linear-gradient(145deg, #084196 0%, #0B53BF 55%, #2775CA 100%)',
                      }}
                    >
                      <Fingerprint className="w-10 h-10 text-white" aria-hidden="true" />
                    </div>
                  </div>
                  <div className="text-center space-y-1.5">
                    <h3 className="text-lg font-semibold text-[var(--v2-ink)] tracking-[-0.015em]">
                      Biometric Verification
                    </h3>
                    <p className="text-xs text-[var(--v2-ink-muted)] leading-relaxed">
                      Verify your identity using FaceID, TouchID, or your security key.<br />
                      Confirm the biometric prompt in your browser window.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    <div className="w-2 h-2 rounded-full bg-[var(--v2-accent)] animate-bounce" style={{ animationDelay: '0ms' }} />
                    <div className="w-2 h-2 rounded-full bg-[var(--v2-accent-mid)] animate-bounce" style={{ animationDelay: '150ms' }} />
                    <div className="w-2 h-2 rounded-full bg-[var(--v2-accent)] animate-bounce" style={{ animationDelay: '300ms' }} />
                  </div>
                  <button
                    type="button"
                    onClick={() => setAutoLoginPhase('failed')}
                    className="text-xs text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] font-medium transition-colors mt-1 cursor-pointer rounded-md px-2 py-1 v2-focus-ring"
                  >
                    Sign in with other methods →
                  </button>
                </div>
              )}

              {autoLoginPhase === 'success' && (
                <div className="py-8 px-2 flex flex-col items-center justify-center gap-5 min-h-[280px] animate-fade-in">
                  <div className="relative">
                    <div
                      className="absolute inset-0 w-20 h-20 rounded-full bg-[var(--v2-mainnet-soft)] animate-ping"
                      style={{ animationDuration: '1.5s' }}
                    />
                    <div className="relative w-20 h-20 rounded-full bg-[var(--v2-mainnet)] flex items-center justify-center shadow-[0_14px_30px_-10px_rgba(8,115,81,0.42)]">
                      <CheckCircle2 className="w-10 h-10 text-white" aria-hidden="true" />
                    </div>
                  </div>
                  <div className="text-center space-y-1.5">
                    <h3 className="text-lg font-semibold text-[var(--v2-ink)] tracking-[-0.015em]">
                      Connection Successful
                    </h3>
                    <p
                      className="text-xs text-[var(--v2-mainnet-text)] font-medium v2-tabular"
                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                    >
                      MSCA: {autoLoginAddress.slice(0, 8)}...{autoLoginAddress.slice(-6)}
                    </p>
                    <p className="text-xs text-[var(--v2-ink-muted)]">Passkey Smart Account connected.</p>
                  </div>
                </div>
              )}

              {/* MAIN VIEW MODE: Email, Socials & Passkey */}
              {showMainView && (
                <div className="space-y-4">
                  {/* 1. EMAIL FORM */}
                  <form onSubmit={handleEmailRequest} className="space-y-3">
                    <div>
                      <label
                        htmlFor="circle-auth-email"
                        className="block text-xs font-semibold text-[var(--v2-ink)] mb-1.5"
                      >
                        Email address
                      </label>

                      <div className="relative" ref={savedDropdownRef}>
                        <input
                          id="circle-auth-email"
                          ref={emailInputRef}
                          type="email"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value)
                            if (savedEmails.length > 0) setShowSavedDropdown(true)
                          }}
                          onClick={() => {
                            if (savedEmails.length > 0) setShowSavedDropdown(true)
                          }}
                          onFocus={() => {
                            if (savedEmails.length > 0) setShowSavedDropdown(true)
                          }}
                          placeholder="example@gmail.com"
                          disabled={isLoading}
                          className={`w-full px-4 py-2.5 pl-10 pr-14 text-sm text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border shadow-[0_1px_2px_rgba(11,26,51,0.03)] transition-[border-color,background-color,box-shadow] duration-150 v2-focus-ring ${
                            isDropdownOpen
                              ? 'rounded-t-xl rounded-b-none border-[var(--v2-accent)]/50'
                              : lastUsedMethod === 'email'
                                ? 'rounded-xl border-[var(--v2-accent)]/60 shadow-[0_0_0_3px_rgba(11,83,191,0.12)]'
                                : 'rounded-xl border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] focus:border-[var(--v2-accent)]'
                          }`}
                        />
                        <Mail
                          className="w-4 h-4 text-[var(--v2-ink-subtle)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />

                        {/* Right icons: Clear & Chevron */}
                        <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                          {email && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setEmail('')
                                setShowSavedDropdown(true)
                                emailInputRef.current?.focus()
                              }}
                              className="p-1 rounded-full text-[var(--v2-ink-subtle)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer v2-focus-ring"
                              title="Clear"
                              aria-label="Clear email"
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                          {savedEmails.length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setShowSavedDropdown((prev) => !prev)
                              }}
                              className="p-1 rounded-md text-[var(--v2-ink-subtle)] hover:text-[var(--v2-accent)] transition-colors cursor-pointer v2-focus-ring"
                              title="Saved emails"
                              aria-label="Toggle saved emails"
                              aria-expanded={isDropdownOpen}
                            >
                              <ChevronDown
                                className={`w-4 h-4 transition-transform duration-200 ${
                                  isDropdownOpen ? 'rotate-180 text-[var(--v2-accent)]' : ''
                                }`}
                                style={{ transitionTimingFunction: EASE_MERIDIAN }}
                                aria-hidden="true"
                              />
                            </button>
                          )}
                        </div>

                        {/* Attached Droplist */}
                        {isDropdownOpen && (
                          <div
                            className="absolute left-0 right-0 top-full rounded-b-xl overflow-hidden z-50 bg-[var(--v2-surface-solid)] border border-[var(--v2-accent)]/50 border-t-0 shadow-[0_18px_36px_-12px_rgba(11,26,51,0.18)] animate-fade-in"
                            style={{ marginTop: '-1px' }}
                          >
                            <div className="max-h-52 overflow-y-auto custom-scrollbar divide-y divide-[var(--v2-border)]">
                              {displayEmails.map((savedEmail) => {
                                const isSelected = email.trim().toLowerCase() === savedEmail
                                return (
                                  <div
                                    key={savedEmail}
                                    onMouseDown={(e) => {
                                      e.preventDefault()
                                      handleSelectSavedEmail(savedEmail)
                                    }}
                                    className={`w-full flex items-center justify-between px-4 py-2.5 text-xs transition-colors cursor-pointer ${
                                      isSelected
                                        ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] font-medium'
                                        : 'text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)]'
                                    }`}
                                  >
                                    <span
                                      className="text-xs truncate"
                                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                                      title={savedEmail}
                                    >
                                      {savedEmail}
                                    </span>
                                  </div>
                                )
                              })}
                            </div>
                          </div>
                        )}

                        {lastUsedMethod === 'email' && <LastUsedBadge />}
                      </div>

                      <p
                        key={`helper-${authView}`}
                        className={`text-[11px] text-[var(--v2-ink-muted)] mt-1.5 ${
                          hasToggledAuthView
                            ? authView === 'signup'
                              ? 'meridian-auth-slide-ltr'
                              : 'meridian-auth-slide-rtl'
                            : ''
                        }`}
                      >
                        {authView === 'login'
                          ? "We'll send an email with a verification code."
                          : "We'll send an email with a verification code to create your account."}
                      </p>
                    </div>

                    <button
                      type="submit"
                      disabled={isLoading}
                      className={`w-full py-2.5 px-6 rounded-full font-semibold text-xs sm:text-[13px] tracking-[0.04em] transition-[background-color,border-color,color,box-shadow,transform] duration-150 flex items-center justify-center gap-2 select-none uppercase v2-focus-ring ${
                        !isLoading ? PRIMARY_BTN_ACTIVE_CLASS : PRIMARY_BTN_DISABLED_CLASS
                      }`}
                      style={{ transitionTimingFunction: EASE_MERIDIAN }}
                    >
                      {isLoading ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                          <span>SENDING CODE...</span>
                        </>
                      ) : (
                        <>
                          <span>CONTINUE</span>
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </>
                      )}
                    </button>
                  </form>

                  {/* Hairline Divider: or */}
                  <div className="flex items-center gap-3 py-0.5">
                    <div className="flex-1 border-t border-[var(--v2-border)]" />
                    <span className="text-[11px] text-[var(--v2-ink-subtle)] lowercase font-medium shrink-0">
                      or
                    </span>
                    <div className="flex-1 border-t border-[var(--v2-border)]" />
                  </div>

                  {/* 2. CONTINUE WITH STACK */}
                  <div className="space-y-2">
                    {/* Google */}
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => handleSocialClick('google')}
                        disabled={isLoading}
                        className={optionRowClass(lastUsedMethod === 'google')}
                      >
                        <div className="w-5 h-5 flex items-center justify-center mr-3 shrink-0">
                          <img src={googleLogo} alt="Google" className="w-5 h-5 object-contain" />
                        </div>
                        <span className="flex-1 text-center pr-5">Continue with Google</span>
                      </button>
                      {lastUsedMethod === 'google' && <LastUsedBadge />}
                    </div>

                    {/* Apple (Disabled & Blurred) */}
                    <button
                      type="button"
                      disabled
                      aria-disabled="true"
                      title="Apple Sign-In is temporarily unavailable"
                      className="w-full rounded-xl py-2.5 px-4 flex items-center bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] text-[var(--v2-ink-subtle)] text-sm font-medium cursor-not-allowed opacity-55 select-none"
                      style={{ filter: 'blur(0.8px)' }}
                    >
                      <div className="w-5 h-5 flex items-center justify-center mr-3 shrink-0">
                        <img src={appleLogo} alt="Apple" className="w-5 h-5 object-contain opacity-65" />
                      </div>
                      <span className="flex-1 text-center pr-5">Continue with Apple</span>
                    </button>

                    {/* Facebook (Disabled & Blurred) */}
                    <button
                      type="button"
                      disabled
                      aria-disabled="true"
                      title="Facebook Sign-In is temporarily unavailable"
                      className="w-full rounded-xl py-2.5 px-4 flex items-center bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] text-[var(--v2-ink-subtle)] text-sm font-medium cursor-not-allowed opacity-55 select-none"
                      style={{ filter: 'blur(0.8px)' }}
                    >
                      <div className="w-5 h-5 flex items-center justify-center mr-3 shrink-0">
                        <img src={facebookLogo} alt="Facebook" className="w-5 h-5 object-contain opacity-65" />
                      </div>
                      <span className="flex-1 text-center pr-5">Continue with Facebook</span>
                    </button>

                    {/* Passkey (FaceID / TouchID) — Testnet only */}
                    {!isMainnet && (!showPasskeyRegister ? (
                      <div className="pt-1 space-y-1.5">
                        <div className="relative">
                          <button
                            type="button"
                            onClick={handlePasskeyLogin}
                            disabled={isLoading}
                            className={optionRowClass(lastUsedMethod === 'passkey')}
                          >
                            <div className="w-5 h-5 flex items-center justify-center text-[var(--v2-accent)] mr-3 shrink-0">
                              <Fingerprint className="w-5 h-5" aria-hidden="true" />
                            </div>
                            <span className="flex-1 text-center pr-5">Continue with Passkey</span>
                          </button>
                          {lastUsedMethod === 'passkey' && <LastUsedBadge />}
                        </div>
                        <div className="flex justify-center">
                          <button
                            type="button"
                            onClick={() => setShowPasskeyRegister(true)}
                            className="text-[11px] text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] hover:underline transition-colors cursor-pointer font-medium rounded-sm px-1 v2-focus-ring"
                          >
                            Create new Passkey
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-1 p-3.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] space-y-2.5 animate-fade-in">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[var(--v2-ink)]">
                            New Passkey Smart Account
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowPasskeyRegister(false)}
                            className="text-xs text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer rounded-sm v2-focus-ring"
                          >
                            Cancel
                          </button>
                        </div>

                        <form onSubmit={handlePasskeyRegister} className="flex gap-2">
                          <input
                            type="text"
                            value={passkeyName}
                            onChange={(e) => setPasskeyName(e.target.value)}
                            placeholder="Wallet name (e.g. My Passkey)"
                            className="flex-1 min-w-0 rounded-xl px-3.5 py-2 text-xs bg-[var(--v2-canvas)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] focus:border-[var(--v2-accent)] text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] transition-[border-color,box-shadow] duration-150 v2-focus-ring"
                          />
                          <button
                            type="submit"
                            disabled={isLoading}
                            className={`px-4 py-2 rounded-full font-semibold text-xs tracking-[0.02em] transition-[background-color,border-color,color,box-shadow,transform] duration-150 flex items-center justify-center gap-1.5 select-none shrink-0 v2-focus-ring ${
                              !isLoading ? PRIMARY_BTN_ACTIVE_CLASS : PRIMARY_BTN_DISABLED_CLASS
                            }`}
                            style={{ transitionTimingFunction: EASE_MERIDIAN }}
                          >
                            {isLoading ? (
                              <>
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                <span>Creating...</span>
                              </>
                            ) : (
                              <span>Create</span>
                            )}
                          </button>
                        </form>
                      </div>
                    ))}
                  </div>

                  {/* Terms and Privacy Policy Footer */}
                  <div className="pt-1 text-center">
                    <p className="text-[11px] text-[var(--v2-ink-muted)] leading-relaxed">
                      By continuing, you agree to our{' '}
                      <a
                        href="#"
                        className="text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] hover:underline font-medium rounded-sm v2-focus-ring"
                      >
                        Terms of Use
                      </a>{' '}
                      &amp;{' '}
                      <a
                        href="#"
                        className="text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] hover:underline font-medium rounded-sm v2-focus-ring"
                      >
                        Privacy Policy
                      </a>
                      .
                    </p>
                  </div>
                </div>
              )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}

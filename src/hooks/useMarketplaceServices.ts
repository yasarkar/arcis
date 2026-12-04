// src/hooks/useMarketplaceServices.ts
// Hook for managing x402 marketplace services, filtering, execution, and session budget
import { useState, useEffect, useMemo, useCallback } from 'react'
import { useClearOnWalletDisconnect } from './useClearOnWalletDisconnect'
import {
  ARC_SERVICES_REGISTRY,
} from '../config/servicesRegistry'
import { ecosystemStatsService } from '../services/ecosystemStatsService'
import {
  executeX402Call,
  getSessionBudget,
  resetSessionBudget,
  deductSessionBudget,
  type SessionBudgetState,
} from '../services/x402Client'
import { deductSessionSpend, getSessionKeyConfig } from '../services/sessionKeyService'
import { getEphemeralSessionAccount } from '../services/sessionEnclaveService'
import { resolveX402Payer, type UcwTypedDataChallenge } from '../services/x402/ucwPaymentSigner'
import type { X402PayerKind, X402TypedDataSigner } from '../services/x402/paymentOrchestrator'
import type {
  x402Service,
  ServiceCategory,
  x402ExecutionResult,
  MarketplaceStats,
} from '../types/marketplace'

const CUSTOM_SERVICES_KEY = 'arcis_custom_registered_services_v2'

function sanitizeStoredService(raw: any): x402Service | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return null
  const { sla: _legacySla, provider, ...rest } = raw
  if (!provider || typeof provider !== 'object') return null
  return {
    ...rest,
    provider: {
      name: String(provider.name || ''),
      address: String(provider.address || ''),
    },
  } as x402Service
}

function loadCustomServices(): x402Service[] {
  try {
    const raw = localStorage.getItem(CUSTOM_SERVICES_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.map(sanitizeStoredService).filter((item): item is x402Service => item !== null)
      }
    }
  } catch (e) {
    console.error('Failed to load custom services', e)
  }
  return []
}

function saveCustomServices(list: x402Service[]) {
  try {
    localStorage.setItem(CUSTOM_SERVICES_KEY, JSON.stringify(list))
  } catch (e) {
    console.error('Failed to save custom services', e)
  }
}

export function useMarketplaceServices(
  walletAddress?: string,
  provider?: any,
  authSource?: 'passkey' | 'ucw' | 'evm' | null,
  ucwSignTypedData?: UcwTypedDataChallenge
) {
  const [customServices, setCustomServices] = useState<x402Service[]>(loadCustomServices)
  const [services, setServices] = useState<x402Service[]>([
    ...ARC_SERVICES_REGISTRY,
    ...loadCustomServices(),
  ])
  const [stats, setStats] = useState<MarketplaceStats>(() => ecosystemStatsService.getStats())
  const [selectedCategory, setSelectedCategory] = useState<ServiceCategory>('All')
  const [searchQuery, setSearchQuery] = useState<string>('')
  const [filterCommunity, setFilterCommunity] = useState<'all' | 'community'>('all')

  // Modals
  const [isProviderHubOpen, setIsProviderHubOpen] = useState<boolean>(false)
  const [isRegisterModalOpen, setIsRegisterModalOpen] = useState<boolean>(false)
  
  // Sync catalog (including shared community services & live server metrics) from GET /api/x402/services
  useEffect(() => {
    let cancelled = false
    fetch('/api/x402/services', { headers: { Accept: 'application/json' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (cancelled || !body || !Array.isArray(body.services)) return
        const serverServices = body.services as x402Service[]
        const serverIds = new Set(serverServices.map((item) => item.id))
        const localOnly = loadCustomServices().filter((item) => !serverIds.has(item.id))
        setServices([...serverServices, ...localOnly])
      })
      .catch(() => {
        // Offline / unit-test fallback keeps ARC_SERVICES_REGISTRY + sanitized local custom services.
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Subscribe to live ecosystem stats updates
  useEffect(() => {
    const unsubscribe = ecosystemStatsService.subscribe((updatedStats) => {
      setStats(updatedStats)
    })
    return () => unsubscribe()
  }, [])

  // Systematic input clearing on wallet disconnect
  useClearOnWalletDisconnect(() => {
    setSearchQuery('')
    setExecutionResult(null)
  })

  useEffect(() => {
    if (!walletAddress) {
      setSearchQuery('')
      setExecutionResult(null)
    }
  }, [walletAddress])

  // Active test modal state
  const [activeService, setActiveService] = useState<x402Service | null>(null)
  const [isPlaygroundOpen, setIsPlaygroundOpen] = useState<boolean>(false)
  const [isExecuting, setIsExecuting] = useState<boolean>(false)
  const [executionResult, setExecutionResult] = useState<x402ExecutionResult | null>(null)
  
  // Session Budget State
  const [sessionBudget, setSessionBudget] = useState<SessionBudgetState>(getSessionBudget())

  // Refresh session budget from storage
  const refreshSessionBudget = useCallback(() => {
    setSessionBudget(getSessionBudget())
  }, [])

  useEffect(() => {
    refreshSessionBudget()
  }, [refreshSessionBudget])

  const registerService = async (
    newService: x402Service,
    proof: { owner: string; nonce: `0x${string}`; deadline: number; signature: `0x${string}` }
  ) => {
    const response = await fetch('/api/x402/services', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ manifest: newService, ...proof }),
    })
    const result = await response.json()
    if (!response.ok || !result.success) {
      throw new Error(result.error || 'Service registration failed')
    }

    const updated = [newService, ...customServices.filter((service) => service.id !== newService.id)]
    setCustomServices(updated)
    saveCustomServices(updated)
    setServices((current) => [newService, ...current.filter((service) => service.id !== newService.id)])
    ecosystemStatsService.incrementServiceCount()
  }

  // Filtered services
  const filteredServices = useMemo(() => {
    return services.filter((s) => {
      const matchesCategory = selectedCategory === 'All' || s.category === selectedCategory
      const q = searchQuery.toLowerCase().trim()
      const matchesSearch =
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.tags.some((t) => t.toLowerCase().includes(q))
      const matchesCommunity =
        filterCommunity === 'all' ||
        (filterCommunity === 'community' && s.listing.kind === 'community')
      return matchesCategory && matchesSearch && matchesCommunity
    })
  }, [services, selectedCategory, searchQuery, filterCommunity])

  // Execute a service call
  const runService = async (service: x402Service, payload: Record<string, any>) => {
    setIsExecuting(true)
    setExecutionResult(null)
    try {
      // Check if an active Session Enclave is available for zero-click autonomous execution (scoped to 'marketplace')
      const sessionConfig = getSessionKeyConfig(walletAddress, 'marketplace')
      const sessionAccount = (sessionConfig.isActive && sessionConfig.sessionPublicKey)
        ? getEphemeralSessionAccount(walletAddress, 'marketplace')
        : null

      let effectivePayerKind: X402PayerKind = 'external_eoa'
      let effectiveSigner: X402TypedDataSigner | undefined = undefined
      let effectivePayerAddress = walletAddress

      if (sessionAccount && sessionConfig.isActive) {
        effectivePayerKind = 'session_eoa'
        effectivePayerAddress = sessionAccount.address
      } else {
        const payer = resolveX402Payer(authSource, ucwSignTypedData)
        if (!payer) {
          const result: x402ExecutionResult = {
            statusCode: 503,
            success: false,
            error: 'Circle Gateway paid calls require a connected external EOA, an active Circle Wallet signing session, or an active Session Enclave. Passkey/MSCA wallets are unsupported.',
            executionTimeMs: 0,
            costUsdc: 0,
          }
          setExecutionResult(result)
          return result
        }
        effectivePayerKind = payer.kind
        effectiveSigner = payer.signer
      }

      const result = await executeX402Call(service, payload, effectivePayerAddress, provider, effectivePayerKind, effectiveSigner)
      setExecutionResult(result)

      // Increment stats dynamically and persist spend to active session envelope
      if (result.success) {
        const cost = result.costUsdc > 0 ? result.costUsdc : service.pricing.priceUsdc
        if (cost > 0) {
          deductSessionSpend(cost, walletAddress, 'marketplace')
          deductSessionBudget(cost)
        }
        refreshSessionBudget()
        ecosystemStatsService.recordExecution(cost)
      } else {
        refreshSessionBudget()
      }
      return result
    } catch (err: any) {
      const errRes: x402ExecutionResult = {
        statusCode: 500,
        success: false,
        error: err.message || 'Execution failed',
        executionTimeMs: 0,
        costUsdc: 0,
      }
      setExecutionResult(errRes)
      return errRes
    } finally {
      setIsExecuting(false)
    }
  }

  const openPlayground = (service: x402Service) => {
    setActiveService(service)
    setExecutionResult(null)
    setIsPlaygroundOpen(true)
  }

  const closePlayground = () => {
    setIsPlaygroundOpen(false)
  }

  const handleResetBudget = (amount = 1.0) => {
    resetSessionBudget(amount)
    refreshSessionBudget()
  }

  return {
    services,
    filteredServices,
    stats,
    selectedCategory,
    setSelectedCategory,
    searchQuery,
    setSearchQuery,
    filterCommunity,
    setFilterCommunity,
    activeService,
    isPlaygroundOpen,
    isExecuting,
    executionResult,
    sessionBudget,
    openPlayground,
    closePlayground,
    runService,
    handleResetBudget,
    refreshSessionBudget,
    isProviderHubOpen,
    setIsProviderHubOpen,
    isRegisterModalOpen,
    setIsRegisterModalOpen,
    registerService,
  }
}

import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  Ban,
  Check,
  ChevronDown,
  Fuel,
  Info,
  RefreshCw,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAccount } from 'wagmi'
import UsdcIcon from '../../assets/Token-Icon/USDC Token.svg'
import { ChainIcon } from '../common/ChainIcon'

import { encodeFunctionData, erc20Abi, parseUnits, type Hex } from 'viem'
import { CHAIN_DEFS, CHAIN_META, getChainDisplayName, isSolanaChain } from '../../config/chainMeta'
import {
  GATEWAY_GAS_LIMITS,
  GATEWAY_WALLET_ABI,
  getGatewayContractsForMode,
  getGatewaySupportedChainsForMode,
  getUsdcAddressesForMode,
} from '../../config/gatewayConfig'
import { getActiveArcKey, getExplorerTxUrl, type NetworkMode } from '../../config/networks/networkRegistry'
import { isAuthSourceAllowedInMode, isSolanaProviderAllowedInMode } from '../../config/walletAuthPolicy'
import { useNetworkMode } from '../../context/NetworkModeContext'
import {
  getWalletSupportedChains,
  resolveWalletSupportedChain,
} from '../../config/networks/walletNetworkResolver'
import { setAutoSwitchPaused } from '../../hooks/useAutoSwitchArcChain'
import type { ExecuteContractCallParams } from '../../hooks/useUserControlledWallet'
import type { WalletBalancesRecord } from '../../hooks/useWalletTestnetBalances'
import type { GatewayPrefill } from '../../types/marketplace'
import type { SolanaWalletProvider } from '../../types/multiChainWallet'
import { ensureHealthyWalletRpc, ensureNetwork } from '../../services/chainSwitchService'
import {
  GAS_RESERVE_POLICIES,
  applyReserveMargin,
  computeGasReserveBarrier,
  estimateNativeGasReserveWei,
  formatBarrierUnits,
  formatGasReserveNotice,
  parseFlooredUnits,
} from '../../services/gasReserve'
import { depositToGateway, resolvePaidNetworkFee } from '../../services/gatewayService'
import { mapChainKeyToCircleBlockchain } from '../../services/gatewayUcwService'
import type { UserOpCall } from '../../services/modularWalletService'
import { getResilientPublicClient, resilientWaitForReceipt } from '../../services/rpc'
import {
  ARC_GAS_RESERVE_USDC,
  computeMaxDeposit,
  isArcChainKey,
  sanitizeDepositAmountInput,
  sortDepositChains,
  validateDepositAmount,
  type DepositFee,
  type DepositOutcome,
} from '../../utils/depositFlow'
import { gatewayPrefillProblem } from '../../utils/copilotGatewayCard'
import { normalizeAppError } from '../../utils/errorNormalizer'
import { useBroadcast } from '../BroadcastNotification'

const DEPOSIT_TOKEN = 'USDC' as const
const CROSS_CHAIN_ACTIVE_KEY = 'arcis_cross_chain_active'
const LAST_DEPOSIT_CHAIN_KEY = 'arcis_last_deposit_chain'

export type SendModularUserOpFn = (
  calls: UserOpCall[]
) => Promise<{ success: boolean; txHash?: string; error?: string }>
export type ExecuteUcwContractFn = (
  params: ExecuteContractCallParams
) => Promise<{
  success: boolean
  txHash?: string
  hashPending?: boolean
  challengeId?: string
  error?: string
}>

export type PollUcwChallengeTxFn = (
  challengeId?: string,
  blockchain?: string
) => Promise<string | undefined>

/** Minimal structural type for the wagmi connector used to access the EIP-1193 provider. */
export interface EvmConnectorLike {
  getProvider: () => Promise<any>
}

interface DepositPanelProps {
  walletAddress: string
  connector?: EvmConnectorLike
  walletConnected?: boolean
  activeAuthSource?: 'passkey' | 'ucw' | 'evm' | null
  sendModularUserOp?: SendModularUserOpFn
  executeUcwContract?: ExecuteUcwContractFn
  pollUcwChallengeTx?: PollUcwChallengeTxFn
  walletBalances: WalletBalancesRecord
  walletBalancesLoading: boolean
  walletBalancesFetching: boolean
  walletBalancesReady: boolean
  solanaAddress?: string
  solanaProvider?: SolanaWalletProvider
  solanaBalances?: { sol: string; usdc: string; isLoading: boolean }
  onRefreshSolanaBalance?: () => Promise<void>
  networkMode?: NetworkMode
  onRefetchWalletBalances: () => void
  onClose: () => void
  onSuccess: (outcome: DepositOutcome) => void
  /** Network and amount asked for in Ask Arco; reported back once read, so it fills the form only once. */
  gatewayPrefill?: GatewayPrefill | null
  onGatewayPrefillConsumed?: () => void
}

export default function DepositPanel({
  walletAddress,
  connector,
  walletConnected,
  activeAuthSource,
  sendModularUserOp,
  executeUcwContract,
  pollUcwChallengeTx,
  walletBalances,
  walletBalancesLoading,
  walletBalancesFetching,
  walletBalancesReady,
  solanaAddress,
  solanaProvider,
  solanaBalances,
  onRefreshSolanaBalance,
  networkMode,
  onRefetchWalletBalances,
  onClose,
  onSuccess,
  gatewayPrefill,
  onGatewayPrefillConsumed,
}: DepositPanelProps) {
  const { mode: contextMode } = useNetworkMode()
  const effectiveMode = networkMode ?? contextMode
  const isTestnetMode = effectiveMode === 'testnet'
  const usdcAddresses = useMemo(() => getUsdcAddressesForMode(effectiveMode), [effectiveMode])
  const gatewayContracts = useMemo(() => getGatewayContractsForMode(effectiveMode), [effectiveMode])
  const activeArcChainKey = getActiveArcKey(effectiveMode)
  const activeSolanaChainKey = effectiveMode === 'mainnet' ? 'Solana' : 'Solana_Devnet'
  const isSolanaProviderBlockedForMode = Boolean(
    solanaAddress && !isSolanaProviderAllowedInMode(solanaProvider, effectiveMode)
  )
  const hasSolanaWallet = Boolean(solanaAddress && !isSolanaProviderBlockedForMode)
  const hasEvmWallet = Boolean(walletAddress)
  const depositChainOptions = useMemo(() => {
    const evmOptions = hasEvmWallet
      ? getGatewaySupportedChainsForMode(effectiveMode).filter(
          (chainKey) => !isSolanaChain(chainKey) && Boolean(usdcAddresses[chainKey])
        )
      : []
    return hasSolanaWallet ? [...evmOptions, activeSolanaChainKey] : evmOptions
  }, [effectiveMode, usdcAddresses, hasEvmWallet, hasSolanaWallet, activeSolanaChainKey])
  const defaultDepositChain = depositChainOptions.includes(activeArcChainKey)
    ? activeArcChainKey
    : depositChainOptions[0] || activeArcChainKey
  const lastDepositStorageKey = `${LAST_DEPOSIT_CHAIN_KEY}_${effectiveMode}`

  const { chainId } = useAccount()
  const { addBroadcast, updateBroadcast } = useBroadcast()

  const [depositChain, setDepositChain] = useState(() => {
    try {
      const saved = sessionStorage.getItem(lastDepositStorageKey)
      if (saved && depositChainOptions.includes(saved)) return saved
    } catch {
      // ignore storage access errors
    }
    return defaultDepositChain
  })
  const [depositAmount, setDepositAmount] = useState('')
  const [depositing, setDepositing] = useState(false)
  const [isSwitchingNetwork, setIsSwitchingNetwork] = useState(false)
  const [depositError, setDepositError] = useState<string | null>(null)
  const [isCanceledError, setIsCanceledError] = useState(false)
  const [showChainDropdown, setShowChainDropdown] = useState(false)

  const amountInputRef = useRef<HTMLInputElement>(null)
  const chainTriggerRef = useRef<HTMLButtonElement>(null)
  const chainListRef = useRef<HTMLDivElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Pause background auto-switch only while the panel is mounted (it is only rendered when open).
  useEffect(() => {
    setAutoSwitchPaused(true)
    sessionStorage.setItem(CROSS_CHAIN_ACTIVE_KEY, 'true')
    return () => {
      setAutoSwitchPaused(false)
      sessionStorage.removeItem(CROSS_CHAIN_ACTIVE_KEY)
    }
  }, [])

  // Move keyboard focus to the amount field when the panel opens.
  useEffect(() => {
    amountInputRef.current?.focus()
  }, [])

  // Close the chain menu on outside click or Escape, returning focus to the trigger.
  useEffect(() => {
    if (!showChainDropdown) return
    const handlePointerDown = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowChainDropdown(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowChainDropdown(false)
        chainTriggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [showChainDropdown])

  // Focus the selected (or first enabled) option when the menu opens.
  useEffect(() => {
    if (!showChainDropdown) return
    const frame = window.requestAnimationFrame(() => {
      const list = chainListRef.current
      if (!list) return
      const selected = list.querySelector<HTMLElement>('[role="option"][aria-selected="true"]:not([disabled])')
      const first = list.querySelector<HTMLElement>('[role="option"]:not([disabled])')
        ; (selected || first)?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [showChainDropdown])

  const walletDepositChains = useMemo(() => {
    const evmChains = hasEvmWallet
      ? getWalletSupportedChains({
          surface: 'deposit',
          authSource: activeAuthSource,
          mode: 'gateway',
          isTestnet: isTestnetMode,
        }).filter((chainKey) => Boolean(usdcAddresses[chainKey]))
      : []
    return hasSolanaWallet ? [...evmChains, activeSolanaChainKey] : evmChains
  }, [activeAuthSource, isTestnetMode, usdcAddresses, hasEvmWallet, hasSolanaWallet, activeSolanaChainKey])

  // Merge connected Solana wallet's live SOL + USDC balances into the deposit balance lookup
  const effectiveWalletBalances = useMemo<WalletBalancesRecord>(() => {
    if (!hasSolanaWallet) return walletBalances
    const solBal = solanaBalances?.sol || '0.0000'
    const solUsdc = solanaBalances?.usdc || '0.00'
    return {
      ...walletBalances,
      [activeSolanaChainKey]: {
        chainKey: activeSolanaChainKey,
        chainName: getChainDisplayName(activeSolanaChainKey),
        usdc: solUsdc,
        nativeAmount: solBal,
        nativeSymbol: 'SOL',
        nativeName: 'Solana',
        nativeToken: {
          symbol: 'SOL',
          name: 'Solana',
          amount: solBal,
          decimals: 9,
          isArcGas: false,
        },
        loading: Boolean(solanaBalances?.isLoading),
      },
    }
  }, [walletBalances, hasSolanaWallet, activeSolanaChainKey, solanaBalances])

  // A running deposit keeps its own values: the request is dropped, not queued behind it.
  useEffect(() => {
    if (!gatewayPrefill) return
    onGatewayPrefillConsumed?.()
    if (depositing) return
    const problem = gatewayPrefillProblem(gatewayPrefill, { networkMode: effectiveMode, authSource: activeAuthSource, walletAddress })
    setMaxReserveNotice(null)
    setIsCanceledError(false)
    setDepositError(problem ?? null)
    setDepositAmount(problem ? '' : gatewayPrefill.amount ?? '')
    if (!problem) setDepositChain(gatewayPrefill.chainKey)
  }, [gatewayPrefill, onGatewayPrefillConsumed, depositing, effectiveMode, activeAuthSource, walletAddress])

  // Clamp depositChain whenever connected wallet or network mode changes
  useEffect(() => {
    const resolved = resolveWalletSupportedChain(
      depositChain,
      walletDepositChains,
      defaultDepositChain
    )
    if (resolved !== depositChain) {
      setDepositChain(resolved)
    }
  }, [walletDepositChains, depositChain, defaultDepositChain])

  useEffect(() => {
    try {
      sessionStorage.setItem(lastDepositStorageKey, depositChain)
    } catch {
      // ignore storage access errors
    }
  }, [depositChain, lastDepositStorageKey])

  const isSolanaDeposit = isSolanaChain(depositChain)
  const targetChainDef = CHAIN_DEFS[depositChain]
  const isWrongDepositChain = Boolean(
    !isSolanaDeposit &&
    activeAuthSource === 'evm' &&
    targetChainDef &&
    chainId &&
    chainId !== targetChainDef.id
  )

  const selectedWalletItem = effectiveWalletBalances[depositChain]
  const selectedWalletTokenBalance = selectedWalletItem?.usdc || '0.00'
  const isSelectedBalanceReady = isSolanaDeposit
    ? Boolean(solanaBalances && !solanaBalances.isLoading)
    : walletBalancesReady
  const isBalanceLoading = isSolanaDeposit
    ? Boolean(solanaBalances?.isLoading)
    : !walletBalancesReady && (walletBalancesLoading || walletBalancesFetching)

  const isInsufficientWalletBalance =
    isSelectedBalanceReady &&
    depositAmount !== '' &&
    Number.parseFloat(depositAmount) > Number.parseFloat(selectedWalletTokenBalance)

  const isEip1193Flow = activeAuthSource !== 'passkey' && activeAuthSource !== 'ucw'
  const isAuthSourceBlockedForMode = Boolean(
    !isSolanaDeposit &&
    activeAuthSource &&
    !isAuthSourceAllowedInMode(activeAuthSource, effectiveMode)
  )
  const authSourceBlockedMessage =
    activeAuthSource === 'ucw'
      ? 'Circle Email wallet Mainnet is not configured yet. Connect an EVM wallet or Solflare to deposit on Mainnet.'
      : 'Passkey wallets are currently supported on Testnet only. Connect an EVM or Circle Email wallet to deposit on Mainnet.'
  const nativeGasToken = selectedWalletItem?.nativeToken
  const showNativeGasWarning = Boolean(
    (isEip1193Flow || isSolanaDeposit) &&
    !isArcChainKey(depositChain) &&
    isSelectedBalanceReady &&
    nativeGasToken &&
    Number.parseFloat(nativeGasToken.amount) <= 0
  )

  const sortedDepositChains = useMemo(
    () => sortDepositChains(
      walletDepositChains,
      effectiveWalletBalances,
      getChainDisplayName,
      defaultDepositChain
    ),
    [walletDepositChains, effectiveWalletBalances, defaultDepositChain]
  )

  const resetDepositError = () => {
    if (depositError) {
      setDepositError(null)
      setIsCanceledError(false)
    }
  }

  const handleSwitchDepositNetwork = async (): Promise<boolean> => {
    if (!targetChainDef) return false
    setIsSwitchingNetwork(true)
    setDepositError(null)
    setIsCanceledError(false)
    try {
      const provider = typeof (connector as any)?.getProvider === 'function'
        ? await (connector as any).getProvider()
        : (window as any)?.ethereum
      const res = await ensureNetwork(targetChainDef, provider)
      if (!res.success) {
        if (res.isCanceled) {
          setIsCanceledError(true)
          setDepositError(`Network switch to ${targetChainDef.name} was canceled. Your deposit was not submitted.`)
        } else {
          setDepositError(res.error || `Failed to switch to ${targetChainDef.name}`)
        }
        return false
      }
      return true
    } catch (err: any) {
      setDepositError(err?.message || `Failed to switch to ${targetChainDef.name}`)
      return false
    } finally {
      setIsSwitchingNetwork(false)
    }
  }

  const handleAmountChange = (raw: string) => {
    const sanitized = sanitizeDepositAmountInput(raw)
    if (sanitized === null) return
    setMaxReserveNotice(null)
    setDepositAmount(sanitized)
    resetDepositError()
  }

  const [arcGasReserveState, setArcGasReserveState] = useState<{
    chainKey: string
    status: 'idle' | 'ready' | 'fallback'
    reserveUnits: bigint
    nativeDecimals: number
  }>({ chainKey: '', status: 'idle', reserveUnits: 0n, nativeDecimals: 18 })
  const [isArcGasReserveLoading, setIsArcGasReserveLoading] = useState(false)
  const [maxReserveNotice, setMaxReserveNotice] = useState<string | null>(null)

  const depositGasLimit = GATEWAY_GAS_LIMITS.approve + GATEWAY_GAS_LIMITS.deposit

  // Live dynamic Arc L1 native-gas reserve (centralized gasReserve barrier).
  useEffect(() => {
    setMaxReserveNotice(null)
    if (!isArcChainKey(depositChain)) {
      setArcGasReserveState({ chainKey: depositChain, status: 'idle', reserveUnits: 0n, nativeDecimals: 18 })
      setIsArcGasReserveLoading(false)
      return
    }
    let cancelled = false
    setIsArcGasReserveLoading(true)
    void estimateNativeGasReserveWei({
      chainKey: depositChain,
      speedTier: 'standard',
      gasLimit: depositGasLimit,
    })
      .then((est) => {
        if (cancelled) return
        if (est) {
          setArcGasReserveState({
            chainKey: depositChain,
            status: 'ready',
            reserveUnits: applyReserveMargin(est.reserveWei, GAS_RESERVE_POLICIES.gatewayDeposit.marginBps),
            nativeDecimals: est.nativeDecimals,
          })
        } else {
          setArcGasReserveState({
            chainKey: depositChain,
            status: 'fallback',
            reserveUnits: parseFlooredUnits(String(ARC_GAS_RESERVE_USDC), 18),
            nativeDecimals: 18,
          })
        }
      })
      .finally(() => {
        if (!cancelled) setIsArcGasReserveLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [depositChain, depositGasLimit])

  const isArcReserveCurrent =
    arcGasReserveState.chainKey === depositChain &&
    (arcGasReserveState.status === 'ready' || arcGasReserveState.status === 'fallback')

  const handleQuickPercent = (pct: 25 | 50 | 75) => {
    const balanceUnits = parseFlooredUnits(selectedWalletTokenBalance, 6)
    if (balanceUnits <= 0n) return
    const isArcGas = Boolean(selectedWalletItem?.nativeToken?.isArcGas) || isArcChainKey(depositChain)
    let capUnits = balanceUnits
    if (isArcGas && isArcReserveCurrent) {
      const nativeDec = arcGasReserveState.nativeDecimals
      const barrier = computeGasReserveBarrier({
        balanceUnits,
        decimals: 6,
        paysGasFromAsset: true,
        nativeBalanceUnits: parseFlooredUnits(selectedWalletTokenBalance, nativeDec),
        nativeDecimals: nativeDec,
        gasReserveUnits: arcGasReserveState.reserveUnits,
        marginBps: 0,
      })
      capUnits = barrier.maxSpendableUnits
    }
    const nextUnits = (capUnits * BigInt(pct)) / 100n
    setMaxReserveNotice(null)
    setDepositAmount(formatBarrierUnits(nextUnits, 6))
    resetDepositError()
  }

  const handleMax = async () => {
    const isArcGas = Boolean(selectedWalletItem?.nativeToken?.isArcGas) || isArcChainKey(depositChain)
    if (!isArcGas) {
      setMaxReserveNotice(null)
      setDepositAmount(computeMaxDeposit(selectedWalletTokenBalance, false, 0))
      resetDepositError()
      return
    }

    let reserveUnits = arcGasReserveState.reserveUnits
    let nativeDec = arcGasReserveState.nativeDecimals
    if (!isArcReserveCurrent) {
      setIsArcGasReserveLoading(true)
      try {
        const est = await estimateNativeGasReserveWei({
          chainKey: depositChain,
          speedTier: 'standard',
          gasLimit: depositGasLimit,
        })
        if (est) {
          reserveUnits = applyReserveMargin(est.reserveWei, GAS_RESERVE_POLICIES.gatewayDeposit.marginBps)
          nativeDec = est.nativeDecimals
          setArcGasReserveState({ chainKey: depositChain, status: 'ready', reserveUnits, nativeDecimals: nativeDec })
        } else {
          reserveUnits = parseFlooredUnits(String(ARC_GAS_RESERVE_USDC), 18)
          nativeDec = 18
          setArcGasReserveState({ chainKey: depositChain, status: 'fallback', reserveUnits, nativeDecimals: nativeDec })
        }
      } finally {
        setIsArcGasReserveLoading(false)
      }
    }

    const balanceUnits = parseFlooredUnits(selectedWalletTokenBalance, 6)
    const barrier = computeGasReserveBarrier({
      balanceUnits,
      decimals: 6,
      paysGasFromAsset: true,
      nativeBalanceUnits: parseFlooredUnits(selectedWalletTokenBalance, nativeDec),
      nativeDecimals: nativeDec,
      gasReserveUnits: reserveUnits,
      marginBps: 0, // margin already applied on reserveUnits (or fallback)
    })
    setMaxReserveNotice(
      barrier.effectiveReserveUnits > 0n && balanceUnits > 0n
        ? formatGasReserveNotice({
            reserveUnits: barrier.effectiveReserveUnits,
            nativeDecimals: nativeDec,
            nativeSymbol: 'USDC',
            chainLabel: getChainDisplayName(depositChain),
          })
        : null
    )
    setDepositAmount(formatBarrierUnits(barrier.maxSpendableUnits, 6))
    resetDepositError()
  }

  const handleDeposit = async (e: React.FormEvent) => {
    e.preventDefault()
    setDepositError(null)
    setIsCanceledError(false)

    if (depositing || isSwitchingNetwork) return

    const isConnected = Boolean(walletConnected || walletAddress || connector || solanaAddress)
    if (!isConnected) {
      setDepositError('Wallet not connected. Please connect your wallet first.')
      return
    }

    // Defense-in-depth: never submit a blocked wallet auth source deposit on Mainnet.
    if (isAuthSourceBlockedForMode) {
      setDepositError(authSourceBlockedMessage)
      return
    }

    // Defense-in-depth: never submit a Mainnet Solana Gateway deposit from an unsupported wallet (e.g. Phantom).
    if (isSolanaDeposit && !isSolanaProviderAllowedInMode(solanaProvider, effectiveMode)) {
      setDepositError(
        'Only Solflare is supported for Solana Mainnet Gateway deposits. Connect Solflare or use an EVM wallet.'
      )
      return
    }

    const amountCheck = validateDepositAmount(depositAmount, selectedWalletTokenBalance)
    if (!amountCheck.ok) {
      setDepositError(amountCheck.error || 'Please enter a valid deposit amount')
      amountInputRef.current?.focus()
      return
    }
    const normalizedAmount = depositAmount.trim()

    // Passkey wallets operate natively on Arc network (EVM deposits only)
    if (!isSolanaDeposit && activeAuthSource === 'passkey' && !isArcChainKey(depositChain)) {
      setDepositError('Passkey wallets currently operate on Arc network. Please select Arc for deposit, or connect MetaMask for other networks.')
      return
    }

    // Step 1: If using EVM and wallet is not on the chosen deposit chain, switch and continue in one flow.
    if (!isSolanaDeposit && activeAuthSource === 'evm' && isWrongDepositChain) {
      const switched = await handleSwitchDepositNetwork()
      if (!switched) return
    }

    // Step 1b: Pre-flight check: ensure the wallet's configured RPC is alive and responsive.
    // If the wallet's RPC is down (e.g. rate-limit, circuit breaker), prompt to repair with verified RPCs.
    if (!isSolanaDeposit && activeAuthSource === 'evm' && targetChainDef) {
      try {
        const provider = typeof (connector as any)?.getProvider === 'function'
          ? await (connector as any).getProvider()
          : (window as any)?.ethereum
        const rpcCheck = await ensureHealthyWalletRpc(targetChainDef, provider)
        if (!rpcCheck.success) {
          if (rpcCheck.isCanceled) {
            setIsCanceledError(true)
            setDepositError(`RPC update for ${targetChainDef.name} was canceled. Your deposit was not submitted.`)
          } else {
            setDepositError(rpcCheck.error || `Wallet RPC for ${targetChainDef.name} is not responding.`)
          }
          return
        }
      } catch {
        // Fall through to deposit flow if provider probe encounters an unexpected non-RPC error
      }
    }

    // Create pending broadcast notification
    const broadcastId = addBroadcast({
      type: 'deposit',
      title: 'Depositing to Gateway...',
      status: 'pending',
      badgeText: 'Pending',
      details: {
        amount: normalizedAmount,
        tokenSymbol: DEPOSIT_TOKEN,
        sourceChain: depositChain,
        network: depositChain,
        networkMode: effectiveMode,
      },
    })

    if (mountedRef.current) setDepositing(true)
    try {
      let txHash = ''
      let approveTxHash: string | undefined
      let networkFee: DepositFee | undefined
      let approvalFee: DepositFee | undefined
      let feeSponsored = false

      if (isSolanaDeposit && solanaAddress) {
        // ── SOLANA GATEWAY DEPOSIT (Phantom, Solflare, Backpack, OKX) ──
        const { depositSolanaToGateway } = await import('../../services/solanaWalletService')
        const res = await depositSolanaToGateway({
          providerType: solanaProvider || 'phantom',
          ownerAddress: solanaAddress,
          amount: normalizedAmount,
          mode: effectiveMode,
        })
        txHash = res.signature
      } else if (activeAuthSource === 'passkey' && sendModularUserOp) {
        // ── PASSKEY MSCA DEPOSIT (Circle Modular ERC-4337) ───────────
        const tokenAddress = usdcAddresses[depositChain]
        const gatewayWallet = gatewayContracts.gatewayWallet
        const amountBaseUnits = parseUnits(normalizedAmount, 6)

        // Bounded approval (audit #11): the batched approve is exactly the deposited
        // amount, which the deposit in the same UserOp consumes entirely — never an
        // unlimited allowance that would outlive the operation.
        const approveData = encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [gatewayWallet, amountBaseUnits],
        })
        const depositData = encodeFunctionData({
          abi: GATEWAY_WALLET_ABI,
          functionName: 'deposit',
          args: [tokenAddress, amountBaseUnits],
        })

        const res = await sendModularUserOp([
          { to: tokenAddress, data: approveData },
          { to: gatewayWallet, data: depositData },
        ])

        if (!res.success) {
          throw new Error(res.error || 'Passkey deposit operation failed.')
        }
        txHash = res.txHash || ''
        // Passkey MSCA UserOps are gas-sponsored by Circle's Gas Station paymaster, so the
        // on-chain fee is NOT charged to this wallet. Report the sponsorship instead of
        // presenting the paymaster's receipt fee as if the user had paid it.
        feeSponsored = true
      } else if (activeAuthSource === 'ucw' && executeUcwContract) {
        // ── CIRCLE UCW DEPOSIT (Email OTP / User-Controlled Wallet) ─
        const tokenAddress = usdcAddresses[depositChain]
        const gatewayWallet = gatewayContracts.gatewayWallet
        const amountBaseUnits = parseUnits(normalizedAmount, 6)
        const targetBlockchain = mapChainKeyToCircleBlockchain(depositChain)

        // Step 1: Approve Gateway Wallet
        updateBroadcast(broadcastId, {
          title: `Approving ${DEPOSIT_TOKEN} for Gateway...`,
          status: 'pending',
          badgeText: 'Approval',
        })
        const approveRes = await executeUcwContract({
          contractAddress: tokenAddress,
          abiFunctionSignature: 'approve(address,uint256)',
          abiParameters: [gatewayWallet, amountBaseUnits.toString()],
          blockchain: targetBlockchain,
        })
        if (!approveRes.success) {
          throw new Error(approveRes.error || 'USDC approval challenge was not authorized.')
        }
        approveTxHash = approveRes.txHash

        // Wait for on-chain inclusion of approval to prevent Error -32603 nonce desync
        if (approveRes.txHash && approveRes.txHash.startsWith('0x')) {
          try {
            const publicClient = getResilientPublicClient(depositChain)
            await resilientWaitForReceipt(publicClient, approveRes.txHash as Hex, 'Gateway deposit approval')
          } catch (rErr) {
            console.warn('[DepositPanel UCW] Approval receipt wait warning:', rErr)
          }
        }

        // Step 2: Deposit to Gateway Wallet
        updateBroadcast(broadcastId, {
          title: 'Approval Confirmed — Depositing to Gateway...',
          status: 'pending',
          badgeText: 'Depositing',
          details: {
            amount: normalizedAmount,
            tokenSymbol: DEPOSIT_TOKEN,
            sourceChain: depositChain,
            network: depositChain,
            networkMode: effectiveMode,
            txHash: approveTxHash,
            explorerUrl: approveTxHash
              ? getExplorerTxUrl(depositChain, approveTxHash, effectiveMode)
              : undefined,
          },
        })
        const depositRes = await executeUcwContract({
          contractAddress: gatewayWallet,
          abiFunctionSignature: 'deposit(address,uint256)',
          abiParameters: [tokenAddress, amountBaseUnits.toString()],
          blockchain: targetBlockchain,
        })
        if (!depositRes.success) {
          throw new Error(depositRes.error || 'Gateway deposit challenge was not authorized.')
        }
        txHash = depositRes.txHash || ''

        if (!txHash) {
          const depositChallengeId = depositRes.challengeId
          const canPollHash = Boolean(depositChallengeId && pollUcwChallengeTx)
          updateBroadcast(broadcastId, {
            type: 'deposit',
            title: 'Deposit Submitted — Confirmation Pending',
            status: 'pending',
            badgeText: canPollHash ? 'Indexing' : 'Pending',
            details: {
              amount: normalizedAmount,
              tokenSymbol: DEPOSIT_TOKEN,
              sourceChain: depositChain,
              network: depositChain,
              networkMode: effectiveMode,
              recipient: isSolanaDeposit && solanaAddress ? solanaAddress : walletAddress,
              indexingOnChain: canPollHash,
            },
            txPoller: canPollHash
              ? () => pollUcwChallengeTx!(depositChallengeId, targetBlockchain)
              : undefined,
            pendingSuccess: {
              title: 'Deposit Completed Successfully',
              badgeText: 'Confirmed',
            },
            onTxResolved: (resolvedHash) => {
              onSuccess({
                amount: normalizedAmount,
                chainKey: depositChain,
                txHash: resolvedHash,
                approveTxHash,
                networkFee,
                approvalFee,
                feeSponsored,
              })
            },
          })
          return
        }

        // Read the REAL fees from both receipts (gasUsed × effectiveGasPrice). The UCW wallet
        // pays its own gas, so these amounts are genuinely charged to the user.
        if (depositRes.txHash && depositRes.txHash.startsWith('0x')) {
          networkFee = await resolvePaidNetworkFee(depositChain, depositRes.txHash).catch(() => undefined)
        }
        if (approveTxHash && approveTxHash.startsWith('0x')) {
          approvalFee = await resolvePaidNetworkFee(depositChain, approveTxHash).catch(() => undefined)
        }
      } else if (connector) {
        // ── STANDARD EVM / WAGMI DEPOSIT (MetaMask, Rainbow) ─────────
        const provider = typeof (connector as any)?.getProvider === 'function'
          ? await (connector as any).getProvider()
          : (window as any)?.ethereum
        const result = await depositToGateway(
          provider,
          depositChain,
          normalizedAmount,
          CHAIN_DEFS[depositChain],
          DEPOSIT_TOKEN,
          effectiveMode
        )
        approveTxHash = result.approveTxHash || undefined
        txHash = result.depositTxHash
        networkFee = result.depositFee
        approvalFee = result.approvalFee
      } else {
        throw new Error('No active wallet signing method found. Please connect your wallet.')
      }

      // Update broadcast notification to success
      updateBroadcast(broadcastId, {
        type: 'deposit',
        title: 'Deposit Completed Successfully',
        status: 'success',
        badgeText: 'Confirmed',
        details: {
          amount: normalizedAmount,
          tokenSymbol: DEPOSIT_TOKEN,
          sourceChain: depositChain,
          network: depositChain,
          networkMode: effectiveMode,
          txHash,
          explorerUrl: txHash ? getExplorerTxUrl(depositChain, txHash, effectiveMode) : undefined,
          recipient: isSolanaDeposit && solanaAddress ? solanaAddress : walletAddress,
        },
      })

      onSuccess({
        amount: normalizedAmount,
        chainKey: depositChain,
        txHash,
        approveTxHash,
        networkFee,
        approvalFee,
        feeSponsored,
      })
    } catch (err: any) {
      console.error('[DepositPanel] Deposit failed:', err)
      const normalized = normalizeAppError(err)
      const isCanceled = normalized.isCanceled

      if (mountedRef.current) {
        setIsCanceledError(isCanceled)
        setDepositError(normalized.message)
      }

      const status = isCanceled ? 'canceled' : 'failed'
      const title = isCanceled ? (normalized.title || 'Deposit Canceled') : (normalized.title || 'Deposit Failed')
      const badgeText = isCanceled ? 'Canceled' : 'Failed'

      updateBroadcast(broadcastId, {
        type: 'deposit',
        title,
        status,
        badgeText,
        message: normalized.message,
        details: {
          amount: normalizedAmount,
          tokenSymbol: DEPOSIT_TOKEN,
          sourceChain: depositChain,
          network: depositChain,
          networkMode: effectiveMode,
        },
      })
    } finally {
      if (mountedRef.current) setDepositing(false)
    }
  }

  const handleChainListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const list = chainListRef.current
    if (!list) return
    const options = Array.from(list.querySelectorAll<HTMLElement>('[role="option"]:not([disabled])'))
    if (options.length === 0) return
    const currentIndex = options.findIndex((el) => el === document.activeElement)

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      options[(currentIndex + 1) % options.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      options[(currentIndex - 1 + options.length) % options.length]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      options[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      options[options.length - 1]?.focus()
    }
  }

  const submitDisabled =
    depositing ||
    isSwitchingNetwork ||
    isAuthSourceBlockedForMode ||
    (!isWrongDepositChain && isInsufficientWalletBalance)
  const amountErrorVisible = Boolean(depositError) && !isCanceledError && !isInsufficientWalletBalance
  const quickAmountDisabled =
    depositing ||
    isBalanceLoading ||
    Number.parseFloat(selectedWalletTokenBalance) <= 0 ||
    (isArcChainKey(depositChain) && isArcGasReserveLoading)

  return (
    <div
      id="ub-deposit-panel"
      className="meridian-glass rounded-2xl p-6 sm:p-7"
    >
      <div className="flex items-center justify-between gap-3 flex-wrap pb-5 mb-5 border-b border-[var(--v2-border)]">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] flex items-center justify-center shrink-0">
            <ArrowDownRight size={17} aria-hidden="true" />
          </div>
          <h2 className="text-base sm:text-lg font-semibold tracking-[-0.02em] text-[var(--v2-ink)] m-0">
            Deposit USDC
          </h2>
        </div>

        <div className="flex items-center gap-2.5">
          {(walletBalancesLoading || walletBalancesFetching) && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--v2-accent)]">
              <RefreshCw size={12} className="arcis-spin" aria-hidden="true" />
              <span>Refreshing balances…</span>
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close deposit panel"
            title="Close deposit panel"
            className="inline-flex items-center justify-center w-10 h-10 sm:w-9 sm:h-9 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer v2-focus-ring"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      <form onSubmit={handleDeposit} className="flex flex-col gap-5">
        {/* Chain selector with balances */}
        {/* While open the field raises its stacking order so the dropdown always paints above
            the fields that follow it in the form. */}
        <div
          className={`relative ${showChainDropdown ? 'z-40' : ''}`}
          ref={dropdownRef}
        >
          <label id="ub-deposit-network-label" className="ub-form-label" htmlFor="ub-deposit-network-trigger">
            Network
          </label>
          <button
            ref={chainTriggerRef}
            id="ub-deposit-network-trigger"
            type="button"
            disabled={depositing}
            aria-haspopup="listbox"
            aria-expanded={showChainDropdown}
            aria-controls="ub-deposit-network-listbox"
            aria-labelledby="ub-deposit-network-label ub-deposit-network-trigger"
            className="ub-select-trigger v2-focus-ring"
            onClick={() => {
              setShowChainDropdown((prev) => {
                const next = !prev
                if (next) {
                  if (walletAddress) onRefetchWalletBalances()
                  if (solanaAddress && onRefreshSolanaBalance) void onRefreshSolanaBalance()
                }
                return next
              })
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && !showChainDropdown) {
                e.preventDefault()
                setShowChainDropdown(true)
              }
            }}
          >
            <div className="flex items-center gap-3 min-w-0">
              <ChainIcon
                chainKeyOrIconId={depositChain}
                name={getChainDisplayName(depositChain)}
                size={24}
                className="rounded-full shrink-0"
              />
              <span className="font-medium text-[var(--v2-ink)] whitespace-nowrap overflow-hidden text-ellipsis">
                {getChainDisplayName(depositChain)}
              </span>
            </div>
            <ChevronDown
              size={16}
              aria-hidden="true"
              className={`shrink-0 text-[var(--v2-ink-muted)] transition-transform duration-200 ${
                showChainDropdown ? 'rotate-180' : 'rotate-0'
              }`}
            />
          </button>

          {showChainDropdown && (
            <div
              ref={chainListRef}
              id="ub-deposit-network-listbox"
              role="listbox"
              aria-labelledby="ub-deposit-network-label"
              className="ub-select-menu"
              onKeyDown={handleChainListKeyDown}
            >
              {sortedDepositChains.map((c) => {
                const isSelected = depositChain === c
                const chainBalanceItem = effectiveWalletBalances[c]
                const chainUsdcBalance = chainBalanceItem?.usdc || '0.00'
                const isChainLoading = isSolanaChain(c)
                  ? Boolean(solanaBalances?.isLoading)
                  : !walletBalancesReady && (walletBalancesLoading || walletBalancesFetching)
                const isLockedForPasskey = !isSolanaChain(c) && activeAuthSource === 'passkey' && !isArcChainKey(c)

                return (
                  <button
                    key={c}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={isLockedForPasskey}
                    title={isLockedForPasskey ? 'Passkey wallets currently operate on Arc network' : undefined}
                    onClick={() => {
                      setDepositChain(c)
                      setShowChainDropdown(false)
                      chainTriggerRef.current?.focus()
                    }}
                    className="ub-select-option"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ChainIcon
                        chainKeyOrIconId={c}
                        name={getChainDisplayName(c)}
                        size={22}
                        className="rounded-full shrink-0"
                      />
                      <span
                        className={`whitespace-nowrap overflow-hidden text-ellipsis ${
                          isSelected ? 'font-semibold text-[var(--v2-ink)]' : 'font-medium'
                        }`}
                      >
                        {getChainDisplayName(c)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-2">
                      <span
                        className={`text-xs font-medium v2-tabular ${
                          isSelected ? 'text-[var(--v2-ink)]' : 'text-[var(--v2-ink-muted)]'
                        }`}
                      >
                        {isChainLoading ? (
                          <span className="opacity-60">…</span>
                        ) : (
                          `${chainUsdcBalance} USDC`
                        )}
                      </span>
                      {isSelected && (
                        <Check size={14} className="shrink-0 text-[var(--v2-accent)]" aria-hidden="true" />
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Amount input with available balance & quick-amount presets */}
        <div>
          <div className="flex justify-between items-center mb-1.5 gap-3 flex-wrap">
            <label className="ub-form-label !mb-0" htmlFor="ub-deposit-amount">
              Amount
            </label>
            <span id="ub-deposit-amount-available" className="text-xs text-[var(--v2-ink-muted)] v2-tabular">
              Available:{' '}
              <strong className={isBalanceLoading ? 'text-[var(--v2-ink-muted)] font-medium' : 'text-[var(--v2-ink)] font-semibold'}>
                {isBalanceLoading ? 'Loading…' : `${selectedWalletTokenBalance} USDC`}
              </strong>
            </span>
          </div>

          <div className="relative">
            <input
              ref={amountInputRef}
              id="ub-deposit-amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              placeholder="0.00"
              value={depositAmount}
              onChange={(e) => handleAmountChange(e.target.value)}
              disabled={depositing}
              aria-invalid={amountErrorVisible || isInsufficientWalletBalance}
              aria-describedby={amountErrorVisible || isInsufficientWalletBalance ? 'ub-deposit-amount-error' : 'ub-deposit-amount-available'}
              className="ub-amount-input"
            />
            <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5 pointer-events-none">
              <img src={UsdcIcon} alt="USDC" className="w-5 h-5 object-contain rounded-full" />
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-end gap-2 flex-wrap" role="group" aria-label="Quick deposit amounts">
            {([25, 50, 75] as const).map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => handleQuickPercent(pct)}
                disabled={quickAmountDisabled}
                aria-label={`Set ${pct}% of available balance`}
                className="inline-flex items-center justify-center min-h-[28px] min-w-[56px] bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:border-[var(--v2-border-strong)] px-3.5 py-1.5 rounded-full text-xs font-semibold v2-tabular transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed v2-focus-ring"
              >
                {pct}%
              </button>
            ))}
            <button
              type="button"
              onClick={() => { void handleMax() }}
              disabled={quickAmountDisabled}
              aria-label="Set maximum deposit amount"
              className="inline-flex items-center justify-center min-h-[28px] min-w-[56px] bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/20 text-[var(--v2-accent)] hover:bg-[var(--v2-accent)]/15 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed v2-focus-ring"
            >
              Max
            </button>
          </div>
          {depositAmount && maxReserveNotice && (
            <div
              role="status"
              className="mt-2 flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs bg-[var(--v2-accent-soft)]/80 border border-[var(--v2-border)] text-[var(--v2-ink-muted)]"
            >
              <Info size={14} className="shrink-0 text-[var(--v2-accent)]" aria-hidden="true" />
              <span>{maxReserveNotice}</span>
            </div>
          )}
        </div>

        {isInsufficientWalletBalance && (
          <div
            id="ub-deposit-amount-error"
            role="alert"
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/25 text-[var(--v2-danger)] leading-relaxed"
          >
            <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
            <span>Deposit amount ({depositAmount} USDC) exceeds your wallet balance of {selectedWalletTokenBalance} USDC on {getChainDisplayName(depositChain)}.</span>
          </div>
        )}

        {amountErrorVisible && (
          <div
            id="ub-deposit-amount-error"
            role="alert"
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/25 text-[var(--v2-danger)] leading-relaxed"
          >
            <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
            <span>{depositError}</span>
          </div>
        )}

        {isCanceledError && depositError && (
          <div
            role="status"
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 text-[var(--v2-testnet)] leading-relaxed"
          >
            <Ban size={14} className="shrink-0" aria-hidden="true" />
            <span>{depositError}</span>
          </div>
        )}

        {isAuthSourceBlockedForMode && (
          <div
            role="alert"
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/25 text-[var(--v2-danger)] leading-relaxed"
          >
            <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
            <span>{authSourceBlockedMessage}</span>
          </div>
        )}

        {showNativeGasWarning && nativeGasToken && (
          <div
            role="status"
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 text-[var(--v2-testnet)] leading-relaxed"
          >
            <Fuel size={14} className="shrink-0" aria-hidden="true" />
            <span>
              No {nativeGasToken.symbol} available on {getChainDisplayName(depositChain)} for network fees. Add a small amount of {nativeGasToken.symbol} before depositing.
            </span>
          </div>
        )}

        {/* Gateway 2-step settlement indicator */}
        <div className="flex items-center gap-2.5 flex-wrap px-3.5 py-2.5 rounded-xl text-xs bg-[var(--v2-surface-subtle)]/80 border border-[var(--v2-border)] text-[var(--v2-ink-muted)]">
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--v2-ink)]">
            <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] font-semibold v2-tabular">
              1
            </span>
            <span>On-chain deposit · instant</span>
          </span>
          <ArrowRight size={12} className="shrink-0 text-[var(--v2-ink-subtle)]" aria-hidden="true" />
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] text-[var(--v2-ink-muted)] font-semibold v2-tabular">
              2
            </span>
            <span>Gateway indexing · ~30–60s</span>
          </span>
        </div>

        <button
          type="submit"
          disabled={submitDisabled}
          className={`w-full py-3.5 px-6 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2 transition-[transform,background-color,box-shadow,color] duration-150 v2-focus-ring ${
            submitDisabled
              ? 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-subtle)] border border-[var(--v2-border)] cursor-not-allowed'
              : 'meridian-cta-btn bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_14px_32px_-10px_rgba(11,83,191,0.48)] active:scale-[0.98] cursor-pointer'
          }`}
        >
          {isSwitchingNetwork ? (
            <>
              <RefreshCw size={15} className="arcis-spin" aria-hidden="true" />
              <span>Switching to {getChainDisplayName(depositChain)} in wallet…</span>
            </>
          ) : isWrongDepositChain ? (
            <span>Switch to {getChainDisplayName(depositChain)} &amp; deposit</span>
          ) : depositing ? (
            'Depositing…'
          ) : (
            'Deposit USDC to Gateway'
          )}
        </button>
      </form>
    </div>
  )
}

import { SpeedTier } from '../config/feeTiers.js'

export type SlippagePreset = '0.1' | '0.5' | '1.0' | '2.0' | 'custom'

export interface WalletTransactionSettings {
  // Transaction Settings (SendModal)
  sendSpeedTier: SpeedTier
  mainnetSendSpeedTier: SpeedTier

  // Swap Settings (SwapModal)
  swapSpeedTier: SpeedTier
  mainnetSwapSpeedTier: SpeedTier
  swapSlippageType: SlippagePreset
  swapCustomSlippage: string

  // Bridge Settings (BridgeModal)
  bridgeSpeedTier: SpeedTier

  // Pools Settings (PoolActionModal / ConcentratedLiquidityModal)
  poolSlippageType: SlippagePreset
  poolCustomSlippage: string
  poolSlippage: number

  // Ask Arco (Copilot) Settings
  copilotSpeedTier?: SpeedTier
  copilotSlippageType?: SlippagePreset
  copilotCustomSlippage?: string
  copilotSlippage?: number
}

export const DEFAULT_WALLET_TRANSACTION_SETTINGS: WalletTransactionSettings = {
  sendSpeedTier: 'fast',
  mainnetSendSpeedTier: 'standard',
  swapSpeedTier: 'fast',
  mainnetSwapSpeedTier: 'standard',
  swapSlippageType: '0.5',
  swapCustomSlippage: '',
  bridgeSpeedTier: 'fast',
  poolSlippageType: '0.5',
  poolCustomSlippage: '',
  poolSlippage: 0.5,
  copilotSpeedTier: 'fast',
  copilotSlippageType: '1.0',
  copilotCustomSlippage: '',
  copilotSlippage: 1.0,
}

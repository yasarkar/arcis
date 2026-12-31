import React from 'react'
import type { NetworkMode } from '../../config/networks/networkRegistry'
import { UnifiedSuccessReceipt } from './UnifiedSuccessReceipt'

export interface SwapSuccessReceiptProps {
  networkMode?: NetworkMode
  amountIn: string
  amountOut: string
  estimatedOutput?: boolean
  tokenIn: string
  tokenOut: string
  tokenInIcon?: string
  tokenOutIcon?: string
  fromChain: string
  toChain: string
  txHash?: string
  destTxHash?: string
  explorerUrl?: string
  sourceExplorerUrl?: string
  destExplorerUrl?: string
  isCrossChain?: boolean
  onSwapAgain: () => void
  onClose?: () => void
  isInline?: boolean
  recipient?: string
  connectedAddress?: string
  userAddress?: string
  rate?: string
  slippage?: string
  speedTier?: string
  fee?: string
  /** Exact network fee read from the mined receipt (gasUsed × effectiveGasPrice). */
  networkFee?: string
  /** Exact network fee paid by a preceding ERC-20 approval transaction, if any. */
  approvalFee?: string
  swapProvider?: string
  showMethod?: boolean
  showPriority?: boolean
  surface?: 'light' | 'dark'
}

export const SwapSuccessReceipt: React.FC<SwapSuccessReceiptProps> = ({
  networkMode,
  amountIn,
  amountOut,
  estimatedOutput,
  tokenIn,
  tokenOut,
  tokenInIcon,
  tokenOutIcon,
  fromChain,
  toChain,
  txHash,
  destTxHash,
  explorerUrl,
  sourceExplorerUrl,
  destExplorerUrl,
  isCrossChain = false,
  onSwapAgain,
  onClose,
  isInline = false,
  recipient,
  connectedAddress,
  userAddress,
  rate,
  slippage,
  speedTier,
  fee,
  networkFee,
  approvalFee,
  swapProvider,
  showMethod = false,
  showPriority = false,
  surface = 'light',
}) => {
  return (
    <UnifiedSuccessReceipt
      type="swap"
      surface={surface}
      networkMode={networkMode}
      amountIn={amountIn}
      amountOut={amountOut}
      estimatedOutput={estimatedOutput}
      tokenIn={tokenIn}
      tokenOut={tokenOut}
      tokenInIcon={tokenInIcon}
      tokenOutIcon={tokenOutIcon}
      sourceChain={fromChain}
      destChain={toChain}
      txHash={txHash}
      destTxHash={destTxHash}
      explorerUrl={explorerUrl}
      sourceExplorerUrl={sourceExplorerUrl}
      destExplorerUrl={destExplorerUrl}
      isCrossChain={isCrossChain}
      onActionAgain={onSwapAgain}
      onClose={onClose}
      isInline={isInline}
      recipient={recipient}
      connectedAddress={connectedAddress || userAddress}
      rate={rate}
      slippage={slippage}
      showMethod={showMethod}
      swapProvider={swapProvider}
      speedTier={showPriority ? speedTier : undefined}
      fee={fee}
      networkFee={networkFee}
      approvalFee={approvalFee}
    />
  )
}

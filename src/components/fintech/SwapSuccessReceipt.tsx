import React from 'react'
import { UnifiedSuccessReceipt } from './UnifiedSuccessReceipt'

export interface SwapSuccessReceiptProps {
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
  swapProvider?: string
  showMethod?: boolean
  showPriority?: boolean
}

export const SwapSuccessReceipt: React.FC<SwapSuccessReceiptProps> = ({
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
  swapProvider,
  showMethod = false,
  showPriority = false,
}) => {
  return (
    <UnifiedSuccessReceipt
      type="swap"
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
    />
  )
}

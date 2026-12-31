import React from 'react'
import { UnifiedSuccessReceipt } from './UnifiedSuccessReceipt'
import { TOKEN_ICON_MAP } from '../../config/tokenIcons'

export interface BridgeSuccessReceiptProps {
  amount: string
  sourceChain: string
  destChain: string
  sourceChainName: string
  destChainName: string
  sourceIconId: string
  destIconId: string
  recipient: string
  connectedAddress?: string
  userAddress?: string
  mode: 'direct' | 'gateway'
  pending?: boolean
  pendingStatusText?: string
  txHash?: string
  sourceTxHash?: string
  destTxHash?: string
  explorerUrl?: string
  sourceExplorerUrl?: string
  destExplorerUrl?: string
  platformFee?: string
  networkFee?: string
  gatewayFee?: string
  sourceFeeGasless?: boolean
  destinationFee?: string
  netReceived?: string
  tokenSymbol?: string
  tokenIcon?: string
  onBridgeAgain: () => void
  onClose?: () => void
  isInline?: boolean
  showMethod?: boolean
  surface?: 'light' | 'dark'
}

export const BridgeSuccessReceipt: React.FC<BridgeSuccessReceiptProps> = ({
  amount,
  sourceChain,
  destChain,
  sourceChainName,
  destChainName,
  sourceIconId,
  destIconId,
  recipient,
  connectedAddress,
  userAddress,
  mode,
  pending = false,
  pendingStatusText,
  txHash,
  sourceTxHash,
  destTxHash,
  explorerUrl,
  sourceExplorerUrl,
  destExplorerUrl,
  platformFee,
  networkFee,
  gatewayFee,
  sourceFeeGasless,
  destinationFee,
  netReceived,
  tokenSymbol = 'USDC',
  tokenIcon,
  onBridgeAgain,
  onClose,
  isInline = false,
  showMethod = false,
  surface = 'light',
}) => {
  return (
    <UnifiedSuccessReceipt
      surface={surface}
      type="bridge"
      title={pending ? 'Bridge Pending' : undefined}
      subtitle={pending ? 'The source transaction was submitted. Destination mint is not yet verified; no final delivery is claimed.' : undefined}
      status={pending ? 'pending' : 'success'}
      pendingStatusText={pendingStatusText}
      amount={amount}
      tokenSymbol={tokenSymbol}
      tokenIcon={tokenIcon || (tokenSymbol ? TOKEN_ICON_MAP[tokenSymbol] : TOKEN_ICON_MAP.USDC)}
      sourceChain={sourceChain}
      destChain={destChain}
      sourceChainName={sourceChainName}
      destChainName={destChainName}
      sourceIconId={sourceIconId}
      destIconId={destIconId}
      recipient={recipient}
      connectedAddress={connectedAddress || userAddress}
      mode={mode}
      showMethod={showMethod}
      txHash={txHash}
      sourceTxHash={sourceTxHash}
      destTxHash={destTxHash}
      explorerUrl={explorerUrl}
      sourceExplorerUrl={sourceExplorerUrl}
      destExplorerUrl={destExplorerUrl}
      platformFee={platformFee}
      networkFee={networkFee}
      gatewayFee={gatewayFee}
      sourceFeeGasless={sourceFeeGasless}
      destinationFee={destinationFee}
      netReceived={netReceived}
      onActionAgain={onBridgeAgain}
      onClose={onClose}
      isInline={isInline}
    />
  )
}

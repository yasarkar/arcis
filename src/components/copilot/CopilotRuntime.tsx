import { Suspense, type ComponentType } from 'react'
import CopilotRobotWidget from './CopilotRobotWidget'
import { useArcCopilot } from '../../hooks/useArcCopilot'
import { useNetworkMode } from '../../context/NetworkModeContext'
import { SectionErrorBoundary } from '../common/GlobalErrorBoundary'
import type { CopilotUcwHandlers } from '../../services/copilotExecutionService'
import type { TabNavigationOptions } from '../../types/marketplace'

export interface CopilotRuntimeProps {
  walletAddress: string
  connectedProvider: any
  activeAuthSource: 'passkey' | 'ucw' | 'evm' | null
  ucwAddress: string
  executeUcwTransfer?: CopilotUcwHandlers['executeUcwTransfer']
  executeUcwContract?: CopilotUcwHandlers['executeUcwContract']
  pollUcwChallengeTx?: CopilotUcwHandlers['pollChallengeTx']
  executeUcwSignTypedData?: CopilotUcwHandlers['signTypedData']
  onNavigateToTab: (tab: string, options?: TabNavigationOptions) => void
  DrawerComponent: ComponentType<any>
  surface?: 'light' | 'dark'
}

export default function CopilotRuntime({
  walletAddress,
  connectedProvider,
  activeAuthSource,
  ucwAddress,
  executeUcwTransfer,
  executeUcwContract,
  pollUcwChallengeTx,
  executeUcwSignTypedData,
  onNavigateToTab,
  DrawerComponent,
  surface = 'light',
}: CopilotRuntimeProps) {
  const { mode, setMode } = useNetworkMode()

  const copilot = useArcCopilot(
    walletAddress,
    connectedProvider,
    {
      authSource: activeAuthSource,
      executeUcwTransfer,
      executeUcwContract,
      signTypedData: executeUcwSignTypedData,
      pollChallengeTx: pollUcwChallengeTx,
    },
    true,
    mode,
    onNavigateToTab
  )

  return (
    <>
      <CopilotRobotWidget
        isOpen={copilot.isOpen}
        onClick={copilot.toggleOpen}
        isAnalyzing={copilot.isAnalyzing}
        surface={surface}
      />

      <SectionErrorBoundary title="Arco AI Copilot is temporarily unavailable">
        {copilot.isOpen && (
          <Suspense fallback={null}>
            <DrawerComponent
              isOpen={copilot.isOpen}
              onClose={() => copilot.setIsOpen(false)}
              messages={copilot.messages}
              currentSteps={copilot.currentSteps}
              isAnalyzing={copilot.isAnalyzing}
              sessionConfig={copilot.sessionConfig}
              walletAddress={walletAddress || ucwAddress}
              provider={connectedProvider}
              ucwHandlers={{
                executeUcwTransfer,
                executeUcwContract,
                pollChallengeTx: pollUcwChallengeTx,
                signTypedData: executeUcwSignTypedData,
                authSource: activeAuthSource,
              }}
              authSource={activeAuthSource}
              onSendMessage={copilot.executeQuery}
              onClearChat={copilot.clearChat}
              onActivateSession={copilot.activateSession}
              onRevokeSession={copilot.revokeSession}
              onToggleAutoExecute={copilot.toggleAutoExecute}
              onExecuteInline={copilot.executeInlineAction}
              canPayForCalls={copilot.canPayForCalls}
              networkMode={mode}
              onSwitchNetwork={setMode}
              onNavigateToTab={(tab: string, options?: TabNavigationOptions) => onNavigateToTab(tab as any, options)}
              surface={surface}
            />
          </Suspense>
        )}
      </SectionErrorBoundary>
    </>
  )
}

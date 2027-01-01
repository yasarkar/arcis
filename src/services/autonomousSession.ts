import type { PrivateKeyAccount } from 'viem/accounts'
import type { SessionKeyConfig, SessionScope } from '../types/sessionKey.js'
import { getEphemeralSessionAccount } from './sessionEnclaveService.js'

export type AutonomousSessionConfig = Pick<SessionKeyConfig, 'isActive'> &
  Partial<Pick<SessionKeyConfig, 'autoExecute' | 'sessionPublicKey' | 'expiresAt'>>

/**
 * The account that may sign without a wallet prompt, or null. It needs a running session
 * with Autonomous Mode switched on: while the switch is off, the connected wallet confirms every action.
 */
export function autonomousSessionAccount(
  config: AutonomousSessionConfig,
  walletAddress: string | undefined,
  scope: SessionScope = 'copilot'
): PrivateKeyAccount | null {
  if (!config.isActive || config.autoExecute !== true || !config.sessionPublicKey) return null
  if (config.expiresAt !== undefined && Date.now() > config.expiresAt) return null
  return getEphemeralSessionAccount(walletAddress, scope, config.sessionPublicKey)
}

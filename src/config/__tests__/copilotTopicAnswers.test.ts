import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { X402_PROTOCOL_FEE_LABEL, gatewayChainList, sendPlatformFeeLabel, servicePriceLabel } from '../copilotTopicAnswers'
import { ARC_SERVICES_REGISTRY } from '../servicesRegistry'

describe('Ask Arco facts have one source', () => {
  it('reads the x402 fee, prices and send fees from their owners', () => {
    expect(X402_PROTOCOL_FEE_LABEL).toBe('0.50%')
    for (const service of ARC_SERVICES_REGISTRY) expect(servicePriceLabel(service.id)).toBe(`$${service.pricing.priceUsdc}`)
    expect(servicePriceLabel('no-such-service')).not.toContain('$')
    expect(sendPlatformFeeLabel()).toContain('no platform fee')
  })

  it('lists the Gateway networks of the requested mode only', () => {
    expect(gatewayChainList('mainnet').names).not.toMatch(/Testnet|Sepolia|Devnet/)
    expect(gatewayChainList('testnet').names).toContain('Arc Testnet')
  })

  it('keeps typed vault and pool rates out of every Ask Arco source', () => {
    for (const path of [
      'api/_routes/copilot.ts', 'src/services/llmService.ts', 'src/utils/portfolioPrompt.ts', 'src/services/portfolioContextService.ts',
      'src/config/copilotTopicAnswers.ts', 'src/config/copilotTopicAnswersTr.ts', 'src/config/copilotRepliesTr.ts', 'src/config/copilotSlashCommands.ts', 'src/components/copilot/InlineActionCard.tsx',
      'src/services/copilot/copilotLpDepositAction.ts',
    ]) {
      expect(readFileSync(path, 'utf8'), path).not.toMatch(/8\.42|0\.0842|~8\.4%|pool\.apy/)
    }
  })
})

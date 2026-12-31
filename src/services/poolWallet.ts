import { hasMorphoConsent } from '../utils/morphoConsent'

/** Recheck the selected account and network on every wallet prompt, including SDK batches. */
export function poolWallet(provider: unknown, wallet: string, protocol: string) {
  const source = provider as { request: (params: { method: string; params?: unknown }) => Promise<unknown> }
  return new Proxy(source, {
    get(target, property) {
      if (property !== 'request') return Reflect.get(target, property, target)
      return async (params: { method: string; params?: unknown }) => {
        if (/^(eth_sendTransaction|eth_sign.*|personal_sign|wallet_sendCalls|wallet_sign.*)$/.test(params.method)) {
          const accounts = await target.request({ method: 'eth_accounts' }) as string[]
          const chain = await target.request({ method: 'eth_chainId' })
          if (accounts?.[0]?.toLowerCase() !== wallet.toLowerCase() || Number(chain) !== 5042) {
            throw new Error('Wallet or network changed. Review the action again.')
          }
          if (protocol.toUpperCase() === 'MORPHO' && !hasMorphoConsent(wallet)) {
            throw new Error('Accept the Morpho terms before signing.')
          }
        }
        return target.request(params)
      }
    },
  })
}

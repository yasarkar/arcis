const version = '2026-12-24.1'
export const disclaimer = 'https://morpho.org/disclaimers/'

function consentKey(wallet: string) {
  return `arcis:morpho:5042:${wallet.toLowerCase()}:${version}`
}

export function hasMorphoConsent(wallet: string) {
  if (!/^0x[0-9a-f]{40}$/i.test(wallet)) return false
  try {
    const record = JSON.parse(localStorage.getItem(consentKey(wallet)) ?? 'null')
    return record?.version === version && Number.isFinite(record.acceptedAt) && record.acceptedAt > 0
  } catch {
    return false
  }
}

export function acceptMorphoTerms(wallet: string) {
  if (!/^0x[0-9a-f]{40}$/i.test(wallet)) throw new Error('Connect your wallet to continue.')
  localStorage.setItem(consentKey(wallet), JSON.stringify({ version, acceptedAt: Date.now() }))
}


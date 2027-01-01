import type { SessionScope } from '../types/sessionKey.js'

/** Encrypted session keys: prefix, then scope, wallet and account address. */
export const SESSION_KEY_STORAGE_PREFIX = 'arcis_enclave_key_v3_'

/** Session records (budget, actions, expiry): prefix, then wallet. They hold no key material. */
export const SESSION_META_PREFIXES: Record<SessionScope, string> = {
  copilot: 'arcis_session_meta_v3_',
  marketplace: 'arcis_marketplace_session_v1_',
}

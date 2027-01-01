// src/services/ucwSessionClient.ts
//
// Browser side of the Circle UCW session: what this tab keeps, the httpOnly cookie behind /api/ucw,
// and signing out. Every sign-out covers both network modes, because a session left open in the other
// mode can still see that wallet and start a transaction from it.

import type { NetworkMode } from '../config/networks/networkRegistry';

export const UCW_MODES: readonly NetworkMode[] = ['testnet', 'mainnet'];

export function ucwStorageKey(
  baseKey: 'address' | 'encryption_key' | 'auth_method' | 'token_expires_at' | 'device_id' | 'oauth_dt' | 'oauth_dek' | 'logout_pending',
  mode: NetworkMode
): string {
  return mode === 'mainnet' ? `arc_ucw_mainnet_${baseKey}` : `arc_ucw_${baseKey}`;
}

export const ucwMemorySessions: Record<
  NetworkMode,
  { userToken: string; deviceToken: string; deviceEncryptionKey: string }
> = {
  testnet: { userToken: '', deviceToken: '', deviceEncryptionKey: '' },
  mainnet: { userToken: '', deviceToken: '', deviceEncryptionKey: '' },
};

/**
 * Stores the session in the API's mode-scoped httpOnly cookie and returns the address that Circle
 * reports for the token, or null when the session could not be stored. Never throws.
 */
export async function persistUcwSession(
  payload: { userToken: string; encryptionKey?: string },
  mode: NetworkMode
): Promise<string | null> {
  try {
    const res = await fetch('/api/ucw?action=establishSession', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, networkMode: mode }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success || typeof data.address !== 'string') return null;
    // A sign-out that ran meanwhile wins: this answer has just put the cookie back.
    if (!localStorage.getItem(ucwStorageKey('address', mode))) {
      await clearUcwSession(mode);
      return null;
    }
    return data.address;
  } catch {
    return null;
  }
}

/**
 * Removes the server-side cookie. True only when the server confirmed it. Until then a marker stays
 * in storage, so the next page load tries again instead of treating the user as signed out.
 */
export async function clearUcwSession(mode: NetworkMode, retryDelayMs = 400): Promise<boolean> {
  const marker = ucwStorageKey('logout_pending', mode);
  localStorage.setItem(marker, '1');
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch('/api/ucw?action=clearSession', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ networkMode: mode }),
        keepalive: true, // finishes also when the user closes the tab right after signing out
      });
      if (res.ok) {
        localStorage.removeItem(marker);
        return true;
      }
    } catch (err) {
      console.warn(`[Circle UCW] Sign-out attempt ${attempt} failed (${mode}):`, err);
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * retryDelayMs));
  }
  return false;
}

/** Removes the legacy credential keys an earlier build left in localStorage. */
export function purgeLegacyUcwCredentials(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('arc_ucw_user_token');
  localStorage.removeItem('arc_ucw_device_token');
  localStorage.removeItem('arc_ucw_device_encryption_key');
}

/** Forgets everything this browser keeps about the mode's session, except the device id. */
export function forgetUcwSession(mode: NetworkMode): void {
  ucwMemorySessions[mode] = { userToken: '', deviceToken: '', deviceEncryptionKey: '' };
  for (const key of ['address', 'encryption_key', 'auth_method', 'token_expires_at', 'oauth_dt', 'oauth_dek'] as const) {
    localStorage.removeItem(ucwStorageKey(key, mode));
  }
  try {
    sessionStorage.removeItem(ucwStorageKey('oauth_dt', mode));
    sessionStorage.removeItem(ucwStorageKey('oauth_dek', mode));
  } catch {
    // Storage can be blocked; the values are then not there either.
  }
  if (mode === 'testnet') purgeLegacyUcwCredentials();
}

/** Whether this tab may restore a UCW identity on load for `mode`. */
export function isStoredTokenValid(mode: NetworkMode): boolean {
  if (typeof window === 'undefined') return false;
  if (!localStorage.getItem(ucwStorageKey('address', mode))) return false;
  if (Date.now() > Number(localStorage.getItem(ucwStorageKey('token_expires_at', mode)) || 0)) {
    forgetUcwSession(mode);
    return false;
  }
  return true;
}

/** Signs out of both modes. True when the server confirmed that no session is left. */
export async function signOutOfUcw(retryDelayMs?: number): Promise<boolean> {
  // Local state first and synchronously: this also tells the other tabs (see watchUcwSignOut).
  for (const mode of UCW_MODES) forgetUcwSession(mode);
  const results = await Promise.all(UCW_MODES.map((mode) => clearUcwSession(mode, retryDelayMs)));
  return results.every(Boolean);
}

/** Repeats a sign-out that the server never confirmed. True when none is left. */
export async function finishPendingUcwSignOut(retryDelayMs?: number): Promise<boolean> {
  const pending = UCW_MODES.filter((mode) => localStorage.getItem(ucwStorageKey('logout_pending', mode)));
  const results = await Promise.all(pending.map((mode) => clearUcwSession(mode, retryDelayMs)));
  return results.every(Boolean);
}

export type RestoredUcwSession = { userToken: string; encryptionKey: string; address: string };

/**
 * Reads the session back from the cookie after a page load. The cookie must name the wallet this
 * browser signed in with: any other address means the cookie was replaced, so both are dropped.
 */
export async function restoreUcwSession(mode: NetworkMode): Promise<RestoredUcwSession | 'mismatch' | null> {
  if (!isStoredTokenValid(mode)) return null;
  const res = await fetch('/api/ucw?action=issueSessionToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ networkMode: mode }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success || typeof data.userToken !== 'string' || !data.userToken) return null;

  // Read again: another tab may have signed out while the request was running.
  const stored = localStorage.getItem(ucwStorageKey('address', mode));
  if (!stored) return null;
  if (typeof data.address !== 'string' || data.address.toLowerCase() !== stored.toLowerCase()) {
    forgetUcwSession(mode);
    await clearUcwSession(mode);
    return 'mismatch';
  }
  ucwMemorySessions[mode].userToken = data.userToken;
  return {
    userToken: data.userToken,
    encryptionKey: typeof data.encryptionKey === 'string' ? data.encryptionKey : '',
    address: data.address,
  };
}

/**
 * Calls `onSignedOut` when another tab signed out of a mode or signed in with a different wallet.
 * The `storage` event reaches every other tab of this origin, never the tab that made the change.
 */
export function watchUcwSignOut(onSignedOut: (mode: NetworkMode) => void): () => void {
  const onStorage = (event: StorageEvent) => {
    for (const mode of UCW_MODES) {
      const cleared = event.key === null; // localStorage.clear()
      const changed = event.key === ucwStorageKey('address', mode) && Boolean(event.oldValue) && event.newValue !== event.oldValue;
      if (!cleared && !changed) continue;
      ucwMemorySessions[mode] = { userToken: '', deviceToken: '', deviceEncryptionKey: '' };
      onSignedOut(mode);
    }
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

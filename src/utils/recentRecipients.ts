/**
 * Utility for persisting, managing, and filtering recently used / valid recipient addresses in localStorage.
 * Used across Send, Swap, and Bridge tabs with chain-family awareness.
 */

export type ChainFamily = 'evm' | 'solana' | 'injective' | 'all';

export interface SavedRecipient {
  address: string;
  chainFamily: 'evm' | 'solana' | 'injective';
  label?: string;
  lastUsedAt: number;
  useCount: number;
  sourceChain?: string;
}

export const RECENT_RECIPIENTS_STORAGE_KEY = 'arcis_recent_recipients';
export const RECENT_RECIPIENTS_UPDATED_EVENT = 'arcis_recipients_updated';
export const MAX_RECENT_RECIPIENTS = 12;
/** The wallet that took over the list from before lists were kept per wallet. */
export const RECENT_RECIPIENTS_MIGRATED_KEY = 'arcis_recent_recipients_moved_to';

/** The connected wallet, lower case; empty while none is connected. */
let activeOwner = '';

/** Each wallet has its own list. Without a wallet the unnamed list of the browser is used. */
function storageKey(owner: string = activeOwner): string {
  return owner ? `${RECENT_RECIPIENTS_STORAGE_KEY}:${owner.toLowerCase()}` : RECENT_RECIPIENTS_STORAGE_KEY;
}

/**
 * Sets whose list is read and written. `App` calls it for every change of the active wallet, so no reader has to
 * know the wallet. The old shared list goes to the first wallet that connects, once, and to no other one.
 */
export function setRecipientOwner(walletAddress?: string | null): void {
  const owner = walletAddress?.trim().toLowerCase() ?? '';
  if (owner === activeOwner) return;
  activeOwner = owner;
  if (typeof window === 'undefined' || !window.localStorage) return;
  if (owner) {
    try {
      if (!localStorage.getItem(RECENT_RECIPIENTS_MIGRATED_KEY)) {
        const shared = localStorage.getItem(RECENT_RECIPIENTS_STORAGE_KEY);
        if (shared && !localStorage.getItem(storageKey())) {
          localStorage.setItem(storageKey(), shared);
          localStorage.removeItem(RECENT_RECIPIENTS_STORAGE_KEY);
        }
        localStorage.setItem(RECENT_RECIPIENTS_MIGRATED_KEY, owner);
      }
    } catch (err) {
      // The shared list is removed only after its copy was stored, so nothing is lost; the next connection tries again.
      console.error('[recentRecipients] Error moving the shared list to the wallet:', err);
    }
  }
  if (typeof window.dispatchEvent === 'function') window.dispatchEvent(new Event(RECENT_RECIPIENTS_UPDATED_EVENT));
}

/**
 * Checks whether an address is the zero address or dead address.
 */
export function isZeroOrDeadAddress(addr?: string | null): boolean {
  if (!addr) return true;
  const lower = addr.trim().toLowerCase();
  return (
    lower === '0x0000000000000000000000000000000000000000' ||
    lower === '0x000000000000000000000000000000000000dead' ||
    /^0x0{38,40}$/i.test(lower)
  );
}

/**
 * Detects the chain family based on address structure.
 */
export function detectChainFamily(addr: string): 'evm' | 'solana' | 'injective' | null {
  const clean = addr.trim();
  if (/^0x[a-fA-F0-9]{40}$/.test(clean)) return 'evm';
  if (clean.startsWith('inj1') && clean.length >= 38) return 'injective';
  if (!clean.startsWith('0x') && clean.length >= 32 && clean.length <= 44 && /^[1-9A-HJ-NP-Za-km-z]+$/.test(clean)) {
    return 'solana';
  }
  return null;
}

/**
 * Checks whether two addresses are equivalent, honoring Solana case-sensitivity.
 */
export function areAddressesEqual(
  a: string,
  b: string,
  family?: 'evm' | 'solana' | 'injective' | null
): boolean {
  if (!a || !b) return false;
  const fam = family || detectChainFamily(a) || detectChainFamily(b);
  if (fam === 'solana') {
    return a.trim() === b.trim();
  }
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Retrieves the saved recipients of the active wallet from localStorage, filtered and sorted by lastUsedAt.
 */
export function getSavedRecipients(
  filterFamily: ChainFamily = 'all',
  excludeAddress?: string,
  /** Defaults to the active wallet. */
  owner?: string
): SavedRecipient[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return [];
  }
  try {
    const raw = localStorage.getItem(storageKey(owner));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const normExclude = excludeAddress?.trim().toLowerCase();

    return parsed
      .filter((item): item is SavedRecipient => {
        if (!item || typeof item.address !== 'string') return false;
        if (isZeroOrDeadAddress(item.address)) return false;
        if (normExclude && item.address.trim().toLowerCase() === normExclude) return false;

        const fam = item.chainFamily || detectChainFamily(item.address);
        if (!fam) return false;

        if (filterFamily !== 'all' && fam !== filterFamily) return false;
        return true;
      })
      .map((item) => ({
        ...item,
        chainFamily: item.chainFamily || detectChainFamily(item.address) || 'evm',
      }))
      .sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
  } catch (err) {
    console.error('[recentRecipients] Error reading from localStorage:', err);
    return [];
  }
}

/** The names of every list in this browser, whichever wallet owns it. Only for keeping them out of a request. */
export function getAllSavedLabels(): string[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  const labels = new Set<string>();
  try {
    const keys = new Set([storageKey(), RECENT_RECIPIENTS_STORAGE_KEY]);
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(`${RECENT_RECIPIENTS_STORAGE_KEY}:`)) keys.add(key);
    }
    for (const key of keys) {
      const entries: unknown = JSON.parse(localStorage.getItem(key) || '[]');
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) if (typeof entry?.label === 'string' && entry.label.trim()) labels.add(entry.label.trim());
    }
  } catch (err) {
    console.error('[recentRecipients] Error reading the saved names:', err);
  }
  return [...labels];
}

/**
 * Saves or updates a recipient in localStorage.
 * Updates lastUsedAt, increments useCount, deduplicates, and keeps the latest MAX_RECENT_RECIPIENTS unnamed ones.
 * A named recipient is a contact: it stays until the user removes it.
 */
export function saveRecipient(input: {
  address: string;
  chainFamily?: 'evm' | 'solana' | 'injective';
  label?: string;
  sourceChain?: string;
}): SavedRecipient[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return [];
  }
  const cleanAddress = input.address.trim();
  if (!cleanAddress || isZeroOrDeadAddress(cleanAddress)) {
    return getSavedRecipients();
  }

  const detectedFamily = input.chainFamily || detectChainFamily(cleanAddress);
  if (!detectedFamily) {
    return getSavedRecipients();
  }

  try {
    const all = getSavedRecipients('all');
    const existingIndex = all.findIndex((item) =>
      areAddressesEqual(item.address, cleanAddress, detectedFamily)
    );

    let updatedEntry: SavedRecipient;
    if (existingIndex >= 0) {
      const existing = all[existingIndex];
      updatedEntry = {
        ...existing,
        address: cleanAddress,
        chainFamily: detectedFamily,
        label: input.label?.trim() || existing.label,
        sourceChain: input.sourceChain || existing.sourceChain,
        lastUsedAt: Date.now(),
        useCount: (existing.useCount || 1) + 1,
      };
      all.splice(existingIndex, 1);
    } else {
      updatedEntry = {
        address: cleanAddress,
        chainFamily: detectedFamily,
        label: input.label?.trim(),
        sourceChain: input.sourceChain,
        lastUsedAt: Date.now(),
        useCount: 1,
      };
    }

    let unnamed = 0;
    const updated = [updatedEntry, ...all].filter((item) => item.label || ++unnamed <= MAX_RECENT_RECIPIENTS);
    localStorage.setItem(storageKey(), JSON.stringify(updated));

    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event(RECENT_RECIPIENTS_UPDATED_EVENT));
    }
    return updated;
  } catch (err) {
    console.error('[recentRecipients] Error saving to localStorage:', err);
    return getSavedRecipients();
  }
}

/**
 * Removes a specific recipient address from localStorage.
 */
export function removeSavedRecipient(address: string): SavedRecipient[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return [];
  }
  try {
    const all = getSavedRecipients('all');
    const filtered = all.filter(
      (item) => !areAddressesEqual(item.address, address, item.chainFamily)
    );
    localStorage.setItem(storageKey(), JSON.stringify(filtered));
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event(RECENT_RECIPIENTS_UPDATED_EVENT));
    }
    return filtered;
  } catch (err) {
    console.error('[recentRecipients] Error removing from localStorage:', err);
    return getSavedRecipients();
  }
}

/**
 * Clears the saved recipient addresses of the active wallet from localStorage.
 */
export function clearAllSavedRecipients(): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    localStorage.removeItem(storageKey());
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event(RECENT_RECIPIENTS_UPDATED_EVENT));
    }
  } catch (err) {
    console.error('[recentRecipients] Error clearing localStorage:', err);
  }
}

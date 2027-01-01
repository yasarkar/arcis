// Encrypts session keys at rest. The wrapping key is a non-extractable AES-GCM key that only IndexedDB
// holds, so a copy of localStorage, a backup or a synced profile does not give a usable session key.
// It does not protect against code that already runs on this origin: such code can use the key here.

const DATABASE = 'arcis_session_vault'
const STORE = 'wrapping_keys'
const KEY_ID = 'session-key-v1'

export interface SealedSecret {
  iv: string
  data: string
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0))

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available in this browser.'))
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('The session key vault could not be opened.'))
    request.onblocked = () => reject(new Error('The session key vault is blocked by another tab.'))
  })
}

/** Reads the wrapping key, or stores a new one. One transaction does both, so two tabs agree on one key. */
async function loadWrappingKey(): Promise<CryptoKey> {
  if (!globalThis.crypto?.subtle) throw new Error('This browser cannot encrypt session keys here.')
  const candidate = (await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])) as CryptoKey
  const database = await openDatabase()
  try {
    return await new Promise<CryptoKey>((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite')
      const store = transaction.objectStore(STORE)
      let key = candidate
      const existing = store.get(KEY_ID)
      existing.onsuccess = () => {
        if (existing.result) key = existing.result as CryptoKey
        else store.put(candidate, KEY_ID)
      }
      transaction.oncomplete = () => resolve(key)
      transaction.onerror = transaction.onabort = () =>
        reject(transaction.error ?? new Error('The session key vault could not be written.'))
    })
  } finally {
    database.close()
  }
}

let wrappingKey: Promise<CryptoKey> | undefined

function getWrappingKey(): Promise<CryptoKey> {
  wrappingKey ??= loadWrappingKey().catch((error) => {
    wrappingKey = undefined // A temporary failure must not last for the whole visit.
    throw error
  })
  return wrappingKey
}

/** `owner` names the wallet, scope and address; a record copied to another slot does not open. */
export async function sealSecret(secret: string, owner: string): Promise<SealedSecret> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(owner) },
    await getWrappingKey(),
    new TextEncoder().encode(secret)
  )
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) }
}

export async function openSecret(sealed: SealedSecret, owner: string): Promise<string> {
  const data = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(sealed.iv), additionalData: new TextEncoder().encode(owner) },
    await getWrappingKey(),
    fromBase64(sealed.data)
  )
  return new TextDecoder().decode(data)
}

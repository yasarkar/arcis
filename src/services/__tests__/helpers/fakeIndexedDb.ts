/** The few IndexedDB calls that sessionKeyVault makes, kept in memory; values are stored by reference. */
export function createFakeIndexedDb() {
  const values = new Map<string, unknown>()
  const later = (task: () => void) => setTimeout(task, 0)
  const database = {
    createObjectStore: () => undefined,
    close: () => undefined,
    transaction: () => {
      const transaction: any = {}
      transaction.objectStore = () => ({
        get: (id: string) => {
          const request: any = {}
          later(() => {
            request.result = values.get(id)
            request.onsuccess?.()
            later(() => transaction.oncomplete?.())
          })
          return request
        },
        put: (value: unknown, id: string) => void values.set(id, value),
      })
      return transaction
    },
  }
  return {
    values,
    open: () => {
      const request: any = { result: database }
      later(() => {
        request.onupgradeneeded?.()
        request.onsuccess?.()
      })
      return request
    },
  }
}

/** A Storage with the key(i)/length API that the session key scan needs. */
export function createMemoryStorage(data: Record<string, string> = {}): Storage {
  return {
    get length() {
      return Object.keys(data).length
    },
    key: (index: number) => Object.keys(data)[index] ?? null,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = String(value)
    },
    removeItem: (key: string) => {
      delete data[key]
    },
    clear: () => {
      for (const key of Object.keys(data)) delete data[key]
    },
  }
}

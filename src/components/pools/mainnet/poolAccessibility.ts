import { useId, useLayoutEffect, useRef, type KeyboardEvent } from 'react'

export function usePoolDialog(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(close)
  closeRef.current = close
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const previous = document.activeElement
    dialog.focus({ preventScroll: true })
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeRef.current()
      }
      if (event.key !== 'Tab') return
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href],textarea:not(:disabled),[tabindex="0"]'
      )).filter(item => item.tabIndex >= 0 && item.getClientRects().length && getComputedStyle(item).visibility === 'visible')
      const index = items.indexOf(document.activeElement as HTMLElement)
      if (index < 0 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
        event.preventDefault()
        const target = event.shiftKey ? items.at(-1) : items[0]
        if (target) target.focus()
        else dialog.focus()
      }
    }
    dialog.addEventListener('keydown', handleKey)
    return () => {
      dialog.removeEventListener('keydown', handleKey)
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [open])
  return { ref, tabIndex: -1 }
}

export function usePoolTabs(active: string) {
  const prefix = useId()
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'))
    const index = tabs.indexOf(event.target as HTMLButtonElement)
    if (index < 0) return
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[event.key]
    if (next == null) return
    event.preventDefault()
    const tab = tabs[(next + tabs.length) % tabs.length]
    tab.focus()
    tab.click()
  }
  return {
    onKeyDown,
    tab: (id: string) => ({
      id: prefix + '-tab-' + id, 'aria-controls': prefix + '-panel-' + id,
      'aria-selected': id === active, tabIndex: id === active ? 0 : -1,
    }),
    panel: (id: string) => ({
      role: 'tabpanel', id: prefix + '-panel-' + id, 'aria-labelledby': prefix + '-tab-' + id,
      hidden: id !== active, tabIndex: 0,
    }),
  }
}

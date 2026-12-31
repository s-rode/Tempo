import { useEffect, useState } from 'react'

/** The macOS login item; `enabled` is null until it was read. */
export function useOpenAtLogin() {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  useEffect(() => {
    let cancelled = false
    // Login items can also be changed in System Settings, so read again on return.
    const refresh = () =>
      void window.api?.getOpenAtLogin().then(
        (value) => {
          if (!cancelled) setEnabled(value)
        },
        () => {}
      )
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      cancelled = true
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const change = (next: boolean) => {
    const previous = enabled
    setEnabled(next)
    void window.api.setOpenAtLogin(next).then(setEnabled, () => setEnabled(previous))
  }
  return { enabled, change }
}

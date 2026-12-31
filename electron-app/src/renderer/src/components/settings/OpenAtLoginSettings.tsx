import { useEffect, useState } from 'react'
import { Switch } from '../ui/switch'
import { SettingsRow } from './SettingsLayout'

export function OpenAtLoginSettings() {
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
  return (
    <SettingsRow
      title="Open Tempo at login"
      htmlFor="open-at-login"
      description="Starts Tempo when you log in to this Mac."
      control={
        <Switch
          id="open-at-login"
          size="sm"
          checked={enabled === true}
          disabled={enabled === null}
          onCheckedChange={change}
        />
      }
    />
  )
}

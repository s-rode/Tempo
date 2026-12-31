import { useOpenAtLogin } from '../../hooks/useOpenAtLogin'
import { Switch } from '../ui/switch'
import { SettingsRow } from './SettingsLayout'

export function OpenAtLoginSettings() {
  const { enabled, change } = useOpenAtLogin()
  return (
    <SettingsRow
      title="Open Tempo at login"
      htmlFor="open-at-login"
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

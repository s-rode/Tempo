import { useEffect, useState } from 'react'
import { DEFAULT_POMODORO_SETTINGS, resolvePomodoroSettings, type PomodoroSettings } from 'shared'
import { useAuth } from '../../contexts/AuthContext'
import { trpc } from '../../utils/trpc'
import { SettingsRow, SettingsSection } from './SettingsLayout'

const CHOICES: Record<keyof PomodoroSettings, number[]> = {
  workMinutes: [15, 20, 25, 30, 40, 45, 50, 60, 75, 90],
  shortBreakMinutes: [3, 5, 10, 15],
  longBreakMinutes: [15, 20, 25, 30, 45, 60],
  blocksBeforeLongBreak: [2, 3, 4, 5, 6]
}

const ROWS: Array<{ key: keyof PomodoroSettings; title: string; description: string; unit: string }> = [
  { key: 'workMinutes', title: 'Focus', description: 'Length of one work block.', unit: 'min' },
  { key: 'shortBreakMinutes', title: 'Short break', description: 'Between work blocks.', unit: 'min' },
  { key: 'longBreakMinutes', title: 'Long break', description: 'After the last block of a cycle.', unit: 'min' },
  {
    key: 'blocksBeforeLongBreak',
    title: 'Blocks per cycle',
    description: 'Work blocks before the long break.',
    unit: 'blocks'
  }
]

/** Lengths of a Pomodoro cycle. A running Pomodoro keeps the lengths it started with. */
export function PomodoroSettingsSection() {
  const { token } = useAuth()
  const utils = trpc.useContext()
  const { data: settings } = trpc.user.getElectronAppSettings.useQuery(
    { token: token || '' },
    { enabled: !!token }
  )
  const update = trpc.user.updateElectronAppSettings.useMutation({
    onSuccess: () => void utils.user.getElectronAppSettings.invalidate()
  })
  const [lengths, setLengths] = useState<PomodoroSettings>(DEFAULT_POMODORO_SETTINGS)

  useEffect(() => {
    setLengths(resolvePomodoroSettings(settings?.pomodoro))
  }, [settings?.pomodoro])

  if (!token) return null
  const change = (key: keyof PomodoroSettings, value: number) => {
    const next = resolvePomodoroSettings({ ...lengths, [key]: value })
    setLengths(next)
    utils.user.getElectronAppSettings.setData({ token }, (current) =>
      current ? { ...current, pomodoro: next } : current
    )
    update.mutate({ token, pomodoro: next })
  }

  return (
    <SettingsSection
      title="Pomodoro"
      description="Breaks and blocks start when you start them."
      footer="Changes apply to the next Pomodoro you start."
    >
      {ROWS.map((row) => {
        const value = lengths[row.key]
        const options = CHOICES[row.key].includes(value)
          ? CHOICES[row.key]
          : [...CHOICES[row.key], value].sort((a, b) => a - b)
        const id = `pomodoro-${row.key}`
        return (
          <SettingsRow
            key={row.key}
            title={row.title}
            htmlFor={id}
            description={row.description}
            control={
              <select
                id={id}
                className="tempo-pref-select"
                value={value}
                onChange={(event) => change(row.key, Number(event.target.value))}
              >
                {options.map((option) => (
                  <option key={option} value={option}>
                    {option} {row.unit}
                  </option>
                ))}
              </select>
            }
          />
        )
      })}
    </SettingsSection>
  )
}

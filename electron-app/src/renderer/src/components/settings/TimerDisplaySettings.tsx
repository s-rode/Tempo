import { useEffect, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { trpc } from '../../utils/trpc'
import { Button } from '../ui/button'
import { Switch } from '../ui/switch'
import { SettingsRow, SettingsSection, SettingsSegmented } from './SettingsLayout'

type TimerMode = 'streak' | 'workday'
type NotchStyle = 'light' | 'dark' | 'classic'
type FocusRing = 'share' | 'daily_goal'
type ToggleKey = 'animateNotchTimerDigits' | 'notchTimerShowSeconds'

const MODES: ReadonlyArray<{ value: TimerMode; label: string }> = [
  { value: 'streak', label: 'Current streak' },
  { value: 'workday', label: 'Workday totals' }
]

const STYLES: ReadonlyArray<{ value: NotchStyle; label: string }> = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'classic', label: 'Classic' }
]

const STYLE_DESCRIPTIONS: Record<NotchStyle, string> = {
  light: 'Ring and time in the menu bar.',
  dark: 'Ring and time in a black capsule.',
  classic: 'Black pills with coloured dots.'
}

const FOCUS_RINGS: ReadonlyArray<{ value: FocusRing; label: string }> = [
  { value: 'share', label: 'Share' },
  { value: 'daily_goal', label: 'Daily goal' }
]

const FOCUS_RING_DESCRIPTIONS: Record<FocusRing, string> = {
  share: 'Focused share of your tracked time.',
  daily_goal: 'Progress towards your daily goal.'
}

const GOAL_HOURS = [2, 3, 4, 5, 6, 7, 8, 9, 10]

const isNotchStyle = (value: unknown): value is NotchStyle =>
  value === 'light' || value === 'dark' || value === 'classic'

const MODE_DESCRIPTIONS: Record<TimerMode, string> = {
  streak: 'Resets after one minute of distraction.',
  workday: 'Totals since 06:00.'
}

export function TimerDisplaySettings() {
  const { token } = useAuth()
  const utils = trpc.useContext()
  const { data: settings } = trpc.user.getElectronAppSettings.useQuery(
    { token: token || '' },
    { enabled: !!token }
  )
  const update = trpc.user.updateElectronAppSettings.useMutation({
    onSuccess: () => utils.user.getElectronAppSettings.invalidate()
  })
  const [mode, setMode] = useState<TimerMode>('streak')
  const [style, setStyle] = useState<NotchStyle>('light')
  const [focusRing, setFocusRing] = useState<FocusRing>('share')
  const [goalMinutes, setGoalMinutes] = useState(360)
  const [animateDigits, setAnimateDigits] = useState(false)
  const [showSeconds, setShowSeconds] = useState(true)
  useEffect(() => {
    if (settings?.notchTimerMode === 'streak' || settings?.notchTimerMode === 'workday')
      setMode(settings.notchTimerMode)
  }, [settings?.notchTimerMode])
  useEffect(() => {
    if (isNotchStyle(settings?.notchStyle)) setStyle(settings.notchStyle)
  }, [settings?.notchStyle])
  useEffect(() => {
    if (settings?.notchFocusRing === 'share' || settings?.notchFocusRing === 'daily_goal')
      setFocusRing(settings.notchFocusRing)
  }, [settings?.notchFocusRing])
  useEffect(() => {
    if (typeof settings?.dailyFocusGoalMinutes === 'number') setGoalMinutes(settings.dailyFocusGoalMinutes)
  }, [settings?.dailyFocusGoalMinutes])
  useEffect(() => {
    setAnimateDigits(settings?.animateNotchTimerDigits === true)
  }, [settings?.animateNotchTimerDigits])
  useEffect(() => {
    setShowSeconds(settings?.notchTimerShowSeconds !== false)
  }, [settings?.notchTimerShowSeconds])
  if (!token) return null

  const changeMode = (next: TimerMode) => {
    setMode(next)
    update.mutate({ token, notchTimerMode: next })
  }
  const changeStyle = (next: NotchStyle) => {
    const previous = style
    setStyle(next)
    utils.user.getElectronAppSettings.setData({ token }, (current) =>
      current ? { ...current, notchStyle: next } : current
    )
    update.mutate(
      { token, notchStyle: next },
      {
        onError: () => {
          setStyle(previous)
          utils.user.getElectronAppSettings.setData({ token }, (current) =>
            current ? { ...current, notchStyle: previous } : current
          )
        }
      }
    )
  }
  const changeFocusRing = (next: FocusRing) => {
    setFocusRing(next)
    utils.user.getElectronAppSettings.setData({ token }, (current) =>
      current ? { ...current, notchFocusRing: next } : current
    )
    update.mutate({ token, notchFocusRing: next })
  }
  const changeGoal = (minutes: number) => {
    setGoalMinutes(minutes)
    utils.user.getElectronAppSettings.setData({ token }, (current) =>
      current ? { ...current, dailyFocusGoalMinutes: minutes } : current
    )
    update.mutate({ token, dailyFocusGoalMinutes: minutes })
  }
  const goalOptions = GOAL_HOURS.map((hours) => hours * 60).includes(goalMinutes)
    ? GOAL_HOURS.map((hours) => hours * 60)
    : [...GOAL_HOURS.map((hours) => hours * 60), goalMinutes].sort((a, b) => a - b)
  const changeToggle = (key: ToggleKey, next: boolean, setLocal: (value: boolean) => void) => {
    const previous = !next
    setLocal(next)
    utils.user.getElectronAppSettings.setData({ token }, (current) =>
      current ? { ...current, [key]: next } : current
    )
    update.mutate(
      { token, [key]: next },
      {
        onError: () => {
          setLocal(previous)
          utils.user.getElectronAppSettings.setData({ token }, (current) =>
            current ? { ...current, [key]: previous } : current
          )
        }
      }
    )
  }

  return (
    <SettingsSection title="Notch timers">
      <SettingsRow
        title="Style"
        description={STYLE_DESCRIPTIONS[style]}
        control={
          <SettingsSegmented
            aria-label="How the notch timers look"
            value={style}
            options={STYLES}
            onChange={changeStyle}
          />
        }
      />
      <SettingsRow
        title="Counters show"
        description={MODE_DESCRIPTIONS[mode]}
        control={
          <SettingsSegmented
            aria-label="What the notch counters show"
            value={mode}
            options={MODES}
            onChange={changeMode}
          />
        }
      />
      {style !== 'classic' && (
        <SettingsRow
          title="Focus ring shows"
          description={FOCUS_RING_DESCRIPTIONS[focusRing]}
          control={
            <SettingsSegmented
              aria-label="What the focus ring shows"
              value={focusRing}
              options={FOCUS_RINGS}
              onChange={changeFocusRing}
            />
          }
        />
      )}
      {style !== 'classic' && focusRing === 'daily_goal' && (
        <SettingsRow
          title="Daily focus goal"
          htmlFor="daily-focus-goal"
          control={
            <select
              id="daily-focus-goal"
              className="tempo-pref-select"
              value={goalMinutes}
              onChange={(event) => changeGoal(Number(event.target.value))}
            >
              {goalOptions.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {Number.isInteger(minutes / 60) ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`}
                </option>
              ))}
            </select>
          }
        />
      )}
      {mode === 'workday' && (
        <SettingsRow
          title="Workday counters"
          description="Start again from zero. Your history is kept."
          control={
            <Button
              variant="glass"
              size="compact"
              disabled={update.isLoading}
              onClick={() => {
                if (
                  window.confirm(
                    'Reset the visible workday counters? Activity history will be kept.'
                  )
                )
                  update.mutate({ token, resetWorkdayTimer: true })
              }}
            >
              Reset…
            </Button>
          }
        />
      )}
      <SettingsRow
        title="Show seconds"
        htmlFor="show-notch-timer-seconds"
        control={
          <Switch
            id="show-notch-timer-seconds"
            size="sm"
            checked={showSeconds}
            disabled={update.isLoading}
            onCheckedChange={(next) => changeToggle('notchTimerShowSeconds', next, setShowSeconds)}
          />
        }
      />
      <SettingsRow
        title="Animate digits"
        htmlFor="animate-notch-timer-digits"
        description="Uses a little more energy."
        control={
          <Switch
            id="animate-notch-timer-digits"
            size="sm"
            checked={animateDigits}
            disabled={update.isLoading}
            onCheckedChange={(next) =>
              changeToggle('animateNotchTimerDigits', next, setAnimateDigits)
            }
          />
        }
      />
    </SettingsSection>
  )
}

/** Lengths of a Pomodoro cycle, chosen in Settings. */
export interface PomodoroSettings {
  workMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  /** Work blocks in one cycle; the long break follows the last one. */
  blocksBeforeLongBreak: number;
}

export const DEFAULT_POMODORO_SETTINGS: PomodoroSettings = {
  workMinutes: 30,
  shortBreakMinutes: 5,
  longBreakMinutes: 30,
  blocksBeforeLongBreak: 4,
};

export const POMODORO_LIMITS: Record<keyof PomodoroSettings, { min: number; max: number }> = {
  workMinutes: { min: 5, max: 120 },
  shortBreakMinutes: { min: 1, max: 30 },
  longBreakMinutes: { min: 5, max: 60 },
  blocksBeforeLongBreak: { min: 2, max: 8 },
};

/** Fills gaps with the defaults and keeps every value whole and within its limits. */
export function resolvePomodoroSettings(
  value?: Partial<PomodoroSettings> | null
): PomodoroSettings {
  const resolved = { ...DEFAULT_POMODORO_SETTINGS };
  for (const key of Object.keys(POMODORO_LIMITS) as Array<keyof PomodoroSettings>) {
    const raw = value?.[key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const { min, max } = POMODORO_LIMITS[key];
    resolved[key] = Math.min(max, Math.max(min, Math.round(raw)));
  }
  return resolved;
}

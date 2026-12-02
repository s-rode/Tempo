export interface DistractionSoundPermit {
  allowed: boolean;
  retryAfterMs: number;
}

export const DISTRACTION_SOUNDS = [
  { id: 'pop', name: 'Pop', description: 'Soft, rounded tap' },
  { id: 'tink', name: 'Tink', description: 'Light, bright tick' },
  { id: 'purr', name: 'Purr', description: 'Gentle flutter' },
  { id: 'glass', name: 'Glass', description: 'Clear glass chime' },
  { id: 'ping', name: 'Ping', description: 'Bright bell' },
  { id: 'submarine', name: 'Submarine', description: 'Low, rounded tone' },
] as const;

export type DistractionSoundId = (typeof DISTRACTION_SOUNDS)[number]['id'];
export const DEFAULT_DISTRACTION_SOUND: DistractionSoundId = 'pop';

export function resolveDistractionSound(value: unknown) {
  return DISTRACTION_SOUNDS.find((sound) => sound.id === value) || DISTRACTION_SOUNDS[0];
}

export function clampDistractionSoundInterval(value: number): number {
  return Number.isFinite(value) ? Math.max(5_000, Math.min(300_000, Math.round(value))) : 30_000;
}

/**
 * How long a continuous distraction may run before Tempo pulls the user back:
 * the nudge sound changes and the notch opens with the current task.
 * 0 turns the escalation off.
 */
export const PULL_BACK_DELAYS = [30, 60, 120, 180, 300] as const;
export const DEFAULT_PULL_BACK_AFTER_SECONDS = 60;

export function resolvePullBackAfterMs(seconds: unknown): number | null {
  const value = typeof seconds === 'number' ? seconds : DEFAULT_PULL_BACK_AFTER_SECONDS;
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.max(15, Math.min(600, Math.round(value))) * 1000;
}

/**
 * 0 is the user's chosen sound; 1 starts halfway to the pull-back, 2 at the
 * pull-back itself and 3 once the distraction has lasted twice as long.
 */
export type DistractionEscalationStage = 0 | 1 | 2 | 3;

export function distractionEscalationStage(
  elapsedMs: number | null | undefined,
  pullBackAfterMs: number | null | undefined
): DistractionEscalationStage {
  if (!pullBackAfterMs || elapsedMs === null || elapsedMs === undefined || !(elapsedMs >= 0)) return 0;
  if (elapsedMs >= pullBackAfterMs * 2) return 3;
  if (elapsedMs >= pullBackAfterMs) return 2;
  if (elapsedMs >= pullBackAfterMs / 2) return 1;
  return 0;
}

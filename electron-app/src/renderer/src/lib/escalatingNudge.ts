import type { DistractionEscalationStage } from 'shared'

/** One playback of the chosen sound inside an escalated nudge. */
export interface NudgeNote {
  /** Seconds after the nudge starts. */
  atSeconds: number
  /** Playback rate; above 1 raises the pitch. */
  rate: number
  /** Linear gain before the limiter. */
  gain: number
}

const semitones = (steps: number) => 2 ** (steps / 12)

/**
 * The longer a distraction lasts, the more the familiar sound changes, so it
 * is noticed again instead of fading into the background. It changes mostly
 * in pitch and shape (a rising two- or three-note figure). Loudness grows by
 * at most about 2 dB and a limiter keeps every peak below full scale.
 */
export const MAX_NUDGE_GAIN = 1.25

export function escalatedNudgeNotes(stage: DistractionEscalationStage): NudgeNote[] {
  switch (stage) {
    case 0:
      return [{ atSeconds: 0, rate: 1, gain: 1 }]
    case 1:
      return [
        { atSeconds: 0, rate: 1, gain: 1 },
        { atSeconds: 0.16, rate: semitones(5), gain: 0.95 }
      ]
    case 2:
      return [
        { atSeconds: 0, rate: 1, gain: 1.1 },
        { atSeconds: 0.15, rate: semitones(4), gain: 1.1 },
        { atSeconds: 0.3, rate: semitones(7), gain: 1.15 }
      ]
    case 3:
      return [
        { atSeconds: 0, rate: semitones(4), gain: 1.2 },
        { atSeconds: 0.13, rate: semitones(7), gain: 1.2 },
        { atSeconds: 0.26, rate: semitones(12), gain: MAX_NUDGE_GAIN },
        { atSeconds: 0.52, rate: semitones(12), gain: MAX_NUDGE_GAIN }
      ]
  }
}

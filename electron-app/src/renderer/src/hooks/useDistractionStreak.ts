import { useEffect, useRef, useState } from 'react'
import { DistractionStreak, type DistractionStreakState } from '../lib/distractionStreak'

/** Start of the current continuous distraction, or null when there is none. */
export function useDistractionStreak(state: DistractionStreakState): number | null {
  const streak = useRef(new DistractionStreak())
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null)
  useEffect(() => {
    setStartedAtMs(streak.current.update(state, Date.now()))
  }, [state])
  return startedAtMs
}

import { useEffect, useRef, useState } from 'react'
import type { Category } from 'shared'
import { distractionEscalationStage, resolveDistractionSound } from 'shared'
import { useAuth } from '../contexts/AuthContext'
import { trpc } from '../utils/trpc'
import {
  canPlayDistractionSound,
  DistractionSoundScheduler
} from '../lib/distractionSoundScheduler'
import { NudgePlayer } from '../lib/nudgePlayer'

export function useDistractionSound(
  categoryDetails: Category | null | undefined,
  trackingActive = true,
  classificationStatus?: string,
  /** Start of the current continuous distraction, for the escalating sound. */
  streakStartedAtMs: number | null = null,
  /** Pull-back delay; null keeps the plain sound. */
  pullBackAfterMs: number | null = null
) {
  const { token } = useAuth()
  const { data: settings } = trpc.user.getElectronAppSettings.useQuery(
    { token: token || '' },
    { enabled: !!token }
  )
  const [loaded, setLoaded] = useState<{ id: string; player: NudgePlayer } | null>(null)
  const sound = resolveDistractionSound(settings?.distractionSound).id
  const player = loaded?.id === sound ? loaded.player : null
  // Read at play time, so a growing streak never restarts the schedule.
  const escalation = useRef({ streakStartedAtMs, pullBackAfterMs })
  escalation.current = { streakStartedAtMs, pullBackAfterMs }
  const scheduler = useRef<DistractionSoundScheduler | null>(null)
  const eligible = canPlayDistractionSound(
    settings?.playDistractionSound === true,
    trackingActive,
    categoryDetails?.isProductive,
    classificationStatus
  )
  const intervalMs = (settings?.distractionSoundInterval ?? 30) * 1000

  useEffect(() => {
    if (!eligible || player) return
    let cancelled = false
    void window.api
      .getAudioDataUrl(sound)
      .then((url) => {
        if (url && !cancelled) setLoaded({ id: sound, player: new NudgePlayer(url, new Audio(url)) })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [eligible, player, sound])

  useEffect(() => {
    if (!player) return
    const current = new DistractionSoundScheduler(
      (interval) => window.api.claimDistractionSound(interval),
      () => {
        const { streakStartedAtMs, pullBackAfterMs } = escalation.current
        const elapsedMs = streakStartedAtMs === null ? null : Date.now() - streakStartedAtMs
        void player.play(distractionEscalationStage(elapsedMs, pullBackAfterMs))
      }
    )
    scheduler.current = current
    return () => {
      current.dispose()
      player.dispose()
      scheduler.current = null
    }
  }, [player])

  useEffect(() => {
    scheduler.current?.update(eligible, intervalMs)
    if (!eligible && player) player.stop()
  }, [eligible, intervalMs, player])
}

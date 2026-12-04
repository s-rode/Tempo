import type { DistractionEscalationStage } from 'shared'
import { escalatedNudgeNotes } from './escalatingNudge'

export function dataUrlToArrayBuffer(url: string): ArrayBuffer {
  const comma = url.indexOf(',')
  if (!url.startsWith('data:') || comma < 0 || !url.slice(0, comma).endsWith(';base64')) {
    throw new Error('Expected a base64 data URL')
  }
  const binary = atob(url.slice(comma + 1))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes.buffer
}

/**
 * Plays the chosen Mac sound as an escalated nudge through Web Audio, which can
 * shift its pitch and layer it. Falls back to the plain sound if Web Audio is
 * unavailable. The audio context is suspended between nudges so it does not
 * keep the audio hardware awake.
 */
export class NudgePlayer {
  private context: AudioContext | null = null
  private buffer: Promise<AudioBuffer> | null = null
  private sources = new Set<AudioBufferSourceNode>()
  private suspendTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private url: string,
    private fallback: HTMLAudioElement
  ) {}

  async play(stage: DistractionEscalationStage): Promise<void> {
    try {
      const context = (this.context ??= new AudioContext())
      if (context.state === 'suspended') await context.resume()
      const buffer = await this.decode(context)
      this.cancelSuspend()

      // A hard limiter just below full scale: the louder stages may never clip.
      const limiter = context.createDynamicsCompressor()
      limiter.threshold.value = -3
      limiter.knee.value = 0
      limiter.ratio.value = 20
      limiter.attack.value = 0.002
      limiter.release.value = 0.15
      limiter.connect(context.destination)

      const startAt = context.currentTime + 0.02
      let endsAt = startAt
      for (const note of escalatedNudgeNotes(stage)) {
        const source = context.createBufferSource()
        source.buffer = buffer
        source.playbackRate.value = note.rate
        const gain = context.createGain()
        gain.gain.value = note.gain
        source.connect(gain).connect(limiter)
        source.onended = () => this.sources.delete(source)
        this.sources.add(source)
        source.start(startAt + note.atSeconds)
        endsAt = Math.max(endsAt, startAt + note.atSeconds + buffer.duration / note.rate)
      }
      this.suspendTimer = setTimeout(
        () => {
          this.suspendTimer = null
          void context.suspend().catch(() => {})
        },
        (endsAt - context.currentTime) * 1000 + 500
      )
    } catch {
      this.fallback.currentTime = 0
      void this.fallback.play().catch(() => {})
    }
  }

  stop(): void {
    for (const source of this.sources) {
      try {
        source.stop()
      } catch {
        // Already ended.
      }
    }
    this.sources.clear()
    this.fallback.pause()
    this.fallback.currentTime = 0
  }

  dispose(): void {
    this.stop()
    this.cancelSuspend()
    void this.context?.close().catch(() => {})
    this.context = null
    this.buffer = null
  }

  private decode(context: AudioContext): Promise<AudioBuffer> {
    if (!this.buffer) {
      // Decode the data URL directly: the renderer's CSP blocks fetch() of data: URLs.
      this.buffer = Promise.resolve()
        .then(() => context.decodeAudioData(dataUrlToArrayBuffer(this.url)))
      this.buffer.catch(() => {
        this.buffer = null
      })
    }
    return this.buffer
  }

  private cancelSuspend(): void {
    if (this.suspendTimer !== null) clearTimeout(this.suspendTimer)
    this.suspendTimer = null
  }
}

/** Drawn entries snap to this grid, like events in Calendar. */
export const ENTRY_STEP_MS = 5 * 60 * 1000
/** A drag shorter than this is a click, not an entry. */
export const MIN_ENTRY_MS = ENTRY_STEP_MS

export const snapToStep = (ms: number) => Math.round(ms / ENTRY_STEP_MS) * ENTRY_STEP_MS

/**
 * The span a drag covers: from where it started to where the pointer is,
 * on the five-minute grid, never before `minMs` and never after `limitMs`
 * (now, since only time that has passed can be added).
 */
export const entryDraftFromDrag = (
  anchorMs: number,
  pointerMs: number,
  minMs: number,
  limitMs: number
): { startMs: number; endMs: number } => {
  const pointer = snapToStep(pointerMs)
  const [startMs, endMs] =
    pointer >= anchorMs
      ? [anchorMs, Math.max(anchorMs + ENTRY_STEP_MS, pointer)]
      : [pointer, anchorMs]
  return { startMs: Math.max(minMs, startMs), endMs: Math.min(limitMs, endMs) }
}

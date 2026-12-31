import {
  adherenceFor,
  focusGoalCandidates,
  TIMELINE_GAP_MS,
  type ActivitySessionBlock,
  type FocusGoalAdherence,
  type FocusTimelineRun
} from './activitySessions'

export type DayCalendarState = 'focused' | 'distracted' | 'uncertain'

/** A stretch of one activity inside a block, in time order. */
export interface DayCalendarActivity {
  startMs: number
  endMs: number
  durationMs: number
  label: string
  appName: string
  state: DayCalendarState
  visits: number
  session: ActivitySessionBlock
  /** Every stretch merged into this line, so it can be deleted as a whole. */
  sessions: ActivitySessionBlock[]
}

export interface DayCalendarSegment {
  startMs: number
  endMs: number
  state: DayCalendarState
}

/**
 * One block of the Timeline calendar.  A `focus` block is a focus session the
 * person started, titled with its goal, and holds everything that happened
 * while it ran, distractions included.  A `free` block is tracked time with no
 * session running; it is never split by app switches, only by an idle gap or
 * a focus session.  An `entry` block is time added in hindsight (a calendar
 * event counted as work or distraction, or a block drawn by hand) outside
 * any focus session.
 */
export interface DayCalendarBlock {
  id: string
  kind: 'focus' | 'free' | 'entry'
  /** The time entry an `entry` block stands for. */
  timeEntryId?: string
  title: string
  startMs: number
  endMs: number
  focusedMs: number
  distractedMs: number
  uncertainMs: number
  segments: DayCalendarSegment[]
  activities: DayCalendarActivity[]
  sessions: ActivitySessionBlock[]
  /** True when this block continues an earlier block of the same session after a long break or a pause. */
  continued?: boolean
  /** The deliberate pause right before this block, when the session was paused and resumed. */
  pauseBefore?: { startMs: number; endMs: number }
  focus?: {
    goal: string
    kind: 'custom' | 'pomodoro'
    taskId?: string
    runIds: string[]
    adherence: FocusGoalAdherence
    adherenceLabel: string
  }
}

interface Piece {
  startMs: number
  endMs: number
  durationMs: number
  state: DayCalendarState
  session: ActivitySessionBlock
}

interface FocusInterval {
  startMs: number
  endMs: number
  goal: string
  kind: 'custom' | 'pomodoro'
  taskId?: string
  runIds: string[]
  pauseBefore?: { startMs: number; endMs: number }
}

// A free stretch shorter than this, next to a focus session, is the hand-over
// before or after the timer rather than time of its own.
const FREE_BLOCK_MIN_MS = 2 * 60 * 1000
// Activity pieces closer than this read as one continuous stripe.
const SEGMENT_JOIN_MS = 30 * 1000
// A session the Mac slept or sat idle through for longer than this is drawn
// as two blocks with the same title, so the break is visible.
export const SESSION_BREAK_MS = 10 * 60 * 1000
// A pause shorter than this is not drawn: the session block simply continues.
export const PAUSE_SPLIT_MS = 60 * 1000

/** The time entry a session stands for, when it was added in hindsight. */
export const timeEntryIdOf = (session: ActivitySessionBlock): string | null =>
  session.sourceBlocks.find((block) => block.originalEvent?.timeEntryId)?.originalEvent
    .timeEntryId ?? null

const stateOf = (session: ActivitySessionBlock): DayCalendarState =>
  session.isProductive === true
    ? 'focused'
    : session.isProductive === false
      ? 'distracted'
      : 'uncertain'

const activityLabel = (session: ActivitySessionBlock) =>
  (session.isProductive === false ? session.title?.trim() : '') || session.label

const focusIntervals = (runs: FocusTimelineRun[], nowMs: number): FocusInterval[] => {
  const intervals: FocusInterval[] = []
  const candidates = focusGoalCandidates(runs, nowMs).sort(
    (left, right) => +left.startTime - +right.startTime
  )
  for (const candidate of candidates) {
    const previous = intervals[intervals.length - 1]
    const startMs = +candidate.startTime
    const endMs = Math.min(+candidate.endTime, nowMs)
    if (endMs <= startMs) continue
    // The same goal continued, through a queue switch, a resumed run or a
    // short break, stays one session block. A pause the person chose is
    // shown, so the time after it is a block of its own.
    const pausedBeforeMs =
      (candidate.pausedBeforeMs || 0) >= PAUSE_SPLIT_MS ? candidate.pausedBeforeMs || 0 : 0
    if (
      !pausedBeforeMs &&
      previous &&
      previous.goal.toLowerCase() === candidate.goal.toLowerCase() &&
      startMs - previous.endMs < TIMELINE_GAP_MS
    ) {
      previous.endMs = Math.max(previous.endMs, endMs)
      if (!previous.runIds.includes(candidate.runId)) previous.runIds.push(candidate.runId)
      continue
    }
    if (previous && startMs < previous.endMs) previous.endMs = startMs
    intervals.push({
      startMs,
      endMs,
      goal: candidate.goal,
      kind: candidate.kind,
      taskId: candidate.taskId,
      runIds: [candidate.runId],
      ...(pausedBeforeMs
        ? { pauseBefore: { startMs: startMs - pausedBeforeMs, endMs: startMs } }
        : {})
    })
  }
  return intervals
}

/** Cuts each session's source blocks at session boundaries, so every piece lies in one block. */
const piecesFor = (sessions: ActivitySessionBlock[], cuts: number[]): Piece[] =>
  sessions.flatMap((session) => {
    const sources = session.sourceBlocks.length
      ? session.sourceBlocks
      : [
          {
            startTime: session.startTime,
            endTime: session.endTime,
            durationMs: session.activeDurationMs
          }
        ]
    return sources.flatMap((source) => {
      const start = +source.startTime
      const end = +source.endTime
      const span = Math.max(1, end - start)
      const points = [start, ...cuts.filter((point) => point > start && point < end), end]
      return points.slice(0, -1).flatMap((point, index) => {
        const next = points[index + 1]
        const durationMs = (source.durationMs * (next - point)) / span
        return durationMs > 0
          ? [{ startMs: point, endMs: next, durationMs, state: stateOf(session), session }]
          : []
      })
    })
  })

const makeBlock = (
  kind: DayCalendarBlock['kind'],
  pieces: Piece[],
  startMs: number,
  endMs: number,
  interval?: FocusInterval
): DayCalendarBlock => {
  const sorted = [...pieces].sort((left, right) => left.startMs - right.startMs)
  const totals = { focused: 0, distracted: 0, uncertain: 0 }
  const segments: DayCalendarSegment[] = []
  const activities: DayCalendarActivity[] = []
  const sessions: ActivitySessionBlock[] = []
  const timeByLabel = new Map<string, number>()
  for (const piece of sorted) {
    totals[piece.state] += piece.durationMs
    if (!sessions.includes(piece.session)) sessions.push(piece.session)
    const label = activityLabel(piece.session)
    if (piece.state === 'focused')
      timeByLabel.set(label, (timeByLabel.get(label) || 0) + piece.durationMs)

    const segment = segments[segments.length - 1]
    if (segment && segment.state === piece.state && piece.startMs - segment.endMs < SEGMENT_JOIN_MS)
      segment.endMs = Math.max(segment.endMs, piece.endMs)
    else segments.push({ startMs: piece.startMs, endMs: piece.endMs, state: piece.state })

    const activity = activities[activities.length - 1]
    // Hopping between distracting pages of one app reads as one row
    // ("Reddit · 4 visits"), not a row per page.
    if (
      activity &&
      activity.state === piece.state &&
      (activity.label === label ||
        (piece.state !== 'focused' && activity.appName === piece.session.ownerName))
    ) {
      if (activity.session !== piece.session) activity.visits += 1
      if (!activity.sessions.includes(piece.session)) activity.sessions.push(piece.session)
      activity.endMs = Math.max(activity.endMs, piece.endMs)
      activity.durationMs += piece.durationMs
      activity.session = piece.session
    } else {
      activities.push({
        startMs: piece.startMs,
        endMs: piece.endMs,
        durationMs: piece.durationMs,
        label,
        appName: piece.session.ownerName,
        state: piece.state,
        visits: 1,
        session: piece.session,
        sessions: [piece.session]
      })
    }
  }
  const topLabel = [...timeByLabel.entries()].sort((left, right) => right[1] - left[1])[0]?.[0]
  const apps = [...new Set(sorted.map((piece) => piece.session.ownerName))]
  return {
    id: `${kind}:${startMs}`,
    kind,
    title: interval?.goal || topLabel || apps.slice(0, 2).join(', ') || 'Activity',
    startMs,
    endMs,
    focusedMs: totals.focused,
    distractedMs: totals.distracted,
    uncertainMs: totals.uncertain,
    segments,
    activities,
    sessions,
    focus: interval && {
      goal: interval.goal,
      kind: interval.kind,
      taskId: interval.taskId,
      runIds: interval.runIds,
      ...adherenceFor(totals.focused, totals.distracted, totals.uncertain)
    }
  }
}

/**
 * The block's segments simplified for drawing, so the fill reads as a few
 * calm bands instead of dozens of hairlines.  Short untracked gaps are
 * closed.  A run of back-to-back stretches that are each thinner than
 * `minMs` (a few pixels) becomes one band per state, sized by the time each
 * state took, so flicker between apps still shows its true mix.  A single
 * thin stretch between long ones keeps a minimal height rather than vanishing.
 */
export const displaySegments = (block: DayCalendarBlock, minMs: number): DayCalendarSegment[] => {
  const closed: DayCalendarSegment[] = []
  for (const segment of block.segments) {
    const previous = closed[closed.length - 1]
    if (previous && segment.startMs - previous.endMs < minMs) {
      const middle = (previous.endMs + segment.startMs) / 2
      previous.endMs = Math.max(previous.endMs, middle)
      closed.push({ ...segment, startMs: Math.min(segment.startMs, middle) })
    } else closed.push({ ...segment })
  }

  const length = (segment: DayCalendarSegment) => segment.endMs - segment.startMs
  const drawn: DayCalendarSegment[] = []
  const push = (segment: DayCalendarSegment) => {
    const previous = drawn[drawn.length - 1]
    if (previous && previous.state === segment.state && segment.startMs - previous.endMs < minMs)
      previous.endMs = Math.max(previous.endMs, segment.endMs)
    else drawn.push(segment)
  }
  for (let index = 0; index < closed.length; index += 1) {
    if (length(closed[index]) >= minMs) {
      push(closed[index])
      continue
    }
    let end = index
    while (
      end + 1 < closed.length &&
      length(closed[end + 1]) < minMs &&
      closed[end + 1].startMs - closed[end].endMs < minMs
    )
      end += 1
    const run = closed.slice(index, end + 1)
    index = end
    if (run.length === 1) {
      const [segment] = run
      const endMs = Math.min(block.endMs, segment.startMs + minMs)
      push({ ...segment, startMs: Math.max(block.startMs, endMs - minMs), endMs })
      continue
    }
    const startMs = run[0].startMs
    const span = run[run.length - 1].endMs - startMs
    const shares = new Map<DayCalendarState, number>()
    for (const segment of run)
      shares.set(segment.state, (shares.get(segment.state) || 0) + length(segment))
    const total = [...shares.values()].reduce((sum, value) => sum + value, 0)
    let cursor = startMs
    for (const [state, ms] of shares) {
      const height = (ms / total) * span
      push({ state, startMs: cursor, endMs: cursor + height })
      cursor += height
    }
  }
  return drawn
}

export const trackedMs = (block: DayCalendarBlock) =>
  block.focusedMs + block.distractedMs + block.uncertainMs

/**
 * Splits a session's pieces wherever nothing was tracked for longer than
 * SESSION_BREAK_MS, and around time entries, which are drawn on their own.
 */
const splitAtBreaks = (
  pieces: Piece[],
  entries: { startMs: number; endMs: number }[] = []
): Piece[][] => {
  const parts: Piece[][] = []
  let lastEnd = -Infinity
  for (const piece of [...pieces].sort((left, right) => left.startMs - right.startMs)) {
    const entryBetween = entries.some(
      (entry) => entry.startMs >= lastEnd - 1000 && entry.startMs < piece.startMs + 1000
    )
    if (!parts.length || entryBetween || piece.startMs - lastEnd > SESSION_BREAK_MS)
      parts.push([piece])
    else parts[parts.length - 1].push(piece)
    lastEnd = Math.max(lastEnd, piece.endMs)
  }
  return parts
}

/** A deliberate pause of a focus session, drawn in the gap it leaves. */
export interface DayCalendarPause {
  startMs: number
  endMs: number
  goal: string | null
  /** Still paused now. */
  ongoing: boolean
}

/** Every pause long enough to draw, from all work phases of the day's runs. */
export const dayCalendarPauses = (runs: FocusTimelineRun[] = [], nowMs = Date.now()) =>
  runs
    .flatMap(({ run }) =>
      run.phases.flatMap((phase) =>
        phase.kind !== 'work'
          ? []
          : (phase.pauses || []).map((pause) => {
              const ongoing = pause.endedAtMs === null || pause.endedAtMs === undefined
              return {
                startMs: pause.startedAtMs,
                endMs: ongoing
                  ? run.state === 'active'
                    ? nowMs
                    : pause.startedAtMs
                  : pause.endedAtMs!,
                goal: phase.goal?.trim() || null,
                ongoing: ongoing && run.state === 'active'
              }
            })
      )
    )
    .filter((pause) => pause.endMs - pause.startMs >= PAUSE_SPLIT_MS)
    .sort((left, right) => left.startMs - right.startMs) as DayCalendarPause[]

/** The day as calendar blocks: focus sessions, and the tracked time between them. */
export const buildDayCalendarBlocks = (
  sessions: ActivitySessionBlock[],
  runs: FocusTimelineRun[] = [],
  nowMs = Date.now()
): DayCalendarBlock[] => {
  const intervals = focusIntervals(runs, nowMs)
  const cuts = [...new Set(intervals.flatMap((item) => [item.startMs, item.endMs]))]
  const pieces = piecesFor(sessions, cuts).sort((left, right) => left.startMs - right.startMs)

  const focusPieces = intervals.map(() => [] as Piece[])
  const freeGroups: Piece[][] = []
  const entryGroups = new Map<string, Piece[]>()
  let entryBetween = false
  for (const piece of pieces) {
    // Time added in hindsight is a block of its own, never folded into a
    // focus session or the tracked time around it.
    const entryId = timeEntryIdOf(piece.session)
    if (entryId) {
      entryGroups.set(entryId, [...(entryGroups.get(entryId) || []), piece])
      entryBetween = true
      continue
    }
    const middle = (piece.startMs + piece.endMs) / 2
    const index = intervals.findIndex((item) => item.startMs <= middle && middle < item.endMs)
    if (index >= 0) {
      focusPieces[index].push(piece)
      continue
    }
    const group = freeGroups[freeGroups.length - 1]
    const last = group?.[group.length - 1]
    const sessionBetween =
      last && intervals.some((item) => item.startMs >= last.endMs && item.startMs < piece.startMs)
    if (!group || sessionBetween || entryBetween || piece.startMs - last.endMs >= TIMELINE_GAP_MS)
      freeGroups.push([piece])
    else group.push(piece)
    entryBetween = false
  }

  const focusRanges = intervals.map((item) => ({ startMs: item.startMs, endMs: item.endMs }))
  const freeBlocks: DayCalendarBlock[] = []
  for (const group of freeGroups) {
    const startMs = group[0].startMs
    const endMs = Math.max(...group.map((piece) => piece.endMs))
    const tracked = group.reduce((total, piece) => total + piece.durationMs, 0)
    const nearest = focusRanges
      .map((range, index) => ({
        index,
        distance: Math.max(range.startMs - endMs, startMs - range.endMs)
      }))
      .filter((item) => item.distance < TIMELINE_GAP_MS)
      .sort((left, right) => left.distance - right.distance)[0]
    if (tracked < FREE_BLOCK_MIN_MS && nearest) {
      focusPieces[nearest.index].push(...group)
      const range = focusRanges[nearest.index]
      range.startMs = Math.min(range.startMs, startMs)
      range.endMs = Math.max(range.endMs, endMs)
      continue
    }
    freeBlocks.push(makeBlock('free', group, startMs, endMs))
  }

  // A session block spans the activity tracked while it ran. A run that was
  // left open (or began on another day) therefore never paints hours of
  // empty session, and a session with nothing tracked is not drawn.
  const entryRanges = [...entryGroups.values()].map((group) => ({
    startMs: Math.min(...group.map((piece) => piece.startMs)),
    endMs: Math.max(...group.map((piece) => piece.endMs))
  }))
  const focusBlocks = intervals.flatMap((interval, index) =>
    splitAtBreaks(focusPieces[index], entryRanges).map((part, partIndex) => ({
      ...makeBlock(
        'focus',
        part,
        Math.min(...part.map((piece) => piece.startMs)),
        Math.max(...part.map((piece) => piece.endMs)),
        interval
      ),
      ...(partIndex > 0 ? { continued: true } : {}),
      ...(partIndex === 0 && interval.pauseBefore
        ? { continued: true, pauseBefore: interval.pauseBefore }
        : {})
    }))
  )
  const entryBlocks = [...entryGroups.entries()].map(([timeEntryId, group]) => ({
    ...makeBlock(
      'entry',
      group,
      Math.min(...group.map((piece) => piece.startMs)),
      Math.max(...group.map((piece) => piece.endMs))
    ),
    title: group[0].session.title || group[0].session.label,
    timeEntryId
  }))
  return [...focusBlocks, ...freeBlocks, ...entryBlocks].sort(
    (left, right) => left.startMs - right.startMs
  )
}

/** One line of a block summary: an activity, site or app and the time it took. */
export interface DayCalendarSummaryRow {
  key: string
  label: string
  detail: string
  durationMs: number
  /** The longest stretch, so the row can open it in the inspector. */
  session: ActivitySessionBlock
  /** The stored activity behind the line, for deleting it. */
  eventIds: string[]
}

export interface DayCalendarSummaryGroup {
  state: DayCalendarState
  totalMs: number
  rows: DayCalendarSummaryRow[]
}

const SUMMARY_ROWS = 4
const SUMMARY_MIN_ROW_MS = 60 * 1000

const hostOf = (url?: string) => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, '') : ''
  } catch {
    return ''
  }
}

// Work is named by what it was ("Code: Abend_Tickets.ipynb"); a distraction
// by where it happened (the site or the app), which is what you would avoid.
const summaryName = (activity: DayCalendarActivity) => {
  const { session } = activity
  if (activity.state === 'focused') return activity.label
  if (activity.state === 'uncertain') return session.ownerName
  // "Reddit – thread" and "Reddit – front page" are one site.
  const page = session.browser ? session.title?.split(/ [–—|-] /)[0]?.trim() : ''
  return hostOf(session.url) || page || session.ownerName
}

/**
 * A block reduced to a few lines: what you worked on and what distracted
 * you, each summed across the block and longest first.  Anything under a
 * minute beyond the top lines folds into one "Other" line.
 */
export const summarizeDayCalendarBlock = (block: DayCalendarBlock): DayCalendarSummaryGroup[] =>
  (['focused', 'distracted', 'uncertain'] as const).flatMap((state) => {
    const groups = new Map<
      string,
      {
        label: string
        apps: Set<string>
        count: number
        durationMs: number
        longest: DayCalendarActivity
        eventIds: Set<string>
      }
    >()
    for (const activity of block.activities.filter((item) => item.state === state)) {
      const label = summaryName(activity)
      const key = label.toLowerCase()
      const group = groups.get(key)
      const eventIds = activity.sessions.flatMap((session) => session.eventIds)
      if (group) {
        for (const id of eventIds) group.eventIds.add(id)
        group.durationMs += activity.durationMs
        group.count += activity.visits
        group.apps.add(activity.appName)
        if (activity.durationMs > group.longest.durationMs) group.longest = activity
      } else {
        groups.set(key, {
          label,
          apps: new Set([activity.appName]),
          count: activity.visits,
          durationMs: activity.durationMs,
          longest: activity,
          eventIds: new Set(eventIds)
        })
      }
    }
    const sorted = [...groups.entries()].sort(
      (left, right) => right[1].durationMs - left[1].durationMs
    )
    if (!sorted.length) return []
    const kept = sorted.filter(
      ([, group], index) =>
        index === 0 || (index < SUMMARY_ROWS && group.durationMs >= SUMMARY_MIN_ROW_MS)
    )
    const rest = sorted.slice(kept.length)
    const rows: DayCalendarSummaryRow[] = kept.map(([key, group]) => {
      const apps = [...group.apps].filter((app) => app !== group.label)
      return {
        key,
        label: group.label,
        detail: [apps.join(', '), group.count > 1 ? `${group.count} times` : '']
          .filter(Boolean)
          .join(' · '),
        durationMs: group.durationMs,
        session: group.longest.session,
        eventIds: [...group.eventIds]
      }
    })
    if (rest.length) {
      const longest = rest.reduce((best, item) =>
        item[1].durationMs > best[1].durationMs ? item : best
      )[1].longest
      rows.push({
        key: 'other',
        label: rest.length === 1 ? rest[0][1].label : `${rest.length} other things`,
        detail:
          rest.length === 1
            ? [...rest[0][1].apps].join(', ')
            : rest
                .slice(0, 3)
                .map(([, group]) => group.label)
                .join(', ') + (rest.length > 3 ? ', …' : ''),
        durationMs: rest.reduce((total, [, group]) => total + group.durationMs, 0),
        session: longest.session,
        eventIds: [...new Set(rest.flatMap(([, group]) => [...group.eventIds]))]
      })
    }
    return [{ state, totalMs: rows.reduce((total, row) => total + row.durationMs, 0), rows }]
  })

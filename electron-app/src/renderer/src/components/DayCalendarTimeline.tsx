import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type { ActivitySessionBlock, FocusTimelineRun } from '../lib/activitySessions'
import { formatDuration } from '../lib/activityByCategoryWidgetHelpers'
import {
  buildDayCalendarBlocks,
  dayCalendarPauses,
  summarizeDayCalendarBlock,
  displaySegments,
  trackedMs,
  type DayCalendarBlock,
  type DayCalendarState,
  type DayCalendarSummaryRow
} from '../lib/dayCalendar'
import { useAppleCalendar } from '../hooks/useAppleCalendar'
import { useTimeEntries } from '../hooks/useTimeEntries'
import { useDeleteActivity } from '../hooks/useDeleteActivity'
import { calendarPeriod } from '../lib/calendarPeriod'
import { gruvboxCategoryColor } from '../lib/colors'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { Popover, PopoverAnchor, PopoverContent } from './ui/popover'
import { CalendarLane, type CalendarLaneHandle } from './CalendarLane'
import { AnchoredMenu, useMenuAnchor } from './planner/AnchoredMenu'
import { DropdownMenuItem, DropdownMenuShortcut } from './ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from './ui/dialog'
import { Trash2 } from 'lucide-react'

interface DayCalendarTimelineProps {
  date: Date
  sessions: ActivitySessionBlock[]
  runs?: FocusTimelineRun[]
  /** Current time when the shown day is today, for the "now" line. */
  nowMs: number | null
  selectedSessionId: string | null
  onSelectSession: (session: ActivitySessionBlock) => void
}

const HOUR_MS = 60 * 60 * 1000
const HALF_HOUR_MS = HOUR_MS / 2
const MIN_PX_PER_MINUTE = 1.1
const MAX_PX_PER_MINUTE = 3.2
// Space the rest of the Today page takes above the calendar.
const CHROME_HEIGHT = 300

const STATES: { key: DayCalendarState; label: string; field: keyof DayCalendarBlock }[] = [
  { key: 'focused', label: 'focused', field: 'focusedMs' },
  { key: 'distracted', label: 'distracted', field: 'distractedMs' },
  { key: 'uncertain', label: 'uncertain', field: 'uncertainMs' }
]

const SUMMARY_HEADING: Record<DayCalendarState, string> = {
  focused: 'Worked on',
  distracted: 'Distracted by',
  uncertain: 'Not classified yet'
}

const timeLabel = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })

const mixOf = (block: DayCalendarBlock) =>
  STATES.map((state) => ({ ...state, ms: block[state.field] as number })).filter(
    (state) => state.ms >= 1000
  )

const useWindowHeight = () => {
  const [height, setHeight] = useState(() => window.innerHeight)
  useEffect(() => {
    const update = () => setHeight(window.innerHeight)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return height
}

function BlockDetails({
  block,
  kindLabel,
  selectedSessionId,
  onSelectSession,
  onEditEntry,
  onDeleteEntry,
  onRowMenu,
  onDeleteRow
}: {
  block: DayCalendarBlock
  kindLabel: string
  /** Right-click (or the menu key) on a line of activity. */
  onRowMenu?: (row: DayCalendarSummaryRow, point: { clientX: number; clientY: number }) => void
  /** ⌫ on a focused line asks to delete it. */
  onDeleteRow?: (row: DayCalendarSummaryRow) => void
  /** For an entry block: open its editor or delete it. */
  onEditEntry?: () => void
  onDeleteEntry?: () => void
  selectedSessionId: string | null
  onSelectSession: (session: ActivitySessionBlock) => void
}) {
  const total = trackedMs(block)
  const mix = mixOf(block)
  return (
    <div className="tempo-cal-details">
      <div className="tempo-cal-details-kind">
        {block.kind === 'entry' ? (
          <span>{kindLabel}</span>
        ) : block.kind === 'focus' ? (
          <>
            <span className="is-focus">
              {block.focus?.kind === 'pomodoro' ? 'Pomodoro' : 'Focus session'}
            </span>
            {block.focus && block.focus.adherence !== 'not_enough_activity' && (
              <span className={cn('tempo-cal-adherence', `is-${block.focus.adherence}`)}>
                {block.focus.adherenceLabel}
              </span>
            )}
          </>
        ) : (
          <span>No focus session</span>
        )}
      </div>
      <h4>{block.title}</h4>
      <p className="tempo-cal-details-range">
        {timeLabel(block.startMs)}–{timeLabel(block.endMs)} · {formatDuration(total)} tracked
      </p>
      {block.pauseBefore && (
        <p className="tempo-cal-details-range">
          Resumed after a {formatDuration(block.pauseBefore.endMs - block.pauseBefore.startMs)}{' '}
          pause at {timeLabel(block.pauseBefore.startMs)}
        </p>
      )}
      {total > 0 && (
        <div className="tempo-cal-share" aria-hidden="true">
          {mix.map((state) => (
            <span
              key={state.key}
              className={`is-${state.key}`}
              style={{ width: `${(state.ms / total) * 100}%` }}
            />
          ))}
        </div>
      )}
      <div className="tempo-cal-mix">
        {mix.map((state) => (
          <span key={state.key}>
            <span className={cn('tempo-day-dot', `is-${state.key}`)} aria-hidden="true" />
            {formatDuration(state.ms)} {state.label}
          </span>
        ))}
      </div>
      {summarizeDayCalendarBlock(block).map((group) => (
        <section key={group.state} className="tempo-cal-summary-group">
          <p className="tempo-cal-details-heading">
            <span className={cn('tempo-day-dot', `is-${group.state}`)} aria-hidden="true" />
            <span>{SUMMARY_HEADING[group.state]}</span>
            <span>{formatDuration(group.totalMs)}</span>
          </p>
          <ul className="tempo-cal-activities">
            {group.rows.map((row) => (
              <li key={row.key}>
                <button
                  type="button"
                  className={cn(selectedSessionId === row.session.id && 'is-selected')}
                  onClick={() => onSelectSession(row.session)}
                  onContextMenu={(event) => {
                    if (!onRowMenu || !row.eventIds.length) return
                    event.preventDefault()
                    onRowMenu(row, event)
                  }}
                  onKeyDown={(event) => {
                    if (!row.eventIds.length) return
                    if (
                      onRowMenu &&
                      (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))
                    ) {
                      event.preventDefault()
                      const box = event.currentTarget.getBoundingClientRect()
                      onRowMenu(row, { clientX: box.left + 8, clientY: box.top + 12 })
                    } else if (
                      onDeleteRow &&
                      (event.key === 'Backspace' || event.key === 'Delete') &&
                      event.metaKey
                    ) {
                      event.preventDefault()
                      onDeleteRow(row)
                    }
                  }}
                  aria-label={`${row.label}${row.detail ? `, ${row.detail}` : ''}, ${formatDuration(row.durationMs)}. Show details.`}
                >
                  <span className="tempo-cal-activity-text">
                    <span>{row.label}</span>
                    {row.detail && <span>{row.detail}</span>}
                  </span>
                  <span className="tempo-cal-activity-duration">
                    {formatDuration(row.durationMs)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {(onEditEntry || onDeleteEntry) && (
        <div className="tempo-cal-entry-actions">
          {onEditEntry && (
            <Button type="button" variant="outline" size="xs" onClick={onEditEntry}>
              Edit…
            </Button>
          )}
          {onDeleteEntry && (
            <Button type="button" variant="ghost" size="xs" onClick={onDeleteEntry}>
              Delete
            </Button>
          )}
        </div>
      )}
      {block.kind === 'free' && (
        <p className="tempo-cal-hint">
          No focus session was running. Start one to give this time a goal.
        </p>
      )}
    </div>
  )
}

/** The day as a calendar column: focus sessions, the tracked time between them, and blank gaps. */
export default function DayCalendarTimeline({
  date,
  sessions,
  runs,
  nowMs,
  selectedSessionId,
  onSelectSession
}: DayCalendarTimelineProps) {
  const [openBlockId, setOpenBlockId] = useState<string | null>(null)
  // Deleting a line of activity: its right-click menu, then a confirmation.
  const rowMenu = useMenuAnchor()
  const [menuRow, setMenuRow] = useState<DayCalendarSummaryRow | null>(null)
  const [confirmRow, setConfirmRow] = useState<DayCalendarSummaryRow | null>(null)
  const { remove: deleteActivity, deleting } = useDeleteActivity()
  const askToDelete = (row: DayCalendarSummaryRow) => {
    setOpenBlockId(null)
    // After the menu or popover has closed, so the dialog can take focus.
    window.setTimeout(() => setConfirmRow(row), 0)
  }
  const gridRef = useRef<HTMLDivElement>(null)
  const laneRef = useRef<CalendarLaneHandle>(null)
  // A drag across empty time in the Timeline column adds an entry, as in the
  // calendar column; blocks, pauses and the calendar column keep their own.
  // Popovers render elsewhere in the page but still bubble here, so only
  // targets that really sit in the grid count.
  const onEmptyTime = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    return (
      Boolean(gridRef.current?.contains(target)) &&
      !target.closest('.tempo-cal-block, .tempo-cal-lane, .tempo-cal-draft')
    )
  }
  const windowHeight = useWindowHeight()
  const blocks = useMemo(
    () => buildDayCalendarBlocks(sessions, runs, nowMs ?? Date.now()),
    [sessions, runs, nowMs]
  )
  const pauses = useMemo(() => dayCalendarPauses(runs, nowMs ?? Date.now()), [runs, nowMs])
  const day = calendarPeriod(date, 'day')
  const { status: calendar } = useAppleCalendar({ startMs: day.startDateMs, endMs: day.endDateMs })
  // Events from the calendars chosen in Settings, beside the blocks.
  const calendarEvents = useMemo(
    () =>
      calendar?.preferences.enabled && calendar.permission === 'granted'
        ? calendar.events.filter(
            (event) =>
              event.startMs < day.endDateMs &&
              event.endMs > day.startDateMs &&
              (calendar.preferences.selectedCalendarIds === null ||
                calendar.preferences.selectedCalendarIds.includes(event.calendarId))
          )
        : [],
    [calendar, day.startDateMs, day.endDateMs]
  )
  const showCalendar = Boolean(calendar?.preferences.enabled && calendar.permission === 'granted')
  const calendarColor = (calendarId: string) =>
    gruvboxCategoryColor(calendar?.calendars.find((item) => item.id === calendarId)?.color)
  const allDayEvents = calendarEvents.filter((event) => event.allDay)
  const timedEvents = calendarEvents.filter((event) => !event.allDay && event.endMs > event.startMs)
  const { entries, goals, actions } = useTimeEntries(day.startDateMs, day.endDateMs)
  // An entry's block says where it came from and which goal it went toward.
  const entryLabel = (timeEntryId?: string) => {
    const entry = entries.find((item) => item.id === timeEntryId)
    const goal = entry?.goalId ? goals.find((item) => item.id === entry.goalId) : undefined
    const origin = entry?.calendarEventId ? 'Calendar event' : 'Added in hindsight'
    return goal ? `${origin} · ${goal.title}` : origin
  }
  // Only time that has passed can be counted or drawn.
  const limitMs = nowMs ?? Math.min(day.endDateMs, Date.now())

  // An empty day still shows working hours, so time can be added to it.
  const workdayStart = day.startDateMs + 8 * HOUR_MS
  const spans = [...blocks, ...timedEvents, ...entries.filter((entry) => !entry.calendarEventId)]
  const firstMs = Math.max(
    day.startDateMs,
    spans.length ? Math.min(...spans.map((span) => span.startMs)) : workdayStart
  )
  const lastMs = Math.min(
    day.endDateMs,
    Math.max(
      ...spans.map((span) => span.endMs),
      spans.length ? 0 : Math.min(workdayStart + 10 * HOUR_MS, limitMs),
      nowMs ?? 0
    )
  )
  const startMs = Math.floor(firstMs / HALF_HOUR_MS) * HALF_HOUR_MS
  const endMs = Math.max(startMs + HOUR_MS, Math.ceil(lastMs / HOUR_MS) * HOUR_MS)
  const minutes = (endMs - startMs) / 60_000
  const pxPerMinute = Math.min(
    MAX_PX_PER_MINUTE,
    Math.max(MIN_PX_PER_MINUTE, (windowHeight - CHROME_HEIGHT) / minutes)
  )
  const y = (ms: number) => ((ms - startMs) / 60_000) * pxPerMinute
  // Nothing in a block's fill is drawn thinner than this many pixels.
  const minSegmentMs = (4 / pxPerMinute) * 60_000
  const hours = Array.from(
    { length: Math.floor((endMs - startMs) / HOUR_MS) + 1 },
    (_, index) => Math.ceil(startMs / HOUR_MS) * HOUR_MS + index * HOUR_MS
  ).filter((hour) => hour <= endMs)

  const totals = blocks.reduce(
    (sum, block) => ({
      focused: sum.focused + block.focusedMs,
      distracted: sum.distracted + block.distractedMs,
      uncertain: sum.uncertain + block.uncertainMs,
      inSessions: sum.inSessions + (block.kind === 'focus' ? block.endMs - block.startMs : 0)
    }),
    { focused: 0, distracted: 0, uncertain: 0, inSessions: 0 }
  )

  // Up and Down step through blocks in time order, like a list on the Mac.
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-calendar-block]')
    )
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (index === -1) return
    event.preventDefault()
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : event.key === 'ArrowUp'
            ? Math.max(0, index - 1)
            : Math.min(buttons.length - 1, index + 1)
    buttons[next]?.focus()
  }

  return (
    <div className="tempo-cal">
      <div className="tempo-cal-summary" aria-label="Day totals">
        <span>
          <span className="tempo-day-dot is-focused" aria-hidden="true" />
          {formatDuration(totals.focused)} focused
        </span>
        <span>
          <span className="tempo-day-dot is-distracted" aria-hidden="true" />
          {formatDuration(totals.distracted)} distracted
        </span>
        {totals.uncertain >= 60_000 && (
          <span>
            <span className="tempo-day-dot is-uncertain" aria-hidden="true" />
            {formatDuration(totals.uncertain)} uncertain
          </span>
        )}
        <span className="tempo-cal-summary-sessions">
          {formatDuration(totals.inSessions)} in focus sessions
        </span>
      </div>
      {showCalendar && allDayEvents.length > 0 && (
        <div className="tempo-cal-allday" aria-label="All-day events">
          {allDayEvents.map((event) => (
            <span
              key={event.id}
              className="tempo-cal-event-chip"
              style={{ '--calendar-color': calendarColor(event.calendarId) } as CSSProperties}
              title={event.title}
            >
              {event.title}
            </span>
          ))}
        </div>
      )}
      {!blocks.length && (
        <p className="tempo-cal-empty-hint">
          Nothing tracked on this day. Drag across the day to add time.
        </p>
      )}
      <div
        ref={gridRef}
        className="tempo-cal-grid has-calendar"
        role="group"
        aria-label="Your day. Drag across empty past time to add an entry."
        style={{ height: y(endMs) + 8 }}
        onKeyDown={handleKeyDown}
        onPointerDown={(event) => onEmptyTime(event) && laneRef.current?.pointerDown(event)}
        onPointerMove={(event) => laneRef.current?.pointerMove(event)}
        onPointerUp={(event) => laneRef.current?.pointerUp(event)}
        onPointerCancel={() => laneRef.current?.pointerCancel()}
      >
        {hours.map((hour) => (
          <div key={hour} className="tempo-cal-hour" style={{ top: y(hour) }} aria-hidden="true">
            <span>{timeLabel(hour)}</span>
          </div>
        ))}
        {blocks.map((block) => {
          const top = y(block.startMs)
          const height = Math.max(5, y(block.endMs) - top - 2)
          const span = Math.max(1, block.endMs - block.startMs)
          const total = trackedMs(block)
          const mix = mixOf(block)
          const fill = displaySegments(block, minSegmentMs)
          const selected = block.sessions.some((session) => session.id === selectedSessionId)
          const open = openBlockId === block.id
          const kindLabel =
            block.kind === 'entry'
              ? entryLabel(block.timeEntryId)
              : block.kind === 'free'
                ? 'No focus session'
                : block.focus?.kind === 'pomodoro'
                  ? 'Pomodoro'
                  : 'Focus session'
          return (
            <Popover
              key={block.id}
              open={open}
              onOpenChange={(next) => setOpenBlockId(next ? block.id : null)}
            >
              <PopoverAnchor asChild>
                <button
                  type="button"
                  data-calendar-block
                  className={cn(
                    'tempo-cal-block',
                    `is-${block.kind}`,
                    (open || selected) && 'is-selected',
                    height < 16 ? 'is-tiny' : height < 46 ? 'is-short' : 'is-tall'
                  )}
                  style={{ top, height }}
                  onClick={() => setOpenBlockId(open ? null : block.id)}
                  onContextMenu={(event) => {
                    if (!block.timeEntryId) return
                    event.preventDefault()
                    setOpenBlockId(null)
                    laneRef.current?.openEntryMenu(block.timeEntryId, event)
                  }}
                  aria-expanded={open}
                  aria-haspopup="dialog"
                  aria-label={`${kindLabel}: ${block.title}. ${timeLabel(block.startMs)} to ${timeLabel(block.endMs)}. ${mix.map((state) => `${formatDuration(state.ms)} ${state.label}`).join(', ')}.`}
                >
                  {fill.map((segment) => (
                    <span
                      key={`band:${segment.startMs}`}
                      className={cn('tempo-cal-band', `is-${segment.state}`)}
                      style={{
                        top: `${((segment.startMs - block.startMs) / span) * 100}%`,
                        height: `${((segment.endMs - segment.startMs) / span) * 100}%`
                      }}
                      aria-hidden="true"
                    />
                  ))}
                  {fill.map((segment) => (
                    <span
                      key={`stripe:${segment.startMs}`}
                      className={cn('tempo-cal-stripe', `is-${segment.state}`)}
                      style={{
                        top: `${((segment.startMs - block.startMs) / span) * 100}%`,
                        height: `${((segment.endMs - segment.startMs) / span) * 100}%`
                      }}
                      aria-hidden="true"
                    />
                  ))}
                  {height >= 16 && (
                    <span className="tempo-cal-block-body">
                      {height >= 46 && (
                        <span className="tempo-cal-block-kind">
                          <span>{kindLabel}</span>
                          <span>
                            {timeLabel(block.startMs)}–{timeLabel(block.endMs)}
                          </span>
                        </span>
                      )}
                      <span className="tempo-cal-block-title">
                        <span>{block.title}</span>
                        <span className="tempo-cal-block-total">{formatDuration(total)}</span>
                      </span>
                      {height >= 64 && mix.length > 0 && (
                        <span className="tempo-cal-mix">
                          {mix.map((state) => (
                            <span key={state.key}>
                              <span
                                className={cn('tempo-day-dot', `is-${state.key}`)}
                                aria-hidden="true"
                              />
                              {formatDuration(state.ms)} {state.label}
                            </span>
                          ))}
                        </span>
                      )}
                    </span>
                  )}
                </button>
              </PopoverAnchor>
              <PopoverContent
                side="right"
                align="start"
                collisionPadding={12}
                className="tempo-cal-popover w-80 p-0"
                // A line's right-click menu sits outside the popover; keep the
                // details open behind it, as a Mac popover does.
                onFocusOutside={(event) => rowMenu.anchor && event.preventDefault()}
                onInteractOutside={(event) => rowMenu.anchor && event.preventDefault()}
              >
                <BlockDetails
                  block={block}
                  kindLabel={kindLabel}
                  selectedSessionId={selectedSessionId}
                  {...(() => {
                    // A counted calendar event is changed from its right-click menu.
                    const entry = entries.find((item) => item.id === block.timeEntryId)
                    if (!entry || entry.calendarEventId) return {}
                    return {
                      onEditEntry: () => {
                        setOpenBlockId(null)
                        laneRef.current?.editEntry(entry.id)
                      },
                      onDeleteEntry: () => {
                        setOpenBlockId(null)
                        actions.remove(entry)
                      }
                    }
                  })()}
                  onSelectSession={onSelectSession}
                  onRowMenu={(row, point) => {
                    setMenuRow(row)
                    rowMenu.openAtPointer({ ...point, preventDefault: () => {} } as never)
                  }}
                  onDeleteRow={askToDelete}
                />
              </PopoverContent>
            </Popover>
          )
        })}
        {/* A pause leaves a gap in the session; a quiet dashed rail and a
            label say it was a pause, not idle time. */}
        {pauses.map((pause) => {
          const top = y(Math.max(pause.startMs, startMs))
          const height = y(Math.min(pause.endMs, endMs)) - top
          if (height < 4) return null
          const label = `${pause.ongoing ? 'Paused now' : 'Paused'} · ${formatDuration(pause.endMs - pause.startMs)}`
          return (
            <div
              key={`pause:${pause.startMs}`}
              className={cn('tempo-cal-pause', pause.ongoing && 'is-ongoing')}
              style={{ top, height }}
              title={`${pause.goal ? `${pause.goal}: ` : ''}paused ${timeLabel(pause.startMs)}–${pause.ongoing ? 'now' : timeLabel(pause.endMs)}`}
              aria-label={`${pause.goal ? `${pause.goal}, ` : ''}paused from ${timeLabel(pause.startMs)} to ${pause.ongoing ? 'now' : timeLabel(pause.endMs)}`}
              role="note"
            >
              {height >= 15 && <span>{label}</span>}
            </div>
          )
        })}
        <CalendarLane
          ref={laneRef}
          gridRef={gridRef}
          startMs={startMs}
          endMs={endMs}
          pxPerMinute={pxPerMinute}
          limitMs={limitMs}
          events={timedEvents}
          entries={entries}
          goals={goals}
          calendarColor={calendarColor}
          actions={actions}
        />
        {nowMs !== null && nowMs >= startMs && nowMs <= endMs && (
          <div className="tempo-cal-now" style={{ top: y(nowMs) }} aria-hidden="true" />
        )}
      </div>
      <AnchoredMenu anchor={rowMenu.anchor} onClose={rowMenu.close} className="min-w-[210px]">
        <DropdownMenuItem onSelect={() => menuRow && askToDelete(menuRow)}>
          <Trash2 size={14} />
          Delete Permanently…
          <DropdownMenuShortcut>⌘⌫</DropdownMenuShortcut>
        </DropdownMenuItem>
      </AnchoredMenu>
      <Dialog open={Boolean(confirmRow)} onOpenChange={(open) => !open && setConfirmRow(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Delete “{confirmRow?.label}” permanently?</DialogTitle>
            <DialogDescription>
              Tempo deletes this activity
              {confirmRow ? ` (${formatDuration(confirmRow.durationMs)})` : ''} with its window
              titles and everything learned from it. The time stays empty in your Timeline. This
              cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" size="sm" autoFocus onClick={() => setConfirmRow(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={deleting}
              onClick={() => {
                if (!confirmRow) return
                deleteActivity(confirmRow.eventIds, () => setConfirmRow(null))
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

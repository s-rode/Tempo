import {
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type RefObject,
  forwardRef,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import { createPortal } from 'react-dom'
import { Check, Pencil, Target, Trash2 } from 'lucide-react'
import type { CalendarEvent } from 'shared/calendar'
import type { TimeEntry } from 'shared'
import { formatDuration } from '../lib/activityByCategoryWidgetHelpers'
import { packCalendarEvents } from '../lib/calendarComparison'
import { snapToStep, ENTRY_STEP_MS, MIN_ENTRY_MS, entryDraftFromDrag } from '../lib/timeEntries'
import { cn } from '../lib/utils'
import '../styles/planner.css'
import { AnchoredMenu, useMenuAnchor } from './planner/AnchoredMenu'
import { GoalMark } from './planner/GoalBits'
import { SettingsSegmented } from './settings/SettingsLayout'
import { Button } from './ui/button'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut
} from './ui/dropdown-menu'
import { Input } from './ui/input'
import { Popover, PopoverAnchor, PopoverContent } from './ui/popover'

type Count = 'work' | 'distraction'

/** A long-term goal from the planner that time can count toward. */
export interface LaneGoal {
  id: string
  title: string
  color: string
  icon: string
}

export interface CalendarLaneActions {
  classify: (event: CalendarEvent, productive: boolean | null, goalId?: string | null) => void
  create: (draft: {
    title: string
    startMs: number
    endMs: number
    productive: boolean
    goalId: string | null
  }) => void
  update: (
    entry: TimeEntry,
    changes: { title?: string; productive?: boolean; goalId?: string | null }
  ) => void
  remove: (entry: TimeEntry) => void
}

interface CalendarLaneProps {
  /** Visible span of the grid. */
  startMs: number
  endMs: number
  pxPerMinute: number
  /** Nothing can be counted or drawn after this moment. */
  limitMs: number
  events: CalendarEvent[]
  entries: TimeEntry[]
  /** Open long-term goals; empty when the planner is off. */
  goals: LaneGoal[]
  calendarColor: (calendarId: string) => string
  actions: CalendarLaneActions
  /** The whole day grid, where a drag in the Timeline's own column is drawn. */
  gridRef: RefObject<HTMLDivElement | null>
}

/**
 * Lets the Timeline column draw entries too: it forwards its pointer events
 * on empty time, and a right-click on an entry block, to the lane.
 */
export interface CalendarLaneHandle {
  pointerDown: (event: PointerEvent<HTMLDivElement>) => void
  pointerMove: (event: PointerEvent<HTMLDivElement>) => void
  pointerUp: (event: PointerEvent<HTMLDivElement>) => void
  pointerCancel: () => void
  openEntryMenu: (timeEntryId: string, event: MouseEvent<HTMLElement>) => void
  /** Opens a drawn entry's editor. */
  editEntry: (timeEntryId: string) => void
}

const timeLabel = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })

const DRAWN_CALENDAR = '__tempo_entry__'
const DRAFT_KEY = '__draft__'

/** What a popover beside the column is open for, keyed by the item it points at. */
type Prompt =
  | { kind: 'edit'; key: string; entry: TimeEntry | null; startMs: number; endMs: number }
  | { kind: 'goal'; key: string; event: CalendarEvent | null; entry: TimeEntry | null }

/**
 * Asks which long-term goal the time went toward, as a short list: arrows
 * move, Return picks, Esc leaves everything as it was.
 */
function GoalList({
  goals,
  current,
  onPick,
  autoFocus = false
}: {
  goals: LaneGoal[]
  current: string | null
  onPick: (goalId: string | null) => void
  autoFocus?: boolean
}): ReactElement {
  const options: (LaneGoal | null)[] = [...goals, null]
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(event.key)) return
    event.preventDefault()
    const delta = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1
    buttons.current[(index + delta + options.length) % options.length]?.focus()
  }
  // The chosen goal, or the first goal, so the question is put rather than skipped.
  const focusIndex = Math.max(
    0,
    current ? options.findIndex((option) => option?.id === current) : 0
  )
  return (
    <div className="tempo-goal-list" role="radiogroup" aria-label="Counts toward">
      {options.map((option, index) => {
        const checked = (option?.id ?? null) === current
        return (
          <button
            key={option?.id || 'none'}
            ref={(node) => {
              buttons.current[index] = node
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            autoFocus={autoFocus && index === focusIndex}
            tabIndex={index === focusIndex ? 0 : -1}
            className={cn('tempo-goal-option', !option && 'is-none')}
            onClick={() => onPick(option?.id ?? null)}
            onKeyDown={(event) => move(event, index)}
          >
            <GoalMark goal={option} size={8} />
            <span>{option ? option.title : 'No goal'}</span>
            {checked && <Check size={13} aria-hidden="true" />}
          </button>
        )
      })}
    </div>
  )
}

/** The form that names a drawn entry, says how it counts and toward which goal. */
function EntryEditor({
  prompt,
  goals,
  onSave,
  onCancel
}: {
  prompt: Extract<Prompt, { kind: 'edit' }>
  goals: LaneGoal[]
  onSave: (title: string, productive: boolean, goalId: string | null) => void
  onCancel: () => void
}) {
  const [title, setTitle] = useState(prompt.entry?.title ?? '')
  const [count, setCount] = useState<Count>(
    prompt.entry && !prompt.entry.productive ? 'distraction' : 'work'
  )
  const [goalId, setGoalId] = useState<string | null>(prompt.entry?.goalId ?? null)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (title.trim()) onSave(title.trim(), count === 'work', count === 'work' ? goalId : null)
  }
  return (
    <form className="tempo-entry-editor" onSubmit={submit}>
      <Input
        autoFocus
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="What did you do?"
        aria-label="Title"
        maxLength={200}
        className="h-8"
      />
      <p className="tempo-entry-editor-range">
        {timeLabel(prompt.startMs)}–{timeLabel(prompt.endMs)} ·{' '}
        {formatDuration(prompt.endMs - prompt.startMs)}
      </p>
      <SettingsSegmented
        aria-label="Counts as"
        value={count}
        onChange={setCount}
        options={[
          { value: 'work', label: 'Work' },
          { value: 'distraction', label: 'Distraction' }
        ]}
        className="tempo-entry-editor-count"
      />
      {count === 'work' && goals.length > 0 && (
        <div>
          <p className="tempo-goal-list-heading">Counts toward</p>
          <GoalList goals={goals} current={goalId} onPick={setGoalId} />
        </div>
      )}
      <div className="tempo-entry-editor-actions">
        <Button type="button" variant="ghost" size="xs" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="xs" disabled={!title.trim()}>
          {prompt.entry ? 'Save' : 'Add'}
        </Button>
      </div>
    </form>
  )
}

/**
 * The calendar column beside the Timeline. Right-click a calendar event to
 * count it as work (toward one of the long-term goals) or as distraction;
 * drag across empty past time to add an entry of your own. Entries stay in
 * Tempo and never reach the real calendar.
 */
export const CalendarLane = forwardRef<CalendarLaneHandle, CalendarLaneProps>(function CalendarLane(
  { startMs, endMs, pxPerMinute, limitMs, events, entries, goals, calendarColor, actions, gridRef },
  ref
) {
  const laneRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ anchorMs: number; pointerId: number; inGrid: boolean } | null>(null)
  const [draft, setDraft] = useState<{ startMs: number; endMs: number; inGrid: boolean } | null>(
    null
  )
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [menuTarget, setMenuTarget] = useState<
    { kind: 'event'; event: CalendarEvent } | { kind: 'entry'; entry: TimeEntry } | null
  >(null)
  const menu = useMenuAnchor()
  const returnFocus = useRef<HTMLElement | null>(null)
  const goalById = useMemo(() => new Map(goals.map((goal) => [goal.id, goal])), [goals])

  const y = (ms: number) => ((ms - startMs) / 60_000) * pxPerMinute
  const msAt = (clientY: number) => {
    const top = laneRef.current?.getBoundingClientRect().top ?? 0
    return startMs + ((clientY - top) / pxPerMinute) * 60_000
  }

  const byCalendarEvent = useMemo(
    () =>
      new Map(
        entries
          .filter((entry) => entry.calendarEventId)
          .map((entry) => [entry.calendarEventId as string, entry])
      ),
    [entries]
  )
  const drawn = useMemo(() => entries.filter((entry) => !entry.calendarEventId), [entries])
  const drawnById = useMemo(() => new Map(drawn.map((entry) => [entry.id, entry])), [drawn])
  const packed = packCalendarEvents([
    ...events,
    ...drawn.map((entry) => ({
      id: `entry:${entry.id}`,
      calendarId: DRAWN_CALENDAR,
      title: entry.title,
      startMs: entry.startMs,
      endMs: entry.endMs,
      allDay: false
    }))
  ]).filter(({ event }) => event.endMs > startMs && event.startMs < endMs)
  const lanes = Math.max(1, ...packed.map((item) => item.lane + 1))

  // A drag in the lane, or forwarded from empty time in the Timeline column.
  const beginDrag = (event: PointerEvent<HTMLDivElement>, inGrid: boolean) => {
    if (event.button !== 0) return
    const anchorMs = snapToStep(msAt(event.clientY))
    if (anchorMs >= limitMs) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { anchorMs, pointerId: event.pointerId, inGrid }
    setPrompt(null)
    setDraft({ startMs: anchorMs, endMs: Math.min(limitMs, anchorMs + ENTRY_STEP_MS), inGrid })
  }
  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) beginDrag(event, false)
  }
  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    setDraft({
      ...entryDraftFromDrag(current.anchorMs, msAt(event.clientY), startMs, limitMs),
      inGrid: current.inGrid
    })
  }
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    const next = entryDraftFromDrag(current.anchorMs, msAt(event.clientY), startMs, limitMs)
    drag.current = null
    if (next.endMs - next.startMs < MIN_ENTRY_MS) {
      setDraft(null)
      return
    }
    setDraft({ ...next, inGrid: current.inGrid })
    setPrompt({ kind: 'edit', key: DRAFT_KEY, entry: null, ...next })
  }
  const cancelDrag = () => {
    drag.current = null
    setDraft(null)
  }
  useImperativeHandle(ref, () => ({
    pointerDown: (event) => beginDrag(event, true),
    pointerMove: moveDrag,
    pointerUp: endDrag,
    pointerCancel: cancelDrag,
    editEntry: (timeEntryId) => {
      const entry = drawnById.get(timeEntryId)
      if (entry) window.setTimeout(() => editEntry(entry), 0)
    },
    openEntryMenu: (timeEntryId, event) => {
      const entry = entries.find((item) => item.id === timeEntryId)
      if (!entry) return
      openMenu(
        entry.calendarEventId
          ? {
              kind: 'event',
              event: events.find((item) => item.id === entry.calendarEventId) ?? {
                id: entry.calendarEventId,
                calendarId: entry.calendarId ?? '',
                title: entry.title,
                startMs: entry.startMs,
                endMs: entry.endMs,
                allDay: false
              }
            }
          : { kind: 'entry', entry },
        event,
        event.currentTarget
      )
    }
  }))

  const closePrompt = () => {
    setPrompt(null)
    setDraft(null)
  }
  const editEntry = (entry: TimeEntry) =>
    setPrompt({
      kind: 'edit',
      key: `entry:${entry.id}`,
      entry,
      startMs: entry.startMs,
      endMs: entry.endMs
    })
  // Counting as work asks for the goal first; without goals it counts at once.
  const countAsWork = (event: CalendarEvent | null, entry: TimeEntry | null) => {
    if (!goals.length) {
      if (event) actions.classify(event, true, null)
      else if (entry) actions.update(entry, { productive: true })
      return
    }
    const key = event ? event.id : `entry:${entry!.id}`
    // After the menu has closed, so the popover can take focus.
    window.setTimeout(() => setPrompt({ kind: 'goal', key, event, entry }), 0)
  }

  const openMenu = (
    target: NonNullable<typeof menuTarget>,
    event: { clientX: number; clientY: number; preventDefault: () => void },
    element: HTMLElement
  ) => {
    returnFocus.current = element
    setMenuTarget(target)
    menu.openAtPointer(event as never)
  }

  const itemKeyDown = (
    event: KeyboardEvent<HTMLDivElement>,
    target: NonNullable<typeof menuTarget>
  ) => {
    const element = event.currentTarget
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault()
      const box = element.getBoundingClientRect()
      openMenu(
        target,
        { clientX: box.left + 8, clientY: box.top + 12, preventDefault: () => {} },
        element
      )
      return
    }
    if (target.kind !== 'entry') return
    if (event.key === 'Enter') {
      event.preventDefault()
      editEntry(target.entry)
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault()
      actions.remove(target.entry)
    }
  }

  const menuEvent = menuTarget?.kind === 'event' ? menuTarget.event : null
  const menuEntry =
    menuTarget?.kind === 'entry'
      ? menuTarget.entry
      : menuEvent
        ? (byCalendarEvent.get(menuEvent.id) ?? null)
        : null
  const menuCount: Count | '' = menuEntry ? (menuEntry.productive ? 'work' : 'distraction') : ''

  const promptContent = (current: Prompt) =>
    current.kind === 'edit' ? (
      <EntryEditor
        prompt={current}
        goals={goals}
        onCancel={closePrompt}
        onSave={(title, productive, goalId) => {
          if (current.entry) actions.update(current.entry, { title, productive, goalId })
          else
            actions.create({
              title,
              productive,
              goalId,
              startMs: current.startMs,
              endMs: current.endMs
            })
          closePrompt()
        }}
      />
    ) : (
      <div className="tempo-goal-prompt">
        <p className="tempo-goal-list-heading">
          <span>{current.event?.title || current.entry?.title}</span> counts toward
        </p>
        <GoalList
          autoFocus
          goals={goals}
          current={
            current.entry?.goalId ??
            (current.event ? (byCalendarEvent.get(current.event.id)?.goalId ?? null) : null)
          }
          onPick={(goalId) => {
            if (current.event) actions.classify(current.event, true, goalId)
            else if (current.entry) actions.update(current.entry, { productive: true, goalId })
            closePrompt()
          }}
        />
      </div>
    )

  const withPrompt = (key: string, element: ReactElement) =>
    prompt?.key === key ? (
      <Popover key={key} open onOpenChange={(open) => !open && closePrompt()}>
        <PopoverAnchor asChild>{element}</PopoverAnchor>
        <PopoverContent side="left" align="start" collisionPadding={12} className="w-64 p-0">
          {promptContent(prompt)}
        </PopoverContent>
      </Popover>
    ) : (
      element
    )

  return (
    <div
      ref={laneRef}
      className="tempo-cal-lane"
      role="group"
      aria-label="Calendar. Drag across past time to add an entry."
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={cancelDrag}
    >
      {packed.map(({ event, lane }) => {
        const isDrawn = event.calendarId === DRAWN_CALENDAR
        const entry = isDrawn
          ? drawnById.get(event.id.slice('entry:'.length))
          : byCalendarEvent.get(event.id)
        const state = entry ? (entry.productive ? 'focused' : 'distracted') : null
        const goal = entry?.goalId ? goalById.get(entry.goalId) : undefined
        const top = y(Math.max(event.startMs, startMs))
        const height = Math.max(12, y(Math.min(event.endMs, endMs)) - top - 2)
        const target = isDrawn
          ? ({ kind: 'entry', entry: entry! } as const)
          : ({ kind: 'event', event } as const)
        const countLabel =
          state === 'focused'
            ? `counted as work${goal ? ` toward ${goal.title}` : ''}`
            : state
              ? 'counted as distraction'
              : ''
        return withPrompt(
          event.id,
          <div
            key={event.id}
            tabIndex={0}
            className={cn(
              'tempo-cal-event',
              isDrawn && 'is-entry',
              state && `is-counted is-${state}`,
              event.startMs >= limitMs && 'is-upcoming'
            )}
            style={
              {
                top,
                height,
                left: `${(lane / lanes) * 100}%`,
                width: `calc(${100 / lanes}% - 2px)`,
                '--calendar-color': isDrawn
                  ? `var(--day-${state})`
                  : calendarColor(event.calendarId)
              } as CSSProperties
            }
            title={`${event.title}, ${timeLabel(event.startMs)}–${timeLabel(event.endMs)}${event.location ? `, ${event.location}` : ''}${countLabel ? `, ${countLabel}` : ''}`}
            aria-label={`${event.title}, ${timeLabel(event.startMs)} to ${timeLabel(event.endMs)}${countLabel ? `, ${countLabel}` : ''}`}
            onContextMenu={(pointer) => openMenu(target, pointer, pointer.currentTarget)}
            onDoubleClick={() => isDrawn && entry && editEntry(entry)}
            onKeyDown={(key) => itemKeyDown(key, target)}
          >
            <span>
              {state && <span className={cn('tempo-day-dot', `is-${state}`)} aria-hidden="true" />}
              {event.title}
            </span>
            {height >= 30 && (
              <time>
                {timeLabel(event.startMs)}–{timeLabel(event.endMs)}
              </time>
            )}
            {goal && height >= 44 && (
              <span className="tempo-cal-event-goal">
                <GoalMark goal={goal} size={6} />
                {goal.title}
              </span>
            )}
          </div>
        )
      })}
      {draft &&
        (() => {
          const ghost = withPrompt(
            DRAFT_KEY,
            <div
              key={DRAFT_KEY}
              className={cn('tempo-cal-draft', draft.inGrid && 'is-in-grid')}
              style={{
                top: y(draft.startMs),
                height: Math.max(6, y(draft.endMs) - y(draft.startMs) - 2)
              }}
              aria-hidden="true"
            >
              <span>
                {timeLabel(draft.startMs)}–{timeLabel(draft.endMs)}
              </span>
            </div>
          )
          return draft.inGrid && gridRef.current ? createPortal(ghost, gridRef.current) : ghost
        })()}
      <AnchoredMenu
        anchor={menu.anchor}
        onClose={menu.close}
        onClosed={() => {
          if (!prompt) returnFocus.current?.focus()
        }}
        className="min-w-[210px]"
      >
        {menuEvent && menuEvent.startMs >= limitMs ? (
          <DropdownMenuLabel className="font-normal text-muted-foreground">
            Only past events can be counted
          </DropdownMenuLabel>
        ) : (
          <DropdownMenuRadioGroup
            value={menuCount}
            onValueChange={(value) => {
              if (value === 'work') countAsWork(menuEvent, menuEvent ? null : menuEntry)
              else if (value === 'distraction') {
                if (menuEvent) actions.classify(menuEvent, false)
                else if (menuEntry) actions.update(menuEntry, { productive: false })
              } else if (menuEvent) actions.classify(menuEvent, null)
            }}
          >
            {menuEvent && <DropdownMenuRadioItem value="">Not Counted</DropdownMenuRadioItem>}
            <DropdownMenuRadioItem value="work">
              Count as Work{goals.length ? '…' : ''}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="distraction">Count as Distraction</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        )}
        {menuEntry?.productive && goals.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => countAsWork(menuEvent, menuEvent ? null : menuEntry)}>
              <Target size={14} />
              Change Goal…
            </DropdownMenuItem>
          </>
        )}
        {menuTarget?.kind === 'entry' && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                const entry = menuTarget.entry
                window.setTimeout(() => editEntry(entry), 0)
              }}
            >
              <Pencil size={14} />
              Edit…
              <DropdownMenuShortcut>↵</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.remove(menuTarget.entry)}>
              <Trash2 size={14} />
              Delete
              <DropdownMenuShortcut>⌫</DropdownMenuShortcut>
            </DropdownMenuItem>
          </>
        )}
      </AnchoredMenu>
    </div>
  )
})

import {
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  useMemo,
  useRef,
  useState
} from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import type { CalendarEvent } from 'shared/calendar'
import type { TimeEntry } from 'shared'
import { formatDuration } from '../lib/activityByCategoryWidgetHelpers'
import { packCalendarEvents } from '../lib/calendarComparison'
import { snapToStep, ENTRY_STEP_MS, MIN_ENTRY_MS, entryDraftFromDrag } from '../lib/timeEntries'
import { cn } from '../lib/utils'
import { AnchoredMenu, useMenuAnchor } from './planner/AnchoredMenu'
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

export interface CalendarLaneActions {
  classify: (event: CalendarEvent, productive: boolean | null) => void
  create: (draft: { title: string; startMs: number; endMs: number; productive: boolean }) => void
  update: (entry: TimeEntry, changes: { title?: string; productive?: boolean }) => void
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
  calendarColor: (calendarId: string) => string
  actions: CalendarLaneActions
}

const timeLabel = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })

const DRAWN_CALENDAR = '__tempo_entry__'

type Editing = {
  /** The entry being renamed, or null for a new one. */
  entry: TimeEntry | null
  startMs: number
  endMs: number
}

/** The form that names a drawn entry and says how it counts. */
function EntryEditor({
  editing,
  onSave,
  onCancel
}: {
  editing: Editing
  onSave: (title: string, productive: boolean) => void
  onCancel: () => void
}) {
  const [title, setTitle] = useState(editing.entry?.title ?? '')
  const [count, setCount] = useState<Count>(
    editing.entry && !editing.entry.productive ? 'distraction' : 'work'
  )
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (title.trim()) onSave(title.trim(), count === 'work')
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
        {timeLabel(editing.startMs)}–{timeLabel(editing.endMs)} ·{' '}
        {formatDuration(editing.endMs - editing.startMs)}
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
      <div className="tempo-entry-editor-actions">
        <Button type="button" variant="ghost" size="xs" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="xs" disabled={!title.trim()}>
          {editing.entry ? 'Save' : 'Add'}
        </Button>
      </div>
    </form>
  )
}

/**
 * The calendar column beside the Timeline. Right-click a calendar event to
 * count it as work or distraction; drag across empty past time to add an
 * entry of your own. Entries stay in Tempo and never reach the real calendar.
 */
export function CalendarLane({
  startMs,
  endMs,
  pxPerMinute,
  limitMs,
  events,
  entries,
  calendarColor,
  actions
}: CalendarLaneProps) {
  const laneRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ anchorMs: number; pointerId: number } | null>(null)
  const [draft, setDraft] = useState<{ startMs: number; endMs: number } | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [menuTarget, setMenuTarget] = useState<
    { kind: 'event'; event: CalendarEvent } | { kind: 'entry'; entry: TimeEntry } | null
  >(null)
  const menu = useMenuAnchor()
  const returnFocus = useRef<HTMLElement | null>(null)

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

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.target !== event.currentTarget) return
    const anchorMs = snapToStep(msAt(event.clientY))
    if (anchorMs >= limitMs) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { anchorMs, pointerId: event.pointerId }
    setEditing(null)
    setDraft({ startMs: anchorMs, endMs: Math.min(limitMs, anchorMs + ENTRY_STEP_MS) })
  }
  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return
    setDraft(entryDraftFromDrag(drag.current.anchorMs, msAt(event.clientY), startMs, limitMs))
  }
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return
    const next = entryDraftFromDrag(drag.current.anchorMs, msAt(event.clientY), startMs, limitMs)
    drag.current = null
    if (next.endMs - next.startMs < MIN_ENTRY_MS) {
      setDraft(null)
      return
    }
    setDraft(next)
    setEditing({ entry: null, ...next })
  }

  const closeEditor = () => {
    setEditing(null)
    setDraft(null)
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
      setEditing({ entry: target.entry, startMs: target.entry.startMs, endMs: target.entry.endMs })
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

  return (
    <div
      ref={laneRef}
      className="tempo-cal-lane"
      role="group"
      aria-label="Calendar. Drag across past time to add an entry."
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={() => {
        drag.current = null
        setDraft(null)
      }}
    >
      {packed.map(({ event, lane }) => {
        const entry =
          event.calendarId === DRAWN_CALENDAR
            ? drawnById.get(event.id.slice('entry:'.length))!
            : byCalendarEvent.get(event.id)
        const isDrawn = event.calendarId === DRAWN_CALENDAR
        const state = entry ? (entry.productive ? 'focused' : 'distracted') : null
        const top = y(Math.max(event.startMs, startMs))
        const height = Math.max(12, y(Math.min(event.endMs, endMs)) - top - 2)
        const target = isDrawn
          ? ({ kind: 'entry', entry: entry! } as const)
          : ({ kind: 'event', event } as const)
        const countLabel =
          state === 'focused' ? 'counted as work' : state ? 'counted as distraction' : ''
        const body = (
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
            onDoubleClick={() =>
              isDrawn && entry && setEditing({ entry, startMs: entry.startMs, endMs: entry.endMs })
            }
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
          </div>
        )
        if (!isDrawn || editing?.entry?.id !== entry?.id) return body
        return (
          <Popover key={event.id} open onOpenChange={(open) => !open && closeEditor()}>
            <PopoverAnchor asChild>{body}</PopoverAnchor>
            <PopoverContent side="left" align="start" collisionPadding={12} className="w-64 p-0">
              <EntryEditor
                editing={editing!}
                onCancel={closeEditor}
                onSave={(title, productive) => {
                  actions.update(entry!, { title, productive })
                  closeEditor()
                }}
              />
            </PopoverContent>
          </Popover>
        )
      })}
      {draft && (
        <Popover
          open={Boolean(editing && !editing.entry)}
          onOpenChange={(open) => !open && closeEditor()}
        >
          <PopoverAnchor asChild>
            <div
              className="tempo-cal-draft"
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
          </PopoverAnchor>
          {editing && !editing.entry && (
            <PopoverContent side="left" align="start" collisionPadding={12} className="w-64 p-0">
              <EntryEditor
                editing={editing}
                onCancel={closeEditor}
                onSave={(title, productive) => {
                  actions.create({
                    title,
                    productive,
                    startMs: editing.startMs,
                    endMs: editing.endMs
                  })
                  closeEditor()
                }}
              />
            </PopoverContent>
          )}
        </Popover>
      )}
      <AnchoredMenu
        anchor={menu.anchor}
        onClose={menu.close}
        onClosed={() => returnFocus.current?.focus()}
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
              const productive = value === 'work' ? true : value === 'distraction' ? false : null
              if (menuEvent) actions.classify(menuEvent, productive)
              else if (menuEntry && productive !== null) actions.update(menuEntry, { productive })
            }}
          >
            {menuEvent && <DropdownMenuRadioItem value="">Not Counted</DropdownMenuRadioItem>}
            <DropdownMenuRadioItem value="work">Count as Work</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="distraction">Count as Distraction</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        )}
        {menuTarget?.kind === 'entry' && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                const entry = menuTarget.entry
                window.setTimeout(
                  () => setEditing({ entry, startMs: entry.startMs, endMs: entry.endMs }),
                  0
                )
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
}

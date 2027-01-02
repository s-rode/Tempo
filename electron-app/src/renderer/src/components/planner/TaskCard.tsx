import {
  ArrowRight,
  ArrowUpToLine,
  CalendarPlus,
  Check,
  Clock,
  Footprints,
  MoreHorizontal,
  Pencil,
  Play,
  Repeat,
  Target,
  Trash2,
  Undo2
} from 'lucide-react'
import { KeyboardEvent, ReactElement, ReactNode, useEffect, useRef, useState } from 'react'
import {
  BACKLOG,
  addDays,
  goalColorVar,
  relativeDayLabel,
  repeatLabel,
  waitingLabel,
  waitingLevel,
  weekStartOf,
  type PlannerGoal,
  type PlannerTask,
  type RepeatRule
} from '../../lib/plannerModel'
import { displayMinutes } from '../../lib/taskEstimate'
import { cn } from '../../lib/utils'
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '../ui/dropdown-menu'
import { AnchoredMenu, useMenuAnchor } from './AnchoredMenu'
import { GoalChip, GoalMark } from './GoalBits'
import type { Planner } from './usePlanner'

const ESTIMATES = [15, 25, 30, 45, 60, 90, 120, 180]
const REPEATS: RepeatRule[] = ['daily', 'weekdays', 'weekly']

export interface TaskCardProps {
  task: PlannerTask
  dateKey: string
  todayKey: string
  goals: PlannerGoal[]
  planner: Planner
  /** Position among the open tasks of its day, for keyboard reordering. */
  index: number
  openCount: number
  variant?: 'card' | 'row'
  /** Leading element, such as the queue number. */
  lead?: ReactNode
  inFocus?: boolean
  dimmed?: boolean
  canStart?: boolean
  onStart?: () => void
  dragging?: boolean
  onDragStart?: () => void
  onDragEnd?: () => void
}

/**
 * One planned task. Everything on it is reachable three ways, as on the Mac:
 * directly (click, drag, double-click to rename), from the context menu, and
 * from the keyboard while the card has focus.
 */
export function TaskCard({
  task,
  dateKey,
  todayKey,
  goals,
  planner,
  index,
  openCount,
  variant = 'card',
  lead,
  inFocus = false,
  dimmed = false,
  canStart = false,
  onStart,
  dragging = false,
  onDragStart,
  onDragEnd
}: TaskCardProps): ReactElement {
  const menu = useMenuAnchor()
  const menuOpen = Boolean(menu.anchor)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(task.text)
  const cardRef = useRef<HTMLDivElement>(null)
  const done = task.completedAtMs !== null
  const upcoming = Boolean(task.upcoming)
  const goal = goals.find((entry) => entry.id === task.goalId) || null
  const isToday = dateKey === todayKey
  const isPast = dateKey < todayKey
  const inBacklog = dateKey === BACKLOG
  const waiting = waitingLevel(task, todayKey)
  const waitingText = waitingLabel(task, todayKey)
  const activeGoals = goals.filter(
    (entry) => entry.completedAtMs === null || entry.id === task.goalId
  )
  useEffect(() => {
    if (!editing) setText(task.text)
  }, [task.text, editing])

  const rename = () => {
    setEditing(false)
    const next = text.trim()
    if (next && next !== task.text) planner.updateTask(task, dateKey, { text: next })
    else setText(task.text)
    cardRef.current?.focus()
  }
  const moveTo = (toDateKey: string, toIndex: number) =>
    planner.moveTask(task, dateKey, toDateKey, toIndex, { fromIndex: index })
  const nextMonday = addDays(weekStartOf(todayKey), 7)
  const destinations = [
    { key: todayKey, label: 'Today' },
    { key: addDays(todayKey, 1), label: 'Tomorrow' },
    { key: nextMonday, label: 'Next Week' }
  ].filter((entry) => entry.key !== dateKey)
  const weekDays = Array.from({ length: 7 }, (_, offset) =>
    addDays(weekStartOf(isPast || inBacklog ? todayKey : dateKey), offset)
  ).filter(
    (key) => key >= todayKey && key !== dateKey && !destinations.some((entry) => entry.key === key)
  )

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (editing || event.target !== event.currentTarget) return
    const handle = (action: () => void) => {
      event.preventDefault()
      action()
    }
    if (event.key === ' ') return handle(() => planner.setCompleted(task, dateKey, !done))
    if (event.key === 'Enter' && event.metaKey) {
      if (canStart && onStart) handle(onStart)
      return
    }
    if (event.key === 'Enter' || event.key === 'F2') return handle(() => setEditing(true))
    if (event.key === 'Backspace' || event.key === 'Delete')
      return handle(() => planner.deleteTask(task, dateKey))
    if (done) return
    if (inBacklog) {
      if (event.altKey && (event.key === 'ArrowRight' || event.key === 'ArrowLeft'))
        handle(() => moveTo(todayKey, 500))
      return
    }
    if (event.altKey && event.key === 'ArrowUp' && index > 0)
      return handle(() => moveTo(dateKey, index - 1))
    if (event.altKey && event.key === 'ArrowDown' && index < openCount - 1)
      return handle(() => moveTo(dateKey, index + 1))
    if (event.altKey && event.key === 'ArrowRight')
      return handle(() => moveTo(addDays(dateKey < todayKey ? todayKey : dateKey, 1), 500))
    if (event.altKey && event.key === 'ArrowLeft' && addDays(dateKey, -1) >= todayKey)
      return handle(() => moveTo(addDays(dateKey, -1), 500))
  }

  return (
    <div
      ref={cardRef}
      role="listitem"
      tabIndex={0}
      data-task-id={task.id}
      className={cn(
        'planner-task',
        variant === 'row' && 'is-row',
        done && 'is-done',
        dimmed && 'is-dimmed',
        inFocus && 'is-in-focus',
        dragging && 'is-dragging',
        upcoming && 'is-upcoming',
        waiting === 2 && 'is-overdue',
        menuOpen && 'is-menu-open'
      )}
      style={{ ['--goal' as string]: goalColorVar(goal?.color) }}
      draggable={!done && !editing}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', task.text)
        onDragStart?.()
      }}
      onDragEnd={onDragEnd}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => {
        if (!editing) menu.openAtPointer(event)
      }}
      aria-label={`${task.text}${goal ? `, goal ${goal.title}` : ''}${task.repeat ? `, repeats ${repeatLabel(task.repeat, task.repeatFromDateKey || dateKey).replace(/^Every/, 'every')}` : ''}${waitingText ? `, ${waitingText.replace(' · ', ', ')}` : ''}${done ? ', completed' : ''}${upcoming ? ', added when the day comes' : ''}`}
      title={upcoming ? 'Repeating task, added to this day when it comes' : undefined}
    >
      {lead}
      {upcoming ? (
        <span className="planner-check" aria-hidden="true">
          <Repeat size={9} strokeWidth={2.4} />
        </span>
      ) : (
        <button
          type="button"
          className="planner-check"
          aria-label={`Mark ${task.text} ${done ? 'not done' : 'done'}`}
          title={done ? 'Mark as not done' : 'Mark as done'}
          onClick={() => planner.setCompleted(task, dateKey, !done)}
        >
          <Check size={11} strokeWidth={3.2} aria-hidden="true" />
        </button>
      )}
      <div className="planner-task-body">
        {editing ? (
          <textarea
            autoFocus
            rows={1}
            className="planner-task-edit"
            value={text}
            maxLength={500}
            aria-label="Task title"
            onFocus={(event) => event.target.select()}
            onChange={(event) => setText(event.target.value.replace(/\n/g, ' '))}
            onBlur={rename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                rename()
              }
              if (event.key === 'Escape') {
                setText(task.text)
                setEditing(false)
                cardRef.current?.focus()
              }
            }}
          />
        ) : (
          <p className="planner-task-title" onDoubleClick={() => setEditing(true)}>
            {task.text}
          </p>
        )}
        {(goal || task.estimatedMinutes || waitingText || task.repeat || inFocus) && (
          <div className="planner-task-meta">
            {inFocus && (
              <span className="planner-task-live">
                <i aria-hidden="true" />
                In focus
              </span>
            )}
            {goal && <GoalChip goal={goal} />}
            {task.estimatedMinutes ? (
              <span className="planner-task-estimate">{displayMinutes(task.estimatedMinutes)}</span>
            ) : null}
            {task.repeat && (
              <span
                className="planner-task-repeat"
                title={`Repeats ${repeatLabel(task.repeat, task.repeatFromDateKey || dateKey).replace(/^Every/, 'every')}`}
              >
                <Repeat size={10} aria-hidden="true" />
                {repeatLabel(task.repeat, task.repeatFromDateKey || dateKey, true)}
              </span>
            )}
            {waitingText && (
              <span className="planner-task-waiting" data-level={waiting}>
                {waiting > 0 && <Clock size={10} aria-hidden="true" />}
                {/* Breaks only between the two parts when the card is narrow. */}
                {waitingText.replace(/ (?!put)/g, '\u00a0')}
              </span>
            )}
          </div>
        )}
      </div>
      <div className="planner-task-actions">
        {canStart && onStart && !done && (
          <button
            type="button"
            className="planner-icon-button is-accent"
            aria-label={`Start working on ${task.text}`}
            title="Start working (⌘↵)"
            onClick={onStart}
          >
            <Play size={12} fill="currentColor" aria-hidden="true" />
          </button>
        )}
        {inBacklog && (
          <button
            type="button"
            className="planner-icon-button"
            aria-label={`Add ${task.text} to today`}
            title="Add to today (⌥→)"
            onClick={() => moveTo(todayKey, 500)}
          >
            <CalendarPlus size={13} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="planner-icon-button"
          aria-label={`Actions for ${task.text}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={menu.openBelow}
        >
          <MoreHorizontal size={14} aria-hidden="true" />
        </button>
        <AnchoredMenu
          anchor={menu.anchor}
          onClose={menu.close}
          onClosed={() => {
            if (!cardRef.current?.querySelector('textarea')) cardRef.current?.focus()
          }}
          className="min-w-[210px]"
        >
          {canStart && onStart && !done && (
            <>
              <DropdownMenuItem onSelect={onStart}>
                <Play size={14} />
                Start Working
                <DropdownMenuShortcut>⌘↵</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {inBacklog && (
            <>
              <DropdownMenuItem onSelect={() => moveTo(todayKey, 500)}>
                <CalendarPlus size={14} />
                Add to Today
                <DropdownMenuShortcut>⌥→</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => moveTo(todayKey, 0)}>
                <ArrowUpToLine size={14} />
                Do First Today
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {!upcoming && (
            <DropdownMenuItem onSelect={() => planner.setCompleted(task, dateKey, !done)}>
              {done ? <Undo2 size={14} /> : <Check size={14} />}
              {done ? 'Mark as Not Done' : 'Mark as Done'}
              <DropdownMenuShortcut>Space</DropdownMenuShortcut>
            </DropdownMenuItem>
          )}
          {!done && !upcoming && !inFocus && (
            <DropdownMenuItem onSelect={() => planner.askFirstStep({ task, dateKey })}>
              <Footprints size={14} />
              Smaller First Step…
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => window.setTimeout(() => setEditing(true), 0)}>
            <Pencil size={14} />
            Rename
            <DropdownMenuShortcut>↵</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Target size={14} />
              Goal
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-[200px]">
              <DropdownMenuRadioGroup
                value={task.goalId || ''}
                onValueChange={(value) =>
                  planner.updateTask(task, dateKey, { goalId: value || null })
                }
              >
                <DropdownMenuRadioItem value="">No Goal</DropdownMenuRadioItem>
                {activeGoals.length > 0 && <DropdownMenuSeparator />}
                {activeGoals.map((entry) => (
                  <DropdownMenuRadioItem key={entry.id} value={entry.id}>
                    <span className="flex min-w-0 items-center gap-2">
                      <GoalMark goal={entry} size={9} />
                      <span className="truncate">{entry.title}</span>
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Clock size={14} />
              Estimate
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={String(task.estimatedMinutes || 0)}
                onValueChange={(value) =>
                  planner.updateTask(task, dateKey, { estimatedMinutes: Number(value) || null })
                }
              >
                <DropdownMenuRadioItem value="0">None</DropdownMenuRadioItem>
                <DropdownMenuSeparator />
                {[
                  ...new Set([...ESTIMATES, task.estimatedMinutes || 15].sort((a, b) => a - b))
                ].map((minutes) => (
                  <DropdownMenuRadioItem key={minutes} value={String(minutes)}>
                    {displayMinutes(minutes)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {!inBacklog && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Repeat size={14} />
                Repeat
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="min-w-[180px]">
                <DropdownMenuRadioGroup
                  value={task.repeat || ''}
                  onValueChange={(value) =>
                    planner.setRepeat(task, dateKey, (value || null) as RepeatRule | null)
                  }
                >
                  <DropdownMenuRadioItem value="">Never</DropdownMenuRadioItem>
                  <DropdownMenuSeparator />
                  {REPEATS.map((rule) => (
                    <DropdownMenuRadioItem key={rule} value={rule}>
                      {repeatLabel(
                        rule,
                        rule === task.repeat && task.repeatFromDateKey
                          ? task.repeatFromDateKey
                          : isPast
                            ? todayKey
                            : dateKey
                      )}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {!done && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <ArrowRight size={14} />
                Move to
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {destinations
                  .filter((entry) => !inBacklog || entry.key !== todayKey)
                  .map((entry) => (
                    <DropdownMenuItem key={entry.key} onSelect={() => moveTo(entry.key, 500)}>
                      {entry.label}
                    </DropdownMenuItem>
                  ))}
                {weekDays.length > 0 && <DropdownMenuSeparator />}
                {weekDays.map((key) => (
                  <DropdownMenuItem key={key} onSelect={() => moveTo(key, 500)}>
                    {relativeDayLabel(key, todayKey)}
                  </DropdownMenuItem>
                ))}
                {!inBacklog && !upcoming && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => moveTo(BACKLOG, 500)}>
                      Backlog
                    </DropdownMenuItem>
                  </>
                )}
                {index > 0 && !isPast && !inBacklog && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => moveTo(dateKey, 0)}>
                      {isToday ? 'Front of the Queue' : 'Top of the Day'}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => planner.deleteTask(task, dateKey)}
          >
            <Trash2 size={14} />
            {upcoming ? 'Skip This Day' : 'Delete'}
            <DropdownMenuShortcut>⌫</DropdownMenuShortcut>
          </DropdownMenuItem>
        </AnchoredMenu>
      </div>
    </div>
  )
}

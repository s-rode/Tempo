import { ReactElement, RefObject, useEffect, useRef, useState } from 'react'
import { BACKLOG, groupBacklog, type PlannerGoal, type PlannerTask } from '../../lib/plannerModel'
import { cn } from '../../lib/utils'
import { PaneResizeHandle } from '../layout/PaneResizeHandle'
import { AddTask } from './AddTask'
import { TaskCard } from './TaskCard'
import type { Planner, TaskDrag } from './usePlanner'

const WIDTH_KEY = 'tempoPlanBacklogWidth'
const MIN_WIDTH = 220
const DEFAULT_WIDTH = 276
const MAX_WIDTH = 520
/** What always stays for the week or the queue beside it. */
const REST_MIN_WIDTH = 360

/**
 * The chosen width, and how much of it fits right now. A small window narrows
 * the backlog without forgetting the choice.
 */
function useBacklogWidth(panelRef: RefObject<HTMLElement | null>): {
  maxWidth: number
  shownWidth: number
  resize: (next: number) => void
} {
  const [width, setWidth] = useState(() => Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_WIDTH)
  const [room, setRoom] = useState(Infinity)
  useEffect(() => {
    const body = panelRef.current?.parentElement
    if (!body) return
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width))
    observer.observe(body)
    return () => observer.disconnect()
  }, [panelRef])
  const maxWidth = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, room - REST_MIN_WIDTH))
  return {
    maxWidth,
    shownWidth: Math.min(maxWidth, Math.max(MIN_WIDTH, width)),
    resize: (next: number) => {
      localStorage.setItem(WIDTH_KEY, String(Math.round(next)))
      setWidth(next)
    }
  }
}

/**
 * Tasks without a day, beside the week and the queue. Drag one onto a day to
 * plan it, or drop a planned one here to take it off its day. Whatever has
 * waited too long is always at the top.
 */
export function BacklogPanel({
  tasks,
  todayKey,
  goals,
  planner,
  matches,
  defaultGoalId = null,
  drag,
  onDrag,
  inputRef
}: {
  tasks: PlannerTask[]
  todayKey: string
  goals: PlannerGoal[]
  planner: Planner
  matches: (task: PlannerTask) => boolean
  defaultGoalId?: string | null
  drag: TaskDrag | null
  onDrag: (drag: TaskDrag | null) => void
  inputRef: RefObject<HTMLInputElement | null>
}): ReactElement {
  const panelRef = useRef<HTMLElement>(null)
  const { shownWidth, maxWidth, resize } = useBacklogWidth(panelRef)
  const [over, setOver] = useState(false)
  const accepts = Boolean(drag && drag.dateKey !== BACKLOG && !drag.task.upcoming)
  const { overdue, leftOver, rest } = groupBacklog(tasks, todayKey)

  const section = (title: string, entries: PlannerTask[], extra?: ReactElement, hot = false) =>
    entries.length > 0 && (
      <section className="planner-backlog-group" aria-label={title}>
        <header className={cn(hot && 'is-overdue')}>
          <h4>{title}</h4>
          <span>{entries.length}</span>
          {extra}
        </header>
        <div role="list">
          {entries.map((task) => (
            <div key={task.id} className="planner-slot">
              <TaskCard
                task={task}
                dateKey={BACKLOG}
                todayKey={todayKey}
                goals={goals}
                planner={planner}
                index={task.position}
                openCount={tasks.length}
                dimmed={!matches(task)}
                dragging={drag?.task.id === task.id}
                onDragStart={() => onDrag({ task, dateKey: BACKLOG })}
                onDragEnd={() => onDrag(null)}
              />
            </div>
          ))}
        </div>
      </section>
    )

  return (
    <>
      <aside
        ref={panelRef}
        style={{ width: shownWidth }}
        className={cn('planner-backlog', accepts && over && 'is-drop-target')}
        aria-label="Backlog"
        onDragOver={(event) => {
          if (!accepts) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          if (!over) setOver(true)
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          setOver(false)
          if (accepts && drag)
            planner.moveTask(drag.task, drag.dateKey, BACKLOG, tasks.length, {
              fromIndex: drag.task.position
            })
          onDrag(null)
        }}
      >
        <header className="planner-backlog-header">
          <h3>Backlog</h3>
          {tasks.length > 0 && <span>{tasks.length}</span>}
        </header>
        <AddTask
          ref={inputRef}
          dateKey={BACKLOG}
          goals={goals}
          planner={planner}
          defaultGoalId={defaultGoalId}
          label="New task for the backlog"
          scope="backlog"
        />
        <div className="planner-backlog-scroll">
          {section('Waiting Too Long', overdue, undefined, true)}
          {section(
            'Left Over',
            leftOver,
            <button
              type="button"
              disabled={planner.busy}
              title="Add all of these to today’s queue"
              onClick={() => planner.addAllToToday(leftOver, todayKey)}
            >
              Add All to Today
            </button>
          )}
          {section(overdue.length || leftOver.length ? 'Everything Else' : 'Tasks', rest)}
          {tasks.length === 0 && (
            <p className="planner-day-empty">Tasks without a day wait here until you plan them.</p>
          )}
        </div>
      </aside>
      <PaneResizeHandle
        ariaLabel="Resize backlog"
        value={shownWidth}
        min={MIN_WIDTH}
        max={maxWidth}
        defaultValue={DEFAULT_WIDTH}
        onValueChange={resize}
      />
    </>
  )
}

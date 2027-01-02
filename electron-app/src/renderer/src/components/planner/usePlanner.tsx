import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { toast } from '../../hooks/use-toast'
import { scheduleGoalProfileRefresh } from '../../lib/goalProfileRefresh'
import {
  BACKLOG,
  dateFromKey,
  moveTaskInWeek,
  repeatLabel,
  type RepeatRule,
  type PlannerGoal,
  type PlannerTask,
  type PlannerWeek
} from '../../lib/plannerModel'
import { trpc } from '../../utils/trpc'
import { ToastAction } from '../ui/toast'

/** A task that was just added without a goal, waiting for one to be picked. */
export type GoalPrompt = { task: PlannerTask; dateKey: string; scope: string }

/** The task being dragged and where it came from; shared by all planner views. */
export type TaskDrag = { task: PlannerTask; dateKey: string }

type ContextResult = {
  effectiveContextChanged: boolean
  classificationContextFingerprint: string
  profilePending: boolean
}

/**
 * Every planner change on one place: the mutations, cache refreshes, the
 * classifier refresh a changed plan needs, and a single-level Undo (toast
 * button or Command-Z) for the last change.
 */
export function usePlanner(weekStartKey?: string) {
  const { token } = useAuth()
  const auth = { token: token || '' }
  const utils = trpc.useContext()
  const undoRef = useRef<(() => void) | null>(null)
  // Kept here rather than in the entry field, so the prompt survives the
  // field being replaced (the empty queue turns into a list on the first task).
  const [goalPrompt, setGoalPrompt] = useState<GoalPrompt | null>(null)
  const dismissGoalPrompt = useCallback(() => setGoalPrompt(null), [])
  const [firstStepFor, askFirstStep] = useState<TaskDrag | null>(null)
  const { data: rememberedGoals } = trpc.planner.getRememberedGoals.useQuery(auth, {
    enabled: !!token,
    staleTime: 60_000
  })

  const refresh = useCallback(() => {
    void utils.planner.getWeek.invalidate()
    void utils.planner.getGoals.invalidate()
    void utils.planner.getRememberedGoals.invalidate()
    void utils.goals.getDailyPlan.invalidate()
    void utils.goals.getActiveContext.invalidate()
  }, [utils])

  const settled = useCallback(
    (result: ContextResult) => {
      refresh()
      if (result.effectiveContextChanged) void window.api?.refreshCurrentActivity()
      scheduleGoalProfileRefresh(result, () => utils.goals.getActiveContext.fetch(auth))
    },
    [refresh, utils, token]
  )
  const failed = (title: string) => (error: { message: string }) => {
    refresh()
    toast({ title, description: error.message, variant: 'destructive' })
  }

  const add = trpc.planner.addTask.useMutation({
    onSuccess: settled,
    onError: failed('Could not add the task')
  })
  const update = trpc.planner.updateTask.useMutation({
    onSuccess: settled,
    onError: failed('Could not change the task')
  })
  const complete = trpc.planner.setTaskCompleted.useMutation({
    onSuccess: settled,
    onError: failed('Could not update the task')
  })
  const remove = trpc.planner.deleteTask.useMutation({
    onSuccess: settled,
    onError: failed('Could not delete the task')
  })
  const restore = trpc.planner.restoreTask.useMutation({
    onSuccess: settled,
    onError: failed('Could not restore the task')
  })
  const repeat = trpc.planner.setTaskRepeat.useMutation({
    onSuccess: settled,
    onError: failed('Could not change how the task repeats')
  })
  const move = trpc.planner.moveTask.useMutation({
    onSuccess: settled,
    onError: failed('Could not move the task')
  })
  const firstStep = trpc.planner.addFirstStep.useMutation({
    onSuccess: settled,
    onError: failed('Could not add the first step')
  })
  // Upcoming copies of repeating tasks are previews: changes to them go to
  // the repeating task, and moving one makes it a real task.
  const routine = trpc.planner.updateRoutine.useMutation({
    onSuccess: settled,
    onError: failed('Could not change the repeating task')
  })
  const skip = trpc.planner.skipRoutineDay.useMutation({
    onSuccess: settled,
    onError: failed('Could not skip the day')
  })
  const moveCopy = trpc.planner.moveRoutineCopy.useMutation({
    onSuccess: settled,
    onError: failed('Could not move the task')
  })

  const offerUndo = useCallback((title: string, action: () => void) => {
    undoRef.current = action
    toast({
      title,
      action: (
        <ToastAction
          altText="Undo the last plan change"
          onClick={() => {
            if (undoRef.current === action) undoRef.current = null
            action()
          }}
        >
          Undo
        </ToastAction>
      )
    })
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.key.toLowerCase() !== 'z')
        return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"]')) return
      if (!undoRef.current) return
      event.preventDefault()
      const action = undoRef.current
      undoRef.current = null
      action()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const moveTask = useCallback(
    (
      task: PlannerTask,
      fromDateKey: string,
      toDateKey: string,
      toIndex: number,
      options: { undoable?: boolean; fromIndex?: number } = {}
    ) => {
      if (task.upcoming && task.routineId) {
        const routineId = task.routineId
        moveCopy.mutate(
          // Moved from the menu or keyboard, it keeps its place at the top of the day.
          { ...auth, routineId, fromDateKey, toDateKey, toIndex: toIndex >= 500 ? 0 : toIndex },
          {
            onSuccess: (outcome) => {
              if (options.undoable === false) return
              offerUndo('Task moved', () => {
                remove.mutate({ ...auth, dateKey: toDateKey, taskId: outcome.result.id })
                skip.mutate({ ...auth, routineId, dateKey: fromDateKey, skipped: false })
              })
            }
          }
        )
        return
      }
      // Show the drop at once; the server answer replaces it a moment later.
      if (weekStartKey)
        utils.planner.getWeek.setData({ ...auth, weekStartKey }, (current) =>
          current
            ? (moveTaskInWeek(
                current as PlannerWeek,
                task.id,
                fromDateKey,
                toDateKey,
                toIndex
              ) as typeof current)
            : current
        )
      move.mutate(
        { ...auth, taskId: task.id, fromDateKey, toDateKey, toIndex },
        {
          onSuccess: () => {
            if (options.undoable === false) return
            offerUndo(
              fromDateKey === toDateKey
                ? 'Queue order changed'
                : toDateKey === BACKLOG
                  ? 'Moved to the backlog'
                  : 'Task moved',
              () =>
                move.mutate({
                  ...auth,
                  taskId: task.id,
                  fromDateKey: toDateKey,
                  toDateKey: fromDateKey,
                  toIndex: options.fromIndex ?? task.position
                })
            )
          }
        }
      )
    },
    [auth.token, weekStartKey, move, moveCopy, remove, skip, offerUndo, utils]
  )

  /** Plans several backlog tasks for today in one go, undone in one go too. */
  const addAllToToday = async (tasks: PlannerTask[], todayKey: string) => {
    const shift = (from: string, to: string) => async () => {
      for (const task of tasks)
        await move.mutateAsync({
          ...auth,
          taskId: task.id,
          fromDateKey: from,
          toDateKey: to,
          toIndex: 500
        })
    }
    try {
      await shift(BACKLOG, todayKey)()
    } catch {
      return // The failed move has said so itself.
    }
    offerUndo(
      tasks.length === 1 ? 'Task added to today' : `${tasks.length} tasks added to today`,
      () => void shift(todayKey, BACKLOG)().catch(() => undefined)
    )
  }

  /** Puts a small step at the front of today; the task itself waits in the backlog. */
  const addFirstStep = (task: PlannerTask, dateKey: string, text: string) =>
    firstStep.mutate(
      { ...auth, dateKey, taskId: task.id, text },
      {
        onSuccess: (outcome) =>
          offerUndo('First step added to today', () => {
            remove.mutate({ ...auth, dateKey: outcome.todayKey, taskId: outcome.result.id })
            if (dateKey !== BACKLOG)
              move.mutate({
                ...auth,
                taskId: task.id,
                fromDateKey: BACKLOG,
                toDateKey: dateKey,
                toIndex: task.position
              })
          })
      }
    )

  const setCompleted = (task: PlannerTask, dateKey: string, completed: boolean) => {
    // An upcoming copy can't be done before its day comes.
    if (task.upcoming) return
    complete.mutate(
      { ...auth, dateKey, taskId: task.id, completed },
      {
        onSuccess: () =>
          offerUndo(completed ? 'Task completed' : 'Task reopened', () =>
            complete.mutate({ ...auth, dateKey, taskId: task.id, completed: !completed })
          )
      }
    )
  }

  const dropPromptFor = (taskId: string) =>
    setGoalPrompt((current) => (current?.task.id === taskId ? null : current))

  const deleteTask = (task: PlannerTask, dateKey: string) => {
    if (task.upcoming && task.routineId) {
      const routineId = task.routineId
      const day = dateFromKey(dateKey).toLocaleDateString('en-US', { weekday: 'long' })
      return skip.mutate(
        { ...auth, routineId, dateKey, skipped: true },
        {
          onSuccess: () =>
            offerUndo(`Skipped on ${day}`, () =>
              skip.mutate({ ...auth, routineId, dateKey, skipped: false })
            )
        }
      )
    }
    dropPromptFor(task.id)
    return remove.mutate(
      { ...auth, dateKey, taskId: task.id },
      {
        onSuccess: () => offerUndo('Task deleted', () => restore.mutate({ ...auth, dateKey, task }))
      }
    )
  }

  const addTask = (
    dateKey: string,
    task: { text: string; goalId: string | null; estimatedMinutes: number | null }
  ) => add.mutateAsync({ ...auth, dateKey, ...task })

  const updateTask = (
    task: PlannerTask,
    dateKey: string,
    changes: { text?: string; goalId?: string | null; estimatedMinutes?: number | null }
  ) => {
    if (task.upcoming && task.routineId)
      return routine.mutate({ ...auth, routineId: task.routineId, dateKey, ...changes })
    if (changes.goalId !== undefined) dropPromptFor(task.id)
    update.mutate({ ...auth, dateKey, taskId: task.id, ...changes })
  }

  const setRepeat = (task: PlannerTask, dateKey: string, rule: RepeatRule | null) => {
    const before = task.repeat ?? null
    if (before === rule) return
    if (task.upcoming && task.routineId) {
      const routineId = task.routineId
      const startDateKey = task.repeatFromDateKey || undefined
      return routine.mutate(
        { ...auth, routineId, dateKey, repeat: rule },
        {
          onSuccess: () => {
            // A stopped repeat is gone; there is nothing to put back.
            if (!rule || !before) return
            offerUndo(`Repeats ${repeatLabel(rule, dateKey).replace(/^Every/, 'every')}`, () =>
              routine.mutate({ ...auth, routineId, dateKey, repeat: before, startDateKey })
            )
          }
        }
      )
    }
    repeat.mutate(
      { ...auth, dateKey, taskId: task.id, repeat: rule },
      {
        onSuccess: () =>
          offerUndo(
            rule
              ? `Repeats ${repeatLabel(rule, dateKey).replace(/^Every/, 'every')}`
              : 'Stopped repeating',
            () => repeat.mutate({ ...auth, dateKey, taskId: task.id, repeat: before })
          )
      }
    )
  }

  return {
    auth,
    refresh,
    addTask,
    updateTask,
    moveTask,
    addAllToToday,
    addFirstStep,
    firstStepFor,
    askFirstStep,
    setCompleted,
    setRepeat,
    deleteTask,
    rememberedGoals,
    goalPrompt,
    promptForGoal: setGoalPrompt,
    dismissGoalPrompt,
    busy: add.isLoading || move.isLoading || moveCopy.isLoading
  }
}

export type Planner = ReturnType<typeof usePlanner>
export type { PlannerGoal, PlannerTask, PlannerWeek }

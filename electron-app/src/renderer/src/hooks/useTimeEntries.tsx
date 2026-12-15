import { useMemo } from 'react'
import type { TimeEntry } from 'shared'
import type { CalendarEvent } from 'shared/calendar'
import type { CalendarLaneActions, LaneGoal } from '../components/CalendarLane'
import { ToastAction } from '../components/ui/toast'
import { useAuth } from '../contexts/AuthContext'
import { trpc } from '../utils/trpc'
import { toast } from './use-toast'

const NO_ENTRIES: TimeEntry[] = []
const NO_GOALS: LaneGoal[] = []

/** The day's time entries and the actions that change them. */
export function useTimeEntries(startDateMs: number, endDateMs: number) {
  const { token } = useAuth()
  const utils = trpc.useContext()
  const { data } = trpc.timeEntries.list.useQuery(
    { token: token || '', startDateMs, endDateMs },
    { enabled: Boolean(token), refetchOnWindowFocus: true }
  )
  // Work can be credited to a long-term goal when the planner is in use.
  const { data: source } = trpc.planner.getSource.useQuery(
    { token: token || '' },
    { enabled: Boolean(token) }
  )
  const { data: plannerGoals } = trpc.planner.getGoals.useQuery(
    { token: token || '' },
    { enabled: Boolean(token) && source?.source === 'planner' }
  )
  const goals = useMemo<LaneGoal[]>(
    () =>
      source?.source === 'planner' && plannerGoals
        ? (plannerGoals as Array<LaneGoal & { completedAtMs: number | null }>)
            .filter((goal) => goal.completedAtMs === null)
            .map(({ id, title, color, icon }) => ({ id, title, color, icon }))
        : NO_GOALS,
    [source?.source, plannerGoals]
  )
  // An entry changes what every total counts, not just this column.
  const refresh = () => {
    void utils.timeEntries.list.invalidate()
    void utils.activeWindowEvents.getEventsForDateRange.invalidate()
    void utils.analytics.getPeriod.invalidate()
    void utils.analytics.getInsights.invalidate()
  }
  const failed = (title: string) => (error: { message: string }) =>
    toast({ title, description: error.message, variant: 'destructive' })

  const classify = trpc.timeEntries.classifyCalendarEvent.useMutation({
    onSuccess: refresh,
    onError: failed('Could not count this event')
  })
  const create = trpc.timeEntries.create.useMutation({
    onSuccess: refresh,
    onError: failed('Could not add this time')
  })
  const update = trpc.timeEntries.update.useMutation({
    onSuccess: refresh,
    onError: failed('Could not change this entry')
  })
  const remove = trpc.timeEntries.remove.useMutation({
    onSuccess: refresh,
    onError: failed('Could not delete this entry')
  })

  const entries = (data as TimeEntry[] | undefined) ?? NO_ENTRIES
  const actions: CalendarLaneActions = {
    classify: (event: CalendarEvent, productive: boolean | null, goalId?: string | null) => {
      if (!token) return
      const existing = entries.find((entry) => entry.calendarEventId === event.id)
      if (productive === null) {
        if (existing) remove.mutate({ token, id: existing.id })
        return
      }
      classify.mutate({
        token,
        calendarEventId: event.id,
        calendarId: event.calendarId,
        title: event.title || 'Calendar event',
        startMs: event.startMs,
        endMs: event.endMs,
        productive,
        goalId: productive ? (goalId ?? null) : null
      })
    },
    create: (draft) => token && create.mutate({ token, ...draft }),
    update: (entry, changes) => token && update.mutate({ token, id: entry.id, ...changes }),
    remove: (entry) => {
      if (!token) return
      remove.mutate(
        { token, id: entry.id },
        {
          onSuccess: () =>
            toast({
              title: `Deleted “${entry.title}”`,
              action: (
                <ToastAction
                  altText="Undo delete"
                  onClick={() =>
                    create.mutate({
                      token,
                      title: entry.title,
                      startMs: entry.startMs,
                      endMs: entry.endMs,
                      productive: entry.productive,
                      goalId: entry.goalId
                    })
                  }
                >
                  Undo
                </ToastAction>
              )
            })
        }
      )
    }
  }
  return { entries, goals, actions }
}

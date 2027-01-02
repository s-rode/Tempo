import { describe, expect, test } from 'bun:test'
import {
  BACKLOG,
  dropIndex,
  formatClock,
  goalForNewTask,
  groupBacklog,
  moveTaskInWeek,
  parseQuickTask,
  relativeDayLabel,
  waitingLabel,
  waitingLevel,
  weekRangeLabel,
  weekStartOf,
  type PlannerTask,
  type PlannerWeek
} from './plannerModel'

const goals = [
  { id: 'g-thesis', title: 'Finish my thesis', completedAtMs: null },
  { id: 'g-fit', title: 'Run a half marathon', completedAtMs: null },
  { id: 'g-french', title: 'French B2', completedAtMs: null },
  { id: 'g-old', title: 'Freelance site', completedAtMs: 5 }
]
const task = (id: string, position: number): PlannerTask => ({
  id,
  text: id,
  position,
  completedAtMs: null
})
const week = (): PlannerWeek => ({
  weekStartKey: '2026-11-16',
  todayKey: '2026-11-18',
  days: [
    { dateKey: '2026-11-18', open: [task('a', 0), task('b', 1), task('c', 2)], done: [] },
    { dateKey: '2026-11-19', open: [task('x', 0)], done: [] }
  ]
})
const order = (value: PlannerWeek, dateKey: string) =>
  value.days.find((day) => day.dateKey === dateKey)!.open.map((entry) => entry.id)

describe('planner quick entry', () => {
  test('a trailing tag links the goal and keeps the estimate', () => {
    expect(parseQuickTask('Draft chapter 3 #thesis 45m', goals)).toEqual({
      text: 'Draft chapter 3',
      goalId: 'g-thesis',
      estimatedMinutes: 45
    })
    expect(parseQuickTask('Draft chapter 3 1h 30m #finish', goals)).toEqual({
      text: 'Draft chapter 3',
      goalId: 'g-thesis',
      estimatedMinutes: 90
    })
  })

  test('a leading tag works too', () => {
    expect(parseQuickTask('#run Long run 12 km', goals)).toEqual({
      text: 'Long run 12 km',
      goalId: 'g-fit',
      estimatedMinutes: null
    })
  })

  test('ambiguous, unknown and achieved goals leave the text alone', () => {
    expect(parseQuickTask('Fix issue #f', goals).goalId).toBeNull()
    expect(parseQuickTask('Fix issue #f', goals).text).toBe('Fix issue #f')
    expect(parseQuickTask('Reply about #1234', goals).text).toBe('Reply about #1234')
    expect(parseQuickTask('Invoice #freelance', goals).goalId).toBeNull()
  })

  test('a plain title stays untouched', () => {
    expect(parseQuickTask('  Call the landlord  ', goals)).toEqual({
      text: 'Call the landlord',
      goalId: null,
      estimatedMinutes: null
    })
  })
})

describe('planner week model', () => {
  test('reordering inside a day', () => {
    expect(order(moveTaskInWeek(week(), 'c', '2026-11-18', '2026-11-18', 0), '2026-11-18')).toEqual(
      ['c', 'a', 'b']
    )
  })

  test('moving to another day removes it from the first', () => {
    const moved = moveTaskInWeek(week(), 'a', '2026-11-18', '2026-11-19', 1)
    expect(order(moved, '2026-11-18')).toEqual(['b', 'c'])
    expect(order(moved, '2026-11-19')).toEqual(['x', 'a'])
    expect(moved.days[0].open.map((entry) => entry.position)).toEqual([0, 1])
  })

  test('an unknown task changes nothing', () => {
    const before = week()
    expect(moveTaskInWeek(before, 'zzz', '2026-11-18', '2026-11-19', 0)).toBe(before)
  })

  test('drop index ignores the dragged task itself', () => {
    const day = week().days[0]
    expect(dropIndex(day, 'a', 'c')).toBe(1)
    expect(dropIndex(day, 'c', 'a')).toBe(0)
    expect(dropIndex(day, 'a', null)).toBe(2)
    expect(dropIndex(day, 'x', null)).toBe(3)
  })

  test('labels', () => {
    expect(weekStartOf('2026-11-22')).toBe('2026-11-16')
    expect(weekRangeLabel('2026-11-16', 'en-US')).toBe('Nov 16–22, 2026')
    expect(weekRangeLabel('2026-11-30', 'en-US')).toBe('Nov 30 – Dec 6, 2026')
    expect(relativeDayLabel('2026-11-19', '2026-11-18', 'en-US')).toBe('Tomorrow')
    expect(relativeDayLabel('2026-11-21', '2026-11-18', 'en-US')).toBe('Saturday')
    expect(formatClock(65_000)).toBe('1:05')
    expect(formatClock(3_725_000)).toBe('1:02:05')
  })
})

describe('goal for a new task', () => {
  const goals = [
    { id: 'masters', completedAtMs: null },
    { id: 'old', completedAtMs: 1 }
  ]
  const remembered = { flashcards: 'masters', gym: 'old' }

  test('a name used before starts with its last goal', () => {
    expect(goalForNewTask({ text: 'Flashcards', goalId: null }, null, remembered, goals)).toEqual({
      goalId: 'masters',
      remembered: true
    })
  })

  test('a typed #goal and a goal filter come first', () => {
    expect(
      goalForNewTask({ text: 'flashcards', goalId: 'x' }, null, remembered, goals).goalId
    ).toBe('x')
    expect(
      goalForNewTask({ text: 'flashcards', goalId: null }, 'y', remembered, goals).goalId
    ).toBe('y')
  })

  test('a finished goal is not suggested', () => {
    expect(goalForNewTask({ text: 'gym', goalId: null }, null, remembered, goals).goalId).toBeNull()
  })
})

describe('the backlog', () => {
  const today = '2026-11-18'
  const waiting = (id: string, since: string, missedDays = 0, returned: string | null = null) => ({
    ...task(id, 0),
    waitingSinceDateKey: since,
    missedDays,
    returnedDateKey: returned
  })

  test('a task stands out by age or by how often it was put off', () => {
    expect(waitingLevel(waiting('a', '2026-11-12'), today)).toBe(0)
    expect(waitingLevel(waiting('a', '2026-11-11'), today)).toBe(1)
    expect(waitingLevel(waiting('a', '2026-11-04'), today)).toBe(2)
    expect(waitingLevel(waiting('a', '2026-11-16', 2), today)).toBe(1)
    expect(waitingLevel(waiting('a', '2026-11-15', 3), today)).toBe(2)
    // Planned for later: it isn't waiting yet.
    expect(waitingLevel(waiting('a', '2026-12-24'), today)).toBe(0)
    expect(waitingLevel({ ...waiting('a', '2026-10-01', 9), completedAtMs: 5 }, today)).toBe(0)
  })

  test('labels say how long and how often, once it matters', () => {
    expect(waitingLabel(waiting('a', '2026-11-17'), today)).toBe('')
    expect(waitingLabel(waiting('a', '2026-11-17', 1), today)).toBe('put off 1×')
    expect(waitingLabel(waiting('a', '2026-11-08'), today)).toBe('10 days')
    expect(waitingLabel(waiting('a', '2026-10-25', 4), today)).toBe('24 days · put off 4×')
  })

  test('what has waited too long comes first, then what was left over today', () => {
    const groups = groupBacklog(
      [
        waiting('new', today),
        waiting('left', '2026-11-17', 1, today),
        waiting('old', '2026-11-08'),
        waiting('avoided', '2026-11-14', 4, today),
        waiting('ancient', '2026-10-01')
      ],
      today
    )
    expect(groups.overdue.map((entry) => entry.id)).toEqual(['avoided', 'ancient'])
    expect(groups.leftOver.map((entry) => entry.id)).toEqual(['left'])
    expect(groups.rest.map((entry) => entry.id)).toEqual(['old', 'new'])
  })

  test('tasks move between the backlog and a day', () => {
    const start = { ...week(), backlog: [task('later', 0)] }
    const planned = moveTaskInWeek(start, 'later', BACKLOG, '2026-11-18', 1)
    expect(order(planned, '2026-11-18')).toEqual(['a', 'later', 'b', 'c'])
    expect(planned.backlog).toEqual([])
    const back = moveTaskInWeek(planned, 'b', '2026-11-18', BACKLOG, 0)
    expect(order(back, '2026-11-18')).toEqual(['a', 'later', 'c'])
    expect(back.backlog?.map((entry) => entry.id)).toEqual(['b'])
    expect(back.days).toHaveLength(2)
  })
})

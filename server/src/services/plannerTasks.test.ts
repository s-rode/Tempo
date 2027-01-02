import { describe, expect, test } from 'bun:test';
import type { GoalTask } from '../models/goalPlan';
import {
  BACKLOG,
  addDays,
  addDueRoutines,
  insertOpenTask,
  isDateKey,
  movedTask,
  normalizeTasks,
  rememberedGoals,
  removeTask,
  repeatsOn,
  settleUnfinished,
  taskNameKey,
  upcomingRoutineCopies,
  weekDayKeys,
  weekStartOf,
} from './plannerTasks';

const task = (id: string, position: number, completedAtMs: number | null = null): GoalTask => ({
  id,
  text: id,
  position,
  completedAtMs,
});
const ids = (tasks: GoalTask[]) => tasks.map((entry) => entry.id);

describe('planner task helpers', () => {
  test('recognizes real calendar days only', () => {
    expect(isDateKey('2026-11-18')).toBe(true);
    expect(isDateKey('2026-02-30')).toBe(false);
    expect(isDateKey('18.11.2026')).toBe(false);
  });

  test('weeks start on Monday and survive month and year edges', () => {
    expect(weekStartOf('2026-11-18')).toBe('2026-11-16');
    expect(weekStartOf('2026-11-16')).toBe('2026-11-16');
    expect(weekStartOf('2026-11-22')).toBe('2026-11-16');
    expect(weekStartOf('2027-01-01')).toBe('2026-12-28');
    expect(weekDayKeys('2026-12-28')).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
  });

  test('inserting clamps the index and keeps finished tasks after the queue', () => {
    const day = [task('a', 0), task('b', 1), task('done', 0, 5)];
    expect(ids(insertOpenTask(day, task('new', 0), 1))).toEqual(['a', 'new', 'b', 'done']);
    expect(ids(insertOpenTask(day, task('new', 0), 99))).toEqual(['a', 'b', 'new', 'done']);
    expect(ids(insertOpenTask(day, task('new', 0), -3))).toEqual(['new', 'a', 'b', 'done']);
    expect(insertOpenTask(day, task('new', 0), 1).map((entry) => entry.position)).toEqual([
      0, 1, 2, 0,
    ]);
  });

  test('moving inside one day reorders without duplicating', () => {
    const day = [task('a', 0), task('b', 1), task('c', 2)];
    expect(ids(insertOpenTask(day, day[2], 0))).toEqual(['c', 'a', 'b']);
  });

  test('a finished task dropped into a queue becomes open again', () => {
    const moved = insertOpenTask([task('a', 0)], task('was-done', 0, 9), 0);
    expect(moved[0]).toMatchObject({ id: 'was-done', completedAtMs: null, position: 0 });
  });

  test('removing renumbers the remaining queue', () => {
    const left = removeTask([task('a', 0), task('b', 1), task('c', 2)], 'a');
    expect(left.map((entry) => [entry.id, entry.position])).toEqual([
      ['b', 0],
      ['c', 1],
    ]);
  });

  test('normalizing repairs gaps in positions', () => {
    expect(
      normalizeTasks([task('b', 7), task('a', 3)]).map((entry) => [entry.id, entry.position])
    ).toEqual([
      ['a', 0],
      ['b', 1],
    ]);
  });
});

describe('the backlog', () => {
  const settle = (fields: Partial<Parameters<typeof settleUnfinished>[0]>) =>
    settleUnfinished({
      today: [],
      backlog: [],
      earlier: [],
      todayKey: '2026-11-18',
      dueRoutineIds: new Set(),
      ...fields,
    });

  test('unfinished tasks go back to the backlog with the missed day counted', () => {
    const { today, backlog } = settle({
      today: [task('today', 0), task('today-done', 0, 3)],
      backlog: [task('waiting', 0)],
      earlier: [
        { dateKey: '2026-11-17', tasks: [task('tue', 0), task('tue-done', 0, 2)] },
        {
          dateKey: '2026-11-16',
          tasks: [{ ...task('mon', 0), waitingSinceDateKey: '2026-11-02', missedDays: 2 }],
        },
      ],
    });
    expect(ids(today)).toEqual(['today', 'today-done']);
    expect(ids(backlog)).toEqual(['waiting', 'mon', 'tue']);
    expect(backlog.map((entry) => entry.position)).toEqual([0, 1, 2]);
    expect(backlog[1]).toMatchObject({
      waitingSinceDateKey: '2026-11-02',
      missedDays: 3,
      returnedDateKey: '2026-11-18',
    });
    expect(backlog[2]).toMatchObject({ waitingSinceDateKey: '2026-11-17', missedDays: 1 });
  });

  test('tasks carried along before the backlog existed bring their trail with them', () => {
    const { backlog } = settle({
      earlier: [
        {
          dateKey: '2026-11-17',
          tasks: [{ ...task('old', 0), carriedFromDateKey: '2026-11-13' }],
        },
      ],
    });
    // Missed on the 13th, 14th, 15th, 16th and 17th.
    expect(backlog[0]).toMatchObject({
      waitingSinceDateKey: '2026-11-13',
      missedDays: 5,
      carriedFromDateKey: null,
    });
  });

  test('settling twice never duplicates a task', () => {
    const earlier = [{ dateKey: '2026-11-17', tasks: [task('tue', 0)] }];
    const once = settle({ earlier });
    const twice = settle({ ...once, earlier });
    expect(ids(twice.backlog)).toEqual(['tue']);
    expect(twice.backlog[0].missedDays).toBe(1);
  });

  test('the task of a session running past midnight stays in the queue', () => {
    const { today, backlog } = settle({
      today: [task('today', 0)],
      earlier: [{ dateKey: '2026-11-17', tasks: [task('active', 0), task('other', 1)] }],
      activeTaskId: 'active',
    });
    expect(ids(today)).toEqual(['active', 'today']);
    expect(today[0].missedDays).toBe(0);
    expect(ids(backlog)).toEqual(['other']);
  });

  test('a repeating task returns with its next day, and is never there twice', () => {
    const copy = (id: string) => ({ ...task(id, 0), routineId: 'r1' });
    const earlier = [
      { dateKey: '2026-11-16', tasks: [copy('mon')] },
      { dateKey: '2026-11-17', tasks: [copy('tue')] },
    ];
    const due = settle({ earlier, dueRoutineIds: new Set(['r1']) });
    expect(ids(due.today)).toEqual(['tue']);
    expect(due.today[0].missedDays).toBe(1);
    expect(due.backlog).toEqual([]);

    const notDue = settle({ earlier });
    expect(ids(notDue.backlog)).toEqual(['tue']);
    expect(ids(settle({ ...notDue, dueRoutineIds: new Set(['r1']) }).today)).toEqual(['tue']);

    const already = settle({ today: [copy('wed')], earlier });
    expect(ids(already.today)).toEqual(['wed']);
    expect(already.backlog).toEqual([]);
  });

  test('moving a task on does not reset how long it has been waiting', () => {
    const put = { ...task('a', 0), waitingSinceDateKey: '2026-11-10', missedDays: 2 };
    expect(movedTask(put, BACKLOG, '2026-11-25', '2026-11-18')).toMatchObject({
      waitingSinceDateKey: '2026-11-10',
      missedDays: 2,
    });
  });

  test('a task planned ahead only waits from its day, or from when it lost it', () => {
    const ahead = { ...task('a', 0), waitingSinceDateKey: '2026-12-10', missedDays: 0 };
    const earlier = movedTask(ahead, '2026-12-10', '2026-11-20', '2026-11-18');
    expect(earlier.waitingSinceDateKey).toBe('2026-11-20');
    const waiting = movedTask(ahead, '2026-12-10', BACKLOG, '2026-11-18');
    expect(waiting.waitingSinceDateKey).toBe('2026-11-18');
  });
});

describe('remembered goals', () => {
  const named = (id: string, text: string, goalId: string | null, position = 0): GoalTask => ({
    id,
    text,
    position,
    completedAtMs: null,
    goalId,
  });

  test('a name keeps the goal it was last linked to, ignoring case and spacing', () => {
    const remembered = rememberedGoals(
      [
        { dateKey: '2026-11-20', tasks: [named('b', 'Flashcards', 'masters')] },
        { dateKey: '2026-11-18', tasks: [named('a', 'flashcards', 'language')] },
        { dateKey: '2026-11-21', tasks: [named('c', '  flashcards  ', null)] },
      ],
      new Set(['masters', 'language'])
    );
    expect(remembered).toEqual({ flashcards: 'masters' });
    expect(taskNameKey('  Write  Thesis. ')).toBe('write thesis');
  });

  test('finished or deleted goals fall back to the earlier goal', () => {
    const remembered = rememberedGoals(
      [
        { dateKey: '2026-11-18', tasks: [named('a', 'Gym', 'health')] },
        { dateKey: '2026-11-19', tasks: [named('b', 'Gym', 'finished')] },
      ],
      new Set(['health'])
    );
    expect(remembered).toEqual({ gym: 'health' });
  });
});

describe('repeating tasks', () => {
  test('daily, weekdays and weekly rules', () => {
    // 2026-11-16 is a Monday.
    const daily = { repeat: 'daily' as const, startDateKey: '2026-11-18' };
    expect(repeatsOn(daily, '2026-11-17')).toBe(false);
    expect(repeatsOn(daily, '2026-11-22')).toBe(true);
    const weekdays = { repeat: 'weekdays' as const, startDateKey: '2026-11-16' };
    expect(repeatsOn(weekdays, '2026-11-20')).toBe(true);
    expect(repeatsOn(weekdays, '2026-11-21')).toBe(false);
    const weekly = { repeat: 'weekly' as const, startDateKey: '2026-11-18' };
    expect(repeatsOn(weekly, '2026-11-25')).toBe(true);
    expect(repeatsOn(weekly, '2026-11-26')).toBe(false);
  });
});

describe('upcoming copies of repeating tasks', () => {
  const routine = (fields: Partial<Parameters<typeof upcomingRoutineCopies>[0][number]> = {}) => ({
    id: 'r1',
    text: 'Flashcards',
    goalId: null,
    estimatedMinutes: 20,
    repeat: 'daily' as const,
    startDateKey: '2026-11-16',
    lastAddedDateKey: '2026-11-18',
    ...fields,
  });
  const today = '2026-11-18';

  test('shows a copy on each upcoming day the task repeats on', () => {
    expect(upcomingRoutineCopies([routine()], [], '2026-11-19', today)).toHaveLength(1);
    const weekdays = routine({ repeat: 'weekdays' });
    expect(upcomingRoutineCopies([weekdays], [], '2026-11-21', today)).toHaveLength(0);
  });

  test('shows none on today or earlier days, which hold real copies', () => {
    expect(upcomingRoutineCopies([routine()], [], today, today)).toHaveLength(0);
    expect(upcomingRoutineCopies([routine()], [], '2026-11-17', today)).toHaveLength(0);
  });

  test('shows none where a copy is already planned or the day was skipped', () => {
    const planned = [
      {
        id: 't1',
        text: 'Flashcards',
        estimatedMinutes: 20,
        position: 0,
        completedAtMs: null,
        goalId: null,
        carriedFromDateKey: null,
        routineId: 'r1',
      },
    ];
    expect(upcomingRoutineCopies([routine()], planned, '2026-11-19', today)).toHaveLength(0);
    const skipped = routine({ skippedDateKeys: ['2026-11-20'] });
    expect(upcomingRoutineCopies([skipped], [], '2026-11-20', today)).toHaveLength(0);
    expect(upcomingRoutineCopies([skipped], [], '2026-11-21', today)).toHaveLength(1);
  });

  test('a skipped day gets no copy when it comes', () => {
    const skipped = routine({ lastAddedDateKey: '2026-11-17', skippedDateKeys: [today] });
    const { tasks, added } = addDueRoutines([], [skipped], today, () => 'new');
    expect(tasks).toHaveLength(0);
    expect(added).toHaveLength(0);
  });
});

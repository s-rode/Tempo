import { beforeEach, describe, expect, jest, mock, test } from 'bun:test';

const users = { findById: jest.fn() };
const goalPlans = { find: jest.fn(), findOne: jest.fn(), updateOne: jest.fn() };

mock.module('../models/user', () => ({ User: users }));
const routines = { find: jest.fn(), updateMany: jest.fn() };
mock.module('../models/goalPlan', () => ({ GoalPlanModel: goalPlans }));
const runtimes = { findOne: jest.fn() };
mock.module('../models/focusRuntime', () => ({ FocusRuntimeModel: runtimes }));
mock.module('../models/plannerRoutine', () => ({ PlannerRoutineModel: routines }));

const { forgetPlannerState, forgetRollover, getPlannerState, rollOverUnfinished } = await import(
  './plannerState'
);

const lean = (value: unknown) => ({ lean: jest.fn().mockResolvedValue(value) });
const userWith = (settings: Record<string, unknown> | undefined) =>
  users.findById.mockReturnValue({
    select: jest.fn().mockReturnValue(lean(settings ? { electronAppSettings: settings } : null)),
  });
const task = (id: string, position: number, completedAtMs: number | null = null) => ({
  id,
  text: id,
  position,
  completedAtMs,
});
const plansAre = (today: unknown[] | null, backlog: unknown[] | null = null) =>
  goalPlans.findOne.mockImplementation(({ scope }: { scope: string }) => {
    const tasks = scope === 'backlog' ? backlog : today;
    return lean(tasks && { tasks });
  });
/** What was written to each record, by scope and day. */
const written = (key: string) =>
  goalPlans.updateOne.mock.calls.find(([filter]: any[]) => filter.periodKey === key)?.[1].$set
    .tasks as any[];
const NOW = new Date(2026, 10, 18, 10, 0).getTime();

describe('planner carry-over', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    forgetRollover('user-1');
    forgetPlannerState('user-1');
    goalPlans.updateOne.mockResolvedValue({});
    runtimes.findOne.mockReturnValue({ select: () => lean(null) });
    plansAre(null);
    routines.find.mockReturnValue(lean([]));
    routines.updateMany.mockResolvedValue({});
  });

  test('Reminders stays the default source', async () => {
    userWith({});
    expect(await getPlannerState('user-1')).toEqual({ enabled: false, sinceDateKey: null });
    forgetPlannerState('user-1');
    userWith(undefined);
    expect((await getPlannerState('user-1')).enabled).toBe(false);
  });

  test('remembers the source until it is changed', async () => {
    userWith({ planningSource: 'planner' });
    expect((await getPlannerState('user-1')).enabled).toBe(true);
    userWith({ planningSource: 'reminders' });
    expect((await getPlannerState('user-1')).enabled).toBe(true);
    expect(users.findById).toHaveBeenCalledTimes(1);
    forgetPlannerState('user-1');
    expect((await getPlannerState('user-1')).enabled).toBe(false);
  });

  test('does nothing while the planner is off', async () => {
    userWith({ planningSource: 'reminders' });
    expect(await rollOverUnfinished('user-1', NOW)).toBe(false);
    expect(goalPlans.find).not.toHaveBeenCalled();
    expect(goalPlans.updateOne).not.toHaveBeenCalled();
  });

  test('returns unfinished tasks to the backlog and leaves finished ones in place', async () => {
    userWith({ planningSource: 'planner', plannerSinceDateKey: '2026-11-10' });
    goalPlans.find.mockReturnValue(
      lean([{ periodKey: '2026-11-17', tasks: [task('late', 0), task('finished', 0, 5)] }])
    );
    plansAre([task('today', 0)], [task('waiting', 0)]);

    expect(await rollOverUnfinished('user-1', NOW)).toBe(true);

    // Only days since the planner was switched on are considered.
    expect(goalPlans.find.mock.calls[0][0].periodKey).toEqual({
      $gte: '2026-11-10',
      $lt: '2026-11-18',
    });
    expect(written('current').map((entry) => entry.id)).toEqual(['waiting', 'late']);
    expect(written('current')[1].missedDays).toBe(1);
    expect(written('2026-11-18').map((entry) => entry.id)).toEqual(['today']);
    expect(written('2026-11-17').map((entry) => entry.id)).toEqual(['finished']);
    // The earlier day is cleared last, so an interrupted run never loses a task.
    expect(goalPlans.updateOne.mock.calls.at(-1)![0].periodKey).toBe('2026-11-17');
  });

  test('a session running past midnight keeps its task in the queue', async () => {
    userWith({ planningSource: 'planner', plannerSinceDateKey: '2026-11-10' });
    goalPlans.find.mockReturnValue(lean([{ periodKey: '2026-11-17', tasks: [task('late', 0)] }]));
    runtimes.findOne.mockReturnValue({
      select: () => lean({ run: { taskTarget: { taskId: 'late' } } }),
    });
    await rollOverUnfinished('user-1', NOW);
    expect(written('2026-11-18').map((entry) => entry.id)).toEqual(['late']);
    expect(written('current')).toEqual([]);
  });

  test('runs once per day until asked again', async () => {
    userWith({ planningSource: 'planner', plannerSinceDateKey: '2026-11-10' });
    goalPlans.find.mockReturnValue(lean([]));
    await rollOverUnfinished('user-1', NOW);
    await rollOverUnfinished('user-1', NOW);
    expect(goalPlans.find).toHaveBeenCalledTimes(1);
    forgetRollover('user-1');
    await rollOverUnfinished('user-1', NOW);
    expect(goalPlans.find).toHaveBeenCalledTimes(2);
  });

  test('overlapping reads return a task only once', async () => {
    userWith({ planningSource: 'planner', plannerSinceDateKey: '2026-11-10' });
    goalPlans.find.mockReturnValue(lean([{ periodKey: '2026-11-17', tasks: [task('late', 0)] }]));
    const results = await Promise.all([
      rollOverUnfinished('user-1', NOW),
      rollOverUnfinished('user-1', NOW),
    ]);
    expect(results).toEqual([true, false]);
    expect(goalPlans.updateOne).toHaveBeenCalledTimes(3);
  });

  const routine = (id: string, repeat: string, startDateKey = '2026-11-16') => ({
    id,
    text: id,
    goalId: 'masters',
    estimatedMinutes: 20,
    repeat,
    startDateKey,
    lastAddedDateKey: '2026-11-17',
  });

  test('adds the repeating tasks due today once', async () => {
    userWith({ planningSource: 'planner', plannerSinceDateKey: '2026-11-10' });
    goalPlans.find.mockReturnValue(lean([]));
    plansAre([task('today', 0)]);
    // 2026-11-18 is a Wednesday; the weekly one started on a Monday.
    routines.find.mockReturnValue(
      lean([
        routine('flashcards', 'daily'),
        routine('review', 'weekly'),
        routine('gym', 'weekdays'),
      ])
    );

    expect(await rollOverUnfinished('user-1', NOW)).toBe(true);

    const tasks = written('2026-11-18');
    // Repeating tasks go first in the day's queue.
    expect(tasks.map((entry: any) => [entry.text, entry.routineId, entry.goalId])).toEqual([
      ['flashcards', 'flashcards', 'masters'],
      ['gym', 'gym', 'masters'],
      ['today', undefined, undefined],
    ]);
    expect(tasks.map((entry: any) => entry.position)).toEqual([0, 1, 2]);
    expect(routines.updateMany.mock.calls[0][0].id.$in).toEqual(['flashcards', 'gym']);
    expect(routines.updateMany.mock.calls[0][1].$set.lastAddedDateKey).toBe('2026-11-18');
  });

  test('an unfinished repeating task due again stays instead of doubling', async () => {
    userWith({ planningSource: 'planner', plannerSinceDateKey: '2026-11-10' });
    goalPlans.find.mockReturnValue(
      lean([
        { periodKey: '2026-11-16', tasks: [{ ...task('mon', 0), routineId: 'flashcards' }] },
        { periodKey: '2026-11-17', tasks: [{ ...task('tue', 0), routineId: 'flashcards' }] },
      ])
    );
    routines.find.mockReturnValue(lean([routine('flashcards', 'daily')]));

    await rollOverUnfinished('user-1', NOW);

    const tasks = written('2026-11-18');
    expect(tasks.map((entry: any) => [entry.id, entry.missedDays])).toEqual([['tue', 1]]);
  });
});

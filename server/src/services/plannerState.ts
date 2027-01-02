import { randomUUID } from 'crypto';
import { GoalPlanModel, GoalTask } from '../models/goalPlan';
import { FocusRuntimeModel } from '../models/focusRuntime';
import { PlannerRoutine, PlannerRoutineModel } from '../models/plannerRoutine';
import { User as UserModel } from '../models/user';
import {
  addDueRoutines,
  keyFromDate,
  normalizeTasks,
  repeatsOn,
  settleUnfinished,
} from './plannerTasks';

export type PlanningSource = 'reminders' | 'planner';

const todayKey = (now = Date.now()): string => keyFromDate(new Date(now));
const zone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

type PlannerState = { enabled: boolean; sinceDateKey: string | null };

// Every classification asks whether the planner is on. The answer changes only
// through `planner.setSource`, which calls `forgetPlannerState`, so it is cached.
const stateCache = new Map<string, PlannerState>();

export const forgetPlannerState = (userId: string): void => {
  stateCache.delete(userId);
};

export async function getPlannerState(userId: string): Promise<PlannerState> {
  const cached = stateCache.get(userId);
  if (cached) return cached;
  const state = await readPlannerState(userId);
  stateCache.set(userId, state);
  return state;
}

async function readPlannerState(userId: string): Promise<PlannerState> {
  const user = (await UserModel.findById(userId)
    .select('electronAppSettings.planningSource electronAppSettings.plannerSinceDateKey')
    .lean()) as any;
  const settings = user?.electronAppSettings;
  return {
    enabled: settings?.planningSource === 'planner',
    sinceDateKey: settings?.plannerSinceDateKey || null,
  };
}

export const plannerEnabled = async (userId: string): Promise<boolean> =>
  (await getPlannerState(userId)).enabled;

// One process serves one local user, so an in-memory chain is enough to keep
// two overlapping reads from returning the same task twice.
const chains = new Map<string, Promise<unknown>>();
const settledFor = new Map<string, string>();

export const serializePlanner = <T>(userId: string, work: () => Promise<T>): Promise<T> => {
  const next = (chains.get(userId) || Promise.resolve()).then(work, work);
  chains.set(
    userId,
    next.catch(() => undefined)
  );
  return next;
};

export const forgetRollover = (userId: string): void => {
  settledFor.delete(userId);
};

/** The backlog is one record of its own, beside the daily plans. */
export const backlogRecord = (userId: string) => ({
  userId,
  scope: 'backlog' as const,
  periodKey: 'current',
});

/** The planned task a session is running on, which may have crossed midnight. */
const activeTaskId = async (userId: string): Promise<string | null> => {
  const runtime = (await FocusRuntimeModel.findOne({ userId }).select('run').lean()) as any;
  return runtime?.run?.taskTarget?.taskId || null;
};

/**
 * Starts the day: returns unfinished planner tasks from earlier days to the
 * backlog and adds the repeating tasks due today. Runs at most once per local
 * day unless a change (see `forgetRollover`) asks again. Finished tasks stay on
 * the day they were completed.
 */
export async function rollOverUnfinished(userId: string, now = Date.now()): Promise<boolean> {
  const today = todayKey(now);
  if (settledFor.get(userId) === today) return false;
  return serializePlanner(userId, async () => {
    if (settledFor.get(userId) === today) return false;
    const state = await getPlannerState(userId);
    if (!state.enabled) return false;
    const [earlier, routines] = await Promise.all([
      GoalPlanModel.find({
        userId,
        scope: 'daily',
        periodKey: { $gte: state.sinceDateKey || today, $lt: today },
        tasks: { $elemMatch: { completedAtMs: null } },
      }).lean() as Promise<Array<{ periodKey: string; tasks: GoalTask[] }>>,
      PlannerRoutineModel.find({ userId, lastAddedDateKey: { $lt: today } }).lean() as Promise<
        PlannerRoutine[]
      >,
    ]);
    const due = routines.filter((routine) => repeatsOn(routine, today));
    if (!earlier.length && !due.length) {
      settledFor.set(userId, today);
      return false;
    }
    const [current, waiting, activeTask] = await Promise.all([
      GoalPlanModel.findOne({ userId, scope: 'daily', periodKey: today }).lean() as Promise<{
        tasks?: GoalTask[];
      } | null>,
      GoalPlanModel.findOne(backlogRecord(userId)).lean() as Promise<{
        tasks?: GoalTask[];
      } | null>,
      activeTaskId(userId),
    ]);
    const settled = settleUnfinished({
      today: current?.tasks || [],
      backlog: waiting?.tasks || [],
      earlier: earlier.map((plan) => ({ dateKey: plan.periodKey, tasks: plan.tasks || [] })),
      todayKey: today,
      dueRoutineIds: new Set(
        due
          .filter((routine) => !routine.skippedDateKeys?.includes(today))
          .map((routine) => routine.id)
      ),
      activeTaskId: activeTask,
    });
    const { tasks } = addDueRoutines(settled.today, due, today, randomUUID);
    // Write the destinations first: if the process stops in between, a task is
    // briefly in two places (and deduplicated by id next time) rather than lost.
    await GoalPlanModel.updateOne(
      backlogRecord(userId),
      { $set: { tasks: settled.backlog }, $setOnInsert: { timeZone: zone(), text: '' } },
      { upsert: true }
    );
    await GoalPlanModel.updateOne(
      { userId, scope: 'daily', periodKey: today },
      { $set: { tasks }, $setOnInsert: { timeZone: zone(), text: '' } },
      { upsert: true }
    );
    if (due.length)
      await PlannerRoutineModel.updateMany(
        { userId, id: { $in: due.map((routine) => routine.id) } },
        // Skipped days up to today are spent; only upcoming ones matter.
        { $set: { lastAddedDateKey: today }, $pull: { skippedDateKeys: { $lte: today } } }
      );
    for (const plan of earlier)
      await GoalPlanModel.updateOne(
        { userId, scope: 'daily', periodKey: plan.periodKey },
        {
          $set: {
            tasks: normalizeTasks((plan.tasks || []).filter((task) => task.completedAtMs !== null)),
          },
        }
      );
    settledFor.set(userId, today);
    return true;
  });
}

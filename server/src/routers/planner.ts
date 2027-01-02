import { randomUUID } from 'crypto';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { GoalPlanModel, GoalTask } from '../models/goalPlan';
import { PlannerGoalModel } from '../models/plannerGoal';
import { PlannerRoutine, PlannerRoutineModel, REPEAT_RULES } from '../models/plannerRoutine';
import { User as UserModel } from '../models/user';
import { localTimeZone } from '../services/goalPlans';
import {
  backlogRecord,
  forgetRollover,
  forgetPlannerState,
  getPlannerState,
  rollOverUnfinished,
  serializePlanner,
} from '../services/plannerState';
import {
  BACKLOG,
  PLANNER_GOAL_COLORS,
  addDays,
  doneTasks,
  insertOpenTask,
  isDateKey,
  keyFromDate,
  movedTask,
  normalizeTasks,
  openTasks,
  rememberedGoals,
  removeTask,
  upcomingRoutineCopies,
  weekDayKeys,
  weekStartOf,
  withWaiting,
} from '../services/plannerTasks';
import { getReminderIntegration } from '../services/reminders';
import { publicProcedure, router } from '../trpc';
import { verifyToken } from './auth';
import { changed, prepareGoalMutation } from './goals';

const tokenInput = z.object({ token: z.string() });
const dateKey = z.string().refine(isDateKey, 'Expected a calendar day as YYYY-MM-DD.');
/** A day, or the backlog for a task without one. */
const place = z.union([z.literal(BACKLOG), dateKey]);
const taskText = z.string().trim().min(1).max(500);
const estimatedMinutes = z.number().int().min(1).max(720).nullable();
const goalId = z.string().uuid().nullable();
const goalFields = {
  title: z.string().trim().min(1).max(120),
  notes: z.string().trim().max(2000),
  color: z.enum(PLANNER_GOAL_COLORS),
  icon: z.string().trim().max(16),
  weeklyTargetMinutes: z.number().int().min(15).max(6000).nullable(),
};

const today = (): string => keyFromDate(new Date());

const requirePlanner = async (userId: string): Promise<void> => {
  if (!(await getPlannerState(userId)).enabled)
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'Turn on Tempo’s planner in Settings to plan tasks here.',
    });
};

/** Every record that holds planner tasks. */
const TASK_SCOPES = { $in: ['daily', 'backlog'] };

const recordFor = (userId: string, where: string) =>
  where === BACKLOG ? backlogRecord(userId) : { userId, scope: 'daily' as const, periodKey: where };

const tasksOn = async (userId: string, where: string): Promise<GoalTask[]> => {
  const plan = (await GoalPlanModel.findOne(recordFor(userId, where)).lean()) as {
    tasks?: GoalTask[];
  } | null;
  return (plan?.tasks || []) as GoalTask[];
};

const saveTasks = (userId: string, where: string, tasks: GoalTask[]) =>
  GoalPlanModel.updateOne(
    recordFor(userId, where),
    { $set: { tasks }, $setOnInsert: { timeZone: localTimeZone(), text: '' } },
    { upsert: true }
  );

/** Moves a task between two places and returns it as it is now. */
const relocate = async (
  userId: string,
  source: GoalTask[],
  task: GoalTask,
  from: string,
  to: string,
  toIndex: number
): Promise<GoalTask> => {
  const moved = movedTask(task, from, to, today());
  // Write the destination first so an interrupted move never loses a task.
  await saveTasks(userId, to, insertOpenTask(await tasksOn(userId, to), moved, toIndex));
  await saveTasks(userId, from, removeTask(source, task.id));
  return moved;
};

const knownGoalId = async (userId: string, id: string | null | undefined) => {
  if (!id) return null;
  if (!(await PlannerGoalModel.exists({ userId, id })))
    throw new TRPCError({ code: 'NOT_FOUND', message: 'That goal no longer exists.' });
  return id;
};

const missingTask = () =>
  new TRPCError({ code: 'NOT_FOUND', message: 'That task is no longer on this day.' });

const publicGoal = (goal: any) => ({
  id: goal.id as string,
  title: goal.title as string,
  notes: (goal.notes || '') as string,
  color: goal.color as string,
  icon: (goal.icon || '') as string,
  position: goal.position as number,
  completedAtMs: (goal.completedAtMs ?? null) as number | null,
  weeklyTargetMinutes: (goal.weeklyTargetMinutes ?? null) as number | null,
});

const listGoals = async (userId: string) => {
  const [goals, plans] = await Promise.all([
    PlannerGoalModel.find({ userId }).sort({ position: 1 }).lean(),
    GoalPlanModel.find({ userId, scope: TASK_SCOPES, 'tasks.goalId': { $type: 'string' } })
      .select('tasks.goalId tasks.completedAtMs')
      .lean(),
  ]);
  const counts = new Map<string, { open: number; done: number }>();
  for (const plan of plans)
    for (const task of (plan.tasks || []) as GoalTask[]) {
      if (!task.goalId) continue;
      const count = counts.get(task.goalId) || { open: 0, done: 0 };
      if (task.completedAtMs === null) count.open += 1;
      else count.done += 1;
      counts.set(task.goalId, count);
    }
  return goals.map((goal) => ({
    ...publicGoal(goal),
    openTasks: counts.get(goal.id)?.open || 0,
    doneTasks: counts.get(goal.id)?.done || 0,
  }));
};

/**
 * Preview of a repeating task's copy on an upcoming day. It has no id of its
 * own: changes to it go to the repeating task (`routineId`), and it turns into
 * a real task when the day comes or when it is moved.
 */
const upcomingCopy = (routine: PlannerRoutine, dateKey: string, position: number) => ({
  id: `${routine.id}:${dateKey}`,
  text: routine.text,
  estimatedMinutes: routine.estimatedMinutes ?? null,
  position,
  completedAtMs: null,
  goalId: routine.goalId ?? null,
  carriedFromDateKey: null,
  routineId: routine.id,
  repeat: routine.repeat,
  repeatFromDateKey: routine.startDateKey,
  upcoming: true as const,
});

const weekFor = async (userId: string, weekStartKey: string) => {
  await rollOverUnfinished(userId);
  const keys = weekDayKeys(weekStartKey);
  const todayKey = today();
  const [plans, routines, backlog] = await Promise.all([
    GoalPlanModel.find({
      userId,
      scope: 'daily',
      periodKey: { $in: keys },
    }).lean() as Promise<Array<{ periodKey: string; tasks?: GoalTask[] }>>,
    PlannerRoutineModel.find({ userId }).sort({ createdAt: 1 }).lean() as Promise<PlannerRoutine[]>,
    tasksOn(userId, BACKLOG),
  ]);
  const byDay = new Map(plans.map((plan) => [plan.periodKey, (plan.tasks || []) as GoalTask[]]));
  const rules = new Map(routines.map((routine) => [routine.id, routine]));
  const withRepeat = (tasks: GoalTask[], where: string) =>
    tasks.map((task) => {
      const rule = task.routineId ? rules.get(task.routineId) : undefined;
      // The first day sets the weekday of a weekly repeat.
      return {
        ...withWaiting(task, where === BACKLOG ? todayKey : where),
        repeat: rule?.repeat ?? null,
        repeatFromDateKey: rule?.startDateKey ?? null,
      };
    });
  return {
    weekStartKey,
    todayKey,
    backlog: withRepeat(openTasks(backlog), BACKLOG),
    days: keys.map((key) => {
      const tasks = byDay.get(key) || [];
      const open = openTasks(tasks);
      return {
        dateKey: key,
        open: withRepeat(open, key),
        done: withRepeat(doneTasks(tasks), key),
        upcoming: upcomingRoutineCopies(routines, tasks, key, todayKey).map((routine, index) =>
          upcomingCopy(routine, key, index)
        ),
      };
    }),
  };
};

/** Fails unless the repeating task still exists. */
const routineFor = async (userId: string, routineId: string) => {
  const routine = (await PlannerRoutineModel.findOne({
    userId,
    id: routineId,
  }).lean()) as PlannerRoutine | null;
  if (!routine) throw new TRPCError({ code: 'NOT_FOUND', message: 'That task no longer repeats.' });
  return routine;
};

/** Ends a repeat; copies already planned stay as ordinary tasks. */
const stopRoutine = async (userId: string, routineId: string) => {
  await PlannerRoutineModel.deleteOne({ userId, id: routineId });
  await GoalPlanModel.updateMany(
    { userId, scope: TASK_SCOPES, 'tasks.routineId': routineId },
    { $set: { 'tasks.$[linked].routineId': null } },
    { arrayFilters: [{ 'linked.routineId': routineId }] }
  );
};

/** Runs one planner change with the classification bookkeeping every plan edit needs. */
const mutate = async <T>(userId: string, work: () => Promise<T>) => {
  await requirePlanner(userId);
  const before = await prepareGoalMutation(userId);
  const result = await serializePlanner(userId, work);
  return { ...(await changed(userId, before)), result };
};

export const plannerRouter = router({
  getSource: publicProcedure.input(tokenInput).query(async ({ input }) => {
    const userId = verifyToken(input.token).userId;
    const [state, reminders] = await Promise.all([
      getPlannerState(userId),
      getReminderIntegration(userId),
    ]);
    return {
      source: state.enabled ? ('planner' as const) : ('reminders' as const),
      remindersConnected: Boolean(reminders?.enabled),
    };
  }),

  setSource: publicProcedure
    .input(tokenInput.extend({ source: z.enum(['reminders', 'planner']) }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const before = await prepareGoalMutation(userId);
      const state = await getPlannerState(userId);
      await UserModel.findByIdAndUpdate(userId, {
        $set: {
          'electronAppSettings.planningSource': input.source,
          // Each time the planner is switched on, carry-over starts fresh from
          // that day; tasks left over from an earlier period stay where they are.
          ...(input.source === 'planner' && !state.enabled
            ? { 'electronAppSettings.plannerSinceDateKey': today() }
            : {}),
        },
      });
      forgetPlannerState(userId);
      forgetRollover(userId);
      return { ...(await changed(userId, before)), source: input.source };
    }),

  getGoals: publicProcedure.input(tokenInput).query(async ({ input }) => {
    return listGoals(verifyToken(input.token).userId);
  }),

  createGoal: publicProcedure
    .input(
      tokenInput.extend({
        title: goalFields.title,
        notes: goalFields.notes.optional().default(''),
        color: goalFields.color,
        icon: goalFields.icon.optional().default(''),
        weeklyTargetMinutes: goalFields.weeklyTargetMinutes.optional().default(null),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      await requirePlanner(userId);
      const last = await PlannerGoalModel.findOne({ userId }).sort({ position: -1 }).lean();
      const goal = await PlannerGoalModel.create({
        userId,
        id: randomUUID(),
        title: input.title,
        notes: input.notes,
        color: input.color,
        icon: input.icon,
        weeklyTargetMinutes: input.weeklyTargetMinutes,
        position: last ? last.position + 1 : 0,
        completedAtMs: null,
      });
      return publicGoal(goal);
    }),

  updateGoal: publicProcedure
    .input(
      tokenInput.extend({
        goalId: z.string().uuid(),
        title: goalFields.title.optional(),
        notes: goalFields.notes.optional(),
        color: goalFields.color.optional(),
        icon: goalFields.icon.optional(),
        weeklyTargetMinutes: goalFields.weeklyTargetMinutes.optional(),
        completed: z.boolean().optional(),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      await requirePlanner(userId);
      const { token: _token, goalId: id, completed, ...fields } = input;
      const updates: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(fields))
        if (value !== undefined) updates[name] = value;
      if (completed !== undefined) updates.completedAtMs = completed ? Date.now() : null;
      const goal = await PlannerGoalModel.findOneAndUpdate(
        { userId, id },
        { $set: updates },
        { new: true }
      ).lean();
      if (!goal) throw new TRPCError({ code: 'NOT_FOUND', message: 'That goal no longer exists.' });
      return publicGoal(goal);
    }),

  reorderGoals: publicProcedure
    .input(tokenInput.extend({ goalIds: z.array(z.string().uuid()).max(200) }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      await requirePlanner(userId);
      await Promise.all(
        input.goalIds.map((id, position) =>
          PlannerGoalModel.updateOne({ userId, id }, { $set: { position } })
        )
      );
      return listGoals(userId);
    }),

  /** Tasks keep their place in the plan; only the link to the goal is cleared. */
  deleteGoal: publicProcedure
    .input(tokenInput.extend({ goalId: z.string().uuid() }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      await requirePlanner(userId);
      await serializePlanner(userId, async () => {
        await GoalPlanModel.updateMany(
          { userId, scope: TASK_SCOPES, 'tasks.goalId': input.goalId },
          { $set: { 'tasks.$[linked].goalId': null } },
          { arrayFilters: [{ 'linked.goalId': input.goalId }] }
        );
        await PlannerGoalModel.deleteOne({ userId, id: input.goalId });
      });
      return listGoals(userId);
    }),

  /** Task name -> the open goal it was last linked to, to prefill new tasks. */
  getRememberedGoals: publicProcedure.input(tokenInput).query(async ({ input }) => {
    const userId = verifyToken(input.token).userId;
    const [goals, plans] = await Promise.all([
      PlannerGoalModel.find({ userId, completedAtMs: null }).select('id').lean(),
      GoalPlanModel.find({ userId, scope: TASK_SCOPES, 'tasks.goalId': { $type: 'string' } })
        .select('periodKey tasks.text tasks.goalId tasks.position tasks.completedAtMs')
        .lean(),
    ]);
    return rememberedGoals(
      (plans as Array<{ periodKey: string; tasks?: GoalTask[] }>).map((plan) => ({
        // A task in the backlog says less about a name than one that was planned.
        dateKey: plan.periodKey === backlogRecord(userId).periodKey ? '' : plan.periodKey,
        tasks: (plan.tasks || []) as GoalTask[],
      })),
      new Set(goals.map((goal) => goal.id as string))
    );
  }),

  getWeek: publicProcedure
    .input(tokenInput.extend({ weekStartKey: dateKey.optional() }))
    .query(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      return weekFor(userId, weekStartOf(input.weekStartKey || today()));
    }),

  addTask: publicProcedure
    .input(
      tokenInput.extend({
        dateKey: place,
        text: taskText,
        goalId: goalId.optional(),
        estimatedMinutes: estimatedMinutes.optional(),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      if (input.dateKey < today())
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Plan new tasks for today or a later day.',
        });
      const linkedGoal = await knownGoalId(userId, input.goalId);
      return mutate(userId, async () => {
        const tasks = await tasksOn(userId, input.dateKey);
        const task: GoalTask = {
          id: randomUUID(),
          text: input.text,
          estimatedMinutes: input.estimatedMinutes ?? null,
          position: openTasks(tasks).length,
          completedAtMs: null,
          goalId: linkedGoal,
          carriedFromDateKey: null,
          waitingSinceDateKey: input.dateKey === BACKLOG ? today() : input.dateKey,
          missedDays: 0,
        };
        await saveTasks(userId, input.dateKey, normalizeTasks([...tasks, task]));
        return task;
      });
    }),

  /**
   * Starts a task that keeps being put off with something small: the step goes
   * to the front of today's queue, the task itself waits in the backlog.
   */
  addFirstStep: publicProcedure
    .input(tokenInput.extend({ dateKey: place, taskId: z.string().uuid(), text: taskText }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const todayKey = today();
      const outcome = await mutate(userId, async () => {
        const source = await tasksOn(userId, input.dateKey);
        const task = source.find((entry) => entry.id === input.taskId);
        if (!task || task.completedAtMs !== null) throw missingTask();
        if (input.dateKey !== BACKLOG)
          await relocate(userId, source, task, input.dateKey, BACKLOG, 500);
        const step: GoalTask = {
          id: randomUUID(),
          text: input.text,
          estimatedMinutes: 15,
          position: 0,
          completedAtMs: null,
          goalId: task.goalId ?? null,
          carriedFromDateKey: null,
          waitingSinceDateKey: todayKey,
          missedDays: 0,
        };
        await saveTasks(userId, todayKey, insertOpenTask(await tasksOn(userId, todayKey), step, 0));
        return step;
      });
      return { ...outcome, todayKey };
    }),

  updateTask: publicProcedure
    .input(
      tokenInput.extend({
        dateKey: place,
        taskId: z.string().uuid(),
        text: taskText.optional(),
        goalId: goalId.optional(),
        estimatedMinutes: estimatedMinutes.optional(),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const linkedGoal =
        input.goalId === undefined ? undefined : await knownGoalId(userId, input.goalId);
      return mutate(userId, async () => {
        const tasks = await tasksOn(userId, input.dateKey);
        const task = tasks.find((entry) => entry.id === input.taskId);
        if (!task) throw missingTask();
        if (input.text !== undefined) task.text = input.text;
        if (linkedGoal !== undefined) task.goalId = linkedGoal;
        if (input.estimatedMinutes !== undefined) task.estimatedMinutes = input.estimatedMinutes;
        await saveTasks(userId, input.dateKey, tasks);
        // Later copies of a repeating task follow the change.
        if (task.routineId)
          await PlannerRoutineModel.updateOne(
            { userId, id: task.routineId },
            {
              $set: {
                text: task.text,
                goalId: task.goalId ?? null,
                estimatedMinutes: task.estimatedMinutes ?? null,
              },
            }
          );
        return task;
      });
    }),

  /** Reorders a task inside one day's queue, or moves it to another day or the backlog. */
  moveTask: publicProcedure
    .input(
      tokenInput.extend({
        taskId: z.string().uuid(),
        fromDateKey: place,
        toDateKey: place,
        toIndex: z.number().int().min(0).max(500),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      if (input.toDateKey < today() && input.toDateKey !== input.fromDateKey)
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Tasks can move to today or a later day.',
        });
      return mutate(userId, async () => {
        const source = await tasksOn(userId, input.fromDateKey);
        const task = source.find((entry) => entry.id === input.taskId);
        if (!task) throw missingTask();
        if (input.fromDateKey === input.toDateKey) {
          if (task.completedAtMs !== null) return task;
          await saveTasks(userId, input.toDateKey, insertOpenTask(source, task, input.toIndex));
          return task;
        }
        return relocate(userId, source, task, input.fromDateKey, input.toDateKey, input.toIndex);
      });
    }),

  setTaskCompleted: publicProcedure
    .input(tokenInput.extend({ dateKey: place, taskId: z.string().uuid(), completed: z.boolean() }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const outcome = await mutate(userId, async () => {
        // A task done straight from the backlog was done today; reopening it
        // there (Undo) puts it back.
        if (input.dateKey === BACKLOG) {
          const from = input.completed ? BACKLOG : today();
          const to = input.completed ? today() : BACKLOG;
          const source = await tasksOn(userId, from);
          const task = source.find((entry) => entry.id === input.taskId);
          if (!task) throw missingTask();
          const moved = { ...task, completedAtMs: input.completed ? Date.now() : null };
          const others = (await tasksOn(userId, to)).filter((entry) => entry.id !== task.id);
          await saveTasks(userId, to, normalizeTasks([...others, moved]));
          await saveTasks(userId, from, removeTask(source, task.id));
          return moved;
        }
        const tasks = await tasksOn(userId, input.dateKey);
        const task = tasks.find((entry) => entry.id === input.taskId);
        if (!task) throw missingTask();
        if (input.completed) task.completedAtMs = task.completedAtMs ?? Date.now();
        else if (task.completedAtMs !== null) {
          task.completedAtMs = null;
          task.position = openTasks(tasks).length;
        }
        await saveTasks(userId, input.dateKey, normalizeTasks(tasks));
        return task;
      });
      // Reopening a task on an earlier day makes it unfinished work again,
      // which belongs in the backlog.
      if (!input.completed && input.dateKey < today()) {
        forgetRollover(userId);
        await rollOverUnfinished(userId);
      }
      return outcome;
    }),

  /**
   * Makes a task repeat from its day on (or from today, for an earlier day),
   * changes how it repeats, or (with `repeat: null`) stops it. Copies already
   * planned stay where they are.
   */
  setTaskRepeat: publicProcedure
    .input(
      tokenInput.extend({
        dateKey,
        taskId: z.string().uuid(),
        repeat: z.enum(REPEAT_RULES).nullable(),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const todayKey = today();
      const startDateKey = input.dateKey < todayKey ? todayKey : input.dateKey;
      const outcome = await mutate(userId, async () => {
        const tasks = await tasksOn(userId, input.dateKey);
        const task = tasks.find((entry) => entry.id === input.taskId);
        if (!task) throw missingTask();
        const routineId = task.routineId || null;
        const routine = routineId
          ? await PlannerRoutineModel.findOne({ userId, id: routineId }).lean()
          : null;
        if (input.repeat === null) {
          if (routineId) await stopRoutine(userId, routineId);
          return { ...task, routineId: null, repeat: null };
        }
        // The task's own day already has its copy; an earlier day's task gets
        // a fresh copy today.
        const lastAddedDateKey =
          startDateKey === input.dateKey ? input.dateKey : addDays(todayKey, -1);
        if (routine) {
          await PlannerRoutineModel.updateOne(
            { userId, id: routine.id },
            {
              $set: {
                repeat: input.repeat,
                startDateKey,
                lastAddedDateKey:
                  routine.lastAddedDateKey > lastAddedDateKey
                    ? routine.lastAddedDateKey
                    : lastAddedDateKey,
              },
            }
          );
          return { ...task, repeat: input.repeat };
        }
        const id = randomUUID();
        await PlannerRoutineModel.create({
          userId,
          id,
          text: task.text,
          goalId: task.goalId ?? null,
          estimatedMinutes: task.estimatedMinutes ?? null,
          repeat: input.repeat,
          startDateKey,
          lastAddedDateKey,
        });
        task.routineId = id;
        await saveTasks(userId, input.dateKey, tasks);
        return { ...task, repeat: input.repeat };
      });
      if (input.repeat && startDateKey !== input.dateKey) {
        forgetRollover(userId);
        await rollOverUnfinished(userId);
      }
      return outcome;
    }),

  deleteTask: publicProcedure
    .input(tokenInput.extend({ dateKey: place, taskId: z.string().uuid() }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      return mutate(userId, async () => {
        const tasks = await tasksOn(userId, input.dateKey);
        const task = tasks.find((entry) => entry.id === input.taskId);
        if (!task) throw missingTask();
        await saveTasks(userId, input.dateKey, removeTask(tasks, task.id));
        return task;
      });
    }),

  /**
   * Changes a repeating task from one of its upcoming copies: its title, goal
   * and estimate (every later copy follows, as when a real copy is edited) or
   * how it repeats. `repeat: null` stops it.
   */
  updateRoutine: publicProcedure
    .input(
      tokenInput.extend({
        routineId: z.string().uuid(),
        dateKey,
        text: taskText.optional(),
        goalId: goalId.optional(),
        estimatedMinutes: estimatedMinutes.optional(),
        repeat: z.enum(REPEAT_RULES).nullable().optional(),
        // Undo puts the first day back as it was.
        startDateKey: dateKey.optional(),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const linkedGoal =
        input.goalId === undefined ? undefined : await knownGoalId(userId, input.goalId);
      return mutate(userId, async () => {
        const routine = await routineFor(userId, input.routineId);
        if (input.repeat === null) {
          await stopRoutine(userId, routine.id);
          return { ...routine, repeat: null };
        }
        const updates: Record<string, unknown> = {};
        if (input.text !== undefined) updates.text = input.text;
        if (linkedGoal !== undefined) updates.goalId = linkedGoal;
        if (input.estimatedMinutes !== undefined) updates.estimatedMinutes = input.estimatedMinutes;
        if (input.repeat) {
          updates.repeat = input.repeat;
          // A weekly repeat takes the weekday of the copy it was set on.
          updates.startDateKey =
            input.startDateKey ||
            (input.repeat === 'weekly' && input.repeat !== routine.repeat
              ? input.dateKey
              : routine.startDateKey);
        }
        await PlannerRoutineModel.updateOne({ userId, id: routine.id }, { $set: updates });
        return { ...routine, ...updates };
      });
    }),

  /** Takes a repeating task off one upcoming day, or (`skipped: false`) puts it back. */
  skipRoutineDay: publicProcedure
    .input(tokenInput.extend({ routineId: z.string().uuid(), dateKey, skipped: z.boolean() }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      if (input.skipped && input.dateKey <= today())
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Only upcoming days can be skipped.',
        });
      return mutate(userId, async () => {
        await routineFor(userId, input.routineId);
        await PlannerRoutineModel.updateOne(
          { userId, id: input.routineId },
          input.skipped
            ? { $addToSet: { skippedDateKeys: input.dateKey } }
            : { $pull: { skippedDateKeys: input.dateKey } }
        );
        return { routineId: input.routineId, dateKey: input.dateKey, skipped: input.skipped };
      });
    }),

  /**
   * Moves an upcoming copy of a repeating task: it becomes a real task on the
   * destination day (still linked, so that day gets no second copy), and its
   * own day is skipped.
   */
  moveRoutineCopy: publicProcedure
    .input(
      tokenInput.extend({
        routineId: z.string().uuid(),
        fromDateKey: dateKey,
        toDateKey: dateKey,
        toIndex: z.number().int().min(0).max(500),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      if (input.fromDateKey <= today() || input.toDateKey < today())
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Tasks can move to today or a later day.',
        });
      return mutate(userId, async () => {
        const routine = await routineFor(userId, input.routineId);
        const task: GoalTask = {
          id: randomUUID(),
          text: routine.text,
          estimatedMinutes: routine.estimatedMinutes ?? null,
          position: input.toIndex,
          completedAtMs: null,
          goalId: routine.goalId ?? null,
          carriedFromDateKey: null,
          waitingSinceDateKey: input.toDateKey,
          missedDays: 0,
          routineId: routine.id,
        };
        await saveTasks(
          userId,
          input.toDateKey,
          insertOpenTask(await tasksOn(userId, input.toDateKey), task, input.toIndex)
        );
        await PlannerRoutineModel.updateOne(
          { userId, id: routine.id },
          { $addToSet: { skippedDateKeys: input.fromDateKey } }
        );
        return task;
      });
    }),

  /** Puts a deleted task back where it was; used by Undo. */
  restoreTask: publicProcedure
    .input(
      tokenInput.extend({
        dateKey: place,
        task: z.object({
          id: z.string().uuid(),
          text: taskText,
          estimatedMinutes: estimatedMinutes.optional(),
          position: z.number().int().min(0).max(500),
          completedAtMs: z.number().nullable(),
          goalId: goalId.optional(),
          carriedFromDateKey: dateKey.nullable().optional(),
          waitingSinceDateKey: dateKey.nullable().optional(),
          missedDays: z.number().int().min(0).nullable().optional(),
          returnedDateKey: dateKey.nullable().optional(),
          routineId: z.string().uuid().nullable().optional(),
        }),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      return mutate(userId, async () => {
        const tasks = await tasksOn(userId, input.dateKey);
        if (tasks.some((entry) => entry.id === input.task.id)) return input.task;
        const goalStillExists =
          input.task.goalId && (await PlannerGoalModel.exists({ userId, id: input.task.goalId }));
        const task: GoalTask = {
          ...input.task,
          estimatedMinutes: input.task.estimatedMinutes ?? null,
          goalId: goalStillExists ? input.task.goalId : null,
        };
        await saveTasks(
          userId,
          input.dateKey,
          task.completedAtMs === null
            ? insertOpenTask(tasks, task, task.position)
            : normalizeTasks([...tasks, task])
        );
        return task;
      });
    }),
});

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { publicProcedure, router } from '../trpc';
import { verifyToken } from './auth';
import {
  advanceRuntime,
  acknowledgeTransitionNotice,
  archiveFinishedRun,
  completeRun,
  createCustomRun,
  createPomodoroRun,
  continueFinishedSession,
  extendTaskRun,
  currentPhase,
  getOrCreateRuntime,
  pauseManually,
  resumePhase,
  addPhaseTime,
  restartPomodoro,
  skipBreakNow,
  startNextPhase,
  runtimeSnapshot,
  resumeFromStaleSystemSuspension,
  saveRuntime,
  taskSourceSnapshot,
  type TodayPlanTaskSource,
} from '../services/focusRuntime';
import { cancelPendingEnrichment } from '../services/categorization/enrichmentScheduler';
import { FocusRunHistoryModel, FocusRuntimeModel } from '../models/focusRuntime';
import { armFocusRuntimeDeadline } from '../services/focusRuntimeScheduler';
import { getCurrentDailyPlanTask, resolveEffectiveGoalContext } from '../services/goalPlans';
import { GoalPlanModel } from '../models/goalPlan';
import { User } from '../models/user';
import { resolvePomodoroSettings } from '../../../shared/pomodoro';
import { getReminderStatus, getReminderTasks } from '../services/reminders';
import { plannerEnabled } from '../services/plannerState';
import { reminderClassificationText } from '../services/reminderRules';
import type { ContextListRef } from '../../../shared/reminders';
import {
  cancelPendingGoalSupportProfiles,
  ensureGoalSupportProfiles,
} from '../services/categorization/goalSupportProfileScheduler';

const tokenInput = z.object({ token: z.string() });
const pauseDurations = z.union([
  z.literal(1),
  z.literal(5),
  z.literal(20),
  z.literal(30),
  z.literal(60),
  z.literal(120),
]);
const goal = z.string().trim().min(1).max(500);
/** An open-ended task session counts up until it is finished, capped at 12 hours. */
const OPEN_ENDED_TASK_MINUTES = 720;
const taskMinutes = z.number().int().min(1).max(720);
const goalSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('custom'), goal, listId: z.string().min(1).max(1000).optional() }),
  z.object({ kind: z.literal('today_plan_task'), taskId: z.string().uuid() }),
  z.object({ kind: z.literal('reminder'), taskId: z.string().uuid() }),
]);

const resolveGoalSource = async (
  userId: string,
  source: z.infer<typeof goalSource>
): Promise<{
  goal: string;
  todayPlanTask: TodayPlanTaskSource | null;
  estimatedMinutes: number | null;
  contextList: ContextListRef | null;
}> => {
  if (source.kind === 'custom') {
    // An unknown list (removed since the client last synced) degrades to no
    // context; a stale default must never block starting a session.
    let contextList: ContextListRef | null = null;
    if (source.listId) {
      const status = await getReminderStatus(userId);
      const list = status.enabled ? status.lists.find((entry) => entry.id === source.listId) : null;
      if (list) {
        const listContext = status.listContexts[list.id] || '';
        contextList = {
          listId: list.id,
          listName: list.name,
          listContext,
          classificationText: reminderClassificationText(source.goal, list.name, '', listContext),
        };
      }
    }
    return { goal: source.goal, todayPlanTask: null, estimatedMinutes: null, contextList };
  }
  if (source.kind === 'reminder') {
    const reminders = await getReminderTasks(userId);
    const task = reminders.tasks.find((entry) => entry.id === source.taskId);
    if (!reminders.enabled || !reminders.canStart || !task)
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: 'This reminder is unavailable. Refresh or reconnect Reminders.',
      });
    return {
      goal: task.text.trim() || 'Untitled reminder',
      estimatedMinutes: task.estimatedMinutes,
      contextList: null,
      todayPlanTask: {
        taskId: task.id,
        dateKey: new Date().toLocaleDateString('en-CA'),
        source: 'reminder',
        classificationText: task.classificationText,
        listId: task.listId,
        listName: task.listName,
        listContext: task.listFocusContext,
      },
    };
  }
  const plannedTask = await getCurrentDailyPlanTask(userId, source.taskId);
  if (!plannedTask || plannedTask.task.source === 'reminder') {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'That task is no longer an unfinished item in Today’s Plan.',
    });
  }
  return {
    goal: plannedTask.task.text.trim(),
    todayPlanTask: { taskId: plannedTask.task.id, dateKey: plannedTask.dateKey },
    estimatedMinutes: plannedTask.task.estimatedMinutes ?? null,
    contextList: null,
  };
};

const runtimeFor = async (token: string, heartbeat = true) => {
  const decoded = verifyToken(token);
  const runtime = await getOrCreateRuntime(decoded.userId);
  const now = Date.now();
  // On a fresh renderer after downtime, charge at most one sync window.
  // Active sessions sync every ten seconds; normal tracking does not poll.
  const lastHeartbeat = runtime.lastHeartbeatAtMs || now;
  const rendererWasContinuouslyPresent = heartbeat && now - lastHeartbeat <= 12_000;
  // The scheduler owns ordinary boundaries. This is only a narrow recovery
  // path for a live renderer racing the same event-loop turn; a stale reload
  // can reconcile state but never manufactures an alert.
  advanceRuntime(runtime, Math.min(now, lastHeartbeat + 6_000), {
    emitTransitionNotice: rendererWasContinuouslyPresent,
  });
  await archiveFinishedRun(runtime);
  if (heartbeat) runtime.lastHeartbeatAtMs = now;
  await saveRuntime(runtime);
  return runtime;
};

const pomodoroSettingsFor = async (userId: string) => {
  const user = await User.findById(userId).select('electronAppSettings.pomodoro').lean();
  return resolvePomodoroSettings((user as any)?.electronAppSettings?.pomodoro);
};

const scheduleActiveGoalProfile = async (userId: string): Promise<void> => {
  ensureGoalSupportProfiles(userId, await resolveEffectiveGoalContext(userId));
};

export const focusRuntimeRouter = router({
  /**
   * Work-phase metadata for annotating a selected day's timeline. The client
   * still calculates focused and distracted time from classified activity,
   * rather than trusting a session timer as a proxy for adherence.
   */
  getTimelineRuns: publicProcedure
    .input(tokenInput.extend({ startDateMs: z.number(), endDateMs: z.number() }))
    .query(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      // A completed run is archived during reconciliation. Do that before the
      // history query so a just-finished focus phase appears immediately.
      const runtime = await runtimeFor(input.token, false);
      const history = await FocusRunHistoryModel.find({
        userId,
        'run.startedAtMs': { $lt: input.endDateMs },
        endedAtMs: { $gte: input.startDateMs },
      })
        .sort({ 'run.startedAtMs': 1 })
        .lean();

      const activeRun =
        runtime.run?.state === 'active' && runtime.run.startedAtMs < input.endDateMs
          ? runtime.run.toObject
            ? runtime.run.toObject()
            : runtime.run
          : null;

      return [
        ...history.map((entry) => ({
          run: entry.run,
          endedAtMs: entry.endedAtMs,
          outcome: entry.outcome,
        })),
        ...(activeRun ? [{ run: activeRun, endedAtMs: null, outcome: null }] : []),
      ];
    }),
  getHistory: publicProcedure
    .input(tokenInput.extend({ startDateMs: z.number(), endDateMs: z.number() }))
    .query(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      return FocusRunHistoryModel.find({
        userId,
        endedAtMs: { $gte: input.startDateMs, $lt: input.endDateMs },
      })
        .sort({ endedAtMs: 1 })
        .lean();
    }),
  getState: publicProcedure.input(tokenInput).query(async ({ input }) => {
    const runtime = await runtimeFor(input.token);
    return runtimeSnapshot(runtime);
  }),

  // Delivery acknowledgement is idempotent. It prevents a renderer reload or
  // helper restart from replaying a natural phase-completion alert.
  acknowledgeTransitionNotice: publicProcedure
    .input(tokenInput.extend({ noticeId: z.string().uuid() }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      return acknowledgeTransitionNotice(userId, input.noticeId);
    }),

  // An explicit escape hatch for the rare case where macOS misses a wake or
  // unlock notification. It does not resume the phase itself; the next fresh
  // foreground capture performs that normal transition.
  resumeSystemSuspension: publicProcedure.input(tokenInput).mutation(async ({ input }) => {
    const userId = verifyToken(input.token).userId;
    cancelPendingEnrichment(userId);
    cancelPendingGoalSupportProfiles(userId);
    return resumeFromStaleSystemSuspension(userId);
  }),

  startCustom: publicProcedure
    .input(
      tokenInput.extend({
        goalSource,
        durationMinutes: taskMinutes,
        openEnded: z.boolean().optional(),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const runtime = await runtimeFor(input.token);
      cancelPendingEnrichment(userId);
      cancelPendingGoalSupportProfiles(userId);
      if (runtime.run?.state === 'active')
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'Finish the current focus session first.',
        });
      const resolvedGoal = await resolveGoalSource(userId, input.goalSource);
      if (input.durationMinutes > 720)
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Work time must be at most 12 hours.',
        });
      const openEnded = Boolean(input.openEnded && resolvedGoal.todayPlanTask);
      runtime.run = createCustomRun(
        resolvedGoal.goal,
        openEnded ? OPEN_ENDED_TASK_MINUTES : input.durationMinutes,
        Date.now(),
        resolvedGoal.todayPlanTask,
        resolvedGoal.estimatedMinutes,
        resolvedGoal.contextList
      );
      if (openEnded && runtime.run.taskTarget) runtime.run.taskTarget.openEnded = true;
      runtime.manualPauseUntilMs = null;
      runtime.manualPausedAtMs = null;
      runtime.manualPauseOpenEnded = false;
      await saveRuntime(runtime);
      await scheduleActiveGoalProfile(userId);
      return runtimeSnapshot(runtime);
    }),

  startPomodoro: publicProcedure
    .input(
      tokenInput.extend({
        firstGoalSource: goalSource,
        workTargetMinutes: taskMinutes.optional(),
        openEnded: z.boolean().optional(),
      })
    )
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const runtime = await runtimeFor(input.token);
      cancelPendingEnrichment(userId);
      cancelPendingGoalSupportProfiles(userId);
      if (runtime.run?.state === 'active')
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'Finish the current focus session first.',
        });
      const resolvedGoal = await resolveGoalSource(userId, input.firstGoalSource);
      const openEnded = Boolean(input.openEnded && resolvedGoal.todayPlanTask);
      runtime.run = createPomodoroRun(
        resolvedGoal.goal,
        Date.now(),
        resolvedGoal.todayPlanTask,
        resolvedGoal.todayPlanTask
          ? openEnded
            ? OPEN_ENDED_TASK_MINUTES
            : (input.workTargetMinutes ?? resolvedGoal.estimatedMinutes ?? 120)
          : null,
        resolvedGoal.estimatedMinutes,
        resolvedGoal.contextList,
        await pomodoroSettingsFor(userId)
      );
      if (openEnded && runtime.run.taskTarget) runtime.run.taskTarget.openEnded = true;
      runtime.manualPauseUntilMs = null;
      runtime.manualPausedAtMs = null;
      runtime.manualPauseOpenEnded = false;
      await saveRuntime(runtime);
      await scheduleActiveGoalProfile(userId);
      return runtimeSnapshot(runtime);
    }),

  confirmWorkGoal: publicProcedure
    .input(tokenInput.extend({ goalSource }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const runtime = await runtimeFor(input.token);
      cancelPendingEnrichment(userId);
      cancelPendingGoalSupportProfiles(userId);
      const phase = currentPhase(runtime);
      if (
        runtime.run?.kind !== 'pomodoro' ||
        !phase ||
        phase.kind !== 'work' ||
        phase.state !== 'awaiting_goal'
      ) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'Tempo is not waiting for a Pomodoro work goal.',
        });
      }
      if (runtime.run.taskTarget?.taskId) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'Finish or end this planned task session before changing its goal.',
        });
      }
      const resolvedGoal = await resolveGoalSource(userId, input.goalSource);
      phase.goal = resolvedGoal.goal;
      phase.todayPlanTask = resolvedGoal.todayPlanTask;
      phase.contextList = resolvedGoal.contextList;
      phase.goalHistory = [
        {
          goal: resolvedGoal.goal,
          todayPlanTask: resolvedGoal.todayPlanTask,
          contextList: resolvedGoal.contextList,
          startedAtMs: Date.now(),
        },
      ];
      phase.state = 'running';
      phase.runningSinceMs = Date.now();
      phase.startedAtMs = phase.runningSinceMs;
      phase.completedAtMs = null;
      await saveRuntime(runtime);
      await scheduleActiveGoalProfile(userId);
      return runtimeSnapshot(runtime);
    }),

  /**
   * Switches the goal for the current work phase without restarting its clock.
   * The phase keeps timestamped goal segments so finished work is not relabelled
   * in the timeline after the user moves to the next task.
   */
  changeCurrentWorkGoal: publicProcedure
    .input(tokenInput.extend({ goalSource }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const runtime = await runtimeFor(input.token);
      const phase = currentPhase(runtime);
      if (
        !runtime.run ||
        !phase ||
        phase.kind !== 'work' ||
        phase.state === 'awaiting_goal' ||
        phase.state === 'completed'
      ) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'Tempo is not currently in a work phase.',
        });
      }

      if (runtime.run.taskTarget?.taskId) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'Finish or end this planned task session before changing its goal.',
        });
      }

      const resolvedGoal = await resolveGoalSource(userId, input.goalSource);
      const sameGoal =
        phase.goal === resolvedGoal.goal &&
        phase.todayPlanTask?.taskId === resolvedGoal.todayPlanTask?.taskId &&
        phase.todayPlanTask?.dateKey === resolvedGoal.todayPlanTask?.dateKey &&
        (phase.contextList?.listId ?? null) === (resolvedGoal.contextList?.listId ?? null);
      if (!sameGoal) {
        const now = Date.now();
        const existingHistory = Array.isArray(phase.goalHistory) ? phase.goalHistory : [];
        // Older phases predate goalHistory. Recover their initial segment from
        // the immutable phase snapshot before adding the new boundary.
        if (!existingHistory.length && phase.goal?.trim() && phase.startedAtMs) {
          existingHistory.push({
            goal: phase.goal,
            todayPlanTask: phase.todayPlanTask || null,
            contextList: phase.contextList || null,
            startedAtMs: phase.startedAtMs,
          });
        }
        existingHistory.push({
          goal: resolvedGoal.goal,
          todayPlanTask: resolvedGoal.todayPlanTask,
          contextList: resolvedGoal.contextList,
          startedAtMs: now,
        });
        phase.goalHistory = existingHistory;
        phase.goal = resolvedGoal.goal;
        phase.todayPlanTask = resolvedGoal.todayPlanTask;
        phase.contextList = resolvedGoal.contextList;
      }

      cancelPendingEnrichment(userId);
      cancelPendingGoalSupportProfiles(userId);
      await saveRuntime(runtime);
      await scheduleActiveGoalProfile(userId);
      return runtimeSnapshot(runtime);
    }),

  // Without a duration the pause lasts until Resume (the queue's Pause).
  pause: publicProcedure
    .input(tokenInput.extend({ durationMinutes: pauseDurations.optional() }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const runtime = await runtimeFor(input.token);
      cancelPendingEnrichment(userId);
      cancelPendingGoalSupportProfiles(userId);
      const now = Date.now();
      pauseManually(runtime, input.durationMinutes ?? null, now);
      await saveRuntime(runtime);
      return runtimeSnapshot(runtime, now);
    }),

  resume: publicProcedure.input(tokenInput).mutation(async ({ input }) => {
    const userId = verifyToken(input.token).userId;
    const runtime = await runtimeFor(input.token);
    cancelPendingEnrichment(userId);
    cancelPendingGoalSupportProfiles(userId);
    runtime.manualPauseUntilMs = null;
    runtime.manualPausedAtMs = null;
    runtime.manualPauseOpenEnded = false;
    resumePhase(runtime, Date.now());
    await saveRuntime(runtime);
    await scheduleActiveGoalProfile(userId);
    return runtimeSnapshot(runtime);
  }),

  // Skipping is the start of the next work block, with the same goal.
  skipBreak: publicProcedure.input(tokenInput).mutation(async ({ input }) => {
    const userId = verifyToken(input.token).userId;
    const runtime = await runtimeFor(input.token);
    cancelPendingEnrichment(userId);
    cancelPendingGoalSupportProfiles(userId);
    if (!skipBreakNow(runtime, Date.now())) {
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: 'Tempo is not currently on a scheduled break.',
      });
    }
    await archiveFinishedRun(runtime);
    await saveRuntime(runtime);
    await scheduleActiveGoalProfile(userId);
    return runtimeSnapshot(runtime);
  }),

  // Breaks and work blocks wait for the person; this starts the waiting one.
  startNextPhase: publicProcedure.input(tokenInput).mutation(async ({ input }) => {
    const userId = verifyToken(input.token).userId;
    const runtime = await runtimeFor(input.token);
    cancelPendingEnrichment(userId);
    cancelPendingGoalSupportProfiles(userId);
    if (!startNextPhase(runtime, Date.now())) {
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: 'Tempo is not waiting to start a break or work block.',
      });
    }
    await saveRuntime(runtime);
    await scheduleActiveGoalProfile(userId);
    return runtimeSnapshot(runtime);
  }),

  addPhaseTime: publicProcedure
    .input(tokenInput.extend({ minutes: z.number().int().min(1).max(120) }))
    .mutation(async ({ input }) => {
      const runtime = await runtimeFor(input.token);
      if (!addPhaseTime(runtime, input.minutes, Date.now()))
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'There is no running block or break to add time to.',
        });
      if (runtime.transitionNotice?.kind === 'task_target_reached')
        runtime.acknowledgedTransitionNoticeId = runtime.transitionNotice.id;
      await saveRuntime(runtime);
      return runtimeSnapshot(runtime);
    }),

  // Back to block 1 of 4 with the same goal; the interrupted run stays in history.
  restartPomodoro: publicProcedure.input(tokenInput).mutation(async ({ input }) => {
    const userId = verifyToken(input.token).userId;
    const runtime = await runtimeFor(input.token);
    cancelPendingEnrichment(userId);
    cancelPendingGoalSupportProfiles(userId);
    const restarted = restartPomodoro(runtime, Date.now());
    if (!restarted)
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: 'There is no Pomodoro with a goal to restart.',
      });
    await archiveFinishedRun(runtime);
    runtime.run = restarted.next;
    runtime.manualPauseUntilMs = null;
    runtime.manualPausedAtMs = null;
    runtime.manualPauseOpenEnded = false;
    await saveRuntime(runtime);
    await scheduleActiveGoalProfile(userId);
    return runtimeSnapshot(runtime);
  }),

  endRun: publicProcedure.input(tokenInput).mutation(async ({ input }) => {
    const userId = verifyToken(input.token).userId;
    const runtime = await runtimeFor(input.token);
    cancelPendingEnrichment(userId);
    cancelPendingGoalSupportProfiles(userId);
    if (runtime.run?.state === 'active') {
      if (runtime.transitionNotice?.kind === 'task_target_reached')
        runtime.acknowledgedTransitionNoticeId = runtime.transitionNotice.id;
      completeRun(runtime, Date.now(), 'cancelled');
      await archiveFinishedRun(runtime);
    }
    runtime.manualPauseUntilMs = null;
    runtime.manualPausedAtMs = null;
    runtime.manualPauseOpenEnded = false;
    await saveRuntime(runtime);
    return runtimeSnapshot(runtime);
  }),
  finishTaskSession: publicProcedure
    .input(tokenInput.extend({ runId: z.string().uuid() }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const runtime = await runtimeFor(input.token);
      const run = runtime.run;
      let taskSource: TodayPlanTaskSource | null = null;
      if (run?.id === input.runId && run.state === 'active' && run.taskTarget?.taskId) {
        taskSource = taskSourceSnapshot(run.taskTarget);
        if (runtime.transitionNotice?.kind === 'task_target_reached')
          runtime.acknowledgedTransitionNoticeId = runtime.transitionNotice.id;
        completeRun(runtime, Date.now(), 'completed');
        await archiveFinishedRun(runtime);
        runtime.manualPauseUntilMs = null;
        runtime.manualPausedAtMs = null;
        runtime.manualPauseOpenEnded = false;
        await saveRuntime(runtime);
      } else {
        // A retry after archiving may still need to complete the plan task if
        // the process stopped between the two local writes.
        const archived = await FocusRunHistoryModel.findOne({
          userId,
          runId: input.runId,
          outcome: 'completed',
        }).lean();
        if (archived?.run?.taskTarget?.taskId)
          taskSource = taskSourceSnapshot(archived.run.taskTarget);
      }
      if (!taskSource)
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'That planned task session is no longer active.',
        });
      // Historical day key is intentional: a session can cross midnight.
      if (taskSource.source !== 'reminder') {
        const unfinished = {
          tasks: { $elemMatch: { id: taskSource.taskId, completedAtMs: null } },
        };
        const completed = { $set: { 'tasks.$.completedAtMs': Date.now() } };
        const onPlannedDay = await GoalPlanModel.updateOne(
          { userId, scope: 'daily', periodKey: taskSource.dateKey, ...unfinished },
          completed
        );
        // The planner may have moved the task to another day (a drag in the
        // week plan, or the nightly carry-over) while its session was running.
        if (!onPlannedDay.modifiedCount && (await plannerEnabled(userId)))
          await GoalPlanModel.updateOne({ userId, scope: 'daily', ...unfinished }, completed);
      }
      cancelPendingEnrichment(userId);
      cancelPendingGoalSupportProfiles(userId);
      await scheduleActiveGoalProfile(userId);
      return runtimeSnapshot(runtime);
    }),
  extendTaskSession: publicProcedure
    .input(tokenInput.extend({ runId: z.string().uuid(), minutes: taskMinutes }))
    .mutation(async ({ input }) => {
      const runtime = await runtimeFor(input.token);
      if (runtime.run?.id !== input.runId || !extendTaskRun(runtime, input.minutes))
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'This session cannot be extended, or it would exceed 24 hours of work.',
        });
      if (runtime.transitionNotice?.kind === 'task_target_reached')
        runtime.acknowledgedTransitionNoticeId = runtime.transitionNotice.id;
      await saveRuntime(runtime);
      return runtimeSnapshot(runtime);
    }),
  addSessionTime: publicProcedure
    .input(tokenInput.extend({ noticeId: z.string().uuid(), minutes: taskMinutes }))
    .mutation(async ({ input }) => {
      const userId = verifyToken(input.token).userId;
      const runtime = await runtimeFor(input.token);
      const notice = runtime.transitionNotice;
      let extended = false;
      if (notice?.id === input.noticeId) {
        if (notice.kind === 'task_target_reached' && runtime.run?.id === notice.runId) {
          extended = extendTaskRun(runtime, input.minutes);
          if (extended) runtime.acknowledgedTransitionNoticeId = notice.id;
        } else if (!runtime.run && ['focus_complete', 'pomodoro_complete'].includes(notice.kind)) {
          const history = await FocusRunHistoryModel.findOne({
            userId,
            runId: notice.runId,
            outcome: 'completed',
          }).lean();
          extended = continueFinishedSession(runtime, history?.run, input.noticeId, input.minutes);
        }
      }
      if (!extended)
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message:
            'This session can no longer be extended. Open Tempo to check the current session.',
        });
      // Reading archived history awaits I/O. Refuse to overwrite a session
      // started or changed while that lookup was in progress.
      const updated = await FocusRuntimeModel.findOneAndUpdate(
        { userId, revision: runtime.revision },
        {
          $set: {
            run: runtime.run,
            acknowledgedTransitionNoticeId: runtime.acknowledgedTransitionNoticeId,
          },
          $inc: { revision: 1 },
        },
        { new: true }
      );
      if (!updated)
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'The focus session changed. Try adding time again.',
        });
      await armFocusRuntimeDeadline(userId);
      cancelPendingEnrichment(userId);
      cancelPendingGoalSupportProfiles(userId);
      await scheduleActiveGoalProfile(userId);
      return runtimeSnapshot(updated);
    }),
});

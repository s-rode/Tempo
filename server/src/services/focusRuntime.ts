import crypto from 'crypto';
import type { ContextListRef, FocusTaskSource } from '../../../shared/reminders';
import { MIN_VISIBLE_PAUSE_MS } from '../../../shared/focusPauses';
import {
  DEFAULT_POMODORO_SETTINGS,
  resolvePomodoroSettings,
  type PomodoroSettings,
} from '../../../shared/pomodoro';
import { FocusRunHistoryModel, FocusRuntimeModel } from '../models/focusRuntime';

export type SuspensionReason =
  | 'calendar_event'
  | 'manual_pause'
  | 'pomodoro_break'
  | 'long_break'
  | 'awaiting_goal'
  | 'awaiting_start'
  | 'awaiting_system_resume'
  | 'screen_locked'
  | 'system_sleep';

export type FocusTransitionNoticeKind =
  | 'focus_complete'
  | 'break_started'
  | 'break_complete'
  | 'pomodoro_complete'
  | 'task_target_reached';

export interface FocusTransitionNotice {
  id: string;
  kind: FocusTransitionNoticeKind;
  runId: string;
  phaseId: string;
  phaseIndex: number;
  occurredAtMs: number;
  goal: string | null;
  breakDurationMs: number | null;
}

export type TodayPlanTaskSource = FocusTaskSource;
export const taskSourceSnapshot = (target: any): TodayPlanTaskSource => ({
  taskId: target.taskId,
  dateKey: target.dateKey,
  ...(target.source === 'reminder'
    ? {
        source: 'reminder',
        classificationText: target.classificationText,
        listId: target.listId,
        listName: target.listName,
        listContext: target.listContext,
      }
    : {}),
});

type RuntimeDocument = any;

const minute = 60_000;
/** A pause until resumed still ends on its own after 12 hours, like an open-ended task. */
export const OPEN_ENDED_PAUSE_MINUTES = 720;
const taskTargetFor = (run: any) => (run?.taskTarget?.taskId ? run.taskTarget : null);
const phaseElapsed = (current: any, now: number) =>
  current.activeElapsedMs +
  (current.state === 'running' && current.runningSinceMs
    ? Math.max(0, now - current.runningSinceMs)
    : 0);
const workElapsed = (run: any, now: number) =>
  (run?.phases || []).reduce(
    (total: number, entry: any) => total + (entry.kind === 'work' ? phaseElapsed(entry, now) : 0),
    0
  );
const phase = (
  kind: 'work' | 'short_break' | 'long_break',
  durationMinutes: number,
  state: string,
  goal: string | null = null,
  todayPlanTask: TodayPlanTaskSource | null = null,
  now = Date.now(),
  contextList: ContextListRef | null = null
) => ({
  id: crypto.randomUUID(),
  kind,
  goal,
  todayPlanTask: todayPlanTask ? { ...todayPlanTask } : null,
  contextList: contextList ? { ...contextList } : null,
  goalHistory:
    kind === 'work' && goal && state === 'running'
      ? [
          {
            goal,
            todayPlanTask: todayPlanTask ? { ...todayPlanTask } : null,
            contextList: contextList ? { ...contextList } : null,
            startedAtMs: now,
          },
        ]
      : [],
  startedAtMs: state === 'running' ? now : null,
  completedAtMs: null,
  plannedDurationMs: durationMinutes * minute,
  activeElapsedMs: 0,
  runningSinceMs: state === 'running' ? now : null,
  state,
  productiveMs: 0,
  distractedMs: 0,
});

const hasSystemSuspension = (runtime: RuntimeDocument) =>
  runtime.systemLocked || runtime.systemSleeping;

const currentPhase = (runtime: RuntimeDocument) =>
  runtime.run?.state === 'active'
    ? runtime.run.phases?.[runtime.run.currentPhaseIndex] || null
    : null;

const isBreakKind = (kind: string | undefined) => kind === 'short_break' || kind === 'long_break';

/**
 * A break is time away from the desk by design, so it keeps counting down
 * while the Mac is locked or asleep. Work, in contrast, freezes there.
 */
const isRunningBreak = (runtime: RuntimeDocument) => {
  const current = currentPhase(runtime);
  return Boolean(
    current && isBreakKind(current.kind) && current.state === 'running' && current.runningSinceMs
  );
};

/** A phase that is ready but waits for an explicit start (breaks, planned blocks). */
const isAwaitingPhase = (phase: any) =>
  phase?.state === 'awaiting_goal' || phase?.state === 'awaiting_start';

/**
 * A Pomodoro waiting for its next goal and an explicit manual pause already
 * define a safe accounting boundary. Waiting for a capture that those states
 * intentionally prevent would deadlock the runtime after wake.
 */
const shouldAwaitFreshSystemCapture = (runtime: RuntimeDocument, now = Date.now()) => {
  if (runtime.manualPauseUntilMs && runtime.manualPauseUntilMs > now) return false;
  const current = currentPhase(runtime);
  // Breaks deliberately suspend foreground capture. Requiring a capture to
  // resume the break after wake would wait for an event that cannot arrive.
  return !isAwaitingPhase(current) && current?.kind !== 'short_break' && current?.kind !== 'long_break';
};

const freezePhase = (runtime: RuntimeDocument, now: number) => {
  const current = currentPhase(runtime);
  if (!current || current.state !== 'running' || !current.runningSinceMs) return;
  current.activeElapsedMs = taskTargetFor(runtime.run)?.checkpointAtMs
    ? phaseElapsed(current, now)
    : Math.min(current.plannedDurationMs, phaseElapsed(current, now));
  current.runningSinceMs = null;
  current.state = 'suspended';
};

/**
 * Marks the start of a deliberate pause in the current work phase. Only one
 * pause is open at a time: a calendar event during a manual pause (or the
 * other way round) is one stretch away from work, not two.
 */
const openPause = (runtime: RuntimeDocument, now: number, reason: 'manual' | 'calendar') => {
  const current = currentPhase(runtime);
  if (!current || current.kind !== 'work') return;
  if (isAwaitingPhase(current) || current.state === 'completed') return;
  current.pauses ||= [];
  if (current.pauses.some((pause: any) => pause.endedAtMs === null || pause.endedAtMs === undefined))
    return;
  current.pauses.push({ startedAtMs: now, endedAtMs: null, reason });
};

/** Ends any open pause of a phase; a pause too short to matter is dropped. */
const closePauses = (phase: any, now: number) => {
  if (!phase?.pauses?.length) return;
  for (const pause of phase.pauses)
    if (pause.endedAtMs === null || pause.endedAtMs === undefined)
      pause.endedAtMs = Math.max(pause.startedAtMs, now);
  const kept = phase.pauses.filter(
    (pause: any) => pause.endedAtMs - pause.startedAtMs >= MIN_VISIBLE_PAUSE_MS
  );
  if (kept.length !== phase.pauses.length) phase.pauses = kept;
};

const resumePhase = (runtime: RuntimeDocument, now: number) => {
  const current = currentPhase(runtime);
  if (!current || isAwaitingPhase(current) || current.state === 'completed') return;
  if (runtime.calendarPauseUntilMs || runtime.manualPauseUntilMs) return;
  // The deliberate pause ends here, even if a lock or a pending fresh capture
  // still holds the clock: that wait is the ordinary system boundary.
  closePauses(current, now);
  // A break that kept running through a lock or sleep must keep its start.
  if (current.state === 'running' && current.runningSinceMs) return;
  if (hasSystemSuspension(runtime) || runtime.awaitingSystemResumeCapture) return;
  current.state = 'running';
  current.runningSinceMs = now;
};

const completeRun = (runtime: RuntimeDocument, now: number, state: 'completed' | 'cancelled') => {
  if (!runtime.run) return;
  freezePhase(runtime, now);
  const current = currentPhase(runtime);
  for (const entry of runtime.run.phases || []) closePauses(entry, now);
  if (current && current.state !== 'completed') {
    current.state = 'completed';
    current.runningSinceMs = null;
    current.completedAtMs = now;
  }
  runtime.run.state = state;
  runtime.run.completedAtMs = now;
};

export async function archiveFinishedRun(runtime: RuntimeDocument): Promise<void> {
  const run = runtime.run;
  if (!run || run.state === 'active' || !run.completedAtMs) return;
  await FocusRunHistoryModel.updateOne(
    { runId: run.id },
    {
      $setOnInsert: {
        userId: String(runtime.userId),
        runId: run.id,
        run: run.toObject ? run.toObject() : run,
        endedAtMs: run.completedAtMs,
        outcome: run.state,
      },
    },
    { upsert: true }
  );
  runtime.run = null;
}

const recordTransitionNotice = (
  runtime: RuntimeDocument,
  notice: Omit<FocusTransitionNotice, 'id' | 'occurredAtMs'>,
  now: number
) => {
  runtime.transitionNotice = {
    ...notice,
    id: crypto.randomUUID(),
    occurredAtMs: now,
  };
  // A new notice must never be hidden by acknowledgement of an earlier one.
  runtime.acknowledgedTransitionNoticeId = null;
};

const advancePhase = (
  runtime: RuntimeDocument,
  now: number,
  options: { emitTransitionNotice?: boolean } = {}
) => {
  const run = runtime.run;
  const current = currentPhase(runtime);
  if (!run || !current) return;
  const phaseIndex = run.currentPhaseIndex;
  const completedGoal = current.goal || null;
  const taskTarget = taskTargetFor(run);
  if (taskTarget && current.kind === 'work' && phaseIndex === run.phases.length - 1) {
    // Reaching a planned task target is a decision, not an automatic end.
    // Keep the work phase running so overtime remains real work time.
    taskTarget.checkpointAtMs = now;
    if (options.emitTransitionNotice) {
      recordTransitionNotice(
        runtime,
        {
          kind: 'task_target_reached',
          runId: run.id,
          phaseId: current.id,
          phaseIndex,
          goal: taskTarget.goalSnapshot || completedGoal,
          breakDurationMs: null,
        },
        now
      );
    }
    return;
  }
  current.activeElapsedMs = current.plannedDurationMs;
  current.runningSinceMs = null;
  current.state = 'completed';
  current.completedAtMs = now;

  if (run.kind === 'custom' || current.kind === 'long_break') {
    if (options.emitTransitionNotice) {
      recordTransitionNotice(
        runtime,
        {
          kind: run.kind === 'custom' ? 'focus_complete' : 'pomodoro_complete',
          runId: run.id,
          phaseId: current.id,
          phaseIndex,
          goal:
            run.kind === 'custom'
              ? completedGoal
              : [...run.phases].reverse().find((candidate: any) => candidate.kind === 'work')
                  ?.goal || null,
          breakDurationMs: null,
        },
        now
      );
    }
    completeRun(runtime, now, 'completed');
    return;
  }

  run.currentPhaseIndex += 1;
  const next = currentPhase(runtime);
  if (!next) {
    completeRun(runtime, now, 'completed');
    return;
  }
  // Breaks and work blocks never start on their own: the person starts each
  // one, so coming back late from a break never charges unattended work time.
  next.state = next.kind === 'work' && !taskTarget ? 'awaiting_goal' : 'awaiting_start';
  next.runningSinceMs = null;
  next.startedAtMs = null;

  if (options.emitTransitionNotice) {
    recordTransitionNotice(
      runtime,
      {
        kind: current.kind === 'work' ? 'break_started' : 'break_complete',
        runId: run.id,
        phaseId: current.id,
        phaseIndex,
        goal: current.kind === 'work' ? completedGoal : taskTarget?.goalSnapshot || lastWorkGoal(run)?.goal || null,
        breakDurationMs: current.kind === 'work' ? next.plannedDurationMs : null,
      },
      now
    );
  }
};

/** Applies timer expiry using server time. It never charges time while suspended. */
export const advanceRuntime = (
  runtime: RuntimeDocument,
  now = Date.now(),
  options: { emitTransitionNotice?: boolean } = {}
) => {
  if (runtime.calendarPauseUntilMs && now >= runtime.calendarPauseUntilMs) {
    runtime.calendarPauseUntilMs = null;
    runtime.calendarPausedAtMs = null;
    runtime.calendarPauseEventIds = [];
    runtime.awaitingSystemResumeCapture = shouldAwaitFreshSystemCapture(runtime, now);
    resumePhase(runtime, now);
  }
  // A native lock/sleep boundary and the deliberate fresh-capture gate are
  // authoritative. Never complete a phase or emit an alert while either is
  // active, even if a legacy record still says the phase was running.
  if (
    (hasSystemSuspension(runtime) || runtime.awaitingSystemResumeCapture) &&
    !isRunningBreak(runtime)
  )
    return null;
  if (
    runtime.manualPauseUntilMs &&
    now >= runtime.manualPauseUntilMs &&
    !hasSystemSuspension(runtime)
  ) {
    runtime.manualPauseUntilMs = null;
    runtime.manualPausedAtMs = null;
    runtime.manualPauseOpenEnded = false;
    resumePhase(runtime, now);
  }
  if (runtime.calendarPauseUntilMs) { freezePhase(runtime, now); return null; }
  const current = currentPhase(runtime);
  if (!current || current.state !== 'running' || !current.runningSinceMs) return;
  if (taskTargetFor(runtime.run)?.checkpointAtMs) return null;
  const elapsed = current.activeElapsedMs + Math.max(0, now - current.runningSinceMs);
  if (elapsed < current.plannedDurationMs) return null;
  // A break that ended while the Mac slept ended on time, not at wake.
  const endedAt = isBreakKind(current.kind)
    ? Math.min(now, current.runningSinceMs + (current.plannedDurationMs - current.activeElapsedMs))
    : now;
  advancePhase(runtime, endedAt, options);
  return runtime.transitionNotice as FocusTransitionNotice | null;
};

export async function getOrCreateRuntime(userId: string): Promise<RuntimeDocument> {
  return FocusRuntimeModel.findOneAndUpdate(
    { userId },
    { $setOnInsert: { userId } },
    { upsert: true, new: true }
  );
}

export const suspensionReasonsFor = (runtime: RuntimeDocument): SuspensionReason[] => {
  const reasons: SuspensionReason[] = [];
  if (runtime.calendarPauseUntilMs) reasons.push('calendar_event');
  if (runtime.manualPauseUntilMs) reasons.push('manual_pause');
  if (runtime.systemLocked) reasons.push('screen_locked');
  if (runtime.systemSleeping) reasons.push('system_sleep');
  if (runtime.awaitingSystemResumeCapture) reasons.push('awaiting_system_resume');
  const current = currentPhase(runtime);
  if (current?.state === 'awaiting_goal') reasons.push('awaiting_goal');
  if (current?.state === 'awaiting_start') reasons.push('awaiting_start');
  if (current?.kind === 'short_break' && current.state === 'running')
    reasons.push('pomodoro_break');
  if (current?.kind === 'long_break' && current.state === 'running') reasons.push('long_break');
  return reasons;
};

export const runtimeSnapshot = (runtime: RuntimeDocument, now = Date.now()) => {
  advanceRuntime(runtime, now);
  const current = currentPhase(runtime);
  const reasons = suspensionReasonsFor(runtime);
  const phaseElapsedMs = current
    ? taskTargetFor(runtime.run)?.checkpointAtMs
      ? phaseElapsed(current, now)
      : Math.min(current.plannedDurationMs, phaseElapsed(current, now))
    : 0;
  const trackingState = reasons.includes('calendar_event') ? 'paused' : reasons.length
    ? isBreakKind(current?.kind) && current?.state === 'running'
      ? 'break'
      : 'paused'
    : runtime.run?.state === 'active'
      ? 'active'
      : 'normal';
  const runValue = runtime.run?.toObject ? runtime.run.toObject() : runtime.run;
  const phaseValue = current?.toObject ? current.toObject() : current;
  const pendingNotice = runtime.transitionNotice;
  const transitionNotice =
    pendingNotice?.id && pendingNotice.id !== runtime.acknowledgedTransitionNoticeId
      ? pendingNotice.toObject
        ? pendingNotice.toObject()
        : pendingNotice
      : null;
  const taskTarget = taskTargetFor(runtime.run);
  const pauseDeadlines = [runtime.manualPauseUntilMs, runtime.calendarPauseUntilMs].filter((value) => typeof value === 'number' && value > now);
  const nextDeadlineAtMs = pauseDeadlines.length ? Math.min(...pauseDeadlines) : runtime.manualPauseUntilMs
    ? runtime.manualPauseUntilMs
    : !taskTarget?.checkpointAtMs && current?.state === 'running' && current.runningSinceMs
      ? current.runningSinceMs + Math.max(0, current.plannedDurationMs - current.activeElapsedMs)
      : null;
  return {
    mode: runtime.run?.state === 'active' ? runtime.run.kind : 'normal',
    trackingState,
    suspension: {
      reasons,
      // A pause until resumed has no end to count down to; its cap is internal.
      pausedUntilMs:
        Math.max(
          runtime.manualPauseOpenEnded ? 0 : runtime.manualPauseUntilMs || 0,
          runtime.calendarPauseUntilMs || 0
        ) || null,
      manualPauseOpenEnded: Boolean(runtime.manualPauseUntilMs && runtime.manualPauseOpenEnded),
      calendarPausedAtMs: runtime.calendarPausedAtMs || null,
      manualPausedAtMs: runtime.manualPausedAtMs || null,
      suspendedAtMs: runtime.systemSuspendedAtMs || runtime.calendarPausedAtMs || null,
    },
    run: runtime.run?.state === 'active' ? runValue : null,
    currentPhase: current ? { ...phaseValue, activeElapsedMs: phaseElapsedMs } : null,
    // An open-ended task has no countdown in focus; Pomodoro blocks still do.
    phaseRemainingMs:
      !current ||
      (taskTarget?.openEnded && runtime.run?.kind === 'custom' && current.kind === 'work')
        ? null
        : Math.max(0, current.plannedDurationMs - phaseElapsedMs),
    taskProgress: taskTarget
      ? {
          taskId: taskTarget.taskId,
          dateKey: taskTarget.dateKey,
          source: taskTarget.source || 'manual',
          goal: taskTarget.goalSnapshot,
          estimatedMinutes: taskTarget.estimatedMinutes,
          workTargetMs: taskTarget.workTargetMs,
          workElapsedMs: workElapsed(runtime.run, now),
          checkpointAtMs: taskTarget.checkpointAtMs || null,
          openEnded: Boolean(taskTarget.openEnded),
          sampledAtMs: now,
        }
      : null,
    nextDeadlineAtMs,
    transitionNotice,
    revision: runtime.revision || 0,
  };
};

export async function saveRuntime(
  runtime: RuntimeDocument,
  options: { rearmScheduler?: boolean } = {}
) {
  runtime.revision = (runtime.revision || 0) + 1;
  await runtime.save();
  if (options.rearmScheduler !== false) {
    // Avoid a static circular dependency: the scheduler invokes this helper
    // after it advances a deadline, while ordinary runtime mutations re-arm it.
    void import('./focusRuntimeScheduler').then(({ armFocusRuntimeDeadline }) =>
      armFocusRuntimeDeadline(String(runtime.userId))
    );
  }
  return runtime;
}

/** Applies a native lock, unlock, sleep or wake boundary to the runtime. */
export const setSystemSuspensionState = (
  runtime: RuntimeDocument,
  kind: 'lock' | 'unlock' | 'sleep' | 'wake',
  now: number
) => {
  if (kind === 'lock' || kind === 'sleep') {
    if (!isRunningBreak(runtime)) freezePhase(runtime, now);
    if (!runtime.systemSuspendedAtMs) runtime.systemSuspendedAtMs = now;
  }
  if (kind === 'lock') runtime.systemLocked = true;
  if (kind === 'sleep') runtime.systemSleeping = true;
  if (kind === 'unlock') runtime.systemLocked = false;
  if (kind === 'wake') runtime.systemSleeping = false;
  if (!hasSystemSuspension(runtime)) {
    runtime.systemSuspendedAtMs = null;
    runtime.awaitingSystemResumeCapture = shouldAwaitFreshSystemCapture(runtime, now);
  }
  if (
    !hasSystemSuspension(runtime) &&
    !runtime.awaitingSystemResumeCapture &&
    (!runtime.manualPauseUntilMs || now >= runtime.manualPauseUntilMs)
  ) {
    if (runtime.manualPauseUntilMs && now >= runtime.manualPauseUntilMs) {
      runtime.manualPauseUntilMs = null;
      runtime.manualPausedAtMs = null;
      runtime.manualPauseOpenEnded = false;
    }
    resumePhase(runtime, now);
  }
};

export async function setSystemSuspension(
  userId: string,
  kind: 'lock' | 'unlock' | 'sleep' | 'wake',
  occurredAtMs = Date.now()
) {
  const runtime = await getOrCreateRuntime(userId);
  const now = Math.min(occurredAtMs, Date.now());
  setSystemSuspensionState(runtime, kind, now);
  await saveRuntime(runtime);
  return runtimeSnapshot(runtime, now);
}

/**
 * Clears a stale native lock/sleep state after the user has already returned
 * to their desktop. The next stable foreground capture remains the boundary
 * that resumes phase timing, so no wake interval is charged as focus time.
 */
export async function resumeFromStaleSystemSuspension(userId: string) {
  const runtime = await getOrCreateRuntime(userId);
  runtime.systemLocked = false;
  runtime.systemSleeping = false;
  runtime.systemSuspendedAtMs = null;
  runtime.awaitingSystemResumeCapture = shouldAwaitFreshSystemCapture(runtime);
  await saveRuntime(runtime);
  return runtimeSnapshot(runtime);
}

/**
 * Startup reconciliation: Tempo may have been quit while the screen was locked
 * or the Mac asleep, so the matching unlock/wake notification was never seen.
 * The caller has verified the screen is not locked; clear only when the
 * persisted state is actually stale so a healthy runtime is never touched.
 */
export async function clearStaleSystemSuspensionIfPresent(userId: string) {
  const runtime = await getOrCreateRuntime(userId);
  if (!hasSystemSuspension(runtime)) return { cleared: false };
  await resumeFromStaleSystemSuspension(userId);
  return { cleared: true };
}

/** Starts phase timing only after native monitoring has committed a fresh activity. */
export async function resumeAfterSystemCapture(userId: string) {
  const runtime = await getOrCreateRuntime(userId);
  if (!runtime.awaitingSystemResumeCapture || hasSystemSuspension(runtime))
    return runtimeSnapshot(runtime);
  const now = Date.now();
  runtime.awaitingSystemResumeCapture = false;
  if (!runtime.manualPauseUntilMs || now >= runtime.manualPauseUntilMs) {
    if (runtime.manualPauseUntilMs && now >= runtime.manualPauseUntilMs) {
      runtime.manualPauseUntilMs = null;
      runtime.manualPausedAtMs = null;
      runtime.manualPauseOpenEnded = false;
    }
    resumePhase(runtime, now);
  }
  await saveRuntime(runtime);
  return runtimeSnapshot(runtime, now);
}

export async function acknowledgeTransitionNotice(userId: string, noticeId: string) {
  const runtime = await getOrCreateRuntime(userId);
  if (runtime.transitionNotice?.id === noticeId) {
    runtime.acknowledgedTransitionNoticeId = noticeId;
    await saveRuntime(runtime);
  }
  return runtimeSnapshot(runtime);
}

export const createCustomRun = (
  goal: string,
  durationMinutes: number,
  now = Date.now(),
  todayPlanTask: TodayPlanTaskSource | null = null,
  originalEstimateMinutes: number | null = null,
  contextList: ContextListRef | null = null
) => ({
  id: crypto.randomUUID(),
  kind: 'custom',
  state: 'active',
  currentPhaseIndex: 0,
  phases: [
    {
      ...phase('work', durationMinutes, 'running', goal, todayPlanTask, now, contextList),
      runningSinceMs: now,
      startedAtMs: now,
    },
  ],
  taskTarget: todayPlanTask
    ? {
        ...todayPlanTask,
        goalSnapshot: goal,
        estimatedMinutes: originalEstimateMinutes,
        workTargetMs: durationMinutes * minute,
        checkpointAtMs: null,
        openEnded: false,
      }
    : null,
  startedAtMs: now,
  completedAtMs: null,
});

export const createPomodoroRun = (
  firstGoal: string,
  now = Date.now(),
  todayPlanTask: TodayPlanTaskSource | null = null,
  workTargetMinutes: number | null = null,
  originalEstimateMinutes: number | null = null,
  contextList: ContextListRef | null = null,
  settings: PomodoroSettings = DEFAULT_POMODORO_SETTINGS
) => {
  const lengths = resolvePomodoroSettings(settings);
  const block = lengths.workMinutes;
  return {
    id: crypto.randomUUID(),
    kind: 'pomodoro',
    state: 'active',
    currentPhaseIndex: 0,
    phases:
      todayPlanTask && workTargetMinutes
        ? Array.from({ length: Math.ceil(workTargetMinutes / block) }, (_, index) => {
            const blockMinutes = Math.min(block, workTargetMinutes - index * block);
            const work = phase(
              'work',
              blockMinutes,
              index === 0 ? 'running' : 'suspended',
              firstGoal,
              todayPlanTask,
              now
            );
            return index === 0
              ? [work]
              : [phase('short_break', lengths.shortBreakMinutes, 'suspended'), work];
          }).flat()
        : Array.from({ length: lengths.blocksBeforeLongBreak }, (_, index) => {
            const work =
              index === 0
                ? {
                    ...phase('work', block, 'running', firstGoal, todayPlanTask, now, contextList),
                    runningSinceMs: now,
                    startedAtMs: now,
                  }
                : phase('work', block, 'awaiting_goal');
            const last = index === lengths.blocksBeforeLongBreak - 1;
            return [
              work,
              last
                ? phase('long_break', lengths.longBreakMinutes, 'suspended')
                : phase('short_break', lengths.shortBreakMinutes, 'suspended'),
            ];
          }).flat(),
    taskTarget:
      todayPlanTask && workTargetMinutes
        ? {
            ...todayPlanTask,
            goalSnapshot: firstGoal,
            estimatedMinutes: originalEstimateMinutes,
            workTargetMs: workTargetMinutes * minute,
            checkpointAtMs: null,
            openEnded: false,
          }
        : null,
    // Kept on the run, so extending or restarting it uses the same lengths.
    pomodoro: lengths,
    startedAtMs: now,
    completedAtMs: null,
  };
};

/** An extension starts at the click, never retroactively erasing overtime. */
export const extendTaskRun = (runtime: RuntimeDocument, minutes: number, now = Date.now()) => {
  const run = runtime.run;
  const target = taskTargetFor(run);
  const current = currentPhase(runtime);
  if (!target || !current || !target.checkpointAtMs || current.kind !== 'work') return false;
  const elapsed = workElapsed(run, now);
  if (elapsed + minutes * minute > 24 * 60 * minute) return false;
  if (current.state === 'running') {
    current.activeElapsedMs = phaseElapsed(current, now);
    current.runningSinceMs = now;
  }
  target.workTargetMs = elapsed + minutes * minute;
  target.checkpointAtMs = null;
  const lengths = resolvePomodoroSettings(run.pomodoro);
  const block = lengths.workMinutes;
  const first = run.kind === 'pomodoro' ? Math.min(minutes, block) : minutes;
  current.plannedDurationMs = current.activeElapsedMs + first * minute;
  if (run.kind === 'pomodoro') {
    for (let remaining = minutes - first; remaining > 0; remaining -= block) {
      run.phases.push(phase('short_break', lengths.shortBreakMinutes, 'suspended'));
      run.phases.push(
        phase(
          'work',
          Math.min(block, remaining),
          'suspended',
          target.goalSnapshot,
          taskSourceSnapshot(target)
        )
      );
    }
  }
  return true;
};

/** Continue a naturally finished session without charging the gap after its timer. */
export const continueFinishedSession = (
  runtime: RuntimeDocument,
  finishedRun: any,
  noticeId: string,
  minutes: number,
  now = Date.now()
) => {
  const notice = runtime.transitionNotice;
  if (
    runtime.run?.state === 'active' ||
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > 720 ||
    notice?.id !== noticeId ||
    !['focus_complete', 'pomodoro_complete'].includes(notice?.kind) ||
    finishedRun?.id !== notice.runId ||
    finishedRun?.state !== 'completed' ||
    taskTargetFor(finishedRun)
  )
    return false;
  const lastWork = [...finishedRun.phases].reverse().find((entry: any) => entry.kind === 'work');
  if (!lastWork?.goal) return false;
  // The finished run stays in history. A new work segment preserves its goal
  // and provenance, while starting both accounting and the deadline at now.
  runtime.run = createCustomRun(lastWork.goal, minutes, now);
  runtime.run.phases[0].todayPlanTask = lastWork.todayPlanTask || null;
  runtime.run.phases[0].goalHistory[0].todayPlanTask = lastWork.todayPlanTask || null;
  runtime.run.phases[0].contextList = lastWork.contextList || null;
  runtime.run.phases[0].goalHistory[0].contextList = lastWork.contextList || null;
  if (
    runtime.calendarPauseUntilMs ||
    runtime.manualPauseUntilMs ||
    hasSystemSuspension(runtime) ||
    runtime.awaitingSystemResumeCapture
  )
    freezePhase(runtime, now);
  runtime.acknowledgedTransitionNoticeId = notice.id;
  return true;
};

/** Pauses the session by hand, for a while or (without minutes) until resumed. */
export const pauseManually = (
  runtime: RuntimeDocument,
  durationMinutes: number | null,
  now = Date.now()
) => {
  freezePhase(runtime, now);
  openPause(runtime, now, 'manual');
  runtime.manualPauseUntilMs = now + (durationMinutes ?? OPEN_ENDED_PAUSE_MINUTES) * minute;
  runtime.manualPausedAtMs = now;
  runtime.manualPauseOpenEnded = durationMinutes === null;
};

export {
  isRunningBreak,
  isAwaitingPhase,
  currentPhase,
  freezePhase,
  resumePhase,
  completeRun,
  shouldAwaitFreshSystemCapture,
  openPause,
  closePauses,
};


/** Calendar owns an independent lease. Ending it never clears a manual pause. */
export function applyCalendarPause(runtime: RuntimeDocument, untilMs: number | null, now = Date.now()) {
  const wasPaused = Boolean(runtime.calendarPauseUntilMs);
  const until = untilMs && untilMs > now ? untilMs : null;
  if (until) {
    freezePhase(runtime, now);
    openPause(runtime, now, 'calendar');
    runtime.calendarPausedAtMs ||= now;
  }
  runtime.calendarPauseUntilMs = until;
  if (!until) {
    runtime.calendarPausedAtMs = null;
    runtime.calendarPauseEventIds = [];
    if (wasPaused) runtime.awaitingSystemResumeCapture = shouldAwaitFreshSystemCapture(runtime, now);
    resumePhase(runtime, now);
  }
  return wasPaused !== Boolean(until);
}

const lastWorkGoal = (run: any) =>
  [...(run?.phases || []).slice(0, (run?.currentPhaseIndex ?? 0) + 1)]
    .reverse()
    .find((entry: any) => entry.kind === 'work' && entry.goal?.trim()) || null;

/** Starts a work phase now, recording its goal boundary. */
const startWorkPhase = (
  next: any,
  goal: string,
  todayPlanTask: TodayPlanTaskSource | null,
  contextList: ContextListRef | null,
  now: number
) => {
  next.goal = goal;
  next.todayPlanTask = todayPlanTask ? { ...todayPlanTask } : null;
  next.contextList = contextList ? { ...contextList } : null;
  next.goalHistory = [
    {
      goal,
      todayPlanTask: todayPlanTask ? { ...todayPlanTask } : null,
      contextList: contextList ? { ...contextList } : null,
      startedAtMs: now,
    },
  ];
  next.state = 'running';
  next.runningSinceMs = now;
  next.startedAtMs = now;
  next.completedAtMs = null;
};

/** Holds a phase that was just started while a pause or system boundary applies. */
const holdIfSuspended = (runtime: RuntimeDocument, now: number) => {
  if (
    runtime.calendarPauseUntilMs ||
    runtime.manualPauseUntilMs ||
    ((hasSystemSuspension(runtime) || runtime.awaitingSystemResumeCapture) && !isRunningBreak(runtime))
  )
    freezePhase(runtime, now);
};

/**
 * Starts the phase that is waiting for the person: a break, or the next work
 * block. A Pomodoro block without a planned task continues the last goal;
 * a different goal goes through confirmWorkGoal instead.
 */
export const startNextPhase = (runtime: RuntimeDocument, now = Date.now()) => {
  const run = runtime.run;
  const current = currentPhase(runtime);
  if (!run || !current || !isAwaitingPhase(current)) return false;
  if (isBreakKind(current.kind)) {
    current.state = 'running';
    current.runningSinceMs = now;
    current.startedAtMs = now;
  } else {
    const target = taskTargetFor(run);
    if (target) startWorkPhase(current, target.goalSnapshot, taskSourceSnapshot(target), null, now);
    else {
      const previous = lastWorkGoal(run);
      if (!previous) return false;
      startWorkPhase(current, previous.goal, previous.todayPlanTask || null, previous.contextList || null, now);
    }
  }
  if (runtime.transitionNotice?.id && runtime.transitionNotice.runId === run.id)
    runtime.acknowledgedTransitionNoticeId = runtime.transitionNotice.id;
  holdIfSuspended(runtime, now);
  return true;
};

/**
 * Ends the break early (or skips one that has not started) and starts the
 * next work block at once with the same goal: skipping is the start.
 */
export const skipBreakNow = (runtime: RuntimeDocument, now = Date.now()) => {
  const run = runtime.run;
  const current = currentPhase(runtime);
  if (!run || !current || !isBreakKind(current.kind)) return false;
  if (current.state === 'running') current.activeElapsedMs = phaseElapsed(current, now);
  current.state = 'completed';
  current.runningSinceMs = null;
  current.completedAtMs = now;
  if (runtime.transitionNotice?.id && runtime.transitionNotice.runId === run.id)
    runtime.acknowledgedTransitionNoticeId = runtime.transitionNotice.id;
  if (current.kind === 'long_break') {
    completeRun(runtime, now, 'completed');
    return true;
  }
  run.currentPhaseIndex += 1;
  const next = currentPhase(runtime);
  if (!next) {
    completeRun(runtime, now, 'completed');
    return true;
  }
  const target = taskTargetFor(run);
  const previous = target ? null : lastWorkGoal(run);
  if (target) startWorkPhase(next, target.goalSnapshot, taskSourceSnapshot(target), null, now);
  else if (previous)
    startWorkPhase(next, previous.goal, previous.todayPlanTask || null, previous.contextList || null, now);
  else {
    next.state = 'awaiting_goal';
    next.runningSinceMs = null;
  }
  holdIfSuspended(runtime, now);
  return true;
};

/**
 * A block just ended and its break waits to be started: "+5 min" means more
 * work before the break, so the finished block reopens with the extra time
 * and the break waits again behind it. The wait in between is a pause.
 */
const extendFinishedWorkBlock = (runtime: RuntimeDocument, minutes: number, now: number) => {
  const run = runtime.run;
  const index = run.currentPhaseIndex;
  const pendingBreak = run.phases[index];
  const work = run.phases[index - 1];
  if (!work || work.kind !== 'work' || work.state !== 'completed') return false;
  const waitStartedAtMs = work.completedAtMs;
  pendingBreak.state = 'suspended';
  pendingBreak.runningSinceMs = null;
  pendingBreak.startedAtMs = null;
  run.currentPhaseIndex = index - 1;
  work.plannedDurationMs = work.activeElapsedMs + minutes * minute;
  work.state = 'running';
  work.runningSinceMs = now;
  work.completedAtMs = null;
  if (typeof waitStartedAtMs === 'number' && now - waitStartedAtMs >= MIN_VISIBLE_PAUSE_MS) {
    work.pauses ||= [];
    work.pauses.push({ startedAtMs: waitStartedAtMs, endedAtMs: now, reason: 'manual' });
  }
  const target = taskTargetFor(run);
  if (target) target.workTargetMs = (target.workTargetMs || 0) + minutes * minute;
  if (runtime.transitionNotice?.id && runtime.transitionNotice.runId === run.id)
    runtime.acknowledgedTransitionNoticeId = runtime.transitionNotice.id;
  holdIfSuspended(runtime, now);
  return true;
};

/**
 * Adds minutes to the current work block or break, from the click on. While
 * a break waits to start, the time goes to the work block that just ended.
 */
export const addPhaseTime = (runtime: RuntimeDocument, minutes: number, now = Date.now()) => {
  const run = runtime.run;
  const current = currentPhase(runtime);
  if (!run || !current || current.state === 'completed' || current.state === 'awaiting_goal')
    return false;
  if (current.state === 'awaiting_start' && isBreakKind(current.kind))
    return extendFinishedWorkBlock(runtime, minutes, now);
  const target = taskTargetFor(run);
  if (target?.checkpointAtMs) return extendTaskRun(runtime, minutes, now);
  if (target?.openEnded && run.kind === 'custom') return false;
  const elapsed = phaseElapsed(current, now);
  // Time that already ran out cannot be given back retroactively.
  current.plannedDurationMs = Math.max(current.plannedDurationMs, elapsed) + minutes * minute;
  if (target && current.kind === 'work') target.workTargetMs = (target.workTargetMs || 0) + minutes * minute;
  return true;
};

/**
 * Starts the Pomodoro cycle over at block 1 of 4 with the current goal. The
 * interrupted run stays in history; the new first block starts at the click.
 */
export const restartPomodoro = (runtime: RuntimeDocument, now = Date.now()) => {
  const run = runtime.run;
  if (!run || run.state !== 'active' || run.kind !== 'pomodoro') return null;
  const target = taskTargetFor(run);
  const previous = lastWorkGoal(run);
  const goal = target?.goalSnapshot || previous?.goal;
  if (!goal) return null;
  const finished = run;
  completeRun(runtime, now, 'cancelled');
  const remainingTargetMinutes = target
    ? Math.max(1, Math.round(((target.workTargetMs || 0) - workElapsed(finished, now)) / minute))
    : null;
  const next = createPomodoroRun(
    goal,
    now,
    target ? taskSourceSnapshot(target) : previous?.todayPlanTask || null,
    target ? (target.openEnded ? OPEN_ENDED_PAUSE_MINUTES : remainingTargetMinutes) : null,
    target?.estimatedMinutes ?? null,
    target ? null : previous?.contextList || null,
    resolvePomodoroSettings(finished.pomodoro)
  );
  if (target?.openEnded && next.taskTarget) next.taskTarget.openEnded = true;
  return { finished, next };
};

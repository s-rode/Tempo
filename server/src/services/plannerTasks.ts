import type { GoalTask } from '../models/goalPlan';

/** Pure helpers for the built-in planner. No database or clock access here. */

export const PLANNER_GOAL_COLORS = [
  'blue',
  'indigo',
  'purple',
  'pink',
  'red',
  'orange',
  'yellow',
  'green',
  'mint',
  'teal',
  'graphite',
] as const;
export type PlannerGoalColor = (typeof PLANNER_GOAL_COLORS)[number];

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export const isDateKey = (value: string): boolean => {
  if (!DATE_KEY.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day, 12);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
};

/** Local noon avoids daylight-saving edges when stepping through days. */
export const dateFromKey = (dateKey: string): Date => {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
};

export const keyFromDate = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export const addDays = (dateKey: string, days: number): string => {
  const date = dateFromKey(dateKey);
  date.setDate(date.getDate() + days);
  return keyFromDate(date);
};

/** Monday of the week that contains `dateKey`. */
export const weekStartOf = (dateKey: string): string => {
  const date = dateFromKey(dateKey);
  return addDays(dateKey, -((date.getDay() + 6) % 7));
};

export const weekDayKeys = (weekStartKey: string): string[] =>
  Array.from({ length: 7 }, (_, index) => addDays(weekStartKey, index));

export const openTasks = (tasks: GoalTask[]): GoalTask[] =>
  tasks.filter((task) => task.completedAtMs === null).sort((a, b) => a.position - b.position);

export const doneTasks = (tasks: GoalTask[]): GoalTask[] =>
  tasks
    .filter((task) => task.completedAtMs !== null)
    .sort((a, b) => (a.completedAtMs || 0) - (b.completedAtMs || 0));

/** Open tasks in queue order with dense positions, followed by finished ones. */
export const normalizeTasks = (tasks: GoalTask[]): GoalTask[] => [
  ...openTasks(tasks).map((task, position) => ({ ...task, position })),
  ...doneTasks(tasks),
];

/** Inserts an open task at a queue index (clamped) and renumbers the queue. */
export const insertOpenTask = (tasks: GoalTask[], task: GoalTask, index: number): GoalTask[] => {
  const queue = openTasks(tasks.filter((entry) => entry.id !== task.id));
  const at = Math.max(0, Math.min(Math.trunc(index), queue.length));
  queue.splice(at, 0, { ...task, completedAtMs: null });
  return [...queue.map((entry, position) => ({ ...entry, position })), ...doneTasks(tasks)];
};

export const removeTask = (tasks: GoalTask[], taskId: string): GoalTask[] =>
  normalizeTasks(tasks.filter((task) => task.id !== taskId));

/**
 * Appends unfinished tasks from earlier days to today's queue. The day a task
 * was first planned for is kept so the interface can say where it came from.
 */
export const carryOver = (
  today: GoalTask[],
  earlier: Array<{ dateKey: string; tasks: GoalTask[] }>
): GoalTask[] => {
  const queue = openTasks(today);
  const known = new Set(today.map((task) => task.id));
  // A repeating task is on a day once: today's own copy, else the newest
  // unfinished one. Older unfinished copies are left behind (and dropped).
  const onToday = new Set(today.map((task) => task.routineId).filter(Boolean));
  const earliestFirst = [...earlier].sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  const newest = new Map<string, string>();
  for (const day of earliestFirst)
    for (const task of openTasks(day.tasks))
      if (task.routineId) newest.set(task.routineId, task.id);
  const stale = (task: GoalTask) =>
    Boolean(task.routineId) &&
    (onToday.has(task.routineId) || newest.get(task.routineId as string) !== task.id);
  for (const day of earliestFirst)
    for (const task of openTasks(day.tasks)) {
      if (known.has(task.id) || stale(task)) continue;
      known.add(task.id);
      queue.push({ ...task, carriedFromDateKey: task.carriedFromDateKey || day.dateKey });
    }
  return [...queue.map((task, position) => ({ ...task, position })), ...doneTasks(today)];
};

/** How task names are compared: case, extra spaces and a trailing period don't count. */
export const taskNameKey = (text: string): string =>
  text.trim().replace(/\s+/g, ' ').replace(/\.+$/, '').toLocaleLowerCase();

/**
 * The goal each task name was last linked to, so a task typed again (say
 * "Flashcards") can start with the same goal. Later days win; within a day the
 * later task wins. Goals outside `usableGoalIds` (finished or deleted) are
 * skipped, falling back to the name's previous goal.
 */
export const rememberedGoals = (
  days: Array<{ dateKey: string; tasks: GoalTask[] }>,
  usableGoalIds: Set<string>
): Record<string, string> => {
  const remembered: Record<string, string> = {};
  const ordered = [...days].sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  for (const day of ordered)
    for (const task of [...openTasks(day.tasks), ...doneTasks(day.tasks)]) {
      if (!task.goalId || !usableGoalIds.has(task.goalId)) continue;
      const key = taskNameKey(task.text);
      if (key) remembered[key] = task.goalId;
    }
  return remembered;
};

type RoutineRule = { repeat: 'daily' | 'weekdays' | 'weekly'; startDateKey: string };

/** Whether a repeating task belongs on `dateKey`. */
export const repeatsOn = (routine: RoutineRule, dateKey: string): boolean => {
  if (dateKey < routine.startDateKey) return false;
  const weekday = dateFromKey(dateKey).getDay();
  if (routine.repeat === 'daily') return true;
  if (routine.repeat === 'weekdays') return weekday >= 1 && weekday <= 5;
  return weekday === dateFromKey(routine.startDateKey).getDay();
};

/**
 * Adds today's task for each repeating task due today, at the front of the
 * queue. A routine already on
 * today (for example yesterday's unfinished one, carried over) isn't added
 * twice, and one added once today isn't added again after it was deleted.
 */
export const addDueRoutines = <
  R extends RoutineRule & {
    id: string;
    text: string;
    goalId: string | null;
    estimatedMinutes: number | null;
    lastAddedDateKey: string;
    skippedDateKeys?: string[];
  },
>(
  today: GoalTask[],
  routines: R[],
  todayKey: string,
  makeId: () => string
): { tasks: GoalTask[]; added: R[] } => {
  const present = new Set(today.map((task) => task.routineId).filter(Boolean));
  const added: R[] = [];
  const copies: GoalTask[] = [];
  for (const routine of routines) {
    if (
      routine.lastAddedDateKey >= todayKey ||
      !repeatsOn(routine, todayKey) ||
      routine.skippedDateKeys?.includes(todayKey)
    )
      continue;
    added.push(routine);
    if (present.has(routine.id)) continue;
    copies.push({
      id: makeId(),
      text: routine.text,
      estimatedMinutes: routine.estimatedMinutes,
      position: copies.length,
      completedAtMs: null,
      goalId: routine.goalId,
      carriedFromDateKey: null,
      routineId: routine.id,
    });
  }
  // Repeating tasks go first in the day's queue, ahead of what was carried over.
  const queue = [...copies, ...openTasks(today)];
  return {
    tasks: [...queue.map((task, position) => ({ ...task, position })), ...doneTasks(today)],
    added,
  };
};

/**
 * The copies repeating tasks will get on an upcoming day, for the Week plan to
 * show ahead of time. Nothing is stored: the real copy is still added when the
 * day becomes today, at the top of that day. A day that already has a copy (moved there, or the
 * task's own first day) or that the user took the task off shows none.
 */
export const upcomingRoutineCopies = <
  R extends RoutineRule & {
    id: string;
    text: string;
    goalId: string | null;
    estimatedMinutes: number | null;
    lastAddedDateKey: string;
    skippedDateKeys?: string[];
  },
>(
  routines: R[],
  dayTasks: GoalTask[],
  dateKey: string,
  todayKey: string
): R[] => {
  if (dateKey <= todayKey) return [];
  const present = new Set(dayTasks.map((task) => task.routineId).filter(Boolean));
  return routines.filter(
    (routine) =>
      routine.lastAddedDateKey < dateKey &&
      repeatsOn(routine, dateKey) &&
      !present.has(routine.id) &&
      !routine.skippedDateKeys?.includes(dateKey)
  );
};

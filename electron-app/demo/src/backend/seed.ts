/**
 * Sample history for the demo: three goals, a week plan, and about two weeks
 * of tracked activity and focus sessions, so Today, Plan and Analysis have
 * something to show the moment the page opens. Generated from a fixed seed
 * per calendar day, relative to the visitor's clock and time zone.
 */
import { randomUUID } from './shims/crypto'
import { appRouter } from './server'
import { User as UserModel } from '../../../../server/src/models/user'
import { CategoryModel } from '../../../../server/src/models/category'
import { GoalPlanModel, type GoalTask } from '../../../../server/src/models/goalPlan'
import { PlannerGoalModel } from '../../../../server/src/models/plannerGoal'
import { ActiveWindowEventModel } from '../../../../server/src/models/activeWindowEvent'
import { FocusRunHistoryModel } from '../../../../server/src/models/focusRuntime'
import { createCustomRun } from '../../../../server/src/services/focusRuntime'
import { forgetPlannerState, forgetRollover } from '../../../../server/src/services/plannerState'
import { invalidateAnalyticsInputs } from '../../../../server/src/services/analyticsDataCache'
import { ALL_ACTIVITIES, judgeActivity, type DemoActivity } from '../world/activities'

const MINUTE = 60_000
const HISTORY_DAYS = 15

const keyFromDate = (date: Date) =>
  [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
const dayStart = (offsetDays: number) => {
  const date = new Date()
  date.setHours(0, 0, 0, 0)
  date.setDate(date.getDate() + offsetDays)
  return date
}

const random = (seedText: string) => {
  let seed = 0
  for (const char of seedText) seed = (Math.imul(seed, 31) + char.charCodeAt(0)) >>> 0
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let t = seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface GoalSeed { key: 'thesis' | 'french' | 'fitness'; title: string; color: string; icon: string; notes: string; weeklyTargetMinutes: number | null }
const GOALS: GoalSeed[] = [
  { key: 'thesis', title: 'Finish the thesis', color: 'green', icon: '📘', notes: 'Hand in by the end of February.', weeklyTargetMinutes: 900 },
  { key: 'french', title: 'French B1', color: 'orange', icon: '🇫🇷', notes: 'Exam in spring.', weeklyTargetMinutes: 150 },
  { key: 'fitness', title: 'Run a half marathon', color: 'teal', icon: '🏃', notes: '', weeklyTargetMinutes: null }
]

interface TaskSeed { text: string; goal: GoalSeed['key']; minutes: number; desk: boolean }
const PAST_TASKS: TaskSeed[] = [
  { text: 'Write results section 4.1', goal: 'thesis', minutes: 90, desk: true },
  { text: 'Read papers on attention residue', goal: 'thesis', minutes: 45, desk: true },
  { text: 'Clean survey data for the analysis', goal: 'thesis', minutes: 60, desk: true },
  { text: 'Run the mixed model for the results', goal: 'thesis', minutes: 60, desk: true },
  { text: 'Draft figure 2 for chapter 4', goal: 'thesis', minutes: 45, desk: true },
  { text: 'Revise chapter 3 after feedback', goal: 'thesis', minutes: 75, desk: true },
  { text: 'French: listening unit 12', goal: 'french', minutes: 30, desk: true },
  { text: 'French: vocabulary for unit 13', goal: 'french', minutes: 25, desk: true },
  { text: 'Easy run 5 km', goal: 'fitness', minutes: 35, desk: false }
]

const TODAY_TASKS: Array<TaskSeed & { doneInMorning?: boolean }> = [
  { text: 'Read two papers on attention residue', goal: 'thesis', minutes: 45, desk: true, doneInMorning: true },
  { text: 'Write results section 4.2', goal: 'thesis', minutes: 60, desk: true },
  { text: 'Fix figure 3 labels', goal: 'thesis', minutes: 20, desk: true },
  { text: 'French: listening unit 14', goal: 'french', minutes: 30, desk: true },
  { text: 'Interval run 8 × 400 m', goal: 'fitness', minutes: 50, desk: false }
]

const UPCOMING_TASKS: TaskSeed[] = [
  { text: 'Write discussion section 5.1', goal: 'thesis', minutes: 90, desk: true },
  { text: 'Send chapter 4 to supervisor', goal: 'thesis', minutes: 15, desk: true },
  { text: 'French: mock listening exam', goal: 'french', minutes: 40, desk: true },
  { text: 'Long run 14 km', goal: 'fitness', minutes: 80, desk: false },
  { text: 'Proofread chapter 4', goal: 'thesis', minutes: 60, desk: true }
]

const LEISURE = ALL_ACTIVITIES.filter((activity) => activity.kind !== 'work')
const workFor = (task: string) => ALL_ACTIVITIES.filter((activity) => judgeActivity(activity, [task]).state === 'focused' && activity.kind === 'work')

interface SeedContext { userId: string; workId: string; distractionId: string; events: any[]; runs: any[] }

const eventFor = (context: SeedContext, activity: DemoActivity, timestamp: number, goal: string | null) => {
  const verdict = judgeActivity(activity, goal ? [goal] : [])
  const categoryId = verdict.state === 'focused' ? context.workId : verdict.state === 'distracted' ? context.distractionId : null
  return {
    userId: context.userId,
    ownerName: activity.app,
    title: activity.title,
    type: activity.app === 'Browser' ? 'browser' : 'window',
    browser: activity.app === 'Browser' ? 'chrome' : undefined,
    windowId: 1,
    contentSource: 'title',
    captureReason: 'app_switch',
    timestamp,
    categoryId,
    classificationStatus: verdict.state === 'uncertain' ? 'insufficient_context' : 'ollama',
    classificationBasis: verdict.basis,
    goalRelation: verdict.state === 'uncertain' ? 'insufficient' : verdict.state === 'distracted' ? 'none' : 'direct',
    activityLabel: verdict.state === 'distracted' ? `Distracted by ${activity.app}` : activity.title,
    activitySummary: verdict.state === 'distracted' && goal ? `Off task: ${goal}` : null,
    categoryReasoning:
      verdict.state === 'focused'
        ? 'Visible activity advances the active task.'
        : verdict.state === 'distracted'
          ? 'Visible activity concerns a different task.'
          : 'Needs more context to establish task relevance.'
  }
}

const systemEvent = (context: SeedContext, name: 'System Lock' | 'System Unlock', timestamp: number) => ({
  userId: context.userId,
  ownerName: name,
  title: name,
  type: 'system',
  timestamp,
  captureReason: name === 'System Lock' ? 'system_lock' : 'system_unlock',
  classificationStatus: 'insufficient_context',
  categoryId: null
})

/** Fills [start, end) with activity for one task and records it as a finished session. */
const addSession = (context: SeedContext, rng: () => number, task: { id: string; text: string; minutes: number }, dateKey: string, start: number, end: number) => {
  const work = workFor(task.text)
  let cursor = start
  let productiveMs = 0
  let distractedMs = 0
  let previous: DemoActivity | null = null
  while (cursor < end - MINUTE) {
    const detour = previous?.kind === 'work' && rng() < 0.38
    const pool = detour ? LEISURE : work.filter((activity) => activity !== previous)
    const activity = (pool.length ? pool : work)[Math.floor(rng() * (pool.length || work.length))]
    const length = Math.min(end - cursor, (detour ? 1.5 + rng() * 6.5 : 4 + rng() * 16) * MINUTE)
    context.events.push(eventFor(context, activity, Math.round(cursor), task.text))
    const verdict = judgeActivity(activity, [task.text]).state
    if (verdict === 'focused') productiveMs += length
    else if (verdict === 'distracted') distractedMs += length
    previous = activity
    cursor += length
  }
  const run = createCustomRun(task.text, task.minutes, start, { taskId: task.id, dateKey } as any, task.minutes) as any
  const phase = run.phases[0]
  Object.assign(phase, {
    state: 'completed',
    runningSinceMs: null,
    completedAtMs: end,
    activeElapsedMs: end - start,
    productiveMs: Math.round(productiveMs),
    distractedMs: Math.round(distractedMs)
  })
  Object.assign(run, { state: 'completed', completedAtMs: end })
  context.runs.push({ userId: context.userId, runId: run.id, run, endedAtMs: end, outcome: 'completed' })
}

/** A stretch outside any session: a little loose browsing, then away. */
const addLooseTime = (context: SeedContext, rng: () => number, start: number, end: number, goal: string | null) => {
  let cursor = start
  while (cursor < end - MINUTE) {
    const pool = rng() < 0.5 ? LEISURE : ALL_ACTIVITIES
    const activity = pool[Math.floor(rng() * pool.length)]
    const length = Math.min(end - cursor, (3 + rng() * 8) * MINUTE)
    context.events.push(eventFor(context, activity, Math.round(cursor), goal))
    cursor += length
  }
}

/** Lays sessions over a day from `start` until `end`, with breaks and lunch. */
const fillDay = (context: SeedContext, rng: () => number, dateKey: string, tasks: Array<{ id: string; text: string; minutes: number; desk: boolean }>, start: number, end: number) => {
  const deskTasks = tasks.filter((task) => task.desk)
  if (!deskTasks.length || end - start < 20 * MINUTE) return
  const midnight = new Date(start)
  midnight.setHours(0, 0, 0, 0)
  const lunchStart = midnight.getTime() + (12 * 60 + 25 + rng() * 20) * MINUTE
  let cursor = start
  let index = 0
  let hadLunch = false
  context.events.push(systemEvent(context, 'System Unlock', Math.round(cursor) - 1000))
  while (cursor < end - 15 * MINUTE) {
    if (!hadLunch && cursor > lunchStart) {
      context.events.push(systemEvent(context, 'System Lock', Math.round(cursor)))
      cursor += (40 + rng() * 25) * MINUTE
      context.events.push(systemEvent(context, 'System Unlock', Math.round(cursor)))
      hadLunch = true
      continue
    }
    const task = deskTasks[index % deskTasks.length]
    index += 1
    const length = Math.min(end - cursor, Math.max(25, task.minutes * (0.7 + rng() * 0.6)) * MINUTE)
    addSession(context, rng, task, dateKey, cursor, cursor + length)
    cursor += length
    if (cursor >= end - 10 * MINUTE) break
    if (rng() < 0.45) {
      const loose = (8 + rng() * 14) * MINUTE
      addLooseTime(context, rng, cursor, Math.min(end, cursor + loose), null)
      cursor += loose
    }
    context.events.push(systemEvent(context, 'System Lock', Math.round(cursor)))
    cursor += (8 + rng() * 22) * MINUTE
    context.events.push(systemEvent(context, 'System Unlock', Math.round(cursor)))
  }
  context.events.push(systemEvent(context, 'System Lock', Math.round(Math.min(cursor, end))))
}

const task = (seed: TaskSeed, goalIds: Record<string, string>, position: number, completedAtMs: number | null): GoalTask & { desk: boolean; minutes: number } => ({
  id: randomUUID(),
  text: seed.text,
  estimatedMinutes: seed.minutes,
  position,
  completedAtMs,
  goalId: goalIds[seed.goal],
  carriedFromDateKey: null,
  routineId: null,
  desk: seed.desk,
  minutes: seed.minutes
})

const savePlan = (userId: string, dateKey: string, tasks: Array<GoalTask & { desk?: boolean; minutes?: number }>) =>
  GoalPlanModel.create({
    userId,
    scope: 'daily',
    periodKey: dateKey,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    tasks: tasks.map(({ desk: _desk, minutes: _minutes, ...rest }) => rest)
  })

export async function seedDemo(): Promise<void> {
  const caller = appRouter.createCaller({})
  const login = await caller.auth.localLogin()
  const token = login.accessToken
  localStorage.setItem('accessToken', token)
  localStorage.setItem('refreshToken', login.refreshToken)
  const userId = login.user.id
  await caller.auth.markOnboardingComplete({ token })
  await caller.user.updateElectronAppSettings({ token, theme: 'system', lightStyle: 'sage-glass', darkStyle: 'sage-solid', playDistractionSound: false, showDistractionNotifications: false, pullBackAfterSeconds: 15 } as any)
  await caller.planner.setSource({ token, source: 'planner' })
  // Carry-over normally starts the day the planner is switched on; the sample history is older.
  await UserModel.updateOne({ _id: userId }, { $set: { 'electronAppSettings.plannerSinceDateKey': keyFromDate(dayStart(-HISTORY_DAYS)) } })
  forgetPlannerState(userId)
  forgetRollover(userId)

  const categories = await CategoryModel.find({ userId }).lean()
  const workId = String(categories.find((category: any) => category.isProductive)!._id)
  const distractionId = String(categories.find((category: any) => !category.isProductive)!._id)

  const goalIds: Record<string, string> = {}
  for (const [position, goal] of GOALS.entries()) {
    const id = randomUUID()
    goalIds[goal.key] = id
    await PlannerGoalModel.create({ userId, id, title: goal.title, notes: goal.notes, color: goal.color, icon: goal.icon, position, completedAtMs: null, weeklyTargetMinutes: goal.weeklyTargetMinutes, createdAt: dayStart(-30) })
  }

  const context: SeedContext = { userId, workId, distractionId, events: [], runs: [] }

  for (let offset = -HISTORY_DAYS; offset < 0; offset++) {
    const day = dayStart(offset)
    const dateKey = keyFromDate(day)
    const rng = random('tempo-demo-' + dateKey)
    const weekend = day.getDay() === 0 || day.getDay() === 6
    if (weekend && rng() < 0.5) continue
    const count = weekend ? 2 : 3 + Math.floor(rng() * 2)
    const picks: TaskSeed[] = []
    const pool = [...PAST_TASKS]
    while (picks.length < count && pool.length) picks.push(pool.splice(Math.floor(rng() * pool.length), 1)[0])
    const start = day.getTime() + (weekend ? 10 * 60 + rng() * 60 : 8 * 60 + 20 + rng() * 50) * MINUTE
    const end = day.getTime() + (weekend ? 13 * 60 + rng() * 60 : 16 * 60 + 30 + rng() * 120) * MINUTE
    const tasks = picks.map((seed, position) => task(seed, goalIds, position, end))
    fillDay(context, rng, dateKey, tasks, start, end)
    await savePlan(userId, dateKey, tasks)
  }

  // Today: a finished morning, then the rest of the queue.
  const now = Date.now()
  const today = dayStart(0)
  const todayKey = keyFromDate(today)
  const morningStart = today.getTime() + 8 * 60 * MINUTE + 40 * MINUTE
  const morningEnd = Math.min(now - 12 * MINUTE, today.getTime() + 18 * 60 * MINUTE)
  const todayTasks = TODAY_TASKS.map((seed, position) => task(seed, goalIds, position, null))
  if (morningEnd - morningStart > 25 * MINUTE) {
    const rng = random('tempo-demo-today-' + todayKey)
    // The finished task first, then whatever else fits before now.
    const order = [todayTasks[0], ...todayTasks.slice(1).filter((entry) => entry.desk)].slice(0, 3)
    fillDay(context, rng, todayKey, order, morningStart, morningEnd)
    todayTasks[0].completedAtMs = Math.min(morningEnd, morningStart + 50 * MINUTE)
  }
  const open = todayTasks.filter((entry) => entry.completedAtMs === null)
  const done = todayTasks.filter((entry) => entry.completedAtMs !== null)
  await savePlan(userId, todayKey, [...open, ...done].map((entry, position) => ({ ...entry, position })))

  // The rest of this week (Monday to Sunday).
  const weekday = (today.getDay() + 6) % 7
  for (let offset = 1; offset <= 6 - weekday; offset++) {
    const dateKey = keyFromDate(dayStart(offset))
    const seeds = [UPCOMING_TASKS[(offset - 1) % UPCOMING_TASKS.length], UPCOMING_TASKS[(offset + 1) % UPCOMING_TASKS.length]]
    await savePlan(userId, dateKey, seeds.map((seed, position) => task(seed, goalIds, position, null)))
  }

  await ActiveWindowEventModel.insertMany(context.events.sort((a, b) => a.timestamp - b.timestamp))
  await FocusRunHistoryModel.insertMany(context.runs)
  invalidateAnalyticsInputs(userId)

  // The visitor arrives in the middle of a working day: a session is already running.
  const current = open.find((entry) => entry.text === 'Write results section 4.2')!
  await caller.focusRuntime.startCustom({ token, goalSource: { kind: 'today_plan_task', taskId: current.id }, durationMinutes: 60 } as any)
}

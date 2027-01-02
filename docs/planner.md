# Tempo's built-in planner

An alternative to Apple Reminders as the source of Today's tasks. Choose it under **Settings → Planning → Tasks come from**. Reminders stays connected while the planner is on, and switching back restores it unchanged.

With the planner on, a **Plan** page appears in the sidebar (⌘4) with three views.

## Goals

Long-term goals with a colour, an optional symbol and a note on why they matter. A goal can be marked as achieved and reopened. Deleting a goal keeps its tasks and only clears their link.

## Week

Seven day columns, Monday to Sunday. A task belongs to a day, not to a time of day. Drag a task within a column to set its place in that day's queue, or to another column to plan it for another day. Each task can link to one goal and carry a time estimate.

Quick entry understands a goal tag and a duration: `Draft chapter 3 #thesis 45m`. A tag links a goal only when it matches exactly one unfinished goal.

Finished tasks stay on the day they were done. Unfinished ones go back to the backlog the next day.

## Backlog

Tasks without a day, beside both the week and the queue. Drag one onto a day or into the queue to plan it, and drop a planned task on the backlog to take it off its day. Drag the line beside it to change its width, or double-click the line to reset it. **Hide Backlog** makes room; the button then still says how many tasks have waited too long.

When a day ends, its unfinished tasks return here under **Left Over**, where **Add All to Today** plans them again. Two kinds stay in today's queue instead: the task of a session still running past midnight, and a repeating task that is due again. Only days since the planner was switched on count.

Each task keeps track of how long it has been waiting and on how many days it was planned but not done. Moving it does not reset either. A task planned ahead starts waiting on its day.

| Marked | When |
| --- | --- |
| Amber | 7 days, or put off twice |
| Red, and first in the backlog | 14 days, or put off three times |

**Smaller First Step** in a task's menu asks for something that takes about 15 minutes, puts it first in today's queue and keeps the task itself in the backlog.

## Queue

Today's tasks in working order. **Start Working** (⌘↵) begins an ordinary Tempo focus session on the first task, so the timer, the notch, distraction alerts and the day timeline behave as for any other session. While working, the page shows that one task only.

- **Done** (⌘↵) completes the task and, unless switched off, starts the next one at once.
- **Later** sends the task to the back of the queue and continues with the next.
- **Stop** ends the session and keeps the task in the queue.

**Timer** next to Start Working chooses how a task session is timed:

- **Estimate** counts down the task's estimate, then asks whether to finish or add time. Tasks without an estimate use the session length chosen next to it.
- **Count Up** has no planned length. The clock counts up until you mark the task done (capped at 12 hours).
- **Pomodoro** works in 30-minute blocks with 5-minute breaks until you mark the task done. No estimate is needed.

The choice applies to every task in the queue, including the next one started automatically.

## Today timeline

A task you work on from the queue is an ordinary focus session, so its blocks appear in the Today timeline under the task's name, marked **Task**. Above the blocks, **Tasks** lists each task worked on that day with its goal, when it ran, the tracked time against its estimate, and how that time split into focused and distracted. Tasks ticked off without a session are listed as done without a time.

## Keyboard

| Key | Action |
| --- | --- |
| ⌘↵ | Start working, or complete the task in focus |
| N | New task for today |
| B | New task in the backlog |
| G | New goal |
| T, [ and ] | This week, previous week, next week |
| Space | Mark the focused task done or not done |
| ↵ | Rename the focused task |
| ⌥↑ ⌥↓ | Move the focused task within its day |
| ⌥← ⌥→ | Move the focused task to the previous or next day, or from the backlog to today |
| ⌫ | Delete the focused task |
| ⌘Z | Undo the last plan change |

Every task and goal also has a context menu with the same actions.

## Data

Planner tasks live in the existing daily `GoalPlan` records (one per local day), with an optional `goalId` per task. The backlog is one more such record (`scope: 'backlog'`). `waitingSinceDateKey` and `missedDays` hold a task's waiting history; tasks from older versions derive it from `carriedFromDateKey`. Goals are `PlannerGoal` records. The choice of source is `electronAppSettings.planningSource`. Analysis shows the time each goal got against its optional weekly target. Time per task is derived from focus run history (`todayPlanTask.taskId` on each work phase) and the day's activity; nothing extra is stored.

## Development verification

- Backend: `cd server && bun test src/services/plannerTasks.test.ts src/services/plannerState.test.ts`.
- Renderer model: `cd electron-app && bun test src/renderer/src/lib/plannerModel.test.ts`.

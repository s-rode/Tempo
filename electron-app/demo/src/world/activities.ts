/**
 * The made-up apps and pages of the demo desktop, and how each relates to the
 * planner tasks. The demo replaces Tempo's local language model with these
 * rules: an activity counts as work when the active task mentions one of its
 * topics, so the same page can be work for one task and a detour for another.
 */
export type ActivityKind = 'work' | 'leisure' | 'ambiguous'

export interface DemoActivity {
  id: string
  app: DemoAppName
  title: string
  url?: string
  kind: ActivityKind
  /** Words in a task that make this activity part of it. */
  topics: string[]
}

export type DemoAppName = 'Browser' | 'Writer' | 'Code' | 'Chat'

export const BROWSER_TABS: DemoActivity[] = [
  { id: 'paper', app: 'Browser', title: 'attention-residue-2024.pdf', url: 'papers.example.org/attention-residue-2024.pdf', kind: 'work', topics: ['thesis', 'paper', 'papers', 'attention', 'results', 'read', 'chapter', 'literature'] },
  { id: 'plots', app: 'Browser', title: 'Bar charts with error bars – Plotting guide', url: 'plotting.example.org/guide/bar-charts', kind: 'work', topics: ['figure', 'plot', 'chart', 'labels', 'results', 'analysis'] },
  { id: 'french', app: 'Browser', title: 'Unité 14 : Au marché – Listening', url: 'french.example.com/units/14', kind: 'work', topics: ['french', 'listening', 'unit', 'vocabulary'] },
  { id: 'video', app: 'Browser', title: 'Top 10 overtakes of the season – Video', url: 'video.example.com/watch?v=overtakes', kind: 'leisure', topics: [] },
  { id: 'forum', app: 'Browser', title: 'What film can you watch again and again? – Forum', url: 'forum.example.com/r/movies', kind: 'leisure', topics: [] }
]

export const APP_ACTIVITIES: Record<Exclude<DemoAppName, 'Browser'>, DemoActivity> = {
  Writer: { id: 'writer', app: 'Writer', title: 'Thesis – Chapter 4 Results.docx', kind: 'work', topics: ['thesis', 'results', 'chapter', 'write', 'section', 'draft', 'figure', 'labels'] },
  Code: { id: 'code', app: 'Code', title: 'results_4_2.py – analysis', kind: 'work', topics: ['results', 'analysis', 'figure', 'plot', 'labels', 'thesis', 'section'] },
  Chat: { id: 'chat', app: 'Chat', title: 'Weekend group', kind: 'ambiguous', topics: [] }
}

export const ALL_ACTIVITIES: DemoActivity[] = [...BROWSER_TABS, ...Object.values(APP_ACTIVITIES)]

export const activityFor = (ownerName: string, title: string): DemoActivity | null =>
  ALL_ACTIVITIES.find((activity) => activity.app === ownerName && activity.title === title) || null

export type DemoVerdict = 'focused' | 'distracted' | 'uncertain'

/** The demo's stand-in for the classifier: compare the activity with the active task. */
export const judgeActivity = (
  activity: DemoActivity | null,
  goalTexts: string[]
): { state: DemoVerdict; basis: 'visible_relevance' | 'visible_conflict' | 'insufficient_evidence' } => {
  if (!activity || activity.kind === 'ambiguous') return { state: 'uncertain', basis: 'insufficient_evidence' }
  if (activity.kind === 'leisure') return { state: 'distracted', basis: 'visible_conflict' }
  const text = goalTexts.join(' ').toLowerCase()
  if (!text.trim()) return { state: 'focused', basis: 'visible_relevance' }
  return activity.topics.some((topic) => text.includes(topic))
    ? { state: 'focused', basis: 'visible_relevance' }
    : { state: 'distracted', basis: 'visible_conflict' }
}

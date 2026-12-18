/**
 * Replaces services/categorization/personalizedClassification.ts in the demo.
 * Everything before this step still runs the real server code (app rules,
 * remembered corrections); only the local-model decision becomes a rule.
 */
export { NavigationEpisodeModel } from '../../../../server/src/models/classificationEpisode'
import { snapshotGoalContext, type EffectiveGoalContext } from '../../../../server/src/services/goalPlans'
import type { CategorizationResult } from '../../../../server/src/services/categorization/categorizationService'
import type { Category, ClassifierStrictness } from '../../../../shared/types'
import { activityFor, judgeActivity } from '../world/activities'

const REASONS = {
  visible_relevance: 'Visible activity advances the active task.',
  visible_conflict: 'Visible activity concerns a different task.',
  insufficient_evidence: 'Needs more context to establish task relevance.'
} as const

export async function classifyPersonalized(input: {
  userId: string
  activity: { ownerName: string; title: string }
  goals: EffectiveGoalContext
  strictness: ClassifierStrictness
  categories: Category[]
  activityKey: string
  pageCorrectionKey: string | null
  goalFingerprint: string
  classificationFingerprint: string
  tool: { key: string; kind: 'app' | 'site'; label: string } | null
  startedAt: number
}): Promise<CategorizationResult> {
  const { activity, goals } = input
  const goalTexts = goals.primaryGoal ? [goals.primaryGoal] : goals.dailyTasks.slice(0, 1)
  const verdict = judgeActivity(activityFor(activity.ownerName, activity.title), goalTexts)
  const category =
    verdict.state === 'uncertain'
      ? null
      : input.categories.find((c) => c.name.toLowerCase() === (verdict.state === 'focused' ? 'work' : 'distraction')) ||
        input.categories.find((c) => c.isProductive === (verdict.state === 'focused')) ||
        null
  return {
    goalSnapshot: snapshotGoalContext(goals),
    classificationBasis: verdict.basis,
    categoryId: category?._id || null,
    categoryReasoning: REASONS[verdict.basis],
    classificationStatus: verdict.state === 'uncertain' ? 'insufficient_context' : 'ollama',
    activityKey: input.activityKey,
    pageCorrectionKey: input.pageCorrectionKey,
    activityLabel: verdict.state === 'distracted' ? `Distracted by ${activity.ownerName}` : activity.title || activity.ownerName,
    activitySummary:
      verdict.state === 'distracted'
        ? `Off task: ${(goals.primaryGoal || goalTexts[0] || 'current task').slice(0, 90)}`
        : verdict.state === 'uncertain'
          ? REASONS[verdict.basis]
          : null,
    nudgeTitle: null,
    nudgeBody: null,
    goalContextFingerprint: input.goalFingerprint,
    classificationContextFingerprint: input.classificationFingerprint,
    goalRelation: verdict.state === 'uncertain' ? 'insufficient' : verdict.state === 'distracted' ? 'none' : 'direct',
    supportingMode: null,
    classificationFailureCode: null,
    classificationAttemptCount: 1,
    classifierStrictness: input.strictness,
    classificationLatencyMs: Math.round(performance.now() - input.startedAt),
    learningToolKey: input.tool?.key || null,
    learningToolKind: input.tool?.kind || null,
    learningToolLabel: input.tool?.label || null
  } as CategorizationResult
}

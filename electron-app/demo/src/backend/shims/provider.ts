/**
 * The demo has no local language model. Every provider call reports that the
 * model is unavailable, so the server's own fallbacks run; classification is
 * done by the demo's rules in demoClassifier.ts instead.
 */
const unavailable = { failureCode: 'ollama_http_error', attemptCount: 0 } as const

export const localClassificationProvider = {
  classify: async () => ({ choice: null, ...unavailable }),
  describePage: async () => ({ descriptor: null, failureCode: 'ollama_http_error' }),
  decideRelation: async () => ({ decision: null, ...unavailable }),
  decideActivity: async () => ({ decision: null, ...unavailable }),
  distractionNudge: async () => null,
  enrich: async () => null,
  profileGoal: async () => null,
  profileGoalSupport: async () => null,
  profileTool: async () => null
} as any

export class OllamaClassificationProvider {}
export async function warmLocalClassificationModel(): Promise<void> {}
export function clearClassificationDecisionCaches(): void {}

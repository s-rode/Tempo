/**
 * Tempo's real tRPC routers, running in the page. Mongoose, Node's crypto and
 * the local language model are replaced through Vite aliases (see
 * vite.config.ts); everything else is the server code from server/src.
 */
import { fetchRequestHandler } from '@trpc/server/adapters/fetch'
import { router } from './shims/trpc'
import { activeWindowEventsRouter } from '../../../../server/src/routers/activeWindowEvents'
import { authRouter } from '../../../../server/src/routers/auth'
import { categoryRouter } from '../../../../server/src/routers/categoryRouter'
import { userRouter } from '../../../../server/src/routers/user'
import { focusRuntimeRouter } from '../../../../server/src/routers/focusRuntime'
import { analyticsRouter } from '../../../../server/src/routers/analytics'
import { goalsRouter } from '../../../../server/src/routers/goals'
import { remindersRouter } from '../../../../server/src/routers/reminders'
import { plannerRouter } from '../../../../server/src/routers/planner'
import { timeEntriesRouter } from '../../../../server/src/routers/timeEntries'

export const appRouter = router({
  auth: authRouter,
  activeWindowEvents: activeWindowEventsRouter,
  user: userRouter,
  focusRuntime: focusRuntimeRouter,
  category: categoryRouter,
  analytics: analyticsRouter,
  goals: goalsRouter,
  reminders: remindersRouter,
  planner: plannerRouter,
  timeEntries: timeEntriesRouter
})

export const SERVER_ORIGIN = 'http://127.0.0.1:3001'

/** Answers the renderer's HTTP requests to its local server. */
export const handleServerRequest = async (request: Request): Promise<Response> => {
  const url = new URL(request.url)
  if (url.pathname === '/health') return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } })
  if (!url.pathname.startsWith('/trpc')) return new Response('Not found', { status: 404 })
  return fetchRequestHandler({ endpoint: '/trpc', req: request, router: appRouter, createContext: () => ({}), onError: ({ path, error }) => console.error('[demo server]', path, error.message) })
}

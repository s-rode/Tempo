// server/src/trpc.ts, allowed to run in a browser page.
import { initTRPC } from '@trpc/server'

const t = initTRPC.create({ isServer: true, allowOutsideOfServer: true })
export const router = t.router
export const publicProcedure = t.procedure

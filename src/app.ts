import { Elysia, t } from 'elysia'
import { openapi } from '@elysiajs/openapi'
import { cors } from '@elysiajs/cors'
import { authRoutes } from './routes/auth'
import { cards } from './routes/cards'
import { search } from './routes/search'
import { graph } from './routes/graph'
import { weave } from './routes/weave'

// The Elysia app — the pure type contract, with NO runtime bootstrap. Eden
// clients import `App` from here (via ./client), so they never drag the server's
// `.listen()` or Bun-only globals (`import.meta.main`) into their type graph.
// The runtime entry (./index) imports `app` from here and starts it.

// Browser shells (Next/Nuxt/Redwood) call cross-origin and need CORS; native
// phone clients (Swift) do not. Allowlist the shells' origins via CORS_ORIGINS
// (comma-separated) rather than wildcard-opening an authenticated API. Empty →
// no cross-origin browser access; bearer clients are unaffected either way.
const corsOrigins = (process.env.CORS_ORIGINS ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)

export const app = new Elysia()
  .use(cors({
    origin: corsOrigins.length > 0 ? corsOrigins : false,
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization'],
  }))
  .use(openapi({
    documentation: {
      info: { title: 'mymind-api', version: '0.1.0', description: 'Shared data spine for the mymind constellation.' }
    }
  }))
  .get('/health', () => ({ status: 'ok' }), {
    response: t.Object({ status: t.String() })
  })
  .group('/v1', (a) => a.use(authRoutes).use(cards).use(search).use(graph).use(weave))

// Eden consumers import this type; it never ships JS, only the inferred contract.
export type App = typeof app

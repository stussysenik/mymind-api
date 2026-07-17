import { Elysia, t } from 'elysia'
import { openapi } from '@elysiajs/openapi'
import { cors } from '@elysiajs/cors'
import { authRoutes } from './routes/auth'
import { cards } from './routes/cards'
import { search } from './routes/search'
import { graph } from './routes/graph'
import { weave } from './routes/weave'
import { publicRoutes } from './routes/public'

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

// `@elysiajs/openapi` (1.4.15) emits two things a compliant OpenAPI parser cannot
// consume. Both are fixed here, on the way out, so the served document is valid for
// every generated client (Swift, PHP) without changing a single route.
//
//  1. A model referenced INSIDE an object or array gets a bare `{ $ref: 'Card' }`
//     instead of a JSON pointer; only a top-level reference is emitted correctly.
//     A bare ref is unresolvable and the document is rejected outright.
//
//  2. A nullable field is emitted as BOTH the 3.0 `nullable: true` keyword and a
//     3.1 `anyOf: [{type: 'x'}, {type: 'null'}]` union. No version accepts that
//     pair. swift-openapi-generator resolves it by skipping the property entirely —
//     so `title`, `content`, `url`, `image_url`, `deleted_at` and `archived_at`
//     silently vanished from the generated `Card`. Collapse the union into 3.1's
//     type-array form (`type: ['string', 'null']`), which generators render as a
//     plain optional.
const isNullBranch = (b: unknown): boolean =>
  typeof b === 'object' && b !== null && (b as { type?: unknown }).type === 'null'

const toCompliantSchema = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(toCompliantSchema)
  if (node === null || typeof node !== 'object') return node

  const out = Object.fromEntries(
    Object.entries(node as Record<string, unknown>).map(([k, v]) => [
      k,
      k === '$ref' && typeof v === 'string' && !v.startsWith('#')
        ? `#/components/schemas/${v}`
        : toCompliantSchema(v),
    ])
  ) as Record<string, unknown>

  // `nullable` is a 3.0 keyword with no meaning in 3.1; nullability rides on `type`.
  delete out.nullable

  const branches = out.anyOf
  if (Array.isArray(branches) && branches.some(isNullBranch)) {
    const real = branches.filter((b) => !isNullBranch(b))
    const only = real[0] as Record<string, unknown> | undefined

    if (real.length === 1 && only && typeof only.type === 'string') {
      const { anyOf: _discarded, ...siblings } = out
      return { ...only, ...siblings, type: [only.type, 'null'] }
    }
  }

  return out
}

export const app = new Elysia()
  .use(cors({
    origin: corsOrigins.length > 0 ? corsOrigins : false,
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization'],
  }))
  .onAfterHandle({ as: 'global' }, async ({ path, response }) => {
    if (path !== '/openapi/json') return
    return toCompliantSchema(response instanceof Response ? await response.json() : response)
  })
  .use(openapi({
    documentation: {
      // 3.1.0, not 3.0.x: Elysia expresses nullable fields as `{ type: 'null' }`
      // inside `anyOf`, which is only legal from 3.1. Declaring 3.0.3 made the
      // document fail to parse in every compliant generator.
      openapi: '3.1.0',
      info: { title: 'mymind-api', version: '0.1.0', description: 'Shared data spine for the mymind constellation.' }
    }
  }))
  .get('/health', () => ({ status: 'ok' }), {
    response: t.Object({ status: t.String() })
  })
  .group('/v1', (a) => a.use(authRoutes).use(cards).use(search).use(graph).use(weave).use(publicRoutes))

// Eden consumers import this type; it never ships JS, only the inferred contract.
export type App = typeof app

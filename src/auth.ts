import { Elysia } from 'elysia'
import { dbForToken } from './surreal'

// Native SurrealDB auth. The `Authorization: Bearer <jwt>` is a token minted by
// Surreal's DEFINE ACCESS signup/signin — there is no separate auth provider
// (Supabase is fully retired). We open a per-request connection authenticated
// as that user and expose it as `db`; downstream handlers never see a token,
// only an already-scoped database handle. The connection is closed after the
// response so connections never leak.

export class Unauthorized extends Error {
  constructor() { super('unauthorized') }
}

export const auth = new Elysia({ name: 'auth' })
  .error({ UNAUTHORIZED: Unauthorized })
  // `as: 'scoped'` so the mapping propagates to the route groups that `.use(auth)`
  // — otherwise an Unauthorized thrown in the scoped derive surfaces as a 500.
  .onError({ as: 'scoped' }, ({ code, status }) => {
    if (code === 'UNAUTHORIZED') return status(401, { error: 'unauthorized' })
  })
  .derive({ as: 'scoped' }, async ({ headers }) => {
    const header = headers.authorization
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined
    if (!token) throw new Unauthorized()
    try {
      return { db: await dbForToken(token) }
    } catch {
      throw new Unauthorized()
    }
  })
  .onAfterResponse({ as: 'scoped' }, async ({ db }) => {
    await db?.close().catch(() => {})
  })

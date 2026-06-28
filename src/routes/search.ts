import { Elysia, t } from 'elysia'
import { auth } from '../auth'
import { CardSchema, type Card } from '../types'

// Search. SurrealDB is multi-paradigm, so this one endpoint can grow from the
// substring scan below to native full-text (DEFINE ANALYZER) and vector/HNSW
// similarity (`<|k|>` on the `embedding` field) without a second datastore.

export const search = new Elysia({ prefix: '/search', tags: ['search'] })
  .use(auth)
  .get('/', async ({ db, query }) => {
    const res = await db.query<[Card[]]>(
      `SELECT * FROM card
       WHERE deleted_at IS NONE AND (
         string::lowercase(title ?? '') CONTAINS string::lowercase($q)
         OR string::lowercase(content ?? '') CONTAINS string::lowercase($q)
         OR $q IN tags
       )
       ORDER BY created_at DESC LIMIT 30`,
      { q: query.q }
    )
    return { cards: res[0] ?? [] }
  }, {
    query: t.Object({ q: t.String({ minLength: 1 }) }),
    response: t.Object({ cards: t.Array(CardSchema) })
  })

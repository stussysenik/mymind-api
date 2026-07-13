import { Elysia, t } from 'elysia'
import { auth } from '../auth'
import { type Card } from '../types'
import { models } from '../models'
import { toCard } from '../serialize'
import { embedOne } from '../embed'
import { knn, pickCanonical, hydrate } from '../semantic'

// Search (design D3): exact substring matches pinned on top, then vector KNN by
// meaning, both folded to canonicals, merged and capped. Ranked retrieval on a
// ~3k corpus — no offset paging; "more" means refine the query.

const EXACT_LIMIT = 20
const SEMANTIC_LIMIT = 40
const CAP = 60

export const search = new Elysia({ prefix: '/search', tags: ['search'] })
  .use(auth)
  .use(models)
  .get('/', async ({ db, query }) => {
    const q = query.q

    // 1. Exact substring matches — active canonicals, newest first, pinned.
    const exactRes = await db.query<[Card[]]>(
      `SELECT * FROM card
       WHERE deleted_at IS NONE AND archived_at IS NONE AND duplicate_of IS NONE AND (
         string::lowercase(title ?? '') CONTAINS string::lowercase($q)
         OR string::lowercase(content ?? '') CONTAINS string::lowercase($q)
         OR string::lowercase(url ?? '') CONTAINS string::lowercase($q)
         OR $q IN tags
       )
       ORDER BY created_at DESC LIMIT ${EXACT_LIMIT}`,
      { q }
    )
    const exact = (exactRes[0] ?? []).map((r) => toCard(r as Record<string, unknown>))
    const exactIds = new Set(exact.map((c) => c.id))

    // 2. Semantic KNN — one local embedding of the query, padded k, folded.
    const vec = await embedOne(q)
    const hits = pickCanonical(await knn(db, vec, SEMANTIC_LIMIT * 3), {}, SEMANTIC_LIMIT)
    const semantic = (await hydrate(db, hits)).filter((c) => !exactIds.has(c.id))

    // Exact pinned above semantic; deduped; capped.
    return { cards: [...exact, ...semantic].slice(0, CAP), exact_ids: [...exactIds] }
  }, {
    query: t.Object({ q: t.String({ minLength: 1 }) }),
    response: t.Object({ cards: t.Array(t.Ref('Card')), exact_ids: t.Array(t.String()) })
  })

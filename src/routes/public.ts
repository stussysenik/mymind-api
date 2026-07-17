import { Elysia, t } from 'elysia'
import { RecordId, type Surreal } from 'surrealdb'
import { dbSystem, withQueryTimeout } from '../surreal'
import { models } from '../models'
import { toCard } from '../serialize'
import { embedOne } from '../embed'
import { knn, pickCanonical, hydrate } from '../semantic'
import { fixedWindow } from '../ratelimit'
import type { Card } from '../types'

// Public read surface — the guest door (open-guest-door change). Unauthenticated,
// read-only, serving ONE curated corpus so a fresh install can browse before signup.
//
// This is the single place the project's scoping convention is deliberately
// suspended. Every other /v1 route authenticates AS the caller and lets SurrealDB
// record permissions filter rows; here there is no caller, so we use the SYSTEM
// connection — which BYPASSES record permissions. Root sees every user's cards, so
// EVERY query in this file hand-writes `user_id = $owner`. A missing guard leaks the
// whole database; the "no cross-user leak" test exists to pin exactly that (design D1).

// The one corpus the door serves, resolved per request from SHOWCASE_USER_ID
// ("user:xxxx"). Absent ⇒ the whole group 404s: no showcase configured means no
// public surface (design; enforce-content-fidelity). Read at use, not module load,
// so config (and tests) can set it after import.
function owner(): RecordId | null {
  const s = process.env.SHOWCASE_USER_ID?.trim()
  if (!s) return null
  const i = s.indexOf(':')
  return new RecordId('user', i >= 0 ? s.slice(i + 1) : s)
}

// 120 req/min per client IP (override PUBLIC_RATE_LIMIT). Public is the only
// unauthenticated data surface; the deploy is single-instance, so an in-memory
// counter is correct (design D3). Limit read per request.
const limiter = fixedWindow(() => Number(process.env.PUBLIC_RATE_LIMIT ?? 120), 60_000)

// Search shape mirrors the authed /v1/search (D3): exact substring pinned, then
// vector KNN, folded and capped. Same constants.
const EXACT_LIMIT = 20
const SEMANTIC_LIMIT = 40
const CAP = 60

// One reused read-only system handle, opened lazily, every query raced against a
// client-side timeout so a dropped socket becomes a recoverable error (next call
// reconnects) rather than a permanent hang. Mirrors the enrichment queue's handle
// (src/enrich/queue.ts) — kept separate so a read surface never shares the writer's.
let sys: Surreal | null = null
async function system(): Promise<Surreal> {
  if (!sys) {
    const db = await dbSystem()
    const raw = db.query.bind(db)
    db.query = ((sql: string, vars?: Record<string, unknown>) =>
      withQueryTimeout(raw(sql, vars)).catch((err) => {
        if (sys === db) sys = null
        throw err
      })) as typeof db.query
    sys = db
  }
  return sys
}

// Public payloads never carry the 384-float embedding — dead weight and not the
// guest's business. Feed/detail also `OMIT embedding` in SQL so it never crosses the
// DB wire; this strip is the uniform guarantee that covers the search hydrate path too.
function stripEmbedding(c: Card): Card {
  if ('embedding' in c) { const { embedding: _e, ...rest } = c as Record<string, unknown>; return rest as Card }
  return c
}
const publicCard = (row: Record<string, unknown>): Card => stripEmbedding(toCard(row))

const ErrorResponse = t.Object({ error: t.String() })
const CardList = t.Object({ cards: t.Array(t.Ref('Card')), total: t.Number() })
const SearchResult = t.Object({ cards: t.Array(t.Ref('Card')), exact_ids: t.Array(t.String()) })

export const publicRoutes = new Elysia({ prefix: '/public', tags: ['public'] })
  .use(models)
  // Gate the whole group: unconfigured ⇒ 404 (no showcase), else per-IP rate limit.
  .onBeforeHandle(({ request, server, status }) => {
    if (!owner()) return status(404, { error: 'not found' })
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      || (server?.requestIP(request)?.address ?? 'anon')
    if (!limiter.allow(ip)) return status(429, { error: 'rate limit exceeded' })
  })

  .get('/feed', async ({ query, status }) => {
    const o = owner()
    if (!o) return status(404, { error: 'not found' })
    const db = await system()
    const { limit = 50, offset = 0 } = query
    const active = 'user_id = $owner AND deleted_at IS NONE AND archived_at IS NONE AND duplicate_of IS NONE'
    const res = await db.query<[Card[], Array<{ count: number }>]>(
      `SELECT * OMIT embedding FROM card WHERE ${active} ORDER BY created_at DESC, id DESC LIMIT $limit START $offset;
       SELECT count() FROM card WHERE ${active} GROUP ALL;`,
      { owner: o, limit, offset }
    )
    return { cards: (res[0] ?? []).map((r) => publicCard(r as Record<string, unknown>)), total: res[1]?.[0]?.count ?? 0 }
  }, {
    query: t.Object({
      limit: t.Optional(t.Numeric({ default: 50, minimum: 1, maximum: 100 })),
      offset: t.Optional(t.Numeric({ default: 0, minimum: 0 })),
    }),
    response: { 200: CardList, 404: ErrorResponse, 429: ErrorResponse },
  })

  .get('/cards/:id', async ({ params, status }) => {
    const o = owner()
    if (!o) return status(404, { error: 'not found' })
    const db = await system()
    // FROM the specific record AND re-assert owner: an id alone must never surface
    // another user's card. A foreign or inactive card yields empty → 404.
    const res = await db.query<[Card[]]>(
      `SELECT * OMIT embedding FROM type::record(string::concat("card:", $id))
       WHERE user_id = $owner AND deleted_at IS NONE AND archived_at IS NONE`,
      { id: params.id, owner: o }
    )
    const row = res[0]?.[0]
    return row ? publicCard(row as Record<string, unknown>) : status(404, { error: 'not found' })
  }, {
    params: t.Object({ id: t.String() }),
    response: { 200: t.Ref('Card'), 404: ErrorResponse, 429: ErrorResponse },
  })

  .get('/search', async ({ query, status }) => {
    const o = owner()
    if (!o) return status(404, { error: 'not found' })
    const db = await system()
    const q = query.q
    // 1. Exact substring — active owner canonicals, newest first, pinned.
    const exactRes = await db.query<[Card[]]>(
      `SELECT * OMIT embedding FROM card
       WHERE user_id = $owner AND deleted_at IS NONE AND archived_at IS NONE AND duplicate_of IS NONE AND (
         string::lowercase(title ?? '') CONTAINS string::lowercase($q)
         OR string::lowercase(content ?? '') CONTAINS string::lowercase($q)
         OR string::lowercase(url ?? '') CONTAINS string::lowercase($q)
         OR $q IN tags
       )
       ORDER BY created_at DESC LIMIT ${EXACT_LIMIT}`,
      { q, owner: o }
    )
    const exact = (exactRes[0] ?? []).map((r) => publicCard(r as Record<string, unknown>))
    const exactIds = new Set(exact.map((c) => c.id))

    // 2. Semantic KNN — owner-scoped on the system connection, folded, embedding stripped.
    const vec = await embedOne(q)
    const hits = pickCanonical(await knn(db, vec, SEMANTIC_LIMIT * 3, { ownerId: o }), {}, SEMANTIC_LIMIT)
    const semantic = (await hydrate(db, hits)).map(stripEmbedding).filter((c) => !exactIds.has(c.id))

    return { cards: [...exact, ...semantic].slice(0, CAP), exact_ids: [...exactIds] }
  }, {
    query: t.Object({ q: t.String({ minLength: 1 }) }),
    response: { 200: SearchResult, 404: ErrorResponse, 429: ErrorResponse },
  })

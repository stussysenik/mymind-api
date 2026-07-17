import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import type { Surreal } from 'surrealdb'
import { newSession, seedCard } from './test/harness'
import { fakeVec } from './test/fakevec'
import { foldGroup } from './dedupe'
import { bareId } from './serialize'
import * as realEmbed from './embed'

// Mock ONLY the two functions that would load the real ONNX model (which corrupts
// bun test's exit code) — keep every pure export (cosine, embeddingText, …) real
// by spreading the module, so this mock never leaks a wrong impl into other files.
// Importing embed.ts is safe: onnx loads on the first embed() call, never made here.
// Everything else (KNN over the real HNSW index, folding, hydration) runs for real.
mock.module('./embed', () => ({
  ...realEmbed,
  embed: async (texts: string[]) => texts.map(fakeVec),
  embedOne: async (text: string) => fakeVec(text),
}))
mock.module('./enrich/llm', () => ({
  enrichCard: async () => ({ title: 'enriched', tags: [], summary: '' }),
  heuristicEnrich: () => ({ title: 'h', tags: [], summary: '' }),
  weaveCards: async (_sources: unknown[], intent?: string) => {
    if (intent === '__fail__') throw new Error('all providers failed')
    return { title: 'Woven Note', content: 'A synthesis across the sources.', tags: ['synthesis'] }
  },
}))

const { app } = await import('./app')

async function call(method: string, path: string, token?: string, body?: unknown): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await app.handle(new Request(`http://localhost${path}`, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
  }))
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}

// ── 2.1 GET /v1/cards folding ────────────────────────────────────────────────
describe('GET /cards fold', () => {
  let db: Surreal, token: string
  beforeAll(async () => { ({ db, token } = await newSession()) })
  afterAll(async () => { await db.close() })

  test('active view folds duplicates; fold=0 shows raw', async () => {
    const key = 'url:fold.test/a'
    for (let i = 0; i < 3; i++) await seedCard(db, { type: 'article', url: 'https://fold.test/a', dupe_key: key })
    await foldGroup(db, key)

    const folded = await call('GET', '/v1/cards?view=active', token)
    expect(folded.status).toBe(200)
    expect(folded.body.total).toBe(1)
    expect(folded.body.cards).toHaveLength(1)
    expect(folded.body.cards[0].dupe_count).toBe(3)

    const raw = await call('GET', '/v1/cards?view=active&fold=0', token)
    expect(raw.body.cards).toHaveLength(3)
  })
})

// ── 2.2 GET /v1/search ───────────────────────────────────────────────────────
describe('GET /search', () => {
  let db: Surreal, token: string
  beforeAll(async () => {
    ({ db, token } = await newSession())
    // Semantic-only match: content shares NO substring with the query, but its
    // vector does. Exact match: a distinctive title substring.
    await seedCard(db, { type: 'note', content: 'gamma delta epsilon', embedding: fakeVec('alpha beta') })
    await seedCard(db, { type: 'note', title: 'zzexactmarker headline', content: 'x', embedding: fakeVec('unrelated words') })
  })
  afterAll(async () => { await db.close() })

  test('semantic match without shared substring, carries a score', async () => {
    const r = await call('GET', '/v1/search?q=' + encodeURIComponent('alpha beta'), token)
    expect(r.status).toBe(200)
    const hit = r.body.cards.find((c: any) => c.content === 'gamma delta epsilon')
    expect(hit).toBeTruthy()
    expect(typeof hit.score).toBe('number')
  })

  test('exact substring pins to the top via exact_ids', async () => {
    const r = await call('GET', '/v1/search?q=zzexactmarker', token)
    expect(r.body.exact_ids.length).toBeGreaterThanOrEqual(1)
    expect(r.body.cards[0].id).toBe(r.body.exact_ids[0])
  })
})

// ── 2.3 similar + group ──────────────────────────────────────────────────────
describe('similar & group', () => {
  let db: Surreal, token: string
  beforeAll(async () => { ({ db, token } = await newSession()) })
  afterAll(async () => { await db.close() })

  test('similar ranks nearer cards first and excludes self + its group', async () => {
    const key = 'note:selfgroup'
    const a = await seedCard(db, { type: 'note', content: 'topic one', dupe_key: key, embedding: fakeVec('topic one') })
    await seedCard(db, { type: 'note', content: 'topic one copy', dupe_key: key, embedding: fakeVec('topic one') }) // a's dupe
    const near = await seedCard(db, { type: 'note', content: 'topic one two', embedding: fakeVec('topic one two') })
    const far = await seedCard(db, { type: 'note', content: 'zzz far away', embedding: fakeVec('zzz far away') })
    await foldGroup(db, key)

    const r = await call('GET', `/v1/cards/${a}/similar?k=8`, token)
    expect(r.status).toBe(200)
    const ids = r.body.cards.map((c: any) => c.id)
    expect(ids).toContain(near)
    expect(ids).not.toContain(a)                       // not self
    expect(r.body.cards.every((c: any) => c.id !== a)) // no group member
    expect(ids.indexOf(near)).toBeLessThan(ids.indexOf(far) === -1 ? Infinity : ids.indexOf(far))
  })

  test('group returns all members, canonical first', async () => {
    const key = 'url:groupview.test'
    const ids: string[] = []
    for (let i = 0; i < 3; i++) ids.push(await seedCard(db, { type: 'article', url: 'https://groupview.test', dupe_key: key }))
    await foldGroup(db, key)
    const canonical = (await call('GET', '/v1/cards?view=active', token)).body.cards.find((c: any) => c.dupe_count === 3)
    const r = await call('GET', `/v1/cards/${canonical.id}/group`, token)
    expect(r.body.cards).toHaveLength(3)
    expect(r.body.cards[0].id).toBe(canonical.id) // canonical first
  })
})

// ── 2.4 POST /v1/weave ───────────────────────────────────────────────────────
describe('POST /weave', () => {
  let db: Surreal, token: string
  beforeAll(async () => { ({ db, token } = await newSession()) })
  afterAll(async () => { await db.close() })

  test('happy path creates a woven note with source provenance', async () => {
    const a = await seedCard(db, { type: 'note', content: 'first source' })
    const b = await seedCard(db, { type: 'note', content: 'second source' })
    const r = await call('POST', '/v1/weave', token, { card_ids: [a, b] })
    expect(r.status).toBe(200)
    expect(r.body.tags).toContain('woven')
    expect(r.body.metadata.sources).toEqual([a, b])
    expect(r.body.type).toBe('note')
  })

  test('provider failure returns 502 and creates nothing', async () => {
    const a = await seedCard(db, { type: 'note', content: 'x1' })
    const b = await seedCard(db, { type: 'note', content: 'x2' })
    const before = (await call('GET', '/v1/cards?view=active&fold=0', token)).body.total
    const r = await call('POST', '/v1/weave', token, { card_ids: [a, b], intent: '__fail__' })
    expect(r.status).toBe(502)
    const after = (await call('GET', '/v1/cards?view=active&fold=0', token)).body.total
    expect(after).toBe(before)
  })

  test('foreign cards are rejected (422) without generating', async () => {
    const other = await newSession()
    const a = await seedCard(other.db, { type: 'note', content: 'not yours' })
    const b = await seedCard(other.db, { type: 'note', content: 'also not yours' })
    const r = await call('POST', '/v1/weave', token, { card_ids: [a, b] })
    expect(r.status).toBe(422)
    await other.db.close()
  })
})

// ── 2.6 Semantic edges reach record-owned users ──────────────────────────────
// The write path (system connection, owner-scoped KNN) and the read path
// (GET /v1/graph under record permissions) in one loop. Guards the seam that
// once silently wrote zero edges for every native-signup user: linkSemantic
// passed a bare-string owner id, which never equals a record<user> user_id.
describe('semantic edges', () => {
  let db: Surreal, token: string
  beforeAll(async () => { ({ db, token } = await newSession()) })
  afterAll(async () => { await db.close() })

  test('re-embed materializes an edge to the nearest neighbour, visible in /graph', async () => {
    const neighbourText = 'bauhaus modernist poster design school'
    await seedCard(db, { type: 'note', content: neighbourText, embedding: fakeVec(neighbourText) })
    const a = await seedCard(db, { type: 'note', content: 'bauhaus modernist poster design' })

    const { reembedCard } = await import('./enrich/queue')
    await reembedCard(a)

    const r = await call('GET', '/v1/graph', token)
    expect(r.status).toBe(200)
    const semantic = r.body.edges.filter((e: any) => e.kind === 'semantic')
    expect(semantic).toHaveLength(1)
    expect(semantic[0].in).toBe(a)
    expect(semantic[0].weight).toBeGreaterThanOrEqual(0.62)
  })
})

// ── 2.7 OpenAPI regenerates clean ────────────────────────────────────────────
test('OpenAPI document builds', async () => {
  const res = await app.handle(new Request('http://localhost/openapi/json'))
  expect(res.status).toBe(200)
  const doc = await res.json()
  expect(doc.paths['/v1/weave/']).toBeTruthy()
  expect(doc.paths['/v1/cards/{id}/similar']).toBeTruthy()
})

// ── WS2 public guest door (open-guest-door) ──────────────────────────────────
// The one place the record-permission convention is suspended: public routes run
// on the SYSTEM connection and MUST hand-scope every query to SHOWCASE_USER_ID.
// These tests pin the door open for the showcase owner and shut for everyone else.
describe('public guest door', () => {
  let owner: Awaited<ReturnType<typeof newSession>>
  let stranger: Awaited<ReturnType<typeof newSession>>
  let showcaseId: string
  let ownerNoteId: string
  let strangerCardId: string
  const prevShowcase = process.env.SHOWCASE_USER_ID

  beforeAll(async () => {
    owner = await newSession()
    stranger = await newSession()
    // Owner's active corpus: a note (semantic marker) + an article (exact marker).
    ownerNoteId = await seedCard(owner.db, { type: 'note', title: 'showcase alpha', content: 'gamma delta epsilon', embedding: fakeVec('alpha beta guest') })
    await seedCard(owner.db, { type: 'article', url: 'https://showcase.test/x', title: 'zzpublicmarker headline', content: 'body copy', embedding: fakeVec('unrelated guest words') })
    // Inactive cards that must never reach the showcase.
    await seedCard(owner.db, { type: 'note', content: 'archived stock', archived_at: new Date() })
    await seedCard(owner.db, { type: 'note', content: 'deleted stock', deleted_at: new Date() })
    // A different user's card — the leak the security scenario guards against.
    strangerCardId = await seedCard(stranger.db, { type: 'note', title: 'strangers secret', content: 'private' })

    const uid = await owner.db.query<[Array<{ user_id: unknown }>]>(
      'SELECT user_id FROM type::record(string::concat("card:", $id))', { id: ownerNoteId }
    )
    showcaseId = `user:${bareId(uid[0]![0]!.user_id)}`
    process.env.SHOWCASE_USER_ID = showcaseId
  })
  afterAll(async () => {
    if (prevShowcase === undefined) delete process.env.SHOWCASE_USER_ID
    else process.env.SHOWCASE_USER_ID = prevShowcase
    await owner.db.close(); await stranger.db.close()
  })

  test('guest feed: owner active cards only, no auth, no embeddings', async () => {
    const r = await call('GET', '/v1/public/feed')
    expect(r.status).toBe(200)
    expect(r.body.total).toBe(2) // 2 active; archived + deleted excluded
    expect(r.body.cards).toHaveLength(2)
    expect(r.body.cards.every((c: any) => c.embedding === undefined)).toBe(true)
    const contents = r.body.cards.map((c: any) => c.content)
    expect(contents).not.toContain('archived stock')
    expect(contents).not.toContain('deleted stock')
  })

  test('guest search: showcase-scoped, exact pinned, no embeddings, no stranger cards', async () => {
    const exact = await call('GET', '/v1/public/search?q=zzpublicmarker')
    expect(exact.status).toBe(200)
    expect(exact.body.exact_ids.length).toBeGreaterThanOrEqual(1)
    expect(exact.body.cards[0].id).toBe(exact.body.exact_ids[0])
    expect(exact.body.cards.every((c: any) => c.embedding === undefined)).toBe(true)
    expect(exact.body.cards.find((c: any) => c.title === 'strangers secret')).toBeUndefined()
  })

  test('guest card detail: an owner card returns without embedding', async () => {
    const r = await call('GET', `/v1/public/cards/${ownerNoteId}`)
    expect(r.status).toBe(200)
    expect(r.body.id).toBe(ownerNoteId)
    expect(r.body.embedding).toBeUndefined()
  })

  test('no cross-user leak: a stranger card id 404s', async () => {
    const r = await call('GET', `/v1/public/cards/${strangerCardId}`)
    expect(r.status).toBe(404)
  })

  test('no write surface: a non-GET under /v1/public is not routable', async () => {
    // Handle directly: an unrouted POST yields Elysia's plain-text 404, which the
    // JSON-parsing `call` helper can't read — the point is only that no route exists.
    const res = await app.handle(new Request('http://localhost/v1/public/feed', { method: 'POST' }))
    expect([404, 405]).toContain(res.status)
  })

  test('unconfigured showcase: every public route 404s', async () => {
    delete process.env.SHOWCASE_USER_ID
    expect((await call('GET', '/v1/public/feed')).status).toBe(404)
    expect((await call('GET', `/v1/public/cards/${ownerNoteId}`)).status).toBe(404)
    expect((await call('GET', '/v1/public/search?q=alpha')).status).toBe(404)
    process.env.SHOWCASE_USER_ID = showcaseId
  })

  test('rate limit: burst beyond the window → 429; authed routes unaffected', async () => {
    const prevLimit = process.env.PUBLIC_RATE_LIMIT
    process.env.PUBLIC_RATE_LIMIT = '3'
    const burst = () => app.handle(new Request('http://localhost/v1/public/feed', {
      headers: { 'x-forwarded-for': '203.0.113.9' },
    }))
    let last = 0
    for (let i = 0; i < 5; i++) last = (await burst()).status
    expect(last).toBe(429)
    // The authenticated surface has no public limiter and is unaffected.
    expect((await call('GET', '/v1/cards', owner.token)).status).toBe(200)
    if (prevLimit === undefined) delete process.env.PUBLIC_RATE_LIMIT
    else process.env.PUBLIC_RATE_LIMIT = prevLimit
  })
})

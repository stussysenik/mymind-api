import { Elysia, t } from 'elysia'
import type { Surreal } from 'surrealdb'
import { auth } from '../auth'
import { CardListQuery, CardCreate, CardPatch, type Card } from '../types'
import { models } from '../models'
import { enqueueEnrichment, enqueueReembed } from '../enrich/queue'
import { dupeKey, foldGroup } from '../dedupe'
import { knn, pickCanonical, hydrate } from '../semantic'
import { toCard } from '../serialize'

// A card's current dupe_key, for re-folding its group after a write. NONE → null.
async function keyOf(db: Surreal, id: string): Promise<string | null> {
  const res = await db.query<[Array<{ dupe_key?: string | null }>]>(
    'SELECT dupe_key FROM type::record(string::concat("card:", $id))', { id }
  )
  return res[0]?.[0]?.dupe_key ?? null
}

// Card resource — the canonical data surface. SurrealQL lifted verbatim from the
// legacy per-app repos (nuxt `cardRepo.ts`) so behaviour is identical, but the
// logic now lives in exactly ONE place. User scoping is the DB's job: queries run
// on a connection authenticated as the caller, so record permissions filter rows.

// Shared response shapes so the OpenAPI doc is complete for every operation —
// non-TS clients generate from these (Eden infers them on the TS side).
const Ok = t.Object({ ok: t.Boolean() })
const NotFound = t.Object({ error: t.String() })

export const cards = new Elysia({ prefix: '/cards', tags: ['cards'] })
  .use(auth)
  .use(models)

  .get('/', async ({ db, query }) => {
    const { view = 'active', type, tag, limit = 50, offset = 0, fold = 1 } = query
    let filter =
      view === 'deleted' ? 'deleted_at IS NOT NONE'
      : view === 'archived' ? 'deleted_at IS NONE AND archived_at IS NOT NONE'
      : 'deleted_at IS NONE AND archived_at IS NONE'
    // Fold duplicate groups to their canonical on the active board (D2). Archived
    // and deleted views always show cards raw; `fold=0` opts out for the group strip.
    if (view === 'active' && fold !== 0) filter += ' AND duplicate_of IS NONE'
    if (type) filter += ' AND type = $type'
    if (tag) filter += ' AND $tag IN tags'

    const res = await db.query<[Card[], Array<{ count: number }>]>(
      `SELECT * FROM card WHERE ${filter} ORDER BY created_at DESC, id DESC LIMIT $limit START $offset;
       SELECT count() FROM card WHERE ${filter} GROUP ALL;`,
      { type, tag, limit, offset }
    )
    return { cards: (res[0] ?? []).map(toCard), total: res[1]?.[0]?.count ?? 0 }
  }, {
    query: CardListQuery,
    response: t.Object({ cards: t.Array(t.Ref('Card')), total: t.Number() })
  })

  .get('/:id', async ({ db, params, status }) => {
    const res = await db.query<[Card[]]>('SELECT * FROM type::record(string::concat("card:", $id))', { id: params.id })
    const card = res[0]?.[0]
    return card ? toCard(card as Record<string, unknown>) : status(404, { error: 'not found' })
  }, {
    params: t.Object({ id: t.String() }),
    response: { 200: t.Ref('Card'), 404: NotFound }
  })

  // Nearest ACTIVE CANONICAL cards to this card's stored vector, excluding itself
  // and its own duplicate group (D4). Empty until the card has been embedded.
  .get('/:id/similar', async ({ db, params, query, status }) => {
    const k = query.k ?? 8
    const res = await db.query<[Array<{ embedding?: number[] | null; dupe_key?: string | null }>]>(
      'SELECT embedding, dupe_key FROM type::record(string::concat("card:", $id))', { id: params.id }
    )
    const card = res[0]?.[0]
    if (!card) return status(404, { error: 'not found' })
    if (!card.embedding) return { cards: [] }
    const hits = await knn(db, card.embedding, k + 24)
    const picked = pickCanonical(hits, { id: params.id, dupeKey: card.dupe_key ?? null }, k)
    return { cards: await hydrate(db, picked) }
  }, {
    params: t.Object({ id: t.String() }),
    query: t.Object({ k: t.Optional(t.Numeric({ default: 8, maximum: 50 })) }),
    response: { 200: t.Object({ cards: t.Array(t.Ref('Card')) }), 404: NotFound }
  })

  // A card's duplicate group (canonical first), for the inspector's stack strip.
  .get('/:id/group', async ({ db, params, status }) => {
    const res = await db.query<[Array<{ dupe_key?: string | null }>]>(
      'SELECT dupe_key FROM type::record(string::concat("card:", $id))', { id: params.id }
    )
    const card = res[0]?.[0]
    if (!card) return status(404, { error: 'not found' })
    if (!card.dupe_key) {
      const self = await db.query<[Card[]]>('SELECT * FROM type::record(string::concat("card:", $id))', { id: params.id })
      return { cards: (self[0] ?? []).map((r) => toCard(r as Record<string, unknown>)) }
    }
    const members = await db.query<[Array<Record<string, unknown>>]>(
      `SELECT *, (duplicate_of IS NONE) AS is_canonical FROM card
       WHERE dupe_key = $key AND deleted_at IS NONE AND archived_at IS NONE
       ORDER BY is_canonical DESC, created_at DESC`,
      { key: card.dupe_key }
    )
    return { cards: (members[0] ?? []).map(toCard) }
  }, {
    params: t.Object({ id: t.String() }),
    response: { 200: t.Object({ cards: t.Array(t.Ref('Card')) }), 404: NotFound }
  })

  .post('/', async ({ db, body }) => {
    // Only set fields that are actually present: SurrealDB `option<string>` fields
    // reject an explicit NULL (they accept NONE or a string), so absent fields must
    // be OMITTED, not passed as null. Defaults (user_id=$auth, tags, timestamps,
    // enrichment_status='pending') come from the schema.
    const content: Record<string, unknown> = { type: body.type }
    if (body.url != null) content.url = body.url
    if (body.title != null) content.title = body.title
    if (body.content != null) content.content = body.content
    if (body.image_url != null) content.image_url = body.image_url
    if (body.metadata) content.metadata = body.metadata

    // Duplicate fold at write time (D2): stamp the identity key, then re-elect the
    // group so this newest card is canonical. Re-read so the response carries the
    // accurate dupe_count. Embedding is deferred to enrichment settle.
    const key = dupeKey({ url: body.url, title: body.title, content: body.content })
    if (key) content.dupe_key = key

    const res = await db.query<[Card[]]>('CREATE card CONTENT $content', { content })
    let row = res[0]![0]! as Record<string, unknown>
    if (key) {
      await foldGroup(db, key)
      const refetch = await db.query<[Card[]]>('SELECT * FROM $id', { id: row.id })
      row = (refetch[0]?.[0] as Record<string, unknown>) ?? row
    }
    const card = toCard(row)
    // Optimistic save: return immediately, enrich in the background. The card was
    // created with enrichment_status defaulting to 'pending' (see schema.surql).
    enqueueEnrichment({
      id: card.id, // already bare after toCard
      type: body.type,
      url: body.url ?? null,
      title: body.title ?? null,
      text: body.content ?? null,
    })
    return card
  }, { body: CardCreate, response: t.Ref('Card') })

  .patch('/:id', async ({ db, params, body }) => {
    // Read current url (PATCH never changes it) + dupe_key so grouping can be
    // recomputed if the identity-bearing text changed.
    const cur = await db.query<[Array<{ url?: string | null; dupe_key?: string | null; title?: string | null; content?: string | null }>]>(
      'SELECT url, dupe_key, title, content FROM type::record(string::concat("card:", $id))', { id: params.id }
    )
    const before = cur[0]?.[0]

    const sets: string[] = ['updated_at = time::now()']
    if (body.title !== undefined) sets.push('title = $title')
    if (body.content !== undefined) sets.push('content = $content')
    if (body.tags !== undefined) sets.push('tags = $tags')
    if (body.metadata !== undefined) sets.push('metadata = $metadata')

    const textChanged = (body.title !== undefined || body.content !== undefined) && before != null
    let newKey: string | null = null
    if (textChanged) {
      newKey = dupeKey({
        url: before!.url,
        title: body.title !== undefined ? body.title : before!.title,
        content: body.content !== undefined ? body.content : before!.content,
      })
      // option<string> rejects a bound null, so clear with the NONE literal (memory).
      sets.push(newKey ? 'dupe_key = $dupe_key' : 'dupe_key = NONE')
    }
    await db.query(
      `UPDATE type::record(string::concat("card:", $id)) SET ${sets.join(', ')}`,
      { id: params.id, title: body.title, content: body.content, tags: body.tags, metadata: body.metadata, dupe_key: newKey ?? undefined }
    )

    if (textChanged) {
      // The card may have moved groups: re-elect both old and new.
      if (before!.dupe_key) await foldGroup(db, before!.dupe_key)
      if (newKey && newKey !== before!.dupe_key) await foldGroup(db, newKey)
      // Re-embed + relink from the new text, off the response path (D1).
      enqueueReembed(params.id)
    }
    return { ok: true }
  }, { body: CardPatch, response: Ok })

  .delete('/:id', async ({ db, params }) => {
    const key = await keyOf(db, params.id)
    await db.query('UPDATE type::record(string::concat("card:", $id)) SET deleted_at = time::now()', { id: params.id })
    if (key) await foldGroup(db, key) // leaving the active set may re-elect the group
    return { ok: true }
  }, { response: Ok })

  .post('/:id/archive', async ({ db, params }) => {
    const key = await keyOf(db, params.id)
    await db.query('UPDATE type::record(string::concat("card:", $id)) SET archived_at = time::now()', { id: params.id })
    if (key) await foldGroup(db, key)
    return { ok: true }
  }, { response: Ok })

  .post('/:id/restore', async ({ db, params }) => {
    const key = await keyOf(db, params.id)
    await db.query('UPDATE type::record(string::concat("card:", $id)) SET deleted_at = NONE, archived_at = NONE', { id: params.id })
    if (key) await foldGroup(db, key) // rejoining the active set may re-elect the group
    return { ok: true }
  }, { response: Ok })

import { Elysia, t } from 'elysia'
import { auth } from '../auth'
import { CardSchema, CardListQuery, CardCreate, CardPatch, type Card } from '../types'

// Card resource — the canonical data surface. SurrealQL lifted verbatim from the
// legacy per-app repos (nuxt `cardRepo.ts`) so behaviour is identical, but the
// logic now lives in exactly ONE place. User scoping is the DB's job: queries run
// on a connection authenticated as the caller, so record permissions filter rows.

export const cards = new Elysia({ prefix: '/cards', tags: ['cards'] })
  .use(auth)

  .get('/', async ({ db, query }) => {
    const { view = 'active', type, tag, limit = 50, offset = 0 } = query
    let filter =
      view === 'deleted' ? 'deleted_at IS NOT NONE'
      : view === 'archived' ? 'deleted_at IS NONE AND archived_at IS NOT NONE'
      : 'deleted_at IS NONE AND archived_at IS NONE'
    if (type) filter += ' AND type = $type'
    if (tag) filter += ' AND $tag IN tags'

    const res = await db.query<[Card[], Array<{ count: number }>]>(
      `SELECT * FROM card WHERE ${filter} ORDER BY created_at DESC LIMIT $limit START $offset;
       SELECT count() FROM card WHERE ${filter} GROUP ALL;`,
      { type, tag, limit, offset }
    )
    return { cards: res[0] ?? [], total: res[1]?.[0]?.count ?? 0 }
  }, {
    query: CardListQuery,
    response: t.Object({ cards: t.Array(CardSchema), total: t.Number() })
  })

  .get('/:id', async ({ db, params, status }) => {
    const res = await db.query<[Card[]]>('SELECT * FROM type::thing("card", $id)', { id: params.id })
    const card = res[0]?.[0]
    return card ?? status(404, { error: 'not found' })
  })

  .post('/', async ({ db, body }) => {
    const res = await db.query<[Card[]]>(
      `CREATE card CONTENT {
         user_id: $auth.id, type: $type, url: $url, title: $title, content: $content,
         image_url: $image_url, tags: [], metadata: $metadata,
         created_at: time::now(), updated_at: time::now()
       }`,
      {
        type: body.type, url: body.url ?? null, title: body.title ?? null,
        content: body.content ?? null, image_url: body.image_url ?? null,
        metadata: body.metadata ?? {}
      }
    )
    return res[0]![0]!
  }, { body: CardCreate, response: CardSchema })

  .patch('/:id', async ({ db, params, body }) => {
    const sets: string[] = ['updated_at = time::now()']
    if (body.title !== undefined) sets.push('title = $title')
    if (body.content !== undefined) sets.push('content = $content')
    if (body.tags !== undefined) sets.push('tags = $tags')
    await db.query(`UPDATE type::thing("card", $id) SET ${sets.join(', ')}`, { id: params.id, ...body })
    return { ok: true }
  }, { body: CardPatch })

  .delete('/:id', async ({ db, params }) => {
    await db.query('UPDATE type::thing("card", $id) SET deleted_at = time::now()', { id: params.id })
    return { ok: true }
  })

  .post('/:id/archive', async ({ db, params }) => {
    await db.query('UPDATE type::thing("card", $id) SET archived_at = time::now()', { id: params.id })
    return { ok: true }
  })

  .post('/:id/restore', async ({ db, params }) => {
    await db.query('UPDATE type::thing("card", $id) SET deleted_at = NONE, archived_at = NONE', { id: params.id })
    return { ok: true }
  })

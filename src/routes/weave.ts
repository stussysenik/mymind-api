import { Elysia, t } from 'elysia'
import { RecordId } from 'surrealdb'
import { auth } from '../auth'
import { type Card } from '../types'
import { models } from '../models'
import { weaveCards } from '../enrich/llm'
import { enqueueReembed } from '../enrich/queue'
import { dupeKey, foldGroup } from '../dedupe'
import { toCard } from '../serialize'

// Weave (design D5): synthesize 2..12 saved cards into ONE new note card written
// back into the corpus, tagged `woven` with the source ids in metadata. The whole
// point is that the corpus can create from itself. Synchronous (fast chat model);
// on provider failure it fails honestly (502) with no card — no heuristic invention.

const Err = t.Object({ error: t.String() })

export const weave = new Elysia({ prefix: '/weave', tags: ['weave'] })
  .use(auth)
  .use(models)
  .post('/', async ({ db, body, status }) => {
    const ids = body.card_ids
    // Fetch on the caller's connection — record permissions enforce ownership, so
    // an id the caller can't read simply doesn't come back → reject without generating.
    const recIds = ids.map((id) => new RecordId('card', id))
    const res = await db.query<[Card[]]>('SELECT * FROM $ids', { ids: recIds })
    const found = res[0] ?? []
    if (found.length !== ids.length) return status(422, { error: 'one or more cards not found or not permitted' })

    let woven
    try {
      woven = await weaveCards(
        found.map((c) => ({ title: c.title, content: c.content, url: c.url, tags: c.tags })),
        body.intent
      )
    } catch {
      return status(502, { error: 'generation failed' })
    }

    // Create a real note card — enrichment already done (title/content are the
    // model's), so mark it done and only re-embed + fold like any other card.
    const tags = [...new Set([...woven.tags, 'woven'])]
    const key = dupeKey({ title: woven.title, content: woven.content })
    const content: Record<string, unknown> = {
      type: 'note', title: woven.title, content: woven.content, tags,
      metadata: { sources: ids }, enrichment_status: 'done',
    }
    if (key) content.dupe_key = key

    const created = await db.query<[Card[]]>('CREATE card CONTENT $content', { content })
    let row = created[0]![0]! as Record<string, unknown>
    if (key) {
      await foldGroup(db, key)
      const refetch = await db.query<[Card[]]>('SELECT * FROM $id', { id: row.id })
      row = (refetch[0]?.[0] as Record<string, unknown>) ?? row
    }
    const card = toCard(row)
    enqueueReembed(card.id) // embed + semantic edges in the background (D1/D4)
    return card
  }, {
    body: t.Object({
      card_ids: t.Array(t.String(), { minItems: 2, maxItems: 12 }),
      intent: t.Optional(t.String()),
    }),
    response: { 200: t.Ref('Card'), 422: Err, 502: Err }
  })

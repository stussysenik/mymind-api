// One-shot corpus backfill for the semantic substrate (design D2/D4, tasks 1.5).
// Idempotent — a second run makes no net change. Run: `bun run scripts/backfill-semantics.ts`.
//
//   Pass A  stamp dupe_key on every card, then fold each group (per user).
//   Pass B  embed every card missing an embedding (batched).
//   Pass C  materialize each embedded card's semantic edges — done AFTER all
//           embeddings exist so every card's KNN sees the whole corpus.
//
// Runs on the SYSTEM connection (all users), so grouping/edges are scoped to each
// card's owner explicitly (foldGroup ownerId, refreshSemanticEdges ownerId).

import { RecordId } from 'surrealdb'
import { dbSystem } from '../src/surreal'
import { dupeKey, foldGroup } from '../src/dedupe'
import { embed, embeddingText, disposeEmbedder } from '../src/embed'
import { refreshSemanticEdges } from '../src/semantic'

const PAGE = 200

interface CardRow {
  id: RecordId
  url?: string | null
  title?: string | null
  content?: string | null
  tags?: string[]
  metadata?: Record<string, unknown>
  dupe_key?: string | null
  embedding?: number[] | null
}

async function main(): Promise<void> {
  const db = await dbSystem()

  const usersRes = await db.query<[Array<{ user_id: unknown }>]>(
    'SELECT user_id FROM card WHERE deleted_at IS NONE GROUP BY user_id'
  )
  const users = (usersRes[0] ?? []).map((r) => r.user_id as string | RecordId)

  let total = 0
  let embedded = 0
  let edges = 0

  for (const user of users) {
    // ── Pass A: dupe_key + fold ──────────────────────────────────────────────
    const keys = new Set<string>()
    for (let offset = 0; ; offset += PAGE) {
      const res = await db.query<[CardRow[]]>(
        `SELECT id, url, title, content, dupe_key, created_at FROM card
         WHERE user_id = $u AND deleted_at IS NONE
         ORDER BY created_at DESC, id DESC LIMIT ${PAGE} START ${offset}`,
        { u: user }
      )
      const rows = res[0] ?? []
      for (const r of rows) {
        total++
        const key = dupeKey({ url: r.url, title: r.title, content: r.content })
        if (key) keys.add(key)
        const stored = r.dupe_key ?? null
        if (key !== stored) {
          if (key) await db.query('UPDATE $id SET dupe_key = $key', { id: r.id, key })
          else await db.query('UPDATE $id SET dupe_key = NONE', { id: r.id })
        }
      }
      if (rows.length < PAGE) break
    }
    for (const key of keys) await foldGroup(db, key, user)

    // ── Pass B: embed the unembedded (re-query shrinks the set each loop) ─────
    for (;;) {
      const res = await db.query<[CardRow[]]>(
        `SELECT id, url, title, content, tags, metadata, dupe_key, created_at FROM card
         WHERE user_id = $u AND deleted_at IS NONE AND embedding IS NONE
         ORDER BY created_at DESC, id DESC LIMIT ${PAGE}`,
        { u: user }
      )
      const rows = res[0] ?? []
      if (rows.length === 0) break
      const vecs = await embed(rows.map((r) => embeddingText(r)))
      for (let i = 0; i < rows.length; i++) {
        const vec = vecs[i]
        if (!vec) continue
        await db.query('UPDATE $id SET embedding = $e', { id: rows[i]!.id, e: vec })
        embedded++
      }
    }

    // ── Pass C: semantic edges over the now-complete corpus ──────────────────
    for (let offset = 0; ; offset += PAGE) {
      const res = await db.query<[CardRow[]]>(
        `SELECT id, embedding, dupe_key, created_at FROM card
         WHERE user_id = $u AND deleted_at IS NONE AND embedding IS NOT NONE
         ORDER BY created_at DESC, id DESC LIMIT ${PAGE} START ${offset}`,
        { u: user }
      )
      const rows = res[0] ?? []
      for (const r of rows) {
        edges += await refreshSemanticEdges(db, r.id, r.embedding ?? [], user, r.dupe_key ?? null)
      }
      if (rows.length < PAGE) break
    }
  }

  const uniqueRes = await db.query<[Array<{ count: number }>]>(
    `SELECT count() FROM card
     WHERE deleted_at IS NONE AND archived_at IS NONE AND duplicate_of IS NONE GROUP ALL`
  )
  const unique = uniqueRes[0]?.[0]?.count ?? 0

  console.log(`backfill complete: ${total} active cards → ${unique} unique, ${embedded} embedded, ${edges} semantic edges`)
  await disposeEmbedder()
  await db.close()
}

main().then(() => process.exit(0)).catch((e) => { console.error('backfill failed:', e); process.exit(1) })

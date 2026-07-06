// Stateless HTTP-driven corpus backfill — the canonical batch tool for the
// semantic substrate (design D1/D2/D4). Talks to SurrealDB's HTTP `/rpc` endpoint
// (Bearer/Basic auth, `surreal-ns`/`surreal-db` headers) instead of the WebSocket
// SDK, so it is IMMUNE to the long-job WS failure that hangs the SDK path: a
// multi-hour CPU-bound embed loop starves the socket's keep-alive/renewal until it
// dies, and the SDK's `query` has no timeout, so the next call awaits forever.
// Each HTTP request here is independent — no long-lived socket to starve.
//
// Reuses the REAL embed()/embeddingText()/dupeKey() and the semantic constants, so
// vectors, dedup keys, and edge thresholds are byte-identical to the request path.
//
//   Pass A  fold — stamp dupe_key, then collapse each (owner, key) group to one
//           canonical (newest active) with duplicate_of links. Reversible metadata.
//   Pass B  embed — vectorize every active card missing an embedding (batched).
//   Pass C  edges — after all vectors exist, materialize each card's top-K semantic
//           neighbours (canonical, >= threshold) as `related`/kind='semantic' edges.
//
// Idempotent: a second run is a no-op. Runs at SYSTEM scope over all users; every
// pass is owner-scoped (see the `user_id` note below) so no cross-user folding or
// edges can occur.
//
//   bun run scripts/backfill-http.ts            # all passes
//   bun run scripts/backfill-http.ts edges      # one pass: fold | embed | edges
//
// Env: SURREAL_URL (ws/wss/http accepted), SURREAL_NS, SURREAL_DB, and either
// SURREAL_TOKEN (Bearer) or SURREAL_USER/SURREAL_PASS (Basic).

import { dupeKey } from '../src/dedupe'
import { embed, embeddingText, disposeEmbedder } from '../src/embed'
import { SEMANTIC_EDGE_THRESHOLD, SEMANTIC_EDGE_K } from '../src/semantic'

const HTTP_BASE = (process.env.SURREAL_URL ?? 'ws://127.0.0.1:8000/rpc')
  .replace(/^ws/, 'http')
  .replace(/\/rpc$/, '')
const NS = process.env.SURREAL_NS ?? 'mymind'
const DB = process.env.SURREAL_DB ?? 'mymind'
const AUTH = process.env.SURREAL_TOKEN
  ? `Bearer ${process.env.SURREAL_TOKEN}`
  : `Basic ${btoa(`${process.env.SURREAL_USER ?? 'root'}:${process.env.SURREAL_PASS ?? 'root'}`)}`

const PAGE = 128
const KNN_PAD = SEMANTIC_EDGE_K + 24 // ask HNSW for extra; canonical/self/group filtering trims it
const KNN_EF = Math.max(64, KNN_PAD * 2)

interface Stmt<T> { status: string; result: T }

// One stateless `/rpc` query. Returns each statement's unwrapped result as a tuple
// (SDK's `db.query<[...]>()` shape), throwing on the first non-OK so a bad batch
// fails loud instead of silently skipping.
async function q<T extends unknown[] = unknown[]>(sql: string, vars: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(`${HTTP_BASE}/rpc`, {
    method: 'POST',
    headers: { Authorization: AUTH, Accept: 'application/json', 'surreal-ns': NS, 'surreal-db': DB, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 1, method: 'query', params: [sql, vars] }),
  })
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 240)}`)
  const j = (await r.json()) as { error?: unknown; result?: Array<Stmt<unknown>> }
  if (j.error) throw new Error(`RPC error: ${JSON.stringify(j.error).slice(0, 240)}`)
  return (j.result ?? []).map((s) => {
    if (s.status !== 'OK') throw new Error(typeof s.result === 'string' ? s.result : JSON.stringify(s.result).slice(0, 240))
    return s.result
  }) as T
}

// SurrealDB returns record ids as backtick-quoted literals (card:`uuid`), valid to
// splice straight back into SQL as a record-id operand. Everything spliced this way
// is a server-generated id — never user input — so there is nothing to escape.
type IdLit = string

// `user_id` is heterogeneous — a `record<user>` for native signups, a bare string
// UUID for Supabase-imported cards (schema: `record<user> | string`). Neither can be
// round-tripped through JSON and spliced/bound back with its type intact, so owner
// scoping NEVER leaves the database: within a query the source card's owner is read
// via a subquery (`user_id = (SELECT VALUE user_id FROM ONLY <card>)`), and across
// queries owners are only ever compared as opaque JS strings for partitioning.
type Owner = string
const ownerKey = (v: unknown): Owner => (typeof v === 'string' ? v : JSON.stringify(v))

// ── Pass A: stamp dupe_key + fold each (owner, key) group ────────────────────
async function foldPass(): Promise<void> {
  // Stamp dupe_key wherever the stored value disagrees with the freshly computed one.
  let stamped = 0
  for (let start = 0; ; start += PAGE) {
    const [rows] = await q<[Array<{ id: IdLit; url?: string | null; title?: string | null; content?: string | null; dupe_key?: string | null }>]>(
      `SELECT id, url, title, content, dupe_key FROM card
       WHERE deleted_at IS NONE ORDER BY id DESC LIMIT ${PAGE} START ${start}`
    )
    for (const c of rows) {
      const key = dupeKey({ url: c.url, title: c.title, content: c.content })
      if ((key ?? null) === (c.dupe_key ?? null)) continue
      if (key) await q(`UPDATE ${c.id} SET dupe_key = $k`, { k: key })
      else await q(`UPDATE ${c.id} SET dupe_key = NONE`)
      stamped++
    }
    if (rows.length < PAGE) break
  }

  // Fold each real (owner, key) group: the newest active non-archived member is
  // canonical; the rest link to it. Members are collapsed by literal id, so owner
  // partitioning happens in JS and no owner id is ever spliced into SQL.
  let folded = 0
  const [groups] = await q<[Array<{ dupe_key: string; n: number }>]>(
    `SELECT dupe_key, count() AS n FROM card
     WHERE deleted_at IS NONE AND dupe_key IS NOT NONE GROUP BY dupe_key`
  )
  for (const g of groups.filter((x) => x.n > 1)) {
    const [members] = await q<[Array<{ id: IdLit; user_id: unknown; archived_at?: unknown }>]>(
      `SELECT id, user_id, archived_at, created_at FROM card
       WHERE dupe_key = $k AND deleted_at IS NONE ORDER BY created_at DESC, id DESC`,
      { k: g.dupe_key }
    )
    const byOwner = new Map<Owner, Array<{ id: IdLit; archived: boolean }>>()
    for (const m of members) {
      const list = byOwner.get(ownerKey(m.user_id)) ?? []
      list.push({ id: m.id, archived: m.archived_at != null })
      byOwner.set(ownerKey(m.user_id), list)
    }
    for (const list of byOwner.values()) {
      await q(list.map((m) => `UPDATE ${m.id} SET duplicate_of = NONE, dupe_count = 1;`).join('\n'))
      const active = list.filter((m) => !m.archived)
      if (active.length <= 1) continue
      const canon = active[0]!.id
      const fold = [`UPDATE ${canon} SET dupe_count = ${active.length};`]
      for (const m of active.slice(1)) fold.push(`UPDATE ${m.id} SET duplicate_of = ${canon};`)
      await q(fold.join('\n'))
      folded++
    }
  }
  console.log(`fold: stamped ${stamped}, folded ${folded} groups`)
}

// ── Pass B: embed every active card that has no vector ───────────────────────
async function embedPass(): Promise<void> {
  let embedded = 0
  for (;;) {
    const [rows] = await q<[Array<{ id: IdLit; url?: string | null; title?: string | null; content?: string | null; tags?: string[]; metadata?: Record<string, unknown> }>]>(
      `SELECT id, url, title, content, tags, metadata FROM card
       WHERE embedding IS NONE AND deleted_at IS NONE LIMIT ${PAGE}`
    )
    if (!rows.length) break
    const vecs = await embed(rows.map((r) => embeddingText(r)))
    for (let i = 0; i < rows.length; i++) {
      if (!vecs[i]) continue
      await q(`UPDATE ${rows[i]!.id} SET embedding = $e`, { e: vecs[i] })
      embedded++
    }
    console.log(`embed: +${rows.length} (total ${embedded})`)
  }
  console.log(`embed: done, ${embedded} vectors`)
}

// ── Pass C: materialize semantic edges over the now-complete corpus ──────────
// Mirrors src/semantic.ts refreshSemanticEdges exactly (top-K canonical neighbours,
// self + own-group excluded, weight = similarity >= threshold), driven over HTTP
// with literal record ids. The candidate vector and owner id stay server-side via
// LET, so neither the 384-float payload nor the untyped owner id crosses the wire.
async function edgePass(): Promise<void> {
  let edges = 0
  let cards = 0
  for (let start = 0; ; start += PAGE) {
    const [rows] = await q<[Array<{ id: IdLit; dupe_key?: string | null }>]>(
      `SELECT id, dupe_key FROM card
       WHERE deleted_at IS NONE AND embedding IS NOT NONE
       ORDER BY id DESC LIMIT ${PAGE} START ${start}`
    )
    for (const c of rows) {
      cards++
      const [, , cand] = await q<[unknown, unknown, Array<{ id: IdLit; score: number }>]>(
        `LET $v = (SELECT VALUE embedding FROM ONLY ${c.id});
         LET $o = (SELECT VALUE user_id FROM ONLY ${c.id});
         SELECT id, score FROM (
           SELECT id, dupe_key, duplicate_of, (1 - vector::distance::knn()) AS score
           FROM card
           WHERE embedding <|${KNN_PAD},${KNN_EF}|> $v AND deleted_at IS NONE AND user_id = $o
           ORDER BY score DESC
         ) WHERE duplicate_of IS NONE AND id != ${c.id} AND (dupe_key IS NONE OR dupe_key != $key)
         LIMIT ${SEMANTIC_EDGE_K}`,
        { key: c.dupe_key ?? ' ' }
      )
      const nbrs = cand.filter((n) => n.score >= SEMANTIC_EDGE_THRESHOLD)
      const mut = [`DELETE related WHERE in = ${c.id} AND kind = "semantic";`]
      for (const n of nbrs) mut.push(`RELATE ${c.id}->related->${n.id} SET kind = "semantic", weight = ${n.score};`)
      await q(mut.join('\n'))
      edges += nbrs.length
    }
    if (rows.length < PAGE) break
  }
  console.log(`edges: ${cards} cards, ${edges} semantic edges`)
}

const PASSES: Record<string, () => Promise<void>> = { fold: foldPass, embed: embedPass, edges: edgePass }

async function main(): Promise<void> {
  const which = process.argv[2]
  const run = which ? [which] : ['fold', 'embed', 'edges']
  for (const name of run) {
    const pass = PASSES[name]
    if (!pass) { console.error(`unknown pass "${name}" — expected: fold | embed | edges`); process.exit(2) }
    await pass()
  }
  await disposeEmbedder()
}

main().then(() => process.exit(0)).catch((e) => { console.error('backfill-http failed:', e); process.exit(1) })

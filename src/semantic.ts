// The KNN half of the semantic substrate: one nearest-neighbour query shared by
// search (D3), similar (D4), and semantic-edge materialization (D4), plus the
// edge refresh itself. SurrealDB's HNSW index (`card_vec`, DIST COSINE) does the
// search; embeddings come from src/embed.ts.

import { RecordId, type Surreal } from 'surrealdb'
import { bareId, toCard } from './serialize'
import type { Card } from './types'

/** Similarity at/above which two cards get a semantic edge. TUNE on the real
 *  corpus (design D4, tasks 6.2) via SEMANTIC_EDGE_THRESHOLD. */
export const SEMANTIC_EDGE_THRESHOLD = Number(process.env.SEMANTIC_EDGE_THRESHOLD ?? 0.62)
export const SEMANTIC_EDGE_K = 3

export interface KnnHit {
  id: string
  score: number // 1 − cosine distance, in [-1, 1]; higher = nearer
  duplicate_of: string | null
  dupe_count: number
  dupe_key: string | null
}

// SurrealDB 3.x KNN operator forms: `<|k|>` (bare) is removed; `<|k, ef|>` uses
// the HNSW index (metric from the index def), `<|k, DISTANCE|>` is brute force.
// We use the index form. k and ef must be literal integers (not bind params), so
// they are validated numbers interpolated into the query — never user input.
function knnClause(k: number): { k: number; ef: number } {
  const kk = Math.max(1, Math.floor(k))
  return { k: kk, ef: Math.max(64, kk * 2) }
}

/** Raw KNN over the caller's visible, non-deleted cards. `k` should be padded by
 *  the caller: HNSW is approximate and downstream filtering (canonical/self/group)
 *  happens in code, so ask for more than you need. Pass `ownerId` on a system
 *  connection to scope results to one user (enrichment); omit on a user connection
 *  where record permissions already scope. */
export async function knn(
  db: Surreal,
  vec: number[],
  k: number,
  opts: { ownerId?: string | RecordId } = {}
): Promise<KnnHit[]> {
  if (vec.length === 0) return []
  const { k: kk, ef } = knnClause(k)
  const ownerClause = opts.ownerId ? ' AND user_id = $owner' : ''
  const res = await db.query<[Array<Record<string, unknown>>]>(
    `SELECT id, duplicate_of, dupe_count, dupe_key,
            (1 - vector::distance::knn()) AS score
     FROM card
     WHERE embedding <|${kk},${ef}|> $vec AND deleted_at IS NONE${ownerClause}
     ORDER BY score DESC`,
    { vec, owner: opts.ownerId }
  )
  return (res[0] ?? []).map((r) => ({
    id: bareId(r.id),
    score: typeof r.score === 'number' ? r.score : 0,
    duplicate_of: r.duplicate_of != null ? bareId(r.duplicate_of) : null,
    dupe_count: typeof r.dupe_count === 'number' ? r.dupe_count : 1,
    dupe_key: typeof r.dupe_key === 'string' ? r.dupe_key : null,
  }))
}

/** Nearest ACTIVE CANONICAL cards to `vec`, excluding a card and its duplicate
 *  group. The shared core of the search and similar endpoints. */
export function pickCanonical(hits: KnnHit[], exclude: { id?: string; dupeKey?: string | null }, limit: number): KnnHit[] {
  const out: KnnHit[] = []
  for (const h of hits) {
    if (h.duplicate_of !== null) continue // canonicals only
    if (exclude.id && h.id === exclude.id) continue
    if (exclude.dupeKey && h.dupe_key && h.dupe_key === exclude.dupeKey) continue
    out.push(h)
    if (out.length >= limit) break
  }
  return out
}

/** Turn ordered KNN hits into full Cards, preserving hit order and attaching the
 *  similarity `score`. Used by search and similar to render the same card shape
 *  as the board. Cards no longer readable (deleted between KNN and fetch) drop out. */
export async function hydrate(db: Surreal, hits: KnnHit[]): Promise<Card[]> {
  if (hits.length === 0) return []
  const ids = hits.map((h) => new RecordId('card', h.id))
  const res = await db.query<[Array<Record<string, unknown>>]>('SELECT * FROM $ids', { ids })
  const byId = new Map((res[0] ?? []).map((r) => [bareId(r.id), r]))
  const out: Card[] = []
  for (const h of hits) {
    const row = byId.get(h.id)
    if (row) out.push({ ...toCard(row), score: h.score })
  }
  return out
}

/** Recompute a card's outgoing semantic edges: drop the old ones, RELATE the top-K
 *  canonical neighbours at/above the threshold (weight = similarity). Manual/tag
 *  edges are untouched. Idempotent. `ownerId` scopes the KNN when run on the system
 *  connection (enrichment). */
export async function refreshSemanticEdges(
  db: Surreal,
  cardId: RecordId,
  vec: number[],
  ownerId: string | RecordId,
  sourceDupeKey: string | null = null
): Promise<number> {
  await db.query('DELETE related WHERE in = $card AND kind = "semantic"', { card: cardId })
  if (vec.length === 0) return 0

  const hits = await knn(db, vec, SEMANTIC_EDGE_K + 24, { ownerId })
  const neighbours = pickCanonical(hits, { id: bareId(cardId), dupeKey: sourceDupeKey }, SEMANTIC_EDGE_K)
    .filter((h) => h.score >= SEMANTIC_EDGE_THRESHOLD)

  for (const n of neighbours) {
    await db.query(
      'RELATE $from->related->$to SET kind = "semantic", weight = $w',
      { from: cardId, to: new RecordId('card', n.id), w: n.score }
    )
  }
  return neighbours.length
}

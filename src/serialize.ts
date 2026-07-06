import { RecordId } from 'surrealdb'
import type { Card } from './types'

// SurrealDB's SDK returns rich class instances — `RecordId` for ids/links and
// `Datetime`/`Date` for datetimes — but the wire contract (CardSchema, Eden,
// OpenAPI) is plain JSON. This module is the single normalization boundary:
// every card leaves the API through `toCard`, so handlers never leak SDK types.

/** Bare id from a RecordId (`user:abc` → `abc`), a `table:id` string, or a plain id. */
export function bareId(idLike: unknown): string {
  if (idLike instanceof RecordId) return String(idLike.id)
  const s = String(idLike ?? '')
  const i = s.indexOf(':')
  return i >= 0 ? s.slice(i + 1) : s
}

/** ISO-8601 string from a Date, a Surreal Datetime, or an already-stringified value. */
function iso(v: unknown): string | undefined {
  if (v == null) return undefined
  if (v instanceof Date) return v.toISOString()
  const d = new Date(String(v))
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString()
}

/** Normalize a raw Surreal `card` row to the plain-JSON Card the API promises.
 *  Unset `option<>` columns are simply absent (matching the Optional schema). */
export function toCard(row: Record<string, unknown>): Card {
  const out: Record<string, unknown> = {
    id: bareId(row.id),
    user_id: bareId(row.user_id),
    type: row.type,
    tags: row.tags ?? [],
    metadata: row.metadata ?? {},
    dupe_count: typeof row.dupe_count === 'number' ? row.dupe_count : 1,
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  }
  // `score` is attached by the search route on KNN hits, not a stored column.
  if (typeof row.score === 'number') out.score = row.score
  if (row.title != null) out.title = row.title
  if (row.content != null) out.content = row.content
  if (row.url != null) out.url = row.url
  if (row.image_url != null) out.image_url = row.image_url
  if (row.embedding != null) out.embedding = row.embedding
  if (row.deleted_at != null) out.deleted_at = iso(row.deleted_at)
  if (row.archived_at != null) out.archived_at = iso(row.archived_at)
  if (row.enrichment_status != null) out.enrichment_status = row.enrichment_status
  return out as Card
}

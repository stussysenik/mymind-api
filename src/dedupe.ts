// Write-time duplicate folding (design D2). Two pure pieces plus one DB helper:
//
//   dupeKey(card)      — a stable identity key: normalized URL for link cards,
//                        content hash for notes. Equal keys ⇒ same thing saved twice.
//   foldGroup(db, key) — elects the newest ACTIVE card in a key as canonical and
//                        points the rest at it, among the caller's own cards only.
//
// Folding is reversible metadata: no card is ever edited or deleted by it. The
// board shows canonicals (`duplicate_of IS NONE`) with a ×N badge; archived and
// deleted views show cards raw (see cards.ts scope rule).

import { RecordId, type Surreal } from 'surrealdb'
import { createHash } from 'node:crypto'

export interface DupeKeyInput {
  url?: string | null
  content?: string | null
  title?: string | null
}

// Query params that identify a *visit*, not a *page* — stripped so the same URL
// shared with and without campaign/referrer noise folds into one group.
function isTracking(key: string): boolean {
  const k = key.toLowerCase()
  return k.startsWith('utm_') || k === 'ref' || k === 'fbclid' || k === 'gclid' || k === 'igshid'
}

function sha(s: string): string {
  return createHash('sha256').update(s).digest('hex')
}

/** Canonical URL key: protocol + `www.` + fragment dropped, trailing slash and
 *  tracking params removed, remaining query sorted. `null` if unparseable. */
function urlKey(raw: string): string | null {
  let u: URL
  try { u = new URL(raw) } catch { return null }
  const host = u.hostname.toLowerCase().replace(/^www\./, '')
  const path = u.pathname.replace(/\/+$/, '') // trailing slash(es) dropped
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !isTracking(k))
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
  const qs = params.length ? '?' + params.map(([k, v]) => `${k}=${v}`).join('&') : ''
  return `url:${host}${path}${qs}` // fragment (u.hash) intentionally omitted
}

/** Identity key for a card, or `null` for an identity-less card (no url, no text)
 *  which must never fold — e.g. a freshly-created note before enrichment fills it. */
export function dupeKey(card: DupeKeyInput): string | null {
  const url = card.url?.trim()
  if (url) return urlKey(url) ?? `url:${sha(url.toLowerCase())}`
  const basis = card.content?.trim() || card.title?.trim() || ''
  if (!basis) return null
  return `note:${sha(basis.toLowerCase().replace(/\s+/g, ' '))}`
}

/** (Re)elect the canonical for one dupe group among ACTIVE cards. Idempotent.
 *  On a user-scoped `db` (the request path) record permissions keep each user's
 *  groups separate, so `ownerId` is omitted. On the system connection (backfill)
 *  permissions are bypassed, so pass `ownerId` to scope the fold to one user. */
export async function foldGroup(db: Surreal, key: string, ownerId?: string | RecordId): Promise<void> {
  if (!key) return
  const scope = ownerId != null ? ' AND user_id = $owner' : ''
  const vars: Record<string, unknown> = { key, owner: ownerId }

  // 1. Clean slate for the whole key — this also un-folds any member that just
  //    left the active set (archived/deleted), so it renders raw in those views.
  await db.query(`UPDATE card SET duplicate_of = NONE, dupe_count = 1 WHERE dupe_key = $key${scope}`, vars)

  // 2. Active members, newest first (created_at, id tiebreak) → canonical.
  // SurrealDB 3.x requires ORDER BY idioms to appear in the projection.
  const res = await db.query<[Array<{ id: RecordId }>]>(
    `SELECT id, created_at FROM card
     WHERE dupe_key = $key AND deleted_at IS NONE AND archived_at IS NONE${scope}
     ORDER BY created_at DESC, id DESC`,
    vars
  )
  const members = res[0] ?? []
  if (members.length === 0) return

  // 3. Canonical carries the group size; the rest point at it.
  const canonical = members[0]!.id
  await db.query(
    `UPDATE $canonical SET dupe_count = $n;
     UPDATE card SET duplicate_of = $canonical
       WHERE dupe_key = $key AND deleted_at IS NONE AND archived_at IS NONE AND id != $canonical${scope}`,
    { ...vars, canonical, n: members.length }
  )
}

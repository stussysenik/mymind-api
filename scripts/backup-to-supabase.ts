// Nightly backup mirror: SurrealDB (canonical) → Supabase (cold, off-box copy).
// One-way and incremental — only cards whose `updated_at` is newer than the last
// run are upserted, so free-tier usage stays minimal. Surreal remains the single
// source of truth; Supabase is never read or written on the request path.
//
//   bun run backup                 (incremental since last run)
//   bun run backup -- --full       (re-mirror everything)
// Env: SURREAL_* (system creds) + SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.
// Schedule it as a Coolify scheduled task (see compose.yaml / openspec deployment).

import { RecordId } from 'surrealdb'
import { dbSystem } from '../src/surreal'

const PAGE = 500
const full = process.argv.slice(2).includes('--full')

function reqEnv(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`Missing required env: ${name}`)
  return v
}

/** Bare uuid from a RecordId / `table:id` string / plain id. */
function bare(v: unknown): string {
  if (v instanceof RecordId) return String(v.id)
  const s = String(v ?? '')
  const i = s.indexOf(':')
  return i >= 0 ? s.slice(i + 1) : s
}

function iso(v: unknown): string | null {
  if (v == null) return null
  const d = v instanceof Date ? v : new Date(String(v))
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

interface SurrealCard {
  id: RecordId; user_id: unknown; type: string
  title?: string | null; content?: string | null; url?: string | null; image_url?: string | null
  tags?: string[]; metadata?: Record<string, unknown>
  created_at: unknown; updated_at: unknown; deleted_at?: unknown; archived_at?: unknown
}

// Map a Surreal card → the Supabase `cards` row shape. `enrichment_status` is a
// Surreal-only column, so it is intentionally omitted (PostgREST rejects unknown columns).
function toSupabaseRow(c: SurrealCard) {
  return {
    id: bare(c.id),
    user_id: bare(c.user_id),
    type: c.type,
    title: c.title ?? null,
    content: c.content ?? null,
    url: c.url ?? null,
    image_url: c.image_url ?? null,
    tags: c.tags ?? [],
    metadata: c.metadata ?? {},
    created_at: iso(c.created_at),
    updated_at: iso(c.updated_at),
    deleted_at: iso(c.deleted_at),
    archived_at: iso(c.archived_at),
  }
}

async function upsert(base: string, key: string, rows: object[]): Promise<void> {
  if (rows.length === 0) return
  const res = await fetch(`${base}/rest/v1/cards`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(rows),
  })
  if (!res.ok) throw new Error(`Supabase upsert ${res.status}: ${await res.text()}`)
}

async function main() {
  const base = reqEnv('SUPABASE_URL')
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || reqEnv('SUPABASE_ANON_KEY')
  const db = await dbSystem()
  console.log(`[backup] surreal → ${process.env.SURREAL_NS}/${process.env.SURREAL_DB}`)

  // Last-run marker lives in Surreal (durable across container restarts).
  const marker = full
    ? '1970-01-01T00:00:00Z'
    : (await db.query<[Array<{ last_run: string }>]>('SELECT last_run FROM meta:backup'))[0]?.[0]?.last_run
      ?? '1970-01-01T00:00:00Z'
  console.log(`[backup] ${full ? 'FULL' : 'incremental'} — since ${marker}`)

  // Capture the run's start time up front so cards changed mid-run are caught next
  // time. A `RETURN <expr>` yields the value directly at result[0] (not an array).
  const startedAt = (await db.query<[unknown]>('RETURN time::now()'))[0]

  let start = 0, mirrored = 0
  for (;;) {
    const res = await db.query<[SurrealCard[]]>(
      `SELECT * FROM card WHERE updated_at > <datetime>$since
       ORDER BY updated_at ASC LIMIT $limit START $start`,
      { since: marker, limit: PAGE, start }
    )
    const page = res[0] ?? []
    if (page.length === 0) break
    await upsert(base, key, page.map(toSupabaseRow))
    mirrored += page.length
    start += page.length
    console.log(`[backup] +${page.length} (total ${mirrored})`)
    if (page.length < PAGE) break
  }

  await db.query('UPSERT meta:backup SET last_run = <datetime>$at', { at: startedAt })
  console.log(`[backup] done — ${mirrored} card(s) mirrored; marker → ${startedAt}`)
  await db.close()
}

main().catch((e) => { console.error('[backup] FAILED:', e); process.exit(1) })

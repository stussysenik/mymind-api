// One-shot corpus importer: Supabase `cards` → SurrealDB `card`. After this runs
// once against Surreal Cloud, Supabase is retired — Surreal is the sole store.
//   bun run import -- --truncate            (clear target first)
//   bun run import -- --limit 100           (smoke test)
// Env: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (or ANON), and the SURREAL_* set.

import { RecordId } from 'surrealdb'
import { dbSystem } from '../src/surreal'

const PAGE = 1000
const args = process.argv.slice(2)
const limitArg = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : Infinity
const truncate = args.includes('--truncate')

function reqEnv(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`Missing required env: ${name}`)
  return v
}

interface SupaCard {
  id: string; user_id: string; type: string
  title: string | null; content: string | null; url: string | null; image_url: string | null
  tags: string[] | null; metadata: Record<string, unknown> | null; embedding: number[] | null
  created_at: string; updated_at: string; deleted_at: string | null; archived_at: string | null
}

async function fetchPage(base: string, key: string, offset: number, limit: number): Promise<SupaCard[]> {
  const url = `${base}/rest/v1/cards?select=*&order=created_at.asc&limit=${limit}&offset=${offset}`
  const res = await fetch(url, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`)
  return res.json() as Promise<SupaCard[]>
}

function toRow(c: SupaCard) {
  // Null option<> fields must be OMITTED (Surreal rejects NULL on option<string>),
  // so `IS NONE` filters treat imported rows as active. embedding is re-generated
  // later by the worker, so it's skipped here.
  const row: Record<string, unknown> = {
    id: new RecordId('card', c.id),
    user_id: c.user_id, type: c.type,
    tags: c.tags ?? [], metadata: c.metadata ?? {},
    // Imported corpus is already titled/tagged — mark it 'done' so the boot
    // sweep doesn't re-enrich ~3k existing cards.
    enrichment_status: 'done',
    created_at: new Date(c.created_at), updated_at: new Date(c.updated_at)
  }
  if (c.title != null) row.title = c.title
  if (c.content != null) row.content = c.content
  if (c.url != null) row.url = c.url
  if (c.image_url != null) row.image_url = c.image_url
  if (c.deleted_at) row.deleted_at = new Date(c.deleted_at)
  if (c.archived_at) row.archived_at = new Date(c.archived_at)
  return row
}

async function main() {
  const base = reqEnv('SUPABASE_URL')
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || reqEnv('SUPABASE_ANON_KEY')
  const db = await dbSystem()
  console.log(`[surreal] connected → ${process.env.SURREAL_NS}/${process.env.SURREAL_DB}`)

  if (truncate) { await db.query('DELETE card'); console.log('[surreal] truncated card table') }

  let offset = 0, imported = 0
  while (imported < limitArg) {
    const want = Math.min(PAGE, limitArg - imported)
    const page = await fetchPage(base, key, offset, want)
    if (page.length === 0) break
    await db.query('INSERT INTO card $rows', { rows: page.map(toRow) })
    imported += page.length; offset += page.length
    console.log(`[import] +${page.length} (total ${imported})`)
    if (page.length < want) break
  }

  const [{ count } = { count: 0 }] = (await db.query<[{ count: number }[]]>('SELECT count() FROM card GROUP ALL'))[0]
  console.log(`[surreal] card count after: ${count ?? 0} (imported ${imported})`)
  await db.close()
}

main().catch((e) => { console.error('[import] FAILED:', e); process.exit(1) })

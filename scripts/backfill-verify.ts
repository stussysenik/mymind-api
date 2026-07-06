// Phase 1.6 / 5.3 verification (bun run, self-controlled exit): seed a corpus with
// planted duplicate groups and semantically-related notes, run the REAL
// backfill-semantics.ts against an ephemeral SurrealDB, and assert the fold truth
// and semantic edges — plus idempotency (a second run changes nothing).

import { Surreal, RecordId } from 'surrealdb'
import { dupeKey } from '../src/dedupe'

const PORT = 8124
const HTTP = `http://127.0.0.1:${PORT}`
const WS = `ws://127.0.0.1:${PORT}/rpc`
const NS = 'mymind'
const DB = 'mymind'

let failures = 0
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

const proc = Bun.spawn(
  ['surreal', 'start', '--user', 'root', '--pass', 'root', '--bind', `127.0.0.1:${PORT}`, 'memory'],
  { stdout: 'ignore', stderr: 'ignore' }
)
try {
  // Wait for readiness.
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${HTTP}/health`)).ok) break } catch { /* not up */ }
    await Bun.sleep(100)
  }
  // Import schema (strip SURREAL_TOKEN so --user is accepted).
  const importEnv = { ...process.env }; delete importEnv.SURREAL_TOKEN
  const imp = Bun.spawnSync(
    ['surreal', 'import', '--endpoint', HTTP, '--ns', NS, '--db', DB, '--user', 'root', '--pass', 'root', 'src/schema.surql'],
    { env: importEnv }
  )
  if (imp.exitCode !== 0) throw new Error('schema import failed')

  // Sign up a user and seed cards as them (so user_id/permissions are real).
  const db = new Surreal()
  await db.connect(WS, { namespace: NS, database: DB })
  const tokens = await db.signup({ namespace: NS, database: DB, access: 'account', variables: { email: 'seed@test.local', pass: 'pw-123456' } })
  await db.authenticate(tokens.access)

  async function make(c: Record<string, unknown>): Promise<string> {
    const res = await db.query<[Array<{ id: RecordId }>]>('CREATE card CONTENT $c', { c })
    return String(res[0]![0]!.id.id)
  }

  // Planted ×5 URL group — every variant must normalize to one dupe_key.
  for (const url of [
    'https://example.com/bauhaus',
    'https://www.example.com/bauhaus/',
    'https://example.com/bauhaus?utm_source=x',
    'https://example.com/bauhaus#top',
    'http://example.com/bauhaus?fbclid=z',
  ]) await make({ type: 'article', url })

  // Planted ×3 note group — same content, whitespace/case variants.
  for (const content of ['Dieter Rams: ten principles', 'dieter rams: ten principles', '  Dieter   Rams: ten principles  '])
    await make({ type: 'note', content })

  // Semantically-related notes (should link) + an off-topic one (should not).
  const noteA = await make({ type: 'note', content: 'Bauhaus poster design, modernist typography and grid layout' })
  const noteB = await make({ type: 'note', content: 'The Bauhaus was a German modernist art and design school in Weimar' })
  await make({ type: 'note', content: 'Chocolate chip cookie recipe with butter and brown sugar' })

  // Filler unique cards to push the corpus past 20.
  for (let i = 0; i < 15; i++) await make({ type: 'article', url: `https://unique-site-${i}.example.org/page` })

  await db.close()

  // Run the ACTUAL backfill script as a subprocess against this DB.
  const runEnv: Record<string, string | undefined> = { ...process.env, SURREAL_URL: WS, SURREAL_NS: NS, SURREAL_DB: DB, SURREAL_USER: 'root', SURREAL_PASS: 'root' }
  delete runEnv.SURREAL_TOKEN
  async function backfill(): Promise<string> {
    const p = Bun.spawn(['bun', 'run', 'scripts/backfill-semantics.ts'], { env: runEnv, stdout: 'pipe', stderr: 'pipe' })
    const out = await new Response(p.stdout).text()
    const err = await new Response(p.stderr).text()
    await p.exited
    if (p.exitCode !== 0) throw new Error(`backfill exited ${p.exitCode}\n${err}`)
    return out.trim()
  }
  console.log('run 1:', await backfill())

  // Re-connect as root to inspect.
  const root = new Surreal()
  await root.connect(WS, { namespace: NS, database: DB, authentication: { username: 'root', password: 'root' } })
  const one = async <T,>(q: string, vars: Record<string, unknown> = {}): Promise<T> =>
    ((await root.query<[T[]]>(q, vars))[0]?.[0]) as T

  const total = await one<{ count: number }>('SELECT count() FROM card WHERE deleted_at IS NONE GROUP ALL')
  const unique = await one<{ count: number }>('SELECT count() FROM card WHERE deleted_at IS NONE AND archived_at IS NONE AND duplicate_of IS NONE GROUP ALL')
  check('total active cards = 26', total?.count === 26, `got ${total?.count}`)
  check('unique canonicals = 20', unique?.count === 20, `got ${unique?.count}`)

  const bauhausKey = dupeKey({ url: 'https://example.com/bauhaus' })!
  const raw = await one<{ count: number }>('SELECT count() FROM card WHERE dupe_key = $k GROUP ALL', { k: bauhausKey })
  const canon = await root.query<[Array<{ dupe_count: number }>]>(
    'SELECT dupe_count FROM card WHERE dupe_key = $k AND duplicate_of IS NONE', { k: bauhausKey })
  check('×5 group folds to one canonical', (canon[0]?.length ?? 0) === 1, `${canon[0]?.length} canonicals`)
  check('canonical dupe_count = 5', canon[0]?.[0]?.dupe_count === 5, `got ${canon[0]?.[0]?.dupe_count}`)
  check('fold=0 view still shows all 5', raw?.count === 5, `got ${raw?.count}`)

  const edgeCount = await one<{ count: number }>("SELECT count() FROM related WHERE kind = 'semantic' GROUP ALL")
  check('semantic edges materialized', (edgeCount?.count ?? 0) > 0, `${edgeCount?.count} edges`)
  const ab = await root.query<[Array<unknown>]>(
    "SELECT id FROM related WHERE kind = 'semantic' AND ((in = $a AND out = $b) OR (in = $b AND out = $a))",
    { a: new RecordId('card', noteA), b: new RecordId('card', noteB) })
  check('semantically-related notes are linked', (ab[0]?.length ?? 0) >= 1, `${ab[0]?.length} A↔B edges`)

  await root.close()

  // Idempotency: a second run must not change the fold or edge totals.
  console.log('run 2:', await backfill())
  const root2 = new Surreal()
  await root2.connect(WS, { namespace: NS, database: DB, authentication: { username: 'root', password: 'root' } })
  const unique2 = (await root2.query<[Array<{ count: number }>]>('SELECT count() FROM card WHERE deleted_at IS NONE AND archived_at IS NONE AND duplicate_of IS NONE GROUP ALL'))[0]?.[0]?.count
  const edges2 = (await root2.query<[Array<{ count: number }>]>("SELECT count() FROM related WHERE kind = 'semantic' GROUP ALL"))[0]?.[0]?.count
  check('idempotent: unique count unchanged', unique2 === unique?.count, `${unique2} vs ${unique?.count}`)
  check('idempotent: edge count unchanged', edges2 === edgeCount?.count, `${edges2} vs ${edgeCount?.count}`)
  await root2.close()
} finally {
  proc.kill()
}

console.log(failures === 0 ? '\nPASS' : `\nFAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)

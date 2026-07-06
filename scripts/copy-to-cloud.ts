// Batched local -> Surreal Cloud loader.
//
// Surreal Cloud's HTTP gateway resets `surreal import` on large single-request
// dumps (Envoy timeout), so we stream the corpus over the WebSocket RPC in small
// batches instead — each write is a fast, independent request the proxy accepts.
// Types (RecordId links, datetimes, nested metadata) round-trip natively via the
// SDK, so no SurrealQL text parsing.
//
//   CLOUD_URL='wss://<id>.surreal.cloud/rpc' \
//   CLOUD_USER=mymind_svc CLOUD_PASS=... \
//   bun run scripts/copy-to-cloud.ts
//
// Idempotent: clears each destination table's rows (schema preserved) before
// copying. Source defaults to the local self-host.

import { Surreal } from 'surrealdb'

const SRC_URL = process.env.SRC_URL ?? 'ws://127.0.0.1:8000/rpc'
const NS = 'mymind'
const DB = 'mymind'
const BATCH = 200

// tagged/related/space are empty in the corpus; card carries its own `tags` array,
// and the `tag` table is the enrichment taxonomy consumed by the graph.
const TABLES = ['user', 'card', 'tag'] as const

function reqEnv(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`Missing required env: ${name}`)
  return v
}

async function connectSrc(): Promise<Surreal> {
  const db = new Surreal()
  await db.connect(SRC_URL, {
    namespace: NS,
    database: DB,
    authentication: { username: process.env.SRC_USER ?? 'root', password: process.env.SRC_PASS ?? 'root' },
  })
  return db
}

async function connectDst(): Promise<Surreal> {
  const db = new Surreal()
  await db.connect(reqEnv('CLOUD_URL'), { namespace: NS, database: DB })
  // Database-scoped user signin (Cloud rejects root user/pass).
  await db.signin({
    namespace: NS,
    database: DB,
    username: reqEnv('CLOUD_USER'),
    password: reqEnv('CLOUD_PASS'),
  })
  return db
}

async function main() {
  const src = await connectSrc()
  const dst = await connectDst()
  console.log(`src ${SRC_URL}  ->  dst ${process.env.CLOUD_URL}`)

  // The `tag` taxonomy lives outside schema.surql — define it on the destination
  // (idempotent) so the UNIQUE name index and edge type exist before we load.
  await dst.query(`
    DEFINE TABLE OVERWRITE tag SCHEMALESS;
    DEFINE FIELD OVERWRITE name ON tag TYPE string;
    DEFINE INDEX OVERWRITE tag_name ON tag FIELDS name UNIQUE;
    DEFINE TABLE OVERWRITE tagged SCHEMAFULL TYPE RELATION IN card OUT tag;
  `)

  for (const table of TABLES) {
    // NB: this SDK build's select()/insert() shorthands misbehave on bare table
    // names — use explicit queries for both read and write.
    const [rows] = await src.query<[Record<string, unknown>[]]>(`SELECT * FROM ${table}`)
    // Clear destination rows only (keep table definition + permissions + access).
    await dst.query(`DELETE ${table};`)

    let done = 0
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH)
      await dst.query(`INSERT INTO ${table} $rows`, { rows: chunk })
      done += chunk.length
      process.stdout.write(`\r  ${table}: ${done}/${rows.length}`)
    }
    console.log(`\r  ${table}: ${done}/${rows.length} ✓`)
  }

  // Verify.
  const [cards] = await dst.query<[{ count: number }[]]>('SELECT count() FROM card GROUP ALL')
  const [users] = await dst.query<[{ count: number }[]]>('SELECT count() FROM user GROUP ALL')
  const [tags] = await dst.query<[{ count: number }[]]>('SELECT count() FROM tag GROUP ALL')
  console.log(`cloud now: card=${cards[0]?.count ?? 0} user=${users[0]?.count ?? 0} tag=${tags[0]?.count ?? 0}`)

  await src.close()
  await dst.close()
}

main().catch((e) => {
  console.error('\ncopy failed:', e)
  process.exit(1)
})

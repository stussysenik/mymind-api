import { Surreal } from 'surrealdb'

// SurrealDB connection seam. Fully env-driven — identical code against a local
// self-host (ws://127.0.0.1:8000/rpc) and Surreal Cloud (wss://….surreal.cloud/rpc);
// only the URL + auth differ. This is the ONLY place in the constellation that
// holds a database handle.

const URL = process.env.SURREAL_URL ?? 'ws://127.0.0.1:8000/rpc'
const NS = process.env.SURREAL_NS ?? 'mymind'
const DB = process.env.SURREAL_DB ?? 'mymind'

// Per-request connection authenticated AS THE CALLING USER. Every query then
// runs under SurrealDB's native record-level permissions (see schema.surql
// DEFINE ACCESS), so scoping is enforced by the database, not by hand-written
// `WHERE user_id = …` filters. The API carries no ambient god rights here.
export async function dbForToken(token: string): Promise<Surreal> {
  const db = new Surreal()
  await db.connect(URL, { namespace: NS, database: DB })
  await db.authenticate(token)
  return db
}

// System connection — root/system rights. ONLY for migrations and the one-time
// Supabase import. Never reachable from an HTTP handler.
export async function dbSystem(): Promise<Surreal> {
  const db = new Surreal()
  await db.connect(URL, {
    namespace: NS,
    database: DB,
    authentication: process.env.SURREAL_TOKEN
      ? process.env.SURREAL_TOKEN
      : { username: process.env.SURREAL_USER ?? 'root', password: process.env.SURREAL_PASS ?? 'root' }
  })
  return db
}

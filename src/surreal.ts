import { Surreal } from 'surrealdb'

// SurrealDB connection seam. Fully env-driven — identical code against a local
// self-host (ws://127.0.0.1:8000/rpc) and Surreal Cloud (wss://….surreal.cloud/rpc);
// only the URL + auth differ. This is the ONLY place in the constellation that
// holds a database handle.

const URL = process.env.SURREAL_URL ?? 'ws://127.0.0.1:8000/rpc'
const NS = process.env.SURREAL_NS ?? 'mymind'
const DB = process.env.SURREAL_DB ?? 'mymind'

// Auth-renewal margin, PER TOKEN LIFETIME — this is the crux the SDK's single knob
// can't handle. The SDK schedules a re-auth `setTimeout` at `exp − expiryMargin`,
// and Node/Bun clamp any delay past the 32-bit ceiling (2^31 ms ≈ 24.8 days) down
// to 1 ms — which fires the renewal immediately, which re-auths and reschedules, a
// tight re-auth storm that pegs the event loop and (the real damage) starves the
// in-process ONNX embedder so cards settle `enrichment_status='done'` with NO
// vector. The margin must therefore be chosen against EACH handle's token life:
//
//   • Account tokens live 30d (schema.surql). delay = 30d − margin; to stay under
//     the 32-bit ceiling the margin must exceed ~5.14d, so we use 10d (delay ≈ 20d,
//     ~1.73e9 ms, safe). Per-request handles close in ms (src/auth.ts) so this timer
//     is usually cleared before it fires — but any HELD user handle (tests, batch
//     tooling) needs it, and bun test surfaces the overflow warning without it.
//   • The system handle signs in as ROOT, which mints a ~1h token (verified on the
//     box). A 10d margin there would floor the delay to renew AT expiry; 60s renews
//     a safe hair early. So it gets its own small margin.
//
// A single expiryMargin cannot satisfy both (30d needs >5.14d, 1h needs <1h), hence
// the split. Token lifetimes themselves are untouched.
export const USER_RENEW_MARGIN_S = 10 * 24 * 60 * 60 // 10d — keeps a 30d-token renewal < 2^31 ms
const SYS_RENEW_MARGIN_S = 60 // 1h root token → renew ~60s before expiry

// Client-side query timeout for the long-lived SYSTEM handle. A dead or starved WS
// socket leaves `query` awaiting forever — the SDK has no client-side timeout, so a
// socket that drops mid-job (a multi-hour CPU-bound backfill can starve the handle's
// keep-alive until it dies) turns the next query into a permanent hang, not an error.
// Racing every system query against this turns a dead socket into a rejection the
// caller can recover from (reconnect + requeue — see the enrichment queue). Server-
// side `TIMEOUT` clauses can't help: a dead socket never delivers the query, so only
// a client timer fires.
export const SYS_QUERY_TIMEOUT_MS = Number(process.env.SURREAL_QUERY_TIMEOUT_MS ?? 30_000)

export function withQueryTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      const t = setTimeout(() => reject(new Error(`surreal query exceeded ${SYS_QUERY_TIMEOUT_MS}ms`)), SYS_QUERY_TIMEOUT_MS)
      // Don't let the guard timer keep the process alive on its own.
      ;(t as unknown as { unref?: () => void }).unref?.()
    }),
  ])
}

// Per-request connection authenticated AS THE CALLING USER. Every query then
// runs under SurrealDB's native record-level permissions (see schema.surql
// DEFINE ACCESS), so scoping is enforced by the database, not by hand-written
// `WHERE user_id = …` filters. The API carries no ambient god rights here.
export async function dbForToken(token: string): Promise<Surreal> {
  const db = new Surreal()
  await db.connect(URL, { namespace: NS, database: DB, expiryMargin: USER_RENEW_MARGIN_S })
  await db.authenticate(token)
  return db
}

// Unauthenticated connection — no identity attached. ONLY for the auth routes
// (signup/signin), which call Surreal's `account` access method to MINT a token;
// it carries no rights of its own, so it can read/write nothing until a token exists.
// The token it mints is a 30d account token, so it takes the user margin.
export async function dbAnon(): Promise<Surreal> {
  const db = new Surreal()
  await db.connect(URL, { namespace: NS, database: DB, expiryMargin: USER_RENEW_MARGIN_S })
  return db
}

// System connection — root/system rights. ONLY for migrations, the one-time
// Supabase import, background enrichment writes, and the backup mirror. Never
// reachable from an authenticated HTTP handler. Root sign-in mints a ~1h token, so
// this handle takes the small system margin (a 10d margin would renew at expiry).
export async function dbSystem(): Promise<Surreal> {
  const db = new Surreal()
  await db.connect(URL, {
    namespace: NS,
    database: DB,
    expiryMargin: SYS_RENEW_MARGIN_S,
    authentication: process.env.SURREAL_TOKEN
      ? process.env.SURREAL_TOKEN
      : { username: process.env.SURREAL_USER ?? 'root', password: process.env.SURREAL_PASS ?? 'root' }
  })
  return db
}

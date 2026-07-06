// Test helpers over the ephemeral SurrealDB started in setup.ts. Each `newUser()`
// signs up a fresh account and returns a connection authenticated as it, so tests
// are isolated by the same record-level permissions that scope the real API.

import { RecordId, type Surreal, Surreal as SurrealClient } from 'surrealdb'
import { bareId } from '../serialize'
import { USER_RENEW_MARGIN_S } from '../surreal'

const NS = 'mymind'
const DB = 'mymind'
let counter = 0

/** A fresh account: an authenticated connection plus its JWT (for `app.handle`). */
export async function newSession(): Promise<{ db: Surreal; token: string }> {
  const db = new SurrealClient()
  // Same 30d-token renewal margin as the real user seam — a held test handle would
  // otherwise trip the SDK's 32-bit setTimeout overflow (see src/surreal.ts).
  await db.connect(process.env.SURREAL_URL!, { namespace: NS, database: DB, expiryMargin: USER_RENEW_MARGIN_S })
  const email = `user${++counter}@test.local`
  const tokens = await db.signup({
    namespace: NS, database: DB, access: 'account',
    variables: { email, pass: 'pw-123456' },
  })
  await db.authenticate(tokens.access)
  return { db, token: tokens.access }
}

export async function newUser(): Promise<Surreal> {
  return (await newSession()).db
}

export interface SeedCard {
  type?: string
  url?: string | null
  title?: string | null
  content?: string | null
  dupe_key?: string | null
  embedding?: number[] | null
  created_at?: Date | string
  archived_at?: Date | string | null
  deleted_at?: Date | string | null
}

/** Create a card directly (bypassing enrichment) and return its bare id. */
export async function seedCard(db: Surreal, c: SeedCard): Promise<string> {
  const content: Record<string, unknown> = { type: c.type ?? 'note' }
  for (const k of ['url', 'title', 'content', 'dupe_key', 'embedding'] as const) {
    if (c[k] != null) content[k] = c[k]
  }
  if (c.created_at) content.created_at = c.created_at
  if (c.archived_at) content.archived_at = c.archived_at
  if (c.deleted_at) content.deleted_at = c.deleted_at
  const res = await db.query<[Array<{ id: RecordId }>]>('CREATE card CONTENT $content', { content })
  return bareId(res[0]![0]!.id)
}

/** Fetch one card's fold state by bare id. */
export async function getCard(db: Surreal, id: string): Promise<{
  duplicate_of: string | null
  dupe_count: number
  archived_at: string | null
  deleted_at: string | null
} | null> {
  const res = await db.query<[Array<Record<string, unknown>>]>(
    'SELECT duplicate_of, dupe_count, archived_at, deleted_at FROM type::record(string::concat("card:", $id))',
    { id }
  )
  const row = res[0]?.[0]
  if (!row) return null
  return {
    duplicate_of: row.duplicate_of != null ? bareId(row.duplicate_of) : null,
    dupe_count: typeof row.dupe_count === 'number' ? row.dupe_count : 1,
    archived_at: row.archived_at != null ? String(row.archived_at) : null,
    deleted_at: row.deleted_at != null ? String(row.deleted_at) : null,
  }
}

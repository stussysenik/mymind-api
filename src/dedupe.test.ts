import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Surreal } from 'surrealdb'
import { dupeKey, foldGroup } from './dedupe'
import { newUser, seedCard, getCard } from './test/harness'

// ── 1.1 dupeKey — pure identity normalization (design D2) ────────────────────
describe('dupeKey', () => {
  test('drops tracking params (utm_*, ref, fbclid, gclid, igshid)', () => {
    const clean = dupeKey({ url: 'https://example.com/post' })
    expect(dupeKey({ url: 'https://example.com/post?utm_source=x&utm_campaign=y' })).toBe(clean!)
    expect(dupeKey({ url: 'https://example.com/post?fbclid=abc&ref=twitter&gclid=z&igshid=q' })).toBe(clean!)
  })

  test('strips www and protocol, drops trailing slash and fragment', () => {
    const k = dupeKey({ url: 'https://example.com/a' })
    expect(dupeKey({ url: 'http://www.example.com/a/' })).toBe(k!)
    expect(dupeKey({ url: 'https://example.com/a#section' })).toBe(k!)
    expect(k).toBe('url:example.com/a')
  })

  test('keeps meaningful query params, order-stable', () => {
    expect(dupeKey({ url: 'https://x.io/s?b=2&a=1' })).toBe(dupeKey({ url: 'https://x.io/s?a=1&b=2' })!)
    expect(dupeKey({ url: 'https://x.io/s?a=1&b=2' })).toBe('url:x.io/s?a=1&b=2')
  })

  test('root path normalizes to bare host', () => {
    expect(dupeKey({ url: 'https://example.com/' })).toBe('url:example.com')
    expect(dupeKey({ url: 'https://example.com' })).toBe('url:example.com')
  })

  test('notes hash on whitespace-collapsed, lowercased content', () => {
    const a = dupeKey({ content: 'Hello   World\n' })
    const b = dupeKey({ content: 'hello world' })
    expect(a).toBe(b!)
    expect(a!.startsWith('note:')).toBe(true)
  })

  test('falls back to title when content is empty', () => {
    expect(dupeKey({ content: '', title: 'My Note' })).toBe(dupeKey({ title: 'my note' })!)
  })

  test('identity-less card (no url, no text) → null (never folds)', () => {
    expect(dupeKey({})).toBeNull()
    expect(dupeKey({ content: '   ', title: '' })).toBeNull()
  })

  test('url and note keyspaces do not collide', () => {
    expect(dupeKey({ url: 'https://example.com' })!.startsWith('url:')).toBe(true)
    expect(dupeKey({ content: 'example.com' })!.startsWith('note:')).toBe(true)
  })
})

// ── 1.3 foldGroup — newest-active-canonical election ─────────────────────────
describe('foldGroup', () => {
  let db: Surreal
  beforeAll(async () => { db = await newUser() })
  afterAll(async () => { await db.close() })

  const KEY = 'url:folded.example.com/x'
  const at = (iso: string) => new Date(iso)

  test('new duplicate becomes canonical; prior member points at it', async () => {
    const older = await seedCard(db, { url: 'https://folded.example.com/x', dupe_key: KEY, created_at: at('2026-01-01T00:00:00Z') })
    const newer = await seedCard(db, { url: 'https://folded.example.com/x', dupe_key: KEY, created_at: at('2026-02-01T00:00:00Z') })
    await foldGroup(db, KEY)

    expect((await getCard(db, newer))!.duplicate_of).toBeNull()
    expect((await getCard(db, newer))!.dupe_count).toBe(2)
    expect((await getCard(db, older))!.duplicate_of).toBe(newer)
  })

  test('archiving the canonical re-elects the next newest active', async () => {
    const key = 'url:reelect.example.com'
    const a = await seedCard(db, { url: 'https://reelect.example.com', dupe_key: key, created_at: at('2026-01-01T00:00:00Z') })
    const b = await seedCard(db, { url: 'https://reelect.example.com', dupe_key: key, created_at: at('2026-03-01T00:00:00Z') })
    await foldGroup(db, key)
    expect((await getCard(db, b))!.duplicate_of).toBeNull() // b canonical (newest)

    // Archive b → it leaves the active set; a must be re-elected and b unfolded.
    await db.query('UPDATE type::record(string::concat("card:", $id)) SET archived_at = time::now()', { id: b })
    await foldGroup(db, key)

    expect((await getCard(db, a))!.duplicate_of).toBeNull()
    expect((await getCard(db, a))!.dupe_count).toBe(1)
    const bAfter = (await getCard(db, b))!
    expect(bAfter.duplicate_of).toBeNull() // archived card renders raw, unfolded
    expect(bAfter.dupe_count).toBe(1)
  })

  test('single member → dupe_count 1, duplicate_of NONE', async () => {
    const key = 'url:solo.example.com'
    const solo = await seedCard(db, { url: 'https://solo.example.com', dupe_key: key })
    await foldGroup(db, key)
    const c = (await getCard(db, solo))!
    expect(c.duplicate_of).toBeNull()
    expect(c.dupe_count).toBe(1)
  })
})

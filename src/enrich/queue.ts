// In-process enrichment queue. Replaces the Nuxt prototype's Temporal worker:
// for a single long-running Bun service whose enrichment is two idempotent HTTP
// calls (scrape + NIM), a concurrency-capped in-memory queue plus a persisted
// `enrichment_status` is the right-sized amount of durability — crash recovery
// without a workflow engine (see openspec design.md).
//
// Writes go through the SYSTEM connection: enrichment runs AFTER the request, so
// the caller's user-scoped connection is already closed. The card already carries
// `user_id`, so a system-level UPDATE is correct and stays off the request path.

import { RecordId, type Surreal } from 'surrealdb'
import { dbSystem, withQueryTimeout } from '../surreal'
import { bareId } from '../serialize'
import { scrapeOpenGraph, verifyImage, domainOf } from './scrape'
import { enrichCard, type EnrichInput } from './llm'
import { embed, embeddingText } from '../embed'
import { refreshSemanticEdges } from '../semantic'

export interface EnrichJob extends EnrichInput {
  id: string // bare card uuid (no `card:` prefix)
}

const CONCURRENCY = Number(process.env.ENRICH_CONCURRENCY ?? 3)

const queue: EnrichJob[] = []
let active = 0
let sys: Surreal | null = null

// One reused system connection for the worker — opened lazily on first job. Every
// query on it is wrapped with a client-side timeout: if a long CPU-bound stretch
// starves the WS keep-alive until the socket dies, a query would otherwise hang
// forever (the SDK has no client timeout). On timeout we drop the handle so the next
// job reconnects, and the enrichment pipeline (idempotent) simply retries. The wrap
// also covers queries the semantic/dedupe helpers run on this same handle.
async function system(): Promise<Surreal> {
  if (!sys) {
    const db = await dbSystem()
    const raw = db.query.bind(db)
    db.query = ((sql: string, vars?: Record<string, unknown>) =>
      withQueryTimeout(raw(sql, vars)).catch((err) => {
        if (sys === db) sys = null // drop the (possibly dead) socket; next call reconnects
        throw err
      })) as typeof db.query
    sys = db
  }
  return sys
}

export function enqueueEnrichment(job: EnrichJob): void {
  queue.push(job)
  pump()
}

function pump(): void {
  while (active < CONCURRENCY && queue.length > 0) {
    const job = queue.shift()!
    active++
    runJob(job).finally(() => { active--; pump() })
  }
}

async function runJob(job: EnrichJob): Promise<void> {
  const db = await system()
  const id = new RecordId('card', job.id)
  try {
    const scraped = job.url ? await scrapeOpenGraph(job.url) : null
    const enriched = await enrichCard({
      url: job.url,
      type: job.type,
      title: job.title ?? scraped?.title ?? null,
      text: job.text ?? scraped?.description ?? null,
    })
    const content = enriched.summary || scraped?.description || job.text || null

    // Verify scraped image URL, or verification of the job URL itself if type is image
    let verifiedImageUrl: string | null = null
    if (scraped?.image) {
      if (await verifyImage(scraped.image)) {
        verifiedImageUrl = scraped.image
      }
    } else if (job.type === 'image' && job.url) {
      if (await verifyImage(job.url)) {
        verifiedImageUrl = job.url
      }
    }

    // Extract metadata
    const metadata: Record<string, string | number> = {}
    if (scraped) {
      if (scraped.domain) metadata.domain = scraped.domain
      if (scraped.favicon) metadata.favicon = scraped.favicon
      if (scraped.siteName) metadata.site_name = scraped.siteName
      // Only trust dims for the image we actually verified — they let the card
      // reserve space via aspect-ratio (no masonry reflow on load).
      if (verifiedImageUrl === scraped.image && scraped.imageWidth && scraped.imageHeight) {
        metadata.image_width = scraped.imageWidth
        metadata.image_height = scraped.imageHeight
      }
    }
    if (!metadata.domain && job.url) {
      const d = domainOf(job.url)
      if (d) metadata.domain = d
    }
    if (!metadata.favicon && job.url) {
      try {
        const u = new URL(job.url)
        metadata.favicon = `${u.origin}/favicon.ico`
      } catch {}
    }

    // Embedding: settle is the point the card's text is final, so compute its
    // vector here from the same canonical projection backfill/edit use (D1).
    const vector = await embed([
      embeddingText({ title: enriched.title, content, tags: enriched.tags, url: job.url, metadata }),
    ])

    const vars: Record<string, unknown> = { id, title: enriched.title, tags: enriched.tags }
    let setContent = ''
    if (content !== null) { vars.content = content; setContent = ', content = $content' }
    let setImage = ''
    if (verifiedImageUrl) { vars.image_url = verifiedImageUrl; setImage = ', image_url = $image_url' }
    let setMetadata = ''
    if (Object.keys(metadata).length > 0) { vars.metadata = metadata; setMetadata = ', metadata = $metadata' }
    let setEmbedding = ''
    if (vector[0]) { vars.embedding = vector[0]; setEmbedding = ', embedding = $embedding' }

    await db.query(
      `UPDATE $id SET title = $title, tags = $tags${setContent}${setImage}${setMetadata}${setEmbedding},
       enrichment_status = 'done', updated_at = time::now()`,
      vars
    )

    // Materialize this card's semantic edges from the fresh vector (D4). Scoped to
    // the card's owner since this runs on the permission-bypassing system connection.
    if (vector[0]) await linkSemantic(db, id, vector[0])
  } catch (err) {
    // Mark failed (not retried automatically) so the boot sweep can surface it;
    // the pipeline is idempotent, so a manual requeue is always safe. Log the
    // cause — a silent catch here once hid a schema-coercion bug for every
    // description-less card.
    console.error(`enrichment failed for card:${job.id}:`, err instanceof Error ? err.message : err)
    await db.query(`UPDATE $id SET enrichment_status = 'failed', updated_at = time::now()`, { id })
      .catch(() => {})
  }
}

// Refresh a card's semantic edges, looking up its owner + dupe_key first so the
// KNN is scoped to that user and its own group is excluded. The owner is passed
// AS STORED — `user_id` is `record<user> | string`, and stripping a record to its
// bare string makes the KNN's `user_id = $owner` match nothing (string never
// equals record), which silently wrote zero edges for every native-signup user.
async function linkSemantic(db: Surreal, id: RecordId, vector: number[]): Promise<void> {
  const res = await db.query<[Array<{ user_id: string | RecordId; dupe_key?: string | null }>]>(
    'SELECT user_id, dupe_key FROM $id', { id }
  )
  const row = res[0]?.[0]
  if (!row) return
  await refreshSemanticEdges(db, id, vector, row.user_id, row.dupe_key ?? null)
}

// Recompute one card's embedding + semantic edges from its CURRENT text — used by
// PATCH (title/content/tags change) as fire-and-forget, so the edit returns fast.
// Runs on the system connection like all enrichment writes.
export async function reembedCard(bareCardId: string): Promise<void> {
  const db = await system()
  const id = new RecordId('card', bareCardId)
  const res = await db.query<[Array<{ title?: string | null; content?: string | null; tags?: string[]; url?: string | null; metadata?: Record<string, unknown> }>]>(
    'SELECT title, content, tags, url, metadata FROM $id', { id }
  )
  const c = res[0]?.[0]
  if (!c) return
  const [vector] = await embed([embeddingText(c)])
  if (!vector) return
  await db.query('UPDATE $id SET embedding = $embedding', { id, embedding: vector })
  await linkSemantic(db, id, vector)
}

/** Fire-and-forget re-embed (non-blocking); logs failures like the enrich path. */
export function enqueueReembed(bareCardId: string): void {
  reembedCard(bareCardId).catch((e) =>
    console.error(`re-embed failed for card:${bareCardId}:`, e instanceof Error ? e.message : e))
}

// Crash recovery: on boot, requeue every card left mid-enrichment.
export async function sweepPending(): Promise<number> {
  const db = await system()
  const res = await db.query<[Array<{ id: RecordId; url: string | null; title: string | null; content: string | null; type: string }>]>(
    `SELECT id, url, title, content, type FROM card
     WHERE enrichment_status = 'pending' AND deleted_at IS NONE`
  )
  const rows = res[0] ?? []
  for (const r of rows) {
    enqueueEnrichment({ id: bareId(r.id), url: r.url, title: r.title, text: r.content, type: r.type })
  }
  return rows.length
}

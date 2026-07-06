// In-process text embeddings — the vector half of the semantic substrate.
//
// bge-small-en-v1.5 (384-dim) runs inside this Bun process via fastembed's ONNX
// runtime. This is deliberate (design D1): Cerebras has NO embeddings endpoint
// (POST /v1/embeddings → 404, verified), and the NIM key is absent in local dev,
// so a network embedder would block every keystroke-search offline. A local model
// means zero external providers/keys/billing and ONE code path for backfill,
// per-capture, and per-query embedding.
//
// Every vector is L2-normalized here at the boundary, so:
//   • the unit-norm invariant holds by construction,
//   • cosine similarity reduces to a dot product, and
//   • SurrealDB's `HNSW … DIST COSINE` index is well-posed on stored vectors.

import { EmbeddingModel, FlagEmbedding } from 'fastembed'

/** bge-small-en-v1.5 output width — the HNSW index DIMENSION must match. */
export const EMBED_DIM = 384

// Lazy singleton: the model (~130 MB) is downloaded once to `cacheDir` and held
// for the process lifetime. A single in-flight init promise dedupes concurrent
// callers (the enrichment queue embeds several cards at once on boot).
let modelPromise: Promise<FlagEmbedding> | null = null

function model(): Promise<FlagEmbedding> {
  if (!modelPromise) {
    modelPromise = FlagEmbedding.init({
      model: EmbeddingModel.BGESmallENV15,
      maxLength: 512,
      cacheDir: process.env.FASTEMBED_CACHE ?? '.fastembed_cache',
      showDownloadProgress: process.env.FASTEMBED_PROGRESS === '1',
    })
  }
  return modelPromise
}

// Returns a PLAIN number[] even when fastembed hands back a Float32Array — the
// SurrealDB SDK encodes a typed array as CBOR bytes, which the `array<float>`
// column rejects. (A subtle bug only a DB round-trip surfaces.)
function l2normalize(v: ArrayLike<number>): number[] {
  let sum = 0
  for (let i = 0; i < v.length; i++) sum += v[i]! * v[i]!
  const norm = Math.sqrt(sum)
  const out = new Array<number>(v.length)
  for (let i = 0; i < v.length; i++) out[i] = norm === 0 ? v[i]! : v[i]! / norm
  return out
}

/** Release the native ONNX session and drop the singleton. onnxruntime-node's
 *  session destructor throws a C++ exception during Bun's abrupt process
 *  teardown (bun test would exit 133 despite all-green); releasing it explicitly
 *  while the runtime is still healthy avoids that. Safe to call when uninitialized. */
export async function disposeEmbedder(): Promise<void> {
  if (!modelPromise) return
  const m = await modelPromise.catch(() => null)
  modelPromise = null
  const session = (m as unknown as { session?: { release?: () => Promise<void> } } | null)?.session
  await session?.release?.().catch(() => {})
}

/** Embed a batch of texts → unit-length 384-dim vectors (order preserved). */
export async function embed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return []
  const m = await model()
  const out: number[][] = []
  for await (const batch of m.embed(texts, 32)) {
    for (const v of batch) out.push(l2normalize(v))
  }
  return out
}

/** Embed a single text → one unit-length 384-dim vector. */
export async function embedOne(text: string): Promise<number[]> {
  const [v] = await embed([text])
  return v ?? []
}

export interface EmbeddingTextInput {
  title?: string | null
  content?: string | null
  tags?: string[] | null
  url?: string | null
  metadata?: Record<string, unknown> | null
}

/** The canonical text projection an embedding is computed from (design D1):
 *  title · content · tags · site name · url host+path, lowercased and bounded.
 *  One definition so backfill, per-capture, and edit all embed identical text. */
export function embeddingText(card: EmbeddingTextInput): string {
  const parts: string[] = []
  if (card.title) parts.push(card.title)
  if (card.content) parts.push(card.content)
  if (card.tags?.length) parts.push(card.tags.join(' '))
  const site = card.metadata?.site_name
  if (typeof site === 'string' && site) parts.push(site)
  if (card.url) {
    try {
      const u = new URL(card.url)
      parts.push(`${u.hostname.replace(/^www\./, '')}${u.pathname}`)
    } catch { parts.push(card.url) }
  }
  return parts.join(' · ').toLowerCase().slice(0, 1500)
}

/** True cosine similarity in [-1, 1]; correct for any inputs, and equal to the
 *  dot product for the unit vectors `embed` returns. */
export function cosine(a: number[], b: number[]): number {
  let dot = 0
  let na = 0
  let nb = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    dot += a[i]! * b[i]!
    na += a[i]! * a[i]!
    nb += b[i]! * b[i]!
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  return denom === 0 ? 0 : dot / denom
}

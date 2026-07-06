// Schema-assured LLM enrichment behind an OpenAI-compatible provider chain:
// Cerebras (primary — strict json_schema constrained decoding) → NVIDIA NIM →
// deterministic heuristic. Every provider result is validated with TypeBox and
// normalized before it can reach the database; anything invalid degrades to the
// heuristic, so LLM trouble never fails a card. (Supersedes nim.ts.)

import { Type, type Static, type TSchema } from '@sinclair/typebox'
import { Value } from '@sinclair/typebox/value'

export const EnrichedSchema = Type.Object({
  title: Type.String({ description: 'Clean display title, max 80 chars' }),
  tags: Type.Array(Type.String(), { description: '3-6 lowercase topic tags' }),
  summary: Type.String({ description: '1-2 sentence summary of the content' }),
}, { additionalProperties: false })

export type Enriched = Static<typeof EnrichedSchema>

// Weave synthesis contract — a new note card composed from several existing ones.
export const WovenSchema = Type.Object({
  title: Type.String({ description: 'Title for the synthesized note, max 100 chars' }),
  content: Type.String({ description: 'A cohesive note weaving the sources together' }),
  tags: Type.Array(Type.String(), { description: '2-6 lowercase topic tags' }),
}, { additionalProperties: false })

export type Woven = Static<typeof WovenSchema>

export interface EnrichInput {
  url?: string | null
  title?: string | null
  text?: string | null
  type: string
}

interface Provider {
  name: string
  base: string
  apiKey: string
  model: string
  /** Whether the endpoint supports strict json_schema response_format. */
  structured: boolean
}

function provider(): Provider | null {
  if (process.env.CEREBRAS_API_KEY) {
    return {
      name: 'cerebras',
      base: process.env.CEREBRAS_BASE || 'https://api.cerebras.ai/v1',
      apiKey: process.env.CEREBRAS_API_KEY,
      model: process.env.CEREBRAS_MODEL || 'gemma-4-31b',
      structured: true,
    }
  }
  if (process.env.NVIDIA_NIM_API_KEY) {
    return {
      name: 'nim',
      base: process.env.NVIDIA_NIM_BASE || 'https://integrate.api.nvidia.com/v1',
      apiKey: process.env.NVIDIA_NIM_API_KEY,
      model: process.env.NVIDIA_NIM_MODEL || 'moonshotai/kimi-k2.6',
      structured: false,
    }
  }
  return null
}

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export async function callLLM(p: Provider, messages: LLMMessage[], maxTokens = 300, schema: TSchema = EnrichedSchema): Promise<string> {
  const body: Record<string, unknown> = {
    model: p.model,
    messages,
    max_tokens: maxTokens,
    temperature: 0.2,
  }
  if (p.structured) {
    body.response_format = {
      type: 'json_schema',
      json_schema: { name: 'result', strict: true, schema },
    }
  }

  const res = await fetch(`${p.base}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${p.apiKey}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`${p.name} API error ${res.status}: ${text}`)
  }
  const data = await res.json() as { choices: Array<{ message: { content: string } }> }
  return data.choices[0]?.message?.content ?? ''
}

/** Enforce the contract beyond shape: bounded title, lowercase deduped tags. */
function normalize(e: Enriched): Enriched {
  const tags = [...new Set(e.tags.map(t => t.trim().toLowerCase()).filter(Boolean))].slice(0, 6)
  return {
    title: e.title.trim().slice(0, 120),
    tags,
    summary: e.summary.trim(),
  }
}

export async function enrichCard(content: EnrichInput): Promise<Enriched> {
  // No provider configured (e.g. the credential-free demo) → local heuristic
  // enrichment, so the "AI enriches in the background" flow still visibly works.
  const p = provider()
  if (!p) return heuristicEnrich(content)

  const prompt = `You are a knowledge card enricher. Given content, extract a clean display title, 3-6 lowercase topic tags, and a 1-2 sentence summary.
Respond ONLY as JSON: {"title": "...", "tags": ["...", "..."], "summary": "..."}

Content type: ${content.type}
URL: ${content.url ?? 'none'}
Title hint: ${content.title ?? 'none'}
Text: ${content.text?.slice(0, 800) ?? 'none'}`

  try {
    const raw = await callLLM(p, [{ role: 'user', content: prompt }])
    // Structured mode returns pure JSON; free-form providers may wrap it.
    const source = p.structured ? raw : (raw.match(/\{[\s\S]*\}/)?.[0] ?? '')
    const parsed: unknown = JSON.parse(source)
    if (Value.Check(EnrichedSchema, parsed) && parsed.title) return normalize(parsed)
  }
  catch (err) {
    console.error(`enrichment via ${p.name} failed, using heuristic:`, err instanceof Error ? err.message : err)
  }
  return heuristicEnrich(content)
}

export interface WeaveSource {
  title?: string | null
  content?: string | null
  url?: string | null
  tags?: string[]
}

function normalizeWoven(w: Woven): Woven {
  const tags = [...new Set(w.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 6)
  return { title: w.title.trim().slice(0, 120), content: w.content.trim(), tags }
}

/** Synthesize several cards into ONE new note via the strict-JSON provider chain.
 *  NO heuristic fallback (design D5): throws if no provider is configured or the
 *  output is invalid, so the caller fails honestly (502) rather than inventing a card. */
export async function weaveCards(sources: WeaveSource[], intent?: string): Promise<Woven> {
  const p = provider()
  if (!p) throw new Error('no generation provider configured')

  const sourceText = sources
    .map((s, i) => `${i + 1}. ${[s.title, s.content, s.url].filter(Boolean).join(' — ') || '(untitled)'}`)
    .join('\n')
  const prompt = `You weave saved cards into ONE new note that connects them.
${intent ? `Intent: ${intent}\n` : ''}Cards:
${sourceText}

Write a cohesive note that synthesizes a genuine connection across these cards.
Respond ONLY as JSON: {"title": "...", "content": "...", "tags": ["...", "..."]}`

  const raw = await callLLM(p, [{ role: 'user', content: prompt }], 600, WovenSchema)
  const source = p.structured ? raw : (raw.match(/\{[\s\S]*\}/)?.[0] ?? '')
  const parsed: unknown = JSON.parse(source)
  if (Value.Check(WovenSchema, parsed) && parsed.title && parsed.content) return normalizeWoven(parsed)
  throw new Error('woven output failed schema validation')
}

const STOPWORDS = new Set('the a an and or but of to in on for with at by from as is are was be this that it its your you i we our http https www com html htm php'.split(' '))

/** Deterministic, dependency-free enrichment: a title from the source and tags
 *  from keyword frequency. The floor every LLM failure degrades onto. */
export function heuristicEnrich(content: EnrichInput): Enriched {
  const text = (content.text ?? '').trim()

  let title = content.title?.trim() || ''
  if (!title && content.url) {
    try {
      const u = new URL(content.url)
      const slug = u.pathname.split('/').findLast(Boolean) ?? u.hostname
      title = decodeURIComponent(slug).replace(/[-_]+/g, ' ').replace(/\.\w+$/, '').trim()
      title = title ? title.replace(/\b\w/g, c => c.toUpperCase()) : u.hostname.replace('www.', '')
    }
    catch { title = content.url }
  }
  if (!title && text) title = text.split(/[.!?\n]/)[0]!.slice(0, 80).trim()
  if (!title) title = 'Untitled'

  const freq = new Map<string, number>()
  for (const w of `${title} ${text}`.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? []) {
    if (STOPWORDS.has(w)) continue
    freq.set(w, (freq.get(w) ?? 0) + 1)
  }
  const tags = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w]) => w)
  if (content.type && content.type !== 'article' && content.type !== 'note' && !tags.includes(content.type)) {
    tags.unshift(content.type)
  }

  const summary = text ? text.slice(0, 160) + (text.length > 160 ? '…' : '') : ''
  return { title, tags: tags.slice(0, 5), summary }
}

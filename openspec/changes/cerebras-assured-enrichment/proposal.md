# Cerebras-Powered, Schema-Assured Enrichment

## Why

Enrichment currently trusts two things it never verifies: the LLM's output shape
(a loose `raw.match(/\{[\s\S]*\}/)` + `JSON.parse` cast) and the scraped `og:image`
URL (written to `image_url` sight-unseen — dead links, HTML error pages, and
1×1 tracking pixels all become "card visuals"). The clients are visual-first
(Are.na/mymind-grade content immersion): a card's image IS the product, so an
unverified image is a product defect, not a nice-to-have. Separately, the NIM key
is usually absent, so production runs the keyword-frequency heuristic — real, but
not smart. The user has a Cerebras account (`gemma-4-31b`, ~40 ms/completion,
strict `json_schema` support verified live) that should become the primary provider.

## What Changes

- **Provider seam (`enrich/llm.ts`, replaces `nim.ts`'s transport):** one
  OpenAI-compatible `callLLM` used by a provider chain — Cerebras
  (`CEREBRAS_API_KEY`, default model `gemma-4-31b`, default base
  `https://api.cerebras.ai/v1`) → NVIDIA NIM (existing envs) → deterministic
  heuristic. First configured provider wins; any provider failure falls through
  to the heuristic (never a failed card for LLM reasons).
- **Schema-enforced generation:** the Cerebras call sends
  `response_format: {type: "json_schema", strict: true}`; regardless of provider,
  the parsed result is validated with TypeBox (`Value.Check`) against the
  `Enriched` schema and normalized (tags lowercased, deduped, capped at 6,
  title capped at 120 chars). Invalid → heuristic. No unvalidated LLM output
  ever reaches the database.
- **Assured visuals (`enrich/scrape.ts` + `queue.ts`):** scrape additionally
  extracts `favicon` (link-rel parse, `/favicon.ico` fallback), `site_name`, and
  the page `domain`; a new `verifyImage()` fetches the candidate image and
  requires 2xx + `content-type: image/*` + more than ~1 KB before `image_url` is
  written — otherwise the field stays unset so clients render their typographic
  fallback instead of a broken `<img>`. Verified provenance lands in the card's
  FLEXIBLE `metadata` object: `{domain, favicon, site_name}`.
- **No schema migration:** `metadata` is already `object FLEXIBLE`; `image_url`
  semantics tighten (present ⇒ verified) without changing type.

## Impact

- Affected specs: `enrichment` (delta in this change)
- Affected code: `src/enrich/scrape.ts`, `src/enrich/nim.ts` → `src/enrich/llm.ts`,
  `src/enrich/queue.ts`, `.env.example`
- New envs (all optional): `CEREBRAS_API_KEY`, `CEREBRAS_MODEL`, `CEREBRAS_BASE`
- Clients: additive only — new `metadata` keys; existing fields unchanged

# Tasks — Cerebras-Assured Enrichment

## 1. Scrape: provenance + verified visuals

- [x] 1.1 `scrape.ts`: extract `favicon` (`<link rel="icon"|"shortcut icon"|"apple-touch-icon">`
      absolute-resolved; fallback `<origin>/favicon.ico`), `site_name` (`og:site_name`),
      `domain` (hostname sans `www.`)
- [x] 1.2 `scrape.ts`: `verifyImage(url)` — GET with 5s timeout, require 2xx +
      `content-type: image/*` + content length > 1 KB (reject tracking pixels);
      fails soft (false)

## 2. Provider seam + schema enforcement

- [x] 2.1 `llm.ts`: `callLLM` (OpenAI-compatible fetch, optional `response_format`);
      provider chain Cerebras → NIM → heuristic; `nim.ts` retired into it
- [x] 2.2 `llm.ts`: `ENRICHED_SCHEMA` (TypeBox) + `Value.Check` validation +
      normalization (lowercase/dedup/cap tags ≤ 6, title ≤ 120); invalid → heuristic
- [x] 2.3 Cerebras call sends strict `json_schema` response_format (verified live
      against `gemma-4-31b`)

## 3. Queue write

- [x] 3.1 `queue.ts`: verify scraped image before the UPDATE; only verified URLs
      reach `image_url`; direct `type=image` captures verify `job.url` itself
- [x] 3.2 `queue.ts`: SET `metadata` = `{domain, favicon, site_name}` (only keys
      that exist; never null — Surreal option coercion)

## 4. Verification

- [x] 4.1 `bun run` boots clean; capture a real URL end-to-end with
      `CEREBRAS_API_KEY` exported → card gets Cerebras tags/title/summary,
      verified `image_url`, `metadata.domain`/`favicon`
- [x] 4.2 Fallback exercised: with no keys the heuristic path still enriches
- [x] 4.3 `.env.example` documents the Cerebras envs

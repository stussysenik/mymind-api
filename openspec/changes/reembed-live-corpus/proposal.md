# Re-embed live corpus + ship CORS image (browser-shell readiness)

## Why

The repo code had outrun the live data, blocking every browser-based frontend shell
(Next/Nuxt/Redwood) from using the backend:

- **Browser shells were CORS-blocked.** `src/app.ts` adds `@elysiajs/cors`, but the
  live box ran a stale image built *before* that file existed, so `/health` returned
  **no** `Access-Control-Allow-Origin`. `CORS_ORIGINS` was already set on the box
  (`localhost:3000,5173,8080`) — the binary just ignored it.
- **The live store was schema-incompatible with the 384-dim code.** Ground-truth
  inspection (2026-07-06, overturning stale memory that said "768-dim corpus"):
  - 3252 cards (65 soft-deleted), content intact.
  - **0 embeddings** — not 768-dim, not 384-dim; no vectors at all.
  - Vector index was the stale **`card_embedding` HNSW DIMENSION 768**; repo wants
    **`card_vec` HNSW 384** (bge-small-en-v1.5).
  - `card` is `SCHEMAFULL` but was **missing** `dupe_key` / `duplicate_of` /
    `dupe_count` and the `related` edge table.
  - 96 legacy cards had `enrichment_status = NONE`, silently violating the
    `TYPE string` field — tolerated by `SELECT`, fatal on any `UPDATE`.

Net effect: a fresh build of the repo 500s on real data, so the box was pinned to a
data-compatible stale image with CORS off. Goal: migrate the live store to the 384
schema + real embeddings + duplicate folding, then ship the CORS+384 image, so a
frontend engineer can `cd` into any shell, point at the public URL, and it just works.

## What Changes

- Reconcile the live SurrealDB schema to `src/schema.surql` via a **surgical delta**
  (NOT a full re-import): add `dupe_key`/`duplicate_of`/`dupe_count` + `card_dupe_key`,
  drop `card_embedding` (768), add `card_vec` (384), define the `related` edge table.
  Deliberately **does not** touch `DEFINE ACCESS` so the 18 users' 30-day JWTs survive.
- Heal the 96 `enrichment_status = NONE` cards (+ `dupe_count`) so the corpus is
  schema-clean and writable.
- **Backfill all ~3187 active cards with 384-dim embeddings** and fold the 118 real
  duplicate groups — via a **stateless HTTP `/sql`** driver (`scripts/` equivalent),
  because the WS SDK path (`scripts/backfill-semantics.ts`) hangs on the live box
  (see design.md — auth-renewal timer overflow kills the long-lived WS connection).
- Rebuild + cut over the `api` service to the CORS+384 image (`docker compose up -d api`).
- **Deferred (follow-ups, non-blocking):** materialize semantic `related` edges
  (Pass C — graph-only, search does not use them); fix the WS auth-renewal bug in
  `src/surreal.ts` / `scripts/backfill-semantics.ts`; set production CORS origins when
  deploy URLs exist.

## Impact

- Affected specs: `data-migration` (new capability documenting the live-store cutover).
- Affected code/runtime: live SurrealDB store on the Hetzner box (`/data/mymind-api`),
  the `api` container image, `src/surreal.ts` (WS bug, deferred).
- Risk: live-data mutation, mitigated by an off-box backup taken immediately before
  (`backups/pre-migrate-20260706-010255.surql`, 44 MB) and a green local verify gate
  (`bun run scripts/backfill-verify.ts`). Backfill is additive + idempotent.

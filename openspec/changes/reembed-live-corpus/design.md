# Design — live corpus migration + cutover

## Ground truth (2026-07-06, box `/data/mymind-api`, Coolify-co-resident but plain
## `docker compose` project on network `mymind-net`, all `restart=unless-stopped`)

- API service `api` builds `mymind-api:local` from `build: .`; distroless
  `surrealdb/surrealdb:latest` started with `start rocksdb:/data/mymind.db` (no
  `--user/--pass` — root creds live in the initialized store; `SURREAL_PASS` in the
  box `.env`). Query it from the `mymind-api` container's bun via HTTP `/sql` with
  Basic `root:$SURREAL_PASS` + headers `surreal-ns: mymind`, `surreal-db: mymind`.
- The box source tree already contained the current CORS `app.ts` + 384
  `schema.surql`/`embed.ts` (synced from the Mac, uid 501); the running image was
  simply stale. So the image cutover is a plain rebuild, not a code sync.

## Decision 1 — surgical schema delta, not full `schema.surql` re-import

A full re-import re-runs `DEFINE ACCESS account ... DURATION FOR TOKEN 30d` and the
analyzers. Re-defining the record-access signing context risks invalidating the 18
users' live JWTs. So we applied only the card/edge DDL delta and left auth untouched.
`card_embedding` (768) has a different name than `card_vec` (384), so `OVERWRITE`
alone won't remove it — we `REMOVE INDEX card_embedding` explicitly. Both indexes were
empty (0 embeddings), so the swap is instant and safe.

## Decision 2 — heal `SCHEMAFULL` violations before backfill

96 cards had `enrichment_status = NONE` (+ all cards lacked the just-added
`dupe_count`). `SELECT` tolerates NONE in a non-option field; `UPDATE` re-validates the
whole record and aborts. Because a per-field heal still trips the *other* NONE field,
heal both in one statement:
`UPDATE card SET enrichment_status = 'pending', dupe_count = 1 WHERE enrichment_status IS NONE OR dupe_count IS NONE;`
`'pending'` is the schema default; the enrichment worker re-processes them later.

## Decision 3 — HTTP `/sql` backfill, not the WS SDK (`backfill-semantics.ts`)

`scripts/backfill-semantics.ts` uses `dbSystem()` (WS). On the live box it embedded
~60 cards then **hung** (container alive, ~1.8% CPU, all queries frozen). Root cause:
the surrealdb JS SDK schedules a token/session auto-renewal `setTimeout` at
`expiry - expiryMargin`; a 30-day session overflows the 32-bit `setTimeout` ceiling
(2^31-1 ms ≈ 24.8 d) → Node clamps to 1 ms → re-auth storm that eventually kills the
long-lived WS socket. The SDK has **no per-query timeout**, so the next query awaits
forever. `src/surreal.ts` already tries to mitigate with `RENEW_MARGIN_S = 10 days`,
but it is **ineffective here** (root-creds path / units) — the verify run still logs
`TimeoutOverflowWarning: 2591939000 ... set to 1`. Short per-request handles close
before the timer fires, so the *request path* is unaffected; only long batch jobs die.

Mitigation: a stateless HTTP `/sql` driver (no persistent socket, no renewal timer),
reusing the **real** `embed()` / `embeddingText()` from `src/embed.ts` so vectors are
identical to the request path. Embedding itself is proven healthy in-image
(`bun run src/embed.smoke.ts` → 384-dim, unit-norm, correct semantic ranking).
Also far cheaper: the WS fold ran `foldGroup` (4 queries/key) over **all** ~3175 keys;
only **118 groups have real duplicates (298 members)**, so the HTTP driver folds only
those.

`type::thing()` and `meta::version()` **400 "Invalid function"** on this Surreal build;
ids returned by `/sql` are already valid backtick literals (`` card:`uuid` ``), so use
them verbatim as record-id literals in `UPDATE`.

## Decision 4 — semantic edges (Pass C) deferred

Search uses the `card_vec` HNSW KNN index directly (`search.ts` + `<|k|>`), **not** the
`related` edges. `related`/`kind='semantic'` edges only power `/graph`. So embeddings
alone fully restore search; edges are graph-only polish and are deferred to a follow-up
(ideally after the WS bug is fixed, since `refreshSemanticEdges` is KNN-per-card).

## Verification strategy

- Local red/green: `bun run scripts/backfill-verify.ts` (ephemeral Surreal) — PASS
  (fold/dedup/edge assertions + idempotency) before touching live data.
- Live post-checks: `embedded ≈ 3187 active`, `dim == 384`, `card_vec` present /
  `card_embedding` gone, `total == 3252` unchanged, sample KNN search returns hits.
- E2E over public HTTPS: `/health` returns `Access-Control-Allow-Origin` for
  `http://localhost:3000`; signup→create→search round-trips.

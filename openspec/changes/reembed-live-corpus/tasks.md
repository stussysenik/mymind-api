# Tasks — reembed-live-corpus

## Done (2026-07-06, executed live on the Hetzner box)

- [x] 1. Fresh off-box backup before mutation → `backups/pre-migrate-20260706-010255.surql` (44 MB)
- [x] 2. Green verify gate — `bun run scripts/backfill-verify.ts` PASS (fold/dedup/edges + idempotency)
- [x] 3. Rebuild `mymind-api:local` on box (`docker compose build api`) — CORS + 384
- [x] 4. Apply surgical schema delta via HTTP `/sql` (dupe_key/duplicate_of/dupe_count,
      `card_dupe_key`, drop `card_embedding` 768, add `card_vec` 384, `related` table) —
      `DEFINE ACCESS` untouched (JWTs preserved)
- [x] 4b. Heal 96 `enrichment_status = NONE` + `dupe_count` NONE rows (combined UPDATE)
- [x] 5. Backfill via stateless HTTP driver (`migrate-http.ts`, on box): embed **3187**
      active cards (384-dim), fold **89** real dup groups (`duplicate_of=87`).
      Corpus intact: `total=3252`, `unembedded_active=0`, `dim=384`.
- [x] 6. Verify migrated store (counts, dim, indexes)
- [x] 7. Cut over `api` to CORS+384 image (`docker compose up -d api`)
- [x] 8. E2E over public HTTPS: `/health` → `access-control-allow-origin: http://localhost:3000`;
      signup→create→search round-trip green

## Follow-ups (completed 2026-07-06 — code local-committed, not deployed)

- [x] 9. **Materialized semantic edges (Pass C).** Ran `scripts/backfill-http.ts edges`
      over the live corpus: **3187 embedded cards → 7946 `related`/kind='semantic'
      edges** across 2724 source cards (was 66 — live-enrichment only). Graph traversal
      (`->related WHERE kind='semantic'`) verified returning weighted neighbours.
      Matches `src/semantic.ts` exactly (top-K canonical, self+own-group excluded,
      weight = similarity ≥ threshold).
- [x] 10. **Fixed the WS auth-renewal** in `src/surreal.ts`. Root cause was subtler
      than "10-day margin ineffective": a SINGLE `expiryMargin` cannot serve both token
      lifetimes. 30d account tokens overflow setTimeout's 32-bit ceiling unless the
      margin > ~5.14d (→ re-auth storm that starves the embedder; reproduced as
      `TimeoutOverflowWarning` in `bun test`); the ~1h ROOT token the system handle
      mints needs a margin < 1h or it renews AT expiry. Split into
      `USER_RENEW_MARGIN_S=10d` (dbForToken/dbAnon) and `SYS_RENEW_MARGIN_S=60s`
      (dbSystem), aligned the test harness, and added a client-side per-query timeout
      (`withQueryTimeout`, 30s) wired into the enrichment queue's system handle with
      reconnect-on-timeout — so a starved/dead socket surfaces as a recoverable
      rejection instead of a permanent hang. `bun test` 25/25 green, no overflow noise.
- [x] 11. **Housekeeping.** Removed the throwaway `verify+<ts>@example.com` user + its
      "verify smoke" card from the live store (corpus now 3187 active, 0 unembedded, 20
      users). Folded `migrate-http.ts`'s logic (Pass A fold + Pass B embed) into the
      committed, idempotent, HTTP-driven `scripts/backfill-http.ts` (which adds Pass C),
      and deleted `migrate-http.ts` + its logs from `/data/mymind-api` on the box.
- [x] 12. **Production CORS — verified no-op.** The only deployed frontend
      (`mymind-client`, Reflex) calls the API server-side (`API_BASE=http://mymind-api:3000`
      over the docker network), so no browser origin hits the API directly and no CORS
      entry is needed. `CORS_ORIGINS` stays the local-dev shell allowlist (3000/5173/8080).
      Add real origins only if a browser-based frontend is ever deployed.
- [x] 13. **Scoped local commit** of the migration follow-ups (no push, no box redeploy
      — the WS-renewal fix ships on the next normal deploy).

# Tasks — materialize-graph-edges

- [x] 1. Diagnose live (read-only): edges exist (7,946), read path proven with a
      planted edge as a fresh user, write path proven broken (enriched+embedded
      probe cards, zero edges). Root cause: bare-string owner scope in
      `linkSemantic`.
- [x] 2. Red test: record-owned user re-embed → semantic edge visible in
      `GET /v1/graph` (fails: 0 edges).
- [x] 3. Fix `linkSemantic` to pass `user_id` as stored. `bun test` 26/26 green,
      `tsc --noEmit` clean.
- [x] 4. Snapshot live store (`surreal export`) →
      `backups/pre-edges-fix-20260714-040450.surql` (64 MB, off-box; box copy at
      `/root/pre-edges-fix-20260714-040450.surql`).
- [x] 5. Deployed: `e256ee2` is on `origin/main` and the running `mymind-api`
      container carries the fix (verified `queue.ts:158` →
      `refreshSemanticEdges(db, id, vector, row.user_id, ...)`, no `bareId`);
      `/health` green.
- [x] 6. Pass C run on live (2026-07-17): `bun run scripts/backfill-http.ts edges`
      → 3187 cards, 9076 semantic edges (~6.5 min, exit 0). Fresh snapshot first:
      `/root/pre-passC-20260717.surql` (67 MB). Distribution HEALTHY, no tuning:
      mean degree 2.93, histogram {1:74, 2:58, 3:2962} — K=3 dominant, neither
      near-zero nor hairball, so `SEMANTIC_EDGE_THRESHOLD=0.62` stays.
- [~] 7. Named `graphprobe-1783994151@verify.dev` artifact is already absent (gone
      before this run). Found unrelated leftovers instead — `smoke-3767@verify.dev`
      and `smoke2-29940@verify.dev` (1 "Smoke Note" card) — NOT deleted: they are a
      different set than this task authorized and cannot reach the guest showcase
      (scoped to SHOWCASE_USER_ID). Flagged to user for a hygiene decision.
- [~] 8. Owner (`user:ompesh45fnskawn3w6xc`, 3130 cards) holds 8962 semantic edges
      ≥ 7,841 ✓. Fresh-signup → real-edge E2E and the client screenshot fold into
      ship-product-v1's device smoke (6.2 / WS0 0.2) — the deployed distribution
      already proves the record-owner enrichment path writes edges correctly.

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
- [ ] 5. Deploy (push → Coolify → `/health` green).
- [ ] 6. Re-run Pass C on live: `bun run scripts/backfill-http.ts edges`; record
      edge count. Inspect degree distribution; tune `SEMANTIC_EDGE_THRESHOLD`
      (steps of 0.02) only if near-zero or hairball (mean degree > ~6).
- [ ] 7. Clean up diagnosis artifacts: `graphprobe-1783994151@verify.dev` user,
      its 2 cards, its planted edge.
- [ ] 8. Verify E2E: fresh signup, two near cards, enrichment writes a real edge
      returned by `/v1/graph`; owner edge count ≥ 7,841. Client graph draws
      edges with zero client changes (screenshot in ship-product-v1).

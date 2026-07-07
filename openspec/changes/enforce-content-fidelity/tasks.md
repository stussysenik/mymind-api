# Tasks

## 1. Schema + verdict seam
- [ ] 1.1 `schema.surql`: add `fidelity` field (default `'pending'`, asserted enum) + index; document `metadata.media_source` / `metadata.media_hash` keys
- [ ] 1.2 `enrich/verdict.ts`: pure verdict function (design's decision table) with unit tests per branch (note, platform hit, og survivor, fluff-only → quarantined, manual)

## 2. Acquisition ladder
- [ ] 2.1 `enrich/acquire.ts`: direct-media probe, X (fxtwitter-style JSON), YouTube thumbnail rungs, oEmbed discovery; each rung returns candidate + source tag, login-walled rungs fail honestly
- [ ] 2.2 Fluff checks: byte-hash repetition (≥3 same-domain), geometry rejects, placeholder denylist; hashes recorded to `metadata.media_hash`
- [ ] 2.3 Wire into `queue.ts` between scrape and write; all candidates still pass `verifyImage`; unit tests with recorded fixtures

## 3. Serving filters + repair verbs
- [ ] 3.1 cards/search/graph queries exclude quarantined by default; owner `include=quarantined` (+ `fidelity` filter) for the Needs-attention view
- [ ] 3.2 `POST /v1/cards/:id/retry` → 202, pending, re-enqueue (owner-scoped)
- [ ] 3.3 PATCH with `image_url` ⇒ faithful/manual; backfill + audits skip manual cards
- [ ] 3.4 Route tests: default exclusion, include opt-in, retry, manual-fix precedence

## 4. Public read surface
- [ ] 4.1 `routes/public.ts`: feed/search/card-detail GETs, `SHOWCASE_USER_ID` scoping, no-embedding projection, 404 when unconfigured
- [ ] 4.2 Tests: guest access, quarantined exclusion, non-GET rejected, unconfigured 404

## 5. Backfill the live corpus
- [ ] 5.1 `scripts/backfill-fidelity.ts`: resumable cursor sweep, manual-skip, per-type tally output
- [ ] 5.2 Run against production (backup first via `export:local` flow); record the tally in the change; verify zero `pending` remains

## 6. Deploy + verify (binary truth)
- [ ] 6.1 `bun test` + `tsc --noEmit` green; `bun run deploy` green on Coolify
- [ ] 6.2 Live smoke: save a YouTube URL → own thumbnail; save an X post → post media or quarantine; `GET /v1/public/feed` returns faithful cards unauthenticated

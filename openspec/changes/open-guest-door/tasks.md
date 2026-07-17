# Tasks

Gate: `bun test` + `bun run typecheck` green before every commit. Read-only,
additive change — no schema change, no live mutation, so no snapshot required
(the routes only read; the guardrail applies to writers).

## 1. Rate limiter
- [x] 1.1 `src/ratelimit.ts`: in-memory fixed-window limiter, limit read per-call (getter form) so config/tests can adjust it; pure, unit-tested in `src/ratelimit.test.ts` (under-limit passes, over-limit blocks, window resets, keys independent — 4/4)

## 2. Public routes
- [x] 2.1 `src/routes/public.ts`: Elysia group `prefix: '/public'`, no `.use(auth)`; `SHOWCASE_USER_ID` resolved per request via `owner()` (config at use, not module load); unset ⇒ `onBeforeHandle` + every handler returns 404
- [x] 2.2 `GET /public/feed`: `system()` handle (lazy, timeout+reconnect-wrapped like the enrichment queue), `WHERE user_id = $owner AND deleted_at IS NONE AND archived_at IS NONE AND duplicate_of IS NONE ORDER BY created_at DESC, id DESC LIMIT $limit START $offset`; `SELECT * OMIT embedding` + uniform strip
- [x] 2.3 `GET /public/cards/:id`: `FROM type::record(...)` AND re-assert `user_id = $owner` (never trust id alone); 404 on miss/foreign/inactive; no embedding
- [x] 2.4 `GET /public/search`: exact substring (owner-scoped) + `knn(db, vec, k, { ownerId })`; embeddings stripped on both paths
- [x] 2.5 Rate limiter applied via `onBeforeHandle` (per-IP, x-forwarded-for aware); mounted `.use(publicRoutes)` in the `/v1` group in `src/app.ts`

## 3. Tests (binary truth)
- [x] 3.1 Extended `src/routes.test.ts` "public guest door": guest feed returns owner active cards, no embedding, archived/deleted absent; guest search scoped + exact-pinned; card detail returns owner card
- [x] 3.2 Security: foreign card id → 404 (no cross-user leak — proven red/green by dropping `user_id = $owner`); non-GET not routable; `SHOWCASE_USER_ID` unset → 404 everywhere
- [x] 3.3 Rate limit: burst beyond window → 429, authed routes unaffected

## 4. Reconcile + verify
- [x] 4.1 Reconciled `enforce-content-fidelity/specs/public-read/spec.md`: ADDED → MODIFIED adding only the `fidelity = 'faithful'` clause
- [x] 4.2 `bun test` (37 pass / 0 fail) + `tsc --noEmit` green; `oxlint` clean; `openspec validate open-guest-door --strict` valid
- [ ] 4.3 Set `SHOWCASE_USER_ID=user:ompesh45fnskawn3w6xc` in the deploy env; live smoke: `GET /v1/public/feed` returns cards unauthenticated *(deploy task — folds into ship-product-v1 6.2)*

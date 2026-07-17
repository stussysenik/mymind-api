# Design — Open Guest Door

## D1. Root connection, hand-scoped — the one place the house rule is suspended

Every other `/v1` route authenticates as the caller and lets SurrealDB record
permissions (`schema.surql:33` — `WHERE user_id = $auth`) do the scoping;
handlers never write `WHERE user_id`. Public routes have no caller, so they
connect via `dbSystem()` (root). Root **bypasses** record permissions, so the
project convention is deliberately suspended here: **every** public query hand-
writes `user_id = $owner AND deleted_at = NONE AND archived_at = NONE AND
duplicate_of = NONE`. This is the single most load-bearing line in the change —
a missing guard leaks the whole database. The "no cross-user leak" scenario
exists to pin it; card-detail-by-id in particular must re-assert `user_id`, not
trust the id alone.

`$owner` binds as `new RecordId('user', …)` parsed from `SHOWCASE_USER_ID`.
Search reuses `knn(db, vec, k, { ownerId })` (`src/semantic.ts:37`), which already
adds `AND user_id = $owner` — it was built for exactly this system-connection case.

## D2. Projection without embedding

`toCard` (`src/serialize.ts`) copies `embedding` when present. Public payloads
strip it — 384 floats per card is dead weight over the wire and not the client's
business. Achieved by deleting the field after `toCard` (simplest; the row is
already in memory) rather than enumerating columns in SQL.

## D3. Rate limiting — minimal, honest about the deploy

No rate-limit middleware exists in the repo. Public routes are the only
unauthenticated data surface, so they get a small in-memory fixed-window/token-
bucket limiter keyed by client IP (`src/ratelimit.ts`). The deploy is
single-instance (one Coolify container), so in-memory state is correct and
sufficient; a distributed store would be premature. If the API ever scales
horizontally, this moves to a shared store — noted, not built.

## D4. Feed = `/v1/cards` semantics, minus auth

There is no `/v1/feed`; the authed feed is `GET /v1/cards`
(`src/routes/cards.ts:33`). `/v1/public/feed` mirrors its active-card filter and
newest-first ordering, dropping the `view`/`type`/`tag` query surface to the
minimum a showcase needs (a `limit`/`offset` page). Kept deliberately small;
the client's guest browse does not need the owner's filter controls.

## D5. No fidelity filter — measured, not assumed (deviation)

ship-product-v1 WS2.1 asked for a "minimum fidelity quarantine." Measured
against the live snapshot, the corpus has no broken-stock problem to quarantine
(see proposal — 3,005/3,130 cards on real content CDNs, ~7% generic tail, notes
are text by design). So the base routes carry no `fidelity` filter. Adding a
verdict field + fluff detector + backfill here would duplicate
`enforce-content-fidelity` against a problem this corpus does not exhibit. The
faithfulness polish stays in that change, to run before any public (non-
TestFlight) launch.

## D6. Reconciliation with `enforce-content-fidelity`

That change's `public-read` spec currently ADDs the full routes *including* the
`fidelity = 'faithful'` scope. Since open-guest-door ships the base routes first,
its `public-read` delta is reconciled here from **ADDED** to **MODIFIED**: it now
adds only the `fidelity = 'faithful'` clause on top of the base capability this
change owns. Without this reconciliation, both changes would ADD the same
capability and collide at archive time. The reconciliation edit is part of this
change (design-doc only; no code), per ship-product-v1 D7 ("subset of, and
reconciled with, … rather than duplicating").

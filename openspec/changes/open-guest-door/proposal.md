# Open Guest Door

## Why

The clients ship a guest showcase — a fresh install browses one curated corpus
read-only, no signup, no writes. That surface needs public, unauthenticated read
routes on the backend. `enforce-content-fidelity` fully specs those routes but
bundles them with the whole faithfulness system (verdict field, acquisition
ladder, corpus backfill) — a large, deferred change. Shipping to TestFlight only
needs the *routes*, not that machine.

The routes were assumed to require a "fidelity quarantine" so the shop window
doesn't show broken stock. Measured against the live corpus (snapshot
`backups/pre-edges-fix-20260714-040450.surql`, the owner's 3,130 cards), that
assumption does not hold: **3,005 of 3,130 cards carry a present image that
resolves to a real content CDN** — `static.cdninstagram.com` (1,021),
`pbs.twimg.com`/`jf.x.com` (658), YouTube thumbnails (171), Instagram `scontent`
(~380). The only cards without an image are the 170 `note` cards, which are text
by design. URLs matching a generic-fluff signature (login/logo/avatar/
placeholder/favicon) total **213 (~7%)**, some of them legitimate. There is no
broken-stock problem to quarantine. Building a fidelity field + fluff detector +
backfill now would be gold-plating a problem this corpus does not have; that
polish stays in `enforce-content-fidelity`, a fast-follow before any *public*
(non-TestFlight) launch.

## What Changes

- **Public read surface:** `GET /v1/public/feed`, `GET /v1/public/search`,
  `GET /v1/public/cards/:id` — unauthenticated, read-only, served through the
  system connection and **hard-scoped in every query** to `SHOWCASE_USER_ID`,
  excluding archived / deleted / duplicate cards. Responses omit `embedding`.
  Only GET handlers exist under `/v1/public`. `SHOWCASE_USER_ID` absent ⇒ the
  whole group 404s.
- **Rate limiting:** `/v1/public/*` is the only unauthenticated data surface, so
  it is rate-limited per client (in-memory token bucket; single-instance deploy).
- **No fidelity coupling (deviation from `enforce-content-fidelity`, recorded):**
  the base routes carry no `fidelity` filter. When `enforce-content-fidelity`
  lands, it *modifies* this capability to add `fidelity = 'faithful'`. This
  change owns the base; that change's `public-read` delta is reconciled from an
  ADD to a MODIFIED accordingly.

## Impact

- Affected specs (ADDED): `public-read`
- Reconciled spec: `enforce-content-fidelity`'s `public-read` delta (ADDED →
  MODIFIED, adds the `fidelity` filter) so the two changes compose, not collide.
- Affected code: new `src/routes/public.ts`; mounted in the `/v1` group in
  `src/app.ts`; new `src/ratelimit.ts` (minimal); `knn(..., { ownerId })` in
  `src/semantic.ts` already supports owner-scoped search on the system connection.
- New env: `SHOWCASE_USER_ID` (a `user` record id; absent ⇒ routes 404).
- Additive and read-only: no schema change, no writes, no existing surface
  touched. Consumed by the Swift client's guest session (ship-product-v1 WS2).

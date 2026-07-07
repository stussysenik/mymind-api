# Design — enforce-content-fidelity

## The linter model

Fidelity is a **deterministic verdict function**, not an LLM judgment:

```
verdict(card, candidates) →
  note, or article with clean readable text and no faithful hero
      → faithful (media_source: typographic, image_url unset)
  candidate passes: platform/oEmbed original media, verified 2xx image/*
      → faithful (media_source: platform | oembed)
  og:image survives fluff checks + verifyImage
      → faithful (media_source: og)
  owner set image_url by hand
      → faithful (media_source: manual)   // always wins, never re-audited
  otherwise
      → quarantined
```

Like a linter: pure inputs, explainable output, provenance recorded. The verdict
runs inside the existing enrichment queue (after scrape, before write) and in the
backfill sweep. `pending` exists only between enqueue and verdict.

## Acquisition ladder (`enrich/acquire.ts`)

Ordered, first faithful hit wins; every rung is deterministic HTTP:

1. **Direct media URLs** — the saved URL itself is an image/video (extension or
   content-type probe) → it IS the content.
2. **Platform resolvers** — small per-domain table:
   - X/Twitter: fxtwitter/vxtwitter JSON API → tweet's own photo/video poster.
   - YouTube: `i.ytimg.com/vi/<id>/maxresdefault.jpg` (fall through sizes).
   - Instagram/TikTok/Pinterest: oEmbed endpoints where available; login-walled
     responses fail the rung honestly (no scraping arms race in v1 — a
     quarantined IG card with 1-click retry is the designed outcome).
3. **oEmbed discovery** — `<link rel="alternate" type="application/json+oembed">`
   → `thumbnail_url`.
4. **og:image + fluff checks** (below) — the only rung that existed before.

Every accepted candidate still passes the existing `verifyImage()` gate.

## Fluff detection

- **Repetition:** SHA-256 of image bytes; a hash already recorded on ≥3 cards of
  the same domain is a site banner, not content. Hashes cached in
  `metadata.media_hash` during backfill so the check is a DB count, not refetch.
- **Geometry:** reject < 200px shortest side, or near-square ≤ 256px (logo/avatar
  shaped) when the card type is social/article/product.
- **Known placeholders:** small denylist of platform default-image URL patterns.

False-positive risk (a legit image repeated across saves) is acceptable: the
repetition threshold is per-domain ≥3 and the owner's manual fix overrides.

## Schema & queries

- `DEFINE FIELD fidelity ON card TYPE string DEFAULT 'pending' ASSERT $value IN
  ['faithful','pending','quarantined']` — plus index. No table migration; the
  backfill writes real verdicts.
- List/search/graph add `AND fidelity != 'quarantined'` unless the authenticated
  owner passes `include=quarantined`. Quarantine is a filter, not a space record
  — single source of truth, nothing to sync (the client renders it as a
  "Needs attention" space).

## Public read routes

`src/routes/public.ts`, no auth plugin, connects with the service (root)
connection but every query hard-scopes `user_id = $SHOWCASE_USER_ID AND fidelity
= 'faithful' AND archived_at = NONE AND deleted_at = NONE`, selecting a
projection without `embedding`. Absent `SHOWCASE_USER_ID` env ⇒ 404 for the
whole group (safe default). Read-only by construction: only GET handlers exist.

## Backfill

`scripts/backfill-fidelity.ts`: pages through cards, skips `media_source:
'manual'`, runs acquisition + verdict, writes `fidelity`/`metadata`, logs a
per-type tally. Resumable via `updated_at` cursor; safe to re-run (idempotent
verdicts). Expected effect: quarantine concentrates in social cards whose media
is login-walled — exactly the set the owner repairs or retries from the client.

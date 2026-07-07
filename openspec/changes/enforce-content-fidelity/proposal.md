# Enforce Content Fidelity

## Why

`cerebras-assured-enrichment` made images *valid* (2xx, `image/*`, >1KB) but not
*faithful*: `image_url` is still whatever `og:image` claims. For the 1,574
`social` cards — half the corpus — that is routinely a login-wall banner, site
logo, or profile avatar instead of the post's actual media. The clients are
visual-first; a card whose image is not the content is a defect, and the user's
constraint is explicit: **treat it like a linter**. Cards that fail must not
populate the feed — they are auto-organized into one place with 1-click repair.

## What Changes

- **Fidelity verdict (new field):** `card.fidelity: 'faithful' | 'pending' |
  'quarantined'`, computed server-side at enrichment time and re-computed on
  retry/manual fix. List/search/graph and the public routes exclude
  `quarantined` by default (`?include=quarantined` opts in for the owner's
  Needs-attention view). Provenance lands in `metadata.media_source:
  'platform' | 'oembed' | 'og' | 'manual' | 'typographic'`.
- **Per-platform media acquisition ladder (`enrich/acquire.ts`):** before
  falling back to `og:image`, resolve the *original* media per platform —
  oEmbed endpoints, fxtwitter-style JSON for X posts, YouTube thumbnail URLs,
  direct-image and video-poster handling. Deterministic, no LLM.
- **Fluff detection:** reject a candidate image when it is a generic banner —
  same content hash appearing on ≥3 cards of one domain, favicon-sized or
  near-logo geometry, or a known platform placeholder. Rejection with no
  faithful alternative ⇒ `quarantined`, honestly.
- **Typographic verdict:** `note` cards, and articles whose readable text
  extracted cleanly without a faithful hero image, are `faithful` with
  `media_source: 'typographic'` and no `image_url` — clients render them as
  designed text cards. Text IS their content; they never quarantine for
  lacking an image.
- **Repair verbs:** `POST /v1/cards/:id/retry` (202; re-runs acquisition +
  enrichment, fidelity → `pending`); `PATCH /v1/cards/:id` with `image_url`
  marks `fidelity: 'faithful'`, `media_source: 'manual'` — the owner's manual
  fix always wins.
- **Public read surface:** `GET /v1/public/feed`, `/v1/public/search`,
  `/v1/public/cards/:id` — unauthenticated, read-only, scoped to
  `SHOWCASE_USER_ID`, always excluding quarantined/archived/deleted. Powers the
  portfolio gallery with the real corpus and zero demo accounts.
- **Backfill audit:** an idempotent, resumable script sweeps all 3,252 live
  cards, re-acquires media where the current image fails the linter, and
  assigns every card a fidelity verdict. Deterministic acquisition only;
  Cerebras is not re-invoked for cards already enriched.

## Impact

- Affected specs (ADDED): `content-fidelity`, `card-repair`, `public-read`
- Affected code: `src/enrich/` (new `acquire.ts`, `queue.ts` verdict wiring),
  `src/routes/cards.ts` (retry, patch semantics, list filter), new
  `src/routes/public.ts`, `src/schema.surql` (fidelity field), `scripts/`
  (backfill)
- New envs: `SHOWCASE_USER_ID` (required for public routes; absent ⇒ routes 404)
- Consumed by `revive-redwood-product` in the redwood repo; deploy this first.
- Additive for other clients: new field + routes, existing surface unchanged.

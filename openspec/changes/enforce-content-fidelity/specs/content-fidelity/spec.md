# content-fidelity

## ADDED Requirements

### Requirement: Every card carries a deterministic fidelity verdict
Every card SHALL have `fidelity: 'faithful' | 'pending' | 'quarantined'`,
computed by a deterministic verdict function at enrichment time, with provenance
in `metadata.media_source: 'platform' | 'oembed' | 'og' | 'manual' | 'typographic'`.

#### Scenario: Faithful social card
- **WHEN** a saved X post's own photo is resolved via the platform resolver and passes image verification
- **THEN** the card is `faithful` with `media_source: 'platform'` and `image_url` set to the post's media

#### Scenario: Fluff rejected, no alternative
- **WHEN** a social card's only image candidate is an og:image whose byte hash already appears on 3+ cards of the same domain
- **THEN** the candidate is rejected and the card becomes `quarantined` with no `image_url`

#### Scenario: Notes are faithful by form
- **WHEN** a note card (or an article with cleanly extracted text and no faithful hero image) is enriched
- **THEN** it is `faithful` with `media_source: 'typographic'` and no `image_url`, never quarantined for lacking an image

### Requirement: Original media is acquired per platform before og fallback
Media acquisition SHALL try, in order: the URL as direct media, per-platform
resolvers (X via fxtwitter-style JSON, YouTube thumbnails, oEmbed endpoints),
oEmbed discovery, and only then `og:image` with fluff checks. Every accepted
candidate SHALL pass the existing `verifyImage` gate. Rungs that require
authentication SHALL fail honestly rather than scrape around login walls.

#### Scenario: YouTube save
- **WHEN** a YouTube URL is enriched
- **THEN** `image_url` is the video's own thumbnail (`i.ytimg.com/vi/<id>/...`), not the channel's og banner

#### Scenario: Login-walled Instagram post
- **WHEN** an Instagram post's media cannot be resolved without authentication and its og:image fails fluff checks
- **THEN** the card is `quarantined` — no avatar, banner, or placeholder is ever written

### Requirement: Quarantined cards are excluded from serving surfaces by default
Card list, search, and graph responses SHALL exclude `fidelity: 'quarantined'`
cards unless the authenticated owner passes `include=quarantined`.

#### Scenario: Default feed
- **WHEN** `GET /v1/cards` is called without `include`
- **THEN** no quarantined card is returned

#### Scenario: Needs-attention query
- **WHEN** the owner calls `GET /v1/cards?include=quarantined&fidelity=quarantined`
- **THEN** exactly the quarantined cards return, newest first

### Requirement: The live corpus is backfilled with verdicts
An idempotent, resumable backfill SHALL sweep all existing cards, re-run
acquisition where the current image fails the linter, and assign every card a
final verdict without invoking the LLM for already-enriched cards.

#### Scenario: Full sweep
- **WHEN** the backfill completes against the production corpus
- **THEN** zero cards remain `pending`, every card has `media_source` provenance, and a per-type tally of faithful/quarantined is reported

#### Scenario: Re-run is a no-op
- **WHEN** the backfill runs a second time with no corpus changes
- **THEN** no verdicts change and manual fixes are untouched

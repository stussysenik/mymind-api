# card-repair

## ADDED Requirements

### Requirement: Retry re-runs the full pipeline in one call
`POST /v1/cards/:id/retry` SHALL re-enqueue acquisition + enrichment for the
owner's card, set `fidelity: 'pending'`, and return 202 with the updated card.

#### Scenario: Retry a quarantined card
- **WHEN** the owner retries a quarantined card
- **THEN** the response is 202 with `fidelity: 'pending'`, and the queue re-runs the acquisition ladder and verdict

#### Scenario: Retry someone else's card
- **WHEN** the id is not readable by the caller
- **THEN** the response is 404 and nothing is enqueued

### Requirement: Manual fix always wins
A `PATCH /v1/cards/:id` that sets `image_url` SHALL mark the card
`fidelity: 'faithful'` with `media_source: 'manual'`; subsequent audits and
backfills SHALL NOT override a manual verdict.

#### Scenario: Owner repairs by hand
- **WHEN** the owner patches a quarantined card with a valid image URL
- **THEN** the card becomes `faithful` / `media_source: 'manual'` and leaves quarantine immediately

#### Scenario: Backfill respects manual
- **WHEN** the fidelity backfill encounters a `media_source: 'manual'` card
- **THEN** it skips the card unchanged

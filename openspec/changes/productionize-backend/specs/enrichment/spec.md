# Spec Delta: enrichment

## ADDED Requirements

### Requirement: Automatic background enrichment
The system SHALL, when a card is created, enrich it in the background without
blocking the create response: for URL cards it SHALL scrape Open Graph metadata
(image, title, description), and for every card it SHALL derive a title, 3–5 tags,
and a one-sentence summary, persisting them to the card.

#### Scenario: URL card is enriched
- **WHEN** an authenticated client POSTs `{ type: "article", url: "https://…" }`
- **THEN** the create response returns immediately, and shortly after the card has a
  scraped `image_url`, an AI title, tags, and a summary persisted

#### Scenario: Note card is enriched from its text
- **WHEN** an authenticated client POSTs `{ type: "note", content: "…long text…" }`
- **THEN** the card is later updated with a derived title, tags, and summary

#### Scenario: Create response is not blocked by enrichment
- **WHEN** a card is created
- **THEN** the API returns the created card before enrichment runs, preserving the
  optimistic (<200ms) save experience

### Requirement: Resilient enrichment with deterministic fallback
The system SHALL always produce enrichment output. WHEN the NIM provider is
unconfigured or returns an error, the system SHALL fall back to deterministic
heuristic enrichment (title from source, tags from keyword frequency) so a card is
never left un-enriched.

#### Scenario: Provider unavailable
- **WHEN** the NIM API key is unset or the NIM call fails
- **THEN** the card is still enriched using heuristic title/tags/summary

### Requirement: Crash-recoverable enrichment
The system SHALL persist each card's enrichment status (`pending`, `done`, or
`failed`) and, on startup, requeue any cards still `pending`, so no enrichment is
permanently lost to a restart. Imported corpus cards SHALL be marked `done` so the
existing corpus is not re-enriched.

#### Scenario: Resume after restart
- **WHEN** the service restarts while cards are `pending`
- **THEN** on boot those cards are requeued and enriched

#### Scenario: Imported corpus is not re-enriched
- **WHEN** the corpus is imported from Supabase
- **THEN** those cards are marked `done` and are skipped by the startup sweep

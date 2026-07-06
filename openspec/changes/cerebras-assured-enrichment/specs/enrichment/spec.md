# Enrichment — Delta

## ADDED Requirements

### Requirement: Schema-enforced LLM enrichment
The enrichment pipeline SHALL validate every LLM response against the `Enriched`
schema (title: string, tags: string[], summary: string) before persisting, and
SHALL normalize tags (lowercase, deduplicated, at most 6) and cap the title at
120 characters. When the primary provider is configured (Cerebras), the request
SHALL use strict JSON-schema constrained decoding. Output that fails validation
SHALL be replaced by the deterministic heuristic result, never persisted raw.

#### Scenario: Cerebras structured output
- **WHEN** `CEREBRAS_API_KEY` is set and a card is enriched
- **THEN** the completion is requested with `response_format: json_schema (strict)`
- **AND** the parsed result passes TypeBox validation before the database UPDATE

#### Scenario: Invalid LLM output
- **WHEN** a provider returns output that fails schema validation
- **THEN** the heuristic enrichment is persisted instead
- **AND** the card still reaches `enrichment_status = 'done'`

### Requirement: Provider chain with graceful degradation
Enrichment SHALL select its LLM provider in priority order: Cerebras
(`CEREBRAS_API_KEY`) → NVIDIA NIM (`NVIDIA_NIM_API_KEY`) → deterministic
heuristic. A provider transport or parse failure SHALL fall through to the
heuristic; LLM unavailability SHALL never mark a card `failed`.

#### Scenario: No keys configured
- **WHEN** neither Cerebras nor NIM keys are present
- **THEN** the heuristic path enriches the card end-to-end

### Requirement: Verified card visuals
The pipeline SHALL only persist `image_url` after verifying the URL responds 2xx
with an `image/*` content type and a body larger than 1 KB. Unverifiable images
SHALL be omitted (field left unset) so clients render their non-media fallback.

#### Scenario: Dead or non-image og:image
- **WHEN** a scraped `og:image` URL 404s, returns HTML, or is a tracking pixel
- **THEN** `image_url` is not written
- **AND** enrichment otherwise completes normally

### Requirement: Source provenance metadata
For URL captures the pipeline SHALL persist `metadata.domain` (hostname without
`www.`), and when discoverable `metadata.favicon` (absolute URL) and
`metadata.site_name`, alongside the existing enrichment fields.

#### Scenario: Successful scrape
- **WHEN** a saved page is scraped successfully
- **THEN** the card's `metadata` contains at least `domain`
- **AND** `favicon`/`site_name` when the page exposes them

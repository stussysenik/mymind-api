# Spec Delta: data-api

## ADDED Requirements

### Requirement: Card listing
The system SHALL expose `GET /v1/cards` returning the caller's cards filtered by
`view` (active|archived|deleted), optional `type` and `tag`, with `limit`/`offset`
paging, and a total count.

#### Scenario: List active cards
- **WHEN** an authenticated client requests `GET /v1/cards?view=active&limit=50`
- **THEN** the response contains only that user's cards with `deleted_at` and
  `archived_at` unset, newest first, plus the total active count

#### Scenario: Filter by tag
- **WHEN** an authenticated client requests `GET /v1/cards?tag=design`
- **THEN** only cards whose `tags` include `design` are returned

### Requirement: Card lifecycle
The system SHALL support creating, fetching, updating, soft-deleting, archiving,
and restoring a card. Soft-delete and archive set timestamps rather than removing
rows; restore clears both.

#### Scenario: Create a card
- **WHEN** an authenticated client POSTs `{ type: "note", content: "hi" }` to `/v1/cards`
- **THEN** a card is created owned by the caller and the created card is returned

#### Scenario: Soft-delete then restore
- **WHEN** a client DELETEs `/v1/cards/:id` and later POSTs `/v1/cards/:id/restore`
- **THEN** the card's `deleted_at` is set, then cleared, and it reappears in the active view

### Requirement: Search
The system SHALL expose `GET /v1/search?q=` returning up to 30 of the caller's
non-deleted cards matching the query by title, content, or tag.

#### Scenario: Keyword search
- **WHEN** an authenticated client requests `GET /v1/search?q=react`
- **THEN** matching non-deleted cards are returned newest first

### Requirement: Graph
The system SHALL expose `GET /v1/graph` returning the caller's card nodes and the
`related` edges between them.

#### Scenario: Fetch graph
- **WHEN** an authenticated client requests `GET /v1/graph`
- **THEN** the response contains `nodes` (id, title, type) and `edges` (in, out, weight)

### Requirement: Polyglot contract
The system SHALL present its contract as both an Eden-consumable typed surface for
TypeScript clients and an OpenAPI document for non-TypeScript clients, generated
from the same route schemas.

#### Scenario: OpenAPI document available
- **WHEN** any client requests `GET /openapi/json`
- **THEN** a valid OpenAPI document describing every `/v1` route is returned

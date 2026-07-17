# public-read

## ADDED Requirements

### Requirement: Unauthenticated read-only routes serve the showcase corpus
The API SHALL serve `GET /v1/public/feed`, `GET /v1/public/search`, and
`GET /v1/public/cards/:id` without authentication. Handlers SHALL use the system
database connection and, because the system connection bypasses record
permissions, SHALL hard-scope every query to `SHOWCASE_USER_ID`'s cards that are
neither archived, deleted, nor duplicates. Responses SHALL omit the `embedding`
field. Only GET handlers SHALL exist under `/v1/public`.

#### Scenario: Guest feed
- **WHEN** `GET /v1/public/feed` is called with no Authorization header and `SHOWCASE_USER_ID` is set
- **THEN** the showcase owner's active cards return (no embeddings), ordered newest-first, and archived / deleted / duplicate cards are absent

#### Scenario: Guest search
- **WHEN** `GET /v1/public/search?q=…` is called with no Authorization header
- **THEN** exact and semantic results return, every result scoped to `SHOWCASE_USER_ID`, with no embeddings in the payload

#### Scenario: Guest card detail
- **WHEN** `GET /v1/public/cards/:id` requests a card owned by `SHOWCASE_USER_ID`
- **THEN** that card returns without its embedding

#### Scenario: No cross-user leak
- **WHEN** `GET /v1/public/cards/:id` requests a card owned by a different user
- **THEN** the response is 404 — a public route can never surface another user's card

#### Scenario: No write surface
- **WHEN** any non-GET method is sent to a `/v1/public/*` path
- **THEN** the response is 404/405 — no mutation path exists

#### Scenario: Unconfigured showcase
- **WHEN** `SHOWCASE_USER_ID` is not set in the environment
- **THEN** every `/v1/public/*` route returns 404

### Requirement: Public routes are rate-limited
Because `/v1/public/*` is the only unauthenticated data surface, the API SHALL
rate-limit these routes per client and reject bursts beyond the limit with 429.

#### Scenario: Burst rejected
- **WHEN** one client sends more public requests than the per-window limit
- **THEN** requests beyond the limit receive 429 until the window resets, while authenticated `/v1` routes are unaffected

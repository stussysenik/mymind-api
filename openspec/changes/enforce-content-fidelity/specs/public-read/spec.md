# public-read

## ADDED Requirements

### Requirement: Unauthenticated read-only routes serve the showcase corpus
The API SHALL serve `GET /v1/public/feed`, `GET /v1/public/search`, and
`GET /v1/public/cards/:id` without authentication, hard-scoped server-side to
`SHOWCASE_USER_ID`'s cards where `fidelity = 'faithful'` and the card is neither
archived nor deleted. Responses SHALL omit the `embedding` field. Only GET
handlers SHALL exist under `/v1/public`.

#### Scenario: Guest feed
- **WHEN** `GET /v1/public/feed` is called with no Authorization header
- **THEN** faithful showcase cards return (no embeddings), and quarantined/archived/deleted cards are absent

#### Scenario: No write surface
- **WHEN** any non-GET method is sent to a `/v1/public/*` path
- **THEN** the response is 404/405 — no mutation path exists

#### Scenario: Unconfigured showcase
- **WHEN** `SHOWCASE_USER_ID` is not set in the environment
- **THEN** every `/v1/public/*` route returns 404

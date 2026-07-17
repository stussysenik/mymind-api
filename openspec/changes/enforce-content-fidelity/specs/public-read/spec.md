# public-read

## MODIFIED Requirements

### Requirement: Unauthenticated read-only routes serve the showcase corpus
The public routes SHALL additionally require `fidelity = 'faithful'` in their
hard-scoped filter, so quarantined cards never reach the showcase. The base
routes (unauthenticated `/v1/public/{feed,search,cards/:id}`, `SHOWCASE_USER_ID`
scoping, archived / deleted / duplicate exclusion, embedding-stripped
projection, GET-only, 404-when-unconfigured, rate-limiting) are owned by the
`open-guest-door` change; this change MODIFIES them to add only that filter.

#### Scenario: Guest feed excludes quarantined
- **WHEN** `GET /v1/public/feed` is called with no Authorization header
- **THEN** only faithful showcase cards return; cards with `fidelity = 'quarantined'` are absent alongside archived / deleted / duplicate cards

#### Scenario: Quarantined card detail hidden
- **WHEN** `GET /v1/public/cards/:id` requests a showcase card whose `fidelity = 'quarantined'`
- **THEN** the response is 404 — a quarantined card is not part of the public surface

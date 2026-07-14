# Spec Delta: semantic-graph

## ADDED Requirements

### Requirement: Semantic edges materialize for every owner representation
The system SHALL materialize a card's top-K semantic edges whenever the card
gains or refreshes an embedding (enrichment or re-embed), scoping the KNN to the
card's owner matched as stored — whether `user_id` is a `record<user>` (native
signup) or a legacy string id (imported corpus) — so that no owner
representation silently produces zero edges.

#### Scenario: Native-signup user gets edges on enrichment
- **WHEN** a record-owned user creates two cards whose embedding similarity is at
  or above `SEMANTIC_EDGE_THRESHOLD`
- **THEN** after enrichment completes, `GET /v1/graph` for that user returns a
  `kind = "semantic"` edge between them with `weight >= SEMANTIC_EDGE_THRESHOLD`

#### Scenario: Re-embed refreshes rather than destroys
- **WHEN** a card with existing semantic edges is edited and re-embedded
- **THEN** its outgoing semantic edges are recomputed from the new vector — never
  deleted without replacement because the owner scope matched nothing

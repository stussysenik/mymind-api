# data-migration

## ADDED Requirements

### Requirement: Live store matches the 384-dim semantic schema
The live SurrealDB store SHALL carry the `card_vec` HNSW index at DIMENSION 384
(bge-small-en-v1.5, cosine) and SHALL NOT retain the legacy `card_embedding`
DIMENSION 768 index. The `card` table SHALL define `dupe_key`, `duplicate_of`,
`dupe_count`, and the `related` RELATION table, matching `src/schema.surql`.

#### Scenario: Vector index reconciled without JWT loss
- **WHEN** the schema delta is applied to a live store that predates the 384 schema
- **THEN** `card_embedding` (768) is removed, `card_vec` (384) is created, and the
  dedup fields/edge table are added
- **AND** `DEFINE ACCESS account` is left untouched, so existing 30-day JWTs remain valid

#### Scenario: Legacy schema violations healed before backfill
- **WHEN** cards exist with a NONE value in a non-option `SCHEMAFULL` field
  (e.g. `enrichment_status`)
- **THEN** those fields are set to a valid default in a single `UPDATE` so every
  record is writable, before any backfill `UPDATE` runs

### Requirement: Every active card has a 384-dim embedding
All non-deleted cards SHALL have a unit-length 384-dim `embedding`, produced by the
same `embed()` / `embeddingText()` used on the request path, so semantic search
(`card_vec` KNN) returns them.

#### Scenario: Corpus fully embedded, count preserved
- **WHEN** the backfill completes
- **THEN** `SELECT count() FROM card WHERE embedding IS NONE AND deleted_at IS NONE` is 0
- **AND** total card count is unchanged from the pre-migration backup
- **AND** `array::len(embedding)` is 384

### Requirement: Long-running migrations do not use the hanging WS handle
Batch migrations against the live box SHALL NOT depend on the SurrealDB WS SDK
long-lived connection, which hangs mid-run due to a token/session auto-renewal
`setTimeout` overflow. They SHALL use the stateless HTTP `/sql` endpoint (or a fixed
WS handle with renewal disabled and a per-query timeout).

#### Scenario: Backfill survives to completion
- **WHEN** embedding thousands of cards on the live box
- **THEN** the driver completes without the process stalling at low CPU with frozen
  query progress

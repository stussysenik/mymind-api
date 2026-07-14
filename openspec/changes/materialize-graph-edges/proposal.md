# Materialize graph edges for every user

## Why

`ship-product-v1` (swift-mymind-clone) opened with the premise that the 2D graph
is empty because the Pass C edge backfill never ran. Live diagnosis disproved
that: the backfill ran on 2026-07-06 and its **7,946 semantic edges are intact**
(7,841 owned by the owner account), the deployed `/v1/graph` route returns edges
correctly under record permissions (proven with a planted edge over public
HTTPS), and the client's merge seam works unchanged.

The real defect is in the **live edge writer**. `linkSemantic`
(`src/enrich/queue.ts`) passes `bareId(row.user_id)` as the KNN owner scope, but
`card.user_id` is `record<user> | string` — and for every native-signup user it
is a record. A bare string never equals a record, so the KNN candidate set is
empty and **zero edges are written for every card a native user creates**.
Worse, `refreshSemanticEdges` deletes existing semantic edges before re-linking,
so any card edit (PATCH → `reembedCard`) **silently wipes that card's edges**.
The owner's corpus survived only because no cards were created or edited since
the July 6 backfill (verified live: both counts are 0). E2E reproduction: a
fresh signup with two semantically-near cards, enrichment `done`, embeddings
present — no edge.

This is why every fresh/test account (the sessions in which the "empty graph"
was observed, and every future guest-door signup in WS2) sees an edgeless graph.

## What Changes

- **Fix** `linkSemantic`: pass `user_id` as stored (`RecordId | string`), never
  bare — one line, both write paths (enrichment + re-embed) share it.
- **Test** the seam: a record-owned user's re-embed materializes an edge visible
  through `GET /v1/graph` (write path + read path in one loop). Red before the
  fix, green after.
- **Deploy**, then re-run the idempotent Pass C driver
  (`scripts/backfill-http.ts edges`) against live — it is immune to the bug
  (owner scoping stays server-side via `LET`) — to heal any cards enriched
  through the broken path, and remove the diagnosis artifacts (probe user, its
  2 cards, 1 planted edge).

## Impact

- Affected specs: `semantic-graph` (ADDED — the edge-materialization guarantee).
- Affected code: `src/enrich/queue.ts` (one line + comment),
  `src/routes.test.ts` (new describe block).
- Live data: Pass C re-run (idempotent, delete-then-relate per card) + deletion
  of three diagnosis records. Snapshot taken before mutation per the
  `ship-product-v1` prod-data guardrail.
- Threshold tuning (ship-product-v1 task 1.4) stays relevant: inspect the degree
  distribution after the re-run; tune `SEMANTIC_EDGE_THRESHOLD` by env only.

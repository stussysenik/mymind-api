# Extract Shared Data Backend

## Why
The mymind product is re-implemented across five stacks (Next, Nuxt, Redwood,
Swift, Laravel). Today each repo re-writes the same card/search/graph logic
against the database — e.g. `nuxt-app/server/utils/cardRepo.ts` and
`next-app/src/app/api/cards/route.ts` are parallel implementations of one thing,
and Swift/Laravel can't reuse either. This is duplicated, drifts, and blocks
new native clients.

A single shared backend removes the duplication and is the only place that can
hold the database credentials and present one contract to every language.

## What Changes
- **NEW** standalone `mymind-api` service — Elysia on Bun — that owns SurrealDB
  Cloud and exposes the card/search/graph surface over HTTP.
- **NEW** one contract for all stacks: Eden typed client for TS, OpenAPI document
  for Swift and Laravel/PHP.
- **NEW** native SurrealDB auth (`DEFINE ACCESS` + JWT). Supabase is retired as a
  runtime dependency; it survives only as the one-time corpus import source.
- The corpus (3,227 cards) is migrated Supabase → SurrealDB Cloud once.
- Each downstream stack repo becomes a thin client (tracked by per-repo
  `consume-mymind-api` changes).

## Impact
- Affected specs: `data-api` (ADDED), `auth` (ADDED)
- New repo `mymind-api`; deploy target Hetzner (`byoa`).
- Downstream repos drop their private DB logic in follow-up changes.
- Requires a Surreal Cloud instance (`SURREAL_URL` wss + `SURREAL_TOKEN`) before
  the live migration; all code is env-driven so this is a connection swap.

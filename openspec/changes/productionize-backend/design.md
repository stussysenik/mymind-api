# Design

## Context
mymind-api is a single long-running Bun/Elysia service (Bun forced a Hetzner box,
not serverless — see `extract-shared-data-backend`). It owns the only database
handle in the constellation. This change makes it production-complete: it can
authenticate clients, enrich cards, survive on its own box, and keep an off-box
backup. The driving constraint is the §1 essentialist axiom — add the smallest
machinery that makes each capability real, nothing speculative.

## Key Decisions

### Decision: In-process enrichment, not Temporal
The Nuxt prototype used Temporal for durable retries. Temporal needs a server plus
a separate worker process — heavy for a single Bun service whose enrichment is two
idempotent HTTP calls (scrape, NIM). Instead:
- On create, enqueue the card id into an in-process, concurrency-capped queue
  (which also caps NIM request rate) and return immediately — the <200ms optimistic
  response is unchanged.
- A worker drains the queue: scrape → enrich → `UPDATE` via the **system**
  connection (the request's user-scoped connection is already closed by then; the
  card already carries `user_id`, so the system connection is correct and safe).
- Durability: each card carries `enrichment_status` (`pending` | `done` | `failed`).
  On boot the service sweeps `pending` rows back into the queue, so a crash loses no
  work. This is right-sized durability — crash recovery without a workflow engine.

**Trade-off.** No cross-process orchestration, no exactly-once. Acceptable: the
pipeline is idempotent (re-enriching overwrites the same fields). Revisit Temporal
only if enrichment grows multi-step / fan-out beyond what one box can hold.

### Decision: enrichment is title/tags/summary/image only — embeddings deferred
The ported NIM path produces a title, 3–5 tags, a one-sentence summary, and an OG
image. Vector embeddings (NIM embeddings + the commented-out HNSW index in
`schema.surql`) are NOT in scope: the embedding dimension isn't frozen and BM25 FTS
already serves search. Adding embeddings later is purely additive — the `embedding`
field already exists and it is one more worker step.

### Decision: auth endpoints proxy Surreal; the API stays stateless
`POST /v1/auth/signup|signin` open a connection, call Surreal `signup`/`signin`
against the `account` access method, and return the minted JWT. The API stores no
sessions — the JWT is the whole auth state. Shells keep it and send it as
`Authorization: Bearer`. These are the only unauthenticated `/v1` routes.

### Decision: Supabase backup is a one-way scheduled mirror, not dual-write
Dual-writing every mutation to Supabase would double write latency and burn
free-tier usage. Instead a nightly Coolify scheduled task runs `bun run backup`:
page Surreal cards via the system connection and upsert into the Supabase `cards`
table (REST, `Prefer: resolution=merge-duplicates`). Surreal stays the single
source of truth; Supabase is a cold, off-box copy. The run is incremental (only
rows with `updated_at` past the last run) so free-tier limits stay safe. RPO ≈ 24h,
which is appropriate for a backup.

### Decision: self-hosted topology — Surreal is never public
Coolify runs two services on the byoa box: `surrealdb` (official image, persistent
volume, file backend) and `mymind-api` (Bun). The API reaches Surreal over the
internal Docker network (`ws://surrealdb:8000/rpc`); Surreal publishes no port.
Coolify fronts only the API with a domain + Let's Encrypt TLS. The database is
unreachable from the internet; the sole public surface is the authenticated API.
All of this is a connection-string change — the code is already env-driven.

## Risks / Trade-offs
- In-process queue is lost on a hard crash mid-flight → mitigated by the `pending`
  sweep on boot (worst case: a card re-enriches, which is idempotent).
- Backup is eventually-consistent (up to ~24h stale) → acceptable for a backup.
- Self-hosting means we own durability → mitigated by the off-box Supabase mirror
  plus the Surreal persistent volume (snapshot-able by Coolify/Hetzner).

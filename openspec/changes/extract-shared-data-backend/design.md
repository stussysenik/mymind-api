# Design

## Context
Five stack repos, one product. The data layer must be written once and consumed
by both TS and non-TS clients. SurrealDB is chosen because its multi-paradigm
engine (documents + `RELATE` graph edges + HNSW vectors) collapses what would
otherwise be Postgres + a graph layer + a vector store into one store and one
query language — the single biggest reason the data logic stays small.

## Key Decisions

### Decision: One deployed service, not a shared library
TS stacks *could* import a shared package, but Swift and Laravel cannot. A
deployed HTTP service is the only seam every language shares. The stacks become
thin clients; their per-framework server layers are thin pass-throughs at most.
- **Alternatives**: shared npm package (excludes Swift/PHP); per-stack servers
  over a shared package (re-introduces drift, still excludes non-TS).

### Decision: Elysia + Eden + OpenAPI (not tRPC)
tRPC is TypeScript-only with no IDL, so it cannot serve Swift/PHP. Elysia emits
both an Eden typed client (tRPC-grade DX, zero codegen) for TS stacks AND an
OpenAPI document for Swift/PHP from the same TypeBox route schemas. Bun runtime
fits the constellation's native-speed theme. (Bun does not run on Cloudflare
Workers — hence Hetzner, not Workers, for this service.)

### Decision: Native SurrealDB auth, not Supabase
Surreal's `DEFINE ACCESS` mints and verifies JWTs and enforces record-level
permissions. The API opens each request connection as the caller, so scoping is
the database's job, not hand-written filters. Supabase is fully retired except as
the one-time import source — removing a whole runtime dependency.

### Decision: Per-request authenticated connection
Each request authenticates a fresh Surreal connection with the caller's token and
closes it after the response. The service holds no ambient god credentials on the
request path; the system connection (root) is reachable only by migrations and
the import script.

## Risks / Trade-offs
- Per-request connect/auth adds latency vs a pooled god connection — acceptable
  for correctness; revisit with a per-user pool if measured hot.
- Surreal Cloud must exist before live cutover — mitigated: all code is env-driven,
  so local self-host and cloud are identical but for `SURREAL_URL`/`SURREAL_TOKEN`.

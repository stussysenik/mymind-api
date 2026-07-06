# Project: mymind-api

The single shared data backend for the mymind constellation — one application
re-implemented across five stacks (Next, Nuxt, Redwood, Swift, Laravel). The
frontends are the showcase; the data layer lives here, written once.

## Stack (locked)
- **Server**: Elysia on Bun
- **Database**: self-hosted SurrealDB (doc + graph + vector in one engine) on the
  Hetzner/Coolify `byoa` box — private to the internal network, never public.
- **Auth**: native SurrealDB `DEFINE ACCESS` + JWT (signup/signin at `/v1/auth`)
- **Enrichment**: in-process background pipeline (Open Graph scrape + LLM), provider
  chain **Cerebras (primary) → NVIDIA NIM (fallback) → deterministic heuristic**
  (credential-free); no Temporal
- **Backup**: Supabase kept as a nightly one-way backup mirror (`bun run backup`)
- **Contract**: Eden typed client (TS stacks) + OpenAPI (Swift, Laravel/PHP);
  browser shells allowed cross-origin via `CORS_ORIGINS`
- **Deploy**: Coolify-managed on the Hetzner `byoa` box — the git repo's
  `compose.yaml` is the single source of truth; public HTTPS via Traefik + Let's
  Encrypt, SurrealDB private. Push to git → Coolify redeploys (`bun run deploy`).

## Conventions
- Requests authenticate as the calling user; SurrealDB record permissions enforce
  scoping — handlers never hand-write `WHERE user_id = …`.
- Every route schema is TypeBox (`t`), so validation and the OpenAPI doc share one
  definition.
- The data layer holds the ONLY database handle in the constellation.

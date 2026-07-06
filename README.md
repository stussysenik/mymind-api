# mymind-api

**The single shared data backend for the mymind constellation.** One app is
re-implemented across five stacks (Next, Nuxt, Redwood, Swift, Laravel) — the
*frontends* are the showcase; the *data layer is written exactly once, here.*

```
                 ┌──────────────────────────────────────────┐
                 │  mymind-api  (Elysia · Bun · Hetzner)     │
                 │  • self-hosted SurrealDB (data + identity)│
                 │  • native Surreal auth (DEFINE ACCESS)    │
                 │  • cards · search · graph · weave         │
                 │  • public HTTPS + CORS  (Coolify/Traefik) │
                 └───────────────────┬──────────────────────┘
            Eden (typed, TS)         │         OpenAPI (/openapi/json)
        ┌──────────┬─────────────────┼──────────────┬─────────────┐
     next-app   nuxt-app         redwood-app     swift-clone   laravel-clone
```

## Why it exists
Every stack repo was re-writing the same card/search/graph logic against the DB.
This service is the one place that logic lives. Stacks consume it as **thin
clients** — no DB driver, no DB credentials, no query logic on their side — over
one stable, versioned, public HTTPS contract.

## The contract — one definition, every language
All clients hit the versioned `/v1` base over HTTPS and authenticate with a JWT
bearer minted by `/v1/auth/signin` — identical for web and mobile.

- **TS stacks** (next/nuxt/redwood) import the typed Eden client — zero codegen,
  types flow straight from the server:
  ```ts
  import { createClient } from '@mymind/api/client'
  const api = createClient('https://<api-domain>', userJwt)
  const { data } = await api.v1.cards.get({ query: { view: 'active' } })
  ```
- **Swift & Laravel/PHP** generate a client from the OpenAPI document served at
  `GET /openapi/json` (Elysia emits it automatically from the route schemas).
- **Browser shells** are allowed cross-origin via a `CORS_ORIGINS` allowlist;
  native/phone bearer clients need no CORS.

## Stack (locked — see `openspec/`)
| Concern | Choice |
|---|---|
| Server | **Elysia** on **Bun** |
| Database | **Self-hosted SurrealDB** — multi-paradigm (doc + graph + vector), so no separate vector/graph stores. Private to the internal network; never public. |
| Auth | **Native Surreal** `DEFINE ACCESS` + JWT (signup/signin at `/v1/auth`) |
| Enrichment | Background pipeline: **Cerebras** (primary) → **NVIDIA NIM** (fallback) → deterministic heuristic (credential-free) |
| Backup | **Supabase** kept as a nightly one-way backup mirror (`bun run backup`) |
| Deploy | **Coolify-managed** on the Hetzner `byoa` box — public HTTPS via Traefik + Let's Encrypt; SurrealDB stays private. See `OPERATIONS.md`. |

## Run locally
```bash
bun install
cp .env.example .env        # point SURREAL_URL at a local Surreal; set CORS_ORIGINS
bun run schema              # apply src/schema.surql
bun run dev                 # → http://localhost:3000  (docs: /openapi)
```

## Deploy
The git repo's `compose.yaml` is the **single source of truth**; Coolify pulls and
runs it. Deploying an update is: **push to git → Coolify redeploys.**
```bash
bun run deploy              # triggers the Coolify redeploy + polls /health over HTTPS
```
Full runbook (logs, health, backup/restore, secrets, the mental model) is in
[`OPERATIONS.md`](./OPERATIONS.md).

## API surface
| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | liveness — `{status:"ok"}` (no auth) |
| POST | `/v1/auth/signup` · `/v1/auth/signin` | mint a Surreal JWT |
| GET | `/v1/cards` | list (`view`, `type`, `tag`, `fold`, `limit`, `offset`) |
| POST | `/v1/cards` | create (enriched in background) |
| GET | `/v1/cards/:id` | fetch one |
| PATCH | `/v1/cards/:id` | update (title/content/tags) |
| DELETE | `/v1/cards/:id` | soft-delete |
| POST | `/v1/cards/:id/archive` · `/restore` | lifecycle |
| GET | `/v1/cards/:id/similar` | vector-nearest neighbours |
| GET | `/v1/cards/:id/group` | duplicate group members |
| GET | `/v1/search?q=` | exact + semantic (vector) search |
| GET | `/v1/graph` | nodes + `related` edges |
| POST | `/v1/weave` | synthesize a new note across source cards |

Auth: every `/v1` route requires `Authorization: Bearer <surreal-jwt>`. The token
is minted by Surreal signup/signin; the API opens a per-request connection as
that user, so SurrealDB record permissions enforce scoping — not app code.

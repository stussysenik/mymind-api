# mymind-api

**The single shared data backend for the mymind constellation.** One app is
re-implemented across five stacks (Next, Nuxt, Redwood, Swift, Laravel) — the
*frontends* are the showcase; the *data layer is written exactly once, here.*

```
                 ┌──────────────────────────────────────────┐
                 │  mymind-api  (Elysia · Bun · Hetzner)     │
                 │  • owns SurrealDB Cloud (data + identity) │
                 │  • native Surreal auth (DEFINE ACCESS)    │
                 │  • cards · search · graph                 │
                 └───────────────────┬──────────────────────┘
            Eden (typed, TS)         │         OpenAPI (/openapi)
        ┌──────────┬─────────────────┼──────────────┬─────────────┐
     next-app   nuxt-app         redwood-app     swift-clone   laravel-clone
```

## Why it exists
Every stack repo was re-writing the same card/search/graph logic against the DB.
This service is the one place that logic lives. Stacks consume it as **thin
clients** — no DB driver, no DB credentials, no query logic on their side.

## The contract — one definition, every language
- **TS stacks** (next/nuxt/redwood) import the typed Eden client — zero codegen,
  types flow straight from the server:
  ```ts
  import { createClient } from '@mymind/api/client'
  const api = createClient('https://api.mymind…', userJwt)
  const { data } = await api.v1.cards.get({ query: { view: 'active' } })
  ```
- **Swift & Laravel/PHP** generate a client from the OpenAPI document served at
  `GET /openapi/json` (Elysia emits it automatically from the route schemas).

## Stack (locked — see `openspec/`)
| Concern | Choice |
|---|---|
| Server | **Elysia** on **Bun** |
| Database | **SurrealDB Cloud** — multi-paradigm (doc + graph + vector), so no separate vector/graph stores |
| Auth | **Native Surreal** `DEFINE ACCESS` + JWT (Supabase fully retired) |
| Deploy | **Hetzner** (`byoa` box), co-located with Surreal Cloud |

## Run locally
```bash
bun install
cp .env.example .env        # point SURREAL_URL at local or Surreal Cloud
bun run schema              # apply src/schema.surql
bun run import -- --truncate   # one-time: pull the corpus from Supabase
bun run dev                 # → http://localhost:3000  (docs: /openapi)
```

## API surface (`/v1`)
| Method | Path | Purpose |
|---|---|---|
| GET | `/v1/cards` | list (`view`, `type`, `tag`, `limit`, `offset`) |
| POST | `/v1/cards` | create |
| GET | `/v1/cards/:id` | fetch one |
| PATCH | `/v1/cards/:id` | update (title/content/tags) |
| DELETE | `/v1/cards/:id` | soft-delete |
| POST | `/v1/cards/:id/archive` · `/restore` | lifecycle |
| GET | `/v1/search?q=` | keyword search (FTS/vector-ready) |
| GET | `/v1/graph` | nodes + `related` edges |

Auth: every `/v1` route requires `Authorization: Bearer <surreal-jwt>`. The token
is minted by Surreal signup/signin; the API opens a per-request connection as
that user, so SurrealDB record permissions enforce scoping — not app code.

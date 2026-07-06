# Connect any frontend shell to the backend

The backend is a fixed dependency now — point a shell at the URL and go.

**Base URL:** `https://api.178.105.136.131.sslip.io` (real HTTPS, self-healing, corpus
migrated + embedded). Local dev origins already allowlisted for CORS:
`http://localhost:3000` (Next), `http://localhost:5173` (Vite/Nuxt), `http://localhost:8080`.

## Auth contract (all shells)
Stateless JWT. No sessions.
- `POST /v1/auth/signup` `{email, password}` → `{ token }`
- `POST /v1/auth/signin` `{email, password}` → `{ token }`
- Every call after: header `Authorization: Bearer <token>`

## TS shells (Next / Nuxt / Redwood) — zero codegen
Import the Eden client; types flow from the server's `App` type.
```ts
import { createClient } from 'mymind-api/src/client' // or copy src/client.ts
const api = createClient('https://api.178.105.136.131.sslip.io', userJwt)
const { data } = await api.v1.cards.get({ query: { view: 'active' } })
```

## Swift / PHP / anything else — OpenAPI
Generate from `https://api.178.105.136.131.sslip.io/openapi/json`. Native (non-browser)
clients don't touch CORS.

## Core endpoints
- `GET  /v1/cards?view=active|archived|deleted`
- `POST /v1/cards` `{type, title?, content?, url?, tags?}` → card (auto-embedded + deduped)
- `GET  /v1/search?q=<text>` → `{ cards: [...] }` (semantic KNN over 384-dim `card_vec`)
- `GET  /v1/graph` (semantic edges — sparse until Pass C follow-up runs)
- `GET  /health` → `{status:"ok"}`

## When you deploy a shell to a real URL
Add its origin to `CORS_ORIGINS` on the box (`/data/mymind-api/.env`) and
`docker compose up -d api`. Until then, local dev works out of the box.

# mymind-api

One Elysia service that owns cards, search and graph data for five mymind frontends.

**Reviewed 2026-11-27** · 2026-06-28 → 2026-07-17 · 8 commits

- **What it is** — Bun service backed by self-hosted SurrealDB, deployed on Hetzner via Coolify
- **Focus** — Five stacks rewriting the same card, search and graph logic against a database
- **Learning outcome** — Consume one versioned `/v1` HTTPS contract via typed Eden clients or generated OpenAPI clients
- **Innovation** — Each request opens Surreal as the caller, so record permissions enforce ownership; no app-side scoping code
- **Build** — 19 days, 8 commits

## Screenshots / evidence

No captured visual surface — backend-only service; no UI to photograph

## Run

```bash
bun install
cp .env.example .env
bun run schema
bun run dev
bun run deploy
```

## Details

SurrealDB supplies document, graph and vector storage in one engine; Cerebras enriches with NIM fallback and a credential-free heuristic. Supabase mirrors nightly backups.

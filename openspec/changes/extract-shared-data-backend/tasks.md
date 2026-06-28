# Tasks

## 1. Service scaffold
- [x] 1.1 Bun + Elysia project, TypeBox route schemas, OpenAPI plugin
- [x] 1.2 SurrealDB connection seam (per-request user conn + system conn)
- [x] 1.3 Native-auth plugin (Bearer → authenticated per-request connection)
- [x] 1.4 Eden client export for TS consumers

## 2. Data surface (`/v1`)
- [x] 2.1 cards: list / get / create / patch / delete / archive / restore
- [x] 2.2 search (keyword; FTS/vector-ready)
- [x] 2.3 graph (nodes + `related` edges)

## 3. Schema + identity
- [x] 3.1 `schema.surql`: card/space/related + FTS index
- [x] 3.2 `DEFINE ACCESS` account (signup/signin) + record permissions

## 4. Migration
- [x] 4.1 Supabase → Surreal import script (idempotent, paged)
- [ ] 4.2 Provision Surreal Cloud; set `SURREAL_URL`/`SURREAL_TOKEN` (BLOCKED: needs user login)
- [ ] 4.3 Apply schema + run import against cloud; verify count == 3,227

## 5. Verify + deploy
- [ ] 5.1 `bun install` + `bun run typecheck` clean
- [ ] 5.2 Smoke: signup → create → list → search → graph against cloud
- [ ] 5.3 Containerize + deploy to Hetzner `byoa`; health check green
- [ ] 5.4 Publish `@mymind/api` types + OpenAPI doc for downstream consumers

# Tasks

## 1. Auth endpoints (unblocks thin clients)
- [x] 1.1 `src/routes/auth.ts`: `POST /v1/auth/signup` + `/signin` → Surreal `account` access, return JWT
- [x] 1.2 TypeBox request/response schemas (feed OpenAPI); mount unauthenticated under `/v1`
- [x] 1.3 Smoke: signup → receive JWT → call `GET /v1/cards` with it
- [x] 1.4 Fix: auth `onError` made `as: 'scoped'` so unauth → 401 (was 500) across route groups

## 2. Enrichment pipeline (ported from nuxt-app, Temporal dropped)
- [x] 2.1 Port `src/enrich/scrape.ts` (Open Graph) + `src/enrich/nim.ts` (NIM + heuristic fallback)
- [x] 2.2 `src/enrich/queue.ts`: in-process concurrency-capped queue + worker using the system connection
- [x] 2.3 Add `enrichment_status` field (`pending`|`done`|`failed`) to `card` in `schema.surql`
- [x] 2.4 `POST /v1/cards` enqueues enrichment after create; create response unchanged (<200ms)
- [x] 2.5 Startup sweep: requeue cards with `enrichment_status = 'pending'`
- [x] 2.6 Mark imported corpus `done` in `import-from-supabase.ts` (don't re-enrich ~3k cards)

## 3. Supabase backup mirror
- [x] 3.1 `scripts/backup-to-supabase.ts`: page Surreal (system conn) → upsert Supabase `cards`
- [x] 3.2 Incremental by `updated_at` (persist last-run marker in `meta:backup`); add `bun run backup` script
- [~] 3.3 Idempotent upsert (`resolution=merge-duplicates`); Surreal-side queries verified live —
        Supabase REST upsert itself runs at deploy (needs SUPABASE creds; reuses the proven importer pattern)

## 4. Self-hosted deploy (Coolify / Hetzner)
- [x] 4.1 `Dockerfile` (official Bun image) for mymind-api
- [x] 4.2 `compose.yaml`: `surrealdb` (private, persistent volume, file backend) + `api` (internal net only)
- [x] 4.3 Document Coolify scheduled task for nightly `bun run backup` (compose.yaml header)
- [x] 4.4 Update `project.md`: Database = self-hosted SurrealDB; Supabase = backup mirror

## 5. Provision + verify
- [x] 5.1 `bun install` + `bun run typecheck` clean
- [x] 5.2 Local smoke vs `surreal start` (3.x): signup → create → enrich (live OG scrape) → get →
        archive/restore → patch → soft-delete → search → cross-user scoping. All green.
- [ ] 5.3 (USER) Deploy services on Coolify; apply schema; run import; verify count == corpus size
- [ ] 5.4 (USER) Health check green over HTTPS; point the first shell (nuxt) at the live API

## 6. SurrealDB 2.x → 3.x compatibility fixes (surfaced by the live smoke)
- [x] 6.1 `string::is::email` → `string::is_email`
- [x] 6.2 `FLEXIBLE TYPE object` → `TYPE object FLEXIBLE`
- [x] 6.3 `$auth.id` → `$auth` (in 3.x `$auth` IS the record id) — defaults + all record permissions
- [x] 6.4 `type::thing()` → `type::record()` (get/patch/delete/archive/restore)
- [x] 6.5 `OPTION IMPORT;` prepended to `schema.surql` (required by `surreal import` on 3.x)
- [x] 6.6 Unused 2.x `SEARCH` FTS index commented out (search uses CONTAINS scan; 3.x DDL TBD)
- [x] 6.7 `src/serialize.ts`: normalize SDK `RecordId`/`Datetime` → plain JSON; `CardSchema` optionals fixed

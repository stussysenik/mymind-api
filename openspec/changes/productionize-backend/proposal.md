# Productionize Backend

## Why
`extract-shared-data-backend` made the core card/search/graph surface
code-complete, but three things still block the shells from actually depending on
the API:

1. **No way to authenticate over HTTP.** Surreal `DEFINE ACCESS` exists, but the
   API exposes no signup/signin route. Thin clients hold no database handle, so
   they cannot mint a JWT — the entire thin-client model is unreachable without it.
2. **Enrichment lives in the wrong repo.** The optimistic save → AI-enrich flow
   (Open Graph scrape → NIM title/tags/summary) is implemented in
   `nuxt-app/server/temporal`, so only Nuxt gets it. Moved into the backend, every
   shell gets enriched cards for free.
3. **No durable home, no backup.** The service has never been deployed; once the
   corpus is migrated it would live only in one Surreal instance.

This change also supersedes two earlier decisions:

- **Surreal Cloud → self-hosted on the existing Hetzner/Coolify box.** The API is
  the only thing that talks to Surreal, so co-locating them means Surreal needs no
  public endpoint at all — simpler and more private than Cloud, at ~$0 marginal cost.
- **"Supabase fully retired" → Supabase kept as a throttled backup mirror.** Surreal
  is the canonical live store; a scheduled job mirrors it into the (free-tier)
  Supabase project as an off-box backup, throttled to stay within free usage.

## What Changes
- **NEW `enrichment` capability** — creating a card kicks off background enrichment
  (Open Graph scrape + NIM title/tags/summary/image), in-process and
  crash-recoverable via a persisted `enrichment_status`. No Temporal (see design).
- **NEW auth endpoints** — `POST /v1/auth/signup` and `POST /v1/auth/signin` proxy
  Surreal's `account` access method and return a JWT, so shells authenticate over HTTP.
- **NEW `backup-mirror` capability** — a scheduled `bun run backup` exports Surreal
  cards into Supabase via idempotent upsert, throttled (nightly, incremental) to
  respect free-tier usage; Supabase is never on the request path.
- **NEW `deployment` capability** — self-hosted topology on Coolify/Hetzner:
  SurrealDB (private, persistent volume) + mymind-api (HTTPS) + backup cron.
- Each shell is cut over in a follow-up `consume-mymind-api` change (one per repo).

## Impact
- Affected specs: `enrichment` (ADDED), `auth` (ADDED endpoints),
  `backup-mirror` (ADDED), `deployment` (ADDED).
- New code: `src/enrich/*`, `src/routes/auth.ts`, `scripts/backup-to-supabase.ts`,
  `Dockerfile`, `compose.yaml`; one new card field (`enrichment_status`).
- Ports `scrapeOpenGraph` + `enrichCard` (with heuristic fallback) from `nuxt-app`;
  Temporal is dropped.
- `project.md` updated: Database = self-hosted SurrealDB; Supabase = backup mirror.
- The only blocker is the user provisioning the Coolify SurrealDB + API services.

# Tasks

## 1. Canonicalize the single source of truth (repo)
- [x] 1.1 Reconcile `compose.yaml` with reality: Cerebras envs (`CEREBRAS_API_KEY`,
        `CEREBRAS_MODEL`, `CEREBRAS_BASE`) + keep NIM as fallback, add `CORS_ORIGINS`,
        confirm SurrealDB has no `ports:` and mounts `mymind-surreal-data`
- [x] 1.2 Delete the drift: remove `scripts/migrate-to-cloud.sh` and the `migrate:cloud`
        package script (they target Surreal Cloud — contradicts self-hosting)
- [x] 1.3 Add `scripts/deploy.sh` + `bun run deploy` documenting the one path
        (git push → Coolify redeploy; script wraps the trigger + health poll)

## 2. Universal client access
- [x] 2.1 Add `@elysiajs/cors` to `src/app.ts`, origin-allowlisted via `CORS_ORIGINS`,
        allowing the `Authorization` header + credentials; add `CORS_ORIGINS` to `.env.example`
- [x] 2.2 Verify `GET /openapi/json` builds and covers all `/v1` + `/v1/auth` routes
        (existing test in `src/routes.test.ts` stays green)
- [x] 2.3 Smoke: a cross-origin browser `fetch` (allowed origin) succeeds; disallowed
        origin is not echoed (preflight verified). Phone bearer flow covered by 5.2.

## 3. Managed, public deployment (Coolify)
- [~] 3.1 Converged the stack from the repo `compose.yaml` (+ `compose.override.yaml`)
        ON the box with `restart:unless-stopped` (self-healing, reboot-survivable).
        NOT wired as a Coolify GitHub resource — that needs the dashboard (repo OAuth);
        deferred. Traefik/Let's Encrypt already front it.
- [x] 3.2 Data-preserving convergence: pinned volume `mymind-surreal-data` by name;
        `SELECT count() FROM card` = **3251** and `user` = **18**, unchanged before/after.
        Off-box safety export taken first (`backups/pre-unify-*.surql`, 44 MB).
- [x] 3.3 Public HTTPS via Traefik on `api.178.105.136.131.sslip.io` (magic domain, zero
        DNS) + Let's Encrypt TLS; `GET /health` = `{status:"ok"}` HTTP 200 from off the box.
- [ ] 3.4 Nightly `bun run backup` as a scheduled task — deferred with the Coolify
        resource wiring (needs the dashboard). Manual `export:local` works meanwhile.

## 4. Docs = truth
- [x] 4.1 Rewrite `README.md`: self-hosted Surreal, Cerebras enrichment, public HTTPS
        base URL, full surface (`/v1/auth/*`, `/health`, enrichment), CORS note
- [x] 4.2 Update `openspec/project.md`: enrichment = Cerebras provider chain;
        deploy = Coolify-managed, public HTTPS on the byoa box
- [x] 4.3 Add `OPERATIONS.md` runbook: deploy, logs, health, backup, restore, secrets,
        and the "one source of truth" mental model

## 5. Verify + commit
- [x] 5.1 `bun run typecheck` + `bun test` green (25 pass / 0 fail)
- [x] 5.2 End-to-end from OFF the box over HTTPS: signup (JWT) → create (200) → search
        (200) against `https://api.178.105.136.131.sslip.io`. Enrichment runs async
        (Cerebras). NOTE: verified with the data-compatible image (see blocker below).
- [ ] 5.3 Commit + push — deferred: the working tree mixes this change with unrelated
        WIP (the 384-dim re-embed migration); needs a scoped commit, user to steer.

## ⚠️ Blocker discovered — code/data divergence (separate change)
The repo's app code (committed AND working copy) uses **384-dim bge-small embeddings +
a `dupe_key` dedup schema**, but the live corpus has **768-dim vectors + the old
schema**. A fresh build of the repo therefore 500s on create/search against live data.
The box runs the last **data-compatible** image (`mymind-api:rollback`, 768-dim). Shipping
the repo's app code requires a **re-embed of all 3251 cards** (`scripts/backfill-semantics.ts`)
— out of unify-deployment's "no schema changes" scope. Track as its own change.

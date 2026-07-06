# Unify Deployment — one source of truth, always serving, universal

## Why
The backend works but cannot be *depended on*, because there is no single
authoritative definition of how it runs. Three copies disagree:

1. **The repo** (`compose.yaml`, `README`) still describes Surreal **Cloud**,
   **NVIDIA NIM**, and Supabase "fully retired" — none of which is true.
2. **`/data/mymind-api/compose.yaml` on the box** describes a NIM-based compose
   whose service names don't match what's running.
3. **What actually runs** is three hand-started `docker run` containers
   (`mymind-api:local`, `mymind-surreal`, `mymind-client`) using **Cerebras**
   enrichment — not created by any compose file, not managed by Coolify, and
   **exposed to nothing off-box** (no published port, no domain, no HTTPS).

The consequence: there is no reproducible "deploy" and no public endpoint. A shell
cannot point at a stable URL, and shipping a backend change means recalling an
undocumented `docker run` incantation. The shells cannot treat the backend as a
fixed dependency until this is fixed.

This change collapses the three copies into **one source of truth — the git repo —
deployed reproducibly, managed so it self-heals, and served publicly over HTTPS
with CORS**, so every shell (web AND phone) consumes one identical contract and the
backend simply *serves*.

## What Changes
- **Single source of truth.** The repo's `compose.yaml` becomes the *only*
  deployment definition. The divergent on-box compose and the contradictory
  `scripts/migrate-to-cloud.sh` (targets Surreal Cloud — the opposite of
  self-hosting) are deleted. `compose.yaml` is reconciled to reality (Cerebras
  envs, CORS origins) and made the thing that is actually deployed.
- **Managed, self-healing lifecycle.** The stack is imported as a Coolify resource
  (auto-restart, one-click/one-command redeploy, logs, scheduled tasks) — replacing
  bare `docker run`. Deploying an update becomes `git push` → redeploy.
- **Public HTTPS, universal reach.** Coolify/Traefik fronts the API on a stable
  domain with Let's Encrypt TLS (Coolify magic `sslip.io` domain by default — zero
  DNS; a custom domain is an additive swap later). SurrealDB stays private.
- **Universal client access.** Add CORS (origin-allowlisted) so browser shells can
  call the API cross-origin; the existing OpenAPI doc (`/openapi/json`) + typed Eden
  client already cover native/phone (Swift) and PHP. All resource routes stay under
  the versioned `/v1` base with JWT-bearer auth over HTTPS.
- **Data-preserving convergence.** The running stack is recreated under compose
  reusing the existing `mymind-surreal-data` volume, so the live corpus is retained
  (verified by count), not re-imported.
- **Docs become truth.** `README`, `openspec/project.md` are corrected (self-hosted
  Surreal, Cerebras enrichment, public HTTPS base URL, auth/health/enrichment
  surface); a new `OPERATIONS.md` runbook teaches the day-to-day workflow.

## Impact
- **Affected specs:** `deployment` (ADDED — single-source reproducibility, managed
  lifecycle, stable public HTTPS endpoint); `client-contract` (ADDED — universal
  cross-origin access, language-neutral contract, stable versioned base URL).
- **Affected code/files:** `compose.yaml` (canonicalized), `src/app.ts` (CORS),
  `scripts/deploy.sh` + `bun run deploy`, `.env.example` (`CORS_ORIGINS`),
  `README.md`, `openspec/project.md`, new `OPERATIONS.md`; **delete**
  `scripts/migrate-to-cloud.sh` + the `migrate:cloud` script.
- **No API route or schema changes** — this is deployment, contract-exposure, and
  docs only.
- **Supersedes** `productionize-backend` deploy tasks 5.3/5.4 (which assumed a clean
  Coolify deploy that never happened as specified); inherits its private-DB,
  persistence, and backup requirements.

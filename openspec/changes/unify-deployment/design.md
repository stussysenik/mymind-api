# Design

## Context
The backend is functionally complete and running on the Hetzner `byoa` box, but its
deployment drifted away from any written definition (see proposal). The driving
constraint is the §1 essentialist axiom: add the smallest machinery that makes the
deployment *reproducible, self-healing, and publicly reachable* — nothing
speculative. This change touches infrastructure and a live box, so every decision
below is optimized for "one obvious way, no data loss, minimal blast radius."

## Key Decisions

### Decision: Coolify manages the stack; the git repo remains the source of truth
Options were (a) Coolify-managed, (b) a laptop `deploy.sh` that ssh's in and runs
`docker compose`, (c) leave bare `docker run`. Chosen: **Coolify-managed**, because
the goal is "the backend just serves" — Coolify gives auto-restart, a redeploy
button, streamed logs, secret management, and scheduled tasks (the nightly backup)
out of the box, and it is the most teachable day-to-day surface. Coolify pulls the
**repo's** `compose.yaml`, so git stays authoritative — Coolify is the executor, not
a second source of truth.

**Trade-off.** Coolify owns the container lifecycle, so the deploy path is "push to
git → Coolify redeploys," not a raw shell command. Acceptable: it is simpler and
safer than a hand-rolled script, and the underlying `docker compose` is still
inspectable via `ssh hetzner` for the runbook's "under the hood" section.

### Decision: default to Coolify's magic domain; custom domain is additive
"Universal for phones and web" requires a stable, TLS-terminated public URL. A
custom domain needs DNS the user may not have ready. Coolify auto-generates a
`*.sslip.io` domain bound to the box IP with a real Let's Encrypt certificate and
**zero DNS setup**. Chosen: **magic domain by default** so the API is universally
reachable immediately; pointing a custom `api.<domain>` at it later is a one-field
change in Coolify. This unblocks the whole change without waiting on the user.

### Decision: data-preserving convergence — reuse the existing volume
The live corpus is in the named volume `mymind-surreal-data` (RocksDB at
`/data/mymind.db`). The compose SurrealDB service is configured to mount that exact
volume, so recreating the stack under compose retains all data — **no re-import**.
Verification is a card-count check before and after. The `mymind-client` container
reconnects over the internal network after the swap (~30s blip, acceptable).

### Decision: CORS at the edge, origin-allowlisted via env
Browser shells (Next/Nuxt/Redwood) call the API cross-origin and need CORS; native
phone clients (Swift) do not. Rather than wildcard-open the API, add `@elysiajs/cors`
driven by a `CORS_ORIGINS` allowlist (the shells' dev + prod origins), permitting the
`Authorization` header and credentials. This keeps the "universal" reach without
turning the authenticated API into an open CORS target.

### Decision: kill the drift explicitly
`scripts/migrate-to-cloud.sh` + the `migrate:cloud` package script target SurrealDB
**Cloud** — the exact opposite of the self-hosted decision — and are a live trap for
"one source of truth." They are deleted. The divergent `/data/mymind-api/compose.yaml`
on the box is replaced by the Coolify-pulled repo compose so only one definition
exists anywhere.

## Universal contract (already in place, confirmed here)
- **TS web shells** import the typed Eden client (`src/client.ts`) — types flow from
  the server, zero codegen.
- **Swift / phone / PHP** generate from the OpenAPI doc at `/openapi/json` (emitted by
  `@elysiajs/openapi` from the TypeBox route schemas).
- **All clients** hit the versioned `/v1` base over HTTPS and authenticate with a
  JWT bearer minted by `/v1/auth/signin` — identical for web and mobile.
The only missing piece for universality was CORS (this change) and a public HTTPS
URL (this change).

## Risks / Trade-offs
- **Convergence blip.** Recreating containers briefly drops `mymind-client` →
  mitigated by keeping the swap to a single `compose up -d` and verifying health
  after. No data risk (volume reused).
- **Magic-domain URL is ugly** (`…sslip.io`) → acceptable for "reachable now";
  custom domain is a later cosmetic swap that does not change the contract.
- **Coolify as a dependency.** If Coolify is down, redeploys pause (the running
  containers keep serving) → acceptable; Coolify already fronts the box.

## Follow-ups (out of scope here)
- After this lands, `productionize-backend`, `cerebras-assured-enrichment`, and
  `extract-shared-data-backend` can be archived to form the baseline `openspec/specs`.
- Per-shell `consume-mymind-api` changes (one per repo) point each frontend at the
  now-stable public base URL.

# Operations — mymind-api runbook

The day-to-day runbook for the backend running on the Hetzner `byoa` box.

## The one mental model
There is exactly **one source of truth: this git repo.** Specifically
`compose.yaml` — it is the only definition of how the backend runs.

- **git** holds the definition (`compose.yaml`, code, schema).
- **Coolify** is the *executor*: it pulls this repo's `compose.yaml` and runs it,
  giving auto-restart, a redeploy button, streamed logs, secret management, and
  scheduled tasks. Coolify is not a second source of truth — it runs what git says.
- **The box** just serves. `ssh hetzner` is only for inspection and break-glass.

Everything a shell needs is one stable public HTTPS URL + one JWT bearer. Nothing
downstream ever needs to know how the box is wired.

## Topology
| Container | Role | Exposure |
|---|---|---|
| `api` (`mymind-api`) | the only public surface | Coolify/Traefik → HTTPS, port 3000 internal |
| `surrealdb` (`mymind-surreal`) | canonical store (RocksDB) | **private** — no published port, internal network only |
| `mymind-client` | reflex web shell | its own Coolify resource; talks to the API over the public URL |

SurrealDB persists to the named volume **`mymind-surreal-data`** (`/data/mymind.db`).
`compose.yaml` pins that exact volume name so a redeploy always reuses the live
corpus — it is never recreated empty.

## Deploy
```bash
# 1. make the change, commit, push
git push

# 2. trigger the managed redeploy + verify it goes green over HTTPS
bun run deploy         # wraps the Coolify deploy hook + polls <base>/health
```
`bun run deploy` needs `COOLIFY_DEPLOY_HOOK`, `COOLIFY_API_TOKEN`, and
`MYMIND_API_URL` in the environment (see `scripts/deploy.sh`). You can also click
**Redeploy** in the Coolify dashboard — same effect, same source (git).

## Health
```bash
curl https://<api-domain>/health            # → {"status":"ok"}
```
Public HTTPS is fronted by Coolify's Traefik with a Let's Encrypt cert. The default
domain is Coolify's magic `*.sslip.io` (zero DNS); pointing a custom `api.<domain>`
at it later is a one-field change in Coolify and does not change the contract.

## Logs
```bash
# Preferred: Coolify dashboard → the resource → Logs (streamed).
# Break-glass over SSH:
ssh hetzner 'docker logs --tail 100 -f mymind-api'
ssh hetzner 'docker logs --tail 100 -f mymind-surreal'
```

## Backup (nightly, automated)
Supabase is a cold off-box mirror; Surreal stays canonical. The backup runs as a
**Coolify scheduled task** (nightly):
```bash
docker compose exec api bun run backup
```
Manual local export (schema + all data) to `backups/`:
```bash
bun run export:local
```

## Restore
```bash
# From a local .surql export into the running Surreal (break-glass):
ssh hetzner 'docker exec -i mymind-surreal /surreal import \
  --endpoint http://localhost:8000 --ns mymind --db mymind \
  --user root --pass "$SURREAL_PASS"' < backups/<export>.surql
```
Because the data volume is pinned by name, an ordinary redeploy never loses data —
restore is only for recovering from a bad export or corruption.

## Secrets
Set **only** in Coolify's environment (never committed):
`SURREAL_PASS`, `CEREBRAS_API_KEY`, `NVIDIA_NIM_API_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `CORS_ORIGINS`. `.env.example` documents the full set
and their defaults; `compose.yaml` reads them via `${VAR}` interpolation.

## Enrichment provider chain
Background enrichment (title/tags/summary) tries **Cerebras → NVIDIA NIM →
heuristic**. Whichever provider has a key configured (Cerebras first) wins; with no
keys it still works via the deterministic heuristic.

## Verifying a deploy from off the box
The proof that a shell can depend on the backend is an end-to-end run against the
**public** URL (not localhost):
```bash
BASE=https://<api-domain>
TOKEN=$(curl -fsS $BASE/v1/auth/signup -H 'content-type: application/json' \
  -d '{"email":"smoke@test.dev","password":"smoke-pw-123"}' | jq -r .token)
curl -fsS $BASE/v1/cards -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"type":"note","content":"hello"}'
curl -fsS "$BASE/v1/search?q=hello" -H "authorization: Bearer $TOKEN"
```

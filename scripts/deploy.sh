#!/usr/bin/env bash
# The ONE deploy path for mymind-api.
#
#   The source of truth is git. Coolify pulls this repo's compose.yaml and runs it.
#   Deploying an update is therefore: push to git, then let Coolify redeploy.
#
# This script wraps that: it triggers the Coolify deploy webhook and polls the
# public /health endpoint until the new revision answers over HTTPS.
#
# Setup (once), from the Coolify resource:
#   export COOLIFY_DEPLOY_HOOK='https://<coolify-host>/api/v1/deploy?uuid=<resource-uuid>&force=false'
#   export COOLIFY_API_TOKEN='<coolify-api-token>'          # Bearer for the hook
#   export MYMIND_API_URL='https://<api-domain>'            # public base, no trailing slash
#
# Usage:
#   bun run deploy            # push must already be done; this triggers + verifies
set -euo pipefail

HOOK="${COOLIFY_DEPLOY_HOOK:?set COOLIFY_DEPLOY_HOOK to the Coolify deploy webhook}"
TOKEN="${COOLIFY_API_TOKEN:?set COOLIFY_API_TOKEN to a Coolify API token}"
BASE="${MYMIND_API_URL:?set MYMIND_API_URL to the public https base URL}"
BASE="${BASE%/}"

echo "==> triggering Coolify redeploy…"
curl -fsS -X GET "$HOOK" -H "Authorization: Bearer $TOKEN" >/dev/null
echo "    triggered."

echo "==> polling ${BASE}/health for the new revision…"
for i in $(seq 1 60); do
  if curl -fsS --max-time 5 "${BASE}/health" 2>/dev/null | grep -q '"status":"ok"'; then
    echo "✅ healthy after ~$((i*5))s — ${BASE}/health returns {status:ok}."
    exit 0
  fi
  sleep 5
done

echo "❌ health did not go green within 5min — inspect Coolify logs for this resource." >&2
exit 1

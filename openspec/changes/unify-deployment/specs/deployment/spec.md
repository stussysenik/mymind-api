# Spec Delta: deployment

## ADDED Requirements

### Requirement: Single source of truth
The deployment SHALL be fully defined by the git repository's `compose.yaml`, which
SHALL be the only deployment definition. There SHALL be no divergent compose file,
manual `docker run` stack, or Cloud-migration script that describes a different
topology.

#### Scenario: Redeploying from the repo reproduces the running stack
- **WHEN** the repo's `compose.yaml` is deployed to the box
- **THEN** it produces the same `surrealdb` (private) + `api` topology that is
  serving, with no reliance on any undocumented `docker run` command

#### Scenario: No contradictory deployment definitions exist
- **WHEN** the repository and box are inspected
- **THEN** no Surreal-Cloud migration script and no second, divergent compose file
  remain — exactly one authoritative definition exists

### Requirement: Managed, self-healing lifecycle
The stack SHALL be managed by Coolify so that containers restart automatically on
failure and an update is deployed by a single action (git push → redeploy), not a
hand-recalled shell command.

#### Scenario: A crashed container recovers on its own
- **WHEN** the API container exits unexpectedly
- **THEN** it is restarted automatically without manual intervention

#### Scenario: Shipping a change is one action
- **WHEN** a backend change is pushed to git
- **THEN** the deployment is updated via a single Coolify redeploy, with no manual
  image build/run steps

### Requirement: Stable public HTTPS endpoint
The API SHALL be reachable from off the box at a stable URL over HTTPS with a valid
TLS certificate, while SurrealDB remains unreachable from the public internet.

#### Scenario: An off-box client reaches the API over HTTPS
- **WHEN** a client outside the box requests `GET /health` at the public URL
- **THEN** it is served over HTTPS with a valid certificate and returns
  `{ status: "ok" }`

#### Scenario: The database stays private
- **WHEN** the deployed stack is inspected
- **THEN** SurrealDB publishes no public port and is reachable only by the API over
  the internal network

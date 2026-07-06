# Spec Delta: deployment

## ADDED Requirements

### Requirement: Private database, public API
The deployment SHALL keep SurrealDB unreachable from the public internet and expose
only the authenticated API over HTTPS. The API SHALL reach SurrealDB over a private
internal network; SurrealDB SHALL publish no public port.

#### Scenario: Database is not publicly reachable
- **WHEN** the stack is deployed on the Coolify/Hetzner box
- **THEN** SurrealDB is reachable only by the API over the internal network, and has
  no public endpoint

#### Scenario: API served over HTTPS
- **WHEN** a client connects to the deployed API
- **THEN** it is served over HTTPS on a Coolify-managed domain, and `GET /health`
  returns `{ status: "ok" }`

### Requirement: Persistent storage and scheduled backup
SurrealDB SHALL persist its data to a durable volume that survives container
restarts, and the Supabase backup job SHALL be registered as a scheduled task.

#### Scenario: Data survives a restart
- **WHEN** the SurrealDB container is restarted
- **THEN** previously written cards are still present

#### Scenario: Backup runs on a schedule
- **WHEN** the deployment is provisioned
- **THEN** the nightly `bun run backup` task is registered as a Coolify scheduled job

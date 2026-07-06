# Spec Delta: backup-mirror

## ADDED Requirements

### Requirement: Scheduled Supabase backup mirror
The system SHALL provide a scheduled job that mirrors Surreal cards into the
Supabase backup project via idempotent upsert. The job SHALL run on a throttled
schedule (nightly) and SHALL be incremental — mirroring only cards changed since
the previous run — so that free-tier usage limits are respected. Supabase SHALL NOT
be part of the request path; Surreal remains the single source of truth.

#### Scenario: Nightly run mirrors changed cards
- **WHEN** the scheduled backup runs
- **THEN** cards whose `updated_at` is newer than the last run are upserted into the
  Supabase `cards` table, and unchanged cards are not re-sent

#### Scenario: Backup is idempotent
- **WHEN** the backup job runs twice with no intervening changes
- **THEN** the second run makes no net change to the Supabase data (upsert by id)

#### Scenario: Surreal remains authoritative
- **WHEN** a client reads or writes a card
- **THEN** the operation touches only Surreal; Supabase is never read or written on
  the request path

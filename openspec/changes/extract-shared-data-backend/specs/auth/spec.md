# Spec Delta: auth

## ADDED Requirements

### Requirement: Native SurrealDB identity
The system SHALL use SurrealDB `DEFINE ACCESS` as the sole identity provider —
signup and signin mint a JWT, and no external auth provider is used at runtime.

#### Scenario: Sign up
- **WHEN** a new user signs up with email + password via the account access method
- **THEN** a `user` record is created with an argon2-hashed password and a JWT is issued

#### Scenario: Sign in
- **WHEN** a user signs in with correct credentials
- **THEN** a JWT scoped to their `user` record is returned

### Requirement: Per-request authorization
Every `/v1` route SHALL require a valid `Authorization: Bearer <jwt>`; the request
connection authenticates as that user so SurrealDB record permissions enforce
scoping. Missing or invalid tokens SHALL yield HTTP 401.

#### Scenario: Missing token rejected
- **WHEN** a client calls any `/v1` route without a Bearer token
- **THEN** the API responds 401 and performs no database read or write

#### Scenario: Scoping enforced by the database
- **WHEN** an authenticated user lists or fetches cards
- **THEN** only records they own are returned, enforced by record permissions rather
  than handler-side filters

# Spec Delta: auth

## ADDED Requirements

### Requirement: Auth HTTP endpoints
The system SHALL expose `POST /v1/auth/signup` and `POST /v1/auth/signin` that
authenticate against the Surreal `account` access method and return a JWT. These
SHALL be the only `/v1` routes that do not require a Bearer token, so that thin
clients — which hold no database handle — can obtain a token over HTTP.

#### Scenario: Sign up returns a token
- **WHEN** a client POSTs a new `{ email, password }` to `/v1/auth/signup`
- **THEN** a `user` record is created and a JWT is returned in the response body

#### Scenario: Sign in returns a token
- **WHEN** a client POSTs valid `{ email, password }` to `/v1/auth/signin`
- **THEN** a JWT scoped to that user is returned

#### Scenario: Bad credentials rejected
- **WHEN** a client POSTs wrong credentials to `/v1/auth/signin`
- **THEN** the API responds 401 and issues no token

#### Scenario: Token authorizes the data surface
- **WHEN** a client uses a token from `/v1/auth/signin` as `Authorization: Bearer`
- **THEN** `/v1/cards` and the rest of the data surface accept the request and scope
  it to that user

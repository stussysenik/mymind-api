# Spec Delta: client-contract

## ADDED Requirements

### Requirement: Universal cross-origin access
The API SHALL permit browser-based shells to call it cross-origin by returning CORS
headers for an allowlist of configured origins, including the `Authorization` header,
so web apps served from a different origin can authenticate and read/write cards.

#### Scenario: A browser shell on another origin calls the API
- **WHEN** a web app served from an allowlisted origin issues a cross-origin request
  to `/v1/cards` with a JWT `Authorization` header
- **THEN** the response includes CORS headers permitting that origin and the request
  succeeds

#### Scenario: A non-allowlisted origin is not granted access
- **WHEN** a browser request originates from an origin not in the allowlist
- **THEN** the API does not return permissive CORS headers for that origin

### Requirement: Language-neutral contract for web and mobile
The API SHALL expose one contract consumable by both web and native/phone clients: a
typed Eden client for TypeScript stacks and an OpenAPI document at `/openapi/json`
(generated from the route schemas) for Swift and PHP clients.

#### Scenario: A native client generates from OpenAPI
- **WHEN** a Swift or PHP client fetches `GET /openapi/json`
- **THEN** it receives a valid OpenAPI document describing every `/v1` and
  `/v1/auth` route, sufficient to generate a client

#### Scenario: A TypeScript shell uses the typed client
- **WHEN** a TS web shell imports the Eden client and calls a route
- **THEN** request and response types are enforced at compile time with no codegen step

### Requirement: Stable versioned base over HTTPS
All resource routes SHALL live under the `/v1` base and authenticate via a JWT bearer
token over HTTPS, so web and phone clients follow one identical request shape.

#### Scenario: A phone client authenticates and reads cards
- **WHEN** a phone client calls `POST /v1/auth/signin` over HTTPS, then
  `GET /v1/cards` with the returned bearer token
- **THEN** both requests succeed over the same versioned HTTPS base used by web shells

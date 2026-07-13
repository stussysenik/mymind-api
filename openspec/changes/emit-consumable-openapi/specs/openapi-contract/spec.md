# Spec Delta: openapi-contract

## ADDED Requirements

### Requirement: Machine-consumable OpenAPI document
The document served at `GET /openapi/json` SHALL be valid against its declared
OpenAPI version and SHALL parse without error in a compliant OpenAPI parser, so
that generated clients (Swift, PHP) can be built from it without hand-editing.

#### Scenario: Document parses in a compliant generator
- **WHEN** apple/swift-openapi-generator runs against `GET /openapi/json`
- **THEN** the document parses and a client is generated with no errors

#### Scenario: Declared version matches emitted syntax
- **WHEN** the document expresses a nullable field as `{"type": "null"}` within `anyOf`
- **THEN** the document declares `openapi: 3.1.0`, the version in which that syntax
  is legal — never `3.0.x`

### Requirement: Reusable named schema for shared types
A schema used by more than one operation SHALL be published once in
`components.schemas` and referenced by `$ref`, so a generated client exposes a
single reusable type rather than a distinct anonymous type per operation. `Card`
SHALL be published this way.

#### Scenario: Card is a named component
- **WHEN** the OpenAPI document is fetched
- **THEN** `components.schemas.Card` is present, and the card-returning operations
  (`GET /v1/cards`, `GET /v1/cards/{id}`, `GET /v1/cards/{id}/similar`,
  `GET /v1/cards/{id}/group`, `GET /v1/search`, `POST /v1/weave`) reference it by
  `$ref` rather than inlining it

#### Scenario: One card type in a generated client
- **WHEN** a client is generated from the document
- **THEN** the card returned by list, search, similar, and weave is one shared type,
  so a consumer can write a single function that accepts a card from any of them

### Requirement: Nullable fields survive generation
A nullable field SHALL be described in a form a generator can render as an optional.
The document SHALL NOT pair the OpenAPI 3.0 `nullable` keyword with a 3.1
`anyOf: [{type: X}, {type: "null"}]` union — no version accepts both, and a generator
resolves the conflict by dropping the property, silently amputating the model.

#### Scenario: A nullable field generates as an optional
- **WHEN** a client is generated from the document
- **THEN** `Card.title`, `Card.content`, `Card.url`, `Card.image_url`,
  `Card.deleted_at`, and `Card.archived_at` are present as optionals — never omitted

#### Scenario: No `nullable` keyword is served
- **WHEN** the document is fetched
- **THEN** it contains no `nullable` keyword, and each nullable field carries the 3.1
  type-array form (e.g. `{"type": ["string", "null"]}`)

### Requirement: References are resolvable JSON pointers
Every `$ref` in the served document SHALL be a JSON pointer of the form
`#/components/schemas/<Name>`, including refs nested inside objects and arrays.

#### Scenario: Nested reference is a pointer
- **WHEN** an operation returns `{ cards: Card[] }`
- **THEN** the array's `items` is `{"$ref": "#/components/schemas/Card"}`, not a bare
  `{"$ref": "Card"}`, so a compliant parser resolves it

### Requirement: Wire compatibility preserved
Publishing named components SHALL NOT change any request or response payload.

#### Scenario: Responses unchanged
- **WHEN** any `/v1` endpoint is called before and after this change
- **THEN** the JSON payloads are identical; only the OpenAPI description of them changes

# Emit a consumable OpenAPI document

## Why
`project.md` promises OpenAPI as the contract for the Swift and Laravel/PHP stacks,
but the document served at `GET /openapi/json` cannot be consumed by a compliant
generator. Verified against apple/swift-openapi-generator (OpenAPIKit) while
building the Swift client:

1. **It does not parse.** The document declares `openapi: 3.0.3` but emits 3.1
   nullability (`{"type": "null"}` inside `anyOf`), which is illegal in 3.0.x. The
   generator rejects the document outright — no client can be built from it today.
2. **There are no reusable schemas.** `components.schemas` is empty; every schema
   is inlined. The same `Card` is emitted as a distinct anonymous type per
   operation, so a generated client gets four unrelated card structs (list, search,
   similar, group) and cannot name a shared `Card` domain type.
3. **Nested `$ref`s are not JSON pointers.** Elysia emits a bare `{"$ref": "Card"}`
   for refs nested inside objects/arrays instead of
   `{"$ref": "#/components/schemas/Card"}`, which a compliant parser cannot resolve.
4. **Nullable fields are silently amputated.** Every nullable field is emitted as the
   3.0 `nullable` keyword *and* a 3.1 `anyOf: [{type: X}, {type: "null"}]` union. No
   version accepts both; the generator resolves the conflict by skipping the property.
   The generated `Card` came out with **no `title`, `content`, `url`, `image_url`,
   `deleted_at` or `archived_at`** — a card model with no card in it, produced without
   an error.

Swift is simply the first consumer to actually validate the contract; Laravel/PHP
would hit the identical wall. Fixing it here fixes it once for every stack.

## What Changes
- The served document declares **OpenAPI 3.1.0**, matching the 3.1-style
  nullability Elysia already emits.
- `CardSchema` is registered as a **named model** (`Card`), hoisting it into
  `components.schemas` so it is referenced by `$ref` from every operation that
  returns a card. `Card` is the only schema shared across operations; schemas used
  by a single operation stay inline.
- `$ref`s in the served document are **normalized to JSON-pointer form**
  (`#/components/schemas/…`), working around the bare-ref bug in
  `@elysiajs/openapi` 1.4.15 (latest; no upstream fix).
- Nullable fields are **collapsed into 3.1's type-array form**
  (`{"type": ["string", "null"]}`), so they generate as plain optionals.

## Impact
- Affected specs: `openapi-contract` (ADDED)
- **No route, endpoint, or behavior change.** Wire responses are byte-identical;
  only the *description* of them changes. Runtime validation continues to use the
  same TypeBox schemas.
- Eden/TS consumers are unaffected — they consume the inferred type graph, not the
  OpenAPI document.
- Unblocks `swift-mymind-clone` codegen (`consume-mymind-api`); the same fix serves
  the Laravel/PHP client.

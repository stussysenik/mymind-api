# Tasks

## 1. Publish `Card` as a named component
- [x] 1.1 `src/models.ts`: register `Card` (from the existing `CardSchema`) as an Elysia named model
- [x] 1.2 Reference `Card` by ref in every card-returning operation (`cards`, `search`, `weave`) — no behavior change

## 2. Serve a valid document
- [x] 2.1 Declare `openapi: 3.1.0` in the OpenAPI documentation config
- [x] 2.2 Normalize bare `$ref`s to `#/components/schemas/<Name>` on the served document
- [x] 2.3 Collapse `nullable` + `anyOf[T, null]` into 3.1 type-array form, so nullable
      fields generate as optionals instead of being dropped from the model

## 3. Verify
- [x] 3.1 `bun run typecheck` and `bun test` green (runtime validation still passes with refs)
- [x] 3.2 Doc assertion: `components.schemas.Card` present; zero bare `$ref`s in the served document
- [x] 3.3 Binary truth: apple/swift-openapi-generator builds a client from the live doc and exposes one `Components.Schemas.Card`

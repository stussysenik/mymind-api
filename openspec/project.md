# Project: mymind-api

The single shared data backend for the mymind constellation — one application
re-implemented across five stacks (Next, Nuxt, Redwood, Swift, Laravel). The
frontends are the showcase; the data layer lives here, written once.

## Stack (locked)
- **Server**: Elysia on Bun
- **Database**: SurrealDB Cloud (doc + graph + vector in one engine)
- **Auth**: native SurrealDB `DEFINE ACCESS` + JWT
- **Contract**: Eden typed client (TS stacks) + OpenAPI (Swift, Laravel/PHP)
- **Deploy**: Hetzner (`byoa` box), co-located with Surreal Cloud

## Conventions
- Requests authenticate as the calling user; SurrealDB record permissions enforce
  scoping — handlers never hand-write `WHERE user_id = …`.
- Every route schema is TypeBox (`t`), so validation and the OpenAPI doc share one
  definition.
- The data layer holds the ONLY database handle in the constellation.

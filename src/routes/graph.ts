import { Elysia, t } from 'elysia'
import { auth } from '../auth'

// Graph view. The `related` table is a native SurrealDB RELATION edge between
// cards (see schema.surql), so neighbours are a graph traversal, not a join
// table emulated in app code — the reason Surreal was chosen over Postgres.

export const graph = new Elysia({ prefix: '/graph', tags: ['graph'] })
  .use(auth)
  .get('/', async ({ db }) => {
    const res = await db.query<[Array<{ id: string; title: string | null; type: string }>, Array<{ in: string; out: string; weight: number }>]>(
      `SELECT id, title, type FROM card WHERE deleted_at IS NONE LIMIT 500;
       SELECT in, out, weight FROM related;`
    )
    return { nodes: res[0] ?? [], edges: res[1] ?? [] }
  }, {
    response: t.Object({
      nodes: t.Array(t.Object({ id: t.String(), title: t.Nullable(t.String()), type: t.String() })),
      edges: t.Array(t.Object({ in: t.String(), out: t.String(), weight: t.Number() }))
    })
  })

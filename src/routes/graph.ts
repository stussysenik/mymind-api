import { Elysia, t } from 'elysia'
import { auth } from '../auth'
import { bareId } from '../serialize'

// Graph view. The `related` table is a native SurrealDB RELATION edge between
// cards (see schema.surql), so neighbours are a graph traversal, not a join
// table emulated in app code — the reason Surreal was chosen over Postgres.

export const graph = new Elysia({ prefix: '/graph', tags: ['graph'] })
  .use(auth)
  .get('/', async ({ db }) => {
    const res = await db.query<[Array<{ id: unknown; title?: string | null; type: string }>, Array<{ in: unknown; out: unknown; weight: number; kind?: string }>]>(
      `SELECT id, title, type FROM card WHERE deleted_at IS NONE LIMIT 500;
       SELECT in, out, weight, kind FROM related;`
    )
    // Normalize SDK RecordId ids to bare strings (see ../serialize).
    const nodes = (res[0] ?? []).map(n => ({ id: bareId(n.id), title: n.title ?? null, type: n.type }))
    // `kind` distinguishes manual edges from KNN-materialized semantic ones so the
    // graph view can render them differently (dashed, weight-scaled).
    const edges = (res[1] ?? []).map(e => ({ in: bareId(e.in), out: bareId(e.out), weight: e.weight, kind: e.kind ?? 'manual' }))
    return { nodes, edges }
  }, {
    response: t.Object({
      nodes: t.Array(t.Object({ id: t.String(), title: t.Nullable(t.String()), type: t.String() })),
      edges: t.Array(t.Object({ in: t.String(), out: t.String(), weight: t.Number(), kind: t.String() }))
    })
  })

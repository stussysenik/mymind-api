import { Elysia } from 'elysia'
import { openapi } from '@elysiajs/openapi'
import { cards } from './routes/cards'
import { search } from './routes/search'
import { graph } from './routes/graph'

// mymind-api — the single shared data backend for the whole constellation.
// TS stacks consume it type-safely via Eden (see ./client); Swift and Laravel/PHP
// consume the OpenAPI document served at /openapi. One contract, every language.

export const app = new Elysia()
  .use(openapi({
    documentation: {
      info: { title: 'mymind-api', version: '0.1.0', description: 'Shared data spine for the mymind constellation.' }
    }
  }))
  .get('/health', () => ({ status: 'ok' }))
  .group('/v1', (a) => a.use(cards).use(search).use(graph))

// Eden consumers import this type; it never ships JS, only the inferred contract.
export type App = typeof app

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000)
  app.listen(port)
  console.log(`mymind-api → http://localhost:${port}  (docs: /openapi)`)
}

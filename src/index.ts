import { app } from './app'
import { sweepPending } from './enrich/queue'

// Runtime entry — `bun run src/index.ts`. The bootstrap (Bun's `import.meta.main`
// guard, `process.env`, the crash-recovery sweep) lives ONLY here so it never
// reaches Eden clients, which import the pure `App` type from ./app via ./client.

export { app } from './app'
export type { App } from './app'

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000)
  app.listen(port)
  console.log(`mymind-api → http://localhost:${port}  (docs: /openapi)`)

  // Crash recovery: requeue any card left mid-enrichment by a previous run.
  sweepPending()
    .then((n) => n > 0 && console.log(`[enrich] resumed ${n} pending card(s)`))
    .catch((e) => console.error('[enrich] sweep failed:', e))
}

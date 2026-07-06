// bun test global preload: bring up a throwaway in-memory SurrealDB, import the
// schema, and repoint the API's connection env at it. Runs once before any test.

import { spawnSync } from 'node:child_process'

const PORT = Number(process.env.TEST_SURREAL_PORT ?? 8100)
const NS = 'mymind'
const DB = 'mymind'
const HTTP = `http://127.0.0.1:${PORT}`

// Free the port if a previous crashed run left an instance behind (best-effort).
spawnSync('bash', ['-c', `lsof -tiTCP:${PORT} -sTCP:LISTEN | xargs kill 2>/dev/null || true`])

const proc = Bun.spawn(
  ['surreal', 'start', '--user', 'root', '--pass', 'root', '--bind', `127.0.0.1:${PORT}`, 'memory'],
  { stdout: 'ignore', stderr: 'ignore' }
)

// Wait for readiness (health endpoint) before importing.
const deadline = Date.now() + 15_000
let up = false
while (Date.now() < deadline) {
  try {
    const r = await fetch(`${HTTP}/health`)
    if (r.ok) { up = true; break }
  } catch { /* not up yet */ }
  await Bun.sleep(150)
}
if (!up) { proc.kill(); throw new Error(`test surreal never came up on :${PORT}`) }

// Bun auto-loads .env, so SURREAL_TOKEN (for the live :8000 stack) is set — but
// the import CLI rejects --username alongside a token. Strip it for the import.
const importEnv = { ...process.env }
delete importEnv.SURREAL_TOKEN
const imp = spawnSync('surreal', [
  'import', '--endpoint', HTTP, '--ns', NS, '--db', DB,
  '--user', 'root', '--pass', 'root', 'src/schema.surql',
], { encoding: 'utf8', env: importEnv })
if (imp.status !== 0) {
  proc.kill()
  throw new Error(`schema import failed:\n${imp.stderr ?? ''}${imp.stdout ?? ''}`)
}

// Point every connection seam (surreal.ts) at the test instance. Set AFTER Bun has
// already loaded .env, so this overrides the live :8000 config for the test run.
process.env.SURREAL_URL = `ws://127.0.0.1:${PORT}/rpc`
process.env.SURREAL_NS = NS
process.env.SURREAL_DB = DB
process.env.SURREAL_USER = 'root'
process.env.SURREAL_PASS = 'root'
delete process.env.SURREAL_TOKEN

process.on('exit', () => { try { proc.kill() } catch { /* already gone */ } })
process.on('SIGINT', () => { proc.kill(); process.exit(130) })

// Phase-0 runtime proof: the ONNX-in-Bun bet, verified with a trustworthy exit
// code. Run: `bun run src/embed.smoke.ts` (see package.json `test:embed`).
//
// Why a script and not a `bun test`: onnxruntime-node's native addon panics
// (C++ exception) during `bun test`'s process teardown once a real inference
// session has been created — the tests pass but the runner exits 133, so the
// gate can't tell green from red. A plain `bun run` unloads the addon cleanly
// (verified: exit 0). So the model's CORRECTNESS is proven here with a
// self-controlled exit code, while `bun test` covers pure logic (cosine, dupe,
// fold, routes with embed mocked) and stays exit-honest. The real model is also
// exercised end-to-end by the long-running server in the e2e golden journey.

import { embed, embedOne, cosine, disposeEmbedder, EMBED_DIM } from './embed'

let failures = 0
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

console.log('embed runtime proof (fastembed bge-small-en-v1.5 / ONNX-in-Bun)')

const [v] = await embed(['bauhaus poster'])
check(`384-dim vector`, v?.length === EMBED_DIM, `got ${v?.length}`)
const norm = Math.sqrt((v ?? []).reduce((s, x) => s + x * x, 0))
check(`unit-norm ~1.0`, Math.abs(norm - 1) < 1e-4, `norm=${norm.toFixed(6)}`)

const poster = await embedOne('bauhaus poster')
const movement = await embedOne('bauhaus design movement')
const recipe = await embedOne('chocolate chip cookie recipe')
const near = cosine(poster, movement)
const far = cosine(poster, recipe)
check(`meaning ranks above surface form`, near > far, `same-topic=${near.toFixed(3)} > off-topic=${far.toFixed(3)}`)

check(`empty input is a no-op`, (await embed([])).length === 0)

await disposeEmbedder()
console.log(failures === 0 ? '\nPASS' : `\nFAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)

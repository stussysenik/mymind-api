import { describe, expect, test } from 'bun:test'
import { cosine } from './embed'

// Pure-logic tests only — these never call the real `embed()`, so no ONNX
// session is created and `bun test` stays exit-honest (see embed.smoke.ts for
// why loading the model here would corrupt the runner's exit code). The model's
// correctness is proven by `bun run src/embed.smoke.ts`.

describe('cosine', () => {
  test('identical vectors → 1', () => {
    expect(cosine([0.6, 0.8], [0.6, 0.8])).toBeCloseTo(1, 6)
  })

  test('orthogonal vectors → 0', () => {
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0, 6)
  })

  test('opposite vectors → -1', () => {
    expect(cosine([1, 0], [-1, 0])).toBeCloseTo(-1, 6)
  })

  test('magnitude-invariant (true cosine, not dot)', () => {
    expect(cosine([2, 0], [5, 0])).toBeCloseTo(1, 6)
  })

  test('zero vector → 0 (no NaN)', () => {
    expect(cosine([0, 0], [1, 1])).toBe(0)
  })
})

import { describe, expect, test } from 'bun:test'
import { fixedWindow } from './ratelimit'

// Pure limiter, driven by an injected clock — no wall time, no flakiness.
describe('fixedWindow', () => {
  test('allows up to the limit, then blocks within the window', () => {
    let t = 1000
    const rl = fixedWindow(3, 100, () => t)
    expect(rl.allow('a')).toBe(true)
    expect(rl.allow('a')).toBe(true)
    expect(rl.allow('a')).toBe(true)
    expect(rl.allow('a')).toBe(false) // 4th in-window → blocked
  })

  test('resets after the window elapses', () => {
    let t = 0
    const rl = fixedWindow(2, 100, () => t)
    expect(rl.allow('a')).toBe(true)
    expect(rl.allow('a')).toBe(true)
    expect(rl.allow('a')).toBe(false)
    t = 100 // window boundary reached
    expect(rl.allow('a')).toBe(true)
  })

  test('keys are independent', () => {
    let t = 0
    const rl = fixedWindow(1, 100, () => t)
    expect(rl.allow('a')).toBe(true)
    expect(rl.allow('b')).toBe(true) // different key, own budget
    expect(rl.allow('a')).toBe(false)
  })

  test('limit is read per call (getter form)', () => {
    let t = 0
    let limit = 1
    const rl = fixedWindow(() => limit, 100, () => t)
    expect(rl.allow('a')).toBe(true)
    expect(rl.allow('a')).toBe(false)
    limit = 3 // raise the ceiling mid-window
    expect(rl.allow('a')).toBe(true)
    expect(rl.allow('a')).toBe(true)
  })
})

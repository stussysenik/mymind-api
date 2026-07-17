// Minimal in-memory fixed-window rate limiter. The public routes are the only
// unauthenticated data surface, so they need a throttle; the deploy is a single
// Coolify container, so in-memory per-key counters are correct and sufficient — a
// shared store would be premature (open-guest-door design D3). Pure and injectable
// (`now`) so the window behaviour is unit-testable without a clock.

export interface RateLimiter {
  /** True if this key may proceed now; false once it has spent its window budget. */
  allow(key: string): boolean
}

// `limit` may be a number or a getter, read on every call — so the limit can come
// from an env var (config at use, not at module load) and stay adjustable in tests.
export function fixedWindow(limit: number | (() => number), windowMs: number, now: () => number = Date.now): RateLimiter {
  const getLimit = typeof limit === 'function' ? limit : () => limit
  const hits = new Map<string, { count: number; reset: number }>()
  return {
    allow(key: string): boolean {
      const t = now()
      // Opportunistic sweep so keys from idle clients don't accumulate unbounded.
      if (hits.size > 10_000) for (const [k, e] of hits) if (t >= e.reset) hits.delete(k)

      const e = hits.get(key)
      if (!e || t >= e.reset) {
        hits.set(key, { count: 1, reset: t + windowMs })
        return true
      }
      if (e.count >= getLimit()) return false
      e.count++
      return true
    },
  }
}

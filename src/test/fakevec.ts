// Deterministic fake embeddings for route tests: shared by the mocked `embed`
// module AND by seeded card vectors, so a query embeds to the same vector as the
// card it should match. Word overlap → higher cosine, which is all the KNN
// plumbing tests need (real semantic quality is proven by backfill-verify + e2e).

export const FAKE_DIM = 384

export function fakeVec(text: string): number[] {
  const v = new Array<number>(FAKE_DIM).fill(0)
  for (const word of text.toLowerCase().split(/\s+/).filter(Boolean)) {
    let h = 0
    for (let i = 0; i < word.length; i++) h = (h * 31 + word.charCodeAt(i)) >>> 0
    const idx = h % FAKE_DIM
    v[idx] = (v[idx] ?? 0) + 1
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1
  return v.map((x) => x / norm)
}

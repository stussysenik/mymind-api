import { t } from 'elysia'

// Domain types — the shared contract. Kept identical to the legacy @mymind/db
// `Card`/`Space` so the corpus imports 1:1. TypeBox schemas (`t`) drive both
// runtime validation AND the generated OpenAPI doc that Swift/PHP clients build
// from — one definition, every language.

export const CARD_TYPES = [
  'article', 'image', 'note', 'product', 'book',
  'video', 'social', 'movie', 'audio'
] as const

// Explicit literal tuple — a mapped array (`CARD_TYPES.map(t.Literal)`) makes
// TypeBox infer the static type as `never`, breaking response typing.
export const CardType = t.Union([
  t.Literal('article'), t.Literal('image'), t.Literal('note'),
  t.Literal('product'), t.Literal('book'), t.Literal('video'),
  t.Literal('social'), t.Literal('movie'), t.Literal('audio')
])

export const CardSchema = t.Object({
  id: t.String(),
  user_id: t.String(),
  type: CardType,
  // SurrealDB OMITS unset `option<>` fields from results (they aren't returned as
  // null), so every optional column must be `t.Optional` — a freshly-created card
  // has no title/content/etc. until background enrichment fills them in.
  title: t.Optional(t.Nullable(t.String())),
  content: t.Optional(t.Nullable(t.String())),
  url: t.Optional(t.Nullable(t.String())),
  image_url: t.Optional(t.Nullable(t.String())),
  tags: t.Array(t.String()),
  metadata: t.Record(t.String(), t.Unknown()),
  embedding: t.Optional(t.Nullable(t.Array(t.Number()))),
  // Duplicate-fold count: 1 for a unique card, N for a folded group's canonical.
  dupe_count: t.Optional(t.Number()),
  // Semantic-search relevance (1 − cosine distance); only present on /search hits.
  score: t.Optional(t.Number()),
  created_at: t.String(),
  updated_at: t.String(),
  deleted_at: t.Optional(t.Nullable(t.String())),
  archived_at: t.Optional(t.Nullable(t.String())),
  enrichment_status: t.Optional(t.String())
})

export const CardListQuery = t.Object({
  view: t.Optional(t.Union([t.Literal('active'), t.Literal('archived'), t.Literal('deleted')])),
  type: t.Optional(t.String()),
  tag: t.Optional(t.String()),
  limit: t.Optional(t.Numeric({ default: 50, maximum: 200 })),
  offset: t.Optional(t.Numeric({ default: 0 })),
  // Duplicate folding is on by default for the active view; `fold=0` returns the
  // raw list (used by tests and the inspector's group strip).
  fold: t.Optional(t.Numeric({ default: 1 }))
})

export const CardCreate = t.Object({
  type: CardType,
  url: t.Optional(t.Nullable(t.String())),
  title: t.Optional(t.Nullable(t.String())),
  content: t.Optional(t.Nullable(t.String())),
  image_url: t.Optional(t.Nullable(t.String())),
  metadata: t.Optional(t.Record(t.String(), t.Unknown()))
})

export const CardPatch = t.Object({
  title: t.Optional(t.Nullable(t.String())),
  content: t.Optional(t.Nullable(t.String())),
  tags: t.Optional(t.Array(t.String())),
  metadata: t.Optional(t.Record(t.String(), t.Unknown()))
})

export type Card = typeof CardSchema.static

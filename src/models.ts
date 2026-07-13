import { Elysia } from 'elysia'
import { CardSchema } from './types'

// `Card` is the one schema several operations share (cards list/get/similar/group,
// search, weave). Registering it as a named model publishes it once under the
// OpenAPI doc's `components.schemas` and lets those operations `$ref` it, so a
// generated client (Swift, PHP) gets ONE reusable `Card` type instead of a
// distinct anonymous struct per operation. Schemas used by a single operation
// stay inline — they have nothing to share.
export const models = new Elysia({ name: 'models' }).model({ Card: CardSchema })

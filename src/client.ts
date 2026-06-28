import { treaty } from '@elysiajs/eden'
import type { App } from './index'

// The TS client. Next/Nuxt/Redwood import THIS (zero codegen — types flow
// straight from the server's `App` type). Swift/PHP don't use this; they
// generate from the OpenAPI doc at `<baseUrl>/openapi/json`.
//
//   const api = createClient('https://api.mymind…', userJwt)
//   const { data } = await api.v1.cards.get({ query: { view: 'active' } })

export function createClient(baseUrl: string, token?: string) {
  return treaty<App>(baseUrl, {
    headers: token ? { authorization: `Bearer ${token}` } : {}
  })
}

export type { App }

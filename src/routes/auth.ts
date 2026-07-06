import { Elysia, t } from 'elysia'
import { dbAnon } from '../surreal'

// Auth surface. Thin clients hold no database handle, so they cannot mint a JWT
// against Surreal directly — these are the ONLY unauthenticated `/v1` routes.
// They open an unauthenticated connection, call Surreal's `account` access method
// (DEFINE ACCESS in schema.surql), and return the minted token. The API keeps no
// session state: the JWT is the whole auth state, sent back as `Bearer` thereafter.

const NS = process.env.SURREAL_NS ?? 'mymind'
const DB = process.env.SURREAL_DB ?? 'mymind'

const Credentials = t.Object({
  email: t.String({ format: 'email' }),
  password: t.String({ minLength: 1 }),
})
const TokenResponse = t.Object({ token: t.String() })
const ErrorResponse = t.Object({ error: t.String() })

export const authRoutes = new Elysia({ prefix: '/auth', tags: ['auth'] })
  .post('/signup', async ({ body, status }) => {
    const db = await dbAnon()
    try {
      const tokens = await db.signup({
        namespace: NS, database: DB, access: 'account',
        variables: { email: body.email, pass: body.password },
      })
      return { token: tokens.access }
    } catch (err) {
      console.error("db.signup failed:", err);
      return status(409, { error: 'could not sign up (email may already exist)' })
    } finally {
      await db.close().catch(() => {})
    }
  }, {
    body: Credentials,
    response: { 200: TokenResponse, 409: ErrorResponse },
  })

  .post('/signin', async ({ body, status }) => {
    const db = await dbAnon()
    try {
      const tokens = await db.signin({
        namespace: NS, database: DB, access: 'account',
        variables: { email: body.email, pass: body.password },
      })
      return { token: tokens.access }
    } catch {
      return status(401, { error: 'invalid credentials' })
    } finally {
      await db.close().catch(() => {})
    }
  }, {
    body: Credentials,
    response: { 200: TokenResponse, 401: ErrorResponse },
  })

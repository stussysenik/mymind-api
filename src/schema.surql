-- mymind-api SurrealDB schema — data + native identity in one engine.
-- Idempotent (OVERWRITE). Self-hosted or cloud — only the connection differs.
-- Apply:  bun run schema   (see package.json)

-- Required by `surreal import` (SurrealDB 3.x): must be the first statement.
-- Disables events/live-queries/result-output for fast, side-effect-free import —
-- correct for a pure DEFINE schema.
OPTION IMPORT;

-- ---------------------------------------------------------------------------
-- user + native auth (DEFINE ACCESS). Supabase is fully retired — Surreal mints
-- and verifies the JWTs the API forwards. The API opens each request connection
-- with the caller's token, so the PERMISSIONS clauses below ARE the auth layer.
-- ---------------------------------------------------------------------------
DEFINE TABLE OVERWRITE user SCHEMAFULL;
-- SurrealDB 3.x renamed `string::is::email` → `string::is_email`; the old path is
-- a fatal parse error on import (3.1.5), which aborts the whole schema file.
DEFINE FIELD OVERWRITE email    ON user TYPE string ASSERT string::is_email($value);
DEFINE FIELD OVERWRITE pass     ON user TYPE string;
DEFINE FIELD OVERWRITE created_at ON user TYPE datetime DEFAULT time::now();
DEFINE INDEX OVERWRITE user_email ON user FIELDS email UNIQUE;

DEFINE ACCESS OVERWRITE account ON DATABASE TYPE RECORD
  SIGNUP ( CREATE user SET email = $email, pass = crypto::argon2::generate($pass) )
  SIGNIN ( SELECT * FROM user WHERE email = $email AND crypto::argon2::compare(pass, $pass) )
  -- Personal single-user tool: the client stores this JWT and re-authenticates
  -- every request with it, so the TOKEN duration IS the sign-in lifetime.
  DURATION FOR TOKEN 30d, FOR SESSION 30d;

-- ---------------------------------------------------------------------------
-- card document — owner-scoped by record permissions.
-- ---------------------------------------------------------------------------
DEFINE TABLE OVERWRITE card SCHEMAFULL
  PERMISSIONS
    FOR select, update, delete WHERE user_id = $auth
    FOR create WHERE $auth != NONE;
DEFINE FIELD OVERWRITE user_id     ON card TYPE record<user> | string DEFAULT $auth;
DEFINE FIELD OVERWRITE type        ON card TYPE string;
DEFINE FIELD OVERWRITE title       ON card TYPE option<string>;
DEFINE FIELD OVERWRITE content     ON card TYPE option<string>;
DEFINE FIELD OVERWRITE url         ON card TYPE option<string>;
DEFINE FIELD OVERWRITE image_url   ON card TYPE option<string>;
DEFINE FIELD OVERWRITE tags        ON card TYPE array<string> DEFAULT [];
DEFINE FIELD OVERWRITE metadata    ON card TYPE object FLEXIBLE DEFAULT {};
DEFINE FIELD OVERWRITE embedding   ON card TYPE option<array<float>>;
-- Duplicate folding (write-time, reversible metadata — see src/dedupe.ts).
-- `dupe_key` groups cards by identity (normalized URL / note content hash);
-- the newest ACTIVE member of a group is canonical (`duplicate_of` empty,
-- `dupe_count` = group size), the rest link to it. Active board lists canonicals.
DEFINE FIELD OVERWRITE dupe_key     ON card TYPE option<string>;
DEFINE FIELD OVERWRITE duplicate_of ON card TYPE option<record<card>>;
DEFINE FIELD OVERWRITE dupe_count   ON card TYPE int DEFAULT 1;
DEFINE INDEX OVERWRITE card_dupe_key ON card FIELDS dupe_key;
DEFINE FIELD OVERWRITE created_at  ON card TYPE datetime DEFAULT time::now();
DEFINE FIELD OVERWRITE updated_at  ON card TYPE datetime DEFAULT time::now();
DEFINE FIELD OVERWRITE deleted_at  ON card TYPE option<datetime>;
DEFINE FIELD OVERWRITE archived_at ON card TYPE option<datetime>;
-- Background enrichment lifecycle. New cards default to 'pending'; the worker sets
-- 'done'/'failed'. The boot sweep requeues anything left 'pending' after a crash.
DEFINE FIELD OVERWRITE enrichment_status ON card TYPE string DEFAULT 'pending'
  ASSERT $value IN ['pending', 'done', 'failed'];

-- ---------------------------------------------------------------------------
-- space document (collections / smart queries)
-- ---------------------------------------------------------------------------
DEFINE TABLE OVERWRITE space SCHEMAFULL
  PERMISSIONS FOR select, update, delete, create WHERE owner = $auth;
DEFINE FIELD OVERWRITE name     ON space TYPE string;
DEFINE FIELD OVERWRITE query    ON space TYPE option<string>;
DEFINE FIELD OVERWRITE is_smart ON space TYPE bool DEFAULT false;
DEFINE FIELD OVERWRITE owner    ON space TYPE record<user> | string DEFAULT $auth;

-- ---------------------------------------------------------------------------
-- related: native graph edge between cards
-- ---------------------------------------------------------------------------
-- Owner-scoped by the SOURCE card's owner, so a user reads/manages only edges out
-- of their own cards (background enrichment writes them on the system connection,
-- which bypasses these). Without this, semantic edges would be invisible in /graph.
DEFINE TABLE OVERWRITE related SCHEMAFULL TYPE RELATION IN card OUT card
  PERMISSIONS FOR select, create, update, delete WHERE in.user_id = $auth;
DEFINE FIELD OVERWRITE weight ON related TYPE float DEFAULT 0.0;
-- `kind` distinguishes hand-made edges from KNN-materialized semantic ones. The
-- DEFAULT keeps pre-existing (manual) edges valid; semantic edges set it explicitly.
DEFINE FIELD OVERWRITE kind   ON related TYPE string DEFAULT 'manual'
  ASSERT $value IN ['semantic', 'tag', 'manual', 'temporal'];

-- ---------------------------------------------------------------------------
-- Search indexes. The HNSW vector index powers semantic KNN (`<|k|>`) over the
-- 384-dim `embedding` field — bge-small-en-v1.5, cosine (see src/embed.ts). Cards
-- without an embedding (pre-enrichment) are simply absent from the index until
-- their vector is written. The BM25 full-text index stays staged: search.ts pins
-- exact matches with a substring scan, so full-text isn't wired yet.
-- ---------------------------------------------------------------------------
DEFINE ANALYZER OVERWRITE card_text TOKENIZERS class FILTERS lowercase, ascii, snowball(english);
-- DEFINE INDEX OVERWRITE card_fts ON card FIELDS title, content SEARCH ANALYZER card_text BM25;  (3.x DDL TBD)
DEFINE INDEX OVERWRITE card_vec ON card FIELDS embedding HNSW DIMENSION 384 DIST COSINE;

-- ---------------------------------------------------------------------------
-- meta: internal bookkeeping (system-only). Holds the backup mirror's last-run
-- marker (meta:backup.last_run). Touched only by the system connection, so it
-- needs no permissions clause.
-- ---------------------------------------------------------------------------
DEFINE TABLE OVERWRITE meta SCHEMALESS;

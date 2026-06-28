-- mymind-api SurrealDB schema — data + native identity in one engine.
-- Idempotent (OVERWRITE). Identical on Surreal Cloud and self-host; only the
-- connection differs. Apply:  bun run schema   (see package.json)

-- ---------------------------------------------------------------------------
-- user + native auth (DEFINE ACCESS). Supabase is fully retired — Surreal mints
-- and verifies the JWTs the API forwards. The API opens each request connection
-- with the caller's token, so the PERMISSIONS clauses below ARE the auth layer.
-- ---------------------------------------------------------------------------
DEFINE TABLE OVERWRITE user SCHEMAFULL;
DEFINE FIELD OVERWRITE email    ON user TYPE string ASSERT string::is::email($value);
DEFINE FIELD OVERWRITE pass     ON user TYPE string;
DEFINE FIELD OVERWRITE created_at ON user TYPE datetime DEFAULT time::now();
DEFINE INDEX OVERWRITE user_email ON user FIELDS email UNIQUE;

DEFINE ACCESS OVERWRITE account ON DATABASE TYPE RECORD
  SIGNUP ( CREATE user SET email = $email, pass = crypto::argon2::generate($pass) )
  SIGNIN ( SELECT * FROM user WHERE email = $email AND crypto::argon2::compare(pass, $pass) )
  DURATION FOR TOKEN 15m, FOR SESSION 30d;

-- ---------------------------------------------------------------------------
-- card document — owner-scoped by record permissions.
-- ---------------------------------------------------------------------------
DEFINE TABLE OVERWRITE card SCHEMAFULL
  PERMISSIONS
    FOR select, update, delete WHERE user_id = $auth.id
    FOR create WHERE $auth.id != NONE;
DEFINE FIELD OVERWRITE user_id     ON card TYPE record<user> | string DEFAULT $auth.id;
DEFINE FIELD OVERWRITE type        ON card TYPE string;
DEFINE FIELD OVERWRITE title       ON card TYPE option<string>;
DEFINE FIELD OVERWRITE content     ON card TYPE option<string>;
DEFINE FIELD OVERWRITE url         ON card TYPE option<string>;
DEFINE FIELD OVERWRITE image_url   ON card TYPE option<string>;
DEFINE FIELD OVERWRITE tags        ON card TYPE array<string> DEFAULT [];
DEFINE FIELD OVERWRITE metadata    ON card FLEXIBLE TYPE object DEFAULT {};
DEFINE FIELD OVERWRITE embedding   ON card TYPE option<array<float>>;
DEFINE FIELD OVERWRITE created_at  ON card TYPE datetime DEFAULT time::now();
DEFINE FIELD OVERWRITE updated_at  ON card TYPE datetime DEFAULT time::now();
DEFINE FIELD OVERWRITE deleted_at  ON card TYPE option<datetime>;
DEFINE FIELD OVERWRITE archived_at ON card TYPE option<datetime>;

-- ---------------------------------------------------------------------------
-- space document (collections / smart queries)
-- ---------------------------------------------------------------------------
DEFINE TABLE OVERWRITE space SCHEMAFULL
  PERMISSIONS FOR select, update, delete, create WHERE owner = $auth.id;
DEFINE FIELD OVERWRITE name     ON space TYPE string;
DEFINE FIELD OVERWRITE query    ON space TYPE option<string>;
DEFINE FIELD OVERWRITE is_smart ON space TYPE bool DEFAULT false;
DEFINE FIELD OVERWRITE owner    ON space TYPE record<user> | string DEFAULT $auth.id;

-- ---------------------------------------------------------------------------
-- related: native graph edge between cards
-- ---------------------------------------------------------------------------
DEFINE TABLE OVERWRITE related SCHEMAFULL TYPE RELATION IN card OUT card;
DEFINE FIELD OVERWRITE weight ON related TYPE float DEFAULT 0.0;
DEFINE FIELD OVERWRITE kind   ON related TYPE string
  ASSERT $value IN ['semantic', 'tag', 'manual', 'temporal'];

-- ---------------------------------------------------------------------------
-- Full-text search (BM25). Vector/HNSW added once NIM embedding dim is frozen.
-- ---------------------------------------------------------------------------
DEFINE ANALYZER OVERWRITE card_text TOKENIZERS class FILTERS lowercase, ascii, snowball(english);
DEFINE INDEX OVERWRITE card_fts ON card FIELDS title, content
  SEARCH ANALYZER card_text BM25 HIGHLIGHTS;
-- DEFINE INDEX OVERWRITE card_vec ON card FIELDS embedding HNSW DIMENSION <d> DIST COSINE;

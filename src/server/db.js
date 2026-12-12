const { neon } = require("@neondatabase/serverless");

const CREATE_STATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS statetb (
    id SERIAL PRIMARY KEY,
    state TEXT NOT NULL,
    date_created TEXT NOT NULL,
    achievement TEXT,
    duration_ms INTEGER,
    triggers INTEGER,
    points INTEGER
  )
`;

const CREATE_USERS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    recovery_hash TEXT UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

const CREATE_USER_INDEX_SQL = `
  CREATE INDEX IF NOT EXISTS idx_statetb_user_id_desc
  ON statetb (user_id, id DESC)
`;

const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 200;

const SELECT_ALL_STATES_SQL =
  "SELECT id, state, date_created, achievement, duration_ms, triggers, points FROM statetb WHERE user_id = $1 ORDER BY id DESC LIMIT $2";
const INSERT_STATE_SQL =
  "INSERT INTO statetb (user_id, state, date_created, achievement, duration_ms, triggers, points) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id";
const UPSERT_RECOVERY_HASH_SQL = `
  INSERT INTO users (user_id, recovery_hash)
  VALUES ($1, $2)
  ON CONFLICT (user_id)
  DO UPDATE SET recovery_hash = EXCLUDED.recovery_hash
`;
const FIND_USER_BY_RECOVERY_HASH_SQL =
  "SELECT user_id FROM users WHERE recovery_hash = $1 LIMIT 1";

const OPTIONAL_COLUMNS = [
  { name: "achievement", definition: "TEXT" },
  { name: "duration_ms", definition: "INTEGER" },
  { name: "triggers", definition: "INTEGER" },
  { name: "points", definition: "INTEGER" },
];

/**
 * Resolves the Postgres connection string from standard Neon / Vercel env vars.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string | undefined}
 */
function resolveDatabaseUrl(env = process.env) {
  return env.DATABASE_URL || env.POSTGRES_URL || env.DATABASE_URL_UNPOOLED || env.POSTGRES_URL_NON_POOLING;
}

/**
 * Creates a Neon serverless Postgres query client.
 * @param {string} connectionString
 * @returns {Promise<import("@neondatabase/serverless").NeonQueryFunction<false, false>>}
 */
async function openDatabase(connectionString) {
  if (typeof connectionString !== "string" || connectionString.trim().length === 0) {
    throw new Error("DATABASE_URL is required to connect to Neon Postgres.");
  }
  return neon(connectionString.trim());
}

/**
 * Ensures the pattern state table and optional metadata columns exist.
 * @param {import("@neondatabase/serverless").NeonQueryFunction<false, false>} db
 * @returns {Promise<void>}
 */
async function initSchema(db) {
  await db.query(CREATE_USERS_TABLE_SQL);
  await db.query(CREATE_STATE_TABLE_SQL);

  for (const col of OPTIONAL_COLUMNS) {
    await db.query(`ALTER TABLE statetb ADD COLUMN IF NOT EXISTS ${col.name} ${col.definition}`);
  }

  await db.query("ALTER TABLE statetb ADD COLUMN IF NOT EXISTS user_id TEXT NOT NULL DEFAULT 'legacy'");
  await db.query(CREATE_USER_INDEX_SQL);
}

/**
 * Lists saved pattern states, newest first, bounded by limit.
 * @param {import("@neondatabase/serverless").NeonQueryFunction<false, false>} db
 * @param {number} [limit]
 * @returns {Promise<Array<{ id: number, state: string, date_created: string, achievement: string | null, duration_ms: number | null, triggers: number | null, points: number | null }>>}
 */
async function listStates(db, userId, limit = DEFAULT_LIST_LIMIT) {
  const safeLimit = Number.isInteger(limit)
    ? Math.min(MAX_LIST_LIMIT, Math.max(1, limit))
    : DEFAULT_LIST_LIMIT;
  return db.query(SELECT_ALL_STATES_SQL, [userId, safeLimit]);
}

/**
 * Inserts a new pattern state row.
 * @param {import("@neondatabase/serverless").NeonQueryFunction<false, false>} db
 * @param {string} userId
 * @param {{ state: string, dateCreated: string, achievement?: string | null, durationMs?: number | null, triggers?: number | null, points?: number | null }} entry
 * @returns {Promise<{ id: number }>}
 */
async function createState(
  db,
  userId,
  { state, dateCreated, achievement = null, durationMs = null, triggers = null, points = null }
) {
  const rows = await db.query(INSERT_STATE_SQL, [
    userId,
    state,
    dateCreated,
    achievement,
    durationMs,
    triggers,
    points,
  ]);
  return { id: rows[0].id };
}

/**
 * Lazily upserts a user's recovery hash, invalidating any previous code.
 * @param {import("@neondatabase/serverless").NeonQueryFunction<false, false>} db
 * @param {string} userId
 * @param {string} recoveryHash
 * @returns {Promise<void>}
 */
async function setRecoveryHash(db, userId, recoveryHash) {
  await db.query(UPSERT_RECOVERY_HASH_SQL, [userId, recoveryHash]);
}

/**
 * Finds a user_id by recovery_hash, or returns null.
 * @param {import("@neondatabase/serverless").NeonQueryFunction<false, false>} db
 * @param {string} recoveryHash
 * @returns {Promise<string | null>}
 */
async function findUserByRecoveryHash(db, recoveryHash) {
  const rows = await db.query(FIND_USER_BY_RECOVERY_HASH_SQL, [recoveryHash]);
  return rows[0]?.user_id ?? null;
}

/**
 * No-op close helper kept for symmetry; Neon HTTP queries are stateless.
 * @returns {Promise<void>}
 */
async function closeDatabase() {
  return Promise.resolve();
}

module.exports = {
  DEFAULT_LIST_LIMIT,
  MAX_LIST_LIMIT,
  resolveDatabaseUrl,
  openDatabase,
  initSchema,
  listStates,
  createState,
  setRecoveryHash,
  findUserByRecoveryHash,
  closeDatabase,
};

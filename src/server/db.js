const { neon } = require("@neondatabase/serverless");

const CREATE_STATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS statetb (
    id SERIAL PRIMARY KEY,
    state TEXT NOT NULL,
    date_created TEXT NOT NULL,
    achievement TEXT,
    duration_ms INTEGER,
    triggers INTEGER
  )
`;

const SELECT_ALL_STATES_SQL =
  "SELECT id, state, date_created, achievement, duration_ms, triggers FROM statetb ORDER BY id DESC";
const INSERT_STATE_SQL =
  "INSERT INTO statetb (state, date_created, achievement, duration_ms, triggers) VALUES ($1, $2, $3, $4, $5) RETURNING id";

const OPTIONAL_COLUMNS = [
  { name: "achievement", definition: "TEXT" },
  { name: "duration_ms", definition: "INTEGER" },
  { name: "triggers", definition: "INTEGER" },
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
  await db.query(CREATE_STATE_TABLE_SQL);

  for (const col of OPTIONAL_COLUMNS) {
    await db.query(`ALTER TABLE statetb ADD COLUMN IF NOT EXISTS ${col.name} ${col.definition}`);
  }
}

/**
 * Lists all saved pattern states, newest first.
 * @param {import("@neondatabase/serverless").NeonQueryFunction<false, false>} db
 * @returns {Promise<Array<{ id: number, state: string, date_created: string, achievement: string | null, duration_ms: number | null, triggers: number | null }>>}
 */
async function listStates(db) {
  return db.query(SELECT_ALL_STATES_SQL);
}

/**
 * Inserts a new pattern state row.
 * @param {import("@neondatabase/serverless").NeonQueryFunction<false, false>} db
 * @param {{ state: string, dateCreated: string, achievement?: string | null, durationMs?: number | null, triggers?: number | null }} entry
 * @returns {Promise<{ id: number }>}
 */
async function createState(db, { state, dateCreated, achievement = null, durationMs = null, triggers = null }) {
  const rows = await db.query(INSERT_STATE_SQL, [
    state,
    dateCreated,
    achievement,
    durationMs,
    triggers,
  ]);
  return { id: rows[0].id };
}

/**
 * No-op close helper kept for symmetry; Neon HTTP queries are stateless.
 * @returns {Promise<void>}
 */
async function closeDatabase() {
  return Promise.resolve();
}

module.exports = {
  resolveDatabaseUrl,
  openDatabase,
  initSchema,
  listStates,
  createState,
  closeDatabase,
};

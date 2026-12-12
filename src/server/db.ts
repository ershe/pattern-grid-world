import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

export type DbClient = Pick<NeonQueryFunction<false, false>, "query">;

export interface StateRow {
  id: number;
  state: string;
  date_created: string;
  achievement: string | null;
  duration_ms: number | null;
  triggers: number | null;
  points: number | null;
}

export interface CreateStateInput {
  state: string;
  dateCreated: string;
  achievement?: string | null;
  durationMs?: number | null;
  triggers?: number | null;
  points?: number | null;
}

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

export const DEFAULT_LIST_LIMIT = 100;
export const MAX_LIST_LIMIT = 200;

const SELECT_ALL_STATES_SQL =
  "SELECT id, state, date_created, achievement, duration_ms, triggers, points FROM statetb WHERE user_id = $1 ORDER BY id DESC LIMIT $2";
const SELECT_ACHIEVED_STATE_SQL =
  "SELECT 1 FROM statetb WHERE user_id = $1 AND state = $2 AND achievement IS NOT NULL LIMIT 1";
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
] as const;

/**
 * Resolves the Postgres connection string from standard Neon / Vercel env vars.
 */
export function resolveDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.DATABASE_URL || env.POSTGRES_URL || env.DATABASE_URL_UNPOOLED || env.POSTGRES_URL_NON_POOLING;
}

/**
 * Creates a Neon serverless Postgres query client.
 */
export async function openDatabase(connectionString: string | undefined): Promise<DbClient> {
  if (typeof connectionString !== "string" || connectionString.trim().length === 0) {
    throw new Error("DATABASE_URL is required to connect to Neon Postgres.");
  }
  return neon(connectionString.trim());
}

/**
 * Ensures the pattern state table and optional metadata columns exist.
 */
export async function initSchema(db: DbClient): Promise<void> {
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
 */
export async function listStates(
  db: DbClient,
  userId: string,
  limit = DEFAULT_LIST_LIMIT,
): Promise<StateRow[]> {
  const safeLimit = Number.isInteger(limit)
    ? Math.min(MAX_LIST_LIMIT, Math.max(1, limit))
    : DEFAULT_LIST_LIMIT;
  const rows = await db.query(SELECT_ALL_STATES_SQL, [userId, safeLimit]);
  return rows as StateRow[];
}

/**
 * Returns true when the user has already archived an achievement for this exact state sequence.
 */
export async function hasAchievedState(
  db: DbClient,
  userId: string,
  state: string,
): Promise<boolean> {
  const rows = await db.query(SELECT_ACHIEVED_STATE_SQL, [userId, state]);
  return rows.length > 0;
}

/**
 * Inserts a new pattern state row.
 */
export async function createState(
  db: DbClient,
  userId: string,
  {
    state,
    dateCreated,
    achievement = null,
    durationMs = null,
    triggers = null,
    points = null,
  }: CreateStateInput,
): Promise<{ id: number }> {
  const rows = (await db.query(INSERT_STATE_SQL, [
    userId,
    state,
    dateCreated,
    achievement,
    durationMs,
    triggers,
    points,
  ])) as Array<{ id: number }>;
  return { id: rows[0].id };
}

/**
 * Lazily upserts a user's recovery hash, invalidating any previous code.
 */
export async function setRecoveryHash(
  db: DbClient,
  userId: string,
  recoveryHash: string,
): Promise<void> {
  await db.query(UPSERT_RECOVERY_HASH_SQL, [userId, recoveryHash]);
}

/**
 * Finds a user_id by recovery_hash, or returns null.
 */
export async function findUserByRecoveryHash(
  db: DbClient,
  recoveryHash: string,
): Promise<string | null> {
  const rows = (await db.query(FIND_USER_BY_RECOVERY_HASH_SQL, [recoveryHash])) as Array<{
    user_id: string;
  }>;
  return rows[0]?.user_id ?? null;
}

/**
 * No-op close helper kept for symmetry; Neon HTTP queries are stateless.
 */
export async function closeDatabase(): Promise<void> {
  return Promise.resolve();
}

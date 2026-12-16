import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { calculateDiodeVectors, type DiodeVector } from "../client/js/symmetry/index.ts";

export type DbClient = Pick<NeonQueryFunction<false, false>, "query">;

export interface StateRow {
  id: number;
  state: string;
  date_created: string;
  achievement: string | null;
  duration_ms: number | null;
  triggers: number | null;
  points: number | null;
  diode_vectors: Array<DiodeVector | null> | null;
}

export interface CreateStateInput {
  state: string;
  dateCreated: string;
  achievement?: string | null;
  durationMs?: number | null;
  triggers?: number | null;
  points?: number | null;
  gridSize?: number | null;
  diodeVectors?: Array<DiodeVector | null> | null;
}

export interface PointsLeaderboardRow {
  nickname: string;
  total_score: number;
  pattern_count: number;
  top_pattern_state: string | null;
}

export interface SpeedLeaderboardRow {
  nickname: string;
  duration_ms: number;
  triggers: number;
  points: number | null;
}

export type MlFeedbackStage = 1 | 2 | 3;
export type MlFeedbackWinner = "A" | "B";

export interface RecordMlFeedbackInput {
  stage: MlFeedbackStage;
  gridSize: number;
  candidateA: readonly number[];
  candidateB: readonly number[];
  winner: MlFeedbackWinner;
}

export interface RecordMlFeedbackResult {
  id: number;
  created_at: string;
}

const CREATE_STATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS statetb (
    id SERIAL PRIMARY KEY,
    state TEXT NOT NULL,
    date_created TEXT NOT NULL,
    achievement TEXT,
    duration_ms INTEGER,
    triggers INTEGER,
    points INTEGER,
    grid_size INTEGER,
    diode_vectors JSONB
  )
`;

const CREATE_USERS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    recovery_hash TEXT UNIQUE,
    nickname TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

const CREATE_USERS_NICKNAME_INDEX_SQL = `
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_nickname_lower_unique
  ON users (LOWER(nickname))
  WHERE nickname IS NOT NULL
`;

const CREATE_USER_INDEX_SQL = `
  CREATE INDEX IF NOT EXISTS idx_statetb_user_id_desc
  ON statetb (user_id, id DESC)
`;

const CREATE_USER_POINTS_INDEX_SQL = `
  CREATE INDEX IF NOT EXISTS idx_statetb_user_points
  ON statetb (user_id, points)
`;

const CREATE_SPEED_INDEX_SQL = `
  CREATE INDEX IF NOT EXISTS idx_statetb_speed
  ON statetb (achievement, grid_size, duration_ms ASC, triggers ASC)
`;

export const ML_ALLOWED_GRID_SIDES: ReadonlySet<number> = new Set([4, 6, 8, 12, 16, 24, 64, 128]);

const CREATE_ML_FEEDBACK_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS ml_feedback (
    id SERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    stage SMALLINT NOT NULL CHECK (stage IN (1, 2, 3)), -- 1 = monochrome, 2 = grayscale, 3 = color
    grid_size SMALLINT NOT NULL CHECK (grid_size IN (4, 6, 8, 12, 16, 24, 64, 128)),
    candidate_a JSONB NOT NULL,       -- Stage 1: flat int array [0..3] of length N*N
    candidate_b JSONB NOT NULL,
    winner CHAR(1) NOT NULL CHECK (winner IN ('A', 'B')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

const CREATE_ML_FEEDBACK_INDEX_SQL = `
  CREATE INDEX IF NOT EXISTS idx_ml_feedback_stage_created
  ON ml_feedback (stage, created_at DESC)
`;
const INSERT_ML_FEEDBACK_SQL = `
  INSERT INTO ml_feedback (user_id, stage, grid_size, candidate_a, candidate_b, winner)
  VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)
  RETURNING id, created_at::text AS created_at
`;

export const DEFAULT_LIST_LIMIT = 100;
export const MAX_LIST_LIMIT = 200;
export const DEFAULT_LEADERBOARD_LIMIT = 50;
export const MAX_LEADERBOARD_LIMIT = 50;

const SELECT_ALL_STATES_SQL =
  "SELECT id, state, date_created, achievement, duration_ms, triggers, points, diode_vectors FROM statetb WHERE user_id = $1 ORDER BY id DESC LIMIT $2";
const SELECT_ACHIEVED_STATE_SQL =
  "SELECT 1 FROM statetb WHERE user_id = $1 AND state = $2 AND achievement IS NOT NULL LIMIT 1";
const INSERT_STATE_SQL =
  "INSERT INTO statetb (user_id, state, date_created, achievement, duration_ms, triggers, points, grid_size, diode_vectors) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) RETURNING id";
const SELECT_MISSING_DIODE_VECTORS_SQL =
  "SELECT id, state FROM statetb WHERE diode_vectors IS NULL";
const UPDATE_DIODE_VECTORS_SQL =
  "UPDATE statetb SET diode_vectors = $2::jsonb WHERE id = $1";
const SELECT_POINTS_LEADERBOARD_SQL = `
  WITH top_patterns AS (
    SELECT DISTINCT ON (s.user_id)
      s.user_id,
      s.state AS top_pattern_state
    FROM statetb s
    INNER JOIN users u ON u.user_id = s.user_id
    WHERE u.nickname IS NOT NULL
    ORDER BY s.user_id, s.points DESC NULLS LAST, s.id DESC
  )
  SELECT
    u.nickname,
    COALESCE(SUM(s.points), 0)::int AS total_score,
    COUNT(s.id)::int AS pattern_count,
    tp.top_pattern_state
  FROM statetb s
  INNER JOIN users u ON u.user_id = s.user_id
  LEFT JOIN top_patterns tp ON tp.user_id = s.user_id
  WHERE u.nickname IS NOT NULL
  GROUP BY u.user_id, u.nickname, tp.top_pattern_state
  ORDER BY total_score DESC, pattern_count DESC, u.nickname ASC
  LIMIT $1
`;
const SELECT_MOST_COMPLETED_LEADERBOARD_SQL = `
  WITH top_patterns AS (
    SELECT DISTINCT ON (s.user_id)
      s.user_id,
      s.state AS top_pattern_state
    FROM statetb s
    INNER JOIN users u ON u.user_id = s.user_id
    WHERE u.nickname IS NOT NULL
    ORDER BY s.user_id, s.points DESC NULLS LAST, s.id DESC
  )
  SELECT
    u.nickname,
    COALESCE(SUM(s.points), 0)::int AS total_score,
    COUNT(s.id)::int AS pattern_count,
    tp.top_pattern_state
  FROM statetb s
  INNER JOIN users u ON u.user_id = s.user_id
  LEFT JOIN top_patterns tp ON tp.user_id = s.user_id
  WHERE u.nickname IS NOT NULL
  GROUP BY u.user_id, u.nickname, tp.top_pattern_state
  ORDER BY pattern_count DESC, total_score DESC, u.nickname ASC
  LIMIT $1
`;
const SELECT_SPEED_LEADERBOARD_SQL = `
  WITH ranked AS (
    SELECT
      u.nickname,
      s.duration_ms,
      s.triggers,
      s.points,
      ROW_NUMBER() OVER (
        PARTITION BY s.user_id
        ORDER BY s.duration_ms ASC, s.triggers ASC, s.id ASC
      ) AS rn
    FROM statetb s
    INNER JOIN users u ON u.user_id = s.user_id
    WHERE u.nickname IS NOT NULL
      AND s.achievement = $1
      AND s.grid_size = $2::int
      AND s.triggers >= ($2::int * $2::int)
      AND s.duration_ms > 0
  )
  SELECT nickname, duration_ms, triggers, points
  FROM ranked
  WHERE rn = 1
  ORDER BY duration_ms ASC, triggers ASC, nickname ASC
  LIMIT $3
`;
const UPSERT_RECOVERY_HASH_SQL = `
  INSERT INTO users (user_id, recovery_hash)
  VALUES ($1, $2)
  ON CONFLICT (user_id)
  DO UPDATE SET recovery_hash = EXCLUDED.recovery_hash
`;
const FIND_USER_BY_RECOVERY_HASH_SQL =
  "SELECT user_id FROM users WHERE recovery_hash = $1 LIMIT 1";
const SELECT_USER_NICKNAME_SQL =
  "SELECT nickname FROM users WHERE user_id = $1 LIMIT 1";
const CLEAR_USER_NICKNAME_SQL =
  "UPDATE users SET nickname = NULL WHERE user_id = $1";
const UPSERT_USER_NICKNAME_SQL = `
  INSERT INTO users (user_id, nickname)
  VALUES ($1, $2)
  ON CONFLICT (user_id)
  DO UPDATE SET nickname = EXCLUDED.nickname
  RETURNING nickname
`;

const OPTIONAL_COLUMNS = [
  { name: "achievement", definition: "TEXT" },
  { name: "duration_ms", definition: "INTEGER" },
  { name: "triggers", definition: "INTEGER" },
  { name: "points", definition: "INTEGER" },
  // Historical rows created before this migration have grid_size = NULL and are excluded from the Speed leaderboard unless backfilled.
  { name: "grid_size", definition: "INTEGER" },
  { name: "diode_vectors", definition: "JSONB" },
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
  await db.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS nickname TEXT");
  await db.query(CREATE_USERS_NICKNAME_INDEX_SQL);
  await db.query(CREATE_STATE_TABLE_SQL);

  for (const col of OPTIONAL_COLUMNS) {
    await db.query(`ALTER TABLE statetb ADD COLUMN IF NOT EXISTS ${col.name} ${col.definition}`);
  }

  await db.query("ALTER TABLE statetb ADD COLUMN IF NOT EXISTS user_id TEXT NOT NULL DEFAULT 'legacy'");
  await db.query(CREATE_USER_INDEX_SQL);
  await db.query(CREATE_USER_POINTS_INDEX_SQL);
  await db.query(CREATE_SPEED_INDEX_SQL);
  await db.query(CREATE_ML_FEEDBACK_TABLE_SQL);
  await db.query("ALTER TABLE ml_feedback DROP CONSTRAINT IF EXISTS ml_feedback_grid_size_check");
  await db.query(
    "ALTER TABLE ml_feedback ADD CONSTRAINT ml_feedback_grid_size_check CHECK (grid_size IN (4, 6, 8, 12, 16, 24, 64, 128))",
  );
  await db.query(CREATE_ML_FEEDBACK_INDEX_SQL);
  await backfillDiodeVectors(db);
}

/**
 * Calculates and stores diode_vectors for any saved rows where diode_vectors is NULL.
 */
export async function backfillDiodeVectors(db: DbClient): Promise<number> {
  const rows = (await db.query(SELECT_MISSING_DIODE_VECTORS_SQL)) as Array<{
    id: number;
    state: string;
  }>;

  for (const row of rows) {
    const tokens = row.state
      .trim()
      .split(/\s+/)
      .filter((token) => token.length > 0)
      .map(Number);
    const vectors = calculateDiodeVectors(tokens);
    await db.query(UPDATE_DIODE_VECTORS_SQL, [row.id, JSON.stringify(vectors)]);
  }

  return rows.length;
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
    gridSize = null,
    diodeVectors = null,
  }: CreateStateInput,
): Promise<{ id: number }> {
  const resolvedVectors =
    diodeVectors ??
    calculateDiodeVectors(
      state
        .trim()
        .split(/\s+/)
        .filter((token) => token.length > 0)
        .map(Number),
    );
  const rows = (await db.query(INSERT_STATE_SQL, [
    userId,
    state,
    dateCreated,
    achievement,
    durationMs,
    triggers,
    points,
    gridSize,
    JSON.stringify(resolvedVectors),
  ])) as Array<{ id: number }>;
  return { id: rows[0].id };
}

/**
 * Records a pairwise user preference vote for an ML-generated candidate pair.
 */
export async function recordMlFeedback(
  db: DbClient,
  userId: string,
  { stage, gridSize, candidateA, candidateB, winner }: RecordMlFeedbackInput,
): Promise<RecordMlFeedbackResult> {
  if (stage !== 1 && stage !== 2 && stage !== 3) {
    throw new Error(`Invalid ML feedback stage: ${String(stage)}`);
  }
  if (!Number.isInteger(gridSize) || !ML_ALLOWED_GRID_SIDES.has(gridSize)) {
    throw new Error(`Invalid ML feedback gridSize: ${String(gridSize)}`);
  }
  const expectedLength = gridSize * gridSize;
  if (candidateA.length !== expectedLength || candidateB.length !== expectedLength) {
    throw new Error(
      `Candidate arrays must each have length ${expectedLength} for gridSize ${gridSize}.`,
    );
  }
  if (winner !== "A" && winner !== "B") {
    throw new Error(`Invalid ML feedback winner: ${String(winner)}`);
  }

  const rows = (await db.query(INSERT_ML_FEEDBACK_SQL, [
    userId,
    stage,
    gridSize,
    JSON.stringify(candidateA),
    JSON.stringify(candidateB),
    winner,
  ])) as Array<RecordMlFeedbackResult>;
  return rows[0];
}

function clampLeaderboardLimit(limit: number): number {
  return Number.isInteger(limit)
    ? Math.min(MAX_LEADERBOARD_LIMIT, Math.max(1, limit))
    : DEFAULT_LEADERBOARD_LIMIT;
}

/**
 * Returns opted-in players ranked by total verified points descending.
 */
export async function getPointsLeaderboard(
  db: DbClient,
  limit = DEFAULT_LEADERBOARD_LIMIT,
): Promise<PointsLeaderboardRow[]> {
  const rows = await db.query(SELECT_POINTS_LEADERBOARD_SQL, [clampLeaderboardLimit(limit)]);
  return rows as PointsLeaderboardRow[];
}

/**
 * Returns opted-in players ranked by total saved patterns descending.
 */
export async function getMostCompletedLeaderboard(
  db: DbClient,
  limit = DEFAULT_LEADERBOARD_LIMIT,
): Promise<PointsLeaderboardRow[]> {
  const rows = await db.query(SELECT_MOST_COMPLETED_LEADERBOARD_SQL, [
    clampLeaderboardLimit(limit),
  ]);
  return rows as PointsLeaderboardRow[];
}

/**
 * Returns opted-in players ranked by their fastest single run for a pattern and grid size.
 */
export async function getSpeedLeaderboard(
  db: DbClient,
  pattern: string,
  gridSize: number,
  limit = DEFAULT_LEADERBOARD_LIMIT,
): Promise<SpeedLeaderboardRow[]> {
  const rows = await db.query(SELECT_SPEED_LEADERBOARD_SQL, [
    pattern,
    gridSize,
    clampLeaderboardLimit(limit),
  ]);
  return rows as SpeedLeaderboardRow[];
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
 * Fetches the player's optional nickname, or returns null when unset.
 */
export async function getUserNickname(db: DbClient, userId: string): Promise<string | null> {
  const rows = (await db.query(SELECT_USER_NICKNAME_SQL, [userId])) as Array<{
    nickname: string | null;
  }>;
  return rows[0]?.nickname ?? null;
}

/**
 * Sets or clears a player's optional nickname without creating blank user rows on clear.
 */
export async function setUserNickname(
  db: DbClient,
  userId: string,
  nickname: string | null,
): Promise<string | null> {
  if (nickname === null) {
    await db.query(CLEAR_USER_NICKNAME_SQL, [userId]);
    return null;
  }

  const rows = (await db.query(UPSERT_USER_NICKNAME_SQL, [userId, nickname])) as Array<{
    nickname: string | null;
  }>;
  return rows[0]?.nickname ?? nickname;
}

/**
 * No-op close helper kept for symmetry; Neon HTTP queries are stateless.
 */
export async function closeDatabase(): Promise<void> {
  return Promise.resolve();
}

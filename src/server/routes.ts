import express, { type Request, type Router } from "express";
import {
  TRANSFORMS,
  calculateDiodeVectors,
  calculateSymmetryPoints,
  detectGridCohesion,
  isOddGridAllowedForSymmetry,
  isTrackedSymmetry,
  type CellState,
} from "../client/js/symmetry/index.ts";
import {
  DEFAULT_LEADERBOARD_LIMIT,
  DEFAULT_LIST_LIMIT,
  MAX_LEADERBOARD_LIMIT,
  createState,
  findUserByRecoveryHash,
  getMostCompletedLeaderboard,
  getPointsLeaderboard,
  getSpeedLeaderboard,
  getUserNickname,
  hasAchievedState,
  listStates,
  ML_ALLOWED_GRID_SIDES,
  recordMlFeedback,
  setRecoveryHash,
  setUserNickname,
  type DbClient,
  type MlFeedbackWinner,
  type RecordMlFeedbackInput,
} from "./db.ts";
import { validateNickname } from "./nickname.ts";
import {
  generateRecoveryCode,
  hashRecoveryCode,
  setSessionCookie,
  type AuthenticatedRequest,
} from "./session.ts";

export const MIN_GRID_SIDE = 4;
export const MAX_GRID_SIDE = 128;
export const ALLOWED_GRID_SIDES: ReadonlySet<number> = new Set([4, 6, 8, 12, 16, 24, 64, 128]);
const STATE_TOKEN_REGEX = /^[0-4]$/;
const TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

export interface ValidatedStatePayload {
  state: string;
  side: number;
  tokens: number[];
  dateCreated: string;
  achievement: string | null;
  durationMs: number | null;
  triggers: number | null;
  points: number | null;
}

export type ValidationResult =
  | { ok: true; value: ValidatedStatePayload }
  | { ok: false; error: string };

export interface RouterDeps {
  db: DbClient;
  getNow?: () => Date;
}

/**
 * Formats a Date into "YYYY-MM-DD HH:MM:SS" in local time.
 */
function formatTimestamp(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Validates and normalizes an incoming pattern state payload.
 */
export function validateStatePayload(body: unknown, getNow: () => Date): ValidationResult {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const record = body as Record<string, unknown>;
  const rawState = typeof record.state === "string" ? record.state.trim() : "";
  const rawTokens = rawState ? rawState.split(/\s+/) : [];
  const side = Math.sqrt(rawTokens.length);
  const allDigitsValid = rawTokens.every((token) => STATE_TOKEN_REGEX.test(token));

  if (
    !Number.isInteger(side) ||
    side < MIN_GRID_SIDE ||
    side > MAX_GRID_SIDE ||
    side % 2 !== 0 ||
    !allDigitsValid
  ) {
    return {
      ok: false,
      error: `Invalid state: expected an even N×N grid (${MIN_GRID_SIDE} <= N <= ${MAX_GRID_SIDE}) of digits between 0 and 4.`,
    };
  }

  let dateCreated: string;
  if (record.date_created !== undefined && record.date_created !== null) {
    const trimmedDate = typeof record.date_created === "string" ? record.date_created.trim() : "";
    if (!TIMESTAMP_REGEX.test(trimmedDate)) {
      return {
        ok: false,
        error: "Invalid date_created: expected YYYY-MM-DD HH:MM:SS format.",
      };
    }
    dateCreated = trimmedDate;
  } else {
    dateCreated = formatTimestamp(getNow());
  }

  const normalizedState = rawTokens.join(" ");
  const tokens = rawTokens.map(Number);
  const achievement =
    typeof record.achievement === "string" && record.achievement.trim().length > 0
      ? record.achievement.trim().slice(0, 100)
      : null;
  const durationMs =
    typeof record.duration_ms === "number" &&
    Number.isFinite(record.duration_ms) &&
    record.duration_ms >= 0
      ? Math.round(record.duration_ms)
      : null;
  const triggers =
    typeof record.triggers === "number" && Number.isInteger(record.triggers) && record.triggers >= 0
      ? record.triggers
      : null;
  const points =
    typeof record.points === "number" && Number.isInteger(record.points) && record.points >= 0
      ? record.points
      : null;

  return {
    ok: true,
    value: {
      state: normalizedState,
      side,
      tokens,
      dateCreated,
      achievement,
      durationMs,
      triggers,
      points,
    },
  };
}

/**
 * Creates the API router for saved triangle grid patterns.
 */
export function createStatesRouter({ db, getNow = () => new Date() }: RouterDeps): Router {
  const router = express.Router();

  router.get("/", async (req, res, next) => {
    try {
      const requestedLimit = Number(req.query?.limit);
      const limit = Number.isInteger(requestedLimit) ? requestedLimit : DEFAULT_LIST_LIMIT;
      const rows = await listStates(db, (req as AuthenticatedRequest).userId, limit);
      res.json({ states: rows });
    } catch (err) {
      next(err);
    }
  });

  router.post("/", express.json(), async (req, res, next) => {
    const validation = validateStatePayload(req.body, getNow);
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }

    try {
      const { state, side, tokens, dateCreated, achievement, durationMs, triggers, points } =
        validation.value;

      const cohesion = detectGridCohesion(tokens, side);
      let verifiedAchievement: string | null = null;
      let verifiedPoints: number | null = null;

      if (cohesion.achieved && cohesion.kind) {
        if (achievement && achievement !== cohesion.kind) {
          res.status(400).json({ error: "Achievement does not match detected pattern symmetry." });
          return;
        }
        if (await hasAchievedState(db, (req as AuthenticatedRequest).userId, state)) {
          res.status(409).json({ error: "This pattern sequence has already been achieved." });
          return;
        }
        verifiedAchievement = cohesion.kind;
        verifiedPoints = calculateSymmetryPoints(cohesion.kind, side).points;

        if (
          durationMs === null ||
          durationMs <= 0 ||
          triggers === null ||
          triggers < side * side
        ) {
          res.status(400).json({
            error: `Invalid speed metrics: duration_ms must be > 0 and triggers must be >= ${side * side}.`,
          });
          return;
        }
      } else if (achievement !== null || (points !== null && points > 0)) {
        res.status(400).json({
          error: "Invalid achievement: pattern does not satisfy the claimed symmetry.",
        });
        return;
      }

      const diodeVectors = calculateDiodeVectors(tokens);
      const result = await createState(db, (req as AuthenticatedRequest).userId, {
        state,
        dateCreated,
        achievement: verifiedAchievement,
        durationMs,
        triggers,
        points: verifiedPoints,
        gridSize: side,
        diodeVectors,
      });
      res.status(201).json({ message: "Pattern saved", id: result.id });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

const RATE_LIMIT_WINDOW_MS = 60_000;
const RESTORE_MAX_ATTEMPTS = 5;
const NICKNAME_MAX_ATTEMPTS = 10;
const ML_FEEDBACK_MAX_ATTEMPTS = 60;
const MAX_TRACKED_IPS = 1000;

/**
 * Creates a bounded in-memory sliding-window rate limiter keyed by client IP.
 */
function createRateLimiter(
  getNowMs: () => number,
  maxAttempts: number,
  windowMs = RATE_LIMIT_WINDOW_MS,
  maxTrackedIps = MAX_TRACKED_IPS,
): (ip: string) => boolean {
  const attemptsByIp = new Map<string, number[]>();

  return (ip: string): boolean => {
    const now = getNowMs();
    const cutoff = now - windowMs;

    for (const [key, timestamps] of attemptsByIp) {
      const recent = timestamps.filter((ts) => ts > cutoff);
      if (recent.length === 0) {
        attemptsByIp.delete(key);
      } else {
        attemptsByIp.set(key, recent);
      }
    }

    const existing = attemptsByIp.get(ip) || [];
    if (existing.length >= maxAttempts) {
      return false;
    }

    if (!attemptsByIp.has(ip) && attemptsByIp.size >= maxTrackedIps) {
      const oldestKey = attemptsByIp.keys().next().value;
      if (oldestKey !== undefined) {
        attemptsByIp.delete(oldestKey);
      }
    }

    existing.push(now);
    attemptsByIp.set(ip, existing);
    return true;
  };
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "23505"
  );
}

/**
 * Extracts the client IP resolved by Express (respecting trust proxy without trusting spoofed leftmost headers).
 */
function getClientIp(req: Request): string {
  return req.ip || "unknown";
}

/**
 * Creates the API router for session recovery and sync.
 */
export function createSessionRouter({ db, getNow = () => new Date() }: RouterDeps): Router {
  const router = express.Router();
  const allowRestoreAttempt = createRateLimiter(() => getNow().getTime(), RESTORE_MAX_ATTEMPTS);
  const allowNicknameAttempt = createRateLimiter(() => getNow().getTime(), NICKNAME_MAX_ATTEMPTS);

  router.get("/nickname", async (req, res, next) => {
    try {
      const nickname = await getUserNickname(db, (req as AuthenticatedRequest).userId);
      res.status(200).json({ nickname });
    } catch (err) {
      next(err);
    }
  });

  router.put("/nickname", express.json(), async (req, res, next) => {
    if (!allowNicknameAttempt(getClientIp(req))) {
      res.status(429).json({ error: "Too many nickname updates. Please try again later." });
      return;
    }

    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      res.status(400).json({ error: "Request body must be a JSON object." });
      return;
    }

    const body = req.body as { nickname?: unknown };
    const result = validateNickname(body.nickname);
    if (!result.valid) {
      res.status(400).json({ error: result.error });
      return;
    }

    try {
      const savedNickname = await setUserNickname(
        db,
        (req as AuthenticatedRequest).userId,
        result.nickname,
      );
      res.status(200).json({ nickname: savedNickname });
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(409).json({ error: "That nickname is already taken." });
        return;
      }
      next(err);
    }
  });

  router.post("/recovery-code", async (req, res, next) => {
    try {
      const code = generateRecoveryCode();
      const hash = hashRecoveryCode(code);
      if (!hash) {
        throw new Error("Generated recovery code could not be hashed.");
      }
      await setRecoveryHash(db, (req as AuthenticatedRequest).userId, hash);
      res.status(201).json({ recoveryCode: code });
    } catch (err) {
      next(err);
    }
  });

  router.post("/restore", express.json(), async (req, res, next) => {
    if (!allowRestoreAttempt(getClientIp(req))) {
      res.status(429).json({ error: "Too many restore attempts. Please try again later." });
      return;
    }

    const body = req.body as { recoveryCode?: unknown } | undefined;
    const hash = hashRecoveryCode(body?.recoveryCode);
    if (!hash) {
      res.status(400).json({ error: "Invalid recovery code format." });
      return;
    }

    try {
      const restoredUserId = await findUserByRecoveryHash(db, hash);
      if (!restoredUserId) {
        res.status(404).json({ error: "Recovery code not found." });
        return;
      }

      setSessionCookie(res, restoredUserId);
      res.status(200).json({ restored: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

const LEADERBOARD_BOARDS = new Set(["points", "total", "speed"] as const);
type LeaderboardBoard = "points" | "total" | "speed";
const LEADERBOARD_CACHE_HEADER = "public, max-age=30, s-maxage=30, stale-while-revalidate=60";

/**
 * Creates the stateless public leaderboard router (mounted before sessionMiddleware).
 */
export function createLeaderboardRouter({ db }: Pick<RouterDeps, "db">): Router {
  const router = express.Router();

  router.get("/", async (req, res, next) => {
    const rawBoard = req.query?.board === undefined ? "points" : String(req.query.board).trim();
    if (!LEADERBOARD_BOARDS.has(rawBoard as LeaderboardBoard)) {
      res.status(400).json({ error: "Invalid board: expected 'points', 'total', or 'speed'." });
      return;
    }
    const board = rawBoard as LeaderboardBoard;

    const rawLimit = req.query?.limit;
    const parsedLimit =
      rawLimit === undefined ? DEFAULT_LEADERBOARD_LIMIT : Number.parseInt(String(rawLimit), 10);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(MAX_LEADERBOARD_LIMIT, Math.max(1, parsedLimit))
      : DEFAULT_LEADERBOARD_LIMIT;

    try {
      if (board === "points") {
        const leaderboard = await getPointsLeaderboard(db, limit);
        res.setHeader("Cache-Control", LEADERBOARD_CACHE_HEADER);
        res.status(200).json({ board, leaderboard });
        return;
      }

      if (board === "total") {
        const leaderboard = await getMostCompletedLeaderboard(db, limit);
        res.setHeader("Cache-Control", LEADERBOARD_CACHE_HEADER);
        res.status(200).json({ board, leaderboard });
        return;
      }

      const pattern = typeof req.query?.pattern === "string" ? req.query.pattern.trim() : "";
      if (!pattern || !isTrackedSymmetry(pattern)) {
        res.status(400).json({ error: "Invalid or missing symmetry pattern." });
        return;
      }

      const rawGridSize =
        typeof req.query?.gridSize === "string" ? req.query.gridSize.trim() : "";
      if (!/^\d+$/.test(rawGridSize)) {
        res.status(400).json({ error: "Invalid or missing gridSize." });
        return;
      }
      const gridSize = Number.parseInt(rawGridSize, 10);
      if (gridSize < MIN_GRID_SIDE || gridSize > MAX_GRID_SIDE) {
        res.status(400).json({
          error: `Invalid gridSize: expected integer between ${MIN_GRID_SIDE} and ${MAX_GRID_SIDE}.`,
        });
        return;
      }
      if (gridSize % 2 !== 0 && !isOddGridAllowedForSymmetry(pattern)) {
        res.status(400).json({
          error: `${pattern} requires an even gridSize.`,
        });
        return;
      }

      const leaderboard = await getSpeedLeaderboard(db, pattern, gridSize, limit);
      res.setHeader("Cache-Control", LEADERBOARD_CACHE_HEADER);
      res.status(200).json({ board, pattern, gridSize, leaderboard });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export type MlFeedbackValidationResult =
  | { ok: true; value: RecordMlFeedbackInput }
  | { ok: false; error: string };

function isValidStage1CandidateArray(value: unknown, expectedLength: number): value is number[] {
  if (!Array.isArray(value) || value.length !== expectedLength) {
    return false;
  }
  for (let i = 0; i < value.length; i++) {
    const cell = value[i];
    if (!Number.isInteger(cell) || cell < 0 || cell > 3) {
      return false;
    }
  }
  return true;
}

function matchesD4Transform(
  candidateA: readonly number[],
  candidateB: readonly number[],
  gridSize: number,
  rotations: number,
  flipVerticalAxis: boolean,
): boolean {
  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      let nr = r;
      let nc = c;
      // Stage 1 encodes orientations 0..3; symmetry TRANSFORMS maps CellState 1..4.
      let orient = (candidateA[r * gridSize + c] + 1) as CellState;
      for (let k = 0; k < rotations; k++) {
        [nr, nc] = TRANSFORMS.C4.pos(nr, nc, gridSize);
        orient = TRANSFORMS.C4.orient[orient];
      }
      if (flipVerticalAxis) {
        [nr, nc] = TRANSFORMS.RV.pos(nr, nc, gridSize);
        orient = TRANSFORMS.RV.orient[orient];
      }
      if (orient - 1 !== candidateB[nr * gridSize + nc]) {
        return false;
      }
    }
  }
  return true;
}

function areD4Equivalent(
  candidateA: readonly number[],
  candidateB: readonly number[],
  gridSize: number,
): boolean {
  for (let rotations = 0; rotations < 4; rotations++) {
    if (
      matchesD4Transform(candidateA, candidateB, gridSize, rotations, false) ||
      matchesD4Transform(candidateA, candidateB, gridSize, rotations, true)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates an incoming ML pairwise preference feedback payload.
 */
export function validateMlFeedbackPayload(body: unknown): MlFeedbackValidationResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const record = body as Record<string, unknown>;
  const stage = record.stage;
  if (stage !== 1) {
    return {
      ok: false,
      error: "Invalid stage: only stage 1 (monochrome) is currently supported.",
    };
  }

  const gridSize = record.gridSize;
  if (
    typeof gridSize !== "number" ||
    !Number.isInteger(gridSize) ||
    !ML_ALLOWED_GRID_SIDES.has(gridSize)
  ) {
    return {
      ok: false,
      error: `Invalid gridSize: expected one of ${Array.from(ML_ALLOWED_GRID_SIDES).join(", ")}.`,
    };
  }

  const winner = record.winner;
  if (winner !== "A" && winner !== "B") {
    return { ok: false, error: "Invalid winner: expected 'A' or 'B'." };
  }

  const expectedLength = gridSize * gridSize;
  const candidateA = record.candidateA;
  const candidateB = record.candidateB;
  if (
    !isValidStage1CandidateArray(candidateA, expectedLength) ||
    !isValidStage1CandidateArray(candidateB, expectedLength)
  ) {
    return {
      ok: false,
      error: `Invalid candidates: expected arrays of length ${expectedLength} containing integers 0..3.`,
    };
  }

  if (areD4Equivalent(candidateA, candidateB, gridSize)) {
    return {
      ok: false,
      error: "Invalid candidates: candidateA and candidateB must not be identical or D4-equivalent.",
    };
  }

  return {
    ok: true,
    value: {
      stage,
      gridSize,
      candidateA,
      candidateB,
      winner: winner as MlFeedbackWinner,
    },
  };
}

/**
 * Creates the API router for ML pairwise preference feedback.
 */
export function createMlRouter({ db, getNow = () => new Date() }: RouterDeps): Router {
  const router = express.Router();
  const allowFeedbackVote = createRateLimiter(
    () => getNow().getTime(),
    ML_FEEDBACK_MAX_ATTEMPTS,
  );

  router.post("/feedback", express.json({ limit: "256kb" }), async (req, res, next) => {
    if (!allowFeedbackVote(getClientIp(req))) {
      res.status(429).json({ error: "Too many feedback votes. Please try again later." });
      return;
    }

    const validation = validateMlFeedbackPayload(req.body);
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }

    try {
      const result = await recordMlFeedback(
        db,
        (req as AuthenticatedRequest).userId,
        validation.value,
      );
      res.status(201).json({ ok: true, id: result.id });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

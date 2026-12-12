const express = require("express");
const {
  DEFAULT_LIST_LIMIT,
  listStates,
  createState,
  setRecoveryHash,
  findUserByRecoveryHash,
} = require("./db");
const {
  generateRecoveryCode,
  hashRecoveryCode,
  setSessionCookie,
} = require("./session");

const MIN_GRID_SIDE = 4;
const MAX_GRID_SIDE = 16;
const ALLOWED_GRID_SIDES = new Set([4, 6, 8, 12, 16]);
const STATE_TOKEN_REGEX = /^[0-4]$/;
const TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

let symmetryEnginePromise = null;

function getSymmetryEngine() {
  if (!symmetryEnginePromise) {
    symmetryEnginePromise = import("../client/js/symmetry/index.js");
  }
  return symmetryEnginePromise;
}

/**
 * Formats a Date into "YYYY-MM-DD HH:MM:SS" in local time.
 * @param {Date} date
 * @returns {string}
 */
function formatTimestamp(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Validates and normalizes an incoming pattern state payload.
 * @param {unknown} body
 * @param {() => Date} getNow
 * @returns {{ ok: true, value: { state: string, side: number, tokens: number[], dateCreated: string, achievement: string | null, durationMs: number | null, triggers: number | null, points: number | null } } | { ok: false, error: string }}
 */
function validateStatePayload(body, getNow) {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const rawState = typeof body.state === "string" ? body.state.trim() : "";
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

  let dateCreated;
  if (body.date_created !== undefined && body.date_created !== null) {
    const trimmedDate = typeof body.date_created === "string" ? body.date_created.trim() : "";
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
    typeof body.achievement === "string" && body.achievement.trim().length > 0
      ? body.achievement.trim().slice(0, 100)
      : null;
  const durationMs =
    typeof body.duration_ms === "number" && Number.isFinite(body.duration_ms) && body.duration_ms >= 0
      ? Math.round(body.duration_ms)
      : null;
  const triggers =
    typeof body.triggers === "number" && Number.isInteger(body.triggers) && body.triggers >= 0
      ? body.triggers
      : null;
  const points =
    typeof body.points === "number" && Number.isInteger(body.points) && body.points >= 0
      ? body.points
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
 * @param {{ db: import("@neondatabase/serverless").NeonQueryFunction<false, false>, getNow?: () => Date }} deps
 * @returns {express.Router}
 */
function createStatesRouter({ db, getNow = () => new Date() }) {
  const router = express.Router();

  router.get("/", async (req, res, next) => {
    try {
      const requestedLimit = Number(req.query?.limit);
      const limit = Number.isInteger(requestedLimit) ? requestedLimit : DEFAULT_LIST_LIMIT;
      const rows = await listStates(db, req.userId, limit);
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
      const { detectGridCohesion, calculateSymmetryPoints } = await getSymmetryEngine();
      const { state, side, tokens, dateCreated, achievement, durationMs, triggers, points } =
        validation.value;

      const cohesion = detectGridCohesion(tokens, side);
      let verifiedAchievement = null;
      let verifiedPoints = null;

      if (cohesion.achieved) {
        if (achievement && achievement !== cohesion.kind) {
          res.status(400).json({ error: "Achievement does not match detected pattern symmetry." });
          return;
        }
        verifiedAchievement = cohesion.kind;
        verifiedPoints = calculateSymmetryPoints(cohesion.kind, side).points;
      } else if (achievement !== null || (points !== null && points > 0)) {
        res.status(400).json({
          error: "Invalid achievement: pattern does not satisfy the claimed symmetry.",
        });
        return;
      }

      const result = await createState(db, req.userId, {
        state,
        dateCreated,
        achievement: verifiedAchievement,
        durationMs,
        triggers,
        points: verifiedPoints,
      });
      res.status(201).json({ message: "Pattern saved", id: result.id });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

const RESTORE_WINDOW_MS = 60_000;
const RESTORE_MAX_ATTEMPTS = 5;
const RESTORE_MAX_TRACKED_IPS = 1000;

/**
 * Creates a bounded in-memory sliding-window rate limiter keyed by client IP.
 * @param {() => number} getNowMs
 * @returns {(ip: string) => boolean}
 */
function createRestoreRateLimiter(getNowMs) {
  /** @type {Map<string, number[]>} */
  const attemptsByIp = new Map();

  return (ip) => {
    const now = getNowMs();
    const cutoff = now - RESTORE_WINDOW_MS;

    for (const [key, timestamps] of attemptsByIp) {
      const recent = timestamps.filter((ts) => ts > cutoff);
      if (recent.length === 0) {
        attemptsByIp.delete(key);
      } else {
        attemptsByIp.set(key, recent);
      }
    }

    const existing = attemptsByIp.get(ip) || [];
    if (existing.length >= RESTORE_MAX_ATTEMPTS) {
      return false;
    }

    if (!attemptsByIp.has(ip) && attemptsByIp.size >= RESTORE_MAX_TRACKED_IPS) {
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

/**
 * Extracts a best-effort client IP from the request.
 * @param {import("express").Request} req
 * @returns {string}
 */
function getClientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "")
    .split(",")[0]
    .trim();
  return forwarded || req.ip || "unknown";
}

/**
 * Creates the API router for session recovery and sync.
 * @param {{ db: import("@neondatabase/serverless").NeonQueryFunction<false, false>, getNow?: () => Date }} deps
 * @returns {express.Router}
 */
function createSessionRouter({ db, getNow = () => new Date() }) {
  const router = express.Router();
  const allowRestoreAttempt = createRestoreRateLimiter(() => getNow().getTime());

  router.post("/recovery-code", async (req, res, next) => {
    try {
      const code = generateRecoveryCode();
      const hash = hashRecoveryCode(code);
      await setRecoveryHash(db, req.userId, hash);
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

    const hash = hashRecoveryCode(req.body?.recoveryCode);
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

module.exports = {
  MIN_GRID_SIDE,
  MAX_GRID_SIDE,
  ALLOWED_GRID_SIDES,
  validateStatePayload,
  createStatesRouter,
  createSessionRouter,
};

const express = require("express");
const { listStates, createState } = require("./db");

const ALLOWED_GRID_SIDES = new Set([4, 6, 8, 12, 16]);
const STATE_TOKEN_REGEX = /^[0-4]$/;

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
 * @returns {{ ok: true, value: { state: string, dateCreated: string } } | { ok: false, error: string }}
 */
function validateStatePayload(body, getNow) {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const rawState = typeof body.state === "string" ? body.state.trim() : "";
  const tokens = rawState ? rawState.split(/\s+/) : [];
  const side = Math.sqrt(tokens.length);
  const allDigitsValid = tokens.every((token) => STATE_TOKEN_REGEX.test(token));

  if (!Number.isInteger(side) || !ALLOWED_GRID_SIDES.has(side) || !allDigitsValid) {
    return {
      ok: false,
      error: "Invalid state: expected an N×N grid (N in 4, 6, 8, 12, 16) of digits between 0 and 4.",
    };
  }

  const normalizedState = tokens.join(" ");
  const dateCreated =
    typeof body.date_created === "string" && body.date_created.trim().length > 0
      ? body.date_created.trim()
      : formatTimestamp(getNow());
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

  return {
    ok: true,
    value: { state: normalizedState, dateCreated, achievement, durationMs, triggers },
  };
}

/**
 * Creates the API router for saved triangle grid patterns.
 * @param {{ db: import("@neondatabase/serverless").NeonQueryFunction<false, false>, getNow?: () => Date }} deps
 * @returns {express.Router}
 */
function createStatesRouter({ db, getNow = () => new Date() }) {
  const router = express.Router();

  router.get("/", async (_req, res, next) => {
    try {
      const rows = await listStates(db);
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
      const result = await createState(db, validation.value);
      res.status(201).json({ message: "Pattern saved", id: result.id });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  ALLOWED_GRID_SIDES,
  validateStatePayload,
  createStatesRouter,
};

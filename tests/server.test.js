const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { openDatabase } = require("../src/server/db");
const { createApp } = require("../src/server/app");
const { validateStatePayload } = require("../src/server/routes");

const FIXED_DATE = new Date(2026, 0, 2, 3, 4, 5);
const VALID_STATE = "0 1 2 3 4 0 1 2 3 4 0 1 2 3 4 0";
const PINWHEEL_STATE = "1 1 1 2 4 1 2 2 4 4 3 2 4 3 3 3";

/**
 * In-memory query stub matching Neon's `sql.query(text, params)` interface for tests.
 */
function createInMemoryNeonDb() {
  const rows = [];
  let nextId = 1;

  return {
    async query(sql, params = []) {
      if (sql.startsWith("SELECT")) {
        return [...rows].sort((a, b) => b.id - a.id);
      }
      if (sql.startsWith("INSERT")) {
        const [state, dateCreated, achievement, durationMs, triggers, points] = params;
        const row = {
          id: nextId++,
          state,
          date_created: dateCreated,
          achievement,
          duration_ms: durationMs,
          triggers,
          points,
        };
        rows.push(row);
        return [{ id: row.id }];
      }
      throw new Error(`Unsupported test SQL: ${sql}`);
    },
  };
}

describe("openDatabase", () => {
  it("throws when DATABASE_URL is missing", async () => {
    await assert.rejects(() => openDatabase(""), /DATABASE_URL is required/);
  });
});

describe("validateStatePayload", () => {
  it("accepts N×N space-separated digits between 0 and 4 and supplies default timestamp", () => {
    const result = validateStatePayload({ state: `  ${VALID_STATE}  ` }, () => FIXED_DATE);
    assert.equal(result.ok, true);
    assert.deepEqual(result.value, {
      state: VALID_STATE,
      side: 4,
      tokens: [0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 0],
      dateCreated: "2026-01-02 03:04:05",
      achievement: null,
      durationMs: null,
      triggers: null,
      points: null,
    });
  });

  it("rejects states with unsupported/odd grid sizes, malformed timestamps, or out-of-range digits", () => {
    assert.equal(validateStatePayload({ state: "0 1 2" }, () => FIXED_DATE).ok, false);
    assert.equal(
      validateStatePayload({ state: new Array(25).fill("1").join(" ") }, () => FIXED_DATE).ok,
      false
    );
    assert.equal(
      validateStatePayload({ state: "0 1 2 3 5 0 1 2 3 4 0 1 2 3 4 0" }, () => FIXED_DATE).ok,
      false
    );
    assert.equal(
      validateStatePayload({ state: VALID_STATE, date_created: "not-a-timestamp" }, () => FIXED_DATE)
        .ok,
      false
    );
    assert.equal(validateStatePayload(null, () => FIXED_DATE).ok, false);
  });
});

describe("API integration (/api/states)", () => {
  let db;
  let server;
  let baseUrl;

  beforeEach(async () => {
    db = createInMemoryNeonDb();
    const app = createApp({ db, getNow: () => FIXED_DATE });

    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("returns empty array initially, saves a valid pattern, and retrieves it", async () => {
    const initialRes = await fetch(`${baseUrl}/api/states`);
    assert.equal(initialRes.status, 200);
    assert.deepEqual(await initialRes.json(), { states: [] });

    const postRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        state: PINWHEEL_STATE,
        achievement: "4-Fold Pinwheel Symmetry",
        duration_ms: 14250,
        triggers: 28,
        points: 99999, // Server must ignore spoofed points and award authoritative 350.
      }),
    });
    assert.equal(postRes.status, 201);
    const created = await postRes.json();
    assert.equal(created.id, 1);

    const afterRes = await fetch(`${baseUrl}/api/states`);
    assert.equal(afterRes.status, 200);
    const afterBody = await afterRes.json();
    assert.equal(afterBody.states.length, 1);
    assert.equal(afterBody.states[0].state, PINWHEEL_STATE);
    assert.equal(afterBody.states[0].date_created, "2026-01-02 03:04:05");
    assert.equal(afterBody.states[0].achievement, "4-Fold Pinwheel Symmetry");
    assert.equal(afterBody.states[0].duration_ms, 14250);
    assert.equal(afterBody.states[0].triggers, 28);
    assert.equal(afterBody.states[0].points, 350);
  });

  it("rejects forged achievement or points on a non-winning grid", async () => {
    const res = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        state: VALID_STATE,
        achievement: "Quad-Axis Mandala",
        points: 1600,
      }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /does not satisfy/i);
  });

  it("returns 400 on invalid pattern payload", async () => {
    const res = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: "invalid" }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.ok(body.error);
  });

  it("serves index.html at /", async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /Pattern Grid World/);
  });
});

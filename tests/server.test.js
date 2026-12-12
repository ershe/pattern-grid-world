const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

process.env.SESSION_SECRET = "0".repeat(64);

const { openDatabase } = require("../src/server/db");
const { createApp } = require("../src/server/app");
const { validateStatePayload } = require("../src/server/routes");
const {
  getSecret,
  signUserId,
  verifySignedToken,
  parseCookies,
  hashRecoveryCode,
} = require("../src/server/session");

const FIXED_DATE = new Date(2026, 0, 2, 3, 4, 5);
const VALID_STATE = "0 1 2 3 4 0 1 2 3 4 0 1 2 3 4 0";
const PINWHEEL_STATE = "1 1 1 2 4 1 2 2 4 4 3 2 4 3 3 3";

/**
 * In-memory query stub matching Neon's `sql.query(text, params)` interface for tests.
 */
function createInMemoryNeonDb() {
  const rows = [];
  const users = new Map();
  let nextId = 1;

  return {
    async query(sql, params = []) {
      const trimmed = sql.trim();
      if (trimmed.startsWith("SELECT id, state")) {
        const [userId, limit] = params;
        return rows
          .filter((row) => row.user_id === userId)
          .sort((a, b) => b.id - a.id)
          .slice(0, limit);
      }
      if (trimmed.startsWith("INSERT INTO statetb")) {
        const [userId, state, dateCreated, achievement, durationMs, triggers, points] = params;
        const row = {
          id: nextId++,
          user_id: userId,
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
      if (trimmed.startsWith("INSERT INTO users")) {
        const [userId, recoveryHash] = params;
        users.set(userId, recoveryHash);
        return [];
      }
      if (trimmed.startsWith("SELECT user_id FROM users")) {
        const [recoveryHash] = params;
        for (const [userId, hash] of users.entries()) {
          if (hash === recoveryHash) {
            return [{ user_id: userId }];
          }
        }
        return [];
      }
      throw new Error(`Unsupported test SQL: ${sql}`);
    },
  };
}

describe("openDatabase", () => {
  it("throws when DATABASE_URL is missing", async () => {
    await assert.rejects(() => openDatabase(""), /DATABASE_URL is required/);
  });

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});
});

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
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

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});
  });

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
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

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});
});

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});

describe("API integration (/api/states)", () => {
  let db;
  let server;
  let baseUrl;

  beforeEach(async () => {
    db = createInMemoryNeonDb();
    const app = createApp({ db, getNow: () => FIXED_DATE });

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});

    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});
    });

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});
  });

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});

  it("returns empty array initially, saves a valid pattern, and retrieves it", async () => {
    const initialRes = await fetch(`${baseUrl}/api/states`);
    assert.equal(initialRes.status, 200);
    assert.deepEqual(await initialRes.json(), { states: [] });

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});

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

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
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

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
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

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /does not satisfy/i);
  });

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});

  it("returns 400 on invalid pattern payload", async () => {
    const res = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: "invalid" }),
    });

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.ok(body.error);
  });

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});

  it("serves index.html at /", async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /Pattern Grid World/);
  });

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});
});

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => getSecret(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      assert.throws(() => getSecret(), /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    assert.equal(verifySignedToken(token), userId);

    const tamperedUuid = `2${token.slice(1)}`;
    assert.equal(verifySignedToken(tamperedUuid), null);

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    assert.equal(verifySignedToken(tamperedSig), null);
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    assert.equal(parsed.sid, "abc%E0%A4%A");
    assert.equal(parsed.other, "ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    assert.equal(hashRecoveryCode(raw), hashRecoveryCode(formatted));
    assert.equal(hashRecoveryCode("too-short"), null);
    assert.equal(hashRecoveryCode(null), null);
  });
});

describe("API user isolation and recovery flow", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    assert.equal(resA1.status, 200);
    const setCookieA = resA1.headers.get("set-cookie");
    assert.match(setCookieA, /^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    assert.equal(saveRes.status, 201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = await resA2.json();
    assert.equal(bodyA.states.length, 1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = await resB.json();
    assert.equal(bodyB.states.length, 0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = await resTampered.json();
    assert.equal(bodyTampered.states.length, 0);
    assert.ok(resTampered.headers.get("set-cookie")?.startsWith("sid="));
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = initA.headers.get("set-cookie").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    assert.equal(codeRes.status, 201);
    const { recoveryCode } = await codeRes.json();
    assert.match(recoveryCode, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredCookie = restoreRes.headers.get("set-cookie").split(";")[0];
    assert.equal(restoredCookie, cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = await statesRes.json();
    assert.equal(states.length, 1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    assert.equal(badFormatRes.status, 400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(unknownRes.status, 404);

    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/session/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
        body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    assert.equal(rateLimitedRes.status, 429);
  });
});

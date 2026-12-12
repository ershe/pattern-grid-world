import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

process.env.SESSION_SECRET = "0".repeat(64);

import { createApp } from "../src/server/app.ts";
import { openDatabase, type DbClient } from "../src/server/db.ts";
import { validateStatePayload } from "../src/server/routes.ts";
import {
  getSecret,
  hashRecoveryCode,
  parseCookies,
  signUserId,
  verifySignedToken,
} from "../src/server/session.ts";

const FIXED_DATE = new Date(2026, 0, 2, 3, 4, 5);
const VALID_STATE = "0 1 2 3 4 0 1 2 3 4 0 1 2 3 4 0";
const PINWHEEL_STATE = "1 1 1 2 4 1 2 2 4 4 3 2 4 3 3 3";

interface InMemoryRow {
  id: number;
  user_id: string;
  state: string;
  date_created: string;
  achievement: string | null;
  duration_ms: number | null;
  triggers: number | null;
  points: number | null;
}

/**
 * In-memory query stub matching Neon's `sql.query(text, params)` interface for tests.
 */
function createInMemoryNeonDb(): DbClient {
  const rows: InMemoryRow[] = [];
  const users = new Map<string, string>();
  let nextId = 1;

  return {
    async query(sql: string, params: unknown[] = []) {
      const trimmed = sql.trim();
      if (trimmed.startsWith("SELECT id, state")) {
        const [userId, limit] = params as [string, number];
        return rows
          .filter((row) => row.user_id === userId)
          .sort((a, b) => b.id - a.id)
          .slice(0, limit);
      }
      if (trimmed.startsWith("SELECT 1 FROM statetb")) {
        const [userId, state] = params as [string, string];
        return rows.some(
          (row) => row.user_id === userId && row.state === state && row.achievement !== null,
        )
          ? [{ "?column?": 1 }]
          : [];
      }
      if (trimmed.startsWith("INSERT INTO statetb")) {
        const [userId, state, dateCreated, achievement, durationMs, triggers, points] = params as [
          string,
          string,
          string,
          string | null,
          number | null,
          number | null,
          number | null,
        ];
        const row: InMemoryRow = {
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
        const [userId, recoveryHash] = params as [string, string];
        users.set(userId, recoveryHash);
        return [];
      }
      if (trimmed.startsWith("SELECT user_id FROM users")) {
        const [recoveryHash] = params as [string];
        for (const [userId, hash] of users.entries()) {
          if (hash === recoveryHash) {
            return [{ user_id: userId }];
          }
        }
        return [];
      }
      throw new Error(`Unsupported test SQL: ${sql}`);
    },
  } as unknown as DbClient;
}

describe("openDatabase", () => {
  it("throws when DATABASE_URL is missing", async () => {
    await expect(openDatabase("")).rejects.toThrow(/DATABASE_URL is required/);
  });
});

describe("validateStatePayload", () => {
  it("accepts N×N space-separated digits between 0 and 4 and supplies default timestamp", () => {
    const result = validateStatePayload({ state: `  ${VALID_STATE}  ` }, () => FIXED_DATE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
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
    expect(validateStatePayload({ state: "0 1 2" }, () => FIXED_DATE).ok).toBe(false);
    expect(
      validateStatePayload({ state: new Array(25).fill("1").join(" ") }, () => FIXED_DATE).ok,
    ).toBe(false);
    expect(
      validateStatePayload({ state: "0 1 2 3 5 0 1 2 3 4 0 1 2 3 4 0" }, () => FIXED_DATE).ok,
    ).toBe(false);
    expect(
      validateStatePayload({ state: VALID_STATE, date_created: "not-a-timestamp" }, () => FIXED_DATE)
        .ok,
    ).toBe(false);
    expect(validateStatePayload(null, () => FIXED_DATE).ok).toBe(false);
  });
});

describe("API integration (/api/states)", () => {
  let db: DbClient;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    db = createInMemoryNeonDb();
    const app = createApp({ db, getNow: () => FIXED_DATE });

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const { port } = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("returns empty array initially, saves a valid pattern, and retrieves it", async () => {
    const initialRes = await fetch(`${baseUrl}/api/states`);
    expect(initialRes.status).toBe(200);
    expect(await initialRes.json()).toEqual({ states: [] });
    const cookie = (initialRes.headers.get("set-cookie") ?? "").split(";")[0];

    const postRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        state: PINWHEEL_STATE,
        achievement: "4-Fold Pinwheel Symmetry",
        duration_ms: 14250,
        triggers: 28,
        points: 99999, // Server must ignore spoofed points and award authoritative 350.
      }),
    });
    expect(postRes.status).toBe(201);
    const created = (await postRes.json()) as { id: number };
    expect(created.id).toBe(1);

    const afterRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: cookie },
    });
    expect(afterRes.status).toBe(200);
    const afterBody = (await afterRes.json()) as { states: Array<Record<string, unknown>> };
    expect(afterBody.states.length).toBe(1);
    expect(afterBody.states[0].state).toBe(PINWHEEL_STATE);
    expect(afterBody.states[0].date_created).toBe("2026-01-02 03:04:05");
    expect(afterBody.states[0].achievement).toBe("4-Fold Pinwheel Symmetry");
    expect(afterBody.states[0].duration_ms).toBe(14250);
    expect(afterBody.states[0].triggers).toBe(28);
    expect(afterBody.states[0].points).toBe(350);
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
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/does not satisfy/i);
  });

  it("returns 400 on invalid pattern payload", async () => {
    const res = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: "invalid" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBeTruthy();
  });

  it("persists duration_ms and triggers for ongoing non-achievement patterns", async () => {
    const initialRes = await fetch(`${baseUrl}/api/states`);
    const cookie = (initialRes.headers.get("set-cookie") ?? "").split(";")[0];

    const postRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        state: VALID_STATE,
        duration_ms: 12450,
        triggers: 19,
      }),
    });
    expect(postRes.status).toBe(201);

    const listRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: cookie },
    });
    expect(listRes.status).toBe(200);
    const body = (await listRes.json()) as { states: Array<Record<string, unknown>> };
    expect(body.states.length).toBe(1);
    expect(body.states[0].achievement).toBeNull();
    expect(body.states[0].duration_ms).toBe(12450);
    expect(body.states[0].triggers).toBe(19);
  });

  it("serves index.html at /", async () => {
    const res = await fetch(`${baseUrl}/`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toMatch(/Pattern Grid World/);
  });
});

describe("session crypto", () => {
  it("throws when SESSION_SECRET is missing or shorter than 32 chars", () => {
    const original = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      expect(() => getSecret()).toThrow(/SESSION_SECRET/);
      process.env.SESSION_SECRET = "short-secret";
      expect(() => getSecret()).toThrow(/SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = original;
    }
  });

  it("round-trips signUserId and verifySignedToken and rejects tampering", () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const token = signUserId(userId);
    expect(verifySignedToken(token)).toBe(userId);

    const tamperedUuid = `2${token.slice(1)}`;
    expect(verifySignedToken(tamperedUuid)).toBeNull();

    const lastChar = token[token.length - 1];
    const replacement = lastChar === "a" ? "b" : "a";
    const tamperedSig = `${token.slice(0, -1)}${replacement}`;
    expect(verifySignedToken(tamperedSig)).toBeNull();
  });

  it("parseCookies handles malformed percent-encoding without throwing", () => {
    const parsed = parseCookies("sid=abc%E0%A4%A; other=ok");
    expect(parsed.sid).toBe("abc%E0%A4%A");
    expect(parsed.other).toBe("ok");
  });

  it("hashRecoveryCode normalizes dashes/spaces/lowercase and rejects invalid lengths", () => {
    const raw = "0123456789abcdef0123456789abcdef";
    const formatted = "0123-4567-89ab-cdef 0123-4567-89AB-CDEF";
    expect(hashRecoveryCode(raw)).toBe(hashRecoveryCode(formatted));
    expect(hashRecoveryCode("too-short")).toBeNull();
    expect(hashRecoveryCode(null)).toBeNull();
  });
});

describe("API user isolation and recovery flow", () => {
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    const app = createApp({ db: createInMemoryNeonDb(), getNow: () => FIXED_DATE });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("issues HttpOnly SameSite=Lax sid cookie and isolates patterns per user", async () => {
    const resA1 = await fetch(`${baseUrl}/api/states`);
    expect(resA1.status).toBe(200);
    const setCookieA = resA1.headers.get("set-cookie") ?? "";
    expect(setCookieA).toMatch(/^sid=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000/);
    const cookieA = setCookieA.split(";")[0];

    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    expect(saveRes.status).toBe(201);

    const resA2 = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const bodyA = (await resA2.json()) as { states: unknown[] };
    expect(bodyA.states.length).toBe(1);

    const resB = await fetch(`${baseUrl}/api/states`);
    const bodyB = (await resB.json()) as { states: unknown[] };
    expect(bodyB.states.length).toBe(0);

    const tamperedCookie = `${cookieA.slice(0, -1)}${cookieA.endsWith("a") ? "b" : "a"}`;
    const resTampered = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: tamperedCookie },
    });
    const bodyTampered = (await resTampered.json()) as { states: unknown[] };
    expect(bodyTampered.states.length).toBe(0);
    expect(resTampered.headers.get("set-cookie")?.startsWith("sid=")).toBe(true);
  });

  it("recovers user patterns with a recovery code and enforces rate limits", async () => {
    const initA = await fetch(`${baseUrl}/api/states`);
    const cookieA = (initA.headers.get("set-cookie") ?? "").split(";")[0];

    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    expect(codeRes.status).toBe(201);
    const { recoveryCode } = (await codeRes.json()) as { recoveryCode: string };
    expect(recoveryCode).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
      body: JSON.stringify({ recoveryCode }),
    });
    expect(restoreRes.status).toBe(200);
    const restoredCookie = (restoreRes.headers.get("set-cookie") ?? "").split(";")[0];
    expect(restoredCookie).toBe(cookieA);

    const statesRes = await fetch(`${baseUrl}/api/states`, {
      headers: { Cookie: restoredCookie },
    });
    const { states } = (await statesRes.json()) as { states: unknown[] };
    expect(states.length).toBe(1);

    const badFormatRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "bad" }),
    });
    expect(badFormatRes.status).toBe(400);

    const unknownRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
      body: JSON.stringify({ recoveryCode: "F".repeat(32) }),
    });
    expect(unknownRes.status).toBe(404);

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
    expect(rateLimitedRes.status).toBe(429);
  });

  it("rejects duplicate win states with the exact same grid sequence", async () => {
    const firstRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        state: PINWHEEL_STATE,
        achievement: "4-Fold Pinwheel Symmetry",
        points: 350,
      }),
    });
    expect(firstRes.status).toBe(201);
    const cookie = (firstRes.headers.get("set-cookie") ?? "").split(";")[0];

    const duplicateRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        state: PINWHEEL_STATE,
        achievement: "4-Fold Pinwheel Symmetry",
        points: 350,
      }),
    });
    expect(duplicateRes.status).toBe(409);
    const body = (await duplicateRes.json()) as { error: string };
    expect(body.error).toMatch(/already been achieved/i);
  });
});

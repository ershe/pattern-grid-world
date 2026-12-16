import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

process.env.SESSION_SECRET = "0".repeat(64);

import { createApp } from "../src/server/app.ts";
import {
  backfillDiodeVectors,
  initSchema,
  openDatabase,
  recordMlFeedback,
  type DbClient,
} from "../src/server/db.ts";
import { normalizeNickname, validateNickname } from "../src/server/nickname.ts";
import { validateMlFeedbackPayload, validateStatePayload } from "../src/server/routes.ts";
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
  grid_size: number | null;
  diode_vectors: unknown;
}

interface InMemoryMlFeedbackRow {
  id: number;
  user_id: string;
  stage: number;
  grid_size: number;
  candidate_a: number[];
  candidate_b: number[];
  winner: string;
  created_at: string;
}

interface InMemoryUser {
  recoveryHash: string | null;
  nickname: string | null;
}

/**
 * In-memory query stub matching Neon's `sql.query(text, params)` interface for tests.
 */
function createInMemoryNeonDb(): DbClient & {
  users: Map<string, InMemoryUser>;
  rows: InMemoryRow[];
  mlFeedback: InMemoryMlFeedbackRow[];
} {
  const rows: InMemoryRow[] = [];
  const mlFeedback: InMemoryMlFeedbackRow[] = [];
  const users = new Map<string, InMemoryUser>();
  let nextId = 1;
  let nextFeedbackId = 1;

  return {
    users,
    rows,
    mlFeedback,
    async query(sql: string, params: unknown[] = []) {
      const trimmed = sql.trim();
      if (trimmed.startsWith("INSERT INTO ml_feedback")) {
        const [userId, stage, gridSize, candidateAJson, candidateBJson, winner] = params as [
          string,
          number,
          number,
          string,
          string,
          string,
        ];
        const feedbackRow: InMemoryMlFeedbackRow = {
          id: nextFeedbackId++,
          user_id: userId,
          stage,
          grid_size: gridSize,
          candidate_a: JSON.parse(candidateAJson) as number[],
          candidate_b: JSON.parse(candidateBJson) as number[],
          winner,
          created_at: FIXED_DATE.toISOString(),
        };
        mlFeedback.push(feedbackRow);
        return [{ id: feedbackRow.id, created_at: feedbackRow.created_at }];
      }
      if (trimmed.startsWith("SELECT id, state FROM statetb WHERE diode_vectors IS NULL")) {
        return rows
          .filter((row) => row.diode_vectors === null)
          .map((row) => ({ id: row.id, state: row.state }));
      }
      if (trimmed.startsWith("UPDATE statetb SET diode_vectors")) {
        const [id, vectorsJson] = params as [number, string];
        const target = rows.find((row) => row.id === id);
        if (target) {
          target.diode_vectors = JSON.parse(vectorsJson);
        }
        return [];
      }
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
        const [
          userId,
          state,
          dateCreated,
          achievement,
          durationMs,
          triggers,
          points,
          gridSize,
          diodeVectorsJson,
        ] = params as [
          string,
          string,
          string,
          string | null,
          number | null,
          number | null,
          number | null,
          number | null,
          string | null,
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
          grid_size: gridSize,
          diode_vectors: diodeVectorsJson ? JSON.parse(diodeVectorsJson) : null,
        };
        rows.push(row);
        return [{ id: row.id }];
      }
      if (trimmed.startsWith("INSERT INTO users (user_id, recovery_hash)")) {
        const [userId, recoveryHash] = params as [string, string];
        const existing = users.get(userId);
        users.set(userId, {
          recoveryHash,
          nickname: existing?.nickname ?? null,
        });
        return [];
      }
      if (trimmed.startsWith("INSERT INTO users (user_id, nickname)")) {
        const [userId, nickname] = params as [string, string];
        const lower = nickname.toLowerCase();
        for (const [otherId, otherUser] of users.entries()) {
          if (otherId !== userId && otherUser.nickname?.toLowerCase() === lower) {
            throw Object.assign(new Error("duplicate key value violates unique constraint"), {
              code: "23505",
            });
          }
        }
        const existing = users.get(userId);
        users.set(userId, {
          recoveryHash: existing?.recoveryHash ?? null,
          nickname,
        });
        return [{ nickname }];
      }
      if (trimmed.startsWith("UPDATE users SET nickname = NULL")) {
        const [userId] = params as [string];
        const existing = users.get(userId);
        if (existing) {
          existing.nickname = null;
        }
        return [];
      }
      if (trimmed.startsWith("SELECT nickname FROM users")) {
        const [userId] = params as [string];
        const existing = users.get(userId);
        return existing ? [{ nickname: existing.nickname }] : [];
      }
      if (trimmed.startsWith("SELECT user_id FROM users")) {
        const [recoveryHash] = params as [string];
        for (const [userId, user] of users.entries()) {
          if (user.recoveryHash === recoveryHash) {
            return [{ user_id: userId }];
          }
        }
        return [];
      }
      if (trimmed.includes("ORDER BY total_score DESC") || trimmed.includes("ORDER BY pattern_count DESC")) {
        const [limit] = params as [number];
        const byPoints = trimmed.includes("ORDER BY total_score DESC");
        const agg = new Map<
          string,
          {
            nickname: string;
            total_score: number;
            pattern_count: number;
            top_pattern_state: string | null;
            top_points: number;
            top_id: number;
          }
        >();
        for (const row of rows) {
          const user = users.get(row.user_id);
          if (!user?.nickname) continue;
          const rowPoints = row.points ?? -1;
          const current = agg.get(row.user_id) ?? {
            nickname: user.nickname,
            total_score: 0,
            pattern_count: 0,
            top_pattern_state: null,
            top_points: -2,
            top_id: -1,
          };
          current.total_score += row.points ?? 0;
          current.pattern_count += 1;
          if (
            rowPoints > current.top_points ||
            (rowPoints === current.top_points && row.id > current.top_id)
          ) {
            current.top_pattern_state = row.state;
            current.top_points = rowPoints;
            current.top_id = row.id;
          }
          agg.set(row.user_id, current);
        }
        return Array.from(agg.values())
          .sort((a, b) => {
            if (byPoints) {
              if (b.total_score !== a.total_score) return b.total_score - a.total_score;
              if (b.pattern_count !== a.pattern_count) return b.pattern_count - a.pattern_count;
            } else {
              if (b.pattern_count !== a.pattern_count) return b.pattern_count - a.pattern_count;
              if (b.total_score !== a.total_score) return b.total_score - a.total_score;
            }
            return a.nickname.localeCompare(b.nickname);
          })
          .slice(0, limit)
          .map(({ nickname, total_score, pattern_count, top_pattern_state }) => ({
            nickname,
            total_score,
            pattern_count,
            top_pattern_state,
          }));
      }
      if (trimmed.startsWith("WITH ranked AS")) {
        const [pattern, gridSize, limit] = params as [string, number, number];
        const minTriggers = gridSize * gridSize;
        const bestByUser = new Map<
          string,
          { nickname: string; duration_ms: number; triggers: number; points: number | null; id: number }
        >();
        for (const row of rows) {
          const user = users.get(row.user_id);
          if (!user?.nickname) continue;
          if (
            row.achievement !== pattern ||
            row.grid_size !== gridSize ||
            row.duration_ms === null ||
            row.duration_ms <= 0 ||
            row.triggers === null ||
            row.triggers < minTriggers
          ) {
            continue;
          }
          const existing = bestByUser.get(row.user_id);
          if (
            !existing ||
            row.duration_ms < existing.duration_ms ||
            (row.duration_ms === existing.duration_ms && row.triggers < existing.triggers) ||
            (row.duration_ms === existing.duration_ms &&
              row.triggers === existing.triggers &&
              row.id < existing.id)
          ) {
            bestByUser.set(row.user_id, {
              nickname: user.nickname,
              duration_ms: row.duration_ms,
              triggers: row.triggers,
              points: row.points,
              id: row.id,
            });
          }
        }
        return Array.from(bestByUser.values())
          .sort((a, b) => {
            if (a.duration_ms !== b.duration_ms) return a.duration_ms - b.duration_ms;
            if (a.triggers !== b.triggers) return a.triggers - b.triggers;
            return a.nickname.localeCompare(b.nickname);
          })
          .slice(0, limit)
          .map(({ nickname, duration_ms, triggers, points }) => ({
            nickname,
            duration_ms,
            triggers,
            points,
          }));
      }
      throw new Error(`Unsupported test SQL: ${sql}`);
    },
  } as unknown as DbClient & {
    users: Map<string, InMemoryUser>;
    rows: InMemoryRow[];
    mlFeedback: InMemoryMlFeedbackRow[];
  };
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
        duration_ms: 15000,
        triggers: 20,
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
        duration_ms: 14000,
        triggers: 18,
        points: 350,
      }),
    });
    expect(duplicateRes.status).toBe(409);
    const body = (await duplicateRes.json()) as { error: string };
    expect(body.error).toMatch(/already been achieved/i);
  });
});

describe("validateNickname", () => {
  it("accepts valid names and normalizes repeated internal spaces", () => {
    expect(normalizeNickname("  Raven   One  ")).toBe("Raven One");
    expect(validateNickname("  Raven   One  ")).toEqual({ valid: true, nickname: "Raven One" });
    expect(validateNickname("Grid_Master-99")).toEqual({ valid: true, nickname: "Grid_Master-99" });
  });

  it("treats empty string, whitespace-only, null, and undefined as valid opt-out", () => {
    expect(validateNickname("")).toEqual({ valid: true, nickname: null });
    expect(validateNickname("   \t\n  ")).toEqual({ valid: true, nickname: null });
    expect(validateNickname(null)).toEqual({ valid: true, nickname: null });
    expect(validateNickname(undefined)).toEqual({ valid: true, nickname: null });
  });

  it("rejects non-string inputs", () => {
    expect(validateNickname(1234).valid).toBe(false);
    expect(validateNickname({ name: "Raven" }).valid).toBe(false);
    expect(validateNickname(["Raven"]).valid).toBe(false);
    expect(validateNickname(true).valid).toBe(false);
  });

  it("rejects invalid lengths, non-ASCII/homoglyphs/RTL, HTML tags, and symbol-only strings", () => {
    expect(validateNickname("ab").valid).toBe(false);
    expect(validateNickname("a".repeat(21)).valid).toBe(false);
    expect(validateNickname("R\u0430ven").valid).toBe(false); // Cyrillic 'а' homoglyph
    expect(validateNickname("Raven\u202E1").valid).toBe(false); // RTL override
    expect(validateNickname("<script>alert(1)</script>").valid).toBe(false);
    expect(validateNickname("---").valid).toBe(false);
    expect(validateNickname("___").valid).toBe(false);
    expect(validateNickname("_ - _").valid).toBe(false);
  });

  it("rejects reserved and impersonation names", () => {
    expect(validateNickname("admin").valid).toBe(false);
    expect(validateNickname("AdMiNiStRaToR").valid).toBe(false);
    expect(validateNickname("ad_min").valid).toBe(false);
    expect(validateNickname("moderator").valid).toBe(false);
    expect(validateNickname("cool mod").valid).toBe(false);
    expect(validateNickname("system").valid).toBe(false);
    expect(validateNickname("official-support").valid).toBe(false);
    expect(validateNickname("modern_raven")).toEqual({ valid: true, nickname: "modern_raven" });
  });

  it("rejects profanity including leetspeak and spaced/hyphenated bypasses", () => {
    expect(validateNickname("fuck").valid).toBe(false);
    expect(validateNickname("f u c k").valid).toBe(false);
    expect(validateNickname("f-u-c-k").valid).toBe(false);
    expect(validateNickname("sh1t").valid).toBe(false);
    expect(validateNickname("b1tch").valid).toBe(false);
  });
});

describe("API nickname endpoints (/api/session/nickname)", () => {
  let db: DbClient & { users: Map<string, InMemoryUser> };
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    db = createInMemoryNeonDb();
    const app = createApp({ db, getNow: () => FIXED_DATE });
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

  it("returns null for a new user, saves valid nicknames, and enforces case-insensitive uniqueness", async () => {
    const getInit = await fetch(`${baseUrl}/api/session/nickname`);
    expect(getInit.status).toBe(200);
    expect(await getInit.json()).toEqual({ nickname: null });
    const cookieA = (getInit.headers.get("set-cookie") ?? "").split(";")[0];

    const putA = await fetch(`${baseUrl}/api/session/nickname`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ nickname: "raven" }),
    });
    expect(putA.status).toBe(200);
    expect(await putA.json()).toEqual({ nickname: "raven" });

    const getA = await fetch(`${baseUrl}/api/session/nickname`, {
      headers: { Cookie: cookieA },
    });
    expect(getA.status).toBe(200);
    expect(await getA.json()).toEqual({ nickname: "raven" });

    // User B trying to claim "Raven" gets 409
    const putB = await fetch(`${baseUrl}/api/session/nickname`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nickname: "Raven" }),
    });
    expect(putB.status).toBe(409);

    // User A changing their own casing to "Raven" succeeds with 200
    const recaseA = await fetch(`${baseUrl}/api/session/nickname`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ nickname: "Raven" }),
    });
    expect(recaseA.status).toBe(200);
    expect(await recaseA.json()).toEqual({ nickname: "Raven" });
  });

  it("clears nickname without deleting recovery_hash or patterns and without creating blank user rows", async () => {
    // Brand-new user clearing nickname does not create a users row
    const clearNewRes = await fetch(`${baseUrl}/api/session/nickname`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nickname: "" }),
    });
    expect(clearNewRes.status).toBe(200);
    expect(await clearNewRes.json()).toEqual({ nickname: null });
    expect(db.users.size).toBe(0);

    // Existing user with saved pattern + recovery code + nickname
    const saveRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    const cookieA = (saveRes.headers.get("set-cookie") ?? "").split(";")[0];

    const codeRes = await fetch(`${baseUrl}/api/session/recovery-code`, {
      method: "POST",
      headers: { Cookie: cookieA },
    });
    const { recoveryCode } = (await codeRes.json()) as { recoveryCode: string };

    await fetch(`${baseUrl}/api/session/nickname`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ nickname: "Valkyrie" }),
    });

    const clearRes = await fetch(`${baseUrl}/api/session/nickname`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookieA },
      body: JSON.stringify({ nickname: "   " }),
    });
    expect(clearRes.status).toBe(200);
    expect(await clearRes.json()).toEqual({ nickname: null });

    // Recovery code and saved patterns are still intact
    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.50" },
      body: JSON.stringify({ recoveryCode }),
    });
    expect(restoreRes.status).toBe(200);

    const statesRes = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookieA } });
    const { states } = (await statesRes.json()) as { states: unknown[] };
    expect(states.length).toBe(1);
  });

  it("returns 400 for invalid, non-string, or profane nicknames and 429 when rate limited", async () => {
    const invalidInputs: unknown[] = [123, { a: 1 }, ["foo"], "ab", "admin", "f-u-c-k"];
    for (const nickname of invalidInputs) {
      const res = await fetch(`${baseUrl}/api/session/nickname`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.99" },
        body: JSON.stringify({ nickname }),
      });
      expect(res.status).toBe(400);
    }

    // 4 more requests from 10.0.0.99 reach 10 total; the 11th returns 429
    for (let i = 0; i < 4; i++) {
      const okRes = await fetch(`${baseUrl}/api/session/nickname`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.99" },
        body: JSON.stringify({ nickname: `Player${i}` }),
      });
      expect(okRes.status).toBe(200);
    }

    const limitedRes = await fetch(`${baseUrl}/api/session/nickname`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.99" },
      body: JSON.stringify({ nickname: "Player11" }),
    });
    expect(limitedRes.status).toBe(429);
  });
});

describe("API integration (/api/leaderboard)", () => {
  let db: DbClient;
  let server: Server;
  let baseUrl: string;

  // Alternate 4×4 winning states for 4-Fold Pinwheel Symmetry and Quad-Axis Mandala.
  const PINWHEEL_STATE_ALT = "2 2 2 3 1 2 3 3 1 1 4 3 1 4 4 4";
  const MANDALA_STATE = "1 2 1 2 4 1 2 3 1 4 3 2 4 3 4 3";
  const VERTICAL_STATE = "1 0 0 2 3 1 2 4 0 3 4 0 2 4 3 1";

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

  async function registerPlayer(nickname: string | null): Promise<string> {
    const res = await fetch(`${baseUrl}/api/states`);
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
    if (nickname !== null) {
      const nickRes = await fetch(`${baseUrl}/api/session/nickname`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ nickname }),
      });
      expect(nickRes.status).toBe(200);
    }
    return cookie;
  }

  it("serves public leaderboard without Set-Cookie and includes public Cache-Control", async () => {
    const res = await fetch(`${baseUrl}/api/leaderboard`);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=30, s-maxage=30, stale-while-revalidate=60",
    );
    expect(await res.json()).toEqual({ board: "points", leaderboard: [] });
  });

  it("ranks opted-in players on points and total boards and excludes anonymous players", async () => {
    const aliceCookie = await registerPlayer("Alice");
    const bobCookie = await registerPlayer("Bob");
    const anonCookie = await registerPlayer(null);

    // Alice: 1 Mandala win (400 pts, 1 pattern)
    const aliceRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: aliceCookie },
      body: JSON.stringify({
        state: MANDALA_STATE,
        achievement: "Quad-Axis Mandala",
        duration_ms: 9000,
        triggers: 20,
      }),
    });
    expect(aliceRes.status).toBe(201);

    // Bob: 1 Pinwheel win (350 pts) + 1 non-achievement save (0 pts) = 350 pts, 2 patterns
    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: bobCookie },
      body: JSON.stringify({
        state: PINWHEEL_STATE,
        achievement: "4-Fold Pinwheel Symmetry",
        duration_ms: 8000,
        triggers: 18,
      }),
    });
    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: bobCookie },
      body: JSON.stringify({ state: VALID_STATE }),
    });

    // Anonymous player: 1 Mandala win (must be excluded)
    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: anonCookie },
      body: JSON.stringify({
        state: MANDALA_STATE,
        achievement: "Quad-Axis Mandala",
        duration_ms: 5000,
        triggers: 16,
      }),
    });

    const pointsRes = await fetch(`${baseUrl}/api/leaderboard?board=points`);
    expect(pointsRes.status).toBe(200);
    const pointsText = await pointsRes.text();
    expect(pointsText).not.toContain("user_id");
    expect(pointsText).not.toContain("recovery_hash");
    expect(JSON.parse(pointsText)).toEqual({
      board: "points",
      leaderboard: [
        {
          nickname: "Alice",
          total_score: 400,
          pattern_count: 1,
          top_pattern_state: MANDALA_STATE,
        },
        {
          nickname: "Bob",
          total_score: 350,
          pattern_count: 2,
          top_pattern_state: PINWHEEL_STATE,
        },
      ],
    });

    const totalRes = await fetch(`${baseUrl}/api/leaderboard?board=total`);
    expect(totalRes.status).toBe(200);
    expect(await totalRes.json()).toEqual({
      board: "total",
      leaderboard: [
        {
          nickname: "Bob",
          total_score: 350,
          pattern_count: 2,
          top_pattern_state: PINWHEEL_STATE,
        },
        {
          nickname: "Alice",
          total_score: 400,
          pattern_count: 1,
          top_pattern_state: MANDALA_STATE,
        },
      ],
    });
  });

  it("deduplicates speed runs per player, orders speed-first, and validates parameters", async () => {
    const aliceCookie = await registerPlayer("Alice");
    const bobCookie = await registerPlayer("Bob");

    // Alice has two Pinwheel runs on 4×4; faster run (7500ms) must win over slower run (12000ms)
    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: aliceCookie },
      body: JSON.stringify({
        state: PINWHEEL_STATE,
        achievement: "4-Fold Pinwheel Symmetry",
        duration_ms: 12000,
        triggers: 16,
      }),
    });
    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: aliceCookie },
      body: JSON.stringify({
        state: PINWHEEL_STATE_ALT,
        achievement: "4-Fold Pinwheel Symmetry",
        duration_ms: 7500,
        triggers: 24,
      }),
    });

    // Bob has same duration (7500ms) but fewer triggers (18 < 24) -> Bob ranks #1
    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: bobCookie },
      body: JSON.stringify({
        state: PINWHEEL_STATE,
        achievement: "4-Fold Pinwheel Symmetry",
        duration_ms: 7500,
        triggers: 18,
      }),
    });

    // Alice also has a Vertical Symmetry run that must not appear on the Pinwheel speed board
    await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: aliceCookie },
      body: JSON.stringify({
        state: VERTICAL_STATE,
        achievement: "Vertical Symmetry",
        duration_ms: 4000,
        triggers: 16,
      }),
    });

    const speedRes = await fetch(
      `${baseUrl}/api/leaderboard?board=speed&pattern=${encodeURIComponent("4-Fold Pinwheel Symmetry")}&gridSize=4`,
    );
    expect(speedRes.status).toBe(200);
    expect(await speedRes.json()).toEqual({
      board: "speed",
      pattern: "4-Fold Pinwheel Symmetry",
      gridSize: 4,
      leaderboard: [
        { nickname: "Bob", duration_ms: 7500, triggers: 18, points: 350 },
        { nickname: "Alice", duration_ms: 7500, triggers: 24, points: 350 },
      ],
    });

    // Odd gridSize allowed for Diagonal Symmetry, rejected for even-only symmetries
    const diagOddRes = await fetch(
      `${baseUrl}/api/leaderboard?board=speed&pattern=${encodeURIComponent("Diagonal Symmetry")}&gridSize=5`,
    );
    expect(diagOddRes.status).toBe(200);

    const evenOnlyOddRes = await fetch(
      `${baseUrl}/api/leaderboard?board=speed&pattern=${encodeURIComponent("4-Fold Pinwheel Symmetry")}&gridSize=5`,
    );
    expect(evenOnlyOddRes.status).toBe(400);

    // Invalid board, unknown pattern, out-of-range gridSize
    expect((await fetch(`${baseUrl}/api/leaderboard?board=invalid`)).status).toBe(400);
    expect(
      (await fetch(`${baseUrl}/api/leaderboard?board=speed&pattern=Unknown&gridSize=4`)).status,
    ).toBe(400);
    expect(
      (
        await fetch(
          `${baseUrl}/api/leaderboard?board=speed&pattern=${encodeURIComponent("4-Fold Pinwheel Symmetry")}&gridSize=2`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(
          `${baseUrl}/api/leaderboard?board=speed&pattern=${encodeURIComponent("4-Fold Pinwheel Symmetry")}&gridSize=130`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(
          `${baseUrl}/api/leaderboard?board=speed&pattern=${encodeURIComponent("4-Fold Pinwheel Symmetry")}&gridSize=24`,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(
          `${baseUrl}/api/leaderboard?board=speed&pattern=${encodeURIComponent("4-Fold Pinwheel Symmetry")}&gridSize=128`,
        )
      ).status,
    ).toBe(200);
  });

  it("removes player from all leaderboards on nickname clear while preserving states, and enforces speed sanity floor", async () => {
    const cookie = await registerPlayer("Valkyrie");

    // Reject impossible speed metrics on achieved patterns
    const badTriggersRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        state: PINWHEEL_STATE,
        achievement: "4-Fold Pinwheel Symmetry",
        duration_ms: 5000,
        triggers: 1,
      }),
    });
    expect(badTriggersRes.status).toBe(400);

    const badDurationRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        state: PINWHEEL_STATE,
        achievement: "4-Fold Pinwheel Symmetry",
        duration_ms: 0,
        triggers: 16,
      }),
    });
    expect(badDurationRes.status).toBe(400);

    // Save valid win
    const okRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        state: PINWHEEL_STATE,
        achievement: "4-Fold Pinwheel Symmetry",
        duration_ms: 8200,
        triggers: 20,
      }),
    });
    expect(okRes.status).toBe(201);

    // Clear nickname -> removed from all three boards, patterns preserved
    const clearRes = await fetch(`${baseUrl}/api/session/nickname`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ nickname: "" }),
    });
    expect(clearRes.status).toBe(200);

    expect(((await (await fetch(`${baseUrl}/api/leaderboard?board=points`)).json()) as { leaderboard: unknown[] }).leaderboard).toEqual([]);
    expect(((await (await fetch(`${baseUrl}/api/leaderboard?board=total`)).json()) as { leaderboard: unknown[] }).leaderboard).toEqual([]);
    expect(
      ((
        await (
          await fetch(
            `${baseUrl}/api/leaderboard?board=speed&pattern=${encodeURIComponent("4-Fold Pinwheel Symmetry")}&gridSize=4`,
          )
        ).json()
      ) as { leaderboard: unknown[] }).leaderboard,
    ).toEqual([]);

    const statesRes = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookie } });
    expect(((await statesRes.json()) as { states: unknown[] }).states.length).toBe(1);
  });

  it("calculates and saves diode_vectors for new patterns and backfills existing rows", async () => {
    const postRes = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: VALID_STATE }),
    });
    expect(postRes.status).toBe(201);
    const cookie = postRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    const listRes = await fetch(`${baseUrl}/api/states`, { headers: { Cookie: cookie } });
    const listBody = (await listRes.json()) as {
      states: Array<{ diode_vectors: Array<{ dx: number; dy: number } | null> }>;
    };
    expect(listBody.states[0].diode_vectors).toHaveLength(16);
    expect(listBody.states[0].diode_vectors[0]).toBeNull();
    expect(listBody.states[0].diode_vectors[1]).toEqual({ dx: -1, dy: -1 });
    expect(listBody.states[0].diode_vectors[2]).toEqual({ dx: 1, dy: -1 });
    expect(listBody.states[0].diode_vectors[3]).toEqual({ dx: 1, dy: 1 });
    expect(listBody.states[0].diode_vectors[4]).toEqual({ dx: -1, dy: 1 });

    // Simulate a legacy row saved without diode_vectors and verify backfillDiodeVectors populates it.
    (db as DbClient & { rows: InMemoryRow[] }).rows.push({
      id: 999,
      user_id: "legacy",
      state: "3 1 0 2 1 3 4 0 0 0 0 0 0 0 0 0",
      date_created: "2026-01-01 00:00:00",
      achievement: null,
      duration_ms: null,
      triggers: null,
      points: null,
      grid_size: 4,
      diode_vectors: null,
    });

    const updatedCount = await backfillDiodeVectors(db);
    expect(updatedCount).toBe(1);
    const legacyRow = (db as DbClient & { rows: InMemoryRow[] }).rows.find((r) => r.id === 999);
    expect(legacyRow?.diode_vectors).toEqual([
      { dx: 1, dy: 1 },
      { dx: -1, dy: -1 },
      null,
      { dx: 1, dy: -1 },
      { dx: -1, dy: -1 },
      { dx: 1, dy: 1 },
      { dx: -1, dy: 1 },
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("initSchema creates the ml_feedback table and stage_created index", async () => {
    const executedSql: string[] = [];
    const spyDb = {
      async query(sql: string) {
        executedSql.push(sql);
        return [];
      },
    } as unknown as DbClient;

    await initSchema(spyDb);

    const createMlFeedbackSql = executedSql.find((sql) =>
      sql.includes("CREATE TABLE IF NOT EXISTS ml_feedback"),
    );
    expect(createMlFeedbackSql).toBeDefined();
    expect(createMlFeedbackSql).toContain("CHECK (stage IN (1, 2, 3))");
    expect(createMlFeedbackSql).toContain("CHECK (grid_size IN (4, 6, 8, 12, 16, 24, 64, 128))");
    expect(createMlFeedbackSql).toContain("CHECK (winner IN ('A', 'B'))");
    expect(executedSql.some((sql) => sql.includes("CREATE INDEX IF NOT EXISTS idx_ml_feedback_stage_created"))).toBe(true);
  });

  it("recordMlFeedback inserts parameterized feedback and returns id and created_at", async () => {
    let capturedSql = "";
    let capturedParams: unknown[] = [];
    const spyDb = {
      async query(sql: string, params: unknown[] = []) {
        capturedSql = sql;
        capturedParams = params;
        return [{ id: 42, created_at: "2026-12-14T02:15:00.000Z" }];
      },
    } as unknown as DbClient;

    const candidateA = new Array<number>(16).fill(0);
    const candidateB = new Array<number>(16).fill(1);
    const result = await recordMlFeedback(spyDb, "user-123", {
      stage: 1,
      gridSize: 4,
      candidateA,
      candidateB,
      winner: "A",
    });

    expect(capturedSql).toContain("INSERT INTO ml_feedback");
    expect(capturedSql).toContain("created_at::text AS created_at");
    expect(capturedParams).toEqual([
      "user-123",
      1,
      4,
      JSON.stringify(candidateA),
      JSON.stringify(candidateB),
      "A",
    ]);
    expect(result).toEqual({ id: 42, created_at: "2026-12-14T02:15:00.000Z" });

    await expect(
      recordMlFeedback(spyDb, "user-123", {
        stage: 1,
        gridSize: 4,
        candidateA: [0, 1],
        candidateB,
        winner: "A",
      }),
    ).rejects.toThrow(/length 16/);

    await expect(
      recordMlFeedback(spyDb, "user-123", {
        stage: 1,
        gridSize: 3,
        candidateA: new Array<number>(9).fill(0),
        candidateB: new Array<number>(9).fill(1),
        winner: "A",
      }),
    ).rejects.toThrow(/gridSize/i);

    await expect(
      recordMlFeedback(spyDb, "user-123", {
        stage: 1,
        gridSize: 17,
        candidateA: new Array<number>(289).fill(0),
        candidateB: new Array<number>(289).fill(1),
        winner: "A",
      }),
    ).rejects.toThrow(/gridSize/i);
  });
});

describe("API integration (/api/ml/feedback)", () => {
  let db: DbClient & { mlFeedback: InMemoryMlFeedbackRow[] };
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
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("persists valid Stage 1 ML feedback with HttpOnly session userId and ignores req.body.userId", async () => {
    const candidateA = new Array<number>(16).fill(0);
    const candidateB = [1, ...new Array<number>(15).fill(0)];

    const res = await fetch(`${baseUrl}/api/ml/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: "spoofed-body-user",
        stage: 1,
        gridSize: 4,
        candidateA,
        candidateB,
        winner: "B",
      }),
    });

    expect(res.status).toBe(201);
    const body = (await res.json()) as { ok: boolean; id: number };
    expect(body).toEqual({ ok: true, id: 1 });
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/^sid=[^;]+; HttpOnly;/);
    const sidToken = parseCookies(setCookie.split(";")[0]).sid;
    const verifiedUserId = verifySignedToken(sidToken);
    expect(verifiedUserId).toBeTruthy();

    expect(db.mlFeedback).toHaveLength(1);
    expect(db.mlFeedback[0].user_id).toBe(verifiedUserId);
    expect(db.mlFeedback[0].user_id).not.toBe("spoofed-body-user");
    expect(db.mlFeedback[0].winner).toBe("B");
    expect(db.mlFeedback[0].stage).toBe(1);
    expect(db.mlFeedback[0].grid_size).toBe(4);
  });

  it("rejects invalid stage, gridSize, winner, candidate values, and identical candidates", async () => {
    const validA = new Array<number>(16).fill(0);
    const validB = new Array<number>(16).fill(1);

    const invalidPayloads = [
      { stage: 4, gridSize: 4, candidateA: validA, candidateB: validB, winner: "A" },
      { stage: 1, gridSize: 3, candidateA: new Array(9).fill(0), candidateB: new Array(9).fill(1), winner: "A" },
      { stage: 1, gridSize: 17, candidateA: new Array(289).fill(0), candidateB: new Array(289).fill(1), winner: "A" },
      { stage: 1, gridSize: 4, candidateA: validA, candidateB: validB, winner: "C" },
      { stage: 1, gridSize: 4, candidateA: [0, 1], candidateB: validB, winner: "A" },
      { stage: 1, gridSize: 4, candidateA: [4, ...validA.slice(1)], candidateB: validB, winner: "A" },
      { stage: 1, gridSize: 4, candidateA: validA, candidateB: [...validA], winner: "A" },
    ];

    for (const payload of invalidPayloads) {
      const res = await fetch(`${baseUrl}/api/ml/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(400);
    }

    // Reject array JSON bodies and sparse arrays.
    const arrayBodyRes = await fetch(`${baseUrl}/api/ml/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([]),
    });
    expect(arrayBodyRes.status).toBe(400);
    expect(
      validateMlFeedbackPayload({
        stage: 1,
        gridSize: 4,
        candidateA: new Array<number>(16),
        candidateB: validB,
        winner: "A",
      }).ok,
    ).toBe(false);

    // Reject D4-equivalent Stage 1 pairs (90° CW rotation and horizontal flip).
    const baseGrid = [0, 1, 2, 3, 0, 0, 1, 2, 3, 2, 1, 0, 1, 3, 2, 1];
    const rotatedCw90 = [2, 0, 1, 1, 0, 3, 1, 2, 3, 2, 2, 3, 2, 1, 3, 0];
    const flippedVerticalAxis = [2, 3, 0, 1, 3, 0, 1, 1, 1, 0, 3, 2, 0, 3, 2, 0];
    for (const equivalent of [rotatedCw90, flippedVerticalAxis]) {
      const d4Res = await fetch(`${baseUrl}/api/ml/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: 1,
          gridSize: 4,
          candidateA: baseGrid,
          candidateB: equivalent,
          winner: "A",
        }),
      });
      expect(d4Res.status).toBe(400);
    }

    // Reject Stage 2 and Stage 3 until dedicated validators are implemented (no loose passthrough).
    for (const unsupportedStage of [2, 3]) {
      const stageRes = await fetch(`${baseUrl}/api/ml/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: unsupportedStage,
          gridSize: 4,
          candidateA: [0.5, ...new Array<number>(15).fill(0.25)],
          candidateB: new Array<number>(16).fill(0.75),
          winner: "B",
        }),
      });
      expect(stageRes.status).toBe(400);
    }

    const malformedJsonRes = await fetch(`${baseUrl}/api/ml/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{malformed",
    });
    expect(malformedJsonRes.status).toBe(400);

    // Reject oversized JSON payloads (> 256kb) with 413.
    const oversizedRes = await fetch(`${baseUrl}/api/ml/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        stage: 1,
        gridSize: 4,
        candidateA: validA,
        candidateB: [1, ...validA.slice(1)],
        winner: "A",
        padding: "x".repeat(257 * 1024),
      }),
    });
    expect(oversizedRes.status).toBe(413);

    expect(db.mlFeedback).toHaveLength(0);
  });

  it("accepts 24x24, 64x64, and 128x128 grids on ML feedback and /api/states while rejecting > 128", async () => {
    for (const gridSize of [24, 64, 128]) {
      const candidateA = new Array<number>(gridSize * gridSize).fill(0);
      const candidateB = [1, ...new Array<number>(gridSize * gridSize - 1).fill(0)];
      const res = await fetch(`${baseUrl}/api/ml/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: 1,
          gridSize,
          candidateA,
          candidateB,
          winner: "A",
        }),
      });
      expect(res.status).toBe(201);
    }

    const state128 = new Array<number>(128 * 128).fill(1).join(" ");
    const state128Res = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: state128 }),
    });
    expect(state128Res.status).toBe(201);

    const state130 = new Array<number>(130 * 130).fill(1).join(" ");
    const state130Res = await fetch(`${baseUrl}/api/states`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: state130 }),
    });
    expect(state130Res.status).toBe(400);
  });

  it("rate limits ML feedback votes after 60 requests per 60 seconds per IP", async () => {
    const candidateA = new Array<number>(16).fill(0);
    const candidateB = [2, ...new Array<number>(15).fill(0)];

    for (let i = 0; i < 60; i++) {
      // Spoofing differing leftmost X-Forwarded-For values must still map to the proxy-appended IP (10.0.0.77).
      const res = await fetch(`${baseUrl}/api/ml/feedback`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": `198.51.100.${i}, 10.0.0.77`,
        },
        body: JSON.stringify({
          stage: 1,
          gridSize: 4,
          candidateA,
          candidateB,
          winner: "A",
        }),
      });
      expect(res.status).toBe(201);
    }

    const throttled = await fetch(`${baseUrl}/api/ml/feedback`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "203.0.113.99, 10.0.0.77",
      },
      body: JSON.stringify({
        stage: 1,
        gridSize: 4,
        candidateA,
        candidateB,
        winner: "A",
      }),
    });
    expect(throttled.status).toBe(429);
  });
});

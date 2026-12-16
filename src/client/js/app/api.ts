import { API_ENDPOINT } from "./constants.ts";

export interface PatternEntry {
  id: number;
  state: string;
  achievement?: string | null;
  duration_ms?: number | null;
  triggers?: number | null;
  points?: number | null;
  date_created?: string | null;
}

export interface SavePatternPayload {
  state: string;
  achievement?: string;
  duration_ms?: number;
  triggers?: number;
  points?: number;
}

export type LeaderboardBoard = "points" | "total" | "speed";

export interface PointsLeaderboardEntry {
  nickname: string;
  total_score: number;
  pattern_count: number;
  top_pattern_state: string | null;
}

export interface SpeedLeaderboardEntry {
  nickname: string;
  duration_ms: number;
  triggers: number;
  points: number | null;
}

export interface FetchLeaderboardParams {
  board?: LeaderboardBoard;
  pattern?: string;
  gridSize?: number;
  limit?: number;
}

export interface LeaderboardResponse {
  board: LeaderboardBoard;
  pattern?: string;
  gridSize?: number;
  leaderboard: Array<PointsLeaderboardEntry | SpeedLeaderboardEntry>;
}

export interface MlFeedbackPayload {
  stage: 1 | 2 | 3;
  gridSize: number;
  candidateA: number[];
  candidateB: number[];
  winner: "A" | "B";
}

interface ErrorResponse {
  error?: string;
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  const errBody = (await response.json().catch(() => ({}))) as ErrorResponse;
  return errBody.error || fallback;
}

export async function savePatternRequest(payload: SavePatternPayload): Promise<unknown> {
  const response = await fetch(API_ENDPOINT, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to save pattern."));
  }

  return response.json();
}

export async function fetchSavedPatterns(): Promise<PatternEntry[]> {
  const response = await fetch(API_ENDPOINT, { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error("Failed to load saved patterns.");
  }
  const data = (await response.json()) as { states?: unknown };
  return Array.isArray(data.states) ? (data.states as PatternEntry[]) : [];
}

export async function submitMlFeedbackRequest(payload: MlFeedbackPayload): Promise<unknown> {
  const response = await fetch("/api/ml/feedback", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to submit ML feedback."));
  }

  return response.json();
}

export async function generateRecoveryCode(): Promise<string> {
  const response = await fetch("/api/session/recovery-code", {
    method: "POST",
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to generate recovery code."));
  }
  const { recoveryCode } = (await response.json()) as { recoveryCode: string };
  return recoveryCode;
}

export async function restoreSession(recoveryCode: string): Promise<unknown> {
  const response = await fetch("/api/session/restore", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recoveryCode }),
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to restore session."));
  }
  return response.json();
}

export async function fetchNickname(): Promise<string | null> {
  const response = await fetch("/api/session/nickname", {
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to load nickname."));
  }
  const data = (await response.json()) as { nickname?: unknown };
  return typeof data.nickname === "string" ? data.nickname : null;
}

export async function saveNickname(nickname: string | null): Promise<string | null> {
  const response = await fetch("/api/session/nickname", {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nickname }),
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to update nickname."));
  }
  const data = (await response.json()) as { nickname?: unknown };
  return typeof data.nickname === "string" ? data.nickname : null;
}

export async function fetchLeaderboard({
  board = "points",
  pattern,
  gridSize,
  limit = 50,
}: FetchLeaderboardParams = {}): Promise<LeaderboardResponse> {
  const params = new URLSearchParams();
  params.set("board", board);
  params.set("limit", String(limit));
  if (board === "speed") {
    if (pattern) params.set("pattern", pattern);
    if (typeof gridSize === "number") params.set("gridSize", String(gridSize));
  }

  const response = await fetch(`/api/leaderboard?${params.toString()}`);
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to load leaderboard."));
  }
  return (await response.json()) as LeaderboardResponse;
}

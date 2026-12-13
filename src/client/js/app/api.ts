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

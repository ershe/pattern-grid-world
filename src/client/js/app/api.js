import { API_ENDPOINT } from "./constants.js";

export async function savePatternRequest(payload) {
  const response = await fetch(API_ENDPOINT, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(errBody.error || "Failed to save pattern.");
  }

  return response.json();
}

export async function fetchSavedPatterns() {
  const response = await fetch(API_ENDPOINT, { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error("Failed to load saved patterns.");
  }
  const { states } = await response.json();
  return Array.isArray(states) ? states : [];
}

export async function generateRecoveryCode() {
  const response = await fetch("/api/session/recovery-code", {
    method: "POST",
    credentials: "same-origin",
  });
  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(errBody.error || "Failed to generate recovery code.");
  }
  const { recoveryCode } = await response.json();
  return recoveryCode;
}

export async function restoreSession(recoveryCode) {
  const response = await fetch("/api/session/restore", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recoveryCode }),
  });
  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(errBody.error || "Failed to restore session.");
  }
  return response.json();
}

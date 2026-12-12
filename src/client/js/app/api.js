import { API_ENDPOINT } from "./constants.js";

export async function savePatternRequest(payload) {
  const response = await fetch(API_ENDPOINT, {
    method: "POST",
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
  const response = await fetch(API_ENDPOINT);
  if (!response.ok) {
    throw new Error("Failed to load saved patterns.");
  }
  const { states } = await response.json();
  return Array.isArray(states) ? states : [];
}

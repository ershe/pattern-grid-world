import { calculateSymmetryPoints } from "../symmetry/index.js";
import {
  ALLOWED_GRID_SIDES,
  DEFAULT_GRID_SIDE,
  STORAGE_KEY_GRID_SIDE,
  STORAGE_KEY_TOTAL_SCORE,
} from "./constants.js";

export function getSavedGridSide() {
  try {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY_GRID_SIDE));
    return ALLOWED_GRID_SIDES.has(saved) ? saved : DEFAULT_GRID_SIDE;
  } catch {
    return DEFAULT_GRID_SIDE;
  }
}

export function persistGridSide(side) {
  try {
    window.localStorage.setItem(STORAGE_KEY_GRID_SIDE, String(side));
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

export function getSavedTotalScore() {
  try {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY_TOTAL_SCORE));
    return Number.isFinite(saved) && saved >= 0 ? Math.round(saved) : 0;
  } catch {
    return 0;
  }
}

export function persistTotalScore(totalScore) {
  try {
    window.localStorage.setItem(STORAGE_KEY_TOTAL_SCORE, String(totalScore));
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

export function getEntryPoints(entry) {
  if (typeof entry.points === "number" && entry.points >= 0) {
    return entry.points;
  }
  if (!entry.achievement) return 0;
  const tokens = String(entry.state || "").trim().split(/\s+/);
  const side = Math.sqrt(tokens.length);
  const cols = Number.isInteger(side) ? side : DEFAULT_GRID_SIDE;
  return calculateSymmetryPoints(entry.achievement, cols).points;
}

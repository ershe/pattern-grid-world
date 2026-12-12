import { calculateSymmetryPoints } from "../symmetry/index.ts";
import type { PatternEntry } from "./api.ts";
import {
  ALLOWED_GRID_SIDES,
  DEFAULT_GRID_SIDE,
  STORAGE_KEY_GRID_SIDE,
  STORAGE_KEY_MOBILE_NAV_MINIMIZED,
  STORAGE_KEY_TOTAL_SCORE,
} from "./constants.ts";

export function getSavedGridSide(): number {
  try {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY_GRID_SIDE));
    return ALLOWED_GRID_SIDES.has(saved) ? saved : DEFAULT_GRID_SIDE;
  } catch {
    return DEFAULT_GRID_SIDE;
  }
}

export function persistGridSide(side: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_GRID_SIDE, String(side));
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

export function getSavedTotalScore(): number {
  try {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY_TOTAL_SCORE));
    return Number.isFinite(saved) && saved >= 0 ? Math.round(saved) : 0;
  } catch {
    return 0;
  }
}

export function persistTotalScore(totalScore: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_TOTAL_SCORE, String(totalScore));
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

export function getSavedMobileNavMinimized(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY_MOBILE_NAV_MINIMIZED) === "true";
  } catch {
    return false;
  }
}

export function persistMobileNavMinimized(minimized: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_MOBILE_NAV_MINIMIZED, String(minimized));
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

export function getEntryPoints(entry: Pick<PatternEntry, "points" | "achievement" | "state">): number {
  if (typeof entry.points === "number" && entry.points >= 0) {
    return entry.points;
  }
  if (!entry.achievement) return 0;
  const tokens = String(entry.state || "").trim().split(/\s+/);
  const side = Math.sqrt(tokens.length);
  const cols = Number.isInteger(side) ? side : DEFAULT_GRID_SIDE;
  return calculateSymmetryPoints(entry.achievement, cols).points;
}

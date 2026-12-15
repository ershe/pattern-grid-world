import { calculateSymmetryPoints } from "../symmetry/index.ts";
import type { PatternEntry } from "./api.ts";
import {
  ALLOWED_GRID_SIDES,
  DEFAULT_GRID_SIDE,
  STORAGE_KEY_DAILY_PROGRESS,
  STORAGE_KEY_GRID_SIDE,
  STORAGE_KEY_MOBILE_NAV_MINIMIZED,
  STORAGE_KEY_TOTAL_SCORE,
} from "./constants.ts";

export interface DailyCompletionRecord {
  dateKey: string;
  gridSize: number;
  symmetry: string;
  durationMs: number;
  triggers: number;
}

export interface DailyProgressState {
  completed: Record<string, DailyCompletionRecord>;
  currentStreak: number;
  longestStreak: number;
  lastCompletedDate: string | null;
}

const EMPTY_DAILY_PROGRESS: DailyProgressState = {
  completed: {},
  currentStreak: 0,
  longestStreak: 0,
  lastCompletedDate: null,
};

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

function getPreviousUtcDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d - 1));
  const year = prev.getUTCFullYear();
  const month = String(prev.getUTCMonth() + 1).padStart(2, "0");
  const day = String(prev.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getDailyProgress(): DailyProgressState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_DAILY_PROGRESS);
    if (!raw) return { ...EMPTY_DAILY_PROGRESS, completed: {} };
    const parsed = JSON.parse(raw) as Partial<DailyProgressState>;
    return {
      completed:
        parsed.completed && typeof parsed.completed === "object" ? { ...parsed.completed } : {},
      currentStreak:
        typeof parsed.currentStreak === "number" && parsed.currentStreak >= 0
          ? parsed.currentStreak
          : 0,
      longestStreak:
        typeof parsed.longestStreak === "number" && parsed.longestStreak >= 0
          ? parsed.longestStreak
          : 0,
      lastCompletedDate:
        typeof parsed.lastCompletedDate === "string" ? parsed.lastCompletedDate : null,
    };
  } catch {
    return { ...EMPTY_DAILY_PROGRESS, completed: {} };
  }
}

export function recordDailyCompletion(record: DailyCompletionRecord): DailyProgressState {
  const state = getDailyProgress();
  const existing = state.completed[record.dateKey];

  state.completed[record.dateKey] = existing
    ? {
        ...record,
        durationMs: Math.min(existing.durationMs, record.durationMs),
        triggers: Math.min(existing.triggers, record.triggers),
      }
    : record;

  if (state.lastCompletedDate !== record.dateKey) {
    const yesterdayKey = getPreviousUtcDateKey(record.dateKey);
    const nextStreak =
      state.lastCompletedDate === yesterdayKey ? state.currentStreak + 1 : 1;
    state.currentStreak = nextStreak;
    state.longestStreak = Math.max(state.longestStreak, nextStreak);
    state.lastCompletedDate = record.dateKey;
  }

  try {
    window.localStorage.setItem(STORAGE_KEY_DAILY_PROGRESS, JSON.stringify(state));
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
  return state;
}

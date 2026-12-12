import { persistTotalScore } from "./storage.ts";

export interface StatsControllerOptions {
  liveStatsElement: HTMLElement;
  liveClockElement: HTMLElement;
  liveTriggersElement: HTMLElement;
  totalScoreElement: HTMLElement;
  initialScore: number;
}

export interface StatsController {
  setTotalScore: (nextScore: number) => void;
  getTotalScore: () => number;
  updateLiveStats: (elapsedOverrideMs?: number | null) => void;
  startClock: () => void;
  stopClock: (hideStats?: boolean) => void;
  incrementTriggers: () => void;
  resetAttempt: () => void;
  restoreAttempt: (elapsedMs: number, triggers: number) => void;
  getElapsedMs: () => number;
  getTriggerCount: () => number;
}

export function formatDuration(elapsedMs: number): string {
  const totalSeconds = Math.max(0, elapsedMs) / 1000;
  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(1)}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = (totalSeconds % 60).toFixed(1).padStart(4, "0");
  return `${minutes}m ${seconds}s`;
}

export function createStatsController({
  liveStatsElement,
  liveClockElement,
  liveTriggersElement,
  totalScoreElement,
  initialScore,
}: StatsControllerOptions): StatsController {
  let clockIntervalId: ReturnType<typeof setInterval> | null = null;
  let attemptStartTimeMs: number | null = null;
  let baseElapsedMs = 0;
  let triggerCount = 0;
  let totalScore = initialScore;

  function setTotalScore(nextScore: number): void {
    totalScore = Math.max(0, Math.round(nextScore));
    totalScoreElement.textContent = `${totalScore.toLocaleString()} pts`;
    persistTotalScore(totalScore);
  }

  function getElapsedMs(): number {
    if (attemptStartTimeMs === null) return baseElapsedMs;
    return baseElapsedMs + Math.max(0, Date.now() - attemptStartTimeMs);
  }

  function updateLiveStats(elapsedOverrideMs: number | null = null): void {
    if (attemptStartTimeMs === null && baseElapsedMs === 0 && elapsedOverrideMs === null) return;
    const elapsedMs = elapsedOverrideMs !== null ? elapsedOverrideMs : getElapsedMs();
    liveClockElement.textContent = formatDuration(elapsedMs);
    liveTriggersElement.textContent = `${triggerCount} ${triggerCount === 1 ? "trigger" : "triggers"}`;
  }

  function startClock(): void {
    if (attemptStartTimeMs !== null) return;
    attemptStartTimeMs = Date.now();
    liveStatsElement.classList.remove("hidden");
    updateLiveStats(baseElapsedMs);
    if (clockIntervalId === null) {
      clockIntervalId = setInterval(() => updateLiveStats(), 100);
    }
  }

  function stopClock(hideStats = true): void {
    if (attemptStartTimeMs !== null) {
      baseElapsedMs = getElapsedMs();
      attemptStartTimeMs = null;
    }
    if (clockIntervalId !== null) {
      clearInterval(clockIntervalId);
      clockIntervalId = null;
    }
    if (hideStats) {
      liveStatsElement.classList.add("hidden");
    }
  }

  function incrementTriggers(): void {
    triggerCount++;
  }

  function resetAttempt(): void {
    attemptStartTimeMs = null;
    baseElapsedMs = 0;
    triggerCount = 0;
  }

  function restoreAttempt(elapsedMs: number, triggers: number): void {
    stopClock(false);
    attemptStartTimeMs = null;
    baseElapsedMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? Math.round(elapsedMs) : 0;
    triggerCount = Number.isInteger(triggers) && triggers > 0 ? triggers : 0;
    if (baseElapsedMs > 0 || triggerCount > 0) {
      liveStatsElement.classList.remove("hidden");
      updateLiveStats(baseElapsedMs);
    } else {
      liveStatsElement.classList.add("hidden");
    }
  }

  function getTriggerCount(): number {
    return triggerCount;
  }

  function getTotalScore(): number {
    return totalScore;
  }

  setTotalScore(initialScore);

  return {
    setTotalScore,
    getTotalScore,
    updateLiveStats,
    startClock,
    stopClock,
    incrementTriggers,
    resetAttempt,
    restoreAttempt,
    getElapsedMs,
    getTriggerCount,
  };
}

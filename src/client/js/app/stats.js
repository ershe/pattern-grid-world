import { persistTotalScore } from "./storage.js";

export function formatDuration(elapsedMs) {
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
}) {
  let clockIntervalId = null;
  let attemptStartTimeMs = null;
  let triggerCount = 0;
  let totalScore = initialScore;

  function setTotalScore(nextScore) {
    totalScore = Math.max(0, Math.round(nextScore));
    totalScoreElement.textContent = `${totalScore.toLocaleString()} pts`;
    persistTotalScore(totalScore);
  }

  function updateLiveStats(elapsedOverrideMs = null) {
    if (attemptStartTimeMs === null && elapsedOverrideMs === null) return;
    const elapsedMs =
      elapsedOverrideMs !== null ? elapsedOverrideMs : Date.now() - attemptStartTimeMs;
    liveClockElement.textContent = formatDuration(elapsedMs);
    liveTriggersElement.textContent = `${triggerCount} ${triggerCount === 1 ? "trigger" : "triggers"}`;
  }

  function startClock() {
    if (attemptStartTimeMs !== null) return;
    attemptStartTimeMs = Date.now();
    liveStatsElement.classList.remove("hidden");
    updateLiveStats(0);
    if (clockIntervalId === null) {
      clockIntervalId = setInterval(() => updateLiveStats(), 100);
    }
  }

  function stopClock(hideStats = true) {
    if (clockIntervalId !== null) {
      clearInterval(clockIntervalId);
      clockIntervalId = null;
    }
    if (hideStats) {
      liveStatsElement.classList.add("hidden");
    }
  }

  function incrementTriggers() {
    triggerCount++;
  }

  function resetAttempt() {
    attemptStartTimeMs = null;
    triggerCount = 0;
  }

  function getElapsedMs() {
    return attemptStartTimeMs === null ? 0 : Date.now() - attemptStartTimeMs;
  }

  function getTriggerCount() {
    return triggerCount;
  }

  function getTotalScore() {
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
    getElapsedMs,
    getTriggerCount,
  };
}

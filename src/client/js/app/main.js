import "../../css/styles.css";
import { calculateSymmetryPoints } from "../symmetry/index.js";
import { createAchievementDialog } from "./achievement-dialog.js";
import { fetchSavedPatterns, savePatternRequest } from "./api.js";
import { BLACKOUT_HOLD_MS, PULSE_DURATION_MS } from "./constants.js";
import { createGridController } from "./grid.js";
import { createPatternsDrawer } from "./patterns-drawer.js";
import { createStatsController, formatDuration } from "./stats.js";
import { getEntryPoints, getSavedGridSide, getSavedTotalScore, persistTotalScore } from "./storage.js";

const statusElement = document.getElementById("status-message");
const saveButton = document.getElementById("save-pattern");
const toggleEraseButton = document.getElementById("toggle-erase-mode");
const clearButton = document.getElementById("clear-pattern");
const liveStatsElement = document.getElementById("live-stats");

function setStatus(message, isError = false) {
  statusElement.textContent = message;
  statusElement.classList.toggle("text-red-400", isError);
  statusElement.classList.toggle("text-white/65", !isError);
}

const stats = createStatsController({
  liveStatsElement,
  liveClockElement: document.getElementById("live-clock"),
  liveTriggersElement: document.getElementById("live-triggers"),
  totalScoreElement: document.getElementById("total-score"),
  initialScore: getSavedTotalScore(),
});

let grid;
let drawer;

const achievementDialog = createAchievementDialog({
  dialog: document.getElementById("achievement-dialog"),
  rarityEl: document.getElementById("achievement-rarity"),
  headingEl: document.getElementById("achievement-heading"),
  pointsEl: document.getElementById("achievement-points"),
  totalScoreEl: document.getElementById("achievement-total-score"),
  gridSizeEl: document.getElementById("achievement-grid-size"),
  durationEl: document.getElementById("achievement-duration"),
  triggersEl: document.getElementById("achievement-triggers"),
  closeButton: document.getElementById("close-achievement-dialog"),
  onClose: () => grid.getCells()[0]?.focus(),
});

async function savePattern({
  achievement = null,
  durationMs = null,
  triggers = null,
  points = null,
} = {}) {
  const payload = { state: grid.serializeState() };
  if (achievement) payload.achievement = achievement;
  if (typeof durationMs === "number") payload.duration_ms = durationMs;
  if (typeof triggers === "number") payload.triggers = triggers;
  if (typeof points === "number") payload.points = points;

  try {
    await savePatternRequest(payload);
    if (!achievement) {
      setStatus("Pattern saved.");
    }
    if (drawer.isOpen()) {
      await drawer.refresh();
    }
  } catch (err) {
    setStatus(err.message, true);
  }
}

drawer = createPatternsDrawer({
  drawer: document.getElementById("patterns-drawer"),
  backdrop: document.getElementById("patterns-backdrop"),
  listElement: document.getElementById("pattern-list"),
  toggleButton: document.getElementById("toggle-patterns"),
  closeButton: document.getElementById("close-patterns-drawer"),
  onSelectPattern: (entry) => {
    grid.applyPatternString(entry.state, entry.achievement);
    const label = entry.achievement
      ? `${entry.achievement} (#${entry.id}) — read-only`
      : `pattern #${entry.id}`;
    setStatus(`Loaded ${label}.`);
  },
  onRestored: async () => {
    persistTotalScore(0);
    await syncTotalScoreFromArchive();
    setStatus("Patterns restored from recovery code.");
  },
  onError: (message) => setStatus(message, true),
});

grid = createGridController({
  gridElement: document.getElementById("triangle-grid"),
  gridSizeButtons: Array.from(document.querySelectorAll(".grid-size-btn")),
  toggleEraseButton,
  stats,
  onStatus: setStatus,
  onCohesionAchieved: (kind) => {
    const gridSide = grid.getCurrentSide();
    const elapsedMs = stats.getElapsedMs();
    const completedTriggers = stats.getTriggerCount();
    const reward = calculateSymmetryPoints(kind, gridSide);

    const started = grid.scheduleCohesionReset(PULSE_DURATION_MS + BLACKOUT_HOLD_MS, () => {
      liveStatsElement.classList.add("hidden");
      setStatus(`${kind} archived (+${reward.points.toLocaleString()} pts) — blank slate.`);
      achievementDialog.show({
        kind,
        elapsedMs,
        triggers: completedTriggers,
        reward,
        totalScore: stats.getTotalScore(),
        gridSide,
      });
    });

    if (!started) return;

    stats.setTotalScore(stats.getTotalScore() + reward.points);
    stats.updateLiveStats(elapsedMs);
    stats.stopClock(false);
    stats.resetAttempt();

    setStatus(
      `Congratulations! ${kind} achieved (+${reward.points.toLocaleString()} pts) in ${formatDuration(elapsedMs)} — saving...`
    );
    void savePattern({
      achievement: kind,
      durationMs: elapsedMs,
      triggers: completedTriggers,
      points: reward.points,
    });
  },
});

async function syncTotalScoreFromArchive() {
  try {
    const states = await fetchSavedPatterns();
    const archiveTotal = states.reduce((sum, entry) => sum + getEntryPoints(entry), 0);
    stats.setTotalScore(Math.max(stats.getTotalScore(), archiveTotal));
  } catch {
    // Keep locally cached score if archive is temporarily unreachable.
  }
}

void syncTotalScoreFromArchive();
grid.buildGrid(getSavedGridSide());

const initialCell = grid.getCells()[0];
if (initialCell) {
  initialCell.classList.add("initial-focus");
  initialCell.focus({ preventScroll: true });
  initialCell.addEventListener(
    "blur",
    () => initialCell.classList.remove("initial-focus"),
    { once: true }
  );
  initialCell.addEventListener(
    "pointerdown",
    () => initialCell.classList.remove("initial-focus"),
    { once: true }
  );
}

saveButton.addEventListener("click", () => {
  if (grid.isReadOnly()) {
    setStatus("Completed pattern is already archived.");
    return;
  }
  void savePattern();
});

toggleEraseButton.addEventListener("click", () => {
  const nextEraseMode = !grid.isEraseMode();
  grid.setEraseMode(nextEraseMode);
  setStatus(
    nextEraseMode ? "Erase mode active — tap any triangle to clear it." : "Draw mode active."
  );
});

clearButton.addEventListener("click", () => grid.clearGrid());

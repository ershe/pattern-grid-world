import "../../css/styles.css";
import { calculateSymmetryPoints } from "../symmetry/index.ts";
import { createAccountDialog } from "./account-dialog.ts";
import { createAchievementDialog } from "./achievement-dialog.ts";
import { createActionsMenuController } from "./actions-menu.ts";
import { fetchSavedPatterns, savePatternRequest, type SavePatternPayload } from "./api.ts";
import { createClearConfirmHandler } from "./clear-confirm.ts";
import { BLACKOUT_HOLD_MS, PULSE_DURATION_MS } from "./constants.ts";
import { createGridController, type GridController } from "./grid.ts";
import { createLeaderboardController, type LeaderboardController } from "./leaderboard.ts";
import { createMobileNavController } from "./mobile-nav.ts";
import { createMlArena } from "../ml/arena.ts";
import { createPatternsDrawer, type PatternsDrawer } from "./patterns-drawer.ts";
import { createStatsController, formatDuration } from "./stats.ts";
import { createStatusToast } from "./status-toast.ts";
import { getEntryPoints, getSavedGridSide, getSavedTotalScore, persistTotalScore } from "./storage.ts";

function requireElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required element #${id}`);
  }
  return el as T;
}

const refreshButton = requireElement<HTMLButtonElement>("refresh-page");
const saveButton = requireElement<HTMLButtonElement>("save-pattern");
const toggleEraseButton = requireElement<HTMLButtonElement>("toggle-erase-mode");
const clearButton = requireElement<HTMLButtonElement>("clear-pattern");
const liveStatsElement = requireElement<HTMLElement>("live-stats");

const statusToast = createStatusToast({
  toastElement: requireElement<HTMLElement>("status-toast"),
  messageElement: requireElement<HTMLElement>("status-message"),
});

function setStatus(message: string, isError = false): void {
  statusToast.show(message, isError);
}

const actionsMenu = createActionsMenuController({
  menuElement: requireElement<HTMLElement>("actions-menu"),
  toggleButton: requireElement<HTMLButtonElement>("toggle-actions-menu"),
});

createMobileNavController({
  navElement: requireElement<HTMLElement>("header-nav"),
  toggleButton: requireElement<HTMLButtonElement>("toggle-header-nav"),
  toggleIcon: document.getElementById("toggle-header-nav-icon") as SVGElement | null,
});

const stats = createStatsController({
  liveStatsElement,
  liveClockElement: requireElement<HTMLElement>("live-clock"),
  liveTriggersElement: requireElement<HTMLElement>("live-triggers"),
  totalScoreElement: requireElement<HTMLElement>("total-score"),
  initialScore: getSavedTotalScore(),
});

let grid: GridController;
let drawer: PatternsDrawer;
let leaderboard: LeaderboardController;
let currentNickname: string | null = null;
const achievedStates = new Set<string>();

const achievementDialog = createAchievementDialog({
  dialog: requireElement<HTMLDialogElement>("achievement-dialog"),
  rarityEl: requireElement<HTMLElement>("achievement-rarity"),
  headingEl: requireElement<HTMLElement>("achievement-heading"),
  pointsEl: requireElement<HTMLElement>("achievement-points"),
  totalScoreEl: requireElement<HTMLElement>("achievement-total-score"),
  gridSizeEl: requireElement<HTMLElement>("achievement-grid-size"),
  durationEl: requireElement<HTMLElement>("achievement-duration"),
  triggersEl: requireElement<HTMLElement>("achievement-triggers"),
  closeButton: requireElement<HTMLButtonElement>("close-achievement-dialog"),
  onClose: () => grid.getCells()[0]?.focus(),
});

interface SavePatternOptions {
  achievement?: string | null;
  durationMs?: number | null;
  triggers?: number | null;
  points?: number | null;
}

async function savePattern({
  achievement = null,
  durationMs = null,
  triggers = null,
  points = null,
}: SavePatternOptions = {}): Promise<void> {
  const payload: SavePatternPayload = { state: grid.serializeState() };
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
    if (achievement && leaderboard.isOpen()) {
      await leaderboard.refresh();
    }
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Failed to save pattern.", true);
  }
}

drawer = createPatternsDrawer({
  drawer: requireElement<HTMLElement>("patterns-drawer"),
  backdrop: requireElement<HTMLElement>("patterns-backdrop"),
  listElement: requireElement<HTMLElement>("pattern-list"),
  toggleButton: requireElement<HTMLButtonElement>("toggle-patterns"),
  closeButton: requireElement<HTMLButtonElement>("close-patterns-drawer"),
  onSelectPattern: (entry) => {
    cancelActiveNcaGrowth();
    grid.applyPatternString(entry.state, entry.achievement ?? null, {
      durationMs: entry.duration_ms ?? null,
      triggers: entry.triggers ?? null,
    });
    const label = entry.achievement
      ? `${entry.achievement} (#${entry.id}) — read-only`
      : `pattern #${entry.id}`;
    setStatus(`Loaded ${label}.`);
  },
  onError: (message) => setStatus(message, true),
});

const accountDialog = createAccountDialog({
  dialog: requireElement<HTMLDialogElement>("account-dialog"),
  openButton: requireElement<HTMLButtonElement>("open-account"),
  closeButton: requireElement<HTMLButtonElement>("close-account"),
  nicknameForm: requireElement<HTMLFormElement>("nickname-form"),
  nicknameInput: requireElement<HTMLInputElement>("nickname-input"),
  nicknameClearButton: requireElement<HTMLButtonElement>("nickname-clear-btn"),
  nicknameStatusElement: requireElement<HTMLElement>("nickname-status"),
  getCodeButton: requireElement<HTMLButtonElement>("get-recovery-code-btn"),
  codeBox: requireElement<HTMLElement>("recovery-code-box"),
  codeText: requireElement<HTMLElement>("recovery-code-text"),
  copyCodeButton: requireElement<HTMLButtonElement>("copy-recovery-code-btn"),
  restoreForm: requireElement<HTMLFormElement>("restore-session-form"),
  restoreInput: requireElement<HTMLInputElement>("restore-code-input"),
  restoreButton: requireElement<HTMLButtonElement>("restore-session-btn"),
  restoreFeedbackElement: requireElement<HTMLElement>("restore-feedback"),
  onRestored: async () => {
    achievedStates.clear();
    persistTotalScore(0);
    await Promise.all([
      syncTotalScoreFromArchive(),
      accountDialog.syncNickname(),
      drawer.isOpen() ? drawer.refresh() : Promise.resolve(),
    ]);
    setStatus("Patterns restored from recovery code.");
  },
  onNicknameChange: (nickname) => {
    currentNickname = nickname;
    if (leaderboard.isOpen()) {
      void leaderboard.refresh();
    }
  },
});

leaderboard = createLeaderboardController({
  dialog: requireElement<HTMLDialogElement>("leaderboard-dialog"),
  openButton: requireElement<HTMLButtonElement>("open-leaderboard"),
  closeButton: requireElement<HTMLButtonElement>("close-leaderboard"),
  tableHead: requireElement<HTMLTableSectionElement>("leaderboard-table-head"),
  tableBody: requireElement<HTMLTableSectionElement>("leaderboard-table-body"),
  statusElement: requireElement<HTMLElement>("leaderboard-status"),
  getCurrentNickname: () => currentNickname,
});

grid = createGridController({
  gridElement: requireElement<HTMLElement>("triangle-grid"),
  gridSizeButtons: Array.from(document.querySelectorAll<HTMLButtonElement>(".grid-size-btn")),
  toggleEraseButton,
  stats,
  onStatus: setStatus,
  isAlreadyAchieved: (state) => achievedStates.has(state),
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

    achievedStates.add(grid.serializeState());
    stats.setTotalScore(stats.getTotalScore() + reward.points);
    stats.updateLiveStats(elapsedMs);
    stats.stopClock(false);
    stats.resetAttempt();

    setStatus(
      `Congratulations! ${kind} achieved (+${reward.points.toLocaleString()} pts) in ${formatDuration(elapsedMs)} — saving...`,
    );
    void savePattern({
      achievement: kind,
      durationMs: elapsedMs,
      triggers: completedTriggers,
      points: reward.points,
    });
  },
});

async function syncTotalScoreFromArchive(): Promise<void> {
  try {
    const states = await fetchSavedPatterns();
    states.forEach((entry) => {
      if (entry.achievement && typeof entry.state === "string") {
        achievedStates.add(entry.state.trim());
      }
    });
    const archiveTotal = states.reduce((sum, entry) => sum + getEntryPoints(entry), 0);
    stats.setTotalScore(Math.max(stats.getTotalScore(), archiveTotal));
  } catch {
    // Keep locally cached score if archive is temporarily unreachable.
  }
}

void syncTotalScoreFromArchive();
void accountDialog.syncNickname();
grid.buildGrid(getSavedGridSide());

grid.getCells()[0]?.focus({ preventScroll: true });

saveButton.addEventListener("click", () => {
  actionsMenu.close();
  if (grid.isReadOnly()) {
    setStatus("Completed pattern is already archived.");
    return;
  }
  void savePattern({
    durationMs: stats.getElapsedMs(),
    triggers: stats.getTriggerCount(),
  });
});

toggleEraseButton.addEventListener("click", () => {
  actionsMenu.close();
  const nextEraseMode = !grid.isEraseMode();
  grid.setEraseMode(nextEraseMode);
  setStatus(
    nextEraseMode ? "Erase mode active — tap any triangle to clear it." : "Draw mode active.",
  );
});

const clearConfirm = createClearConfirmHandler({
  onWarn: () => setStatus("Click Clear again to delete the current pattern.", true),
  onConfirm: () => {
    actionsMenu.close();
    cancelActiveNcaGrowth();
    grid.clearGrid();
  },
});

clearButton.addEventListener("click", () => clearConfirm.trigger());

refreshButton.addEventListener("click", () => window.location.reload());

const gridElement = requireElement<HTMLElement>("triangle-grid");
const aiGrowButton = requireElement<HTMLButtonElement>("ai-grow");
let activeNcaController: AbortController | null = null;

function cancelActiveNcaGrowth(): void {
  if (!activeNcaController) return;
  activeNcaController.abort();
  activeNcaController = null;
  aiGrowButton.removeAttribute("aria-busy");
}

gridElement.addEventListener("pointerdown", cancelActiveNcaGrowth);
gridElement.addEventListener("contextmenu", cancelActiveNcaGrowth);
gridElement.addEventListener("keydown", (event) => {
  if (event.key === " " || event.key === "Backspace" || event.key === "Delete") {
    cancelActiveNcaGrowth();
  }
});
document.querySelectorAll<HTMLButtonElement>(".grid-size-btn").forEach((button) => {
  button.addEventListener("click", cancelActiveNcaGrowth);
});

aiGrowButton.addEventListener("click", async () => {
  cancelActiveNcaGrowth();
  const controller = new AbortController();
  activeNcaController = controller;
  const currentGridSize = grid.getCurrentSide();
  aiGrowButton.setAttribute("aria-busy", "true");

  try {
    const { growPattern } = await import("../ml/generator-nca.ts");
    const result = await growPattern({
      gridSize: currentGridSize,
      steps: 24,
      seedMode: "random",
      stepDelayMs: 40,
      signal: controller.signal,
      onStep: (states) => {
        if (controller.signal.aborted || grid.getCurrentSide() !== currentGridSize) return;
        grid.renderStates(states);
      },
    });
    if (!result.aborted && !controller.signal.aborted) {
      setStatus("AI pattern grown.");
    }
  } catch (err: unknown) {
    if (controller.signal.aborted) return;
    const message = err instanceof Error ? err.message : "Failed to load AI growth model.";
    setStatus(message, true);
  } finally {
    if (activeNcaController === controller) {
      activeNcaController = null;
      aiGrowButton.removeAttribute("aria-busy");
    }
  }
});

createMlArena({
  dialog: requireElement<HTMLDialogElement>("ml-arena-dialog"),
  openButton: requireElement<HTMLButtonElement>("open-arena"),
  closeButton: requireElement<HTMLButtonElement>("close-ml-arena"),
  candidateAButton: requireElement<HTMLButtonElement>("ml-arena-vote-a"),
  candidateBButton: requireElement<HTMLButtonElement>("ml-arena-vote-b"),
  candidateAContainer: requireElement<HTMLElement>("ml-arena-board-a"),
  candidateBContainer: requireElement<HTMLElement>("ml-arena-board-b"),
  skipButton: requireElement<HTMLButtonElement>("ml-arena-skip"),
  counterElement: requireElement<HTMLElement>("ml-arena-counter"),
  statusElement: requireElement<HTMLElement>("ml-arena-status"),
  getGridSize: () => grid.getCurrentSide(),
  onStatus: setStatus,
});

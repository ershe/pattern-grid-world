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
import {
  getDailyProgress,
  getEntryPoints,
  getSavedGridSide,
  getSavedTotalScore,
  persistTotalScore,
  recordDailyCompletion,
} from "./storage.ts";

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
  button.addEventListener("click", () => {
    cancelActiveNcaGrowth();
    labMenu.close();
  });
});

const labMenu = createActionsMenuController({
  menuElement: requireElement<HTMLElement>("lab-menu"),
  toggleButton: requireElement<HTMLButtonElement>("toggle-lab-menu"),
});

const screenSaverButton = requireElement<HTMLButtonElement>("toggle-screen-saver");
let activeScreensaverPromise: Promise<import("../ml/screensaver.ts").ScreensaverController> | null = null;

screenSaverButton.addEventListener("click", async () => {
  labMenu.close();
  cancelActiveNcaGrowth();
  if (!activeScreensaverPromise) {
    activeScreensaverPromise = import("../ml/screensaver.ts").then(({ createScreensaver }) =>
      createScreensaver({
        returnFocusTo: requireElement<HTMLButtonElement>("toggle-lab-menu"),
      }),
    );
  }
  const screensaver = await activeScreensaverPromise;
  await screensaver.open();
});

const dailyPuzzleButton = requireElement<HTMLButtonElement>("open-daily-puzzle");
const infinitePuzzleButton = requireElement<HTMLButtonElement>("open-infinite-puzzle");
const puzzleBanner = requireElement<HTMLElement>("puzzle-banner");
const puzzleModeLabel = requireElement<HTMLElement>("puzzle-mode-label");
const puzzleStreakBadge = requireElement<HTMLElement>("puzzle-streak-badge");
const puzzleTargetSymmetry = requireElement<HTMLElement>("puzzle-target-symmetry");
const puzzleMaskSelect = requireElement<HTMLSelectElement>("puzzle-mask-select");
const puzzleHintButton = requireElement<HTMLButtonElement>("puzzle-hint");
const puzzleResetButton = requireElement<HTMLButtonElement>("puzzle-reset");
const puzzleNewButton = requireElement<HTMLButtonElement>("puzzle-new");
const puzzleExitButton = requireElement<HTMLButtonElement>("puzzle-exit");

let activePuzzle: import("../ml/daily-puzzle.ts").GeneratedPuzzle | null = null;
let puzzleRequestId = 0;

function updatePuzzleBanner(): void {
  if (!activePuzzle) {
    puzzleBanner.classList.add("hidden");
    puzzleBanner.classList.remove("flex");
    return;
  }

  puzzleBanner.classList.remove("hidden");
  puzzleBanner.classList.add("flex");

  const progress = getDailyProgress();
  if (activePuzzle.mode === "daily") {
    const alreadyDone = Boolean(progress.completed[activePuzzle.utcDateKey]);
    puzzleModeLabel.textContent = alreadyDone
      ? `Daily Challenge — ${activePuzzle.utcDateKey} (Solved)`
      : `Daily Challenge — ${activePuzzle.utcDateKey}`;
    puzzleStreakBadge.textContent = `${progress.currentStreak}d streak`;
    puzzleStreakBadge.classList.remove("hidden");
    puzzleNewButton.classList.add("hidden");
    puzzleMaskSelect.classList.add("hidden");
  } else {
    puzzleModeLabel.textContent = `Infinite Puzzle (${activePuzzle.gridSize}×${activePuzzle.gridSize})`;
    puzzleStreakBadge.classList.add("hidden");
    puzzleNewButton.classList.remove("hidden");
    puzzleMaskSelect.classList.remove("hidden");
    puzzleMaskSelect.value = activePuzzle.maskMode;
  }

  puzzleTargetSymmetry.textContent = `Goal: ${activePuzzle.targetSymmetry}`;
}

async function launchPuzzle(mode: "daily" | "infinite"): Promise<void> {
  const requestId = ++puzzleRequestId;
  const triggerBtn = mode === "daily" ? dailyPuzzleButton : infinitePuzzleButton;
  triggerBtn.setAttribute("aria-busy", "true");
  setStatus(mode === "daily" ? "Generating Daily Challenge..." : "Generating Infinite Puzzle...");

  try {
    const { generatePuzzle } = await import("../ml/daily-puzzle.ts");
    const maskMode =
      mode === "infinite" && puzzleMaskSelect.value === "scrambled-quadrant"
        ? "scrambled-quadrant"
        : "missing-tiles";

    const puzzle = await generatePuzzle({
      mode,
      gridSize: grid.getCurrentSide(),
      maskMode,
    });
    if (requestId !== puzzleRequestId) return;

    activePuzzle = puzzle;
    updatePuzzleBanner();

    grid.startPuzzle(
      puzzle.gridSize,
      puzzle.initialStates,
      puzzle.lockedMask,
      puzzle.targetSymmetry,
      (solvedKind) => {
        const elapsedMs = stats.getElapsedMs();
        const triggers = stats.getTriggerCount();
        if (puzzle.mode === "daily") {
          const updated = recordDailyCompletion({
            dateKey: puzzle.utcDateKey,
            gridSize: puzzle.gridSize,
            symmetry: solvedKind,
            durationMs: elapsedMs,
            triggers,
          });
          updatePuzzleBanner();
          setStatus(
            `Daily Challenge solved (${solvedKind}) in ${formatDuration(elapsedMs)} · ${triggers} triggers · ${updated.currentStreak}d streak!`,
          );
        } else {
          setStatus(
            `Puzzle solved (${solvedKind}) in ${formatDuration(elapsedMs)} · ${triggers} triggers!`,
          );
        }
      },
    );

    if (puzzle.mode === "daily") {
      const doneToday = getDailyProgress().completed[puzzle.utcDateKey];
      setStatus(
        doneToday
          ? `Daily Challenge (${puzzle.utcDateKey}) already completed today — replaying.`
          : `Daily Challenge (${puzzle.utcDateKey}): solve for ${puzzle.targetSymmetry}.`,
      );
    } else {
      setStatus(`Infinite Puzzle: solve for ${puzzle.targetSymmetry}.`);
    }
  } catch (err: unknown) {
    if (requestId !== puzzleRequestId) return;
    const msg = err instanceof Error ? err.message : "Failed to generate puzzle.";
    setStatus(msg, true);
  } finally {
    triggerBtn.removeAttribute("aria-busy");
  }
}

dailyPuzzleButton.addEventListener("click", () => {
  labMenu.close();
  cancelActiveNcaGrowth();
  void launchPuzzle("daily");
});

infinitePuzzleButton.addEventListener("click", () => {
  labMenu.close();
  cancelActiveNcaGrowth();
  void launchPuzzle("infinite");
});

puzzleResetButton.addEventListener("click", () => {
  if (!activePuzzle) return;
  grid.resetPuzzle(activePuzzle.initialStates, activePuzzle.lockedMask);
  setStatus("Puzzle reset to starting clues.");
});

puzzleNewButton.addEventListener("click", () => {
  void launchPuzzle("infinite");
});

puzzleMaskSelect.addEventListener("change", () => {
  if (activePuzzle?.mode === "infinite") {
    void launchPuzzle("infinite");
  }
});

puzzleHintButton.addEventListener("click", () => {
  if (!activePuzzle || grid.isReadOnly()) return;
  const current = grid.getStates();
  const candidates: number[] = [];
  for (let i = 0; i < current.length; i++) {
    if (!activePuzzle.lockedMask[i] && current[i] !== activePuzzle.solution[i]) {
      candidates.push(i);
    }
  }
  if (candidates.length === 0) {
    setStatus("All unlocked cells already match the solution.");
    return;
  }
  const idx = candidates[Math.floor(Math.random() * candidates.length)];
  activePuzzle.lockedMask[idx] = true;
  grid.lockClueCell(idx, activePuzzle.solution[idx]);
  setStatus("Hint applied and locked as a clue.");
});

puzzleExitButton.addEventListener("click", () => {
  puzzleRequestId++;
  activePuzzle = null;
  updatePuzzleBanner();
  grid.exitPuzzleMode();
  setStatus("Returned to Free Play.");
});

document.querySelectorAll<HTMLButtonElement>(".grid-size-btn").forEach((button) => {
  button.addEventListener("click", () => {
    if (activePuzzle) {
      puzzleRequestId++;
      activePuzzle = null;
      updatePuzzleBanner();
      grid.exitPuzzleMode();
    }
  });
});

requireElement<HTMLButtonElement>("open-arena").addEventListener("click", () => {
  labMenu.close();
});

aiGrowButton.addEventListener("click", async () => {
  labMenu.close();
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
  sizeBadgeElement: document.getElementById("ml-arena-size-badge"),
  statusElement: requireElement<HTMLElement>("ml-arena-status"),
  secretSizesContainer: document.getElementById("ml-arena-secret-sizes"),
  secretSizeButtons: Array.from(document.querySelectorAll<HTMLButtonElement>(".ml-secret-size-btn")),
  secretToggleTrigger: document.getElementById("ml-arena-title"),
  getGridSize: () => grid.getCurrentSide(),
  onStatus: setStatus,
});

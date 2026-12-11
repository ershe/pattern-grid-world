const ALLOWED_GRID_SIDES = new Set([4, 6, 8, 12, 16]);
const DEFAULT_GRID_SIDE = 8;
const STORAGE_KEY_GRID_SIDE = "pattern-grid-world:grid-side";
const MAX_STATE = 4;
const PULSE_DURATION_MS = 5000;
const BLACKOUT_HOLD_MS = 800;
const API_ENDPOINT = "/api/states";
const SHAPE_CLASSES = ["t1", "t2", "t3", "t4"];
const STATE_CLASSES = ["tbg", ...SHAPE_CLASSES];

let currentGridSide = DEFAULT_GRID_SIDE;
let cohesionResetTimerId = null;
let clockIntervalId = null;
let isResetting = false;
let isReadOnlyPattern = false;
let attemptStartTimeMs = null;
let triggerCount = 0;

const gridElement = document.getElementById("triangle-grid");
const patternListElement = document.getElementById("pattern-list");
const statusElement = document.getElementById("status-message");
const liveStatsElement = document.getElementById("live-stats");
const liveClockElement = document.getElementById("live-clock");
const liveTriggersElement = document.getElementById("live-triggers");
const achievementDialog = document.getElementById("achievement-dialog");
const achievementHeading = document.getElementById("achievement-heading");
const achievementGridSize = document.getElementById("achievement-grid-size");
const achievementDuration = document.getElementById("achievement-duration");
const achievementTriggers = document.getElementById("achievement-triggers");
const closeAchievementButton = document.getElementById("close-achievement-dialog");
const saveButton = document.getElementById("save-pattern");
const togglePatternsButton = document.getElementById("toggle-patterns");
const clearButton = document.getElementById("clear-pattern");
const gridSizeButtons = Array.from(document.querySelectorAll(".grid-size-btn"));

function setStatus(message, isError = false) {
  statusElement.textContent = message;
  statusElement.classList.toggle("text-red-400", isError);
  statusElement.classList.toggle("text-white/60", !isError);
}

function clearCellPreview(cell) {
  delete cell.dataset.preview;
  const preview = cell.querySelector(".triangle-preview");
  if (preview) {
    preview.classList.remove(...SHAPE_CLASSES);
  }
}

function applyCellPreview(cell, previewState) {
  const preview = cell.querySelector(".triangle-preview");
  if (!preview) return;

  cell.dataset.preview = String(previewState);
  preview.classList.remove(...SHAPE_CLASSES);
  preview.classList.add(`t${previewState}`);
}

function updateLiveStats(elapsedOverrideMs = null) {
  if (attemptStartTimeMs === null && elapsedOverrideMs === null) return;
  const elapsedMs =
    elapsedOverrideMs !== null ? elapsedOverrideMs : Date.now() - attemptStartTimeMs;
  liveClockElement.textContent = formatDuration(elapsedMs);
  liveTriggersElement.textContent = `${triggerCount} ${triggerCount === 1 ? "trigger" : "triggers"}`;
}

function startLiveClock() {
  if (attemptStartTimeMs !== null) return;
  attemptStartTimeMs = Date.now();
  liveStatsElement.classList.remove("hidden");
  updateLiveStats(0);
  if (clockIntervalId === null) {
    clockIntervalId = setInterval(() => updateLiveStats(), 100);
  }
}

function stopLiveClock(hideStats = true) {
  if (clockIntervalId !== null) {
    clearInterval(clockIntervalId);
    clockIntervalId = null;
  }
  if (hideStats) {
    liveStatsElement.classList.add("hidden");
  }
}

function applyCellState(cell, nextState) {
  const normalized = Number.isInteger(nextState) && nextState >= 0 && nextState <= MAX_STATE ? nextState : 0;
  if (normalized > 0 && !isReadOnlyPattern) {
    startLiveClock();
  }
  const shape = cell.querySelector(".triangle-shape");
  cell.dataset.state = String(normalized);

  if (normalized > 0) {
    clearCellPreview(cell);
  }

  if (shape) {
    shape.classList.remove(...STATE_CLASSES);
    if (normalized > 0) {
      shape.classList.add("tbg", `t${normalized}`);
    }
  }

  const index = cell.dataset.index;
  cell.setAttribute("aria-label", `Triangle cell ${index}, state ${normalized}`);
}

function getCornerStateFromPointer(cell, event) {
  const rect = cell.getBoundingClientRect();
  const isRight = event.clientX - rect.left >= rect.width / 2;
  const isBottom = event.clientY - rect.top >= rect.height / 2;

  if (!isBottom && !isRight) return 1;
  if (!isBottom && isRight) return 2;
  if (isBottom && isRight) return 3;
  return 4;
}

function getInitialStateFromClick(cell, event) {
  // Keyboard activation (detail === 0) has no pointer coordinates; default to state 1.
  if (event.detail === 0) {
    return 1;
  }

  return getCornerStateFromPointer(cell, event);
}

function getSavedGridSide() {
  try {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY_GRID_SIDE));
    return ALLOWED_GRID_SIDES.has(saved) ? saved : DEFAULT_GRID_SIDE;
  } catch {
    return DEFAULT_GRID_SIDE;
  }
}

function persistGridSide(side) {
  try {
    window.localStorage.setItem(STORAGE_KEY_GRID_SIDE, String(side));
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

function formatDuration(elapsedMs) {
  const totalSeconds = Math.max(0, elapsedMs) / 1000;
  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(1)}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = (totalSeconds % 60).toFixed(1).padStart(4, "0");
  return `${minutes}m ${seconds}s`;
}

function getColumnCount() {
  return currentGridSide;
}

function updateGridSizeSelector(side) {
  gridSizeButtons.forEach((button) => {
    const isSelected = Number(button.dataset.gridSide) === side;
    button.setAttribute("aria-pressed", String(isSelected));
    button.classList.toggle("bg-white/25", isSelected);
    button.classList.toggle("text-white", isSelected);
    button.classList.toggle("border-white/50", isSelected);
  });
}

function moveFocusByArrow(currentIndex, key) {
  const cells = getCells();
  const total = cells.length;
  if (total === 0) return;

  const side = currentGridSide;
  const row = Math.floor(currentIndex / side);
  const col = currentIndex % side;
  let nextIndex = currentIndex;

  switch (key) {
    case "ArrowRight":
      nextIndex = (currentIndex + 1) % total;
      break;
    case "ArrowLeft":
      nextIndex = (currentIndex - 1 + total) % total;
      break;
    case "ArrowDown":
      nextIndex = ((row + 1) % side) * side + col;
      break;
    case "ArrowUp":
      nextIndex = ((row - 1 + side) % side) * side + col;
      break;
    default:
      return;
  }

  cells[nextIndex]?.focus();
}

function cycleCellState(cell) {
  const current = Number(cell.dataset.state);
  const next = current < 1 || current >= MAX_STATE ? 1 : current + 1;
  applyCellState(cell, next);
  updateSynergy();
}

function cancelCohesionReset() {
  if (cohesionResetTimerId !== null) {
    clearTimeout(cohesionResetTimerId);
    cohesionResetTimerId = null;
  }
  isResetting = false;
  gridElement.classList.remove("cohesion-pulse");
}

function showAchievementDialog(kind, elapsedMs, triggers) {
  achievementHeading.textContent = kind;
  achievementGridSize.textContent = `${currentGridSide}×${currentGridSide} (${currentGridSide * currentGridSide} cells)`;
  achievementDuration.textContent = formatDuration(elapsedMs);
  achievementTriggers.textContent = String(triggers);

  if (typeof achievementDialog.showModal === "function" && !achievementDialog.open) {
    achievementDialog.showModal();
  }
}

function triggerCohesionReset(kind) {
  if (isResetting) return;
  isResetting = true;

  const elapsedMs = attemptStartTimeMs === null ? 0 : Date.now() - attemptStartTimeMs;
  const completedTriggers = triggerCount;
  updateLiveStats(elapsedMs);
  stopLiveClock(false);
  attemptStartTimeMs = null;
  triggerCount = 0;

  setStatus(
    `Congratulations! ${kind} achieved in ${formatDuration(elapsedMs)} (${completedTriggers} triggers) — saving...`
  );
  void savePattern({
    achievement: kind,
    durationMs: elapsedMs,
    triggers: completedTriggers,
  });

  gridElement.classList.remove("cohesion-pulse");
  // Force reflow so the pulse animation restarts cleanly if triggered back-to-back.
  void gridElement.offsetWidth;
  gridElement.classList.add("cohesion-pulse");

  cohesionResetTimerId = setTimeout(() => {
    getCells().forEach((cell) => applyCellState(cell, 0));
    gridElement.classList.remove("cohesion-pulse");
    liveStatsElement.classList.add("hidden");
    cohesionResetTimerId = null;
    isResetting = false;
    updateSynergy(false);
    setStatus(`${kind} archived — blank slate.`);
    showAchievementDialog(kind, elapsedMs, completedTriggers);
  }, PULSE_DURATION_MS + BLACKOUT_HOLD_MS);
}

function updateSynergy(checkCohesion = true) {
  const cells = getCells();
  const states = cells.map((cell) => Number(cell.dataset.state));
  const themes = window.NorseSynergy.evaluateGridSynergy(states, getColumnCount());

  cells.forEach((cell, idx) => {
    const theme = themes[idx];
    if (theme) {
      cell.classList.add("synergy");
      cell.style.setProperty("--synergy-color", theme.color);
      cell.style.setProperty("--synergy-glow", theme.glow);
      cell.title = theme.name;
    } else {
      cell.classList.remove("synergy");
      cell.style.removeProperty("--synergy-color");
      cell.style.removeProperty("--synergy-glow");
      cell.removeAttribute("title");
    }
  });

  if (checkCohesion && !isResetting) {
    const cohesion = window.NorseSynergy.detectGridCohesion(states, getColumnCount());
    if (cohesion.achieved) {
      triggerCohesionReset(cohesion.kind);
    }
  }
}

function setReadOnlyMode(readOnly) {
  isReadOnlyPattern = readOnly;
  gridElement.classList.toggle("read-only", readOnly);
  gridElement.setAttribute("aria-readonly", String(readOnly));
}

function buildGrid(side) {
  cancelCohesionReset();
  stopLiveClock(true);
  setReadOnlyMode(false);
  attemptStartTimeMs = null;
  triggerCount = 0;
  currentGridSide = side;
  persistGridSide(side);
  gridElement.style.setProperty("--grid-cols", String(side));
  gridElement.innerHTML = "";
  updateGridSizeSelector(side);

  const totalCells = side * side;
  const fragment = document.createDocumentFragment();

  for (let i = 0; i < totalCells; i++) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.dataset.index = String(i + 1);
    cell.dataset.cellIdx = String(i);
    cell.classList.add("triangle");

    const preview = document.createElement("span");
    preview.classList.add("triangle-preview");
    preview.setAttribute("aria-hidden", "true");
    cell.appendChild(preview);

    const shape = document.createElement("span");
    shape.classList.add("triangle-shape");
    shape.setAttribute("aria-hidden", "true");
    cell.appendChild(shape);

    applyCellState(cell, 0);

    cell.addEventListener("mousemove", (event) => {
      if (isReadOnlyPattern || Number(cell.dataset.state) !== 0) return;
      applyCellPreview(cell, getCornerStateFromPointer(cell, event));
    });

    cell.addEventListener("mouseleave", () => {
      clearCellPreview(cell);
    });

    cell.addEventListener("click", (event) => {
      if (isReadOnlyPattern) {
        setStatus("Completed pattern is read-only. Click Clear to start a new grid.");
        return;
      }
      triggerCount++;
      const current = Number(cell.dataset.state);
      const next =
        current < 1
          ? getInitialStateFromClick(cell, event)
          : current >= MAX_STATE
            ? 1
            : current + 1;
      applyCellState(cell, next);
      updateLiveStats();
      updateSynergy();
    });

    cell.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      if (isReadOnlyPattern) return;
      if (Number(cell.dataset.state) !== 0) {
        triggerCount++;
      }
      applyCellState(cell, 0);
      updateLiveStats();
      updateSynergy();
    });

    cell.addEventListener("keydown", (event) => {
      if (event.key.startsWith("Arrow")) {
        event.preventDefault();
        moveFocusByArrow(i, event.key);
        return;
      }

      if (event.key === " ") {
        event.preventDefault();
        if (isReadOnlyPattern) {
          setStatus("Completed pattern is read-only. Click Clear to start a new grid.");
          return;
        }
        triggerCount++;
        if (event.shiftKey) {
          applyCellState(cell, 0);
          updateSynergy();
        } else {
          cycleCellState(cell);
        }
        updateLiveStats();
        return;
      }

      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        if (isReadOnlyPattern) return;
        if (Number(cell.dataset.state) !== 0) {
          triggerCount++;
        }
        applyCellState(cell, 0);
        updateLiveStats();
        updateSynergy();
      }
    });

    fragment.appendChild(cell);
  }

  gridElement.appendChild(fragment);
  updateSynergy();
}

function getCells() {
  return Array.from(gridElement.querySelectorAll(".triangle"));
}

function serializeGridState() {
  return getCells()
    .map((cell) => cell.dataset.state)
    .join(" ");
}

function applyPatternString(stateString, achievement = null) {
  const tokens = String(stateString).trim().split(/\s+/);
  const patternSide = Math.sqrt(tokens.length);
  if (Number.isInteger(patternSide) && ALLOWED_GRID_SIDES.has(patternSide) && patternSide !== currentGridSide) {
    buildGrid(patternSide);
  }

  const cells = getCells();
  const parsedStates = cells.map((_, idx) => {
    const parsed = Number(tokens[idx]);
    return Number.isNaN(parsed) ? 0 : parsed;
  });

  cells.forEach((cell, idx) => {
    applyCellState(cell, parsedStates[idx]);
  });

  const isCompletedWin =
    Boolean(achievement) ||
    window.NorseSynergy.detectGridCohesion(parsedStates, currentGridSide).achieved;

  stopLiveClock(true);
  attemptStartTimeMs = null;
  triggerCount = 0;
  setReadOnlyMode(isCompletedWin);
  updateSynergy(false);
}

function clearGrid() {
  cancelCohesionReset();
  stopLiveClock(true);
  setReadOnlyMode(false);
  attemptStartTimeMs = null;
  triggerCount = 0;
  getCells().forEach((cell) => applyCellState(cell, 0));
  updateSynergy(false);
  setStatus("Grid cleared.");
}

async function savePattern({ achievement = null, durationMs = null, triggers = null } = {}) {
  const state = serializeGridState();
  const payload = { state };
  if (achievement) payload.achievement = achievement;
  if (typeof durationMs === "number") payload.duration_ms = durationMs;
  if (typeof triggers === "number") payload.triggers = triggers;

  try {
    const response = await fetch(API_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}));
      throw new Error(errBody.error || "Failed to save pattern.");
    }

    if (!achievement) {
      setStatus("Pattern saved.");
    }
    if (!patternListElement.classList.contains("hidden")) {
      await fetchAndRenderPatterns();
    }
  } catch (err) {
    setStatus(err.message, true);
  }
}

async function fetchAndRenderPatterns() {
  const response = await fetch(API_ENDPOINT);
  if (!response.ok) {
    throw new Error("Failed to load saved patterns.");
  }

  const { states } = await response.json();
  patternListElement.innerHTML = "";

  if (!states || states.length === 0) {
    const emptyItem = document.createElement("li");
    emptyItem.className = "p-2 text-base text-white/75";
    emptyItem.textContent = "No saved patterns yet.";
    patternListElement.appendChild(emptyItem);
    return;
  }

  states.forEach((entry) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className =
      "w-full text-left p-2.5 text-base text-white/90 rounded cursor-pointer hover:text-green-300 hover:bg-black/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white transition-colors";

    const compactState = String(entry.state).replace(/\s+/g, "");
    const metaParts = [];
    if (entry.achievement) metaParts.push(entry.achievement);
    if (typeof entry.duration_ms === "number") metaParts.push(formatDuration(entry.duration_ms));
    if (typeof entry.triggers === "number") metaParts.push(`${entry.triggers} triggers`);
    const prefix = metaParts.length > 0 ? `[${metaParts.join(" · ")}] ` : "";

    button.textContent = `${prefix}Pattern: ${compactState} (${entry.date_created})`;
    button.addEventListener("click", () => {
      applyPatternString(entry.state, entry.achievement);
      const label = entry.achievement
        ? `${entry.achievement} (#${entry.id}) — read-only`
        : `pattern #${entry.id}`;
      setStatus(`Loaded ${label}.`);
    });

    item.appendChild(button);
    patternListElement.appendChild(item);
  });
}

async function togglePatterns() {
  const isHidden = patternListElement.classList.contains("hidden");

  if (!isHidden) {
    patternListElement.classList.add("hidden");
    patternListElement.classList.remove("flex");
    togglePatternsButton.setAttribute("aria-expanded", "false");
    return;
  }

  try {
    await fetchAndRenderPatterns();
    patternListElement.classList.remove("hidden");
    patternListElement.classList.add("flex");
    togglePatternsButton.setAttribute("aria-expanded", "true");
  } catch (err) {
    setStatus(err.message, true);
  }
}

buildGrid(getSavedGridSide());
closeAchievementButton.addEventListener("click", () => {
  achievementDialog.close();
  getCells()[0]?.focus();
});
gridSizeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const nextSide = Number(button.dataset.gridSide);
    if (!ALLOWED_GRID_SIDES.has(nextSide) || nextSide === currentGridSide) return;
    buildGrid(nextSide);
    setStatus(`Grid resized to ${nextSide}×${nextSide}.`);
  });
});
saveButton.addEventListener("click", () => {
  if (isReadOnlyPattern) {
    setStatus("Completed pattern is already archived.");
    return;
  }
  void savePattern();
});
togglePatternsButton.addEventListener("click", togglePatterns);
clearButton.addEventListener("click", clearGrid);

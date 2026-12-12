import { detectGridCohesion, evaluateGridSynergy } from "../symmetry/index.js";
import {
  ALLOWED_GRID_SIDES,
  CLICK_SUPPRESS_WINDOW_MS,
  DEFAULT_GRID_SIDE,
  MAX_GRID_SIDE,
  MAX_STATE,
  MIN_GRID_SIDE,
  SHAPE_CLASSES,
  STATE_CLASSES,
} from "./constants.js";
import { persistGridSide } from "./storage.js";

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
  // Keyboard activation (detail === 0 without pointer coordinates) defaults to state 1.
  if (event.detail === 0 && event.clientX === 0 && event.clientY === 0) {
    return 1;
  }
  return getCornerStateFromPointer(cell, event);
}

export function createGridController({
  gridElement,
  gridSizeButtons,
  toggleEraseButton,
  stats,
  onStatus,
  onCohesionAchieved,
}) {
  let currentGridSide = DEFAULT_GRID_SIDE;
  let cohesionResetTimerId = null;
  let isResetting = false;
  let isReadOnlyPattern = false;
  let isEraseMode = false;
  let isPointerDragging = false;
  let suppressNextClick = false;
  let lastPointerActionMs = 0;
  const dragVisitedCells = new Set();

  function getCells() {
    return Array.from(gridElement.querySelectorAll(".triangle"));
  }

  function updateGridSizeSelector(side) {
    gridSizeButtons.forEach((button) => {
      const isSelected = Number(button.dataset.gridSide) === side;
      button.setAttribute("aria-pressed", String(isSelected));
      button.classList.toggle("bg-white/20", isSelected);
      button.classList.toggle("shadow-sm", isSelected);
      button.classList.toggle("text-white", isSelected);
      button.classList.toggle("text-white/75", !isSelected);
    });
  }

  function setReadOnlyMode(readOnly) {
    isReadOnlyPattern = readOnly;
    gridElement.classList.toggle("read-only", readOnly);
    gridElement.setAttribute("aria-readonly", String(readOnly));
  }

  function setEraseMode(enabled) {
    isEraseMode = enabled;
    gridElement.classList.toggle("erase-mode", enabled);
    toggleEraseButton.setAttribute("aria-pressed", String(enabled));
    toggleEraseButton.classList.toggle("bg-red-500/25", enabled);
    toggleEraseButton.classList.toggle("border-red-400/50", enabled);
    toggleEraseButton.classList.toggle("text-red-200", enabled);
    toggleEraseButton.classList.toggle("bg-white/[0.06]", !enabled);
    toggleEraseButton.classList.toggle("border-white/15", !enabled);
    toggleEraseButton.classList.toggle("text-white/90", !enabled);
  }

  function applyCellState(cell, nextState) {
    const normalized =
      Number.isInteger(nextState) && nextState >= 0 && nextState <= MAX_STATE ? nextState : 0;
    if (normalized > 0 && !isReadOnlyPattern) {
      stats.startClock();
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

  function updateSynergy(checkCohesion = true) {
    const cells = getCells();
    const states = cells.map((cell) => Number(cell.dataset.state));
    const themes = evaluateGridSynergy(states, currentGridSide);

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
      const cohesion = detectGridCohesion(states, currentGridSide);
      if (cohesion.achieved) {
        onCohesionAchieved(cohesion.kind);
      }
    }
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

    cells[nextIndex]?.focus({ preventScroll: true });
  }

  function cycleCellState(cell) {
    const current = Number(cell.dataset.state);
    const next = current < 1 || current >= MAX_STATE ? 1 : current + 1;
    applyCellState(cell, next);
    updateSynergy();
  }

  function triggerCellInteraction(cell, event) {
    const current = Number(cell.dataset.state);
    if (isEraseMode) {
      if (current !== 0) {
        stats.incrementTriggers();
        applyCellState(cell, 0);
        stats.updateLiveStats();
        updateSynergy();
      }
      return;
    }

    stats.incrementTriggers();
    const next =
      current < 1
        ? getInitialStateFromClick(cell, event)
        : current >= MAX_STATE
          ? 1
          : current + 1;
    applyCellState(cell, next);
    stats.updateLiveStats();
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

  function scheduleCohesionReset(delayMs, onComplete) {
    if (isResetting) return false;
    isResetting = true;

    gridElement.classList.remove("cohesion-pulse");
    // Force reflow so the pulse animation restarts cleanly if triggered back-to-back.
    void gridElement.offsetWidth;
    gridElement.classList.add("cohesion-pulse");

    cohesionResetTimerId = setTimeout(() => {
      getCells().forEach((cell) => applyCellState(cell, 0));
      gridElement.classList.remove("cohesion-pulse");
      cohesionResetTimerId = null;
      isResetting = false;
      updateSynergy(false);
      onComplete();
    }, delayMs);

    return true;
  }

  function buildGrid(side) {
    cancelCohesionReset();
    stats.stopClock(true);
    setReadOnlyMode(false);
    stats.resetAttempt();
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
        if (isReadOnlyPattern || isEraseMode || Number(cell.dataset.state) !== 0) return;
        applyCellPreview(cell, getCornerStateFromPointer(cell, event));
      });

      cell.addEventListener("mouseleave", () => {
        clearCellPreview(cell);
      });

      cell.addEventListener("pointerdown", (event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        if (isReadOnlyPattern || isResetting) return;

        isPointerDragging = true;
        suppressNextClick = true;
        lastPointerActionMs = performance.now();
        dragVisitedCells.clear();
        dragVisitedCells.add(i);
        triggerCellInteraction(cell, event);
      });

      cell.addEventListener("click", (event) => {
        const isKeyboardClick =
          event.detail === 0 && event.clientX === 0 && event.clientY === 0;
        if (
          !isKeyboardClick &&
          suppressNextClick &&
          performance.now() - lastPointerActionMs < CLICK_SUPPRESS_WINDOW_MS
        ) {
          suppressNextClick = false;
          return;
        }
        suppressNextClick = false;
        if (isReadOnlyPattern) {
          onStatus("Completed pattern is read-only. Click Clear to start a new grid.");
          return;
        }
        if (isResetting) return;
        triggerCellInteraction(cell, event);
      });

      cell.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        if (isReadOnlyPattern || isResetting) return;
        if (Number(cell.dataset.state) !== 0) {
          stats.incrementTriggers();
        }
        applyCellState(cell, 0);
        stats.updateLiveStats();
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
            onStatus("Completed pattern is read-only. Click Clear to start a new grid.");
            return;
          }
          if (isResetting) return;
          stats.incrementTriggers();
          if (event.shiftKey) {
            applyCellState(cell, 0);
            updateSynergy();
          } else {
            cycleCellState(cell);
          }
          stats.updateLiveStats();
          return;
        }

        if (event.key === "Backspace" || event.key === "Delete") {
          event.preventDefault();
          if (isReadOnlyPattern || isResetting) return;
          if (Number(cell.dataset.state) !== 0) {
            stats.incrementTriggers();
          }
          applyCellState(cell, 0);
          stats.updateLiveStats();
          updateSynergy();
        }
      });

      fragment.appendChild(cell);
    }

    gridElement.appendChild(fragment);
    updateSynergy();
  }

  function serializeState() {
    return getCells()
      .map((cell) => cell.dataset.state)
      .join(" ");
  }

  function applyPatternString(stateString, achievement = null) {
    const tokens = String(stateString).trim().split(/\s+/);
    const patternSide = Math.sqrt(tokens.length);
    if (
      Number.isInteger(patternSide) &&
      patternSide >= MIN_GRID_SIDE &&
      patternSide <= MAX_GRID_SIDE &&
      patternSide % 2 === 0 &&
      patternSide !== currentGridSide
    ) {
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
      Boolean(achievement) || detectGridCohesion(parsedStates, currentGridSide).achieved;

    stats.stopClock(true);
    stats.resetAttempt();
    setReadOnlyMode(isCompletedWin);
    updateSynergy(false);
  }

  function focusTopLeftCell() {
    const firstCell = getCells()[0];
    if (!firstCell) return;
    firstCell.classList.add("initial-focus");
    firstCell.focus({ preventScroll: true });
    firstCell.addEventListener(
      "blur",
      () => firstCell.classList.remove("initial-focus"),
      { once: true }
    );
    firstCell.addEventListener(
      "pointerdown",
      () => firstCell.classList.remove("initial-focus"),
      { once: true }
    );
  }

  function clearGrid() {
    cancelCohesionReset();
    stats.stopClock(true);
    setReadOnlyMode(false);
    stats.resetAttempt();
    getCells().forEach((cell) => applyCellState(cell, 0));
    updateSynergy(false);
    onStatus("Grid cleared.");
    focusTopLeftCell();
  }

  function endPointerDrag() {
    if (!isPointerDragging) return;
    isPointerDragging = false;
    lastPointerActionMs = performance.now();
    dragVisitedCells.clear();
  }

  gridElement.addEventListener("dblclick", (event) => {
    event.preventDefault();
  });

  window.addEventListener("pointermove", (event) => {
    if (!isPointerDragging || isReadOnlyPattern || isResetting) return;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const cell = target?.closest?.(".triangle");
    if (!cell || !gridElement.contains(cell)) return;

    const cellIdx = Number(cell.dataset.cellIdx);
    if (dragVisitedCells.has(cellIdx)) return;
    dragVisitedCells.add(cellIdx);
    triggerCellInteraction(cell, event);
  });

  window.addEventListener("pointerup", endPointerDrag);
  window.addEventListener("pointercancel", endPointerDrag);

  gridSizeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const nextSide = Number(button.dataset.gridSide);
      if (!ALLOWED_GRID_SIDES.has(nextSide) || nextSide === currentGridSide) return;
      buildGrid(nextSide);
      onStatus(`Grid resized to ${nextSide}×${nextSide}.`);
    });
  });

  return {
    buildGrid,
    clearGrid,
    applyPatternString,
    serializeState,
    scheduleCohesionReset,
    getCells,
    getCurrentSide: () => currentGridSide,
    isReadOnly: () => isReadOnlyPattern,
    isEraseMode: () => isEraseMode,
    setEraseMode,
  };
}

import { detectGridCohesion, evaluateGridSynergy } from "../symmetry/index.js";
import {
  ALLOWED_GRID_SIDES,
  CLICK_SUPPRESS_WINDOW_MS,
  DEFAULT_GRID_SIDE,
  MAX_GRID_SIDE,
  MAX_STATE,
  MIN_GRID_SIDE,
} from "./constants.js";
import { persistGridSide } from "./storage.js";

const DEFAULT_TRIANGLE_COLOR = "#94a3b8";
const GLOW_SCALE = 0.5;
const GLOW_BLUR_PX = 5;
const PREVIEW_FILL = "rgba(255, 255, 255, 0.45)";

function drawTrianglePath(ctx, state, x, y, size) {
  ctx.beginPath();
  if (state === 1) {
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + size);
    ctx.lineTo(x + size, y);
  } else if (state === 2) {
    ctx.moveTo(x + size, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x + size, y + size);
  } else if (state === 3) {
    ctx.moveTo(x + size, y + size);
    ctx.lineTo(x, y + size);
    ctx.lineTo(x + size, y);
  } else {
    ctx.moveTo(x, y + size);
    ctx.lineTo(x, y);
    ctx.lineTo(x + size, y + size);
  }
  ctx.closePath();
}

function drawPreviewBracket(ctx, state, x, y, size) {
  const inset = size * 0.1;
  const outer = size * 0.48;
  const inner = size * 0.18;

  ctx.beginPath();
  if (state === 1) {
    ctx.moveTo(x + inset, y + inset);
    ctx.lineTo(x + outer, y + inset);
    ctx.lineTo(x + outer, y + inner);
    ctx.lineTo(x + inner, y + inner);
    ctx.lineTo(x + inner, y + outer);
    ctx.lineTo(x + inset, y + outer);
  } else if (state === 2) {
    ctx.moveTo(x + size - inset, y + inset);
    ctx.lineTo(x + size - outer, y + inset);
    ctx.lineTo(x + size - outer, y + inner);
    ctx.lineTo(x + size - inner, y + inner);
    ctx.lineTo(x + size - inner, y + outer);
    ctx.lineTo(x + size - inset, y + outer);
  } else if (state === 3) {
    ctx.moveTo(x + size - inset, y + size - inset);
    ctx.lineTo(x + size - outer, y + size - inset);
    ctx.lineTo(x + size - outer, y + size - inner);
    ctx.lineTo(x + size - inner, y + size - inner);
    ctx.lineTo(x + size - inner, y + size - outer);
    ctx.lineTo(x + size - inset, y + size - outer);
  } else {
    ctx.moveTo(x + inset, y + size - inset);
    ctx.lineTo(x + outer, y + size - inset);
    ctx.lineTo(x + outer, y + size - inner);
    ctx.lineTo(x + inner, y + size - inner);
    ctx.lineTo(x + inner, y + size - outer);
    ctx.lineTo(x + inset, y + size - outer);
  }
  ctx.closePath();
  ctx.fill();
}

function getCornerStateFromLocalOffset(localX, localY, cellSize) {
  const half = cellSize * 0.5;
  const isRight = localX >= half;
  const isBottom = localY >= half;

  if (!isBottom && !isRight) return 1;
  if (!isBottom && isRight) return 2;
  if (isBottom && isRight) return 3;
  return 4;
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

  let cellElements = [];
  let cellStates = [];
  let currentThemes = [];
  let cachedGridRect = null;
  let lastPreviewIdx = -1;
  let lastPreviewState = 0;
  let lastHoveredTitleIdx = -1;
  let renderRafId = null;

  const canvas = document.createElement("canvas");
  canvas.className = "triangle-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const ctx = canvas.getContext("2d");

  const glowCanvas = document.createElement("canvas");
  const glowCtx = glowCanvas.getContext("2d");

  function renderCanvas() {
    renderRafId = null;
    if (!ctx) return;

    const rect = getGridRect();
    const cssWidth = rect.width;
    const cssHeight = rect.height;
    if (cssWidth <= 0 || cssHeight <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const targetWidth = Math.max(1, Math.round(cssWidth * dpr));
    const targetHeight = Math.max(1, Math.round(cssHeight * dpr));

    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const side = currentGridSide;
    const cellSize = cssWidth / side;

    let hasSynergy = false;
    for (let i = 0; i < cellStates.length; i++) {
      if (cellStates[i] > 0 && currentThemes[i]) {
        hasSynergy = true;
        break;
      }
    }

    // Composite all active synergy glows in a single offscreen pass so 256 cells cost O(1) blur.
    if (hasSynergy && glowCtx) {
      const glowW = Math.max(1, Math.round(cssWidth * GLOW_SCALE));
      const glowH = Math.max(1, Math.round(cssHeight * GLOW_SCALE));
      if (glowCanvas.width !== glowW || glowCanvas.height !== glowH) {
        glowCanvas.width = glowW;
        glowCanvas.height = glowH;
      }

      glowCtx.setTransform(GLOW_SCALE, 0, 0, GLOW_SCALE, 0, 0);
      glowCtx.clearRect(0, 0, cssWidth, cssHeight);

      for (let i = 0; i < cellStates.length; i++) {
        const state = cellStates[i];
        const theme = currentThemes[i];
        if (state <= 0 || !theme) continue;

        const col = i % side;
        const row = Math.floor(i / side);
        glowCtx.fillStyle = theme.glow;
        drawTrianglePath(glowCtx, state, col * cellSize, row * cellSize, cellSize);
        glowCtx.fill();
      }

      ctx.save();
      if (typeof ctx.filter === "string") {
        ctx.filter = `blur(${GLOW_BLUR_PX}px)`;
      }
      ctx.drawImage(glowCanvas, 0, 0, cssWidth, cssHeight);
      ctx.restore();
    }

    // Draw crisp foreground triangles.
    for (let i = 0; i < cellStates.length; i++) {
      const state = cellStates[i];
      if (state <= 0) continue;

      const col = i % side;
      const row = Math.floor(i / side);
      ctx.fillStyle = currentThemes[i]?.color || DEFAULT_TRIANGLE_COLOR;
      drawTrianglePath(ctx, state, col * cellSize, row * cellSize, cellSize);
      ctx.fill();
    }

    // Draw hover corner preview when hovering an empty cell.
    if (
      lastPreviewIdx !== -1 &&
      lastPreviewState > 0 &&
      cellStates[lastPreviewIdx] === 0 &&
      !isReadOnlyPattern &&
      !isEraseMode
    ) {
      const col = lastPreviewIdx % side;
      const row = Math.floor(lastPreviewIdx / side);
      ctx.fillStyle = PREVIEW_FILL;
      drawPreviewBracket(ctx, lastPreviewState, col * cellSize, row * cellSize, cellSize);
    }
  }

  function scheduleRender() {
    if (renderRafId !== null) return;
    renderRafId = requestAnimationFrame(renderCanvas);
  }

  function invalidateGridRect() {
    cachedGridRect = null;
  }

  function getGridRect() {
    if (!cachedGridRect) {
      cachedGridRect = gridElement.getBoundingClientRect();
    }
    return cachedGridRect;
  }

  function getPointerGridPosition(event) {
    const rect = getGridRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const cellSize = rect.width / currentGridSide;
    const relX = event.clientX - rect.left;
    const relY = event.clientY - rect.top;
    const col = Math.floor(relX / cellSize);
    const row = Math.floor(relY / cellSize);

    if (col < 0 || col >= currentGridSide || row < 0 || row >= currentGridSide) {
      return null;
    }

    return {
      cellIdx: row * currentGridSide + col,
      localX: relX - col * cellSize,
      localY: relY - row * cellSize,
      cellSize,
    };
  }

  function getInitialStateFromPointer(cellIdx, event) {
    // Keyboard activation (detail === 0 without pointer coordinates) defaults to state 1.
    if (event.detail === 0 && event.clientX === 0 && event.clientY === 0) {
      return 1;
    }

    const rect = getGridRect();
    if (rect.width <= 0) return 1;
    const cellSize = rect.width / currentGridSide;
    const row = Math.floor(cellIdx / currentGridSide);
    const col = cellIdx % currentGridSide;
    const localX = event.clientX - (rect.left + col * cellSize);
    const localY = event.clientY - (rect.top + row * cellSize);
    return getCornerStateFromLocalOffset(localX, localY, cellSize);
  }

  function clearHoveredTitle() {
    if (lastHoveredTitleIdx === -1) return;
    const prevCell = cellElements[lastHoveredTitleIdx];
    if (prevCell) {
      prevCell.removeAttribute("title");
    }
    lastHoveredTitleIdx = -1;
  }

  function updateHoveredTitle(cellIdx) {
    if (lastHoveredTitleIdx !== -1 && lastHoveredTitleIdx !== cellIdx) {
      clearHoveredTitle();
    }
    const cell = cellElements[cellIdx];
    if (!cell) return;
    const theme = currentThemes[cellIdx];
    if (theme) {
      if (cell.title !== theme.name) {
        cell.title = theme.name;
      }
      lastHoveredTitleIdx = cellIdx;
    } else if (lastHoveredTitleIdx === cellIdx) {
      clearHoveredTitle();
    }
  }

  function clearActivePreview() {
    if (lastPreviewIdx === -1) return;
    lastPreviewIdx = -1;
    lastPreviewState = 0;
    scheduleRender();
  }

  function setCellPreview(cellIdx, previewState) {
    if (lastPreviewIdx === cellIdx && lastPreviewState === previewState) return;
    lastPreviewIdx = cellIdx;
    lastPreviewState = previewState;
    scheduleRender();
  }

  function getCells() {
    return cellElements;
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

  function applyCellStateByIndex(idx, nextState) {
    const normalized =
      Number.isInteger(nextState) && nextState >= 0 && nextState <= MAX_STATE ? nextState : 0;
    if (normalized > 0 && !isReadOnlyPattern) {
      stats.startClock();
    }

    if (cellStates[idx] === normalized) return;

    const cell = cellElements[idx];
    cellStates[idx] = normalized;
    cell.dataset.state = String(normalized);

    if (normalized > 0 && lastPreviewIdx === idx) {
      lastPreviewIdx = -1;
      lastPreviewState = 0;
    }

    cell.setAttribute("aria-label", `Triangle cell ${idx + 1}, state ${normalized}`);
  }

  function updateSynergy(checkCohesion = true) {
    currentThemes = evaluateGridSynergy(cellStates, currentGridSide);
    if (lastHoveredTitleIdx !== -1) {
      updateHoveredTitle(lastHoveredTitleIdx);
    }
    scheduleRender();

    if (checkCohesion && !isResetting) {
      const cohesion = detectGridCohesion(cellStates, currentGridSide);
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

  function cycleCellState(cellIdx) {
    const current = cellStates[cellIdx];
    const next = current < 1 || current >= MAX_STATE ? 1 : current + 1;
    applyCellStateByIndex(cellIdx, next);
    updateSynergy();
  }

  function triggerCellInteraction(cellIdx, event) {
    const current = cellStates[cellIdx];
    if (isEraseMode) {
      if (current !== 0) {
        stats.incrementTriggers();
        applyCellStateByIndex(cellIdx, 0);
        stats.updateLiveStats();
        updateSynergy();
      }
      return;
    }

    stats.incrementTriggers();
    const next =
      current < 1
        ? getInitialStateFromPointer(cellIdx, event)
        : current >= MAX_STATE
          ? 1
          : current + 1;
    applyCellStateByIndex(cellIdx, next);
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
      for (let i = 0; i < cellElements.length; i++) {
        applyCellStateByIndex(i, 0);
      }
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
    invalidateGridRect();
    lastPreviewIdx = -1;
    lastPreviewState = 0;
    lastHoveredTitleIdx = -1;

    const totalCells = side * side;
    cellElements = new Array(totalCells);
    cellStates = new Array(totalCells).fill(-1);
    currentThemes = new Array(totalCells).fill(null);

    const fragment = document.createDocumentFragment();

    for (let i = 0; i < totalCells; i++) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.dataset.index = String(i + 1);
      cell.dataset.cellIdx = String(i);
      cell.className = "triangle";

      cellElements[i] = cell;
      applyCellStateByIndex(i, 0);

      fragment.appendChild(cell);
    }

    gridElement.appendChild(canvas);
    gridElement.appendChild(fragment);
    updateSynergy();
  }

  function serializeState() {
    return cellStates.join(" ");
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

    const parsedStates = cellElements.map((_, idx) => {
      const parsed = Number(tokens[idx]);
      return Number.isNaN(parsed) ? 0 : parsed;
    });

    for (let idx = 0; idx < cellElements.length; idx++) {
      applyCellStateByIndex(idx, parsedStates[idx]);
    }

    const isCompletedWin =
      Boolean(achievement) || detectGridCohesion(parsedStates, currentGridSide).achieved;

    stats.stopClock(true);
    stats.resetAttempt();
    setReadOnlyMode(isCompletedWin);
    updateSynergy(false);
  }

  function focusTopLeftCell() {
    const firstCell = cellElements[0];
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
    for (let i = 0; i < cellElements.length; i++) {
      applyCellStateByIndex(i, 0);
    }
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

  gridElement.addEventListener("mousemove", (event) => {
    if (isPointerDragging) return;
    const pos = getPointerGridPosition(event);
    if (!pos) {
      clearActivePreview();
      clearHoveredTitle();
      return;
    }

    if (cellStates[pos.cellIdx] !== 0) {
      clearActivePreview();
      updateHoveredTitle(pos.cellIdx);
      return;
    }

    clearHoveredTitle();
    if (isReadOnlyPattern || isEraseMode) {
      clearActivePreview();
      return;
    }

    setCellPreview(
      pos.cellIdx,
      getCornerStateFromLocalOffset(pos.localX, pos.localY, pos.cellSize)
    );
  });

  gridElement.addEventListener("mouseleave", () => {
    clearActivePreview();
    clearHoveredTitle();
  });

  gridElement.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (isReadOnlyPattern || isResetting) return;
    const cell = event.target?.closest?.(".triangle");
    if (!cell || !gridElement.contains(cell)) return;

    invalidateGridRect();
    const cellIdx = Number(cell.dataset.cellIdx);
    isPointerDragging = true;
    suppressNextClick = true;
    lastPointerActionMs = performance.now();
    dragVisitedCells.clear();
    dragVisitedCells.add(cellIdx);
    triggerCellInteraction(cellIdx, event);
  });

  gridElement.addEventListener("click", (event) => {
    const cell = event.target?.closest?.(".triangle");
    if (!cell || !gridElement.contains(cell)) return;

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
    triggerCellInteraction(Number(cell.dataset.cellIdx), event);
  });

  gridElement.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    if (isReadOnlyPattern || isResetting) return;
    const cell = event.target?.closest?.(".triangle");
    if (!cell || !gridElement.contains(cell)) return;

    const cellIdx = Number(cell.dataset.cellIdx);
    if (cellStates[cellIdx] !== 0) {
      stats.incrementTriggers();
    }
    applyCellStateByIndex(cellIdx, 0);
    stats.updateLiveStats();
    updateSynergy();
  });

  gridElement.addEventListener("keydown", (event) => {
    const cell = event.target?.closest?.(".triangle");
    if (!cell || !gridElement.contains(cell)) return;
    const cellIdx = Number(cell.dataset.cellIdx);

    if (event.key.startsWith("Arrow")) {
      event.preventDefault();
      moveFocusByArrow(cellIdx, event.key);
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
        applyCellStateByIndex(cellIdx, 0);
        updateSynergy();
      } else {
        cycleCellState(cellIdx);
      }
      stats.updateLiveStats();
      return;
    }

    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      if (isReadOnlyPattern || isResetting) return;
      if (cellStates[cellIdx] !== 0) {
        stats.incrementTriggers();
      }
      applyCellStateByIndex(cellIdx, 0);
      stats.updateLiveStats();
      updateSynergy();
    }
  });

  window.addEventListener("pointermove", (event) => {
    if (!isPointerDragging || isReadOnlyPattern || isResetting) return;
    const pos = getPointerGridPosition(event);
    if (!pos || dragVisitedCells.has(pos.cellIdx)) return;
    dragVisitedCells.add(pos.cellIdx);
    triggerCellInteraction(pos.cellIdx, event);
  });

  window.addEventListener("pointerup", endPointerDrag);
  window.addEventListener("pointercancel", endPointerDrag);
  function handleGridResize() {
    invalidateGridRect();
    scheduleRender();
  }

  window.addEventListener("resize", handleGridResize);
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(handleGridResize).observe(gridElement);
  }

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

import { generateSymmetricGrid, SYMMETRY_SPECS, type PointSymmetryKind } from "../symmetry/index.ts";
import {
  createSeedState,
  decodeStateToGrid,
  DEFAULT_MODEL_URL,
  NCA_CHANNELS,
  runNcaStep,
} from "./generator-nca.ts";
import { loadSession } from "./runtime.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const DEFAULT_GRID_SIZE = 16;
const DEFAULT_STEP_INTERVAL_MS = 260;
const DEFAULT_RESEED_AFTER_STEPS = 120;
const SYMMETRY_KINDS = Object.keys(SYMMETRY_SPECS) as PointSymmetryKind[];

export interface ScreensaverOptions {
  gridSize?: number;
  modelUrl?: string;
  stepIntervalMs?: number;
  reseedAfterSteps?: number;
  returnFocusTo?: HTMLElement | null;
  mountTarget?: HTMLElement;
  stepRunner?: (state: Float32Array, gridSize: number, signal: AbortSignal) => Promise<Float32Array | null>;
}

export interface ScreensaverController {
  isOpen: () => boolean;
  open: () => Promise<void>;
  close: () => void;
  destroy: () => void;
}

/**
 * Builds a single combined SVG path string for an N×N grid of 1..4 triangle states.
 */
export function buildMonochromeLatticePath(grid: readonly number[], gridSize: number): string {
  const segments: string[] = [];
  for (let idx = 0; idx < grid.length; idx++) {
    const state = grid[idx];
    if (state < 1 || state > 4) continue;

    const x = idx % gridSize;
    const y = Math.floor(idx / gridSize);

    if (state === 1) segments.push(`M${x} ${y}L${x + 1} ${y}L${x} ${y + 1}Z`);
    else if (state === 2) segments.push(`M${x} ${y}L${x + 1} ${y}L${x + 1} ${y + 1}Z`);
    else if (state === 3) segments.push(`M${x + 1} ${y}L${x + 1} ${y + 1}L${x} ${y + 1}Z`);
    else segments.push(`M${x} ${y}L${x + 1} ${y + 1}L${x} ${y + 1}Z`);
  }
  return segments.join("");
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Creates the standalone full-screen Stage 1 NCA generative screensaver controller.
 */
export function createScreensaver({
  gridSize = DEFAULT_GRID_SIZE,
  modelUrl = DEFAULT_MODEL_URL,
  stepIntervalMs = DEFAULT_STEP_INTERVAL_MS,
  reseedAfterSteps = DEFAULT_RESEED_AFTER_STEPS,
  returnFocusTo = null,
  mountTarget = document.body,
  stepRunner,
}: ScreensaverOptions = {}): ScreensaverController {
  let openState = false;
  let overlayEl: HTMLElement | null = null;
  let pathEl: SVGPathElement | null = null;
  let closeButtonEl: HTMLButtonElement | null = null;
  let previousBodyOverflow: string | null = null;
  let loopAbort: AbortController | null = null;
  let stepTimerId: ReturnType<typeof setTimeout> | null = null;
  let currentData: Float32Array | null = null;
  let stepCount = 0;
  let isPaused = false;
  let fallbackIndex = 0;

  function renderGrid(grid: readonly number[]): void {
    if (!pathEl) return;
    pathEl.setAttribute("d", buildMonochromeLatticePath(grid, gridSize));
  }

  function clearStepTimer(): void {
    if (stepTimerId !== null) {
      clearTimeout(stepTimerId);
      stepTimerId = null;
    }
  }

  function buildOverlay(): void {
    if (overlayEl) return;

    const overlay = document.createElement("div");
    overlay.id = "ml-screensaver-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Generative Pattern Screensaver");
    overlay.className =
      "fixed inset-0 z-50 w-screen h-screen bg-[#05070d] overflow-hidden select-none";

    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${gridSize} ${gridSize}`);
    svg.setAttribute("preserveAspectRatio", "xMidYMid slice");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add("w-full", "h-full", "block", "opacity-80");

    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("fill", "#ffffff");
    svg.appendChild(path);

    const vignette = document.createElement("div");
    vignette.setAttribute("aria-hidden", "true");
    vignette.className = "pointer-events-none fixed inset-0";
    vignette.style.background =
      "radial-gradient(circle at center, transparent 45%, rgba(5, 7, 13, 0.85) 100%)";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.id = "close-ml-screensaver";
    closeBtn.setAttribute("aria-label", "Close screensaver");
    closeBtn.title = "Close screensaver (Esc)";
    closeBtn.className =
      "fixed z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/45 hover:bg-white/15 active:bg-white/20 border border-white/15 text-white/75 hover:text-white backdrop-blur-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/60 transition-colors";
    closeBtn.style.top = "max(1rem, env(safe-area-inset-top))";
    closeBtn.style.right = "max(1rem, env(safe-area-inset-right))";
    closeBtn.innerHTML =
      '<svg class="h-5 w-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 5l10 10M15 5 5 15" /></svg>';

    overlay.append(svg, vignette, closeBtn);
    overlayEl = overlay;
    pathEl = path;
    closeButtonEl = closeBtn;
  }

  function scheduleNextStep(runStepFn: () => Promise<void>): void {
    if (!openState || isPaused || prefersReducedMotion()) return;
    clearStepTimer();
    stepTimerId = setTimeout(() => {
      void runStepFn();
    }, stepIntervalMs);
  }

  async function startEvolutionLoop(signal: AbortSignal): Promise<void> {
    let runOneStep: (state: Float32Array) => Promise<Float32Array | null>;

    if (stepRunner) {
      runOneStep = (state) => stepRunner(state, gridSize, signal);
    } else {
      try {
        const session = await loadSession(modelUrl);
        if (signal.aborted) return;
        const inputName = session.inputNames.includes("state")
          ? "state"
          : session.inputNames[0];
        if (!inputName) {
          throw new Error(`ONNX model at ${modelUrl} exposes no input tensors.`);
        }
        const dims = [1, NCA_CHANNELS, gridSize, gridSize] as const;
        runOneStep = (state) => runNcaStep(session, inputName, modelUrl, state, dims, signal);
      } catch {
        // Fallback to calm symmetric patterns if ONNX runtime/weights are unavailable.
        runOneStep = async () => {
          const kind = SYMMETRY_KINDS[fallbackIndex % SYMMETRY_KINDS.length];
          fallbackIndex++;
          renderGrid(generateSymmetricGrid(kind, gridSize));
          return null;
        };
      }
    }

    const tick = async (): Promise<void> => {
      if (!openState || signal.aborted || isPaused || !currentData) return;

      try {
        if (stepCount >= reseedAfterSteps) {
          currentData = createSeedState(gridSize, "random");
          stepCount = 0;
        }
        const nextData = await runOneStep(currentData);
        if (!openState || signal.aborted) return;

        if (nextData) {
          currentData = nextData;
          stepCount++;
          renderGrid(decodeStateToGrid(currentData, gridSize));
        }
      } catch {
        if (!openState || signal.aborted) return;
      }

      scheduleNextStep(tick);
    };

    if (prefersReducedMotion()) {
      return;
    }

    scheduleNextStep(tick);
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (event.key === "Escape" && openState) {
      event.preventDefault();
      close();
    }
  }

  function handleVisibilityChange(): void {
    if (!openState) return;
    isPaused = document.hidden;
    if (isPaused) {
      clearStepTimer();
    } else if (loopAbort && !loopAbort.signal.aborted) {
      void startEvolutionLoop(loopAbort.signal);
    }
  }

  function close(): void {
    if (!openState) return;
    openState = false;
    isPaused = false;
    clearStepTimer();

    if (loopAbort) {
      loopAbort.abort();
      loopAbort = null;
    }

    document.removeEventListener("keydown", handleKeyDown);
    document.removeEventListener("visibilitychange", handleVisibilityChange);

    if (overlayEl && overlayEl.parentElement) {
      overlayEl.parentElement.removeChild(overlayEl);
    }
    overlayEl = null;
    pathEl = null;
    closeButtonEl = null;
    currentData = null;

    if (previousBodyOverflow !== null) {
      document.body.style.overflow = previousBodyOverflow;
      previousBodyOverflow = null;
    }

    returnFocusTo?.focus();
  }

  async function open(): Promise<void> {
    if (openState) return;
    openState = true;
    isPaused = document.hidden;
    stepCount = 0;

    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    buildOverlay();
    if (overlayEl && !overlayEl.parentElement) {
      mountTarget.appendChild(overlayEl);
    }

    currentData = createSeedState(gridSize, "random");
    renderGrid(decodeStateToGrid(currentData, gridSize));

    const abort = new AbortController();
    loopAbort = abort;

    closeButtonEl?.addEventListener("click", close, { signal: abort.signal });
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    closeButtonEl?.focus();

    if (!isPaused) {
      await startEvolutionLoop(abort.signal);
    }
  }

  function destroy(): void {
    close();
  }

  return {
    isOpen: () => openState,
    open,
    close,
    destroy,
  };
}

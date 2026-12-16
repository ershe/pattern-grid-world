import { submitMlFeedbackRequest, type MlFeedbackPayload } from "../app/api.ts";
import { SYMMETRY_SPECS, generateSymmetricGrid, type PointSymmetryKind } from "../symmetry/index.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const NCA_STEPS = 24;
const SYMMETRY_KINDS = Object.keys(SYMMETRY_SPECS) as PointSymmetryKind[];
const ODD_GRID_KINDS = SYMMETRY_KINDS.filter((k) => /(diag|rmd|rad)/i.test(String(k)));

export type CandidatePairGenerator = (gridSize: number) => Promise<[number[], number[]]>;

export interface MlArenaOptions {
  dialog: HTMLDialogElement;
  openButton: HTMLButtonElement;
  closeButton: HTMLButtonElement;
  candidateAButton: HTMLButtonElement;
  candidateBButton: HTMLButtonElement;
  candidateAContainer: HTMLElement;
  candidateBContainer: HTMLElement;
  skipButton: HTMLButtonElement;
  counterElement: HTMLElement;
  sizeBadgeElement?: HTMLElement | null;
  statusElement?: HTMLElement | null;
  secretSizesContainer?: HTMLElement | null;
  secretSizeButtons?: readonly HTMLButtonElement[];
  secretToggleTrigger?: HTMLElement | null;
  getGridSize: () => number;
  onStatus?: (message: string, isError?: boolean) => void;
  submitFeedback?: (payload: MlFeedbackPayload) => Promise<unknown>;
  generatePair?: CandidatePairGenerator;
}

export interface MlArenaController {
  open: () => Promise<void>;
  close: () => void;
  nextPair: () => Promise<void>;
  vote: (winner: "A" | "B") => void;
  getRatedCount: () => number;
  destroy: () => void;
}

function arraysEqual(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function fallbackCandidate(gridSize: number, seed: number): number[] {
  let state = (seed >>> 0) || 1;
  const rng = (): number => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };

  const eligibleKinds =
    gridSize % 2 !== 0 && ODD_GRID_KINDS.length > 0 ? ODD_GRID_KINDS : SYMMETRY_KINDS;
  const kind = eligibleKinds[Math.floor(rng() * eligibleKinds.length)];

  // Symmetry generator emits 1..4; Stage 1 ML schema expects 0..3.
  return generateSymmetricGrid(kind, gridSize, rng).map((cell) =>
    Math.max(0, Math.min(3, cell - 1))
  );
}

export interface PairGeneratorOptions {
  runNca?: (gridSize: number, variant: number) => Promise<number[]>;
}

/**
 * Creates a Stage 1 candidate generator that uses stage1_nca.onnx via growPattern when available,
 * falling back to seeded symmetric grids if ONNX runtime/weights are unavailable or collapsed.
 */
export function createDefaultPairGenerator(
  onFallback?: (reason: string) => void,
  options?: PairGeneratorOptions,
): CandidatePairGenerator {
  let seedCounter = Math.floor(Math.random() * 0xffffffff) >>> 0;
  let ncaModulePromise: Promise<typeof import("./generator-nca.ts")> | null = null;
  let useFallback = false;
  let warnedCollapse = false;

  async function runModel(gridSize: number, variant: number): Promise<number[]> {
    if (useFallback) {
      return fallbackCandidate(gridSize, variant * 2654435761 + gridSize * 97);
    }

    try {
      if (options?.runNca) {
        return await options.runNca(gridSize, variant);
      }
      if (!ncaModulePromise) {
        ncaModulePromise = import("./generator-nca.ts");
      }
      const { growPattern } = await ncaModulePromise;
      const { grid } = await growPattern({
        gridSize,
        steps: NCA_STEPS,
        seedMode: "random",
        stepDelayMs: 0,
      });
      // Map app 1..4 states back to 0..3 for Stage 1 ML schema.
      return grid.map((cell) => Math.max(0, Math.min(3, cell - 1)));
    } catch {
      useFallback = true;
      onFallback?.("ML model unavailable — using symmetry fallback.");
      return fallbackCandidate(gridSize, variant * 2654435761 + gridSize * 97);
    }
  }

  return async (gridSize: number): Promise<[number[], number[]]> => {
    const seedA = ++seedCounter;
    let seedB = ++seedCounter;

    let candidateA = await runModel(gridSize, seedA);
    let candidateB = await runModel(gridSize, seedB);

    let attempts = 0;
    while (arraysEqual(candidateA, candidateB) && attempts < 5) {
      seedB = ++seedCounter;
      candidateB = await runModel(gridSize, seedB);
      attempts++;
    }

    if (arraysEqual(candidateA, candidateB)) {
      if (!warnedCollapse) {
        warnedCollapse = true;
        console.warn(
          "[ml/arena] ONNX model collapsed across seeds; falling back to procedural symmetry for both candidates.",
        );
      }
      const fallbackSeedA = ++seedCounter;
      candidateA = fallbackCandidate(gridSize, fallbackSeedA * 2654435761 + gridSize * 97);
      let fallbackAttempts = 0;
      do {
        seedB = ++seedCounter;
        candidateB = fallbackCandidate(gridSize, seedB * 2654435761 + gridSize * 97);
        fallbackAttempts++;
      } while (arraysEqual(candidateA, candidateB) && fallbackAttempts < 8);
    }

    return [candidateA, candidateB];
  };
}

/**
 * Renders a Stage 1 candidate (0..3 flat array) as pure white triangles on a dark background
 * using a single SVG <path> element for minimal DOM overhead.
 */
export function renderMonochromeGridSvg(
  candidate: readonly number[],
  gridSize: number
): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${gridSize} ${gridSize}`);
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("w-full", "h-full", "block", "bg-[#05070d]");

  const segments: string[] = [];
  for (let idx = 0; idx < candidate.length; idx++) {
    const orient = candidate[idx];
    if (orient < 0 || orient > 3) continue;

    const x = idx % gridSize;
    const y = Math.floor(idx / gridSize);

    if (orient === 0) segments.push(`M${x} ${y}L${x} ${y + 1}L${x + 1} ${y}Z`);
    else if (orient === 1) segments.push(`M${x + 1} ${y}L${x} ${y}L${x + 1} ${y + 1}Z`);
    else if (orient === 2) segments.push(`M${x + 1} ${y + 1}L${x} ${y + 1}L${x + 1} ${y}Z`);
    else segments.push(`M${x} ${y + 1}L${x} ${y}L${x + 1} ${y + 1}Z`);
  }

  if (segments.length > 0) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", segments.join(""));
    path.setAttribute("fill", "#ffffff");
    path.setAttribute("stroke", "#ffffff");
    path.setAttribute("stroke-width", "0.02");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
  }

  return svg;
}

/**
 * Creates the frictionless Stage 1 Monochrome A/B Arena controller.
 */
export function createMlArena({
  dialog,
  openButton,
  closeButton,
  candidateAButton,
  candidateBButton,
  candidateAContainer,
  candidateBContainer,
  skipButton,
  counterElement,
  sizeBadgeElement = null,
  statusElement = null,
  secretSizesContainer = null,
  secretSizeButtons = [],
  secretToggleTrigger = null,
  getGridSize,
  onStatus,
  submitFeedback = submitMlFeedbackRequest,
  generatePair,
}: MlArenaOptions): MlArenaController {
  function setArenaStatus(message: string, isError = false): void {
    if (statusElement) {
      statusElement.textContent = message;
      statusElement.classList.remove("text-red-400", "text-white/55");
      statusElement.classList.add(isError ? "text-red-400" : "text-white/55");
      if (!dialog.open && message) {
        onStatus?.(message, isError);
      }
      return;
    }
    if (message) {
      onStatus?.(message, isError);
    }
  }

  const pairGenerator =
    generatePair ?? createDefaultPairGenerator((msg) => setArenaStatus(msg, false));
  const listenerAbort = new AbortController();

  let overrideGridSize: number | null = null;
  let currentGridSize = getGridSize();
  let currentA: number[] = [];
  let currentB: number[] = [];
  let ratedCount = 0;
  let pairGenerationId = 0;
  let isLoading = false;

  function resolveActiveGridSize(): number {
    return overrideGridSize ?? getGridSize();
  }

  function updateDialogScale(gridSize: number): void {
    if (sizeBadgeElement) {
      sizeBadgeElement.textContent = `${gridSize}×${gridSize}`;
    }
    dialog.classList.remove("max-w-2xl", "max-w-4xl", "max-w-6xl");
    if (gridSize >= 64) {
      dialog.classList.add("max-w-6xl");
    } else if (gridSize >= 24) {
      dialog.classList.add("max-w-4xl");
    } else {
      dialog.classList.add("max-w-2xl");
    }
  }

  function updateSecretSizeButtons(): void {
    for (const button of secretSizeButtons) {
      const rawSize = button.dataset.mlGridSize ?? "";
      const buttonSize = rawSize === "" ? null : Number(rawSize);
      const isSelected = buttonSize === overrideGridSize;
      button.setAttribute("aria-pressed", String(isSelected));
      button.classList.toggle("bg-white/[0.14]", isSelected);
      button.classList.toggle("text-white", isSelected);
      button.classList.toggle("text-white/65", !isSelected);
    }
  }

  function toggleSecretSizes(): void {
    if (!secretSizesContainer) return;
    const isHidden = secretSizesContainer.classList.contains("hidden");
    secretSizesContainer.classList.toggle("hidden", !isHidden);
    secretSizesContainer.classList.toggle("flex", isHidden);
  }

  function setSecretGridSize(nextSize: number | null): void {
    if (nextSize === overrideGridSize) return;
    overrideGridSize = nextSize;
    updateSecretSizeButtons();
    if (dialog.open || dialog.hasAttribute("open")) {
      void nextPair();
    }
  }

  function setLoading(loading: boolean): void {
    isLoading = loading;
    candidateAButton.disabled = loading;
    candidateBButton.disabled = loading;
    skipButton.disabled = loading;
    dialog.setAttribute("aria-busy", String(loading));
  }

  function updateCounter(): void {
    counterElement.textContent = `${ratedCount} rated`;
  }

  function renderCurrentPair(): void {
    updateDialogScale(currentGridSize);
    candidateAContainer.replaceChildren(renderMonochromeGridSvg(currentA, currentGridSize));
    candidateBContainer.replaceChildren(renderMonochromeGridSvg(currentB, currentGridSize));
  }

  async function nextPair(): Promise<void> {
    const requestId = ++pairGenerationId;
    setLoading(true);

    try {
      const size = resolveActiveGridSize();
      const [a, b] = await pairGenerator(size);
      if (requestId !== pairGenerationId) return;

      currentGridSize = size;
      currentA = a;
      currentB = b;
      renderCurrentPair();
    } catch (err: unknown) {
      if (requestId !== pairGenerationId) return;
      const msg = err instanceof Error ? err.message : "Failed to generate candidate pair.";
      setArenaStatus(msg, true);
    } finally {
      if (requestId === pairGenerationId) {
        setLoading(false);
      }
    }
  }

  function vote(winner: "A" | "B"): void {
    if (isLoading || currentA.length === 0 || currentB.length === 0) return;

    const payload: MlFeedbackPayload = {
      stage: 1,
      gridSize: currentGridSize,
      candidateA: [...currentA],
      candidateB: [...currentB],
      winner,
    };

    // Clear immediately so rapid clicks/keys cannot double-submit the same pair.
    currentA = [];
    currentB = [];
    ratedCount++;
    updateCounter();
    void nextPair();

    void submitFeedback(payload).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : "Failed to submit ML feedback.";
      setArenaStatus(msg, true);
    });
  }

  async function open(): Promise<void> {
    setArenaStatus("");
    updateCounter();
    updateDialogScale(resolveActiveGridSize());
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "true");
    }
    await nextPair();
  }

  function close(): void {
    pairGenerationId++; // Cancel any in-flight pair render
    if (typeof dialog.close === "function") {
      if (dialog.open) dialog.close();
    } else {
      dialog.removeAttribute("open");
    }
  }

  function destroy(): void {
    close();
    listenerAbort.abort();
  }

  const { signal } = listenerAbort;

  openButton.addEventListener("click", () => {
    void open();
  }, { signal });
  closeButton.addEventListener("click", close, { signal });
  candidateAButton.addEventListener("click", () => vote("A"), { signal });
  candidateBButton.addEventListener("click", () => vote("B"), { signal });
  skipButton.addEventListener("click", () => {
    if (!isLoading) void nextPair();
  }, { signal });

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  }, { signal });

  dialog.addEventListener("keydown", (event) => {
    if (event.repeat) return;
    if (event.shiftKey && event.key.toLowerCase() === "m") {
      event.preventDefault();
      toggleSecretSizes();
      return;
    }
    if (isLoading) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      vote("A");
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      vote("B");
    }
  }, { signal });

  secretToggleTrigger?.addEventListener("dblclick", toggleSecretSizes, { signal });

  for (const button of secretSizeButtons) {
    button.addEventListener("click", () => {
      const rawSize = button.dataset.mlGridSize ?? "";
      const nextSize = rawSize === "" ? null : Number(rawSize);
      if (nextSize !== null && (!Number.isInteger(nextSize) || nextSize < 4)) return;
      setSecretGridSize(nextSize);
    }, { signal });
  }

  return {
    open,
    close,
    nextPair,
    vote,
    getRatedCount: () => ratedCount,
    destroy,
  };
}
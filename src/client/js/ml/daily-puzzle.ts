import {
  ANTI_DIAG_STATES,
  CELL_STATES,
  MAIN_DIAG_STATES,
  SYMMETRY_SPECS,
  detectGridCohesion,
  generateSymmetricGrid,
  isTransformInvariant,
  propagateOrbit,
  type ActiveCellState,
  type PointSymmetryKind,
  type SymmetryKind,
} from "../symmetry/index.ts";
import {
  createSeedState,
  decodeStateToGrid,
  DEFAULT_MODEL_URL,
  NCA_CHANNELS,
  runNcaStep,
} from "./generator-nca.ts";
import { loadSession } from "./runtime.ts";

export type PuzzleMode = "daily" | "infinite";
export type PuzzleMaskMode = "missing-tiles" | "scrambled-quadrant";

export interface GeneratePuzzleOptions {
  mode: PuzzleMode;
  gridSize: number;
  maskMode?: PuzzleMaskMode;
  date?: Date;
  seed?: number;
  modelUrl?: string;
  maxNcaAttempts?: number;
  ncaSteps?: number;
  ncaStepRunner?: (
    state: Float32Array,
    gridSize: number,
  ) => Promise<Float32Array | null>;
}

export interface GeneratedPuzzle {
  id: string;
  mode: PuzzleMode;
  utcDateKey: string;
  gridSize: number;
  maskMode: PuzzleMaskMode;
  targetSymmetry: SymmetryKind;
  solution: number[];
  initialStates: number[];
  lockedMask: boolean[];
  usedFallback: boolean;
}

const DAILY_SEED_NAMESPACE = "pattern-grid-world:daily-v1";
const DEFAULT_MAX_NCA_ATTEMPTS = 8;
const DEFAULT_NCA_STEPS = 24;
const EVEN_SYMMETRY_KINDS = Object.keys(SYMMETRY_SPECS) as PointSymmetryKind[];
const ODD_SYMMETRY_KINDS: readonly PointSymmetryKind[] = [
  "Diagonal Symmetry",
  "Anti-Diagonal Symmetry",
];

/**
 * Formats a Date into a UTC calendar key ("YYYY-MM-DD").
 */
export function getUtcDateKey(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Computes a deterministic 32-bit FNV-1a hash for daily challenge seeding.
 */
export function computeDailySeed(utcDateKey: string, gridSize: number): number {
  const input = `${DAILY_SEED_NAMESPACE}:${utcDateKey}:${gridSize}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0 || 1;
}

/**
 * Mulberry32 deterministic PRNG returning values in [0, 1).
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

function shuffleWithRng(items: number[], rng: () => number): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
}

function verifyGridSymmetry(grid: readonly number[], gridSize: number): SymmetryKind | null {
  if (gridSize % 2 === 0) {
    const result = detectGridCohesion(grid, gridSize);
    return result.achieved ? result.kind : null;
  }
  if (grid.some((s) => s < 1 || s > 4)) return null;
  if (isTransformInvariant(grid, gridSize, "RMD")) return "Diagonal Symmetry";
  if (isTransformInvariant(grid, gridSize, "RAD")) return "Anti-Diagonal Symmetry";
  return null;
}

function generateOddSymmetricGrid(
  kind: PointSymmetryKind,
  n: number,
  rng: () => number,
): number[] {
  const spec = SYMMETRY_SPECS[kind];
  const grid = new Array<number>(n * n).fill(0);

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!spec.inDomain(r, c, n)) continue;
      let choices: readonly ActiveCellState[] = CELL_STATES;
      if (spec.hasMainDiag && r === c) choices = MAIN_DIAG_STATES;
      else if (spec.hasAntiDiag && r + c === n - 1) choices = ANTI_DIAG_STATES;
      const picked = choices[Math.floor(rng() * choices.length) % choices.length];
      propagateOrbit(grid, r, c, picked, n, spec.generators);
    }
  }

  if (new Set(grid).size <= 1 && grid.length > 1) {
    const alt: ActiveCellState = grid[0] === 2 ? 4 : 2;
    propagateOrbit(grid, 0, 1, alt, n, spec.generators);
  }
  return grid;
}

async function discoverVerifiedSolution(
  gridSize: number,
  rng: () => number,
  modelUrl: string,
  maxNcaAttempts: number,
  ncaSteps: number,
  ncaStepRunner?: GeneratePuzzleOptions["ncaStepRunner"],
): Promise<{ solution: number[]; targetSymmetry: SymmetryKind; usedFallback: boolean }> {
  try {
    let runStep: (state: Float32Array) => Promise<Float32Array | null>;
    if (ncaStepRunner) {
      runStep = (state) => ncaStepRunner(state, gridSize);
    } else {
      const session = await loadSession(modelUrl);
      const inputName = session.inputNames.includes("state")
        ? "state"
        : session.inputNames[0];
      if (!inputName) {
        throw new Error(`ONNX model at ${modelUrl} exposes no input tensors.`);
      }
      const dims = [1, NCA_CHANNELS, gridSize, gridSize] as const;
      runStep = (state) => runNcaStep(session, inputName, modelUrl, state, dims);
    }

    for (let attempt = 0; attempt < maxNcaAttempts; attempt++) {
      let stateData = createSeedState(gridSize, "random", rng);
      for (let step = 0; step < ncaSteps; step++) {
        const nextData = await runStep(stateData);
        if (!nextData) break;
        stateData = nextData;
      }
      const candidate = decodeStateToGrid(stateData, gridSize);
      const kind = verifyGridSymmetry(candidate, gridSize);
      if (kind) {
        return { solution: candidate, targetSymmetry: kind, usedFallback: false };
      }
    }
  } catch {
    // Fall through to deterministic procedural symmetry generator.
  }

  const eligibleKinds = gridSize % 2 !== 0 ? ODD_SYMMETRY_KINDS : EVEN_SYMMETRY_KINDS;
  const pickedKind = eligibleKinds[Math.floor(rng() * eligibleKinds.length) % eligibleKinds.length];
  const fallbackGrid =
    gridSize % 2 !== 0
      ? generateOddSymmetricGrid(pickedKind, gridSize, rng)
      : generateSymmetricGrid(pickedKind, gridSize, rng);

  const verifiedKind = verifyGridSymmetry(fallbackGrid, gridSize) ?? pickedKind;
  return { solution: fallbackGrid, targetSymmetry: verifiedKind, usedFallback: true };
}

function buildMissingTilesMask(
  solution: readonly number[],
  gridSize: number,
  targetSymmetry: SymmetryKind,
  rng: () => number,
): { initialStates: number[]; lockedMask: boolean[] } {
  const total = solution.length;
  const minCleared = Math.ceil(total * 0.4);
  const maxCleared = Math.floor(total * 0.6);
  const desiredCleared = Math.min(
    maxCleared,
    Math.max(minCleared, Math.round(total * (0.45 + rng() * 0.1))),
  );

  const lockedMask = new Array<boolean>(total).fill(true);
  const indices = Array.from({ length: total }, (_, idx) => idx);
  shuffleWithRng(indices, rng);

  const spec = SYMMETRY_SPECS[targetSymmetry as PointSymmetryKind];
  if (spec) {
    // Orbit-clue guardrail: assign each cell an orbit key and keep >= 1 locked clue per orbit.
    const orbitRemaining = new Map<number, number>();
    const cellOrbit = new Int32Array(total);
    let nextOrbitId = 1;

    for (let i = 0; i < total; i++) {
      if (cellOrbit[i] !== 0) continue;
      const r = Math.floor(i / gridSize);
      const c = i % gridSize;
      const orbitProbe = new Array<number>(total).fill(0);
      propagateOrbit(orbitProbe, r, c, 1, gridSize, spec.generators);
      let count = 0;
      for (let j = 0; j < total; j++) {
        if (orbitProbe[j] !== 0) {
          cellOrbit[j] = nextOrbitId;
          count++;
        }
      }
      orbitRemaining.set(nextOrbitId, count);
      nextOrbitId++;
    }

    let cleared = 0;
    for (const idx of indices) {
      if (cleared >= desiredCleared) break;
      const orbitId = cellOrbit[idx];
      const remaining = orbitRemaining.get(orbitId) ?? 1;
      if (remaining <= 1) continue;
      lockedMask[idx] = false;
      orbitRemaining.set(orbitId, remaining - 1);
      cleared++;
    }

    // Top up to minCleared if orbit constraints kept cleared count below 40%.
    if (cleared < minCleared) {
      for (const idx of indices) {
        if (cleared >= minCleared) break;
        if (!lockedMask[idx]) continue;
        lockedMask[idx] = false;
        cleared++;
      }
    }
  } else {
    for (let i = 0; i < desiredCleared; i++) {
      lockedMask[indices[i]] = false;
    }
  }

  const initialStates = solution.map((val, idx) => (lockedMask[idx] ? val : 0));
  return { initialStates, lockedMask };
}

function buildScrambledQuadrantMask(
  solution: readonly number[],
  gridSize: number,
  rng: () => number,
): { initialStates: number[]; lockedMask: boolean[] } {
  const halfR = Math.floor(gridSize / 2);
  const halfC = Math.floor(gridSize / 2);
  const quad = Math.floor(rng() * 4); // 0=TL, 1=TR, 2=BL, 3=BR

  const rowStart = quad < 2 ? 0 : halfR;
  const rowEnd = quad < 2 ? halfR : gridSize;
  const colStart = quad % 2 === 0 ? 0 : halfC;
  const colEnd = quad % 2 === 0 ? halfC : gridSize;

  const lockedMask = new Array<boolean>(solution.length).fill(true);
  const initialStates = [...solution];

  for (let r = rowStart; r < rowEnd; r++) {
    for (let c = colStart; c < colEnd; c++) {
      const idx = r * gridSize + c;
      lockedMask[idx] = false;
      const shift = 1 + Math.floor(rng() * 3); // 1..3 steps guaranteed out of place
      initialStates[idx] = ((solution[idx] - 1 + shift) % 4) + 1;
    }
  }

  return { initialStates, lockedMask };
}

/**
 * Generates a mathematically verified Daily Challenge or Infinite Mode puzzle.
 */
export async function generatePuzzle({
  mode,
  gridSize,
  maskMode = "missing-tiles",
  date = new Date(),
  seed,
  modelUrl = DEFAULT_MODEL_URL,
  maxNcaAttempts = DEFAULT_MAX_NCA_ATTEMPTS,
  ncaSteps = DEFAULT_NCA_STEPS,
  ncaStepRunner,
}: GeneratePuzzleOptions): Promise<GeneratedPuzzle> {
  if (!Number.isInteger(gridSize) || gridSize < 4) {
    throw new RangeError(`gridSize must be an integer >= 4 (received ${gridSize}).`);
  }

  const utcDateKey = getUtcDateKey(date);
  const resolvedSeed =
    typeof seed === "number"
      ? seed >>> 0 || 1
      : mode === "daily"
        ? computeDailySeed(utcDateKey, gridSize)
        : (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;

  const rng = createSeededRng(resolvedSeed);
  const { solution, targetSymmetry, usedFallback } = await discoverVerifiedSolution(
    gridSize,
    rng,
    modelUrl,
    maxNcaAttempts,
    ncaSteps,
    ncaStepRunner,
  );

  const { initialStates, lockedMask } =
    maskMode === "scrambled-quadrant"
      ? buildScrambledQuadrantMask(solution, gridSize, rng)
      : buildMissingTilesMask(solution, gridSize, targetSymmetry, rng);

  const id =
    mode === "daily"
      ? `daily:${utcDateKey}:${gridSize}:${maskMode}`
      : `infinite:${resolvedSeed}:${gridSize}:${maskMode}`;

  return {
    id,
    mode,
    utcDateKey,
    gridSize,
    maskMode,
    targetSymmetry,
    solution,
    initialStates,
    lockedMask,
    usedFallback,
  };
}

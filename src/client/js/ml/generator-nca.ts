import { createFloatTensor, loadSession, type OrtInferenceSession } from "./runtime.ts";

export const DEFAULT_MODEL_URL = "/models/stage1_nca.onnx";
export const NCA_CHANNELS = 16;
const CHANNELS = NCA_CHANNELS;
const BASE_IMPULSE_CHANNELS = 12;
const CENTER_STYLE_VECTOR = [0.5, -0.5, 0.5, -0.5] as const;
const DEFAULT_NOISE_SCALE = 0.35;

export type SeedMode = "center" | "random";

export interface GrowPatternOptions {
  gridSize?: number;
  steps?: number;
  modelUrl?: string;
  seedMode?: SeedMode;
  noiseScale?: number;
  rng?: () => number;
  stepDelayMs?: number;
  onStep?: ((grid: number[], step: number, totalSteps: number) => void) | null;
  signal?: AbortSignal | null;
}

export interface GrowPatternResult {
  grid: number[];
  aborted: boolean;
}

function assertValidGridSize(gridSize: number): void {
  if (!Number.isInteger(gridSize) || gridSize < 1) {
    throw new RangeError(`gridSize must be a positive integer (received ${gridSize}).`);
  }
}

function assertValidNoiseScale(noiseScale: number): void {
  if (!Number.isFinite(noiseScale) || noiseScale < 0) {
    throw new RangeError(`noiseScale must be a finite non-negative number (received ${noiseScale}).`);
  }
}

/**
 * Builds the initial [1, 16, N, N] Float32Array seed tensor.
 * Channels 0..11 hold the center 2x2 spatial impulse (1.0), and channels 12..15
 * hold a 4-element latent style vector z:
 * - 'center': fixed deterministic style vector [0.5, -0.5, 0.5, -0.5]
 * - 'random': 4 independent values sampled in [-1, 1] via rng
 */
export function createSeedState(
  gridSize: number,
  seedMode: SeedMode = "center",
  rng: () => number = Math.random,
  noiseScale = DEFAULT_NOISE_SCALE,
): Float32Array {
  assertValidGridSize(gridSize);
  assertValidNoiseScale(noiseScale);

  const area = gridSize * gridSize;
  const data = new Float32Array(CHANNELS * area);
  const mid = Math.floor(gridSize / 2);

  const styleVector: readonly number[] =
    seedMode === "random"
      ? [rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1]
      : CENTER_STYLE_VECTOR;

  for (let c = 0; c < CHANNELS; c++) {
    const channelOffset = c * area;
    const value =
      c < BASE_IMPULSE_CHANNELS
        ? 1.0
        : styleVector[c - BASE_IMPULSE_CHANNELS] ?? 0.0;
    for (let r = mid - 1; r <= mid; r++) {
      for (let col = mid - 1; col <= mid; col++) {
        if (r >= 0 && r < gridSize && col >= 0 && col < gridSize) {
          data[channelOffset + r * gridSize + col] = value;
        }
      }
    }
  }

  return data;
}

/**
 * Decodes channels 0..3 of the [1, 16, N, N] tensor into a flat array of
 * app triangle states: 1 (TL), 2 (TR), 3 (BR), 4 (BL).
 */
export function decodeStateToGrid(stateData: Float32Array, gridSize: number): number[] {
  assertValidGridSize(gridSize);

  const area = gridSize * gridSize;
  if (stateData.length < 4 * area) {
    throw new RangeError(
      `Expected at least ${4 * area} float values for ${gridSize}x${gridSize} grid, got ${stateData.length}.`,
    );
  }

  const grid = new Array<number>(area);

  for (let i = 0; i < area; i++) {
    let bestClass = 0;
    let bestVal = stateData[i]; // channel 0

    for (let c = 1; c < 4; c++) {
      const val = stateData[c * area + i];
      if (val > bestVal) {
        bestVal = val;
        bestClass = c;
      }
    }

    grid[i] = bestClass + 1; // Map 0..3 -> 1..4 for grid.ts / symmetry engine
  }

  return grid;
}

function waitForDelay(delayMs: number, signal?: AbortSignal | null): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timerId);
      resolve(false);
    };
    const timerId = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, delayMs);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function runNcaStep(
  session: OrtInferenceSession,
  inputName: string,
  modelUrl: string,
  currentData: Float32Array,
  dims: readonly number[],
  signal?: AbortSignal | null,
): Promise<Float32Array | null> {
  const inputTensor = await createFloatTensor(currentData, dims);
  const results = await session.run({ [inputName]: inputTensor }).finally(() => {
    inputTensor.dispose?.();
  });

  const nextTensor = results.next_state ?? Object.values(results)[0];
  try {
    if (!nextTensor || !(nextTensor.data instanceof Float32Array)) {
      throw new Error(`ONNX model at ${modelUrl} returned an invalid state tensor.`);
    }
    if (signal?.aborted) {
      return null;
    }

    // Copy before disposing nextTensor so WASM-backed buffers can be freed safely.
    return new Float32Array(nextTensor.data);
  } finally {
    for (const tensor of Object.values(results)) {
      tensor.dispose?.();
    }
  }
}

/**
 * Runs the NCA for `steps` iterations.
 * Pass `onStep(grid, step, totalSteps)` to render live growth on the canvas/grid.
 */
export async function growPattern({
  gridSize = 8,
  steps = 24,
  modelUrl = DEFAULT_MODEL_URL,
  seedMode = "center",
  noiseScale = DEFAULT_NOISE_SCALE,
  rng = Math.random,
  stepDelayMs = 45,
  onStep = null,
  signal = null,
}: GrowPatternOptions = {}): Promise<GrowPatternResult> {
  assertValidGridSize(gridSize);
  assertValidNoiseScale(noiseScale);
  if (!Number.isInteger(steps) || steps < 0) {
    throw new RangeError(`steps must be a non-negative integer (received ${steps}).`);
  }

  let currentData = createSeedState(gridSize, seedMode, rng, noiseScale);
  let latestGrid = decodeStateToGrid(currentData, gridSize);

  if (signal?.aborted || steps === 0) {
    return { grid: latestGrid, aborted: Boolean(signal?.aborted) };
  }

  const session = await loadSession(modelUrl);
  if (signal?.aborted) {
    return { grid: latestGrid, aborted: true };
  }

  const inputName = session.inputNames.includes("state")
    ? "state"
    : session.inputNames[0];
  if (!inputName) {
    throw new Error(`ONNX model at ${modelUrl} exposes no input tensors.`);
  }

  const dims = [1, CHANNELS, gridSize, gridSize] as const;

  for (let step = 1; step <= steps; step++) {
    if (signal?.aborted) {
      return { grid: latestGrid, aborted: true };
    }

    const nextData = await runNcaStep(session, inputName, modelUrl, currentData, dims, signal);
    if (!nextData) {
      return { grid: latestGrid, aborted: true };
    }

    currentData = nextData;
    latestGrid = decodeStateToGrid(currentData, gridSize);

    if (onStep) {
      onStep(latestGrid, step, steps);
    }

    if (stepDelayMs > 0 && step < steps) {
      const completed = await waitForDelay(stepDelayMs, signal);
      if (!completed) {
        return { grid: latestGrid, aborted: true };
      }
    }
  }

  return { grid: latestGrid, aborted: false };
}

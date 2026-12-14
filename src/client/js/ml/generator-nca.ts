import { createFloatTensor, loadSession } from "./runtime.ts";

const DEFAULT_MODEL_URL = "/models/stage1_nca.onnx";
const CHANNELS = 16;

export type SeedMode = "center" | "random";

export interface GrowPatternOptions {
  gridSize?: number;
  steps?: number;
  modelUrl?: string;
  seedMode?: SeedMode;
  stepDelayMs?: number;
  onStep?: ((grid: number[], step: number, totalSteps: number) => void) | null;
  signal?: AbortSignal | null;
}

export interface GrowPatternResult {
  grid: number[];
  aborted: boolean;
}

/**
 * Builds the initial [1, 16, N, N] Float32Array seed tensor.
 * - 'center': deterministic center impulse (matches stage1_nca.py training)
 * - 'random': slight center noise for generating varied candidates in the A/B Arena
 */
export function createSeedState(
  gridSize: number,
  seedMode: SeedMode = "center",
): Float32Array {
  const area = gridSize * gridSize;
  const data = new Float32Array(CHANNELS * area);
  const mid = Math.floor(gridSize / 2);

  for (let c = 0; c < CHANNELS; c++) {
    const channelOffset = c * area;
    for (let r = mid - 1; r <= mid; r++) {
      for (let col = mid - 1; col <= mid; col++) {
        if (r >= 0 && r < gridSize && col >= 0 && col < gridSize) {
          const idx = channelOffset + r * gridSize + col;
          data[idx] = seedMode === "random" ? 0.8 + (Math.random() - 0.5) * 0.4 : 1.0;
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
  const area = gridSize * gridSize;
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

/**
 * Runs the NCA for `steps` iterations.
 * Pass `onStep(grid, step, totalSteps)` to render live growth on the canvas/grid.
 */
export async function growPattern({
  gridSize = 8,
  steps = 24,
  modelUrl = DEFAULT_MODEL_URL,
  seedMode = "center",
  stepDelayMs = 45,
  onStep = null,
  signal = null,
}: GrowPatternOptions = {}): Promise<GrowPatternResult> {
  const session = await loadSession(modelUrl);
  const dims = [1, CHANNELS, gridSize, gridSize] as const;

  let currentData = createSeedState(gridSize, seedMode);
  let latestGrid = decodeStateToGrid(currentData, gridSize);

  for (let step = 1; step <= steps; step++) {
    if (signal?.aborted) {
      return { grid: latestGrid, aborted: true };
    }

    const inputTensor = await createFloatTensor(currentData, dims);
    const results = await session.run({ state: inputTensor });
    const nextTensor = results.next_state ?? Object.values(results)[0];
    currentData = nextTensor.data as Float32Array;
    latestGrid = decodeStateToGrid(currentData, gridSize);

    if (onStep) {
      onStep(latestGrid, step, steps);
    }

    if (stepDelayMs > 0 && step < steps) {
      await new Promise<void>((resolve) => setTimeout(resolve, stepDelayMs));
    }
  }

  return { grid: latestGrid, aborted: false };
}

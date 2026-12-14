import {
  DIODE_VECTORS,
  EDGE_TOUCHES,
  FILLED_CORNERS,
  OPEN_SIDES,
  getStructurePalette,
  type DiodeVector,
  type MotifMembership,
} from "./themes.ts";
import type { ActiveCellState, Direction, SynergyCellTheme } from "./types.ts";

const OPPOSITE_SIDE: Readonly<Record<Direction, Direction>> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

const SIDE_DELTAS: Readonly<Record<Direction, { readonly dr: number; readonly dc: number }>> = {
  top: { dr: -1, dc: 0 },
  bottom: { dr: 1, dc: 0 },
  left: { dr: 0, dc: -1 },
  right: { dr: 0, dc: 1 },
};

function isActiveState(state: number): state is ActiveCellState {
  return state >= 1 && state <= 4;
}

/**
 * Computes the per-cell directional diode vector sequence for a pattern state array.
 */
export function calculateDiodeVectors(states: readonly number[]): Array<DiodeVector | null> {
  return states.map((state) => (isActiveState(state) ? DIODE_VECTORS[state] : null));
}

/**
 * Builds flat-edge orthogonal adjacency lists for active triangle cells.
 */
function buildAdjacencyGraph(states: readonly number[], cols: number): number[][] {
  const connections: number[][] = states.map(() => []);

  for (let i = 0; i < states.length; i++) {
    const state = states[i];
    if (!isActiveState(state)) continue;
    const current = EDGE_TOUCHES[state];

    const col = i % cols;
    if (col + 1 < cols) {
      const rightIdx = i + 1;
      const rightState = states[rightIdx];
      if (isActiveState(rightState) && current.right && EDGE_TOUCHES[rightState].left) {
        connections[i].push(rightIdx);
        connections[rightIdx].push(i);
      }
    }

    const bottomIdx = i + cols;
    if (bottomIdx < states.length) {
      const bottomState = states[bottomIdx];
      if (isActiveState(bottomState) && current.bottom && EDGE_TOUCHES[bottomState].top) {
        connections[i].push(bottomIdx);
        connections[bottomIdx].push(i);
      }
    }
  }

  return connections;
}

function computeClusterSizes(states: readonly number[], connections: readonly number[][]): number[] {
  const sizes = new Array<number>(states.length).fill(0);
  const visited = new Array<boolean>(states.length).fill(false);

  for (let i = 0; i < states.length; i++) {
    if (visited[i] || !isActiveState(states[i])) continue;

    const queue = [i];
    let head = 0;
    const members: number[] = [];
    visited[i] = true;

    while (head < queue.length) {
      const node = queue[head++];
      members.push(node);

      for (const neighbor of connections[node]) {
        if (!visited[neighbor]) {
          visited[neighbor] = true;
          queue.push(neighbor);
        }
      }
    }

    for (const member of members) {
      sizes[member] = members.length;
    }
  }

  return sizes;
}

/**
 * Scans all 2x2 windows for swirling Pinwheel ([2,3/1,4] or [4,1/3,2]) and
 * Negative-Space Void Diamond ([1,2/4,3]) vertex motifs.
 */
export function detectVertexMotifs(
  states: readonly number[],
  cols: number,
): MotifMembership[] {
  const rows = Math.floor(states.length / cols);
  const pinwheel = new Array<boolean>(states.length).fill(false);
  const negativeDiamond = new Array<boolean>(states.length).fill(false);

  for (let r = 0; r + 1 < rows; r++) {
    for (let c = 0; c + 1 < cols; c++) {
      const tlIdx = r * cols + c;
      const trIdx = tlIdx + 1;
      const blIdx = (r + 1) * cols + c;
      const brIdx = blIdx + 1;

      const tl = states[tlIdx];
      const tr = states[trIdx];
      const bl = states[blIdx];
      const br = states[brIdx];

      const isCwPinwheel = tl === 2 && tr === 3 && bl === 1 && br === 4;
      const isCcwPinwheel = tl === 4 && tr === 1 && bl === 3 && br === 2;
      if (isCwPinwheel || isCcwPinwheel) {
        pinwheel[tlIdx] = true;
        pinwheel[trIdx] = true;
        pinwheel[blIdx] = true;
        pinwheel[brIdx] = true;
      }

      if (tl === 1 && tr === 2 && bl === 4 && br === 3) {
        negativeDiamond[tlIdx] = true;
        negativeDiamond[trIdx] = true;
        negativeDiamond[blIdx] = true;
        negativeDiamond[brIdx] = true;
      }
    }
  }

  return states.map((_, idx) => ({
    isPinwheel: pinwheel[idx],
    isNegativeDiamond: negativeDiamond[idx],
  }));
}

/**
 * Counts point-to-point diagonal corner contacts (0..4) for an active cell.
 */
export function countCornerTouches(
  states: readonly number[],
  cols: number,
  index: number,
): number {
  const state = states[index];
  if (!isActiveState(state)) return 0;

  const rows = Math.ceil(states.length / cols);
  const row = Math.floor(index / cols);
  const col = index % cols;
  const current = FILLED_CORNERS[state];
  let touches = 0;

  if (row > 0 && col > 0 && current.nw) {
    const nwState = states[(row - 1) * cols + (col - 1)];
    if (isActiveState(nwState) && FILLED_CORNERS[nwState].se) touches++;
  }
  if (row > 0 && col + 1 < cols && current.ne) {
    const neState = states[(row - 1) * cols + (col + 1)];
    if (isActiveState(neState) && FILLED_CORNERS[neState].sw) touches++;
  }
  if (row + 1 < rows && col > 0 && current.sw) {
    const swState = states[(row + 1) * cols + (col - 1)];
    if (isActiveState(swState) && FILLED_CORNERS[swState].ne) touches++;
  }
  if (row + 1 < rows && col + 1 < cols && current.se) {
    const seState = states[(row + 1) * cols + (col + 1)];
    if (isActiveState(seState) && FILLED_CORNERS[seState].nw) touches++;
  }

  return touches;
}

/**
 * Counts open-to-empty or open-to-open negative-space contacts (0..2) on a cell's open sides.
 */
export function countNegativePoints(
  states: readonly number[],
  cols: number,
  index: number,
): number {
  const state = states[index];
  if (!isActiveState(state)) return 0;

  const rows = Math.ceil(states.length / cols);
  const row = Math.floor(index / cols);
  const col = index % cols;
  let points = 0;

  for (const side of OPEN_SIDES[state]) {
    const { dr, dc } = SIDE_DELTAS[side];
    const nr = row + dr;
    const nc = col + dc;
    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;

    const neighborIdx = nr * cols + nc;
    if (neighborIdx >= states.length) continue;

    const neighborState = states[neighborIdx];
    if (neighborState === 0) {
      points++;
    } else if (isActiveState(neighborState) && !EDGE_TOUCHES[neighborState][OPPOSITE_SIDE[side]]) {
      points++;
    }
  }

  return points;
}

/**
 * Evaluates 100% local Structure-First colors for every cell:
 * - Form identity (Pinwheel, Void Diamond, or flat-edge cluster size) -> Hue & Saturation
 * - Diagonal corner touches -> Glow alpha spark boost
 * - Negative-space points + diagonal position -> Lightness
 */
export function evaluateGridSynergy(
  states: readonly number[],
  cols: number,
): Array<SynergyCellTheme | null> {
  const rows = Math.max(1, Math.ceil(states.length / cols));
  const maxStep = Math.max(1, rows - 1 + (cols - 1));
  const connections = buildAdjacencyGraph(states, cols);
  const clusterSizes = computeClusterSizes(states, connections);
  const motifs = detectVertexMotifs(states, cols);

  return states.map((state, idx) => {
    if (!isActiveState(state)) return null;

    const palette = getStructurePalette(clusterSizes[idx], motifs[idx]);
    const cornerTouches = countCornerTouches(states, cols, idx);
    const negativePoints = countNegativePoints(states, cols, idx);
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const progress = (row + col) / maxStep;

    const lightness = Math.min(
      76,
      Math.max(32, Math.round(palette.baseLightness + negativePoints * 3 + (progress - 0.5) * 14)),
    );
    const glowAlpha = Math.min(0.95, palette.baseGlowAlpha + cornerTouches * 0.06).toFixed(2);

    return {
      name: palette.label,
      color: `hsl(${palette.hue}, ${palette.saturation}%, ${lightness}%)`,
      glow: `hsla(${palette.hue}, ${palette.saturation}%, ${lightness}%, ${glowAlpha})`,
    };
  });
}

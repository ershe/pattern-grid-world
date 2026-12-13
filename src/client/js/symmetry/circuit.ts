import {
  DIODE_VECTORS,
  EDGE_TOUCHES,
  NORSE_THEMES,
  type DiodeVector,
  type NorseThemeKey,
  type NorseThemeSpec,
} from "./themes.ts";
import type { ActiveCellState, Direction, SynergyCellTheme } from "./types.ts";

interface AdjacencyLink {
  readonly neighborIdx: number;
  readonly dir: Direction;
  readonly neighborState: ActiveCellState;
}

interface ClusterMetadata {
  readonly size: number;
  readonly hasAllFour: boolean;
  readonly isBalanced: boolean;
  readonly totalVoid: number;
  readonly orientationMask: number;
}

export interface GridCircuitResult {
  readonly activeCount: number;
  readonly density: number;
  readonly rowLoads: number[];
  readonly colLoads: number[];
  readonly globalHueOffset: number;
  readonly circuitMode: string;
  readonly globalOrientationMask: number;
  readonly globalOrientationCount: number;
}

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
 * Counts negative-space exposure around a cell: empty (0) neighbors,
 * grid borders, or neighbor edges whose open half faces this cell's open half.
 */
export function countNegativeSpace(states: readonly number[], cols: number, idx: number): number {
  const state = states[idx];
  if (!isActiveState(state)) return 0;
  const current = EDGE_TOUCHES[state];

  const total = states.length;
  const row = Math.floor(idx / cols);
  const col = idx % cols;
  let voidSides = 0;

  // Top neighbor
  const topState = row > 0 ? states[idx - cols] : 0;
  if (row === 0 || !isActiveState(topState)) {
    voidSides++;
  } else if (!current.top && !EDGE_TOUCHES[topState].bottom) {
    voidSides++;
  }

  // Right neighbor
  const rightState = col + 1 < cols ? states[idx + 1] : 0;
  if (col + 1 >= cols || !isActiveState(rightState)) {
    voidSides++;
  } else if (!current.right && !EDGE_TOUCHES[rightState].left) {
    voidSides++;
  }

  // Bottom neighbor
  const bottomIdx = idx + cols;
  const bottomState = bottomIdx < total ? states[bottomIdx] : 0;
  if (bottomIdx >= total || !isActiveState(bottomState)) {
    voidSides++;
  } else if (!current.bottom && !EDGE_TOUCHES[bottomState].top) {
    voidSides++;
  }

  // Left neighbor
  const leftState = col > 0 ? states[idx - 1] : 0;
  if (col === 0 || !isActiveState(leftState)) {
    voidSides++;
  } else if (!current.left && !EDGE_TOUCHES[leftState].right) {
    voidSides++;
  }

  return voidSides;
}

function buildAdjacencyGraph(states: readonly number[], cols: number): AdjacencyLink[][] {
  const connections: AdjacencyLink[][] = states.map(() => []);

  for (let i = 0; i < states.length; i++) {
    const state = states[i];
    if (!isActiveState(state)) continue;
    const current = EDGE_TOUCHES[state];

    const col = i % cols;
    if (col + 1 < cols) {
      const rightIdx = i + 1;
      const rightState = states[rightIdx];
      if (isActiveState(rightState) && current.right && EDGE_TOUCHES[rightState].left) {
        connections[i].push({ neighborIdx: rightIdx, dir: "right", neighborState: rightState });
        connections[rightIdx].push({ neighborIdx: i, dir: "left", neighborState: state });
      }
    }

    const bottomIdx = i + cols;
    if (bottomIdx < states.length) {
      const bottomState = states[bottomIdx];
      if (isActiveState(bottomState) && current.bottom && EDGE_TOUCHES[bottomState].top) {
        connections[i].push({ neighborIdx: bottomIdx, dir: "bottom", neighborState: bottomState });
        connections[bottomIdx].push({ neighborIdx: i, dir: "top", neighborState: state });
      }
    }
  }

  return connections;
}

function computeClusterMetadata(
  states: readonly number[],
  connections: readonly AdjacencyLink[][],
  voidCounts: readonly number[],
): Array<ClusterMetadata | null> {
  const clusterMeta = new Array<ClusterMetadata | null>(states.length).fill(null);
  const visited = new Array<boolean>(states.length).fill(false);

  for (let i = 0; i < states.length; i++) {
    if (visited[i] || states[i] === 0) continue;

    const queue = [i];
    let head = 0;
    const members: number[] = [];
    const orientations = new Set<number>();
    let totalVoid = 0;
    visited[i] = true;

    while (head < queue.length) {
      const node = queue[head++];
      members.push(node);
      orientations.add(states[node]);
      totalVoid += voidCounts[node];

      for (const edge of connections[node]) {
        if (!visited[edge.neighborIdx]) {
          visited[edge.neighborIdx] = true;
          queue.push(edge.neighborIdx);
        }
      }
    }

    const hasNorth = orientations.has(1) || orientations.has(2);
    const hasSouth = orientations.has(3) || orientations.has(4);
    let orientationMask = 0;
    for (const o of orientations) {
      orientationMask |= 1 << (o - 1);
    }
    const meta: ClusterMetadata = {
      size: members.length,
      hasAllFour: orientations.size === 4,
      isBalanced: hasNorth && hasSouth,
      totalVoid,
      orientationMask,
    };

    for (const member of members) {
      clusterMeta[member] = meta;
    }
  }

  return clusterMeta;
}

/**
 * Models the entire grid as an interconnected Norse electronic circuit:
 * every active triangle contributes to global charge, directional bias, and row/column buses.
 */
export function computeGridCircuit(states: readonly number[], cols: number): GridCircuitResult {
  const rows = Math.ceil(states.length / cols);
  const rowLoads = new Array<number>(rows).fill(0);
  const colLoads = new Array<number>(cols).fill(0);
  let activeCount = 0;
  let netDx = 0;
  let netDy = 0;
  let weightedSum = 0;
  let globalOrientationMask = 0;

  for (let i = 0; i < states.length; i++) {
    const state = states[i];
    if (!isActiveState(state)) continue;
    const vec = DIODE_VECTORS[state];

    activeCount++;
    globalOrientationMask |= 1 << (state - 1);
    netDx += vec.dx;
    netDy += vec.dy;
    weightedSum += state * ((i % cols) + 1);
    rowLoads[Math.floor(i / cols)]++;
    colLoads[i % cols]++;
  }

  let globalOrientationCount = 0;
  for (let bit = 0; bit < 4; bit++) {
    if ((globalOrientationMask & (1 << bit)) !== 0) {
      globalOrientationCount++;
    }
  }

  const density = states.length > 0 ? activeCount / states.length : 0;
  const signature = activeCount * 17 + netDx * 11 + netDy * 13 + weightedSum * 3;
  const globalHueOffset = (((signature % 30) + 30) % 30) - 15;

  let circuitMode = "Niflheim Low-Current";
  if (density >= 0.5) {
    circuitMode = "Muspelheim Overdrive";
  } else if (netDx === 0 && netDy === 0 && activeCount > 0) {
    circuitMode = "Yggdrasil Balanced Bus";
  } else if (activeCount >= 3) {
    circuitMode = "Mjölnir High-Bias";
  }

  return {
    activeCount,
    density,
    rowLoads,
    colLoads,
    globalHueOffset,
    circuitMode,
    globalOrientationMask,
    globalOrientationCount,
  };
}

function resolvePairTheme(
  state: ActiveCellState,
  link: AdjacencyLink,
  clusterVoid: number,
): NorseThemeSpec {
  const { dir, neighborState } = link;

  if (dir === "right" || dir === "left") {
    const leftState = dir === "right" ? state : neighborState;
    const rightState = dir === "right" ? neighborState : state;
    if (leftState === 2 && rightState === 1) return NORSE_THEMES.huginn;
    if (leftState === 3 && rightState === 4) return NORSE_THEMES.muninn;
    return clusterVoid >= 5 ? NORSE_THEMES.jormungandrDeep : NORSE_THEMES.jormungandr;
  }

  const topState = dir === "bottom" ? state : neighborState;
  const bottomState = dir === "bottom" ? neighborState : state;
  if (topState === 4 && bottomState === 1) return NORSE_THEMES.skoll;
  if (topState === 3 && bottomState === 2) return NORSE_THEMES.hati;
  return clusterVoid >= 5 ? NORSE_THEMES.jormungandrDeep : NORSE_THEMES.jormungandr;
}

interface StepLadderSpec {
  readonly name: string;
  readonly baseHue: number;
}

// Single-hue step-ladder palettes for 2-orientation weaves so connected triangles
// share one unified hue and progress through a crisp lightness/saturation ladder.
const HARMONIC_LADDER_SPECS: Readonly<Record<number, StepLadderSpec>> = {
  // {1, 3} diagonal weave (mask 0b0101 = 5)
  5: { name: "Bifröst — Glacier Ladder", baseHue: 204 },
  // {2, 4} diagonal weave (mask 0b1010 = 10)
  10: { name: "Bifröst — Aurora Ladder", baseHue: 168 },
  // {1, 2} north arch (mask 0b0011 = 3)
  3: { name: "Bifröst — Frost Ladder", baseHue: 196 },
  // {3, 4} south arch (mask 0b1100 = 12)
  12: { name: "Bifröst — Astral Ladder", baseHue: 244 },
  // {1, 4} west arch (mask 0b1001 = 9)
  9: { name: "Bifröst — Fjord Ladder", baseHue: 184 },
  // {2, 3} east arch (mask 0b0110 = 6)
  6: { name: "Bifröst — Ember Ladder", baseHue: 28 },
};

function modulateStepLadder(
  spec: StepLadderSpec,
  idx: number,
  cols: number,
  totalCells: number,
  circuit: GridCircuitResult,
): SynergyCellTheme {
  const rows = Math.max(1, Math.ceil(totalCells / cols));
  const row = Math.floor(idx / cols);
  const col = idx % cols;
  const maxStep = Math.max(1, rows - 1 + (cols - 1));
  const progress = (row + col) / maxStep;

  const hue = (spec.baseHue + circuit.globalHueOffset + 360) % 360;
  const lightness = Math.round(34 + progress * 38);
  const saturation = Math.round(92 - progress * 20);
  const glowAlpha = (0.58 + progress * 0.34).toFixed(2);

  return {
    name: `${spec.name} · ${circuit.circuitMode}`,
    color: `hsl(${hue}, ${saturation}%, ${lightness}%)`,
    glow: `hsla(${hue}, ${saturation}%, ${lightness}%, ${glowAlpha})`,
  };
}

function resolveBaseTheme(
  state: number,
  links: readonly AdjacencyLink[],
  voidCount: number,
  cluster: ClusterMetadata | null,
): NorseThemeSpec | null {
  if (!isActiveState(state) || !cluster) return null;

  if (cluster.size >= 5) {
    const key = (cluster.hasAllFour ? `yggdrasil${state}` : `bifrost${state}`) as NorseThemeKey;
    return NORSE_THEMES[key];
  }

  if (cluster.size >= 3) {
    if (cluster.isBalanced) {
      return links.length >= 2 ? NORSE_THEMES.nornsVerdandi : NORSE_THEMES.valkyrieSpear;
    }
    return links.length >= 2 ? NORSE_THEMES.muspelForge : NORSE_THEMES.surtrEmber;
  }

  if (links.length === 1) {
    return resolvePairTheme(state, links[0], cluster.totalVoid);
  }

  const key = (voidCount >= 3 ? `ginnungagap${state}` : `midgardStone${state}`) as NorseThemeKey;
  return NORSE_THEMES[key];
}

function modulateWithCircuit(
  baseTheme: NorseThemeSpec,
  idx: number,
  cols: number,
  circuit: GridCircuitResult,
): SynergyCellTheme {
  const row = Math.floor(idx / cols);
  const col = idx % cols;
  const busPeers = Math.max(0, circuit.rowLoads[row] - 1) + Math.max(0, circuit.colLoads[col] - 1);

  const hue = (baseTheme.hue + circuit.globalHueOffset + Math.min(busPeers * 2, 12) + 360) % 360;
  const saturation = Math.min(96, Math.max(22, baseTheme.saturation + Math.min(busPeers * 3, 18)));
  const lightnessOffset = circuit.density >= 0.5 ? 4 : -2;
  const lightness = Math.min(78, Math.max(36, baseTheme.lightness + lightnessOffset));
  const glowAlpha = Math.min(0.98, baseTheme.glowAlpha + Math.min(busPeers * 0.03, 0.14)).toFixed(2);

  return {
    name: `${baseTheme.name} · ${circuit.circuitMode}`,
    color: `hsl(${hue}, ${saturation}%, ${lightness}%)`,
    glow: `hsla(${hue}, ${saturation}%, ${lightness}%, ${glowAlpha})`,
  };
}

/**
 * Evaluates Norse mythology colors for every cell, combining negative space,
 * local bonds, cluster harmony, and global circuit bus resonance.
 */
export function evaluateGridSynergy(
  states: readonly number[],
  cols: number,
): Array<SynergyCellTheme | null> {
  const voidCounts = states.map((_, idx) => countNegativeSpace(states, cols, idx));
  const connections = buildAdjacencyGraph(states, cols);
  const clusterMeta = computeClusterMetadata(states, connections, voidCounts);
  const circuit = computeGridCircuit(states, cols);

  const isGlobalTwoStateWeave =
    circuit.activeCount >= 5 && circuit.globalOrientationCount === 2;
  const globalLadderSpec = isGlobalTwoStateWeave
    ? HARMONIC_LADDER_SPECS[circuit.globalOrientationMask]
    : undefined;

  return states.map((state, idx) => {
    if (!isActiveState(state)) return null;
    if (globalLadderSpec) {
      return modulateStepLadder(globalLadderSpec, idx, cols, states.length, circuit);
    }

    const cluster = clusterMeta[idx];
    if (cluster && cluster.size >= 5 && !cluster.hasAllFour) {
      const clusterLadderSpec = HARMONIC_LADDER_SPECS[cluster.orientationMask];
      if (clusterLadderSpec) {
        return modulateStepLadder(clusterLadderSpec, idx, cols, states.length, circuit);
      }
    }

    const baseTheme = resolveBaseTheme(state, connections[idx], voidCounts[idx], cluster);
    if (!baseTheme) return null;
    return modulateWithCircuit(baseTheme, idx, cols, circuit);
  });
}

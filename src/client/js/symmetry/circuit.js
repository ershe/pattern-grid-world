import { DIODE_VECTORS, EDGE_TOUCHES, NORSE_THEMES, OPPOSITE_DIR } from "./themes.js";

/**
 * Counts negative-space exposure around a cell: empty (0) neighbors,
 * grid borders, or neighbor edges whose open half faces this cell's open half.
 * @param {number[]} states
 * @param {number} cols
 * @param {number} idx
 * @returns {number}
 */
export function countNegativeSpace(states, cols, idx) {
  const current = EDGE_TOUCHES[states[idx]];
  if (!current) return 0;

  const total = states.length;
  const row = Math.floor(idx / cols);
  const col = idx % cols;
  let voidSides = 0;

  // Top neighbor
  if (row === 0 || states[idx - cols] === 0) {
    voidSides++;
  } else if (!current.top && !EDGE_TOUCHES[states[idx - cols]].bottom) {
    voidSides++;
  }

  // Right neighbor
  if (col + 1 >= cols || states[idx + 1] === 0) {
    voidSides++;
  } else if (!current.right && !EDGE_TOUCHES[states[idx + 1]].left) {
    voidSides++;
  }

  // Bottom neighbor
  const bottomIdx = idx + cols;
  if (bottomIdx >= total || states[bottomIdx] === 0) {
    voidSides++;
  } else if (!current.bottom && !EDGE_TOUCHES[states[bottomIdx]].top) {
    voidSides++;
  }

  // Left neighbor
  if (col === 0 || states[idx - 1] === 0) {
    voidSides++;
  } else if (!current.left && !EDGE_TOUCHES[states[idx - 1]].right) {
    voidSides++;
  }

  return voidSides;
}

function buildAdjacencyGraph(states, cols) {
  const connections = states.map(() => []);

  for (let i = 0; i < states.length; i++) {
    const current = EDGE_TOUCHES[states[i]];
    if (!current) continue;

    const col = i % cols;
    if (col + 1 < cols) {
      const rightIdx = i + 1;
      const right = EDGE_TOUCHES[states[rightIdx]];
      if (current.right && right?.left) {
        connections[i].push({ neighborIdx: rightIdx, dir: "right", neighborState: states[rightIdx] });
        connections[rightIdx].push({ neighborIdx: i, dir: "left", neighborState: states[i] });
      }
    }

    const bottomIdx = i + cols;
    if (bottomIdx < states.length) {
      const bottom = EDGE_TOUCHES[states[bottomIdx]];
      if (current.bottom && bottom?.top) {
        connections[i].push({ neighborIdx: bottomIdx, dir: "bottom", neighborState: states[bottomIdx] });
        connections[bottomIdx].push({ neighborIdx: i, dir: "top", neighborState: states[i] });
      }
    }
  }

  return connections;
}

function computeClusterMetadata(states, connections, voidCounts) {
  const clusterMeta = new Array(states.length).fill(null);
  const visited = new Array(states.length).fill(false);

  for (let i = 0; i < states.length; i++) {
    if (visited[i] || states[i] === 0) continue;

    const queue = [i];
    let head = 0;
    const members = [];
    const orientations = new Set();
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
    const meta = {
      size: members.length,
      hasAllFour: orientations.size === 4,
      isBalanced: hasNorth && hasSouth,
      totalVoid,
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
 * @param {number[]} states
 * @param {number} cols
 */
export function computeGridCircuit(states, cols) {
  const rows = Math.ceil(states.length / cols);
  const rowLoads = new Array(rows).fill(0);
  const colLoads = new Array(cols).fill(0);
  let activeCount = 0;
  let netDx = 0;
  let netDy = 0;
  let weightedSum = 0;

  for (let i = 0; i < states.length; i++) {
    const state = states[i];
    const vec = DIODE_VECTORS[state];
    if (!vec) continue;

    activeCount++;
    netDx += vec.dx;
    netDy += vec.dy;
    weightedSum += state * ((i % cols) + 1);
    rowLoads[Math.floor(i / cols)]++;
    colLoads[i % cols]++;
  }

  const density = states.length > 0 ? activeCount / states.length : 0;
  const signature = activeCount * 17 + netDx * 11 + netDy * 13 + weightedSum * 3;
  const globalHueOffset = (((signature % 60) + 60) % 60) - 30;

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
  };
}

function resolvePairTheme(state, link, clusterVoid) {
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

function resolveBaseTheme(state, links, voidCount, cluster) {
  if (!EDGE_TOUCHES[state]) return null;

  if (cluster.size >= 5) {
    return cluster.hasAllFour
      ? NORSE_THEMES[`yggdrasil${state}`]
      : NORSE_THEMES[`bifrost${state}`];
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

  return voidCount >= 3
    ? NORSE_THEMES[`ginnungagap${state}`]
    : NORSE_THEMES[`midgardStone${state}`];
}

function modulateWithCircuit(baseTheme, idx, cols, circuit) {
  const row = Math.floor(idx / cols);
  const col = idx % cols;
  const busPeers = Math.max(0, circuit.rowLoads[row] - 1) + Math.max(0, circuit.colLoads[col] - 1);

  const hue = (baseTheme.hue + circuit.globalHueOffset + busPeers * 4 + 360) % 360;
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
 * @param {number[]} states
 * @param {number} cols
 * @returns {Array<{ name: string, color: string, glow: string } | null>}
 */
export function evaluateGridSynergy(states, cols) {
  const voidCounts = states.map((_, idx) => countNegativeSpace(states, cols, idx));
  const connections = buildAdjacencyGraph(states, cols);
  const clusterMeta = computeClusterMetadata(states, connections, voidCounts);
  const circuit = computeGridCircuit(states, cols);

  return states.map((state, idx) => {
    const baseTheme = resolveBaseTheme(state, connections[idx], voidCounts[idx], clusterMeta[idx]);
    if (!baseTheme) return null;
    return modulateWithCircuit(baseTheme, idx, cols, circuit);
  });
}

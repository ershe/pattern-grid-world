(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.NorseSynergy = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const EDGE_TOUCHES = {
    1: { top: true, left: true, right: false, bottom: false },
    2: { top: true, right: true, left: false, bottom: false },
    3: { bottom: true, right: true, top: false, left: false },
    4: { bottom: true, left: true, top: false, right: false },
  };

  // Directional diode vectors for each triangle orientation.
  const DIODE_VECTORS = {
    1: { dx: -1, dy: -1 },
    2: { dx: 1, dy: -1 },
    3: { dx: 1, dy: 1 },
    4: { dx: -1, dy: 1 },
  };

  const OPPOSITE_DIR = {
    top: "bottom",
    bottom: "top",
    left: "right",
    right: "left",
  };

  const MIRROR_HORIZONTAL = { 0: 0, 1: 2, 2: 1, 3: 4, 4: 3 };
  const MIRROR_VERTICAL = { 0: 0, 1: 4, 4: 1, 2: 3, 3: 2 };
  const MIRROR_MAIN_DIAG = { 0: 0, 1: 1, 2: 4, 3: 3, 4: 2 };
  const MIRROR_ANTI_DIAG = { 0: 0, 1: 3, 2: 2, 3: 1, 4: 4 };
  const ROTATE_90 = { 0: 0, 1: 2, 2: 3, 3: 4, 4: 1 };
  const ROTATE_180 = { 0: 0, 1: 3, 3: 1, 2: 4, 4: 2 };

  // Distinct Norse victory color spectra applied across all cells when a winning symmetry is achieved.
  const VICTORY_HUES = {
    "Quad-Axis Mandala": [45, 52, 58, 48],
    "4-Fold Pinwheel Symmetry": [48, 188, 292, 142],
    "Diagonal Symmetry": [185, 215, 245, 275],
    "Anti-Diagonal Symmetry": [275, 245, 215, 185],
    "Horizontal Symmetry": [345, 15, 38, 355],
    "Vertical Symmetry": [25, 45, 350, 10],
    "Rotational Symmetry": [262, 285, 308, 245],
    "Mosaic Tessellation": [140, 160, 178, 125],
  };

  const NORSE_THEMES = {
    // Level 0: Lone triangles surrounded by deep negative space (3-4 void sides)
    ginnungagap1: {
      name: "Ginnungagap — Frost (Deep Void)",
      hue: 215,
      saturation: 28,
      lightness: 48,
      glowAlpha: 0.3,
    },
    ginnungagap2: {
      name: "Niflheim — Mist (Deep Void)",
      hue: 199,
      saturation: 72,
      lightness: 62,
      glowAlpha: 0.32,
    },
    ginnungagap3: {
      name: "Helheim — Shadow (Deep Void)",
      hue: 239,
      saturation: 68,
      lightness: 65,
      glowAlpha: 0.32,
    },
    ginnungagap4: {
      name: "Mímir's Well — Abyss (Deep Void)",
      hue: 171,
      saturation: 62,
      lightness: 55,
      glowAlpha: 0.32,
    },

    // Level 0: Lone triangles bordered by nearby forms (0-2 void sides)
    midgardStone1: {
      name: "Ymir's Bone (Sheltered Stone)",
      hue: 215,
      saturation: 22,
      lightness: 60,
      glowAlpha: 0.35,
    },
    midgardStone2: {
      name: "Búri's Ice (Sheltered Stone)",
      hue: 213,
      saturation: 78,
      lightness: 64,
      glowAlpha: 0.38,
    },
    midgardStone3: {
      name: "Auðumbla's Frost (Sheltered Stone)",
      hue: 229,
      saturation: 75,
      lightness: 70,
      glowAlpha: 0.38,
    },
    midgardStone4: {
      name: "Jötunheimr Slate (Sheltered Stone)",
      hue: 156,
      saturation: 58,
      lightness: 60,
      glowAlpha: 0.38,
    },

    // Level 1: 2-cell pairs
    huginn: {
      name: "Huginn's Wing (Asgard Sky)",
      hue: 199,
      saturation: 88,
      lightness: 58,
      glowAlpha: 0.78,
    },
    muninn: {
      name: "Muninn's Tide (Fjord Teal)",
      hue: 173,
      saturation: 78,
      lightness: 52,
      glowAlpha: 0.78,
    },
    skoll: {
      name: "Sköll's Pursuit (Solar Amber)",
      hue: 38,
      saturation: 90,
      lightness: 52,
      glowAlpha: 0.78,
    },
    hati: {
      name: "Hati's Howl (Lunar Violet)",
      hue: 258,
      saturation: 82,
      lightness: 68,
      glowAlpha: 0.78,
    },
    jormungandr: {
      name: "Jörmungandr's Coil (Serpent Emerald)",
      hue: 158,
      saturation: 66,
      lightness: 52,
      glowAlpha: 0.78,
    },
    jormungandrDeep: {
      name: "Jörmungandr's Deep Coil (Abyssal Serpent)",
      hue: 160,
      saturation: 80,
      lightness: 42,
      glowAlpha: 0.8,
    },

    // Level 2: 3-4 cell runic clusters
    nornsVerdandi: {
      name: "Norns' Loom — Verðandi (Balanced Keystone)",
      hue: 350,
      saturation: 86,
      lightness: 60,
      glowAlpha: 0.82,
    },
    valkyrieSpear: {
      name: "Valkyrie's Spear (Balanced Wing)",
      hue: 351,
      saturation: 88,
      lightness: 66,
      glowAlpha: 0.78,
    },
    muspelForge: {
      name: "Muspelheim Forge (Directional Keystone)",
      hue: 25,
      saturation: 90,
      lightness: 54,
      glowAlpha: 0.82,
    },
    surtrEmber: {
      name: "Surtr's Ember (Directional Flame)",
      hue: 27,
      saturation: 90,
      lightness: 60,
      glowAlpha: 0.78,
    },

    // Level 3a: 5+ cell Bifröst Bridge
    bifrost1: {
      name: "Bifröst — Ásgarðr (Aurelia Gold)",
      hue: 48,
      saturation: 92,
      lightness: 54,
      glowAlpha: 0.85,
    },
    bifrost2: {
      name: "Bifröst — Vanaheimr (Frost Cyan)",
      hue: 188,
      saturation: 86,
      lightness: 54,
      glowAlpha: 0.85,
    },
    bifrost3: {
      name: "Bifröst — Álfheimr (Seiðr Magenta)",
      hue: 292,
      saturation: 84,
      lightness: 68,
      glowAlpha: 0.85,
    },
    bifrost4: {
      name: "Bifröst — Miðgarðr (Emerald)",
      hue: 142,
      saturation: 72,
      lightness: 56,
      glowAlpha: 0.85,
    },

    // Level 3b: 5+ cell Yggdrasil Crown (all 4 orientations united)
    yggdrasil1: {
      name: "Yggdrasil Crown — Ásgarðr (Sovereign Gold)",
      hue: 50,
      saturation: 94,
      lightness: 62,
      glowAlpha: 0.9,
    },
    yggdrasil2: {
      name: "Yggdrasil Crown — Vanaheimr (Aurora Teal)",
      hue: 173,
      saturation: 80,
      lightness: 54,
      glowAlpha: 0.9,
    },
    yggdrasil3: {
      name: "Yggdrasil Crown — Álfheimr (Starlight)",
      hue: 292,
      saturation: 88,
      lightness: 74,
      glowAlpha: 0.9,
    },
    yggdrasil4: {
      name: "Yggdrasil Crown — Valhalla (Radiant Jade)",
      hue: 142,
      saturation: 78,
      lightness: 66,
      glowAlpha: 0.9,
    },
  };

  function getNeighbors(idx, total, cols) {
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const rows = Math.ceil(total / cols);

    return [
      { dir: "top", neighborIdx: row > 0 ? idx - cols : null },
      { dir: "right", neighborIdx: col + 1 < cols ? idx + 1 : null },
      { dir: "bottom", neighborIdx: row + 1 < rows && idx + cols < total ? idx + cols : null },
      { dir: "left", neighborIdx: col > 0 ? idx - 1 : null },
    ];
  }

  /**
   * Counts negative-space exposure around a cell: empty (0) neighbors,
   * grid borders, or neighbor edges whose open half faces this cell's open half.
   */
  function countNegativeSpace(states, cols, idx) {
    const current = EDGE_TOUCHES[states[idx]];
    if (!current) return 0;

    let voidSides = 0;
    for (const { dir, neighborIdx } of getNeighbors(idx, states.length, cols)) {
      if (neighborIdx === null || states[neighborIdx] === 0) {
        voidSides++;
        continue;
      }

      const neighborEdges = EDGE_TOUCHES[states[neighborIdx]];
      const opposite = OPPOSITE_DIR[dir];
      if (!current[dir] && !neighborEdges[opposite]) {
        voidSides++;
      }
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
      const members = [];
      const orientations = new Set();
      let totalVoid = 0;
      visited[i] = true;

      while (queue.length > 0) {
        const node = queue.shift();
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
   */
  function computeGridCircuit(states, cols) {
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

  function resolveVictoryTheme(state, kind) {
    const hues = VICTORY_HUES[kind] || VICTORY_HUES["Quad-Axis Mandala"];
    const hue = hues[(state - 1) % hues.length];
    return {
      name: `${kind} — Victory Resonance`,
      color: `hsl(${hue}, 95%, 64%)`,
      glow: `hsla(${hue}, 95%, 64%, 0.96)`,
    };
  }

  /**
   * Evaluates Norse mythology colors for every cell, combining negative space,
   * local bonds, cluster harmony, global circuit bus resonance, and winning states.
   * @param {number[]} states
   * @param {number} cols
   * @returns {Array<{ name: string, color: string, glow: string } | null>}
   */
  function evaluateGridSynergy(states, cols) {
    const cohesion = detectGridCohesion(states, cols);
    if (cohesion.achieved) {
      return states.map((state) => (state > 0 ? resolveVictoryTheme(state, cohesion.kind) : null));
    }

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

  /**
   * Checks whether every cell in the grid has a triangle and the full grid
   * satisfies one of the D4 dihedral symmetries or a 2x2 periodic tessellation.
   * @param {number[]} states
   * @param {number} cols
   * @returns {{ achieved: boolean, kind: string | null }}
   */
  function detectGridCohesion(states, cols) {
    if (states.length === 0 || states.some((s) => s < 1 || s > 4)) {
      return { achieved: false, kind: null };
    }

    // Require at least two distinct orientations so filling every cell uniformly
    // (e.g. all 1s) does not falsely trigger Diagonal/Anti-Diagonal Symmetry.
    if (new Set(states).size <= 1) {
      return { achieved: false, kind: null };
    }

    const rows = Math.ceil(states.length / cols);
    let isHorizontalMirror = true;
    let isVerticalMirror = true;
    let isMainDiagMirror = rows === cols;
    let isAntiDiagMirror = rows === cols;
    let isRotate90 = rows === cols;
    let isRotate180 = true;
    let isTessellation2x2 = cols >= 2 && rows >= 2 && cols % 2 === 0 && rows % 2 === 0;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const val = states[r * cols + c];

        if (val !== MIRROR_HORIZONTAL[states[r * cols + (cols - 1 - c)]]) {
          isHorizontalMirror = false;
        }
        if (val !== MIRROR_VERTICAL[states[(rows - 1 - r) * cols + c]]) {
          isVerticalMirror = false;
        }
        if (isMainDiagMirror && val !== MIRROR_MAIN_DIAG[states[c * cols + r]]) {
          isMainDiagMirror = false;
        }
        if (
          isAntiDiagMirror &&
          val !== MIRROR_ANTI_DIAG[states[(cols - 1 - c) * cols + (rows - 1 - r)]]
        ) {
          isAntiDiagMirror = false;
        }
        if (isRotate90 && states[c * cols + (cols - 1 - r)] !== ROTATE_90[val]) {
          isRotate90 = false;
        }
        if (val !== ROTATE_180[states[(rows - 1 - r) * cols + (cols - 1 - c)]]) {
          isRotate180 = false;
        }
        if (isTessellation2x2 && val !== states[(r % 2) * cols + (c % 2)]) {
          isTessellation2x2 = false;
        }
      }
    }

    if (isHorizontalMirror && isVerticalMirror) {
      return { achieved: true, kind: "Quad-Axis Mandala" };
    }
    if (isRotate90) return { achieved: true, kind: "4-Fold Pinwheel Symmetry" };
    if (isMainDiagMirror) return { achieved: true, kind: "Diagonal Symmetry" };
    if (isAntiDiagMirror) return { achieved: true, kind: "Anti-Diagonal Symmetry" };
    if (isHorizontalMirror) return { achieved: true, kind: "Horizontal Symmetry" };
    if (isVerticalMirror) return { achieved: true, kind: "Vertical Symmetry" };
    if (isRotate180) return { achieved: true, kind: "Rotational Symmetry" };

    if (isTessellation2x2) {
      const tile = [states[0], states[1], states[cols], states[cols + 1]];
      if (new Set(tile).size > 1) {
        return { achieved: true, kind: "Mosaic Tessellation" };
      }
    }

    return { achieved: false, kind: null };
  }

  return {
    EDGE_TOUCHES,
    NORSE_THEMES,
    countNegativeSpace,
    computeGridCircuit,
    detectGridCohesion,
    evaluateGridSynergy,
  };
});

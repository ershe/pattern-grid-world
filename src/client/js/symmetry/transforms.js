// Canonical cell states: 1 = TL, 2 = TR, 3 = BR, 4 = BL.
export const CELL_STATES = [1, 2, 3, 4];
export const MAIN_DIAG_STATES = [1, 3];
export const ANTI_DIAG_STATES = [2, 4];

// Atomic transformations of the D4 lattice (Spec Section 1).
export const TRANSFORMS = {
  RV: {
    pos: (r, c, n) => [r, n - 1 - c],
    orient: { 0: 0, 1: 2, 2: 1, 3: 4, 4: 3 },
    invOrient: { 0: 0, 1: 2, 2: 1, 3: 4, 4: 3 },
  },
  RH: {
    pos: (r, c, n) => [n - 1 - r, c],
    orient: { 0: 0, 1: 4, 4: 1, 2: 3, 3: 2 },
    invOrient: { 0: 0, 1: 4, 4: 1, 2: 3, 3: 2 },
  },
  RMD: {
    pos: (r, c) => [c, r],
    orient: { 0: 0, 1: 1, 2: 4, 3: 3, 4: 2 },
    invOrient: { 0: 0, 1: 1, 2: 4, 3: 3, 4: 2 },
  },
  RAD: {
    pos: (r, c, n) => [n - 1 - c, n - 1 - r],
    orient: { 0: 0, 1: 3, 2: 2, 3: 1, 4: 4 },
    invOrient: { 0: 0, 1: 3, 2: 2, 3: 1, 4: 4 },
  },
  C2: {
    pos: (r, c, n) => [n - 1 - r, n - 1 - c],
    orient: { 0: 0, 1: 3, 3: 1, 2: 4, 4: 2 },
    invOrient: { 0: 0, 1: 3, 3: 1, 2: 4, 4: 2 },
  },
  C4: {
    pos: (r, c, n) => [c, n - 1 - r],
    orient: { 0: 0, 1: 2, 2: 3, 3: 4, 4: 1 },
    invOrient: { 0: 0, 1: 4, 4: 3, 3: 2, 2: 1 },
  },
};

// Subgroup specifications for the 9 global point symmetries (Spec Sections 2-4).
export const SYMMETRY_SPECS = {
  "Quad-Axis Mandala": {
    tier: 1,
    allowOdd: false,
    generators: ["RV", "RMD"],
    hasMainDiag: true,
    hasAntiDiag: true,
    exclusions: [],
    inDomain: (r, c, n) => r >= 0 && r <= c && c < n / 2,
  },
  "Orthogonal Dual-Axis Symmetry": {
    tier: 2,
    allowOdd: false,
    generators: ["RV", "RH"],
    hasMainDiag: false,
    hasAntiDiag: false,
    exclusions: ["RMD"],
    inDomain: (r, c, n) => r >= 0 && r < n / 2 && c >= 0 && c < n / 2,
  },
  "Diagonal Dual-Axis Symmetry": {
    tier: 2,
    allowOdd: false,
    generators: ["RMD", "RAD"],
    hasMainDiag: true,
    hasAntiDiag: true,
    exclusions: ["RV"],
    inDomain: (r, c, n) => r <= c && r + c <= n - 1,
  },
  "4-Fold Pinwheel Symmetry": {
    tier: 2,
    allowOdd: false,
    generators: ["C4"],
    hasMainDiag: false,
    hasAntiDiag: false,
    exclusions: ["RV"],
    inDomain: (r, c, n) => r >= 0 && r < n / 2 && c >= 0 && c < n / 2,
  },
  "Rotational Symmetry": {
    tier: 3,
    allowOdd: false,
    generators: ["C2"],
    hasMainDiag: false,
    hasAntiDiag: false,
    exclusions: ["RV", "RMD", "C4"],
    inDomain: (r, c, n) => r >= 0 && r < n / 2,
  },
  "Vertical Symmetry": {
    tier: 3,
    allowOdd: false,
    generators: ["RV"],
    hasMainDiag: false,
    hasAntiDiag: false,
    exclusions: ["RH"],
    inDomain: (r, c, n) => c >= 0 && c < n / 2,
  },
  "Horizontal Symmetry": {
    tier: 3,
    allowOdd: false,
    generators: ["RH"],
    hasMainDiag: false,
    hasAntiDiag: false,
    exclusions: ["RV"],
    inDomain: (r, c, n) => r >= 0 && r < n / 2,
  },
  "Diagonal Symmetry": {
    tier: 3,
    allowOdd: true,
    generators: ["RMD"],
    hasMainDiag: true,
    hasAntiDiag: false,
    exclusions: ["RAD"],
    inDomain: (r, c) => r <= c,
  },
  "Anti-Diagonal Symmetry": {
    tier: 3,
    allowOdd: true,
    generators: ["RAD"],
    hasMainDiag: false,
    hasAntiDiag: true,
    exclusions: ["RMD"],
    inDomain: (r, c, n) => r + c <= n - 1,
  },
};

/**
 * Checks whether a square N×N grid is invariant under an atomic D4 transform.
 * @param {number[]} states
 * @param {number} n
 * @param {keyof typeof TRANSFORMS} code
 * @returns {boolean}
 */
export function isTransformInvariant(states, n, code) {
  const transform = TRANSFORMS[code];
  if (!transform) return false;
  if (n % 2 !== 0 && code !== "RMD" && code !== "RAD") {
    return false;
  }

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const val = states[r * n + c];
      const [tr, tc] = transform.pos(r, c, n);
      if (states[tr * n + tc] !== transform.orient[val]) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Checks whether an even-sized grid satisfies non-trivial 2×2 periodic translational symmetry.
 * @param {number[]} states
 * @param {number} n
 * @returns {boolean}
 */
export function is2x2Periodic(states, n) {
  if (n < 4 || n % 2 !== 0) return false;

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (states[r * n + c] !== states[(r % 2) * n + (c % 2)]) {
        return false;
      }
    }
  }

  const tile = [states[0], states[1], states[n], states[n + 1]];
  return new Set(tile).size >= 2;
}

/**
 * Propagates a single cell's state across its G_target-orbit.
 * @param {number[]} grid
 * @param {number} startR
 * @param {number} startC
 * @param {number} state
 * @param {number} n
 * @param {string[]} generators
 */
export function propagateOrbit(grid, startR, startC, state, n, generators) {
  const queue = [[startR, startC, state]];
  const visited = new Set([startR * n + startC]);
  grid[startR * n + startC] = state;

  while (queue.length > 0) {
    const [r, c, s] = queue.shift();
    for (const code of generators) {
      const transform = TRANSFORMS[code];
      const [nr, nc] = transform.pos(r, c, n);
      const key = nr * n + nc;
      if (!visited.has(key)) {
        visited.add(key);
        const ns = transform.orient[s];
        grid[key] = ns;
        queue.push([nr, nc, ns]);
      }
    }
  }
}

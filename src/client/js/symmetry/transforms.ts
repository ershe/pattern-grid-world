import type {
  ActiveCellState,
  CellState,
  PointSymmetryKind,
  SymmetryKind,
  TransformCode,
} from "./types.ts";

// Canonical cell states: 1 = TL, 2 = TR, 3 = BR, 4 = BL.
export const CELL_STATES: readonly ActiveCellState[] = [1, 2, 3, 4] as const;
export const MAIN_DIAG_STATES: readonly ActiveCellState[] = [1, 3] as const;
export const ANTI_DIAG_STATES: readonly ActiveCellState[] = [2, 4] as const;

export interface D4Transform {
  readonly pos: (r: number, c: number, n: number) => readonly [number, number];
  readonly orient: Readonly<Record<CellState, CellState>>;
  readonly invOrient: Readonly<Record<CellState, CellState>>;
}

// Atomic transformations of the D4 lattice (Spec Section 1).
export const TRANSFORMS: Readonly<Record<TransformCode, D4Transform>> = {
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

export interface SymmetrySpec {
  readonly tier: 1 | 2 | 3;
  readonly allowOdd: boolean;
  readonly generators: readonly TransformCode[];
  readonly hasMainDiag: boolean;
  readonly hasAntiDiag: boolean;
  readonly exclusions: readonly TransformCode[];
  readonly inDomain: (r: number, c: number, n: number) => boolean;
}

// Subgroup specifications for the 9 global point symmetries (Spec Sections 2-4).
export const SYMMETRY_SPECS: Readonly<Record<PointSymmetryKind, SymmetrySpec>> = {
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

export const TRACKED_SYMMETRIES: readonly SymmetryKind[] = [
  ...(Object.keys(SYMMETRY_SPECS) as PointSymmetryKind[]),
  "Mosaic Tessellation",
] as const;

/**
 * Type guard checking whether a string is one of the canonical tracked symmetry names.
 */
export function isTrackedSymmetry(kind: string): kind is SymmetryKind {
  return (TRACKED_SYMMETRIES as readonly string[]).includes(kind);
}

/**
 * Returns true when an odd N×N grid can mathematically satisfy the given symmetry.
 */
export function isOddGridAllowedForSymmetry(kind: SymmetryKind): boolean {
  if (kind === "Mosaic Tessellation") return false;
  return SYMMETRY_SPECS[kind].allowOdd;
}

/**
 * Checks whether a square N×N grid is invariant under an atomic D4 transform.
 */
export function isTransformInvariant(
  states: readonly number[],
  n: number,
  code: TransformCode,
): boolean {
  const transform = TRANSFORMS[code];
  if (!transform) return false;
  if (n % 2 !== 0 && code !== "RMD" && code !== "RAD") {
    return false;
  }

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const val = states[r * n + c] as CellState;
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
 */
export function is2x2Periodic(states: readonly number[], n: number): boolean {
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
 */
export function propagateOrbit(
  grid: number[],
  startR: number,
  startC: number,
  state: CellState,
  n: number,
  generators: readonly TransformCode[],
): void {
  const queue: Array<[number, number, CellState]> = [[startR, startC, state]];
  const visited = new Set<number>([startR * n + startC]);
  grid[startR * n + startC] = state;

  while (queue.length > 0) {
    const item = queue.shift();
    if (!item) break;
    const [r, c, s] = item;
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

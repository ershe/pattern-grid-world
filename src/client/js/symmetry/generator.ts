import {
  ANTI_DIAG_STATES,
  CELL_STATES,
  MAIN_DIAG_STATES,
  SYMMETRY_SPECS,
  TRANSFORMS,
  is2x2Periodic,
  isTransformInvariant,
  propagateOrbit,
} from "./transforms.ts";
import type { ActiveCellState, CellState, PointSymmetryKind } from "./types.ts";

/**
 * Deterministically generates an N×N grid (4 <= N <= 128) that satisfies ONLY the target
 * symmetry group and avoids accidental supergroups and 2×2 periodic tessellation.
 */
export function generateSymmetricGrid(
  kind: PointSymmetryKind,
  n: number,
  rng: () => number = Math.random,
): number[] {
  const spec = SYMMETRY_SPECS[kind];
  if (!spec) {
    throw new Error(`Unknown symmetry kind: ${kind}`);
  }
  if (!Number.isInteger(n) || n < 4 || n > 128 || n % 2 !== 0) {
    throw new Error(`Only even grid sizes between 4 and 128 are allowed (received ${n})`);
  }

  const pick = (choices: readonly ActiveCellState[]): ActiveCellState =>
    choices[Math.floor(rng() * choices.length) % choices.length];
  const grid: number[] = new Array<number>(n * n).fill(0);

  // Step 1: Populate fundamental domain (respecting diagonal constraints) and project via orbit.
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!spec.inDomain(r, c, n)) continue;
      let choices = CELL_STATES;
      if (spec.hasMainDiag && r === c) {
        choices = MAIN_DIAG_STATES;
      } else if (spec.hasAntiDiag && r + c === n - 1) {
        choices = ANTI_DIAG_STATES;
      }
      propagateOrbit(grid, r, c, pick(choices), n, spec.generators);
    }
  }

  // Ensure at least two distinct orientations exist so uniform grids never block detection.
  if (new Set(grid).size <= 1) {
    const altState: ActiveCellState = grid[1] === 2 ? 4 : 2;
    propagateOrbit(grid, 0, 1, altState, n, spec.generators);
  }

  // Step 2 & 3: Single-step witness break at (0, 1) if any forbidden supergroup holds.
  const hasAccidentalSupergroup = spec.exclusions.some((code) =>
    isTransformInvariant(grid, n, code),
  );
  if (hasAccidentalSupergroup) {
    const forbidden = new Set<CellState>(
      spec.exclusions.map((code) => {
        const transform = TRANSFORMS[code];
        const [tr, tc] = transform.pos(0, 1, n);
        return transform.invOrient[grid[tr * n + tc] as CellState];
      }),
    );
    const validStates = CELL_STATES.filter((s) => !forbidden.has(s));
    propagateOrbit(grid, 0, 1, validStates[0], n, spec.generators);
  }

  // Guardrail: Break accidental 2×2 periodicity at disjoint corner witness (0, 0).
  if (is2x2Periodic(grid, n)) {
    const nextCornerState: ActiveCellState = spec.hasMainDiag
      ? grid[0] === 1
        ? 3
        : 1
      : (CELL_STATES.find((s) => s !== grid[2 * n]) ?? 1);
    propagateOrbit(grid, 0, 0, nextCornerState, n, spec.generators);
  }

  return grid;
}

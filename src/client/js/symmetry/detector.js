import { is2x2Periodic, isTransformInvariant } from "./transforms.js";

/**
 * Checks whether every cell in the grid has a triangle and the full N×N grid
 * satisfies one of the 9 D4 point symmetries (Tier 1 -> Tier 2 -> Tier 3)
 * or non-trivial 2×2 periodic tessellation.
 * @param {number[]} states
 * @param {number} cols
 * @returns {{ achieved: boolean, kind: string | null }}
 */
export function detectGridCohesion(states, cols) {
  if (states.length === 0 || states.some((s) => s < 1 || s > 4)) {
    return { achieved: false, kind: null };
  }

  const rows = Math.ceil(states.length / cols);
  if (rows !== cols || rows * cols !== states.length || cols < 4 || cols % 2 !== 0) {
    return { achieved: false, kind: null };
  }

  // Require at least two distinct orientations so uniform grids do not trigger.
  let orientationMask = 0;
  for (let i = 0; i < states.length; i++) {
    orientationMask |= 1 << states[i];
  }
  if ((orientationMask & (orientationMask - 1)) === 0) {
    return { achieved: false, kind: null };
  }

  const rv = isTransformInvariant(states, cols, "RV");
  const rh = isTransformInvariant(states, cols, "RH");
  const rmd = isTransformInvariant(states, cols, "RMD");
  const rad = isTransformInvariant(states, cols, "RAD");
  const c2 = isTransformInvariant(states, cols, "C2");
  const c4 = isTransformInvariant(states, cols, "C4");

  // Tier 1: Maximal Symmetry (Order 8)
  if (rv && rmd) return { achieved: true, kind: "Quad-Axis Mandala" };

  // Tier 2: Intermediate Symmetries (Order 4)
  if (rv && rh) return { achieved: true, kind: "Orthogonal Dual-Axis Symmetry" };
  if (rmd && rad) return { achieved: true, kind: "Diagonal Dual-Axis Symmetry" };
  if (c4) return { achieved: true, kind: "4-Fold Pinwheel Symmetry" };

  // Tier 3: Base Symmetries (Order 2)
  if (c2) return { achieved: true, kind: "Rotational Symmetry" };
  if (rv) return { achieved: true, kind: "Vertical Symmetry" };
  if (rh) return { achieved: true, kind: "Horizontal Symmetry" };
  if (rmd) return { achieved: true, kind: "Diagonal Symmetry" };
  if (rad) return { achieved: true, kind: "Anti-Diagonal Symmetry" };

  // 2×2 Periodic Translational Symmetry
  if (is2x2Periodic(states, cols)) {
    return { achieved: true, kind: "Mosaic Tessellation" };
  }

  return { achieved: false, kind: null };
}

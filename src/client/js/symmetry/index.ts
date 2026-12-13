export type {
  ActiveCellState,
  CellState,
  CohesionResult,
  Direction,
  PointSymmetryKind,
  RarityTier,
  SymmetryKind,
  SymmetryRewardResult,
  SynergyCellTheme,
  TransformCode,
} from "./types.ts";
export {
  CELL_STATES,
  MAIN_DIAG_STATES,
  ANTI_DIAG_STATES,
  TRANSFORMS,
  SYMMETRY_SPECS,
  TRACKED_SYMMETRIES,
  isTrackedSymmetry,
  isOddGridAllowedForSymmetry,
  isTransformInvariant,
  is2x2Periodic,
  propagateOrbit,
} from "./transforms.ts";
export type { D4Transform, SymmetrySpec } from "./transforms.ts";
export {
  SYMMETRY_REWARDS,
  GRID_SIZE_MULTIPLIERS,
  VICTORY_HUES,
  calculateSymmetryPoints,
} from "./scoring.ts";
export { detectGridCohesion } from "./detector.ts";
export { generateSymmetricGrid } from "./generator.ts";
export { EDGE_TOUCHES, DIODE_VECTORS, OPPOSITE_DIR, NORSE_THEMES } from "./themes.ts";
export type { DiodeVector, EdgeTouch, NorseThemeKey, NorseThemeSpec } from "./themes.ts";
export {
  calculateDiodeVectors,
  countNegativeSpace,
  computeGridCircuit,
  evaluateGridSynergy,
} from "./circuit.ts";
export type { GridCircuitResult } from "./circuit.ts";

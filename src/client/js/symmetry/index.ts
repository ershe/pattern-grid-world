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
  calculateSymmetryPoints,
} from "./scoring.ts";
export { detectGridCohesion } from "./detector.ts";
export { generateSymmetricGrid } from "./generator.ts";
export {
  EDGE_TOUCHES,
  OPEN_SIDES,
  FILLED_CORNERS,
  DIODE_VECTORS,
  STRUCTURE_PALETTES,
  getStructurePalette,
} from "./themes.ts";
export type {
  CornerFlags,
  DiodeVector,
  EdgeTouch,
  MotifMembership,
  StructurePaletteKey,
  StructurePaletteSpec,
} from "./themes.ts";
export {
  calculateDiodeVectors,
  detectVertexMotifs,
  countCornerTouches,
  countNegativePoints,
  evaluateGridSynergy,
} from "./circuit.ts";

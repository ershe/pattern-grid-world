export type ActiveCellState = 1 | 2 | 3 | 4;
export type CellState = 0 | ActiveCellState;

export type TransformCode = "RV" | "RH" | "RMD" | "RAD" | "C2" | "C4";

export type PointSymmetryKind =
  | "Quad-Axis Mandala"
  | "Orthogonal Dual-Axis Symmetry"
  | "Diagonal Dual-Axis Symmetry"
  | "4-Fold Pinwheel Symmetry"
  | "Rotational Symmetry"
  | "Vertical Symmetry"
  | "Horizontal Symmetry"
  | "Diagonal Symmetry"
  | "Anti-Diagonal Symmetry";

export type SymmetryKind = PointSymmetryKind | "Mosaic Tessellation";

export type RarityTier = "Common" | "Uncommon" | "Rare" | "Mythic";

export type Direction = "top" | "right" | "bottom" | "left";

export interface CohesionResult {
  achieved: boolean;
  kind: SymmetryKind | null;
}

export interface SymmetryRewardResult {
  points: number;
  basePoints: number;
  multiplier: number;
  tier: RarityTier;
}

export interface SynergyCellTheme {
  name: string;
  color: string;
  glow: string;
}

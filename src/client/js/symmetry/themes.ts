import type { ActiveCellState, Direction } from "./types.ts";

export interface EdgeTouch {
  readonly top: boolean;
  readonly left: boolean;
  readonly right: boolean;
  readonly bottom: boolean;
}

export interface CornerFlags {
  readonly nw: boolean;
  readonly ne: boolean;
  readonly sw: boolean;
  readonly se: boolean;
}

export interface DiodeVector {
  readonly dx: -1 | 1;
  readonly dy: -1 | 1;
}

export type StructurePaletteKey =
  | "pinwheel"
  | "voidDiamond"
  | "structure"
  | "motif"
  | "pair"
  | "loneTile";

export interface StructurePaletteSpec {
  readonly label: string;
  readonly hue: number;
  readonly saturation: number;
  readonly baseLightness: number;
  readonly baseGlowAlpha: number;
}

export interface MotifMembership {
  readonly isPinwheel: boolean;
  readonly isNegativeDiamond: boolean;
}

export const EDGE_TOUCHES: Readonly<Record<ActiveCellState, EdgeTouch>> = {
  1: { top: true, left: true, right: false, bottom: false },
  2: { top: true, right: true, left: false, bottom: false },
  3: { bottom: true, right: true, top: false, left: false },
  4: { bottom: true, left: true, top: false, right: false },
};

export const OPEN_SIDES: Readonly<Record<ActiveCellState, readonly [Direction, Direction]>> = {
  1: ["bottom", "right"],
  2: ["bottom", "left"],
  3: ["top", "left"],
  4: ["top", "right"],
};

export const FILLED_CORNERS: Readonly<Record<ActiveCellState, CornerFlags>> = {
  1: { nw: true, ne: true, sw: true, se: false },
  2: { nw: true, ne: true, se: true, sw: false },
  3: { ne: true, se: true, sw: true, nw: false },
  4: { nw: true, sw: true, se: true, ne: false },
};

// Directional diode vectors for each triangle orientation (persisted for saved patterns).
export const DIODE_VECTORS: Readonly<Record<ActiveCellState, DiodeVector>> = {
  1: { dx: -1, dy: -1 },
  2: { dx: 1, dy: -1 },
  3: { dx: 1, dy: 1 },
  4: { dx: -1, dy: 1 },
};

export const STRUCTURE_PALETTES: Readonly<Record<StructurePaletteKey, StructurePaletteSpec>> = {
  pinwheel: {
    label: "Pinwheel",
    hue: 268,
    saturation: 74,
    baseLightness: 54,
    baseGlowAlpha: 0.64,
  },
  voidDiamond: {
    label: "Void Diamond",
    hue: 345,
    saturation: 70,
    baseLightness: 54,
    baseGlowAlpha: 0.58,
  },
  structure: {
    label: "Structure",
    hue: 38,
    saturation: 82,
    baseLightness: 56,
    baseGlowAlpha: 0.72,
  },
  motif: {
    label: "Motif",
    hue: 158,
    saturation: 70,
    baseLightness: 53,
    baseGlowAlpha: 0.54,
  },
  pair: {
    label: "Pair",
    hue: 188,
    saturation: 60,
    baseLightness: 50,
    baseGlowAlpha: 0.38,
  },
  loneTile: {
    label: "Lone Tile",
    hue: 215,
    saturation: 28,
    baseLightness: 44,
    baseGlowAlpha: 0.18,
  },
};

/**
 * Resolves the Structure-First palette for an active cell based on 2x2 vertex motifs
 * and flat-edge cluster size.
 */
export function getStructurePalette(
  clusterSize: number,
  motifs: MotifMembership,
): StructurePaletteSpec {
  if (motifs.isPinwheel) return STRUCTURE_PALETTES.pinwheel;
  if (motifs.isNegativeDiamond) return STRUCTURE_PALETTES.voidDiamond;
  if (clusterSize >= 5) return STRUCTURE_PALETTES.structure;
  if (clusterSize >= 3) return STRUCTURE_PALETTES.motif;
  if (clusterSize === 2) return STRUCTURE_PALETTES.pair;
  return STRUCTURE_PALETTES.loneTile;
}

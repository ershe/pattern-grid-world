import type { ActiveCellState, Direction } from "./types.ts";

export interface EdgeTouch {
  readonly top: boolean;
  readonly left: boolean;
  readonly right: boolean;
  readonly bottom: boolean;
}

export interface DiodeVector {
  readonly dx: -1 | 1;
  readonly dy: -1 | 1;
}

export interface NorseThemeSpec {
  readonly name: string;
  readonly hue: number;
  readonly saturation: number;
  readonly lightness: number;
  readonly glowAlpha: number;
}

export const EDGE_TOUCHES: Readonly<Record<ActiveCellState, EdgeTouch>> = {
  1: { top: true, left: true, right: false, bottom: false },
  2: { top: true, right: true, left: false, bottom: false },
  3: { bottom: true, right: true, top: false, left: false },
  4: { bottom: true, left: true, top: false, right: false },
};

// Directional diode vectors for each triangle orientation.
export const DIODE_VECTORS: Readonly<Record<ActiveCellState, DiodeVector>> = {
  1: { dx: -1, dy: -1 },
  2: { dx: 1, dy: -1 },
  3: { dx: 1, dy: 1 },
  4: { dx: -1, dy: 1 },
};

export const OPPOSITE_DIR: Readonly<Record<Direction, Direction>> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

export type NorseThemeKey =
  | "ginnungagap1"
  | "ginnungagap2"
  | "ginnungagap3"
  | "ginnungagap4"
  | "midgardStone1"
  | "midgardStone2"
  | "midgardStone3"
  | "midgardStone4"
  | "huginn"
  | "muninn"
  | "skoll"
  | "hati"
  | "jormungandr"
  | "jormungandrDeep"
  | "nornsVerdandi"
  | "valkyrieSpear"
  | "muspelForge"
  | "surtrEmber"
  | "bifrost1"
  | "bifrost2"
  | "bifrost3"
  | "bifrost4"
  | "yggdrasil1"
  | "yggdrasil2"
  | "yggdrasil3"
  | "yggdrasil4";

export const NORSE_THEMES: Readonly<Record<NorseThemeKey, NorseThemeSpec>> = {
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

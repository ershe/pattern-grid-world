import { describe, expect, it } from "vitest";
import { sortAndGroupPatterns } from "../src/client/js/app/patterns-drawer.ts";
import * as symmetryIndex from "../src/client/js/symmetry/index.ts";
import {
  SYMMETRY_SPECS,
  calculateSymmetryPoints,
  countCornerTouches,
  countNegativePoints,
  detectGridCohesion,
  evaluateGridSynergy,
  generateSymmetricGrid,
  is2x2Periodic,
  type PointSymmetryKind,
} from "../src/client/js/symmetry/index.ts";

function parseHsl(hsl: string | undefined): { hue: number; sat: number; light: number } {
  const match = hsl?.match(/^hsl\((\d+),\s*(\d+)%,\s*(\d+)%\)$/);
  if (!match) throw new Error(`Expected hsl() string, got ${hsl}`);
  return { hue: Number(match[1]), sat: Number(match[2]), light: Number(match[3]) };
}

function parseGlowAlpha(hsla: string | undefined): number {
  const match = hsla?.match(/^hsla\(\d+,\s*\d+%,\s*\d+%,\s*(\d+(?:\.\d+)?)\)$/);
  if (!match) throw new Error(`Expected hsla() string, got ${hsla}`);
  return Number(match[1]);
}

describe("evaluateGridSynergy (Structure-First)", () => {
  it("removes deleted Norse, ladder, global-circuit, and VICTORY_HUES exports", () => {
    expect("VICTORY_HUES" in symmetryIndex).toBe(false);
    expect("NORSE_THEMES" in symmetryIndex).toBe(false);
    expect("HARMONIC_LADDER_SPECS" in symmetryIndex).toBe(false);
    expect("computeGridCircuit" in symmetryIndex).toBe(false);
  });

  it("returns null for empty cells and Structure-First HSL/HSLA for active cells", () => {
    const result = evaluateGridSynergy([1, 0, 0, 0, 0, 0], 3);
    expect(result[0]).toEqual({
      name: "Lone Tile",
      color: expect.stringMatching(/^hsl\(215, 28%, \d+%\)$/),
      glow: expect.stringMatching(/^hsla\(215, 28%, \d+%, \d+(?:\.\d+)?\)$/),
    });
    expect(result[1]).toBeNull();
  });

  it("recognizes both CW and CCW 2x2 Pinwheels (hue 268) despite 0 flat-edge links", () => {
    const cwPinwheel = [
      2, 3, 0,
      1, 4, 0,
      0, 0, 0,
    ];
    const ccwPinwheel = [
      4, 1, 0,
      3, 2, 0,
      0, 0, 0,
    ];

    const cwResult = evaluateGridSynergy(cwPinwheel, 3);
    const ccwResult = evaluateGridSynergy(ccwPinwheel, 3);

    for (const idx of [0, 1, 3, 4]) {
      expect(cwResult[idx]?.name).toBe("Pinwheel");
      expect(parseHsl(cwResult[idx]?.color).hue).toBe(268);
      expect(ccwResult[idx]?.name).toBe("Pinwheel");
      expect(parseHsl(ccwResult[idx]?.color).hue).toBe(268);
    }
  });

  it("recognizes 2x2 hollow Void Diamond ([1, 2 / 4, 3]) as hue 345", () => {
    const voidDiamond = [
      1, 2, 0,
      4, 3, 0,
      0, 0, 0,
    ];
    const result = evaluateGridSynergy(voidDiamond, 3);

    for (const idx of [0, 1, 3, 4]) {
      expect(result[idx]?.name).toBe("Void Diamond");
      expect(parseHsl(result[idx]?.color).hue).toBe(345);
    }
  });

  it("assigns Structure-First hues across flat-edge cluster sizes 1, 2, 3-4, and 5+", () => {
    // Lone Tile (size 1): hue 215
    const lone = evaluateGridSynergy([1, 0, 0, 0], 2);
    expect(lone[0]?.name).toBe("Lone Tile");
    expect(parseHsl(lone[0]?.color).hue).toBe(215);

    // Pair (size 2): hue 188
    const pair = evaluateGridSynergy([2, 1, 0, 0], 2);
    expect(pair[0]?.name).toBe("Pair");
    expect(parseHsl(pair[0]?.color).hue).toBe(188);

    // Solid Diamond (size 4): [3, 4 / 2, 1] -> Motif, hue 158
    const solidDiamond = [
      3, 4, 0,
      2, 1, 0,
      0, 0, 0,
    ];
    const motif = evaluateGridSynergy(solidDiamond, 3);
    for (const idx of [0, 1, 3, 4]) {
      expect(motif[idx]?.name).toBe("Motif");
      expect(parseHsl(motif[idx]?.color).hue).toBe(158);
    }

    // Structure (size >= 5): 5 connected cells -> hue 38
    const structureGrid = [
      3, 1, 0, 0,
      1, 0, 0, 0,
      0, 0, 0, 0,
      0, 0, 0, 0,
    ];
    // Add 2 more flat-edge connected cells to reach size 5: (0,2)=3 -> (0,3)=1 -> (1,2)=1
    const fiveCellStructure = [
      3, 1, 0, 0,
      1, 0, 0, 0,
      0, 0, 0, 0,
      0, 0, 0, 0,
    ];
    // Connect (0,0)=3 -> (0,1)=1, (1,0)=1; let's build a 5-cell flat-edge chain:
    // (0,1)=3 -> (0,2)=1, (1,1)=1; wait: (0,0)=2 -> (0,1)=4? No, 2.right & 4.left:
    // (0,0)=3 -> (1,0)=1; and (1,1)=3 -> (1,2)=1, (2,1)=1 -> let's use a 5-cell staircase:
    // (0,1)=3 -> (1,1)=1, (0,2)=1; no, 1 has no right/bottom!
    // Use 4-cell solid diamond [3,4/2,1] + (0,2)=2? Wait: (0,1)=4 (bottom,left), (0,0)=3 (bottom,right)
    // In [3, 4, 0 / 2, 1, 0], (0,0)=3, (0,1)=4, (1,0)=2, (1,1)=1:
    // Wait: (1,0)=2 touches top & right -> connects to (0,0)=3 (bottom) and (1,1)=1 (left) -> size 4!
    // Add (0,2)=1? (0,1)=4 only touches bottom & left. Add (2,0)=4? (1,0)=2 only touches top & right.
    // Use (0,1)=3 -> (0,2)=4 -> (1,2)=2 -> (1,3)=1, and (1,1)=3? Wait:
    // Let's use the known 5-cell cluster from tests: indices [0]=3, [1]=4, [6]=2, [7]=4, [13]=2 on cols 6!
    void fiveCellStructure;
    void structureGrid;
    const structureStates = new Array<number>(18).fill(0);
    structureStates[0] = 3;
    structureStates[1] = 4;
    structureStates[6] = 2;
    structureStates[7] = 4;
    structureStates[13] = 2;
    const structure = evaluateGridSynergy(structureStates, 6);
    expect(structure[0]?.name).toBe("Structure");
    expect(parseHsl(structure[0]?.color).hue).toBe(38);
  });

  it("boosts glowAlpha on diagonal corner touches", () => {
    // Isolated lone tile at (0,0) = state 1 (open SE, filled NW/NE/SW)
    const isolated = evaluateGridSynergy([1, 0, 0, 0], 2);
    // Corner-touching lone tiles: (0,0)=2 (filled SE) and (1,1)=1 (filled NW)
    const touching = evaluateGridSynergy([2, 0, 0, 1], 2);

    expect(countCornerTouches([1, 0, 0, 0], 2, 0)).toBe(0);
    expect(countCornerTouches([2, 0, 0, 1], 2, 0)).toBe(1);
    expect(parseGlowAlpha(touching[0]?.glow)).toBeGreaterThan(parseGlowAlpha(isolated[0]?.glow));
  });

  it("increases lightness for open negative-space contacts and clamps within [32%, 76%]", () => {
    // Center cell (1,1) = state 1 (open bottom & right):
    // Closed neighbors (top=3/4? open sides of 1 are bottom & right):
    // Neighbor (1,2)=1 has left=true (closed against 1's right); neighbor (2,1)=1 has top=true (closed against 1's bottom)
    const closedGrid = [
      0, 0, 0,
      0, 1, 1,
      0, 1, 0,
    ];
    // Open neighbors: (1,2)=0 (empty) and (2,1)=0 (empty) -> 2 negativePoints
    const openGrid = [
      0, 0, 0,
      0, 1, 0,
      0, 0, 0,
    ];

    expect(countNegativePoints(closedGrid, 3, 4)).toBe(0);
    expect(countNegativePoints(openGrid, 3, 4)).toBe(2);

    const closedLight = parseHsl(evaluateGridSynergy(closedGrid, 3)[4]?.color).light;
    const openLight = parseHsl(evaluateGridSynergy(openGrid, 3)[4]?.color).light;
    expect(openLight).toBeGreaterThan(closedLight);

    // Every active cell's lightness stays within [32, 76]
    const fullGrid = new Array<number>(16).fill(1);
    const fullResult = evaluateGridSynergy(fullGrid, 4);
    for (const cell of fullResult) {
      const { light } = parseHsl(cell?.color);
      expect(light).toBeGreaterThanOrEqual(32);
      expect(light).toBeLessThanOrEqual(76);
    }
  });

  it("is 100% local: editing one corner never alters disconnected tiles elsewhere", () => {
    const base = new Array<number>(24).fill(0);
    base[0] = 1;
    base[23] = 3;

    const before = evaluateGridSynergy(base, 6);

    const rotated = [...base];
    rotated[0] = 2;
    const afterRotate = evaluateGridSynergy(rotated, 6);
    expect(afterRotate[23]).toEqual(before[23]);

    const added = [...base];
    added[2] = 4;
    added[3] = 1;
    const afterAdd = evaluateGridSynergy(added, 6);
    expect(afterAdd[23]).toEqual(before[23]);

    const erased = [...base];
    erased[0] = 0;
    const afterErase = evaluateGridSynergy(erased, 6);
    expect(afterErase[23]).toEqual(before[23]);
  });
});

describe("detectGridCohesion", () => {
  it("requires every grid cell to have a triangle before symmetry can trigger", () => {
    const partial = new Array<number>(16).fill(0);
    partial[0] = 1;
    partial[3] = 2;
    partial[12] = 4;
    partial[15] = 3;
    expect(detectGridCohesion(partial, 4)).toEqual({ achieved: false, kind: null });
  });

  it("does not trigger a win state for uniform grids of a single orientation", () => {
    expect(detectGridCohesion(new Array<number>(16).fill(1), 4)).toEqual({
      achieved: false,
      kind: null,
    });
    expect(detectGridCohesion(new Array<number>(16).fill(2), 4)).toEqual({
      achieved: false,
      kind: null,
    });
  });

  it("detects Quad-Axis Mandala when both horizontal and vertical mirror hold", () => {
    const mandala = [
      1, 1, 2, 2,
      1, 1, 2, 2,
      4, 4, 3, 3,
      4, 4, 3, 3,
    ];
    expect(detectGridCohesion(mandala, 4)).toEqual({
      achieved: true,
      kind: "Quad-Axis Mandala",
    });
  });

  it("detects 4-fold 90-degree pinwheel rotational symmetry", () => {
    const exactPinwheel = [
      1, 1, 1, 2,
      4, 1, 2, 2,
      4, 4, 3, 2,
      4, 3, 3, 3,
    ];
    expect(detectGridCohesion(exactPinwheel, 4)).toEqual({
      achieved: true,
      kind: "4-Fold Pinwheel Symmetry",
    });
  });

  it("detects diagonal and anti-diagonal symmetries on full square grids", () => {
    const mainDiag = [
      1, 1, 2, 2,
      1, 1, 2, 2,
      4, 4, 3, 2,
      4, 4, 4, 3,
    ];
    expect(detectGridCohesion(mainDiag, 4)).toEqual({
      achieved: true,
      kind: "Diagonal Symmetry",
    });
  });

  it("detects 2x2 periodic mosaic tessellation across the full grid", () => {
    const mosaic = [
      1, 3, 1, 3,
      2, 4, 2, 4,
      1, 3, 1, 3,
      2, 4, 2, 4,
    ];
    expect(detectGridCohesion(mosaic, 4)).toEqual({
      achieved: true,
      kind: "Mosaic Tessellation",
    });

    const mosaicColors = evaluateGridSynergy(mosaic, 4);
    expect(mosaicColors.every((theme) => theme && !theme.name.includes("Victory Resonance"))).toBe(
      true,
    );
    expect(mosaicColors[0]?.color).not.toBe(mosaicColors[1]?.color);
  });
});

describe("calculateSymmetryPoints", () => {
  it("awards higher points for rarer symmetries and scales with grid size", () => {
    const horizontal4 = calculateSymmetryPoints("Horizontal Symmetry", 4);
    const diagonal4 = calculateSymmetryPoints("Diagonal Symmetry", 4);
    const mosaic4 = calculateSymmetryPoints("Mosaic Tessellation", 4);
    const pinwheel4 = calculateSymmetryPoints("4-Fold Pinwheel Symmetry", 4);
    const mandala4 = calculateSymmetryPoints("Quad-Axis Mandala", 4);

    expect(horizontal4.points).toBeLessThan(diagonal4.points);
    expect(diagonal4.points).toBeLessThan(mosaic4.points);
    expect(mosaic4.points).toBeLessThan(pinwheel4.points);
    expect(pinwheel4.points).toBeLessThan(mandala4.points);
    expect(mandala4.tier).toBe("Mythic");

    const mandala8 = calculateSymmetryPoints("Quad-Axis Mandala", 8);
    const mandala16 = calculateSymmetryPoints("Quad-Axis Mandala", 16);
    expect(mandala8.points).toBe(mandala4.points * 2);
    expect(mandala16.points).toBe(mandala4.points * 4);
  });
});

describe("D4 lattice symmetries & deterministic generator", () => {
  it("distinguishes Orthogonal Dual-Axis Symmetry (RV + RH) from Quad-Axis Mandala (D4)", () => {
    const orthD2 = [
      1, 2, 1, 2,
      1, 1, 2, 2,
      4, 4, 3, 3,
      4, 3, 4, 3,
    ];
    expect(detectGridCohesion(orthD2, 4)).toEqual({
      achieved: true,
      kind: "Orthogonal Dual-Axis Symmetry",
    });
  });

  it("detects Diagonal Dual-Axis Symmetry (RMD + RAD) without RV", () => {
    const diagD2 = [
      1, 3, 2, 2,
      3, 1, 2, 2,
      4, 4, 3, 1,
      4, 4, 1, 3,
    ];
    expect(detectGridCohesion(diagD2, 4)).toEqual({
      achieved: true,
      kind: "Diagonal Dual-Axis Symmetry",
    });
  });

  it("generates exact isolated grids for all 9 point symmetries across even sizes (4 <= N <= 16) and rejects odd sizes", () => {
    function makeLcg(seed: number): () => number {
      let state = seed >>> 0;
      return () => {
        state = (1664525 * state + 1013904223) >>> 0;
        return state / 0x100000000;
      };
    }

    const rngFactories = [() => () => 0, () => () => 0.99, () => makeLcg(42), () => makeLcg(1337)];

    for (const kind of Object.keys(SYMMETRY_SPECS) as PointSymmetryKind[]) {
      for (let n = 4; n <= 16; n++) {
        if (n % 2 !== 0) {
          expect(() => generateSymmetricGrid(kind, n)).toThrow(/Only even grid sizes/);
          continue;
        }
        for (const makeRng of rngFactories) {
          const grid = generateSymmetricGrid(kind, n, makeRng());
          expect(grid.length).toBe(n * n);
          expect(detectGridCohesion(grid, n)).toEqual({ achieved: true, kind });
          expect(is2x2Periodic(grid, n)).toBe(false);
        }
      }
    }

    const oddMainDiag = [
      1, 2, 2, 2, 2,
      4, 1, 2, 2, 2,
      4, 4, 3, 2, 2,
      4, 4, 4, 3, 2,
      4, 4, 4, 4, 1,
    ];
    expect(detectGridCohesion(oddMainDiag, 5)).toEqual({ achieved: false, kind: null });
  });

  it("breaks accidental 2x2 periodicity via corner (0, 0) without re-enabling supergroups", () => {
    const alternatingRng = (() => {
      let i = 0;
      return () => (i++ % 2 === 0 ? 0.1 : 0.6);
    })();
    const grid = generateSymmetricGrid("Rotational Symmetry", 4, alternatingRng);
    expect(detectGridCohesion(grid, 4)).toEqual({
      achieved: true,
      kind: "Rotational Symmetry",
    });
    expect(is2x2Periodic(grid, 4)).toBe(false);
  });

  it("generates valid symmetric grids for 24x24 and 128x128", () => {
    for (const side of [24, 128]) {
      const grid = generateSymmetricGrid("Quad-Axis Mandala", side, () => 0.25);
      expect(grid).toHaveLength(side * side);
      expect(detectGridCohesion(grid, side)).toEqual({
        achieved: true,
        kind: "Quad-Axis Mandala",
      });
    }
  });
});

describe("sortAndGroupPatterns", () => {
  it("groups saved patterns by pattern type, then sorts by most recent date first", () => {
    const groups = sortAndGroupPatterns([
      { id: 1, state: "", achievement: null, date_created: "2026-01-03 10:00:00" },
      { id: 2, state: "", achievement: "Vertical Symmetry", date_created: "2026-01-01 10:00:00" },
      { id: 3, state: "", achievement: "Diagonal Symmetry", date_created: "2026-01-02 10:00:00" },
      { id: 4, state: "", achievement: "Vertical Symmetry", date_created: "2026-01-04 10:00:00" },
    ]);

    expect(Array.from(groups.keys())).toEqual([
      "Diagonal Symmetry",
      "Vertical Symmetry",
      "Custom Patterns",
    ]);
    expect(groups.get("Vertical Symmetry")?.map((e) => e.id)).toEqual([4, 2]);
  });
});

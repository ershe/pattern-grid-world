import { describe, expect, it } from "vitest";
import { sortAndGroupPatterns } from "../src/client/js/app/patterns-drawer.ts";
import * as symmetryIndex from "../src/client/js/symmetry/index.ts";
import {
  SYMMETRY_SPECS,
  calculateSymmetryPoints,
  computeGridCircuit,
  detectGridCohesion,
  evaluateGridSynergy,
  generateSymmetricGrid,
  is2x2Periodic,
  type PointSymmetryKind,
} from "../src/client/js/symmetry/index.ts";

describe("evaluateGridSynergy", () => {
  it("always produces a Norse color for non-empty cells and null for empty cells", () => {
    const result = evaluateGridSynergy([1, 0, 0, 0, 0, 0], 3);
    expect(result[0]).toBeTruthy();
    expect(result[0]?.name).toMatch(/Ginnungagap/);
    expect(result[0]?.color).toMatch(/^hsl\(/);
    expect(result[1]).toBeNull();
  });

  it("accounts for negative space between sheltered and deep-void cells", () => {
    const deepVoid = evaluateGridSynergy([1, 0, 0, 0], 2);
    const sheltered = evaluateGridSynergy([4, 1, 0, 1], 2);

    expect(deepVoid[0]).toBeTruthy();
    expect(sheltered[1]).toBeTruthy();
    expect(deepVoid[0]?.name).toMatch(/Ginnungagap/);
    expect(sheltered[1]?.name).toMatch(/Ymir's Bone/);
    expect(deepVoid[0]?.color).not.toBe(sheltered[1]?.color);
  });

  it("assigns distinct Norse pair names for different orientation combinations", () => {
    const huginn = evaluateGridSynergy([2, 1, 0, 0], 4);
    const muninn = evaluateGridSynergy([3, 4, 0, 0], 4);
    const skoll = evaluateGridSynergy([4, 0, 1, 0], 2);
    const hati = evaluateGridSynergy([3, 0, 2, 0], 2);
    const serpent = evaluateGridSynergy([2, 4, 0, 0], 4);

    expect(huginn[0]?.name).toMatch(/Huginn's Wing/);
    expect(muninn[0]?.name).toMatch(/Muninn's Tide/);
    expect(skoll[0]?.name).toMatch(/Sköll's Pursuit/);
    expect(hati[0]?.name).toMatch(/Hati's Howl/);
    expect(serpent[0]?.name).toMatch(/Jörmungandr/);
  });

  it("ripples changes in one corner to every other active triangle across the grid", () => {
    // Two completely disconnected triangles at opposite corners (0 and 23) of a 6x4 grid
    const initial = new Array<number>(24).fill(0);
    initial[0] = 1;
    initial[23] = 3;

    const before = evaluateGridSynergy(initial, 6);
    expect(before[23]).toBeTruthy();

    // Change only corner 0 from state 1 to state 2 (or add another component at 1)
    const rotated = [...initial];
    rotated[0] = 2;
    const afterRotate = evaluateGridSynergy(rotated, 6);
    expect(afterRotate[23]).toBeTruthy();

    // Opposite corner (23) must change its color due to global circuit resonance
    expect(before[23]?.color).not.toBe(afterRotate[23]?.color);

    // Adding a component at idx 2 also shifts corner 23's color via continuous circuit resonance
    const added = [...initial];
    added[2] = 2;
    const afterAdd = evaluateGridSynergy(added, 6);
    expect(afterAdd[23]).toBeTruthy();
    expect(before[23]?.color).not.toBe(afterAdd[23]?.color);
  });

  it("ripples across 5+ cell clusters between Bifröst and Yggdrasil Crown when a corner changes", () => {
    const yggdrasilStates = new Array<number>(18).fill(0);
    yggdrasilStates[0] = 3;
    yggdrasilStates[1] = 4;
    yggdrasilStates[6] = 2;
    yggdrasilStates[7] = 4;
    yggdrasilStates[13] = 1;

    const crown = evaluateGridSynergy(yggdrasilStates, 6);
    expect(crown[0]?.name).toMatch(/Yggdrasil Crown/);

    const bifrostStates = [...yggdrasilStates];
    bifrostStates[13] = 2;
    const bridge = evaluateGridSynergy(bifrostStates, 6);
    expect(bridge[0]?.name).toMatch(/Bifröst/);
    expect(crown[0]?.color).not.toBe(bridge[0]?.color);
  });

  it("removes VICTORY_HUES from symmetry exports", () => {
    expect("VICTORY_HUES" in symmetryIndex).toBe(false);
  });

  it("computes continuous bounded globalHueOffset without wrap-around jumps", () => {
    expect(computeGridCircuit(new Array<number>(16).fill(0), 4).globalHueOffset).toBe(0);

    const grid = new Array<number>(16).fill(1);
    let prevOffset = computeGridCircuit(grid, 4).globalHueOffset;
    expect(prevOffset).toBeGreaterThanOrEqual(-15);
    expect(prevOffset).toBeLessThanOrEqual(15);

    for (let i = 0; i < grid.length; i++) {
      grid[i] = 3;
      const nextOffset = computeGridCircuit(grid, 4).globalHueOffset;
      expect(nextOffset).toBeGreaterThanOrEqual(-15);
      expect(nextOffset).toBeLessThanOrEqual(15);
      expect(Math.abs(nextOffset - prevOffset)).toBeLessThanOrEqual(10);
      prevOffset = nextOffset;
    }
  });

  it("scopes step-ladders to 5+ cell orthogonal regions and keeps disconnected 1-4 cell regions on Path B", () => {
    const parseHsl = (hsl: string | undefined): { hue: number; sat: number; light: number } => {
      const match = hsl?.match(/^hsl\((\d+),\s*(\d+)%,\s*(\d+)%\)$/);
      if (!match) throw new Error(`Expected hsl() string, got ${hsl}`);
      return { hue: Number(match[1]), sat: Number(match[2]), light: Number(match[3]) };
    };

    // Full 4x4 {1, 3} weave: all 16 cells form one orthogonal region -> single-hue Glacier Ladder
    const fullWeave = [
      3, 1, 3, 1,
      1, 3, 1, 3,
      3, 1, 3, 1,
      1, 3, 1, 3,
    ];
    const fullThemes = evaluateGridSynergy(fullWeave, 4);
    const fullColors = fullThemes.map((t) => parseHsl(t?.color));
    expect(new Set(fullColors.map((c) => c.hue)).size).toBe(1);
    expect(fullThemes[0]?.name).toMatch(/Bifröst — Glacier Ladder/);
    expect(fullColors[0].light).toBeLessThan(fullColors[15].light);

    // 5-cell {1, 3} orthogonal region in top-left + disconnected 1-cell (15) and 2-cell pair (10, 11)
    // Plus a 3rd orientation (state 2) at index 15 does not break the {1, 3} region's ladder
    const splitGrid = [
      3, 1, 3, 0,
      1, 3, 0, 0,
      0, 0, 0, 0,
      3, 1, 0, 2,
    ];
    const splitThemes = evaluateGridSynergy(splitGrid, 4);
    expect(splitThemes[0]?.name).toMatch(/Bifröst — Glacier Ladder/);
    expect(splitThemes[4]?.name).toMatch(/Bifröst — Glacier Ladder/);
    // Disconnected 2-cell pair (12, 13) and lone cell (15) stay on Path B
    expect(splitThemes[12]?.name).toMatch(/Jörmungandr/);
    expect(splitThemes[15]?.name).toMatch(/Niflheim/);
  });

  it("applies orientation-aware ladder axes and per-spec lightness bounds for all 6 two-orientation masks", () => {
    const parseLight = (hsl: string | undefined): number => {
      const match = hsl?.match(/^hsl\(\d+,\s*\d+%,\s*(\d+)%\)$/);
      if (!match) throw new Error(`Expected hsl() string, got ${hsl}`);
      return Number(match[1]);
    };

    // {2, 4} antiDiag: 5-cell region + disconnected 3rd orientation (state 1) at idx 15
    const antiDiagGrid = [
      4, 2, 4, 2,
      2, 4, 0, 0,
      0, 0, 0, 0,
      0, 0, 0, 1,
    ];
    const antiDiagThemes = evaluateGridSynergy(antiDiagGrid, 4);
    expect(antiDiagThemes[0]?.name).toMatch(/Aurora Ladder/);
    expect(parseLight(antiDiagThemes[3]?.color)).toBeLessThan(parseLight(antiDiagThemes[0]?.color));
    expect(parseLight(antiDiagThemes[0]?.color)).toBeLessThan(parseLight(antiDiagThemes[4]?.color));
    expect(antiDiagThemes[15]?.name).toMatch(/Ginnungagap/);

    // {1, 2} vertical: top-to-bottom (row) + disconnected state 3 at idx 15
    const verticalNorth = [
      2, 1, 0, 0,
      2, 1, 0, 0,
      2, 0, 0, 0,
      2, 1, 0, 3,
    ];
    const verticalNorthThemes = evaluateGridSynergy(verticalNorth, 4);
    expect(verticalNorthThemes[0]?.name).toMatch(/Frost Ladder/);
    expect(parseLight(verticalNorthThemes[0]?.color)).toBe(34);
    expect(parseLight(verticalNorthThemes[4]?.color)).toBeGreaterThan(parseLight(verticalNorthThemes[0]?.color));
    expect(parseLight(verticalNorthThemes[12]?.color)).toBe(72);

    // {3, 4} vertical: Astral starts at L = 40% and ends at L = 76%
    const verticalSouth = [
      3, 4, 0, 0,
      3, 4, 0, 0,
      3, 0, 0, 0,
      3, 4, 0, 1,
    ];
    const verticalSouthThemes = evaluateGridSynergy(verticalSouth, 4);
    expect(verticalSouthThemes[0]?.name).toMatch(/Astral Ladder/);
    expect(parseLight(verticalSouthThemes[0]?.color)).toBe(40);
    expect(parseLight(verticalSouthThemes[12]?.color)).toBe(76);

    // {1, 4} horizontal: left-to-right (col) + disconnected state 2 at idx 15
    const horizontalWest = [
      4, 1, 4, 1,
      4, 0, 0, 0,
      0, 0, 0, 0,
      0, 0, 0, 2,
    ];
    const horizontalWestThemes = evaluateGridSynergy(horizontalWest, 4);
    expect(horizontalWestThemes[0]?.name).toMatch(/Fjord Ladder/);
    expect(parseLight(horizontalWestThemes[0]?.color)).toBe(32);
    expect(parseLight(horizontalWestThemes[1]?.color)).toBeGreaterThan(parseLight(horizontalWestThemes[0]?.color));
    expect(parseLight(horizontalWestThemes[3]?.color)).toBe(70);

    // {2, 3} horizontal: left-to-right (col) + disconnected state 1 at idx 15
    const horizontalEast = [
      3, 2, 3, 2,
      3, 0, 0, 0,
      0, 0, 0, 0,
      0, 0, 0, 1,
    ];
    const horizontalEastThemes = evaluateGridSynergy(horizontalEast, 4);
    expect(horizontalEastThemes[0]?.name).toMatch(/Ember Ladder/);
    expect(parseLight(horizontalEastThemes[0]?.color)).toBe(32);
    expect(parseLight(horizontalEastThemes[1]?.color)).toBeGreaterThan(parseLight(horizontalEastThemes[0]?.color));
    expect(parseLight(horizontalEastThemes[3]?.color)).toBe(68);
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

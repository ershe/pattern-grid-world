import { describe, expect, it } from "vitest";
import { sortAndGroupPatterns } from "../src/client/js/app/patterns-drawer.ts";
import {
  SYMMETRY_SPECS,
  calculateSymmetryPoints,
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

    // Adding a component at idx 2 also shifts corner 23's color & circuit mode
    const added = [...initial];
    added[2] = 4;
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

  it("applies a single-hue step-ladder gradient to connected 2-orientation weaves like 3 1 3 1 / 1 3 1 3", () => {
    const weave = [
      3, 1, 3, 1,
      1, 3, 1, 3,
      3, 1, 3, 1,
      1, 3, 1, 3,
    ];
    const themes = evaluateGridSynergy(weave, 4);
    const parseHsl = (hsl: string | undefined): { hue: number; sat: number; light: number } => {
      const match = hsl?.match(/^hsl\((\d+),\s*(\d+)%,\s*(\d+)%\)$/);
      if (!match) throw new Error(`Expected hsl() string, got ${hsl}`);
      return { hue: Number(match[1]), sat: Number(match[2]), light: Number(match[3]) };
    };

    const parsed = themes.map((t) => parseHsl(t?.color));
    const uniqueHues = new Set(parsed.map((c) => c.hue));
    expect(uniqueHues.size).toBe(1);

    // Lightness climbs cleanly across diagonal ladder rungs from (0,0) to (3,3)
    expect(parsed[0].light).toBeLessThan(parsed[1].light);
    expect(parsed[1].light).toBeLessThan(parsed[2].light);
    expect(parsed[2].light).toBeLessThan(parsed[3].light);
    expect(parsed[3].light).toBeLessThan(parsed[7].light);
    expect(parsed[7].light).toBeLessThan(parsed[11].light);
    expect(parsed[11].light).toBeLessThan(parsed[15].light);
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

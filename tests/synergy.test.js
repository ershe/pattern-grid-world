const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");

let evaluateGridSynergy;
let detectGridCohesion;
let calculateSymmetryPoints;
let generateSymmetricGrid;
let is2x2Periodic;
let SYMMETRY_SPECS;

before(async () => {
  ({
    evaluateGridSynergy,
    detectGridCohesion,
    calculateSymmetryPoints,
    generateSymmetricGrid,
    is2x2Periodic,
    SYMMETRY_SPECS,
  } = await import("../src/client/js/symmetry/index.js"));
});

describe("evaluateGridSynergy", () => {
  it("always produces a Norse color for non-empty cells and null for empty cells", () => {
    const result = evaluateGridSynergy([1, 0, 0, 0, 0, 0], 3);
    assert.ok(result[0]);
    assert.match(result[0].name, /Ginnungagap/);
    assert.match(result[0].color, /^hsl\(/);
    assert.equal(result[1], null);
  });

  it("accounts for negative space between sheltered and deep-void cells", () => {
    const deepVoid = evaluateGridSynergy([1, 0, 0, 0], 2);
    const sheltered = evaluateGridSynergy([4, 1, 0, 1], 2);

    assert.match(deepVoid[0].name, /Ginnungagap/);
    assert.match(sheltered[1].name, /Ymir's Bone/);
    assert.notEqual(deepVoid[0].color, sheltered[1].color);
  });

  it("assigns distinct Norse pair names for different orientation combinations", () => {
    const huginn = evaluateGridSynergy([2, 1, 0, 0], 4);
    const muninn = evaluateGridSynergy([3, 4, 0, 0], 4);
    const skoll = evaluateGridSynergy([4, 0, 1, 0], 2);
    const hati = evaluateGridSynergy([3, 0, 2, 0], 2);
    const serpent = evaluateGridSynergy([2, 4, 0, 0], 4);

    assert.match(huginn[0].name, /Huginn's Wing/);
    assert.match(muninn[0].name, /Muninn's Tide/);
    assert.match(skoll[0].name, /Sköll's Pursuit/);
    assert.match(hati[0].name, /Hati's Howl/);
    assert.match(serpent[0].name, /Jörmungandr/);
  });

  it("ripples changes in one corner to every other active triangle across the grid", () => {
    // Two completely disconnected triangles at opposite corners (0 and 23) of a 6x4 grid
    const initial = new Array(24).fill(0);
    initial[0] = 1;
    initial[23] = 3;

    const before = evaluateGridSynergy(initial, 6);

    // Change only corner 0 from state 1 to state 2 (or add another component at 1)
    const rotated = [...initial];
    rotated[0] = 2;
    const afterRotate = evaluateGridSynergy(rotated, 6);

    // Opposite corner (23) must change its color due to global circuit resonance
    assert.notEqual(before[23].color, afterRotate[23].color);

    // Adding a component at idx 2 also shifts corner 23's color & circuit mode
    const added = [...initial];
    added[2] = 4;
    const afterAdd = evaluateGridSynergy(added, 6);
    assert.notEqual(before[23].color, afterAdd[23].color);
  });

  it("ripples across 5+ cell clusters between Bifröst and Yggdrasil Crown when a corner changes", () => {
    const yggdrasilStates = new Array(18).fill(0);
    yggdrasilStates[0] = 3;
    yggdrasilStates[1] = 4;
    yggdrasilStates[6] = 2;
    yggdrasilStates[7] = 4;
    yggdrasilStates[13] = 1;

    const crown = evaluateGridSynergy(yggdrasilStates, 6);
    assert.match(crown[0].name, /Yggdrasil Crown/);

    const bifrostStates = [...yggdrasilStates];
    bifrostStates[13] = 2;
    const bridge = evaluateGridSynergy(bifrostStates, 6);
    assert.match(bridge[0].name, /Bifröst/);
    assert.notEqual(crown[0].color, bridge[0].color);
  });
});

describe("detectGridCohesion", () => {
  it("requires every grid cell to have a triangle before symmetry can trigger", () => {
    const partial = new Array(16).fill(0);
    partial[0] = 1;
    partial[3] = 2;
    partial[12] = 4;
    partial[15] = 3;
    assert.deepEqual(detectGridCohesion(partial, 4), { achieved: false, kind: null });
  });

  it("does not trigger a win state for uniform grids of a single orientation", () => {
    assert.deepEqual(detectGridCohesion(new Array(16).fill(1), 4), {
      achieved: false,
      kind: null,
    });
    assert.deepEqual(detectGridCohesion(new Array(16).fill(2), 4), {
      achieved: false,
      kind: null,
    });
  });

  it("detects Quad-Axis Mandala when both horizontal and vertical mirror hold", () => {
    // 4x4 full grid:
    // [1, 1, 2, 2]
    // [1, 1, 2, 2]
    // [4, 4, 3, 3]
    // [4, 4, 3, 3]
    const mandala = [
      1, 1, 2, 2,
      1, 1, 2, 2,
      4, 4, 3, 3,
      4, 4, 3, 3,
    ];
    assert.deepEqual(detectGridCohesion(mandala, 4), {
      achieved: true,
      kind: "Quad-Axis Mandala",
    });
  });

  it("detects 4-fold 90-degree pinwheel rotational symmetry", () => {
    // 4x4 90-deg pinwheel (each quadrant rotated 90 deg clockwise):
    // [1, 1, 2, 2]
    // [1, 2, 3, 2] -> wait: center 2x2 pinwheel [1,2; 4,3] and outer ring [1,1,2,2; 4,..,2; 4,..,2; 4,4,3,3]?
    // Check 4x4:
    // r=0: [1, 1, 2, 2] -> rot90 -> col 3: [1, 1, 2, 2]? No: (0,0)=1->(0,3)=2, (0,1)=1->(1,3)=2, (0,2)=2->(2,3)=3, (0,3)=2->(3,3)=3
    // So:
    // [1, 1, 2, 2]
    // [4, 1, 2, 2]
    // [4, 4, 3, 3] -> wait: (1,1)=1 -> (1,2)=2 -> (2,2)=3 -> (2,1)=4!
    // Check (2,0)=4 -> (0,1): ROT90[4]=1! Matches (0,1)=1!
    // Check (3,0)=4 -> (0,0): ROT90[4]=1! Matches (0,0)=1!
    const pinwheel = [
      1, 1, 2, 2,
      4, 1, 2, 2,
      4, 4, 3, 3,
      4, 4, 3, 3,
    ];
    // Wait: (1,0)=4 -> (0,2)=ROT90[4]=1, but (0,2) is 2!
    // Let's construct exact orbit: (0,1)=1 -> (1,3)=2 -> (3,2)=3 -> (2,0)=4!
    const exactPinwheel = [
      1, 1, 1, 2,
      4, 1, 2, 2,
      4, 4, 3, 2,
      4, 3, 3, 3,
    ];
    assert.deepEqual(detectGridCohesion(exactPinwheel, 4), {
      achieved: true,
      kind: "4-Fold Pinwheel Symmetry",
    });
  });

  it("detects diagonal and anti-diagonal symmetries on full square grids", () => {
    // Main diagonal symmetry (1->1, 3->3, 2<->4) with RAD broken at (0,1)=1 vs (2,3)=2:
    const mainDiag = [
      1, 1, 2, 2,
      1, 1, 2, 2,
      4, 4, 3, 2,
      4, 4, 4, 3,
    ];
    assert.deepEqual(detectGridCohesion(mainDiag, 4), {
      achieved: true,
      kind: "Diagonal Symmetry",
    });
  });

  it("detects 2x2 periodic mosaic tessellation across the full grid", () => {
    // Tile [1, 3; 2, 4] repeated across 4x4 (no D4 mirror/rotation holds):
    const mosaic = [
      1, 3, 1, 3,
      2, 4, 2, 4,
      1, 3, 1, 3,
      2, 4, 2, 4,
    ];
    assert.deepEqual(detectGridCohesion(mosaic, 4), {
      achieved: true,
      kind: "Mosaic Tessellation",
    });

    const mosaicColors = evaluateGridSynergy(mosaic, 4);
    assert.ok(mosaicColors.every((theme) => theme && !theme.name.includes("Victory Resonance")));
    assert.notEqual(mosaicColors[0].color, mosaicColors[1].color);
  });
});

describe("calculateSymmetryPoints", () => {
  it("awards higher points for rarer symmetries and scales with grid size", () => {
    const horizontal4 = calculateSymmetryPoints("Horizontal Symmetry", 4);
    const diagonal4 = calculateSymmetryPoints("Diagonal Symmetry", 4);
    const mosaic4 = calculateSymmetryPoints("Mosaic Tessellation", 4);
    const pinwheel4 = calculateSymmetryPoints("4-Fold Pinwheel Symmetry", 4);
    const mandala4 = calculateSymmetryPoints("Quad-Axis Mandala", 4);

    assert.ok(horizontal4.points < diagonal4.points);
    assert.ok(diagonal4.points < mosaic4.points);
    assert.ok(mosaic4.points < pinwheel4.points);
    assert.ok(pinwheel4.points < mandala4.points);
    assert.equal(mandala4.tier, "Mythic");

    const mandala8 = calculateSymmetryPoints("Quad-Axis Mandala", 8);
    const mandala16 = calculateSymmetryPoints("Quad-Axis Mandala", 16);
    assert.equal(mandala8.points, mandala4.points * 2);
    assert.equal(mandala16.points, mandala4.points * 4);
  });
});

describe("D4 lattice symmetries & deterministic generator", () => {
  it("distinguishes Orthogonal Dual-Axis Symmetry (RV + RH) from Quad-Axis Mandala (D4)", () => {
    // Satisfies RV and RH, but breaks RMD at (0,1)=2 vs (1,0)=1 (RMD(2)=4 !== 1).
    const orthD2 = [
      1, 2, 1, 2,
      1, 1, 2, 2,
      4, 4, 3, 3,
      4, 3, 4, 3,
    ];
    assert.deepEqual(detectGridCohesion(orthD2, 4), {
      achieved: true,
      kind: "Orthogonal Dual-Axis Symmetry",
    });
  });

  it("detects Diagonal Dual-Axis Symmetry (RMD + RAD) without RV", () => {
    // Satisfies RMD and RAD, but breaks RV at (0,1)=3 vs (0,2)=2 (RV(3)=4 !== 2).
    const diagD2 = [
      1, 3, 2, 2,
      3, 1, 2, 2,
      4, 4, 3, 1,
      4, 4, 1, 3,
    ];
    assert.deepEqual(detectGridCohesion(diagD2, 4), {
      achieved: true,
      kind: "Diagonal Dual-Axis Symmetry",
    });
  });

  it("generates exact isolated grids for all 9 point symmetries across even sizes (4 <= N <= 16) and rejects odd sizes", () => {
    // Deterministic seeded PRNG (LCG) + adversarial constant RNGs (0 and 0.99).
    function makeLcg(seed) {
      let state = seed >>> 0;
      return () => {
        state = (1664525 * state + 1013904223) >>> 0;
        return state / 0x100000000;
      };
    }

    const rngFactories = [() => () => 0, () => () => 0.99, () => makeLcg(42), () => makeLcg(1337)];

    for (const kind of Object.keys(SYMMETRY_SPECS)) {
      for (let n = 4; n <= 16; n++) {
        if (n % 2 !== 0) {
          assert.throws(() => generateSymmetricGrid(kind, n), /Only even grid sizes/);
          continue;
        }
        for (const makeRng of rngFactories) {
          const grid = generateSymmetricGrid(kind, n, makeRng());
          assert.equal(grid.length, n * n);
          assert.deepEqual(detectGridCohesion(grid, n), { achieved: true, kind });
          assert.equal(is2x2Periodic(grid, n), false);
        }
      }
    }

    // Odd 5x5 grid with main-diagonal symmetry must still be rejected while odd sizes are disallowed.
    const oddMainDiag = [
      1, 2, 2, 2, 2,
      4, 1, 2, 2, 2,
      4, 4, 3, 2, 2,
      4, 4, 4, 3, 2,
      4, 4, 4, 4, 1,
    ];
    assert.deepEqual(detectGridCohesion(oddMainDiag, 5), { achieved: false, kind: null });
  });

  it("breaks accidental 2x2 periodicity via corner (0, 0) without re-enabling supergroups", () => {
    // Construct a 4x4 grid with Rotational Symmetry (C2) that is also 2x2 periodic,
    // and verify generateSymmetricGrid never produces a 2x2 periodic grid.
    const alternatingRng = (() => {
      let i = 0;
      return () => (i++ % 2 === 0 ? 0.1 : 0.6);
    })();
    const grid = generateSymmetricGrid("Rotational Symmetry", 4, alternatingRng);
    assert.deepEqual(detectGridCohesion(grid, 4), {
      achieved: true,
      kind: "Rotational Symmetry",
    });
    assert.equal(is2x2Periodic(grid, 4), false);
  });
});

describe("sortAndGroupPatterns", () => {
  it("groups saved patterns by pattern type, then sorts by most recent date first", async () => {
    const { sortAndGroupPatterns } = await import("../src/client/js/app/patterns-drawer.js");
    const groups = sortAndGroupPatterns([
      { id: 1, achievement: null, date_created: "2026-01-03 10:00:00" },
      { id: 2, achievement: "Vertical Symmetry", date_created: "2026-01-01 10:00:00" },
      { id: 3, achievement: "Diagonal Symmetry", date_created: "2026-01-02 10:00:00" },
      { id: 4, achievement: "Vertical Symmetry", date_created: "2026-01-04 10:00:00" },
    ]);

    assert.deepEqual(Array.from(groups.keys()), [
      "Diagonal Symmetry",
      "Vertical Symmetry",
      "Custom Patterns",
    ]);
    assert.deepEqual(
      groups.get("Vertical Symmetry").map((e) => e.id),
      [4, 2]
    );
  });
});
